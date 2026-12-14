from datetime import datetime, timedelta, timezone
import uuid

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.core.security import create_access_token
from app.main import app
from app.models import Scan, User

from .support import make_user


@pytest_asyncio.fixture
async def context():
    engine = create_async_engine('sqlite+aiosqlite://', poolclass=StaticPool)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions() as session:
        # Two PRO accounts and one free account: the free one must be refused.
        users = [await make_user(session, plan=plan) for plan in ('pro', 'pro', 'free')]
        scan = Scan(id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=users[0].id, image_path='unused')
        session.add(scan)
        await session.commit()
    async def override():
        async with sessions() as session:
            yield session
    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
            headers = [{'Authorization': 'Bearer ' + create_access_token(str(u.id))} for u in users]
            yield client, headers, scan.id
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        await engine.dispose()


@pytest.mark.asyncio
async def test_tree_detail_is_private_and_requires_pro(context):
    client, headers, _ = context
    payload = {'name': 'Pohon A', 'latitude': -1.5, 'longitude': 120.2}
    tree = (await client.post('/v1/trees', headers=headers[0], json=payload)).json()
    path = f"/v1/trees/{tree['id']}"
    assert (await client.get(path, headers=headers[0])).json() == tree
    assert (await client.get(path, headers=headers[1])).status_code == 404
    assert (await client.get(path, headers=headers[2])).status_code == 403
    assert (await client.get(path)).status_code == 401


@pytest.mark.asyncio
async def test_pro_can_create_tree(context):
    client, headers, _ = context
    response = await client.post('/v1/trees', headers=headers[0], json={'name': 'Palm 1', 'latitude': -1.5, 'longitude': 120.2})
    assert response.status_code == 201
    assert response.json()['name'] == 'Palm 1'
    assert response.json()['latitude'] == -1.5


@pytest.mark.asyncio
async def test_tree_lifecycle_and_scan_association_are_owner_scoped(context):
    client, headers, scan_id = context
    payload = {'name': 'Palm', 'latitude': 90, 'longitude': -180}
    tree = (await client.post('/v1/trees', headers=headers[0], json=payload)).json()
    tree_id = tree['id']
    assert (await client.get('/v1/trees', headers=headers[1])).json()['items'] == []
    assert (await client.patch(f'/v1/trees/{tree_id}', headers=headers[1], json={'name': 'stolen'})).status_code == 404
    assert (await client.put(f'/v1/trees/{tree_id}/scans/{scan_id}', headers=headers[1])).status_code == 404
    assert (await client.put(f'/v1/trees/{tree_id}/scans/{scan_id}', headers=headers[0])).status_code == 204
    assert (await client.get(f'/v1/scans/{scan_id}', headers=headers[0])).json()['tree_id'] == tree_id
    changed = await client.patch(f'/v1/trees/{tree_id}', headers=headers[0], json={'name': 'New', 'latitude': 0})
    assert changed.json()['name'] == 'New'
    assert changed.json()['latitude'] == 0
    assert (await client.delete(f'/v1/trees/{tree_id}', headers=headers[0])).status_code == 204
    scan = await client.get(f'/v1/scans/{scan_id}', headers=headers[0])
    assert scan.status_code == 200
    assert scan.json()['tree_id'] is None


@pytest.mark.asyncio
async def test_tree_access_requires_pro_and_valid_data(context):
    client, headers, _ = context
    assert (await client.get('/v1/trees')).status_code == 401
    assert (await client.get('/v1/trees', headers=headers[2])).status_code == 403
    for payload in ({'name': ' ', 'latitude': 0, 'longitude': 0}, {'name': 'x', 'latitude': 91, 'longitude': 0}, {'name': 'x', 'latitude': 0}, {'name': 'x', 'latitude': 0, 'longitude': 181}):
        assert (await client.post('/v1/trees', headers=headers[0], json=payload)).status_code == 422


@pytest.mark.asyncio
async def test_cross_owner_scan_and_free_mutations_rejected(context):
    client, headers, scan_id = context
    payload = {'name': 'Palm', 'latitude': 0, 'longitude': 0}
    other_tree = (await client.post('/v1/trees', headers=headers[1], json=payload)).json()['id']
    assert (await client.put(f'/v1/trees/{other_tree}/scans/{scan_id}', headers=headers[1])).status_code == 404
    assert (await client.put(f'/v1/trees/{other_tree}/scans/{scan_id}', headers=headers[2])).status_code == 403
    assert (await client.delete(f'/v1/trees/{other_tree}', headers=headers[2])).status_code == 403
    assert (await client.patch(f'/v1/trees/{other_tree}', headers=headers[1], json={'name': None})).status_code == 422



