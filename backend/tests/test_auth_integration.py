from collections.abc import AsyncGenerator
from datetime import date, datetime, timezone
import os
import uuid

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.core.security import create_access_token
from app.main import app
from app.models import DailyScanUsage, ConditionClass, RefreshToken, Scan, User

from .support import login as perform_login, mark_email_verified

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


@pytest.mark.asyncio
async def test_register_login_refresh_logout_and_delete_account():
    email = f"test-{uuid.uuid4()}@example.com"
    password = "Strong-password-123!"

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        register = await client.post("/v1/auth/register", json={"name": "Test Farmer", "email": email, "password": password})
        assert register.status_code == 201
        # Registration no longer signs the user in: confirm the address, then log in.
        assert register.json()["email_verified"] is False
        await mark_email_verified(SessionLocal, email)
        registration_tokens = await perform_login(client, email=email, password=password)
        assert registration_tokens["expires_in"] == 900

        profile = await client.get("/v1/users/me", headers={"Authorization": f"Bearer {registration_tokens['access_token']}"})
        assert profile.status_code == 200
        assert profile.json()["email"] == email

        refresh = await client.post("/v1/auth/refresh", json={"refresh_token": registration_tokens["refresh_token"]})
        assert refresh.status_code == 200
        refreshed_tokens = refresh.json()
        assert refreshed_tokens["refresh_token"] != registration_tokens["refresh_token"]
        revoked_refresh = await client.post("/v1/auth/refresh", json={"refresh_token": registration_tokens["refresh_token"]})
        assert revoked_refresh.status_code == 401

        login = await client.post("/v1/auth/login", json={"email": email.upper(), "password": password})
        assert login.status_code == 200
        login_tokens = login.json()["tokens"]

        logout = await client.post("/v1/auth/logout", headers={"Authorization": f"Bearer {login_tokens['access_token']}"})
        assert logout.status_code == 204

        assert (await client.get("/v1/auth/me", headers={"Authorization": f"Bearer {login_tokens['access_token']}"})).status_code == 401
        fresh = (await client.post("/v1/auth/login", json={"email": email, "password": password})).json()["tokens"]
        delete = await client.request("DELETE", "/v1/users/me", headers={"Authorization": f"Bearer {fresh['access_token']}"}, json={"confirmation": "HAPUS", "password": password})
        assert delete.status_code == 204


@pytest.mark.asyncio
async def test_login_upgrades_legacy_bcrypt_password_hash():
    import bcrypt

    password = "Legacy-bcrypt-password-123!"
    user_id = uuid.uuid4()
    async with SessionLocal() as session:
        session.add(User(id=user_id, name="Legacy Farmer", email=f"legacy-{user_id}@example.com", password_hash=bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode(), email_verified_at=datetime.now(timezone.utc)))
        await session.commit()

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        login = await client.post("/v1/auth/login", json={"email": f"legacy-{user_id}@example.com", "password": password})
        assert login.status_code == 200

    async with SessionLocal() as session:
        user = await session.get(User, user_id)
        assert user is not None
        assert user.password_hash.startswith("$argon2")


@pytest.mark.asyncio
async def test_invalid_token_subject_returns_401():
    token = create_access_token("not-a-uuid")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/v1/users/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_profile_update_persists_and_rejects_duplicate_email():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        password = "Strong-password-123!"
        first = await client.post("/v1/auth/register", json={"name": "First Farmer", "email": "first@example.com", "password": password})
        second = await client.post("/v1/auth/register", json={"name": "Second Farmer", "email": "second@example.com", "password": password})
        assert first.status_code == second.status_code == 201
        await mark_email_verified(SessionLocal, "first@example.com")
        tokens = await perform_login(client, email="first@example.com", password=password)
        headers = {"Authorization": f"Bearer {tokens['access_token']}"}
        updated = await client.patch("/v1/users/me", headers=headers, json={"name": "Updated Farmer", "email": "FIRST@example.com"})
        assert updated.status_code == 200
        assert updated.json()["name"] == "Updated Farmer"
        assert updated.json()["email"] == "first@example.com"
        profile = await client.get("/v1/users/me", headers=headers)
        assert profile.json() == updated.json()
        duplicate = await client.patch("/v1/users/me", headers=headers, json={"name": "Not Saved", "email": "second@example.com"})
        assert duplicate.status_code == 403
        assert duplicate.json()["detail"] == "EMAIL_CHANGE_REQUIRES_VERIFICATION"
        assert (await client.get("/v1/users/me", headers=headers)).json() == updated.json()
