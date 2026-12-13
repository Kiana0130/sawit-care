import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.main import app

from .support import login, mark_email_verified


@pytest_asyncio.fixture
async def sessions():
    engine = create_async_engine('sqlite+aiosqlite://', poolclass=StaticPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


@pytest_asyncio.fixture
async def client(sessions):
    async def override():
        async with sessions() as session:
            yield session
    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
            yield client
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous


@pytest.mark.asyncio
async def test_register_handles_duplicate_after_precheck(client, monkeypatch):
    data = {'name': 'Farmer', 'email': 'race@example.com', 'password': 'Strong-password-123!'}
    assert (await client.post('/v1/auth/register', json=data)).status_code == 201
    original = AsyncSession.scalar
    async def stale_precheck(self, statement, *args, **kwargs):
        if 'users.email =' in str(statement):
            return None
        return await original(self, statement, *args, **kwargs)
    monkeypatch.setattr(AsyncSession, 'scalar', stale_precheck)
    response = await client.post('/v1/auth/register', json=data)
    assert response.status_code == 409
    assert response.json()['detail'] == 'EMAIL_ALREADY_EXISTS'


@pytest.mark.asyncio
async def test_profile_handles_duplicate_after_precheck(client, sessions, monkeypatch):
    data = {'name': 'Farmer', 'email': 'first@example.com', 'password': 'Strong-password-123!'}
    first = await client.post('/v1/auth/register', json=data)
    data['email'] = 'second@example.com'
    assert (await client.post('/v1/auth/register', json=data)).status_code == 201
    await mark_email_verified(sessions, 'first@example.com')
    tokens = await login(client, email='first@example.com', password='Strong-password-123!')
    original = AsyncSession.scalar
    async def stale_precheck(self, statement, *args, **kwargs):
        if 'users.email =' in str(statement):
            return None
        return await original(self, statement, *args, **kwargs)
    monkeypatch.setattr(AsyncSession, 'scalar', stale_precheck)
    response = await client.patch('/v1/users/me', headers={'Authorization': 'Bearer ' + tokens['access_token']}, json={'email': 'second@example.com', 'name': 'Changed'})
    assert response.status_code == 403
    assert response.json()['detail'] == 'EMAIL_CHANGE_REQUIRES_VERIFICATION'


@pytest.mark.asyncio
async def test_login_rate_limit_returns_retry_after(client, monkeypatch):
    from app.core import rate_limit
    monkeypatch.setattr(rate_limit.time, 'time', lambda: 1000)
    for _ in range(10):
        response = await client.post('/v1/auth/login', json={'email': 'missing@example.com', 'password': 'bad-password'})
        assert response.status_code == 401
    response = await client.post('/v1/auth/login', json={'email': 'missing@example.com', 'password': 'bad-password'})
    assert response.status_code == 429
    assert int(response.headers['retry-after']) > 0
    monkeypatch.setattr(rate_limit.time, 'time', lambda: 1060)
    assert (await client.post('/v1/auth/login', json={'email': 'missing@example.com', 'password': 'bad-password'})).status_code == 401
