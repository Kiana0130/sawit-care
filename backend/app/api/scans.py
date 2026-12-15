from datetime import date, datetime, time, timedelta, timezone
import base64
import binascii
from io import BytesIO
import json
import logging
import os
from pathlib import Path
from typing import Annotated
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import attach_entitlement, effective_plan, get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models import DailyScanUsage, Scan, User
from app.models.entities import ConditionClass
from app.services.image_quality import quality_reasons

router = APIRouter(prefix="/scans", tags=["scans"])
logger = logging.getLogger(__name__)
dashboard_router = APIRouter(prefix="/dashboard", tags=["dashboard"])
# settings.scan_storage_dir lets a deployment point at a persistent volume;
# SCAN_STORAGE_DIR stays supported for tests that monkeypatch it.
SCAN_STORAGE_DIR = Path(settings.scan_storage_dir or os.getenv("SCAN_STORAGE_DIR") or Path(__file__).resolve().parents[2] / "uploads" / "scans")
ALLOWED_CONTENT_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
MAX_FILE_SIZE = 10 * 1024 * 1024
MAX_IMAGE_SIDE = 2048
WITA = ZoneInfo("Asia/Makassar")
# A class is only reported when the model reaches this confidence. Lowered from 75
# to 60 because field photos under plantation lighting often land in the 60-75 band
# on an otherwise correct leaf, and 75 was rejecting valid results.
CONFIDENCE_THRESHOLD = 60
# SRS 1.3.4: the free plan allows this many scans per WITA day.
FREE_DAILY_SCAN_LIMIT = 5


def serialize_scan(scan: Scan) -> dict:
    condition = scan.condition_class
    return {
        "id": str(scan.id), "client_id": str(scan.client_id), "status": scan.status,
        "tree_id": str(scan.tree_id) if scan.tree_id else None,
        "disease": condition.name if condition else None,
        "category": condition.category if condition else None,
        "treatment": condition.treatment if condition else None,
        # Only a determined class has a meaningful confidence. The raw score of an
        # undetermined scan is kept in the database for calibration, but exposing
        # it would read as "45% confident that it is undetermined" (NFR-7).
        "confidence": float(scan.confidence) if condition is not None and scan.confidence is not None else None,
        "result_status": scan.result_status,
        "image_url": None,
        "scanned_at": scan.scanned_at.isoformat(),
    }


def _wita_today(now: datetime | None = None) -> date:
    return (now or datetime.now(timezone.utc)).astimezone(WITA).date()


def history_visible(scan: Scan, user: User) -> bool:
    scanned_at = scan.scanned_at
    if scanned_at.tzinfo is None:
        scanned_at = scanned_at.replace(tzinfo=timezone.utc)
    return effective_plan(user) == "pro" or scanned_at >= datetime.now(timezone.utc) - timedelta(days=7)


def require_recovery_visibility(scan: Scan, user: User) -> None:
    if not history_visible(scan, user):
        raise HTTPException(status_code=403, detail="HISTORY_UPGRADE_REQUIRED", headers={"Cache-Control": "no-store"})


async def _read_and_validate_image(image: UploadFile) -> bytes:
    if image.content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(status_code=422, detail="IMAGE_NOT_VALID")
    data = await image.read(MAX_FILE_SIZE + 1)
    if len(data) > MAX_FILE_SIZE:
        raise HTTPException(status_code=413, detail="FILE_TOO_LARGE")
    try:
        from PIL import Image, UnidentifiedImageError
    except ImportError:
        logger.exception("Image validation unavailable: Pillow could not be imported")
        raise HTTPException(status_code=503, detail="IMAGE_VALIDATION_UNAVAILABLE") from None
    try:
        with Image.open(BytesIO(data)) as decoded:
            decoded.verify()
        with Image.open(BytesIO(data)) as decoded:
            if decoded.format not in {"JPEG", "PNG", "WEBP"} or max(decoded.size) > MAX_IMAGE_SIDE:
                raise HTTPException(status_code=422, detail="IMAGE_NOT_VALID")
            # verify() alone does not decode JPEG pixels and misses truncation.
            decoded.load()
            reasons = quality_reasons(decoded)
            if reasons:
                raise HTTPException(status_code=422, detail={"code": "IMAGE_NOT_VALID", "reasons": reasons})
    except HTTPException:
        raise
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError):
        raise HTTPException(status_code=422, detail="IMAGE_NOT_VALID") from None
    return data


