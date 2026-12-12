from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import attach_entitlement, ensure_unique_email, get_current_user, password_matches, refresh_expiry, user_response
from app.core.config import settings
from app.core.database import get_db
from app.core.email_conflict import is_email_conflict
from app.core.rate_limit import limit_account_requests
from app.core.security import (
    create_access_token,
    create_refresh_token,
    hash_password,
    hash_refresh_token,
    password_needs_rehash,
)
from app.models import RefreshToken, User
from app.models.entities import UserDevice
from app.schemas.auth import AuthResponse, LoginRequest, RefreshRequest, TokenResponse, RegisterRequest, UserResponse

router = APIRouter(prefix="/auth", tags=["auth"])


async def _bind_device(db: AsyncSession, user: User, device_id: str) -> bool:
    """Mark this device active and every other device inactive (FR-32).

    Returns True when another device was active, meaning the caller must revoke
    that device's sessions.
    """
    now = datetime.now(timezone.utc)
    others_active = await db.scalar(
        select(UserDevice.id).where(
            UserDevice.user_id == user.id,
            UserDevice.device_identifier != device_id,
            UserDevice.is_active.is_(True),
        ).limit(1)
    )
    await db.execute(update(UserDevice).where(
        UserDevice.user_id == user.id, UserDevice.device_identifier != device_id,
    ).values(is_active=False))
    existing = await db.scalar(select(UserDevice).where(
        UserDevice.user_id == user.id, UserDevice.device_identifier == device_id,
    ))
    if existing is None:
        db.add(UserDevice(user_id=user.id, device_identifier=device_id, is_active=True,
                          registered_at=now, last_active_at=now))
    else:
        existing.is_active = True
        existing.last_active_at = now
    return others_active is not None


async def _revoke_sessions(db: AsyncSession, user: User) -> None:
    """Invalidate every existing token for the account (used when the device changes)."""
    user.session_version += 1
    await db.execute(update(RefreshToken).where(
        RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None),
    ).values(revoked_at=datetime.now(timezone.utc)))


def make_tokens(user: User, raw_refresh: str) -> TokenResponse:
    return TokenResponse(
        access_token=create_access_token(str(user.id), session_version=user.session_version),
        refresh_token=raw_refresh,
        expires_in=settings.access_token_expire_minutes * 60,
    )


def auth_response(user: User, raw_refresh: str) -> AuthResponse:
    return AuthResponse(user=user_response(user), tokens=make_tokens(user, raw_refresh))


async def persist_refresh_token(db: AsyncSession, user: User) -> str:
    raw_refresh, refresh_hash = create_refresh_token()
    db.add(RefreshToken(user_id=user.id, token_hash=refresh_hash, expires_at=refresh_expiry()))
    return raw_refresh


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED, dependencies=[Depends(limit_account_requests)])
async def register(payload: RegisterRequest, db: AsyncSession = Depends(get_db)) -> AuthResponse:
    existing_user = await db.scalar(select(User).where(User.email == payload.email))
    ensure_unique_email(existing_user)

    user = User(name=payload.name, email=payload.email, password_hash=hash_password(payload.password))
    db.add(user)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        if is_email_conflict(exc):
            raise HTTPException(status_code=409, detail="EMAIL_ALREADY_EXISTS") from exc
        raise
    raw_refresh = await persist_refresh_token(db, user)
    if payload.device_id:
        await _bind_device(db, user, payload.device_id)
    await db.commit()
    return auth_response(user, raw_refresh)


@router.post("/login", response_model=AuthResponse, dependencies=[Depends(limit_account_requests)])
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db)) -> AuthResponse:
    user = await db.scalar(select(User).where(User.email == payload.email).with_for_update())
    if user is None or not password_matches(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="INVALID_CREDENTIALS")
    if password_needs_rehash(user.password_hash):
        user.password_hash = hash_password(payload.password)
    await attach_entitlement(db, user)
    # One active device per account (FR-32): signing in elsewhere revokes the
    # previous device's tokens and invalidates its access tokens.
    if payload.device_id and await _bind_device(db, user, payload.device_id):
        await _revoke_sessions(db, user)

    raw_refresh = await persist_refresh_token(db, user)
    await db.commit()
    return auth_response(user, raw_refresh)


@router.post("/refresh", response_model=TokenResponse, dependencies=[Depends(limit_account_requests)])
async def refresh(payload: RefreshRequest, db: AsyncSession = Depends(get_db)) -> TokenResponse:
    token_hash = hash_refresh_token(payload.refresh_token)
    # All session issuance and password changes lock the user first.
    user = await db.scalar(
        select(User).join(RefreshToken, User.id == RefreshToken.user_id)
        .where(RefreshToken.token_hash == token_hash).with_for_update(of=User)
    )
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")
    token = await db.scalar(select(RefreshToken).where(RefreshToken.token_hash == token_hash).with_for_update())
    now = datetime.now(timezone.utc)
    if token is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")
    expires_at = token.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if token.revoked_at is not None or expires_at <= now:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")

    token.revoked_at = now
    raw_refresh = await persist_refresh_token(db, user)
    await db.commit()
    return make_tokens(user, raw_refresh)


@router.get("/me", response_model=UserResponse)
async def me(user: User = Depends(get_current_user)) -> UserResponse:
    return user_response(user)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> None:
    # Serialize with login, refresh, and password changes before revoking.
    previous_version = user.session_version
    user = await db.scalar(select(User).where(User.id == user.id).with_for_update().execution_options(populate_existing=True))
    if user is None or user.session_version != previous_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")
    user.session_version += 1
    result = await db.execute(select(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)))
    for token in result.scalars():
        token.revoked_at = datetime.now(timezone.utc)
    await db.commit()
