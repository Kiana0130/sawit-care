from collections.abc import AsyncGenerator
from datetime import date, datetime, timedelta, timezone
import os
import uuid
from io import BytesIO
from pathlib import Path

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from PIL import Image
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.core.security import create_access_token
from app.main import app
from app.models import DailyScanUsage, DiseaseClass, RefreshToken, Scan, User

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "sqlite+aiosqlite://")
engine = create_async_engine(TEST_DATABASE_URL, poolclass=StaticPool, pool_pre_ping=True)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


@pytest_asyncio.fixture(autouse=True)
async def create_test_database():
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override_get_db
    yield
    if previous is None:
        app.dependency_overrides.pop(get_db, None)
    else:
        app.dependency_overrides[get_db] = previous
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.drop_all)


async def override_get_db() -> AsyncGenerator[AsyncSession, None]:
    async with SessionLocal() as session:
        yield session


def make_jpeg() -> bytes:
    buffer = BytesIO()
    image = Image.new("RGB", (32, 32))
    image.putdata([(30, 30, 30) if (x + y) % 2 else (220, 220, 220) for y in range(32) for x in range(32)])
    image.save(buffer, format="JPEG", quality=95)
    return buffer.getvalue()


def request_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def image_upload(client_id: str, image: bytes | None = None):
    return {"client_id": client_id}, {"image": ("leaf.jpg", image if image is not None else make_jpeg(), "image/jpeg")}


@pytest_asyncio.fixture
async def scan_user(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    from app.api import scans as scan_api
    monkeypatch.setattr(scan_api, "SCAN_STORAGE_DIR", tmp_path)
    user = User(id=uuid.uuid4(), name="Test Farmer", email=f"farmer-{uuid.uuid4()}@example.com", password_hash="not-used", plan="free")
    async with SessionLocal() as session:
        session.add(user)
        await session.commit()
    return user, create_access_token(str(user.id))


@pytest.mark.asyncio
async def test_scan_requires_authentication():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        data, files = image_upload(str(uuid.uuid4()))
        response = await client.post("/v1/scans", data=data, files=files)
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_invalid_upload_does_not_consume_daily_quota(scan_user):
    _, token = scan_user
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        data, files = image_upload(str(uuid.uuid4()), b"not-image")
        response = await client.post("/v1/scans", headers=request_headers(token), data=data, files=files)
        assert response.status_code == 422
        quota = await client.get("/v1/scans/quota", headers=request_headers(token))
    assert quota.json()["used"] == 0


@pytest.mark.asyncio
async def test_missing_pillow_returns_service_error_without_consuming_quota(scan_user, monkeypatch):
    import builtins

    _, token = scan_user
    data, files = image_upload(str(uuid.uuid4()))
    original_import = builtins.__import__

    def missing_pillow(name, *args, **kwargs):
        if name == "PIL":
            raise ModuleNotFoundError("No module named 'PIL'", name="PIL")
        return original_import(name, *args, **kwargs)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        with monkeypatch.context() as patch:
            patch.setattr(builtins, "__import__", missing_pillow)
            response = await client.post("/v1/scans", headers=request_headers(token), data=data, files=files)
        assert response.status_code == 503
        assert response.json()["detail"] == "IMAGE_VALIDATION_UNAVAILABLE"
        quota = await client.get("/v1/scans/quota", headers=request_headers(token))
    assert quota.json()["used"] == 0


@pytest.mark.asyncio
async def test_upload_creates_pending_history_and_quota(scan_user):
    _, token = scan_user
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        data, files = image_upload(str(uuid.uuid4()))
        response = await client.post("/v1/scans", headers=request_headers(token), data=data, files=files)
        assert response.status_code == 201
        scan = response.json()
        assert scan["status"] == "pending"
        assert scan["disease"] is None
        assert scan["confidence"] is None
        history = await client.get("/v1/scans?status=all&page=1&page_size=20&sort=latest", headers=request_headers(token))
        assert history.json()["total"] == 1
        quota = await client.get("/v1/scans/quota", headers=request_headers(token))
    assert history.json()["items"][0]["id"] == scan["id"]
    assert quota.json()["used"] == 1
    assert quota.json()["remaining"] == 4


@pytest.mark.asyncio
async def test_duplicate_client_id_does_not_count_twice(scan_user):
    _, token = scan_user
    client_id = str(uuid.uuid4())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for _ in range(2):
            data, files = image_upload(client_id)
            response = await client.post("/v1/scans", headers=request_headers(token), data=data, files=files)
            assert response.status_code in {200, 201}
        quota = await client.get("/v1/scans/quota", headers=request_headers(token))
    assert quota.json()["used"] == 1


@pytest.mark.asyncio
async def test_recover_scan_by_client_id_is_authenticated_and_account_scoped(scan_user):
    user, token = scan_user
    other = User(id=uuid.uuid4(), name="Other", email=f"other-{uuid.uuid4()}@example.com", password_hash="not-used", plan="free")
    async with SessionLocal() as session:
        session.add(other)
        await session.commit()
    client_id = str(uuid.uuid4())
    path = f"/v1/scans/by-client/{client_id}"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.get(path)).status_code == 401
        assert (await client.get(path, headers=request_headers(token))).status_code == 404
        data, files = image_upload(client_id)
        created = await client.post("/v1/scans", headers=request_headers(token), data=data, files=files)
        assert created.status_code == 201
        recovered = await client.get(path, headers=request_headers(token))
        assert recovered.status_code == 200
        assert recovered.json() == created.json()
        assert (await client.get(path, headers=request_headers(create_access_token(str(other.id))))).status_code == 404
        quota = await client.get('/v1/scans/quota', headers=request_headers(token))
        assert quota.json()['used'] == 1