async def _record_progress(session: AsyncSession, tree_id: UUID, scan: Scan) -> None:
    """Compare this scan with the previous scan of the same tree (FR-24, SDD progress_records).

    Only healthy vs not-healthy transitions are reported; anything else is STABLE,
    because the model exposes one class per photo and no severity scale.
    """
    from app.models.entities import ProgressRecord

    # Only scans that precede this one in time can be its "previous". A scan may be
    # linked to a tree long after it was taken, and comparing against a newer scan
    # would report the trend backwards.
    previous = await session.scalar(
        select(Scan).where(
            Scan.tree_id == tree_id,
            Scan.id != scan.id,
            or_(Scan.scanned_at < scan.scanned_at,
                and_(Scan.scanned_at == scan.scanned_at, Scan.id < scan.id)),
        ).order_by(Scan.scanned_at.desc(), Scan.id.desc()).limit(1)
    )
    if previous is None:
        return
    # "Belum dapat ditentukan" is the absence of a diagnosis, not evidence of a
    # worsening tree. Comparing against it would invent a trend (NFR-7 forbids
    # claiming a condition that the model could not determine).
    if previous.status == "pending" or scan.status == "pending":
        return
    def healthy(item: Scan) -> bool:
        return item.status == "healthy"
    if healthy(previous) == healthy(scan):
        trend = "STABLE"
    elif healthy(scan):
        trend = "IMPROVING"
    else:
        trend = "WORSENING"
    # Re-linking a scan must not append a second pair for the same comparison.
    already = await session.scalar(
        select(ProgressRecord.id).where(
            ProgressRecord.tree_id == tree_id,
            ProgressRecord.previous_scan_id == previous.id,
            ProgressRecord.current_scan_id == scan.id,
        )
    )
    if already is not None:
        return
    session.add(ProgressRecord(
        tree_id=tree_id, previous_scan_id=previous.id, current_scan_id=scan.id, trend=trend,
    ))


async def _lock_daily_usage(session: AsyncSession, user_id: UUID, today: date) -> None:
    # A conflict-safe insert followed by a write locks the daily row for the
    # entire transaction on PostgreSQL and SQLite, including its first use.
    dialect = session.get_bind().dialect.name
    if dialect == "postgresql":
        from sqlalchemy.dialects.postgresql import insert
    elif dialect == "sqlite":
        from sqlalchemy.dialects.sqlite import insert
    else:
        raise RuntimeError(f"Unsupported scan quota database dialect: {dialect}")
    await session.execute(insert(DailyScanUsage).values(
        user_id=user_id, usage_date=today, scan_count=0,
    ).on_conflict_do_nothing(index_elements=[DailyScanUsage.user_id, DailyScanUsage.usage_date]))
    await session.execute(update(DailyScanUsage).where(
        DailyScanUsage.user_id == user_id, DailyScanUsage.usage_date == today,
    ).values(scan_count=DailyScanUsage.scan_count))


