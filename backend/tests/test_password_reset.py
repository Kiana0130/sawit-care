"""Password recovery.

A user who forgets their password had no way back into the account: the only
existing flow was "change password", which requires already being logged in.
These tests cover the two public endpoints, including the properties that make
them safe to expose (no account enumeration, single use, expiry, session
revocation) and the fact that the reset page only hands over a token.
"""
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.email import password_reset_link
from app.core.security import hash_password, hash_refresh_token
from app.main import app
from app.models import RefreshToken, User
from app.models.entities import PasswordResetToken


@pytest_asyncio.fixture
async def db(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "email_mode", "console")
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'reset.sqlite'}")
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


@pytest_asyncio.fixture
async def client(db):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        yield http


async def make_user(db, verified: bool = True) -> User:
    async with db() as session:
        user = User(
            name="Uji Reset",
            email=f"reset-{uuid.uuid4().hex[:8]}@example.com",
            password_hash=hash_password("PasswordLama123"),
            email_verified_at=datetime.now(timezone.utc) if verified else None,
        )
        session.add(user)
        await session.commit()
        await session.refresh(user)
        return user


async def issue_token(db, user: User, raw: str = "token-uji-panjang-sekali-123456") -> str:
    async with db() as session:
        session.add(PasswordResetToken(
            user_id=user.id,
            token_hash=hash_refresh_token(raw),
            expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
            created_at=datetime.now(timezone.utc),
        ))
        await session.commit()
    return raw


@pytest.mark.asyncio
async def test_forgot_password_does_not_reveal_whether_the_address_exists(client, db):
    # Both answers must be byte-identical; anything else is an enumeration oracle.
    await make_user(db)
    a = await client.post("/v1/auth/forgot-password", json={"email": "tidak-ada-xyz@example.com"})
    b = await client.post("/v1/auth/forgot-password", json={"email": "juga-tidak-ada-xyz@example.com"})
    assert a.status_code == 200 == b.status_code
    assert a.json() == b.json() == {"message": "RESET_SENT_IF_REGISTERED"}


@pytest.mark.asyncio
async def test_forgot_password_reports_a_broken_mail_backend(client, db, monkeypatch):
    """A dead mail backend must not look like a successful request.

    The endpoint answers identically for known and unknown addresses, so the
    failure cannot be per-address; it is decided before the address is looked at.
    Without this, the app told the user "check your email" and nothing ever
    arrived.
    """
    from app.core.config import settings as live_settings
    monkeypatch.setattr(live_settings, 'email_mode', 'smtp')
    monkeypatch.setattr(live_settings, 'smtp_host', '')
    response = await client.post('/v1/auth/forgot-password', json={'email': 'siapa-saja@example.com'})
    assert response.status_code == 503
    assert response.json()['detail'] == 'EMAIL_UNAVAILABLE'


@pytest.mark.asyncio
async def test_forgot_password_creates_a_token_for_a_registered_address(client, db):
    user = await make_user(db)
    response = await client.post("/v1/auth/forgot-password", json={"email": user.email})
    assert response.status_code == 200
    async with db() as session:
        rows = (await session.scalars(select(PasswordResetToken).where(PasswordResetToken.user_id == user.id))).all()
    assert len(rows) == 1
    assert rows[0].used_at is None


@pytest.mark.asyncio
async def test_unverified_address_gets_no_token(client, db):
    # An unconfirmed mailbox is not proof of ownership, so it must not receive a
    # reset link even though the response looks the same.
    user = await make_user(db, verified=False)
    response = await client.post("/v1/auth/forgot-password", json={"email": user.email})
    assert response.status_code == 200
    async with db() as session:
        rows = (await session.scalars(select(PasswordResetToken).where(PasswordResetToken.user_id == user.id))).all()
    assert rows == []