@pytest.mark.asyncio
async def test_recovery_responses_are_not_cacheable(scan_user):
    _, token = scan_user
    client_id = str(uuid.uuid4())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        path = f"/v1/scans/by-client/{client_id}"
        missing = await client.get(path, headers=request_headers(token))
        assert "no-store" in missing.headers.get("cache-control", "")
        data, files = image_upload(client_id)
        assert (await client.post("/v1/scans", headers=request_headers(token), data=data, files=files)).status_code == 201
        found = await client.get(path, headers=request_headers(token))
        assert "no-store" in found.headers.get("cache-control", "")


@pytest.mark.asyncio
async def test_free_plan_is_blocked_after_five_valid_scans(scan_user):
    _, token = scan_user
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for _ in range(5):
            data, files = image_upload(str(uuid.uuid4()))
            response = await client.post("/v1/scans", headers=request_headers(token), data=data, files=files)
            assert response.status_code == 201
        data, files = image_upload(str(uuid.uuid4()))
        blocked = await client.post("/v1/scans", headers=request_headers(token), data=data, files=files)
    assert blocked.status_code == 429
    assert blocked.json()["detail"] == "SCAN_QUOTA_EXCEEDED"


@pytest.mark.asyncio
async def test_history_detail_delete_dashboard_and_owner_scope(scan_user):
    user, token = scan_user
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        data, files = image_upload(str(uuid.uuid4()))
        response = await client.post("/v1/scans", headers=request_headers(token), data=data, files=files)
        scan_id = response.json()["id"]
        dashboard = await client.get("/v1/dashboard/summary", headers=request_headers(token))
        assert dashboard.status_code == 200
        assert dashboard.json()["total_scans"] == 1
        assert dashboard.json()["pending_scans"] == 1
        detail = await client.get(f"/v1/scans/{scan_id}", headers=request_headers(token))
        assert detail.status_code == 200
        photo = await client.get(f"/v1/scans/{scan_id}/photo", headers=request_headers(token))
        assert photo.status_code == 200
        assert photo.headers["content-type"] == "image/jpeg"
        other_token = create_access_token(str(uuid.uuid4()))
        assert (await client.get(f"/v1/scans/{scan_id}", headers=request_headers(other_token))).status_code == 401
        assert (await client.delete(f"/v1/scans/{scan_id}", headers=request_headers(token))).status_code == 204
        assert (await client.get(f"/v1/scans/{scan_id}", headers=request_headers(token))).status_code == 404
        quota = await client.get("/v1/scans/quota", headers=request_headers(token))
    assert quota.json()["used"] == 1


@pytest.mark.asyncio
async def test_pro_user_does_not_have_free_scan_limit(scan_user):
    user, token = scan_user
    async with SessionLocal() as session:
        stored_user = await session.get(User, user.id)
        assert stored_user is not None
        stored_user.plan = "pro"
        stored_user.pro_expires_at = datetime.now(timezone.utc) + timedelta(days=30)
        await session.commit()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for _ in range(6):
            data, files = image_upload(str(uuid.uuid4()))
            response = await client.post("/v1/scans", headers=request_headers(token), data=data, files=files)
            assert response.status_code == 201
        quota = await client.get("/v1/scans/quota", headers=request_headers(token))
    assert quota.json()["limit"] is None
    assert quota.json()["remaining"] is None


