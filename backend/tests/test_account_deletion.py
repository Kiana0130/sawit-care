import uuid

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api import scans
from app.core.database import Base, get_db
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models import Scan, User


@pytest_asyncio.fixture
async def setup_account(tmp_path, monkeypatch):
    engine = create_async_engine('sqlite+aiosqlite://', poolclass=StaticPool)
    @event.listens_for(engine.sync_engine, 'connect')
    def foreign_keys(dbapi_connection, _):
        dbapi_connection.execute('PRAGMA foreign_keys=ON')
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async def override():
        async with sessions() as session:
            yield session
    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override
    monkeypatch.setattr(scans, 'SCAN_STORAGE_DIR', tmp_path)
    users = [User(id=uuid.uuid4(), name='Farmer', email=f'{uuid.uuid4()}@example.com', password_hash=hash_password('correct-password'), plan='free') for _ in range(2)]
    async with sessions() as session:
        session.add_all(users)
        for user in users:
            directory = tmp_path / str(user.id)
            directory.mkdir()
            image = directory / 'scan.jpg'
            image.write_bytes(b'image')
            session.add(Scan(id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=user.id, image_object_key=str(image), status='pending'))
        await session.commit()
    try:
        yield users, sessions, tmp_path
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        await engine.dispose()


@pytest.mark.asyncio
async def test_deletion_requires_password_and_only_deletes_authenticated_account(setup_account):
    users, sessions, root = setup_account
    headers = {'Authorization': f'Bearer {create_access_token(str(users[0].id))}'}
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        assert (await client.request('DELETE', '/v1/users/me', headers=headers, json={'confirmation': 'HAPUS'})).status_code == 422
        assert (await client.request('DELETE', '/v1/users/me', headers=headers, json={'confirmation': 'HAPUS', 'password': 'wrong'})).status_code == 400
        assert (await client.request('DELETE', '/v1/users/me', headers=headers, json={'confirmation': 'no', 'password': 'correct-password'})).status_code == 400
        assert (root / str(users[0].id) / 'scan.jpg').exists()
        assert (await client.request('DELETE', '/v1/users/me', headers=headers, json={'confirmation': 'HAPUS', 'password': 'correct-password'})).status_code == 204
        assert (await client.get('/v1/users/me', headers=headers)).status_code == 401
    async with sessions() as session:
        assert await session.get(User, users[0].id) is None
        assert await session.get(User, users[1].id) is not None
    assert not (root / str(users[0].id) / 'scan.jpg').exists()
    assert (root / str(users[1].id) / 'scan.jpg').exists()


@pytest.mark.asyncio
async def test_failed_photo_unlink_is_durable_and_retried(setup_account, monkeypatch):
    import os
    from sqlalchemy import text

    users, sessions, root = setup_account
    image = root / str(users[0].id) / 'scan.jpg'
    original = os.unlink
    def fail_unlink(path, *args, **kwargs):
        if path == image.name:
            raise OSError('storage unavailable')
        return original(path, *args, **kwargs)
    monkeypatch.setattr(os, 'unlink', fail_unlink)
    headers = {'Authorization': f'Bearer {create_access_token(str(users[0].id))}'}
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        assert (await client.request('DELETE', '/v1/users/me', headers=headers, json={'confirmation': 'HAPUS', 'password': 'correct-password'})).status_code == 204
    assert image.exists()
    async with sessions() as session:
        assert (await session.execute(text('SELECT count(*) FROM photo_cleanup_jobs'))).scalar_one() == 1
    monkeypatch.setattr(os, 'unlink', original)
    from app.services.photo_cleanup import process_cleanup_jobs
    async with sessions() as session:
        await process_cleanup_jobs(session)
    assert not image.exists()
    async with sessions() as session:
        assert (await session.execute(text('SELECT count(*) FROM photo_cleanup_jobs'))).scalar_one() == 0


@pytest.mark.asyncio
async def test_unauthenticated_and_cross_user_image_paths_are_safe(setup_account):
    users, sessions, root = setup_account
    other_image = root / str(users[1].id) / 'scan.jpg'
    async with sessions() as session:
        session.add(Scan(id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=users[0].id,
                         image_object_key=str(other_image), status='pending'))
        await session.commit()
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        payload = {'confirmation': 'HAPUS', 'password': 'correct-password'}
        assert (await client.request('DELETE', '/v1/users/me', json=payload)).status_code == 401
        headers = {'Authorization': f'Bearer {create_access_token(str(users[0].id))}'}
        assert (await client.request('DELETE', '/v1/users/me', headers=headers, json=payload)).status_code == 204
    assert other_image.read_bytes() == b'image'


@pytest.mark.asyncio
async def test_cleanup_refuses_symlinked_user_directory(setup_account):
    users, sessions, root = setup_account
    directory = root / str(users[0].id)
    (directory / 'scan.jpg').unlink()
    directory.rmdir()
    directory.symlink_to(root / str(users[1].id), target_is_directory=True)
    headers = {'Authorization': f'Bearer {create_access_token(str(users[0].id))}'}
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        assert (await client.request('DELETE', '/v1/users/me', headers=headers, json={'confirmation': 'HAPUS', 'password': 'correct-password'})).status_code == 204
    assert (root / str(users[1].id) / 'scan.jpg').read_bytes() == b'image'
    from sqlalchemy import text
    async with sessions() as session:
        assert (await session.execute(text('SELECT count(*) FROM photo_cleanup_jobs'))).scalar_one() == 1