@dashboard_router.get("/summary")
async def dashboard_summary(
    current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
):
    filters = [Scan.user_id == current_user.id]
    if effective_plan(current_user) != "pro":
        filters.append(Scan.scanned_at >= datetime.now(timezone.utc) - timedelta(days=7))
    # Aggregated in SQL: loading every scan into memory would not scale once a PRO
    # account has thousands of records.
    total, healthy, sick, pending = (await session.execute(
        select(
            func.count(Scan.id),
            func.count(Scan.id).filter(Scan.status == "healthy"),
            func.count(Scan.id).filter(Scan.status == "sick"),
            func.count(Scan.id).filter(Scan.status == "pending"),
        ).where(*filters)
    )).one()
    last_updated_at = await session.scalar(select(func.max(Scan.scanned_at)).where(*filters))
    # Trees that currently hold at least one scan classified as sick.
    sick_tree_count = await session.scalar(
        select(func.count(func.distinct(Scan.tree_id))).where(*filters, Scan.status == "sick", Scan.tree_id.is_not(None))
    ) or 0
    return {
        "total_scans": total,
        "healthy_scans": healthy,
        "sick_scans": sick,
        "pending_scans": pending,
        "sick_tree_count": sick_tree_count,
        "last_updated_at": last_updated_at,
    }


@router.get("/quota")
async def get_scan_quota(
    current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
):
    today = _wita_today()
    used = await session.scalar(select(DailyScanUsage.scan_count).where(
        DailyScanUsage.user_id == current_user.id, DailyScanUsage.usage_date == today,
    )) or 0
    limit = None if effective_plan(current_user) == "pro" else FREE_DAILY_SCAN_LIMIT
    return {
        "date": today.isoformat(), "plan": effective_plan(current_user),
        "limit": limit, "used": used,
        "remaining": None if limit is None else max(0, limit - used),
    }


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_scan(
    client_id: UUID = Form(...), image: UploadFile = File(...),
    # Annotated with a real None default: a bare ``Form(None)`` default leaves the
    # FastAPI sentinel object in place when the endpoint is called directly, and
    # that sentinel is truthy, so it would be queried as a condition code.
    condition_code: Annotated[str | None, Form(max_length=50)] = None,
    confidence: Annotated[float | None, Form(ge=0, le=100)] = None,
    model1_version: Annotated[str | None, Form(max_length=50)] = None,
    model2_version: Annotated[str | None, Form(max_length=50)] = None,
    current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
):
    user_id = current_user.id
    # The user lock also serializes matching client IDs across midnight.
    await session.execute(update(User).where(User.id == user_id).values(id=User.id, updated_at=User.updated_at))
    locked_user = await session.scalar(select(User).where(User.id == user_id).execution_options(populate_existing=True))
    await attach_entitlement(session, locked_user)
    plan = effective_plan(locked_user)
    today = _wita_today()
    await _lock_daily_usage(session, user_id, today)
    existing = await session.scalar(select(Scan).where(
        Scan.user_id == user_id, Scan.client_id == client_id,
    ).options(selectinload(Scan.condition_class)))
    if existing:
        require_recovery_visibility(existing, locked_user)
        return serialize_scan(existing)
    usage = await session.get(DailyScanUsage, (user_id, today))
    if usage is None:
        raise RuntimeError("Daily scan usage row was not created")
    if plan != "pro" and usage.scan_count >= FREE_DAILY_SCAN_LIMIT:
        raise HTTPException(status_code=429, detail="SCAN_QUOTA_EXCEEDED")
    image_data = await _read_and_validate_image(image)
    extension = ALLOWED_CONTENT_TYPES.get(image.content_type)
    if extension is None:
        raise HTTPException(status_code=422, detail="IMAGE_NOT_VALID")
    # Model 2 runs on the device; the server stores its verdict, it never infers.
    condition = None
    score: float | None = None
    top_code: str | None = None
    if condition_code:
        top_code = condition_code
        condition = await session.scalar(select(ConditionClass).where(ConditionClass.code == condition_code))
        if condition is None:
            raise HTTPException(status_code=422, detail="INVALID_CONDITION_CODE")
        if confidence is None:
            raise HTTPException(status_code=422, detail="INVALID_CONFIDENCE")
        score = confidence
    scan_status = "pending"
    result_status = "UNDETERMINED"
    if condition is not None and score is not None:
        # SRS 1.3.2: only a class at or above the threshold is a valid result.
        if score >= CONFIDENCE_THRESHOLD:
            scan_status = "healthy" if condition.code == "SEHAT" else "sick"
            result_status = "CLASSIFIED"
        else:
            condition = None
    scan_id = uuid4()
    storage_dir = SCAN_STORAGE_DIR / str(current_user.id)
    storage_dir.mkdir(parents=True, exist_ok=True)
    image_path = storage_dir / f"{scan_id}.{extension}"
    scan = Scan(
        id=scan_id, client_id=client_id, user_id=current_user.id,
        image_path=str(image_path), status=scan_status, scanned_at=datetime.now(timezone.utc),
        condition_class_id=condition.id if condition is not None else None,
        confidence=round(score, 2) if score is not None else None,
        top_condition_code=top_code,
        result_status=result_status,
        model1_version=model1_version,
        model2_version=model2_version,
    )
    session.add(scan)
    commit_started = False
    try:
        image_path.write_bytes(image_data)
        await session.flush()
        usage.scan_count += 1
        # No progress record here: a scan is created without a tree, and it is
        # linked later via PUT /trees/{tree_id}/scans/{scan_id}, which records the
        # comparison. A tree_id check at this point was always false.
        commit_started = True
        await session.commit()
    except Exception:
        try:
            await session.rollback()
        except Exception:
            # A failed rollback does not establish the transaction's outcome.
            logger.exception("Scan rollback failed; preserving photo %s", image_path)
        else:
            if not commit_started:
                image_path.unlink(missing_ok=True)
            else:
                # Rollback after a commit error cannot undo an already committed row.
                logger.warning("Scan commit outcome unknown; preserving photo %s", image_path)
        raise
    await session.refresh(scan)
    stored = await session.scalar(
        select(Scan).where(Scan.id == scan_id).options(selectinload(Scan.condition_class))
    )
    if stored is None:
        raise HTTPException(status_code=503, detail="SCAN_SAVE_UNCONFIRMED")
    return serialize_scan(stored)


