"""Read-only, point-in-time photo inventory; never use as a deletion list."""
import asyncio
from dataclasses import dataclass
import errno
import json
import os
from pathlib import Path
import re
import stat

from sqlalchemy import select

from app.models.entities import PhotoCleanupJob, Scan

_UUID = r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
_USER = re.compile(_UUID + r'\Z')
_PHOTO = re.compile(_UUID + r'\.(?:jpg|png|webp)\Z')
_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


@dataclass
class Inventory:
    candidates: list[str]
    skipped: int


def inventory(root: Path, references: set[str]) -> Inventory:
    """Inspect only canonical direct children; never open photo contents."""
    candidates = []
    skipped = 0
    root_fd = os.open(root, _FLAGS)
    try:
        for user in sorted(os.listdir(root_fd)):
            if user == '.sawit-storage-id':
                continue
            if not _USER.fullmatch(user):
                skipped += 1
                continue
            try:
                user_fd = os.open(user, _FLAGS, dir_fd=root_fd)
            except OSError as exc:
                # Missing, replaced or non-directory entries are skipped; an
                # access or I/O failure must not masquerade as a full scan.
                if exc.errno not in (errno.ENOENT, errno.ENOTDIR, errno.ELOOP):
                    raise
                skipped += 1
                continue
            try:
                for name in sorted(os.listdir(user_fd)):
                    if not _PHOTO.fullmatch(name):
                        skipped += 1
                        continue
                    try:
                        info = os.stat(name, dir_fd=user_fd, follow_symlinks=False)
                    except FileNotFoundError:
                        skipped += 1
                        continue
                    if not stat.S_ISREG(info.st_mode):
                        skipped += 1
                        continue
                    if str(root / user / name) not in references:
                        candidates.append(f'{user}/{name}')
            finally:
                os.close(user_fd)
    finally:
        os.close(root_fd)
    return Inventory(candidates, skipped)


def report(result: Inventory, *, include_identifiers: bool = False) -> dict:
    output = {
        'warning': 'Candidates only, not proof of orphanhood or authorization to delete; identifiers are sensitive.',
        'candidate_count': len(result.candidates),
        'skipped_entries': result.skipped,
        'writer_coordination': 'none',
        'deletion_safe': False,
    }
    if include_identifiers:
        output['candidates'] = result.candidates
    return output


async def _main(*, include_identifiers: bool = False) -> None:
    # Delayed imports avoid opening a session or reading settings on import.
    from app.api.scans import SCAN_STORAGE_DIR
    from app.core.database import AsyncSessionLocal
    from app.services.photo_cleanup import verify_worker_storage

    verify_worker_storage()
    async with AsyncSessionLocal() as session:
        scan_keys = (await session.scalars(select(Scan.image_object_key))).all()
        job_keys = (await session.scalars(select(PhotoCleanupJob.image_object_key))).all()
    result = inventory(SCAN_STORAGE_DIR, set(scan_keys) | set(job_keys))
    print(json.dumps(report(result, include_identifiers=include_identifiers)))


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--include-identifiers', action='store_true',
                        help='Include sensitive relative candidate paths in output')
    args = parser.parse_args()
    try:
        asyncio.run(_main(include_identifiers=args.include_identifiers))
    except Exception:
        # Do not leak storage paths, database URLs, or identifiers in errors.
        raise SystemExit('Inventory failed; no report produced. Check configuration and access securely.') from None
