"""Progress-trend rules (FR-24 / NFR-7).

Two behaviours are easy to get wrong and are pinned here:

* An undetermined scan ("Belum Dapat Ditentukan") must not create a trend. It is
  the absence of a diagnosis, so comparing it against a healthy or sick scan
  would invent a worsening/stable claim the model never made.
* A scan linked to a tree long after it was taken must only be compared with
  scans that precede it, never with a newer one, otherwise the trend is reported
  backwards.
"""
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api import scans as scan_api
from app.api.scans import _record_progress
from app.core.database import Base
from app.models import ProgressRecord, Scan, Tree, User


@pytest_asyncio.fixture
async def db(tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'progress.sqlite'}")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as session:
        user = User(id=uuid.uuid4(), name="Farmer", email=f"{uuid.uuid4()}@example.com", password_hash="x")
        session.add(user)
        await session.flush()
        tree = Tree(id=uuid.uuid4(), user_id=user.id, name="Blok A", latitude=-1.2, longitude=116.8)
        session.add(tree)
        await session.commit()
        yield session, user, tree
    await engine.dispose()


def make_scan(user, tree, *, status: str, when: datetime) -> Scan:
    return Scan(
        id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=user.id, tree_id=tree.id,
        image_path="unused", status=status, scanned_at=when,
    )


async def trends(session, tree) -> list[tuple[str, str, str]]:
    rows = (await session.scalars(
        select(ProgressRecord).where(ProgressRecord.tree_id == tree.id)
        .order_by(ProgressRecord.created_at)
    )).all()
    return [(str(r.previous_scan_id), str(r.current_scan_id), r.trend) for r in rows]


@pytest.mark.asyncio
async def test_healthy_to_sick_is_worsening(db):
    session, user, tree = db
    base = datetime(2026, 3, 1, tzinfo=timezone.utc)
    first = make_scan(user, tree, status="healthy", when=base)
    second = make_scan(user, tree, status="sick", when=base + timedelta(days=1))
    session.add_all([first, second])
    await session.flush()
    await _record_progress(session, tree.id, second)
    await session.commit()
    assert await trends(session, tree) == [(str(first.id), str(second.id), "WORSENING")]


@pytest.mark.asyncio
async def test_sick_to_healthy_is_improving(db):
    session, user, tree = db
    base = datetime(2026, 3, 1, tzinfo=timezone.utc)
    first = make_scan(user, tree, status="sick", when=base)
    second = make_scan(user, tree, status="healthy", when=base + timedelta(days=1))
    session.add_all([first, second])
    await session.flush()
    await _record_progress(session, tree.id, second)
    await session.commit()
    assert [row[2] for row in await trends(session, tree)] == ["IMPROVING"]


@pytest.mark.asyncio
async def test_undetermined_scan_records_no_trend(db):
    session, user, tree = db
    base = datetime(2026, 3, 1, tzinfo=timezone.utc)
    healthy = make_scan(user, tree, status="healthy", when=base)
    undetermined = make_scan(user, tree, status="pending", when=base + timedelta(days=1))
    session.add_all([healthy, undetermined])
    await session.flush()
    # "Belum dapat ditentukan" is not evidence that the tree got worse.
    await _record_progress(session, tree.id, undetermined)
    await session.commit()
    assert await trends(session, tree) == []


@pytest.mark.asyncio
async def test_previous_undetermined_also_records_no_trend(db):
    session, user, tree = db
    base = datetime(2026, 3, 1, tzinfo=timezone.utc)
    undetermined = make_scan(user, tree, status="pending", when=base)
    sick = make_scan(user, tree, status="sick", when=base + timedelta(days=1))
    session.add_all([undetermined, sick])
    await session.flush()
    await _record_progress(session, tree.id, sick)
    await session.commit()
    assert await trends(session, tree) == []


@pytest.mark.asyncio
async def test_linking_an_old_scan_never_compares_against_a_newer_one(db):
    session, user, tree = db
    base = datetime(2026, 3, 1, tzinfo=timezone.utc)
    old = make_scan(user, tree, status="sick", when=base)
    newer = make_scan(user, tree, status="healthy", when=base + timedelta(days=10))
    session.add_all([old, newer])
    await session.flush()
    # The user links the older scan afterwards: it has no predecessor in time, so
    # no pair may be written (a pair here would claim "sick -> healthy" backwards).
    await _record_progress(session, tree.id, old)
    await session.commit()
    assert await trends(session, tree) == []


@pytest.mark.asyncio
async def test_relinking_the_same_scan_does_not_duplicate_the_pair(db):
    session, user, tree = db
    base = datetime(2026, 3, 1, tzinfo=timezone.utc)
    first = make_scan(user, tree, status="healthy", when=base)
    second = make_scan(user, tree, status="healthy", when=base + timedelta(days=1))
    session.add_all([first, second])
    await session.flush()
    await _record_progress(session, tree.id, second)
    await _record_progress(session, tree.id, second)
    await session.commit()
    assert len(await trends(session, tree)) == 1
