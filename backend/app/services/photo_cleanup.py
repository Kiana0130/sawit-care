"""Durable, idempotent cleanup of account-deletion photos.

Run periodically with ``python -m app.services.photo_cleanup`` on a host with
access to the same scan storage. Jobs are retained on any failure.
"""
import asyncio
import logging
import os
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import scans
from app.core.database import AsyncSessionLocal
from app.models.entities import PhotoCleanupJob

logger = logging.getLogger(__name__)


def _unlink_job(job: PhotoCleanupJob) -> None:
    root = scans.SCAN_STORAGE_DIR.absolute()
    expected = root / str(job.user_id)
    path = Path(job.image_object_key).absolute()
    # Compare lexically; never follow a user directory symlink, even if it is
    # swapped between validation and deletion. The opened directory descriptor
    # anchors the unlink operation to the verified directory.
    if path.parent != expected or path.name in ('.', '..'):
        raise ValueError('unsafe cleanup path')
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    root_fd = os.open(root, flags)
    try:
        try:
            user_fd = os.open(str(job.user_id), flags, dir_fd=root_fd)
        except FileNotFoundError:
            return
        try:
            try:
                os.unlink(path.name, dir_fd=user_fd)
            except FileNotFoundError:
                pass
        finally:
            os.close(user_fd)
    finally:
        os.close(root_fd)


async def process_cleanup_jobs(session: AsyncSession, *, job_ids=None, limit: int = 100) -> int:
    if type(limit) is not int or not 1 <= limit <= 100:
        raise ValueError('limit must be an integer between 1 and 100')
    jobs = []
    if job_ids is None and limit > 1:
        retries = (select(PhotoCleanupJob).where(PhotoCleanupJob.attempts > 0)
                   .order_by(PhotoCleanupJob.attempts, PhotoCleanupJob.id)
                   .limit(limit // 2).with_for_update(skip_locked=True))
        jobs = list((await session.scalars(retries)).all())
    query = select(PhotoCleanupJob).order_by(PhotoCleanupJob.attempts, PhotoCleanupJob.id).limit(limit - len(jobs)).with_for_update(skip_locked=True)
    if job_ids is not None:
        query = query.where(PhotoCleanupJob.id.in_(job_ids))
    if jobs:
        query = query.where(PhotoCleanupJob.id.not_in([job.id for job in jobs]))
    if len(jobs) < limit:
        jobs.extend((await session.scalars(query)).all())
    failures = 0
    for job in jobs:
        try:
            _unlink_job(job)
        except (OSError, ValueError):
            failures += 1
            job.attempts += 1
            logger.exception('Photo cleanup failed for job %s', job.id)
        else:
            await session.delete(job)
    await session.commit()
    return failures


def verify_worker_storage() -> None:
    """Fail closed unless an operator-provisioned marker identifies the volume."""
    expected = os.environ.get('SCAN_STORAGE_ID', '')
    if not expected or '\n' in expected or len(expected) > 128:
        raise RuntimeError('storage identity is not configured')
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    root_fd = os.open(scans.SCAN_STORAGE_DIR, flags)
    try:
        marker_fd = os.open('.sawit-storage-id', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=root_fd)
        try:
            import stat
            if not stat.S_ISREG(os.fstat(marker_fd).st_mode):
                raise RuntimeError('storage identity marker is not a regular file')
            actual = os.read(marker_fd, 130)
        finally:
            os.close(marker_fd)
    finally:
        os.close(root_fd)
    if actual != (expected + '\n').encode():
        raise RuntimeError('storage identity mismatch')


async def _main() -> None:
    verify_worker_storage()
    async with AsyncSessionLocal() as session:
        failures = await process_cleanup_jobs(session)
        if failures:
            raise RuntimeError(f'{failures} cleanup jobs failed; retained for retry')


if __name__ == '__main__':
    asyncio.run(_main())