@router.get("")
async def list_scans(
    status_filter: str = Query("all", alias="status", pattern="^(all|healthy|sick|pending)$"),
    sort: str = Query("latest", pattern="^(latest|oldest)$"),
    page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
    cursor: str | None = Query(None, max_length=1024),
    start_date: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    end_date: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db),
):
    try:
        start_day = date.fromisoformat(start_date) if start_date is not None else None
        end_day = date.fromisoformat(end_date) if end_date is not None else None
    except ValueError:
        raise HTTPException(status_code=422, detail="INVALID_DATE_RANGE") from None
    if (start_day is None) != (end_day is None) or (start_day and end_day and (start_day > end_day or start_day == date.min or end_day == date.max)):
        raise HTTPException(status_code=422, detail="INVALID_DATE_RANGE")
    query = select(Scan).where(Scan.user_id == current_user.id).options(selectinload(Scan.condition_class))
    if start_day and end_day:
        start = datetime.combine(start_day, time.min, WITA).astimezone(timezone.utc)
        end = datetime.combine(end_day + timedelta(days=1), time.min, WITA).astimezone(timezone.utc)
        query = query.where(Scan.scanned_at >= start, Scan.scanned_at < end)
    if effective_plan(current_user) != "pro":
        query = query.where(Scan.scanned_at >= datetime.now(timezone.utc) - timedelta(days=7))
    if status_filter == "healthy":
        query = query.where(Scan.status == "healthy")
    elif status_filter == "sick":
        query = query.where(Scan.status == "sick")
    elif status_filter == "pending":
        query = query.where(Scan.status == "pending")
    total = await session.scalar(select(func.count()).select_from(query.subquery())) or 0
    if cursor:
        try:
            payload = json.loads(base64.urlsafe_b64decode(cursor + '=' * (-len(cursor) % 4)))
            cursor_time = datetime.fromisoformat(payload['time'])
            cursor_id = UUID(payload['id'])
            if payload['sort'] != sort or payload['status'] != status_filter or payload['start'] != start_date or payload['end'] != end_date:
                raise ValueError('cursor filters changed')
        except (ValueError, TypeError, KeyError, AttributeError, binascii.Error, UnicodeDecodeError):
            raise HTTPException(status_code=422, detail='INVALID_CURSOR') from None
        if sort == 'latest':
            query = query.where(or_(Scan.scanned_at < cursor_time, and_(Scan.scanned_at == cursor_time, Scan.id < cursor_id)))
        else:
            query = query.where(or_(Scan.scanned_at > cursor_time, and_(Scan.scanned_at == cursor_time, Scan.id > cursor_id)))
    order = Scan.scanned_at.desc() if sort == "latest" else Scan.scanned_at.asc()
    tie_order = Scan.id.desc() if sort == "latest" else Scan.id.asc()
    items = list((await session.scalars(query.order_by(order, tie_order).offset(0 if cursor else (page - 1) * page_size).limit(page_size + 1))).all())
    has_more = len(items) > page_size
    items = items[:page_size]
    next_cursor = None
    if has_more:
        last = items[-1]
        payload = {'time': last.scanned_at.isoformat(), 'id': str(last.id), 'sort': sort, 'status': status_filter, 'start': start_date, 'end': end_date}
        next_cursor = base64.urlsafe_b64encode(json.dumps(payload, separators=(',', ':')).encode()).decode().rstrip('=')
    return {"items": [serialize_scan(scan) for scan in items], "page": page,
            "page_size": page_size, "total": total, "has_more": has_more, "next_cursor": next_cursor}


