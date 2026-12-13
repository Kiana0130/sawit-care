"""Google sign-in: token verification and account linking.

Two layers are tested separately:
  * `verify_google_id_token` with real RS256 signatures, so a token signed by the
    wrong key, minted for another audience, or claiming an unverified address is
    rejected. Google's key endpoint is stubbed; nothing reaches the network.
  * `POST /v1/auth/google` with the verifier stubbed, so the account linking and
    creation rules are pinned.
"""
import uuid
from datetime import datetime, timedelta, timezone

import jwt
import pytest
import pytest_asyncio
from cryptography.hazmat.primitives.asymmetric import rsa
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api import auth as auth_module
from app.core import google_auth
from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import hash_password
from app.main import app
from app.models import RefreshToken, User

AUDIENCE = "test-web-client.apps.googleusercontent.com"
ISSUER = "https://accounts.google.com"

_PRIVATE_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
_OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def make_token(**overrides) -> str:
    claims = {
        "iss": ISSUER,
        "aud": AUDIENCE,
        "sub": "google-sub-1234567890",
        "email": "petani@gmail.com",
        "email_verified": True,
        "name": "Petani Sawit",
        "iat": int(datetime.now(timezone.utc).timestamp()),
        "exp": int((datetime.now(timezone.utc) + timedelta(hours=1)).timestamp()),
    }
    claims.update(overrides)
    return jwt.encode(claims, _PRIVATE_KEY, algorithm="RS256", headers={"kid": "test"})


class _StubJwks:
    """Stands in for PyJWKClient, returning a fixed public key."""

    def __init__(self, key):
        self._key = key

    def get_signing_key_from_jwt(self, _token):
        return _SigningKey(self._key)


class _SigningKey:
    def __init__(self, key):
        self.key = key


@pytest.fixture
def google_configured(monkeypatch):
    monkeypatch.setattr(settings, "google_client_ids", AUDIENCE)
    monkeypatch.setattr(google_auth, "_jwk_client", _StubJwks(_PRIVATE_KEY.public_key()))


def test_accepts_a_valid_token(google_configured):
    claims = google_auth.verify_google_id_token(make_token())
    assert claims["sub"] == "google-sub-1234567890"
    assert claims["email"] == "petani@gmail.com"


def test_rejects_a_token_signed_by_another_key(google_configured, monkeypatch):
    monkeypatch.setattr(google_auth, "_jwk_client", _StubJwks(_OTHER_KEY.public_key()))
    with pytest.raises(google_auth.GoogleTokenError):
        google_auth.verify_google_id_token(make_token())


def test_rejects_a_token_for_another_application(google_configured):
    """A token minted for a different app must never sign in our users."""
    with pytest.raises(google_auth.GoogleTokenError):
        google_auth.verify_google_id_token(make_token(aud="someone-else.apps.googleusercontent.com"))


def test_rejects_a_foreign_issuer(google_configured):
    with pytest.raises(google_auth.GoogleTokenError):
        google_auth.verify_google_id_token(make_token(iss="https://evil.example.com"))


def test_rejects_an_unverified_address(google_configured):
    """Linking accounts by email is only safe when Google verified it."""
    with pytest.raises(google_auth.GoogleTokenError):
        google_auth.verify_google_id_token(make_token(email_verified=False))


def test_rejects_an_expired_token(google_configured):
    past = datetime.now(timezone.utc) - timedelta(hours=2)
    with pytest.raises(google_auth.GoogleTokenError):
        google_auth.verify_google_id_token(make_token(exp=int(past.timestamp())))


def test_fails_closed_when_no_client_id_is_configured(monkeypatch):
    monkeypatch.setattr(settings, "google_client_ids", "")
    with pytest.raises(google_auth.GoogleTokenError):
        google_auth.verify_google_id_token(make_token())


@pytest_asyncio.fixture
async def ctx(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'google.sqlite'}")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)

    async def override():
        async with factory() as session:
            yield session

    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            yield client, factory
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        await engine.dispose()


