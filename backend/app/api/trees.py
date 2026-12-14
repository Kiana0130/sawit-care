import base64
import binascii
import json
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from typing import Annotated, Literal
from uuid import UUID
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.exc import IntegrityError

from app.api.dependencies import effective_plan, get_current_user
from app.api.scans import _record_progress, serialize_scan
from app.core.database import get_db
from app.models import Scan, Tree, User
from app.models.entities import ProgressRecord

router = APIRouter(prefix='/trees', tags=['trees'])
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Latitude = Annotated[float, Field(ge=-90, le=90, allow_inf_nan=False)]
Longitude = Annotated[float, Field(ge=-180, le=180, allow_inf_nan=False)]


class TreeCreate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: UUID | None = None
    name: Name
    latitude: Latitude
    longitude: Longitude


def require_pro(user: User = Depends(get_current_user)) -> User:
    if effective_plan(user) != 'pro':
        raise HTTPException(status_code=403, detail='PRO_REQUIRED')
    return user


def serialize(tree: Tree) -> dict:
    return {'id': str(tree.id), 'name': tree.name, 'latitude': float(tree.latitude), 'longitude': float(tree.longitude)}


def _same_coordinate(stored: float, supplied: float) -> bool:
    """Compare a stored Numeric(9,6) value with the float the client sent.

    The column round-trips through Decimal, and a value such as 120.2 is not
    exactly representable as a float, so `Decimal('120.200000') != 120.2`. A
    plain tuple comparison therefore rejected every idempotent replay with
    DUPLICATE_REQUEST instead of returning the tree that already existed.
    """
    try:
        return abs(float(stored) - float(supplied)) <= 1e-6
    except (TypeError, ValueError):
        return False


@router.post('', status_code=201)
async def create_tree(data: TreeCreate, user: User = Depends(require_pro), session: AsyncSession = Depends(get_db)):
    values = data.model_dump(exclude_none=True)
    user_id = user.id
    # Two trees with the same name are indistinguishable on the map and in the
    # timeline, so names must be unique per user (case-insensitive). A retry that
    # reuses its own client id is excluded: it is the same tree, not a duplicate.
    name_taken = select(Tree.id).where(Tree.user_id == user_id, func.lower(Tree.name) == data.name.lower())
    if data.id is not None:
        name_taken = name_taken.where(Tree.id != data.id)
    if await session.scalar(name_taken) is not None:
        raise HTTPException(status_code=409, detail='TREE_NAME_TAKEN')
    tree = Tree(user_id=user_id, **values)
    session.add(tree)
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        if data.id is None:
            raise
        existing = await session.scalar(select(Tree).where(Tree.id == data.id, Tree.user_id == user_id))
        if existing is None or existing.name != data.name \
                or not _same_coordinate(existing.latitude, data.latitude) \
                or not _same_coordinate(existing.longitude, data.longitude):
            raise HTTPException(status_code=409, detail='DUPLICATE_REQUEST')
        return serialize(existing)
    await session.refresh(tree)
    return serialize(tree)


class TreeUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    name: Name | None = None
    latitude: Latitude | None = None
    longitude: Longitude | None = None


async def owned_tree(tree_id: UUID, user: User, session: AsyncSession, lock: bool = False) -> Tree:
    query = select(Tree).where(Tree.id == tree_id, Tree.user_id == user.id)
    if lock:
        query = query.with_for_update()
    tree = await session.scalar(query)
    if tree is None:
        raise HTTPException(status_code=404, detail='RESOURCE_NOT_FOUND')
    return tree


@router.get('')
async def list_trees(page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
                     user: User = Depends(require_pro), session: AsyncSession = Depends(get_db)):
    query = select(Tree).where(Tree.user_id == user.id)
    total = await session.scalar(select(func.count()).select_from(query.subquery())) or 0
    trees = (await session.scalars(query.order_by(Tree.created_at.desc(), Tree.id).offset((page - 1) * page_size).limit(page_size))).all()
    return {'items': [serialize(tree) for tree in trees], 'page': page, 'page_size': page_size, 'total': total, 'has_more': page * page_size < total}


@router.get('/{tree_id}')
async def get_tree(tree_id: UUID, user: User = Depends(require_pro), session: AsyncSession = Depends(get_db)):
    return serialize(await owned_tree(tree_id, user, session))


