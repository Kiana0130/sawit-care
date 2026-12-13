import uuid
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import DateTime, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.core.security import decode_access_token, hash_password, verify_password
from app.models import Subscription, User
from app.schemas.auth import UserResponse

bearer_scheme = HTTPBearer(auto_error=False)


async def entitlement_end(db: AsyncSession, user_id: uuid.UUID) -> datetime | None:
    """Latest end of an unrevoked PRO period that has not yet passed, or None."""
    now = datetime.now(timezone.utc)
    # func.max() drops the column type, so the result processor is re-applied here;
    # without it the value comes back as a raw DB scalar instead of a datetime.
    return await db.scalar(select(func.max(Subscription.end_date, type_=DateTime(timezone=True))).where(
        Subscription.user_id == user_id, Subscription.revoked_at.is_(None), Subscription.end_date > now,
    ))


async def attach_entitlement(db: AsyncSession, user: User) -> User:
    """Load the current PRO end onto a user object that was not fetched via get_current_user."""
    user.pro_until = await entitlement_end(db, user.id)
    return user


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    if credentials is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")
    try:
        payload = decode_access_token(credentials.credentials)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED") from exc

    try:
        user_id = uuid.UUID(payload["sub"])
    except (KeyError, ValueError, TypeError) as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED") from exc

    user = await db.scalar(select(User).where(User.id == user_id))
    if user is None or type(payload.get("session_version", 0)) is not int or payload.get("session_version", 0) != user.session_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")
    # Not stored on users: the PRO end is derived from subscriptions on each request.
    user.pro_until = await entitlement_end(db, user.id)
    return user


def effective_plan(user: User) -> str:
    expiry = getattr(user, "pro_until", None)
    if expiry is not None:
        if expiry.tzinfo is None:
            expiry = expiry.replace(tzinfo=timezone.utc)
        if expiry > datetime.now(timezone.utc):
            return "pro"
    return "free"


def user_response(user: User) -> UserResponse:
    plan = effective_plan(user)
    expiry = getattr(user, "pro_until", None) if plan == "pro" else None
    if expiry is not None and expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    return UserResponse(id=str(user.id), name=user.name, email=user.email, plan=plan, subscription_end_date=expiry.isoformat() if expiry else None)


def refresh_expiry() -> datetime:
    return datetime.now(timezone.utc) + timedelta(days=settings.refresh_token_expire_days)


def password_matches(password: str, password_hash: str) -> bool:
    try:
        return verify_password(password, password_hash)
    except (ValueError, TypeError):
        return False


def ensure_unique_email(existing_user: User | None) -> None:
    if existing_user is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="EMAIL_ALREADY_EXISTS")
