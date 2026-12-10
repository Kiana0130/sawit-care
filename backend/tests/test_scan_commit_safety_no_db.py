from io import BytesIO
from uuid import uuid4

import pytest
import pytest_asyncio
from fastapi import UploadFile
from PIL import Image
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.datastructures import Headers

from app.api import scans
from app.core.database import Base
from app.models import DailyScanUsage, Scan, User


@pytest_asyncio.fixture
async def isolated_db(tmp_path, monkeypatch):
    monkeypatch.setattr(scans, "SCAN_STORAGE_DIR", tmp_path / "photos")
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'test.sqlite'}")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    user = User(id=uuid4(), name="Test", email=f"{uuid4()}@example.com", password_hash="unused", plan="free")
    async with factory() as session:
        session.add(user)
        await session.commit()
    yield factory, user
    await engine.dispose()


def upload():
    data = BytesIO()
    image = Image.new("RGB", (32, 32))
    image.putdata([(30, 30, 30) if (x + y) % 2 else (220, 220, 220) for y in range(32) for x in range(32)])
    image.save(data, format="JPEG")
    data.seek(0)
    return UploadFile(file=data, headers=Headers({"content-type": "image/jpeg"}))


@pytest.mark.asyncio
async def test_commit_succeeds_but_acknowledgement_fails_preserves_referenced_photo(isolated_db, monkeypatch):
    factory, user = isolated_db
    client_id = uuid4()
    async with factory() as session:
        real_commit = session.commit
        async def lost_acknowledgement():
            await real_commit()
            raise RuntimeError("commit acknowledgement lost")
        monkeypatch.setattr(session, "commit", lost_acknowledgement)
        with pytest.raises(RuntimeError, match="commit acknowledgement lost"):
            await scans.create_scan(client_id=client_id, image=upload(), current_user=user, session=session)
    async with factory() as check:
        row = await check.scalar(select(Scan).where(Scan.client_id == client_id))
        assert row is not None
        from pathlib import Path
        assert Path(row.image_object_key).is_file()
        usage = await check.get(DailyScanUsage, (user.id, scans._wita_today()))
        assert usage.scan_count == 1


@pytest.mark.asyncio
async def test_failed_rollback_preserves_photo_and_original_error(isolated_db, monkeypatch):
    factory, user = isolated_db
    client_id = uuid4()
    async with factory() as session:
        async def bad_flush(*args, **kwargs):
            raise RuntimeError("flush failed")
        async def bad_rollback():
            raise RuntimeError("rollback failed")
        monkeypatch.setattr(session, "flush", bad_flush)
        monkeypatch.setattr(session, "rollback", bad_rollback)
        with pytest.raises(RuntimeError, match="flush failed"):
            await scans.create_scan(client_id=client_id, image=upload(), current_user=user, session=session)
        assert len(list(scans.SCAN_STORAGE_DIR.rglob("*.jpg"))) == 1
    async with factory() as check:
        assert await check.scalar(select(Scan).where(Scan.client_id == client_id)) is None
        assert await check.get(DailyScanUsage, (user.id, scans._wita_today())) is None


@pytest.mark.asyncio
async def test_flush_failure_with_successful_rollback_removes_uncommitted_photo(isolated_db, monkeypatch):
    factory, user = isolated_db
    client_id = uuid4()
    async with factory() as session:
        async def bad_flush(*args, **kwargs):
            raise RuntimeError("flush failed")
        monkeypatch.setattr(session, "flush", bad_flush)
        with pytest.raises(RuntimeError, match="flush failed"):
            await scans.create_scan(client_id=client_id, image=upload(), current_user=user, session=session)
    assert not list(scans.SCAN_STORAGE_DIR.rglob("*.jpg"))
    async with factory() as check:
        assert await check.scalar(select(Scan).where(Scan.client_id == client_id)) is None
        assert await check.get(DailyScanUsage, (user.id, scans._wita_today())) is None


@pytest.mark.asyncio
async def test_commit_failure_before_commit_preserves_unreferenced_photo(isolated_db, monkeypatch):
    factory, user = isolated_db
    client_id = uuid4()
    async with factory() as session:
        async def bad_commit():
            raise RuntimeError("commit failed")
        monkeypatch.setattr(session, "commit", bad_commit)
        with pytest.raises(RuntimeError, match="commit failed"):
            await scans.create_scan(client_id=client_id, image=upload(), current_user=user, session=session)
    assert len(list(scans.SCAN_STORAGE_DIR.rglob("*.jpg"))) == 1
    async with factory() as check:
        assert await check.scalar(select(Scan).where(Scan.client_id == client_id)) is None
        assert await check.get(DailyScanUsage, (user.id, scans._wita_today())) is None