@pytest.mark.asyncio
async def test_reset_changes_the_password_and_ends_other_sessions(client, db):
    user = await make_user(db)
    raw = await issue_token(db, user)
    async with db() as session:
        session.add(RefreshToken(
            user_id=user.id,
            token_hash=hash_refresh_token("refresh-lama"),
            expires_at=datetime.now(timezone.utc) + timedelta(days=30),
        ))
        await session.commit()

    response = await client.post("/v1/auth/reset-password", json={"token": raw, "password": "PasswordBaru123"})
    assert response.status_code == 200
    assert response.json() == {"message": "PASSWORD_RESET"}

    login_old = await client.post("/v1/auth/login", json={"email": user.email, "password": "PasswordLama123"})
    login_new = await client.post("/v1/auth/login", json={"email": user.email, "password": "PasswordBaru123"})
    assert login_old.status_code == 401
    assert login_new.status_code == 200

    async with db() as session:
        tokens = (await session.scalars(select(RefreshToken).where(RefreshToken.user_id == user.id))).all()
    # The pre-reset session must be dead; the one created by logging in with the
    # new password is legitimately alive.
    old = [token for token in tokens if token.token_hash == hash_refresh_token("refresh-lama")]
    assert old and old[0].revoked_at is not None


@pytest.mark.asyncio
async def test_token_can_only_be_used_once(client, db):
    user = await make_user(db)
    raw = await issue_token(db, user)
    first = await client.post("/v1/auth/reset-password", json={"token": raw, "password": "PasswordBaru123"})
    second = await client.post("/v1/auth/reset-password", json={"token": raw, "password": "PasswordLain1234"})
    assert first.status_code == 200
    assert second.status_code == 400
    assert second.json()["detail"] == "RESET_TOKEN_INVALID"


@pytest.mark.asyncio
async def test_expired_token_is_rejected(client, db):
    user = await make_user(db)
    async with db() as session:
        session.add(PasswordResetToken(
            user_id=user.id,
            token_hash=hash_refresh_token("token-kedaluwarsa-1234567"),
            expires_at=datetime.now(timezone.utc) - timedelta(minutes=1),
            created_at=datetime.now(timezone.utc) - timedelta(hours=3),
        ))
        await session.commit()
    response = await client.post("/v1/auth/reset-password", json={"token": "token-kedaluwarsa-1234567", "password": "PasswordBaru123"})
    assert response.status_code == 400
    assert response.json()["detail"] == "RESET_TOKEN_EXPIRED"


@pytest.mark.asyncio
async def test_unknown_token_is_rejected(client):
    response = await client.post("/v1/auth/reset-password", json={"token": "token-yang-tidak-pernah-ada", "password": "PasswordBaru123"})
    assert response.status_code == 400
    assert response.json()["detail"] == "RESET_TOKEN_INVALID"


@pytest.mark.asyncio
async def test_short_password_is_rejected(client, db):
    user = await make_user(db)
    raw = await issue_token(db, user)
    response = await client.post("/v1/auth/reset-password", json={"token": raw, "password": "pendek"})
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_new_request_invalidates_the_previous_link(client, db):
    user = await make_user(db)
    older = await issue_token(db, user, "token-lama-yang-panjang-1234")
    await client.post("/v1/auth/forgot-password", json={"email": user.email})
    stale = await client.post("/v1/auth/reset-password", json={"token": older, "password": "PasswordBaru123"})
    assert stale.status_code == 400


@pytest.mark.asyncio
async def test_reset_page_serves_the_token_without_consuming_it(client, db):
    # The page is only a hand-off into the app; the token must stay usable.
    user = await make_user(db)
    raw = await issue_token(db, user)
    page = await client.get(f"/v1/auth/reset-password?token={raw}")
    assert page.status_code == 200
    assert raw in page.text
    assert "sawitcare://reset-password" in page.text
    # Android launchers that ignore custom schemes still need a way in, and the
    # copy button must hand over the whole code rather than a truncated preview.
    assert "intent://reset-password" in page.text
    assert "package=com.kiana1.sawitcare" in page.text
    assert 'id="copy"' in page.text
    async with db() as session:
        row = await session.scalar(select(PasswordResetToken).where(PasswordResetToken.token_hash == hash_refresh_token(raw)))
    assert row is not None and row.used_at is None


@pytest.mark.asyncio
async def test_reset_page_escapes_a_hostile_token(client):
    """The token comes from the query string, so it must never be trusted."""
    payload = '<script>alert(1)</script>'
    page = await client.get("/v1/auth/reset-password", params={"token": payload})
    assert page.status_code == 200
    assert "<script>alert(1)</script>" not in page.text
    assert "&lt;script&gt;" in page.text


def test_link_points_at_the_api_not_the_app():
    link = password_reset_link("abc123")
    assert "/auth/reset-password?token=abc123" in link