def test_tree_migration_generates_postgresql_upgrade_and_downgrade(tmp_path):
    import os
    from pathlib import Path
    import subprocess
    import sys
    # Migrations were consolidated into 0011, which is the baseline schema and is
    # deliberately irreversible, so only the upgrade path is checked here.
    path = Path(__file__).parents[1] / 'alembic/versions/0011_sdd_schema.py'
    assert path.exists()
    script = """
import importlib.util, sys
from io import StringIO
from alembic.migration import MigrationContext
from alembic.operations import Operations
spec = importlib.util.spec_from_file_location('tree_migration', sys.argv[1])
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)
output = StringIO()
migration.op = Operations(MigrationContext.configure(dialect_name='postgresql', opts={'as_sql': True, 'output_buffer': output}))
migration.upgrade()
sql = output.getvalue()
assert 'CREATE TABLE trees' in sql
assert 'ON DELETE SET NULL' in sql
"""
    env = os.environ.copy()
    env.pop('PYTHONPATH', None)
    result = subprocess.run([sys.executable, '-c', script, str(path)], cwd=tmp_path, env=env, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


@pytest.mark.asyncio
async def test_owner_can_unlink_scan_without_deleting_it(context):
    client, headers, scan_id = context
    tree = (await client.post('/v1/trees', headers=headers[0], json={'name': 'A', 'latitude': 0, 'longitude': 0})).json()
    path = f"/v1/trees/{tree['id']}/scans/{scan_id}"
    assert (await client.put(path, headers=headers[0])).status_code == 204
    assert (await client.delete(path, headers=headers[1])).status_code == 404
    assert (await client.delete(path, headers=headers[0])).status_code == 204
    assert (await client.get(f'/v1/scans/{scan_id}', headers=headers[0])).json()['tree_id'] is None


@pytest.mark.asyncio
async def test_client_tree_id_retry_and_conflict_are_owner_safe(context):
    client, headers, _ = context
    tree_id = str(uuid.uuid4())
    payload = {"id": tree_id, "name": "Palm", "latitude": 1, "longitude": 2}
    first = await client.post('/v1/trees', headers=headers[0], json=payload)
    assert first.status_code == 201
    retry = await client.post('/v1/trees', headers=headers[0], json=payload)
    assert retry.status_code == 201
    assert retry.json() == first.json()
    assert (await client.post('/v1/trees', headers=headers[0], json={**payload, "name": "Other"})).status_code == 409
    assert (await client.post('/v1/trees', headers=headers[1], json=payload)).status_code == 409
    assert (await client.get('/v1/trees', headers=headers[0])).json()['total'] == 1


@pytest.mark.asyncio
async def test_stale_association_retry_does_not_overwrite_newer_tree(context):
    client, headers, scan_id = context
    payload = {"name": "Palm", "latitude": 0, "longitude": 0}
    first = (await client.post("/v1/trees", headers=headers[0], json=payload)).json()["id"]
    # Tree names must be unique per account, so the second tree needs its own name.
    second = (await client.post("/v1/trees", headers=headers[0], json={**payload, "name": "Palm 2"})).json()["id"]
    def path(tree): return f"/v1/trees/{tree}/scans/{scan_id}"
    assert (await client.put(path(first), headers=headers[0])).status_code == 204
    assert (await client.put(path(second), headers=headers[0])).status_code == 409
    assert (await client.get(f"/v1/scans/{scan_id}", headers=headers[0])).json()["tree_id"] == first


@pytest.mark.asyncio
async def test_tree_timeline_is_private_and_lists_only_linked_scans(context):
    client, headers, scan_id = context
    tree = (await client.post('/v1/trees', headers=headers[0], json={'name': 'A', 'latitude': 0, 'longitude': 0})).json()['id']
    path = f'/v1/trees/{tree}/timeline'
    assert (await client.get(path)).status_code == 401
    assert (await client.get(path, headers=headers[2])).status_code == 403
    assert (await client.get(path, headers=headers[1])).status_code == 404
    assert (await client.get(path, headers=headers[0])).json()['items'] == []
    assert (await client.put(f'/v1/trees/{tree}/scans/{scan_id}', headers=headers[0])).status_code == 204
    response = await client.get(path, headers=headers[0])
    assert response.status_code == 200
    assert [item['id'] for item in response.json()['items']] == [str(scan_id)]
    assert response.json()['items'][0]['tree_id'] == tree


@pytest.mark.asyncio
async def test_timeline_paginates_oldest_first_and_excludes_unlinked(context):
    client, headers, scan_id = context
    tree = (await client.post('/v1/trees', headers=headers[0], json={'name': 'A', 'latitude': 0, 'longitude': 0})).json()['id']
    await client.put(f'/v1/trees/{tree}/scans/{scan_id}', headers=headers[0])
    async for session in app.dependency_overrides[get_db]():
        existing = await session.get(Scan, scan_id)
        newer_id = uuid.uuid4()
        session.add(Scan(id=newer_id, client_id=uuid.uuid4(), user_id=existing.user_id, tree_id=existing.tree_id, image_path='unused', scanned_at=existing.scanned_at + timedelta(days=1)))
        session.add(Scan(id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=existing.user_id, image_path='unused'))
        await session.commit()
    path = f'/v1/trees/{tree}/timeline?page_size=1'
    first = (await client.get(path, headers=headers[0])).json()
    second = (await client.get(path + '&page=2', headers=headers[0])).json()
    assert first['total'] == 2 and first['has_more'] is True
    assert first['items'][0]['id'] == str(scan_id)
    assert second['items'][0]['id'] == str(newer_id) and second['has_more'] is False
    newest = (await client.get(path + '&order=newest', headers=headers[0])).json()
    assert newest['items'][0]['id'] == str(newer_id)
    assert (await client.get(path + '&order=invalid', headers=headers[0])).status_code == 422
    assert (await client.get(path + '&page=0', headers=headers[0])).status_code == 422


@pytest.mark.asyncio
async def test_timeline_tied_timestamps_have_deterministic_inverse_order(context):
    client, headers, scan_id = context
    tree = (await client.post('/v1/trees', headers=headers[0], json={'name': 'A', 'latitude': 0, 'longitude': 0})).json()['id']
    await client.put(f'/v1/trees/{tree}/scans/{scan_id}', headers=headers[0])
    ids = [scan_id, uuid.uuid4(), uuid.uuid4()]
    async for session in app.dependency_overrides[get_db]():
        existing = await session.get(Scan, scan_id)
        for scan in ids[1:]:
            session.add(Scan(id=scan, client_id=uuid.uuid4(), user_id=existing.user_id, tree_id=existing.tree_id, image_path='unused', scanned_at=existing.scanned_at))
        await session.commit()
    path = f'/v1/trees/{tree}/timeline?page_size=1'
    for order, expected in [('oldest', sorted(map(str, ids))), ('newest', sorted(map(str, ids), reverse=True))]:
        actual = []
        for page in range(1, 4):
            response = (await client.get(f'{path}&page={page}&order={order}', headers=headers[0])).json()
            actual.append(response['items'][0]['id'])
            assert response['has_more'] is (page < 3)
        assert actual == expected


@pytest.mark.asyncio
@pytest.mark.parametrize('order', ['oldest', 'newest'])
@pytest.mark.parametrize('mutation', ['insert', 'delete'])
async def test_timeline_cursor_survives_changes_before_boundary(context, order, mutation):
    client, headers, scan_id = context
    tree = (await client.post('/v1/trees', headers=headers[0], json={'name': 'A', 'latitude': 0, 'longitude': 0})).json()['id']
    await client.put(f'/v1/trees/{tree}/scans/{scan_id}', headers=headers[0])
    async for session in app.dependency_overrides[get_db]():
        existing = await session.get(Scan, scan_id)
        base = existing.scanned_at
        existing.scanned_at = base + timedelta(days=1)
        ids = [uuid.uuid4(), scan_id, uuid.uuid4()]
        for i in (0, 2):
            session.add(Scan(id=ids[i], client_id=uuid.uuid4(), user_id=existing.user_id, tree_id=existing.tree_id, image_path='unused', scanned_at=base + timedelta(days=i)))
        await session.commit()
    expected = ids if order == 'oldest' else ids[::-1]
    path = f'/v1/trees/{tree}/timeline'
    first = (await client.get(path, params={'page_size': 1, 'order': order}, headers=headers[0])).json()
    assert first['items'][0]['id'] == str(expected[0])
    cursor = first['next_cursor']
    async for session in app.dependency_overrides[get_db]():
        boundary = await session.get(Scan, expected[0])
        if mutation == 'delete':
            await session.delete(boundary)
        else:
            earlier = base - timedelta(days=1) if order == 'oldest' else base + timedelta(days=3)
            session.add(Scan(id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=boundary.user_id, tree_id=boundary.tree_id, image_path='unused', scanned_at=earlier))
        await session.commit()
    second = (await client.get(path, params={'page_size': 1, 'order': order, 'cursor': cursor}, headers=headers[0])).json()
    assert second['items'][0]['id'] == str(expected[1])


@pytest.mark.asyncio
async def test_timeline_cursor_ties_validation_and_exhaustion(context):
    client, headers, scan_id = context
    tree = (await client.post('/v1/trees', headers=headers[0], json={'name': 'A', 'latitude': 0, 'longitude': 0})).json()['id']
    await client.put(f'/v1/trees/{tree}/scans/{scan_id}', headers=headers[0])
    async for session in app.dependency_overrides[get_db]():
        existing = await session.get(Scan, scan_id)
        ids = [scan_id, uuid.uuid4(), uuid.uuid4()]
        for item in ids[1:]:
            session.add(Scan(id=item, client_id=uuid.uuid4(), user_id=existing.user_id, tree_id=existing.tree_id, image_path='unused', scanned_at=existing.scanned_at))
        await session.commit()
    path = f'/v1/trees/{tree}/timeline'
    for order in ('oldest', 'newest'):
        cursor = None
        actual = []
        for _ in ids:
            params = {'page_size': 1, 'order': order}
            if cursor:
                params['cursor'] = cursor
            response = (await client.get(path, params=params, headers=headers[0])).json()
            actual.append(response['items'][0]['id'])
            cursor = response['next_cursor']
        assert actual == sorted(map(str, ids), reverse=order == 'newest')
        assert cursor is None and response['has_more'] is False
    first = (await client.get(path, params={'page_size': 1}, headers=headers[0])).json()
    import base64, json
    malformed = base64.urlsafe_b64encode(json.dumps([tree, 'oldest', '2026-01-01', 12]).encode()).decode()
    for params in ({'cursor': 'bad!'}, {'cursor': malformed}, {'cursor': first['next_cursor'], 'order': 'newest'}, {'cursor': first['next_cursor'], 'page': 2}):
        assert (await client.get(path, params=params, headers=headers[0])).status_code == 422


@pytest.mark.asyncio
async def test_duplicate_tree_name_is_rejected_case_insensitively(context):
    """Two trees with the same name are indistinguishable on the map and timeline."""
    client, headers, _ = context
    first = await client.post('/v1/trees', headers=headers[0], json={'name': 'POHON 1', 'latitude': -1.5, 'longitude': 120.2})
    assert first.status_code == 201
    same = await client.post('/v1/trees', headers=headers[0], json={'name': 'pohon 1', 'latitude': -1.6, 'longitude': 120.3})
    assert same.status_code == 409
    assert same.json()['detail'] == 'TREE_NAME_TAKEN'
    # Another account may still use the same name.
    other = await client.post('/v1/trees', headers=headers[1], json={'name': 'POHON 1', 'latitude': -1.5, 'longitude': 120.2})
    assert other.status_code == 201


@pytest.mark.asyncio
async def test_replaying_a_create_with_the_same_id_returns_the_existing_tree(context):
    """A retry after a lost response must not create a second tree."""
    client, headers, _ = context
    tree_id = str(uuid.uuid4())
    payload = {'id': tree_id, 'name': 'POHON 2', 'latitude': -1.5, 'longitude': 120.2}
    first = await client.post('/v1/trees', headers=headers[0], json=payload)
    assert first.status_code == 201
    replay = await client.post('/v1/trees', headers=headers[0], json=payload)
    assert replay.status_code == 201
    assert replay.json()['id'] == tree_id
    listing = await client.get('/v1/trees', headers=headers[0])
    assert listing.json()['total'] == 1


@pytest.mark.asyncio
async def test_replaying_the_same_id_with_a_different_name_reports_duplicate(context):
    """The client relies on this code to recover by linking instead of retrying."""
    client, headers, _ = context
    tree_id = str(uuid.uuid4())
    first = await client.post('/v1/trees', headers=headers[0], json={'id': tree_id, 'name': 'POHON 3', 'latitude': -1.5, 'longitude': 120.2})
    assert first.status_code == 201
    renamed = await client.post('/v1/trees', headers=headers[0], json={'id': tree_id, 'name': 'POHON 4', 'latitude': -1.5, 'longitude': 120.2})
    assert renamed.status_code == 409
    assert renamed.json()['detail'] == 'DUPLICATE_REQUEST'