@pytest.mark.asyncio
async def test_failed_database_commit_leaves_scan_file_and_account(setup_account, monkeypatch):
    users, sessions, root = setup_account
    from sqlalchemy.ext.asyncio import AsyncSession
    async def fail_commit(_self):
        raise RuntimeError('commit failed')
    monkeypatch.setattr(AsyncSession, 'commit', fail_commit)
    headers = {'Authorization': f'Bearer {create_access_token(str(users[0].id))}'}
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        with pytest.raises(RuntimeError, match='commit failed'):
            await client.request('DELETE', '/v1/users/me', headers=headers,
                                 json={'confirmation': 'HAPUS', 'password': 'correct-password'})
    assert (root / str(users[0].id) / 'scan.jpg').exists()
    async with sessions() as session:
        from sqlalchemy import text
        assert await session.get(User, users[0].id) is not None
        assert (await session.execute(text('SELECT count(*) FROM photo_cleanup_jobs'))).scalar_one() == 0
        assert (await session.execute(text('SELECT count(*) FROM scans WHERE user_id = :user_id'), {'user_id': users[0].id.hex})).scalar_one() == 1


@pytest.mark.asyncio
async def test_scan_deletion_retries_failed_photo_cleanup(setup_account, monkeypatch):
    import os
    from sqlalchemy import select
    from app.models.entities import PhotoCleanupJob
    from app.services.photo_cleanup import process_cleanup_jobs

    users, sessions, root = setup_account
    image = root / str(users[0].id) / 'scan.jpg'
    async with sessions() as session:
        scan = await session.scalar(select(Scan).where(Scan.user_id == users[0].id))
        scan_id = scan.id
    original = os.unlink
    def fail_unlink(path, *args, **kwargs):
        if path == image.name:
            raise OSError('storage unavailable')
        return original(path, *args, **kwargs)
    monkeypatch.setattr(os, 'unlink', fail_unlink)
    headers = {'Authorization': f'Bearer {create_access_token(str(users[0].id))}'}
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        assert (await client.delete(f'/v1/scans/{scan_id}', headers=headers)).status_code == 204
    assert image.exists()
    async with sessions() as session:
        assert await session.get(Scan, scan_id) is None
        assert len((await session.scalars(select(PhotoCleanupJob))).all()) == 1
    monkeypatch.setattr(os, 'unlink', original)
    async with sessions() as session:
        await process_cleanup_jobs(session)
    assert not image.exists()
    async with sessions() as session:
        assert not (await session.scalars(select(PhotoCleanupJob))).all()


@pytest.mark.asyncio
async def test_scan_deletion_never_unlinks_another_users_photo(setup_account):
    from sqlalchemy import select
    from app.models.entities import PhotoCleanupJob
    users, sessions, root = setup_account
    other_image = root / str(users[1].id) / 'scan.jpg'
    async with sessions() as session:
        scan = await session.scalar(select(Scan).where(Scan.user_id == users[0].id))
        scan.image_object_key = str(other_image)
        scan_id = scan.id
        await session.commit()
    headers = {'Authorization': f'Bearer {create_access_token(str(users[0].id))}'}
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        assert (await client.delete(f'/v1/scans/{scan_id}', headers=headers)).status_code == 204
    assert other_image.read_bytes() == b'image'
    async with sessions() as session:
        jobs = (await session.scalars(select(PhotoCleanupJob))).all()
        assert len(jobs) == 1 and jobs[0].attempts == 1


@pytest.mark.asyncio
async def test_scan_deletion_failed_commit_preserves_scan_and_photo(setup_account, monkeypatch):
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import AsyncSession
    from app.models.entities import PhotoCleanupJob
    users, sessions, root = setup_account
    async with sessions() as session:
        scan = await session.scalar(select(Scan).where(Scan.user_id == users[0].id))
        scan_id = scan.id
    async def fail_commit(_self):
        raise RuntimeError('commit failed')
    monkeypatch.setattr(AsyncSession, 'commit', fail_commit)
    headers = {'Authorization': f'Bearer {create_access_token(str(users[0].id))}'}
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        with pytest.raises(RuntimeError, match='commit failed'):
            await client.delete(f'/v1/scans/{scan_id}', headers=headers)
    assert (root / str(users[0].id) / 'scan.jpg').exists()
    async with sessions() as session:
        assert await session.get(Scan, scan_id) is not None
        assert not (await session.scalars(select(PhotoCleanupJob))).all()


@pytest.mark.asyncio
async def test_account_deletion_bounds_immediate_cleanup_and_retains_remaining_jobs(setup_account, monkeypatch):
    from sqlalchemy import select
    from app.api import users as users_api
    from app.models.entities import PhotoCleanupJob
    users, sessions, root = setup_account
    async with sessions() as session:
        for _ in range(105):
            session.add(Scan(id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=users[0].id,
                             image_object_key=str(root / str(users[0].id) / (str(uuid.uuid4()) + '.jpg')), status='pending'))
        await session.commit()
    called = []
    async def capture(_db, *, job_ids, limit):
        called.append((job_ids, limit))
    monkeypatch.setattr(users_api, 'process_cleanup_jobs', capture)
    headers = {'Authorization': f'Bearer {create_access_token(str(users[0].id))}'}
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        assert (await client.request('DELETE', '/v1/users/me', headers=headers, json={'confirmation': 'HAPUS', 'password': 'correct-password'})).status_code == 204
    assert len(called[0][0]) <= 100
    assert called[0][1] <= 100
    async with sessions() as session:
        assert len((await session.scalars(select(PhotoCleanupJob))).all()) == 106