@router.get('/{tree_id}/timeline')
async def tree_timeline(tree_id: UUID, page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
                        order: Literal['oldest', 'newest'] = 'oldest',
                        cursor: str | None = Query(None, min_length=1, max_length=512),
                        user: User = Depends(require_pro), session: AsyncSession = Depends(get_db)):
    await owned_tree(tree_id, user, session)
    query = select(Scan).where(Scan.tree_id == tree_id, Scan.user_id == user.id).options(selectinload(Scan.condition_class))
    total = await session.scalar(select(func.count()).select_from(query.subquery())) or 0
    if cursor is not None:
        try:
            data = json.loads(base64.b64decode(cursor + '=' * (-len(cursor) % 4), altchars=b'-_', validate=True))
            if not isinstance(data, list) or len(data) != 4 or not all(isinstance(value, str) for value in data) or data[0] != str(tree_id) or data[1] != order or page != 1:
                raise ValueError('invalid cursor')
            timestamp, scan_id = datetime.fromisoformat(data[2]), UUID(data[3])
        except (ValueError, TypeError, UnicodeDecodeError, binascii.Error, OverflowError):
            raise HTTPException(status_code=422, detail='INVALID_CURSOR')
        if order == 'oldest':
            query = query.where(or_(Scan.scanned_at > timestamp, and_(Scan.scanned_at == timestamp, Scan.id > scan_id)))
        else:
            query = query.where(or_(Scan.scanned_at < timestamp, and_(Scan.scanned_at == timestamp, Scan.id < scan_id)))
    ordering = (Scan.scanned_at.asc(), Scan.id.asc()) if order == 'oldest' else (Scan.scanned_at.desc(), Scan.id.desc())
    scans = (await session.scalars(query.order_by(*ordering).offset((page - 1) * page_size).limit(page_size + 1))).all()
    has_more = len(scans) > page_size
    scans = scans[:page_size]
    next_cursor = None
    if has_more:
        last = scans[-1]
        payload = json.dumps([str(tree_id), order, last.scanned_at.isoformat(), str(last.id)], separators=(',', ':'))
        next_cursor = base64.urlsafe_b64encode(payload.encode()).decode().rstrip('=')
    return {'items': [serialize_scan(scan) for scan in scans], 'page': page, 'page_size': page_size, 'total': total, 'has_more': has_more, 'next_cursor': next_cursor}


@router.get('/{tree_id}/progress')
async def tree_progress(tree_id: UUID, user: User = Depends(require_pro), session: AsyncSession = Depends(get_db)):
    """Trend history for one tree (FR-24). Newest first."""
    await owned_tree(tree_id, user, session)
    rows = (await session.scalars(
        select(ProgressRecord).where(ProgressRecord.tree_id == tree_id)
        .order_by(ProgressRecord.created_at.desc()).limit(100)
    )).all()
    return {'items': [
        {
            'id': str(row.id),
            'previous_scan_id': str(row.previous_scan_id),
            'current_scan_id': str(row.current_scan_id),
            'trend': row.trend,
            'created_at': row.created_at.isoformat(),
        }
        for row in rows
    ]}


@router.patch('/{tree_id}')
async def update_tree(tree_id: UUID, data: TreeUpdate, user: User = Depends(require_pro), session: AsyncSession = Depends(get_db)):
    values = data.model_dump(exclude_unset=True)
    if not values or any(value is None for value in values.values()):
        raise HTTPException(status_code=422, detail='INVALID_INPUT')
    tree = await owned_tree(tree_id, user, session, lock=True)
    new_name = values.get('name')
    if new_name is not None and new_name.lower() != tree.name.lower():
        duplicate = await session.scalar(
            select(Tree.id).where(
                Tree.user_id == user.id,
                func.lower(Tree.name) == new_name.lower(),
                Tree.id != tree.id,
            )
        )
        if duplicate is not None:
            raise HTTPException(status_code=409, detail='TREE_NAME_TAKEN')
    for key, value in values.items():
        setattr(tree, key, value)
    await session.commit()
    return serialize(tree)


@router.delete('/{tree_id}', status_code=204)
async def delete_tree(tree_id: UUID, user: User = Depends(require_pro), session: AsyncSession = Depends(get_db)):
    tree = await owned_tree(tree_id, user, session, lock=True)
    # Explicitly detach as well as using the FK, including for SQLite without FK enforcement.
    await session.execute(update(Scan).where(Scan.tree_id == tree.id).values(tree_id=None))
    await session.delete(tree)
    await session.commit()


@router.put('/{tree_id}/scans/{scan_id}', status_code=204)
async def associate_scan(tree_id: UUID, scan_id: UUID, user: User = Depends(require_pro), session: AsyncSession = Depends(get_db)):
    await owned_tree(tree_id, user, session, lock=True)
    result = await session.execute(
        update(Scan).where(
            Scan.id == scan_id, Scan.user_id == user.id,
            (Scan.tree_id.is_(None)) | (Scan.tree_id == tree_id),
        ).values(tree_id=tree_id)
    )
    if not result.rowcount:
        scan = await session.scalar(select(Scan.id).where(Scan.id == scan_id, Scan.user_id == user.id))
        if scan is None:
            raise HTTPException(status_code=404, detail='RESOURCE_NOT_FOUND')
        raise HTTPException(status_code=409, detail='SCAN_ALREADY_LINKED')
    # Linking is the normal way a scan joins a tree, so the trend pair must be
    # recorded here as well; otherwise progress tracking stays empty forever.
    linked = await session.scalar(select(Scan).where(Scan.id == scan_id))
    if linked is not None:
        await _record_progress(session, tree_id, linked)
    await session.commit()


@router.delete('/{tree_id}/scans/{scan_id}', status_code=204)
async def unlink_scan(tree_id: UUID, scan_id: UUID, user: User = Depends(require_pro), session: AsyncSession = Depends(get_db)):
    await owned_tree(tree_id, user, session, lock=True)
    scan = await session.scalar(select(Scan).where(Scan.id == scan_id, Scan.user_id == user.id, Scan.tree_id == tree_id).with_for_update())
    if scan is None:
        raise HTTPException(status_code=404, detail='RESOURCE_NOT_FOUND')
    scan.tree_id = None
    await session.commit()