@pytest.mark.asyncio
async def test_decompression_bomb_is_rejected_without_consuming_quota(scan_user, monkeypatch):
    _, token = scan_user
    data, files = image_upload(str(uuid.uuid4()))
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 10)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post("/v1/scans", headers=request_headers(token), data=data, files=files)
        assert response.status_code == 422
        assert response.json()["detail"] == "IMAGE_NOT_VALID"
        assert (await client.get("/v1/scans/quota", headers=request_headers(token))).json()["used"] == 0


@pytest.mark.asyncio
async def test_history_cursor_survives_insertion(scan_user):
    user, token = scan_user
    now = datetime.now(timezone.utc)
    ids = [uuid.uuid4() for _ in range(3)]
    async with SessionLocal() as session:
        session.add_all([Scan(id=id, client_id=uuid.uuid4(), user_id=user.id, image_object_key='x', status='pending', scanned_at=now - timedelta(minutes=i)) for i, id in enumerate(ids)])
        await session.commit()
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        first = (await client.get('/v1/scans', params={'page_size': 2}, headers=request_headers(token))).json()
        assert [item['id'] for item in first['items']] == list(map(str, ids[:2]))
        async with SessionLocal() as session:
            session.add(Scan(id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=user.id, image_object_key='x', status='pending', scanned_at=now + timedelta(minutes=1)))
            await session.commit()
        second = (await client.get('/v1/scans', params={'page_size': 2, 'cursor': first['next_cursor']}, headers=request_headers(token))).json()
        assert [item['id'] for item in second['items']] == [str(ids[2])]


@pytest.mark.asyncio
@pytest.mark.parametrize('sort', ['latest', 'oldest'])
@pytest.mark.parametrize('plan', ['free', 'pro'])
async def test_history_cursor_range_ties_and_deletion(scan_user, sort, plan):
    user, token = scan_user
    now = datetime.now(timezone.utc)
    async with SessionLocal() as session:
        stored_user = await session.get(User, user.id)
        assert stored_user is not None
        stored_user.plan = plan
        if plan == 'pro':
            stored_user.pro_expires_at = now + timedelta(days=1)
        ids = sorted(uuid.uuid4() for _ in range(4))
        scans = [Scan(id=id, client_id=uuid.uuid4(), user_id=user.id, image_object_key='x', status='pending', scanned_at=now) for id in ids]
        session.add_all(scans)
        await session.commit()
    wita_day = (now + timedelta(hours=8)).date().isoformat()
    params = {'page_size': 2, 'sort': sort, 'start_date': wita_day, 'end_date': wita_day}
    expected = [str(id) for id in (reversed(ids) if sort == 'latest' else ids)]
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        first = (await client.get('/v1/scans', params=params, headers=request_headers(token))).json()
        assert [item['id'] for item in first['items']] == expected[:2]
        async with SessionLocal() as session:
            await session.delete(await session.get(Scan, uuid.UUID(expected[0])))
            await session.commit()
        second = (await client.get('/v1/scans', params={**params, 'cursor': first['next_cursor']}, headers=request_headers(token))).json()
        assert [item['id'] for item in second['items']] == expected[2:]
        assert not second['has_more']


@pytest.mark.asyncio
async def test_history_rejects_numeric_epoch_dates(scan_user):
    _, token = scan_user
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/v1/scans", headers=request_headers(token), params={"start_date": "0", "end_date": "86400"})
    assert response.status_code == 422


@pytest.mark.asyncio
@pytest.mark.parametrize("start,end", [("2026-02-29", "2026-03-01"), ("2026-04-31", "2026-05-01"), ("0001-01-01", "0001-01-02"), ("9999-12-30", "9999-12-31"), ("2026-05-01", None)])
async def test_history_rejects_invalid_ranges(scan_user, start, end):
    _, token = scan_user
    params = {"start_date": start}
    if end is not None:
        params["end_date"] = end
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/v1/scans", headers=request_headers(token), params=params)
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_history_range_filters_wita_before_pagination(scan_user):
    user, token = scan_user
    async with SessionLocal() as session:
        user_db = await session.get(User, user.id)
        user_db.plan = "pro"
        user_db.pro_expires_at = datetime.now(timezone.utc) + timedelta(days=30)
        for hour in (15, 16, 17):
            session.add(Scan(id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=user.id, status="pending", image_object_key="unused", scanned_at=datetime(2026, 5, 1, hour, tzinfo=timezone.utc)))
        await session.commit()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/v1/scans", headers=request_headers(token), params={"start_date": "2026-05-02", "end_date": "2026-05-02", "page_size": 1})
        assert response.status_code == 200
        assert response.json()["total"] == 2
        assert response.json()["has_more"] is True
        invalid = await client.get("/v1/scans", headers=request_headers(token), params={"start_date": "2026-05-03", "end_date": "2026-05-02"})
        assert invalid.status_code == 422
