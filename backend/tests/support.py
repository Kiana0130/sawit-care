"""Shared setup helpers for backend tests.

Three schema facts make the old fixtures invalid:

* ``User`` has no ``plan`` column. PRO access is derived from unrevoked rows in
  ``subscriptions`` (see ``app.api.dependencies.entitlement_end``), so a PRO user
  needs a ``Payment`` plus a ``Subscription``.
* Registration no longer signs the user in: the address must be confirmed first
  (SRS 4.2 / UC-001), so ``POST /auth/register`` returns no tokens.
* ``Payment.status``/``amount`` are now ``transaction_status``/``gross_amount``.

Use these helpers instead of rebuilding that setup in every test file.
"""
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import DateTime, func, select

from app.models import Payment, Subscription, User


def now() -> datetime:
    return datetime.now(timezone.utc)


async def make_user(
    session,
    *,
    plan: str = "free",
    email: str | None = None,
    name: str = "Farmer",
    password_hash: str = "unused",
    verified: bool = True,
    pro_days: int = 30,
) -> User:
    """Create a user row, optionally with an active PRO subscription."""
    user = User(
        id=uuid.uuid4(),
        name=name,
        email=(email or f"user-{uuid.uuid4()}@example.com").lower(),
        password_hash=password_hash,
        email_verified_at=now() if verified else None,
    )
    session.add(user)
    await session.flush()
    if plan == "pro":
        await grant_pro(session, user, days=pro_days)
    return user


async def grant_pro(session, user: User, *, days: int = 30) -> Subscription:
    """Attach an active PRO period; a subscription requires a settled payment."""
    payment = Payment(
        user_id=user.id,
        client_id=uuid.uuid4(),
        order_id=f"test-{uuid.uuid4()}",
        gross_amount=25000,
        transaction_status="settlement",
        paid_at=now(),
    )
    session.add(payment)
    await session.flush()
    subscription = Subscription(
        user_id=user.id,
        payment_id=payment.id,
        start_date=now(),
        end_date=now() + timedelta(days=days),
    )
    session.add(subscription)
    await session.flush()
    return subscription


async def expire_pro(session, user: User) -> Subscription:
    """Attach a PRO period that already ended, so the user counts as free."""
    payment = Payment(
        user_id=user.id,
        client_id=uuid.uuid4(),
        order_id=f"test-{uuid.uuid4()}",
        gross_amount=25000,
        transaction_status="settlement",
        paid_at=now() - timedelta(days=60),
    )
    session.add(payment)
    await session.flush()
    subscription = Subscription(
        user_id=user.id,
        payment_id=payment.id,
        start_date=now() - timedelta(days=60),
        end_date=now() - timedelta(days=30),
    )
    session.add(subscription)
    await session.flush()
    return subscription


async def mark_email_verified(sessions, email: str) -> None:
    """Confirm an address directly in the database, bypassing the emailed link."""
    async with sessions() as session:
        user = await session.scalar(select(User).where(User.email == email.lower()))
        assert user is not None, f"user {email} was not created"
        user.email_verified_at = now()
        await session.commit()


async def register(client, *, email: str, password: str, name: str = "Farmer"):
    """Register an account and return the raw response (status 201 expected)."""
    response = await client.post(
        "/v1/auth/register",
        json={"name": name, "email": email, "password": password},
    )
    assert response.status_code == 201, response.text
    return response


async def login(client, *, email: str, password: str) -> dict:
    """Log in and return the token payload."""
    response = await client.post("/v1/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return response.json()["tokens"]


async def register_and_login(
    client,
    sessions,
    *,
    email: str | None = None,
    password: str = "Strong-password-123!",
    name: str = "Farmer",
) -> tuple[dict, str]:
    """Create a confirmed account and return ``(tokens, email)``.

    Tests that are not about the confirmation flow use this so they can keep
    working with an authenticated client.
    """
    email = (email or f"user-{uuid.uuid4()}@example.com").lower()
    await register(client, email=email, password=password, name=name)
    await mark_email_verified(sessions, email)
    return await login(client, email=email, password=password), email


def auth_header(tokens: dict) -> dict:
    return {"Authorization": f"Bearer {tokens['access_token']}"}


async def pro_end(session, user_id) -> datetime | None:
    """PRO end date exactly as the API derives it: the latest live subscription.

    Mirrors ``app.api.dependencies.entitlement_end`` so assertions read the same
    value the endpoints use instead of a removed ``User.pro_expires_at`` column.
    """
    value = await session.scalar(select(func.max(Subscription.end_date, type_=DateTime(timezone=True))).where(
        Subscription.user_id == user_id,
        Subscription.revoked_at.is_(None),
        Subscription.end_date > now(),
    ))
    # SQLite returns naive datetimes; normalise so tests can compare with UTC.
    if value is not None and value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value
