"""Operator console: access control and manual PRO grants.

PRO normally comes from a verified Midtrans payment, and subscriptions.payment_id
is NOT NULL/UNIQUE, so a manual grant must record a synthetic payment. These
tests pin that behaviour plus the fail-closed token check.
"""
import re
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import hash_password
from app.main import app
from app.models import Payment, Subscription, User

TOKEN = "test-admin-token-0123456789"


@pytest_asyncio.fixture
async def ctx(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "admin_token", TOKEN)
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'admin.sqlite'}")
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


async def make_user(factory) -> User:
    async with factory() as session:
        user = User(name="Farmer", email=f"u-{uuid.uuid4()}@example.com",
                    password_hash=hash_password("Strong-password-123!"),
                    email_verified_at=datetime.now(timezone.utc))
        session.add(user)
        await session.commit()
        return user


async def make_user_unverified(factory) -> User:
    async with factory() as session:
        user = User(name="Pending", email=f"p-{uuid.uuid4()}@example.com",
                    password_hash=hash_password("Strong-password-123!"),
                    email_verified_at=None)
        session.add(user)
        await session.commit()
        return user


async def _refuse_delivery(*_args, **_kwargs) -> bool:
    """Stand-in for a mail provider that rejects the message (quota, sender)."""
    return False


AUTH = {"X-Admin-Token": TOKEN}


@pytest.mark.asyncio
async def test_console_is_disabled_when_no_token_is_configured(ctx, monkeypatch):
    client, _ = ctx
    monkeypatch.setattr(settings, "admin_token", "")
    # Indistinguishable from "route does not exist": nothing is revealed.
    assert (await client.get("/v1/admin/users", headers=AUTH)).status_code == 404


@pytest.mark.asyncio
async def test_wrong_or_missing_token_is_rejected(ctx):
    client, _ = ctx
    assert (await client.get("/v1/admin/users")).status_code == 401
    assert (await client.get("/v1/admin/users", headers={"X-Admin-Token": "nope"})).status_code == 401
    assert (await client.get("/v1/admin/users", headers=AUTH)).status_code == 200


@pytest.mark.asyncio
async def test_console_page_is_served_without_a_token(ctx):
    client, _ = ctx
    response = await client.get("/v1/admin")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    # The page must never embed the token itself.
    assert TOKEN not in response.text


@pytest.mark.asyncio
async def test_user_list_reports_plan_and_scan_count(ctx):
    client, factory = ctx
    user = await make_user(factory)
    response = await client.get("/v1/admin/users", headers=AUTH)
    assert response.status_code == 200
    entry = next(item for item in response.json()["items"] if item["id"] == str(user.id))
    assert entry["email"] == user.email
    assert entry["plan"] == "free"
    assert entry["scan_count"] == 0


@pytest.mark.asyncio
async def test_grant_creates_a_payment_and_subscription(ctx):
    client, factory = ctx
    user = await make_user(factory)
    response = await client.post(f"/v1/admin/users/{user.id}/grant?days=30", headers=AUTH)
    assert response.status_code == 200
    assert response.json()["user"]["plan"] == "pro"
    async with factory() as session:
        payment = await session.scalar(select(Payment).where(Payment.user_id == user.id))
        subscription = await session.scalar(select(Subscription).where(Subscription.user_id == user.id))
        assert payment is not None and payment.transaction_status == "manual_grant"
        assert payment.gross_amount == 0
        assert subscription is not None and subscription.payment_id == payment.id
        assert subscription.revoked_at is None


@pytest.mark.asyncio
async def test_second_grant_extends_instead_of_overlapping(ctx):
    client, factory = ctx
    user = await make_user(factory)
    first = await client.post(f"/v1/admin/users/{user.id}/grant?days=10", headers=AUTH)
    second = await client.post(f"/v1/admin/users/{user.id}/grant?days=10", headers=AUTH)
    assert first.status_code == second.status_code == 200
    end_first = datetime.fromisoformat(first.json()["user"]["pro_until"])
    end_second = datetime.fromisoformat(second.json()["user"]["pro_until"])
    # Ten more days on top of the first period, not a parallel period.
    assert end_second - end_first == timedelta(days=10)


