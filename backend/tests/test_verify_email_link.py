"""The confirmation link inside the email must work when opened anywhere.

It is served by the API (GET /v1/auth/verify-email) rather than pointing at the
mobile app, because the device reading the email may not have the app installed
and a dev-machine host is never reachable. Previously the link pointed at a path
the API did not serve at all, so every confirmation attempt returned 404.
"""
import uuid

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.auth import issue_verification
from app.core.config import settings
from app.core.database import Base, get_db
from app.core.email import verification_link
from app.core.security import hash_password
from app.main import app
from app.models import User


@pytest_asyncio.fixture
async def db(tmp_path, monkeypatch):
    # Never send a real email while exercising the link.
    monkeypatch.setattr(settings, "email_mode", "console")
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'verify.sqlite'}")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)

    async def override():
        async with factory() as session:
            yield session

    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override
    try:
        yield factory
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        await engine.dispose()


async def make_unverified(factory) -> tuple[User, str]:
    email = f"link-{uuid.uuid4()}@example.com"
    async with factory() as session:
        user = User(name="Link Test", email=email, password_hash=hash_password("Strong-password-123!"))
        session.add(user)
        await session.flush()
        _sent, raw = await issue_verification(session, user)
        await session.commit()
    return user, raw


def test_link_points_at_the_api_route():
    link = verification_link("x" * 32)
    assert link.endswith("/v1/auth/verify-email?token=" + "x" * 32)


@pytest.mark.asyncio
async def test_opening_the_link_confirms_the_address(db):
    user, raw = await make_unverified(db)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get(verification_link(raw))
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert "berhasil" in response.text
    async with db() as session:
        stored = await session.scalar(select(User).where(User.id == user.id))
        assert stored.email_verified_at is not None


@pytest.mark.asyncio
async def test_reused_link_is_rejected_with_a_page_not_a_crash(db):
    _user, raw = await make_unverified(db)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.get(verification_link(raw))).status_code == 200
        second = await client.get(verification_link(raw))
    assert second.status_code == 400
    assert "gagal" in second.text


@pytest.mark.asyncio
async def test_unknown_token_returns_a_readable_page(db):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get(verification_link("z" * 32))
    assert response.status_code == 400
    assert "text/html" in response.headers["content-type"]