@router.get("/by-client/{client_id}")
async def get_scan_by_client_id(
    client_id: UUID, response: Response, current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    scan = await session.scalar(select(Scan).where(
        Scan.client_id == client_id, Scan.user_id == current_user.id,
    ).options(selectinload(Scan.condition_class)))
    if scan is None:
        raise HTTPException(status_code=404, detail="RESOURCE_NOT_FOUND", headers={"Cache-Control": "no-store"})
    require_recovery_visibility(scan, current_user)
    response.headers["Cache-Control"] = "no-store"
    return serialize_scan(scan)


@router.get("/{scan_id}")
async def get_scan(
    scan_id: UUID, current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    scan = await session.scalar(select(Scan).where(
        Scan.id == scan_id, Scan.user_id == current_user.id,
    ).options(selectinload(Scan.condition_class)))
    if scan is None or not history_visible(scan, current_user):
        raise HTTPException(status_code=404, detail="RESOURCE_NOT_FOUND")
    return serialize_scan(scan)


@router.get("/{scan_id}/photo")
async def get_scan_photo(
    scan_id: UUID, current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    scan = await session.scalar(select(Scan).where(Scan.id == scan_id, Scan.user_id == current_user.id))
    if scan is None or not history_visible(scan, current_user):
        raise HTTPException(status_code=404, detail="RESOURCE_NOT_FOUND")
    image_path = Path(scan.image_path)
    if not image_path.is_file():
        raise HTTPException(status_code=404, detail="RESOURCE_NOT_FOUND")
    from fastapi.responses import FileResponse
    mime_type = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}.get(image_path.suffix.lower(), "application/octet-stream")
    return FileResponse(image_path, media_type=mime_type, filename=image_path.name)


@router.delete("/{scan_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_scan(
    scan_id: UUID, current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    scan = await session.scalar(select(Scan).where(Scan.id == scan_id, Scan.user_id == current_user.id))
    if scan is None:
        raise HTTPException(status_code=404, detail="RESOURCE_NOT_FOUND")
    # The cleanup record and scan deletion must commit together; the worker
    # can retry after a crash or a temporary filesystem failure.
    from app.models.entities import PhotoCleanupJob
    from app.services.photo_cleanup import process_cleanup_jobs

    job = PhotoCleanupJob(user_id=scan.user_id, image_path=scan.image_path)
    session.add(job)
    await session.flush()
    job_id = job.id
    await session.delete(scan)
    await session.commit()
    try:
        await process_cleanup_jobs(session, job_ids=[job_id], limit=1)
    except Exception:
        await session.rollback()
        logger.exception("Immediate photo cleanup failed for scan %s", scan_id)