@pytest.mark.asyncio
async def test_revoke_removes_access_and_is_idempotent(ctx):
    client, factory = ctx
    user = await make_user(factory)
    await client.post(f"/v1/admin/users/{user.id}/grant?days=30", headers=AUTH)
    first = await client.post(f"/v1/admin/users/{user.id}/revoke", headers=AUTH)
    assert first.status_code == 200 and first.json()["revoked"] == 1
    assert first.json()["user"]["plan"] == "free"
    second = await client.post(f"/v1/admin/users/{user.id}/revoke", headers=AUTH)
    assert second.json()["revoked"] == 0


@pytest.mark.asyncio
async def test_grant_rejects_unknown_user_and_bad_duration(ctx):
    client, _ = ctx
    assert (await client.post(f"/v1/admin/users/{uuid.uuid4()}/grant?days=30", headers=AUTH)).status_code == 404
    user_id = uuid.uuid4()
    assert (await client.post(f"/v1/admin/users/{user_id}/grant?days=0", headers=AUTH)).status_code == 422
    assert (await client.post(f"/v1/admin/users/{user_id}/grant?days=99999", headers=AUTH)).status_code == 422


@pytest.mark.asyncio
async def test_console_script_parses(ctx):
    """The console is one inline script; a stray newline breaks every button.

    A Python string without a raw prefix turns `\\n` into a real newline, which
    silently produces invalid JavaScript. Node is used when available because it
    is the only reliable check for that.
    """
    import shutil
    import subprocess
    import tempfile

    client, _ = ctx
    html = (await client.get("/v1/admin")).text
    match = re.search(r"<script>(.*?)</script>", html, re.S)
    assert match is not None, "console page has no script block"
    script = match.group(1)

    if shutil.which("node") is None:
        pytest.skip("node not installed")
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as handle:
        handle.write(script)
        path = handle.name
    result = subprocess.run(["node", "--check", path], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


@pytest.mark.asyncio
async def test_verification_link_is_returned_for_manual_delivery(ctx, monkeypatch):
    """When the mail provider refuses delivery, the operator must still be able
    to confirm an account: login is blocked until the address is verified, so a
    user whose email never arrived is otherwise stranded forever.
    """
    from app.api import auth as auth_module

    client, factory = ctx
    user = await make_user_unverified(factory)
    monkeypatch.setattr(auth_module, "send_verification_email", _refuse_delivery)

    response = await client.post(f"/v1/admin/users/{user.id}/verification-link", headers=AUTH)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["email_sent"] is False
    assert body["link"] and "token=" in body["link"]
    assert body["email"] == user.email


@pytest.mark.asyncio
async def test_verification_link_returns_nothing_when_already_verified(ctx):
    client, factory = ctx
    user = await make_user(factory)
    body = (await client.post(f"/v1/admin/users/{user.id}/verification-link", headers=AUTH)).json()
    assert body["already_verified"] is True
    assert body["link"] is None


@pytest.mark.asyncio
async def test_verification_link_requires_the_admin_token(ctx, monkeypatch):
    from app.api import auth as auth_module

    client, factory = ctx
    user = await make_user_unverified(factory)
    monkeypatch.setattr(auth_module, "send_verification_email", _refuse_delivery)
    assert (await client.post(f"/v1/admin/users/{user.id}/verification-link")).status_code == 401


@pytest.mark.asyncio
async def test_scan_review_exposes_raw_top_class_below_threshold(ctx):
    """Threshold calibration needs the raw prediction even when rejected."""
    from app.models import Scan

    client, factory = ctx
    user = await make_user(factory)
    async with factory() as session:
        session.add(Scan(
            id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=user.id, image_path="unused",
            status="pending", result_status="UNDETERMINED", confidence=45.5,
            top_condition_code="Leaf_Spot", scanned_at=datetime.now(timezone.utc),
        ))
        await session.commit()
    response = await client.get("/v1/admin/scans", headers=AUTH)
    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["status"] == "pending"
    assert item["top_condition_code"] == "Leaf_Spot"
    assert item["confidence"] == 45.5
    assert item["condition"] is None
