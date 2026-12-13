import asyncio
import os
import uuid

import pytest
import pytest_asyncio
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api import auth as auth_api
from app.api.auth import logout
from app.core.database import Base, get_db
from app.main import app
from app.models import User

from .support import login, mark_email_verified


@pytest.mark.asyncio
async def test_logout_rejects_authentication_superseded_by_password_change():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)

    async def override():
        async with sessions() as session:
            yield session

    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post("/v1/auth/register", json={"name": "Farmer", "email": "logout-race@example.com", "password": "old-password-123"})
            assert response.status_code == 201
            # Registration requires a confirmed address before login is allowed.
            await mark_email_verified(sessions, "logout-race@example.com")
            tokens = await login(client, email="logout-race@example.com", password="old-password-123")
            async with sessions() as stale_session:
                stale_user = await stale_session.scalar(select(User).where(User.email == "logout-race@example.com"))
                changed = await client.post("/v1/users/me/password", headers={"Authorization": f"Bearer {tokens['access_token']}"}, json={"current_password": "old-password-123", "new_password": "new-password-456"})
                assert changed.status_code == 204
                fresh = (await client.post("/v1/auth/login", json={"email": "logout-race@example.com", "password": "new-password-456"})).json()["tokens"]
                with pytest.raises(HTTPException) as exc:
                    await logout(stale_user, stale_session)
                assert exc.value.status_code == 401
                assert (await client.post("/v1/auth/refresh", json={"refresh_token": fresh["refresh_token"]})).status_code == 200
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        await engine.dispose()


@pytest_asyncio.fixture
async def postgres_client():
    url = os.environ.get("DISPOSABLE_SESSION_TEST_DATABASE_URL")
    if not url:
        pytest.skip("requires explicitly provisioned disposable local PostgreSQL")
    parsed = make_url(url)
    if (parsed.drivername != "postgresql+asyncpg" or parsed.host not in ("localhost", "127.0.0.1", "::1")
            or not (parsed.database or "").startswith("sawit_test_")):
        pytest.skip("PostgreSQL test URL must be local and database named sawit_test_*")
    schema = "logout_test_" + uuid.uuid4().hex
    admin = create_async_engine(url)
    async with admin.begin() as conn:
        await conn.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = create_async_engine(url, connect_args={"server_settings": {"search_path": schema}})
    previous = app.dependency_overrides.get(get_db)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async def override():
            async with sessions() as session:
                yield session
        app.dependency_overrides[get_db] = override
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            yield client, sessions
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        await engine.dispose()
        async with admin.begin() as conn:
            await conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        await admin.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize("operation", ["refresh", "login"])
async def test_logout_waits_for_issuance_then_revokes_it(postgres_client, monkeypatch, operation):
    client, sessions = postgres_client
    email, password = "race@example.com", "old-password-123"
    registered = await client.post("/v1/auth/register", json={"name": "Farmer", "email": email, "password": password})
    assert registered.status_code == 201
    await mark_email_verified(sessions, email)
    initial = await login(client, email=email, password=password)
    entered, release = asyncio.Event(), asyncio.Event()
    original = auth_api.persist_refresh_token

    async def pause_issuance(db, user):
        entered.set()
        await release.wait()
        return await original(db, user)

    monkeypatch.setattr(auth_api, "persist_refresh_token", pause_issuance)
    if operation == "refresh":
        issuance = asyncio.create_task(client.post("/v1/auth/refresh", json={"refresh_token": initial["refresh_token"]}))
    else:
        issuance = asyncio.create_task(client.post("/v1/auth/login", json={"email": email, "password": password}))
    logout_task = None
    try:
        await asyncio.wait_for(entered.wait(), timeout=5)
        logout_task = asyncio.create_task(client.post("/v1/auth/logout", headers={"Authorization": f"Bearer {initial['access_token']}"}))
        done, _ = await asyncio.wait({logout_task}, timeout=0.3)
        assert not done, "logout must wait for the issuing transaction's user lock"
        release.set()
        issued, logged_out = await asyncio.wait_for(asyncio.gather(issuance, logout_task), timeout=5)
        assert issued.status_code == 200
        assert logged_out.status_code == 204
        tokens = issued.json() if operation == "refresh" else issued.json()["tokens"]
        assert (await client.post("/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})).status_code == 401
        for token in (initial, tokens):
            assert (await client.get("/v1/auth/me", headers={"Authorization": f"Bearer {token['access_token']}"})).status_code == 401
    finally:
        release.set()
        await asyncio.gather(*(task for task in (issuance, logout_task) if task is not None), return_exceptions=True)


@pytest.mark.asyncio
async def test_logout_revokes_all_access_tokens_and_preserves_future_login():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async def override():
        async with sessions() as session:
            yield session
    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            email, password = "logout@example.com", "old-password-123"
            for account in (email, "other@example.com"):
                created = await client.post("/v1/auth/register", json={"name": "Farmer", "email": account, "password": password})
                assert created.status_code == 201
                await mark_email_verified(sessions, account)
            first = await login(client, email=email, password=password)
            second = await login(client, email=email, password=password)
            other = await login(client, email="other@example.com", password=password)
            headers = {"Authorization": f"Bearer {first['access_token']}"}
            assert (await client.post("/v1/auth/logout", headers=headers)).status_code == 204
            for token in (first, second):
                assert (await client.post("/v1/auth/refresh", json={"refresh_token": token["refresh_token"]})).status_code == 401
                assert (await client.get("/v1/auth/me", headers={"Authorization": f"Bearer {token['access_token']}"})).status_code == 401
            assert (await client.get("/v1/auth/me", headers={"Authorization": f"Bearer {other['access_token']}"})).status_code == 200
            assert (await client.post("/v1/auth/refresh", json={"refresh_token": other["refresh_token"]})).status_code == 200
            fresh = (await client.post("/v1/auth/login", json={"email": email, "password": password})).json()["tokens"]
            assert (await client.get("/v1/auth/me", headers={"Authorization": f"Bearer {fresh['access_token']}"})).status_code == 200
            assert (await client.post("/v1/auth/refresh", json={"refresh_token": fresh["refresh_token"]})).status_code == 200
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        await engine.dispose()