def claims(**overrides) -> dict:
    base = {
        "sub": "google-sub-1234567890",
        "email": "petani@gmail.com",
        "email_verified": True,
        "name": "Petani Sawit",
    }
    base.update(overrides)
    return base


@pytest.mark.asyncio
async def test_first_google_login_creates_a_verified_account(ctx, monkeypatch):
    client, factory = ctx
    monkeypatch.setattr(auth_module, "verify_google_id_token", lambda _t: claims())
    response = await client.post("/v1/auth/google", json={"id_token": "x" * 40})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["user"]["email"] == "petani@gmail.com"
    assert body["tokens"]["access_token"]
    async with factory() as session:
        user = await session.scalar(select(User).where(User.email == "petani@gmail.com"))
        # Google already proved ownership, so no confirmation email is needed.
        assert user is not None and user.email_verified_at is not None
        assert user.google_sub == "google-sub-1234567890"
        # A password login must be impossible for this account.
        assert user.password_hash.startswith("$argon2") or user.password_hash.startswith("$2")


@pytest.mark.asyncio
async def test_repeat_login_reuses_the_same_account(ctx, monkeypatch):
    client, factory = ctx
    monkeypatch.setattr(auth_module, "verify_google_id_token", lambda _t: claims())
    first = await client.post("/v1/auth/google", json={"id_token": "x" * 40})
    second = await client.post("/v1/auth/google", json={"id_token": "x" * 40})
    assert first.status_code == second.status_code == 200
    assert first.json()["user"]["id"] == second.json()["user"]["id"]
    async with factory() as session:
        users = (await session.scalars(select(User))).all()
        assert len(users) == 1


@pytest.mark.asyncio
async def test_links_an_existing_password_account_with_the_same_email(ctx, monkeypatch):
    """A user who registered by password keeps their scans and plan."""
    client, factory = ctx
    async with factory() as session:
        existing = User(
            name="Sudah Daftar",
            email="petani@gmail.com",
            password_hash=hash_password("Strong-password-123!"),
            email_verified_at=None,
        )
        session.add(existing)
        await session.commit()
        existing_id = existing.id

    monkeypatch.setattr(auth_module, "verify_google_id_token", lambda _t: claims())
    response = await client.post("/v1/auth/google", json={"id_token": "x" * 40})
    assert response.status_code == 200, response.text
    assert response.json()["user"]["id"] == str(existing_id)
    async with factory() as session:
        user = await session.scalar(select(User).where(User.id == existing_id))
        assert user.google_sub == "google-sub-1234567890"
        assert user.email_verified_at is not None


@pytest.mark.asyncio
async def test_rejects_an_untrusted_token(ctx, monkeypatch):
    client, _ = ctx

    def reject(_token):
        raise google_auth.GoogleTokenError("invalid_token")

    monkeypatch.setattr(auth_module, "verify_google_id_token", reject)
    response = await client.post("/v1/auth/google", json={"id_token": "x" * 40})
    assert response.status_code == 401
    # The reason must not leak to the caller.
    assert response.json()["detail"] == "GOOGLE_TOKEN_INVALID"


@pytest.mark.asyncio
async def test_rejects_a_short_token(ctx):
    client, _ = ctx
    assert (await client.post("/v1/auth/google", json={"id_token": "short"})).status_code == 422


@pytest.mark.asyncio
async def test_google_login_issues_a_usable_refresh_token(ctx, monkeypatch):
    client, factory = ctx
    monkeypatch.setattr(auth_module, "verify_google_id_token", lambda _t: claims())
    body = (await client.post("/v1/auth/google", json={"id_token": "x" * 40})).json()
    async with factory() as session:
        stored = (await session.scalars(select(RefreshToken))).all()
        assert len(stored) == 1
        assert stored[0].revoked_at is None
    refreshed = await client.post("/v1/auth/refresh", json={"refresh_token": body["tokens"]["refresh_token"]})
    assert refreshed.status_code == 200
