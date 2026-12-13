from collections.abc import AsyncGenerator

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.main import app

from .support import auth_header, register_and_login


@pytest_asyncio.fixture
async def sessions() -> AsyncGenerator[async_sessionmaker[AsyncSession], None]:
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool)
    factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    yield factory
    await engine.dispose()


@pytest_asyncio.fixture
async def client(sessions) -> AsyncGenerator[AsyncClient, None]:
    async def override_db() -> AsyncGenerator[AsyncSession, None]:
        async with sessions() as session:
            yield session

    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override_db
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as test_client:
            yield test_client
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous


@pytest.mark.asyncio
async def test_password_change_strips_whitespace_consistently_with_login(client: AsyncClient, sessions):
    email = "farmer@example.com"
    old_password = "old-password-123"
    new_password = "new-password-456"
    tokens, _ = await register_and_login(client, sessions, email=email, password=old_password)
    changed = await client.post("/v1/users/me/password", headers=auth_header(tokens), json={"current_password": f"  {old_password}  ", "new_password": f"  {new_password}  "})
    assert changed.status_code == 204
    assert (await client.post("/v1/auth/login", json={"email": email, "password": old_password})).status_code == 401
    assert (await client.post("/v1/auth/login", json={"email": email, "password": new_password})).status_code == 200


@pytest.mark.asyncio
async def test_password_change_requires_authentication(client: AsyncClient):
    response = await client.post("/v1/users/me/password", json={"current_password": "old-password-123", "new_password": "new-password-456"})
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_wrong_current_password_does_not_change_password(client: AsyncClient, sessions):
    email, password = "farmer@example.com", "old-password-123"
    tokens, _ = await register_and_login(client, sessions, email=email, password=password)
    response = await client.post("/v1/users/me/password", headers=auth_header(tokens), json={"current_password": "wrong", "new_password": "new-password-456"})
    assert response.status_code == 400
    assert response.json()["detail"] == "CURRENT_PASSWORD_INVALID"
    assert (await client.post("/v1/auth/login", json={"email": email, "password": password})).status_code == 200
    assert (await client.post("/v1/auth/login", json={"email": email, "password": "new-password-456"})).status_code == 401


@pytest.mark.asyncio
@pytest.mark.parametrize("new_password,expected", [
    ("a" * 11, 422),
    (" " + "a" * 11 + " ", 422),
    ("a" * 12, 204),
    ("a" * 128, 204),
    ("a" * 129, 422),
    (" " * 12, 422),
])
async def test_new_password_length_after_trimming(client: AsyncClient, sessions, new_password: str, expected: int):
    tokens, _ = await register_and_login(client, sessions, password="old-password-123")
    response = await client.post("/v1/users/me/password", headers=auth_header(tokens), json={"current_password": "old-password-123", "new_password": new_password})
    assert response.status_code == expected


@pytest.mark.asyncio
@pytest.mark.parametrize("current_password", ["", "   ", "x" * 129])
async def test_current_password_length_after_trimming(client: AsyncClient, sessions, current_password: str):
    tokens, _ = await register_and_login(client, sessions, password="old-password-123")
    response = await client.post("/v1/users/me/password", headers=auth_header(tokens), json={"current_password": current_password, "new_password": "new-password-456"})
    assert response.status_code == 422
