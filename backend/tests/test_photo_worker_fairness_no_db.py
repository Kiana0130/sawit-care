import uuid

import pytest
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy import select

from app.models.entities import PhotoCleanupJob
from app.services import photo_cleanup


@pytest.mark.asyncio
async def test_scheduled_batch_makes_progress_on_retries_with_new_jobs(tmp_path, monkeypatch):
    engine = create_async_engine('sqlite+aiosqlite:///:memory:')
    async with engine.begin() as conn:
        await conn.run_sync(lambda sync: PhotoCleanupJob.__table__.create(sync))
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    retry_id = uuid.uuid4()
    async with sessions() as session:
        session.add(PhotoCleanupJob(id=retry_id, user_id=uuid.uuid4(), image_object_key='retry', attempts=5))
        session.add_all(PhotoCleanupJob(id=uuid.uuid4(), user_id=uuid.uuid4(), image_object_key='new', attempts=0) for _ in range(100))
        await session.commit()
    processed = []
    monkeypatch.setattr(photo_cleanup, '_unlink_job', lambda job: processed.append(job.image_object_key))
    async with sessions() as session:
        await photo_cleanup.process_cleanup_jobs(session)
    assert 'retry' in processed
    assert 'new' in processed
    assert len(processed) == 100
    async with sessions() as session:
        assert await session.get(PhotoCleanupJob, retry_id) is None
        assert len((await session.scalars(select(PhotoCleanupJob))).all()) == 1
    await engine.dispose()


@pytest.mark.asyncio
async def test_failed_retries_do_not_block_new_jobs(tmp_path, monkeypatch):
    engine = create_async_engine('sqlite+aiosqlite:///:memory:')
    async with engine.begin() as conn:
        await conn.run_sync(lambda sync: PhotoCleanupJob.__table__.create(sync))
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions() as session:
        session.add_all(PhotoCleanupJob(id=uuid.uuid4(), user_id=uuid.uuid4(), image_object_key='retry', attempts=1) for _ in range(100))
        session.add(PhotoCleanupJob(id=uuid.uuid4(), user_id=uuid.uuid4(), image_object_key='new', attempts=0))
        await session.commit()
    processed = []
    def unlink(job):
        processed.append(job.image_object_key)
        if job.image_object_key == 'retry':
            raise OSError('unavailable')
    monkeypatch.setattr(photo_cleanup, '_unlink_job', unlink)
    async with sessions() as session:
        failures = await photo_cleanup.process_cleanup_jobs(session)
    assert 'new' in processed
    assert failures == 99
    async with sessions() as session:
        assert len((await session.scalars(select(PhotoCleanupJob))).all()) == 100
    await engine.dispose()
