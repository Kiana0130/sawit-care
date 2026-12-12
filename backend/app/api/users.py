from datetime import datetime, timezone
import logging

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import attach_entitlement, get_current_user, password_matches, user_response
from app.core.database import get_db
from app.core.email_conflict import is_email_conflict
from app.core.rate_limit import limit_account_requests
from app.core.security import hash_password
from app.models import RefreshToken, Scan, User
from app.models.entities import PhotoCleanupJob
from app.services.photo_cleanup import process_cleanup_jobs
from app.schemas.auth import UserResponse
from app.schemas.user import ChangePasswordRequest, DeleteAccountRequest, UpdateProfileRequest

router = APIRouter(prefix="/users", tags=["users"])
logger = logging.getLogger(__name__)


@router.get("/me", response_model=UserResponse)
async def get_profile(user: User = Depends(get_current_user)) -> UserResponse:
    return user_response(user)


@router.patch("/me", response_model=UserResponse)
async def update_profile(
    payload: UpdateProfileRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> UserResponse:
    previous_version = user.session_version
    locked_user = await db.scalar(select(User).where(User.id == user.id).with_for_update().execution_options(populate_existing=True))
    if locked_user is None or locked_user.session_version != previous_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")
    user = locked_user
    await attach_entitlement(db, user)
    # No email ownership verification flow exists yet; do not change login identity.
    if payload.email is not None and payload.email != user.email:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="EMAIL_CHANGE_REQUIRES_VERIFICATION")
    if payload.name is not None:
        user.name = payload.name
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        if is_email_conflict(exc):
            raise HTTPException(status_code=409, detail="EMAIL_ALREADY_EXISTS") from exc
        raise
    await db.refresh(user)
    return user_response(user)


@router.post("/me/password", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(limit_account_requests)])
async def change_password(
    payload: ChangePasswordRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    # Reload after acquiring the same lock used by login and refresh.
    previous_version = user.session_version
    user = await db.scalar(select(User).where(User.id == user.id).with_for_update().execution_options(populate_existing=True))
    if user is None or user.session_version != previous_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")
    if not password_matches(payload.current_password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="CURRENT_PASSWORD_INVALID")
    user.password_hash = hash_password(payload.new_password)
    user.session_version += 1
    await db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)).values(revoked_at=datetime.now(timezone.utc)))
    await db.commit()


@router.delete("/me", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(limit_account_requests)])
async def delete_account(
    payload: DeleteAccountRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    if payload.confirmation != "HAPUS":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="INVALID_DELETE_CONFIRMATION")
    previous_version = user.session_version
    await db.execute(update(User).where(User.id == user.id).values(id=User.id, updated_at=User.updated_at))
    user = await db.scalar(select(User).where(User.id == user.id).with_for_update().execution_options(populate_existing=True))
    if user is None or user.session_version != previous_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")
    if not password_matches(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="CURRENT_PASSWORD_INVALID")
    user_id = user.id
    keys = list((await db.scalars(select(Scan.image_path).where(Scan.user_id == user_id))).all())
    jobs = [PhotoCleanupJob(user_id=user_id, image_path=key) for key in keys]
    db.add_all(jobs)
    await db.flush()
    job_ids = [job.id for job in jobs]
    await db.delete(user)
    await db.commit()
    # This is only an optimization; jobs were committed with account deletion.
    try:
        await process_cleanup_jobs(db, job_ids=job_ids[:100], limit=100)
    except Exception:
        await db.rollback()
        logger.exception("Immediate photo cleanup failed for deleted user %s", user_id)
