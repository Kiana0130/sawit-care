"""Backfill progress_records for scans that were linked before the fix.

Linking a scan to a tree (PUT /trees/{id}/scans/{scan_id}) used to set tree_id
without recording a trend pair, so progress tracking showed nothing for trees
that already had several scans. Run this once after deploying the fix:

    python -m app.backfill_progress

It is safe to re-run: pairs that already exist are skipped.
"""
import asyncio
from uuid import UUID

from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models import Scan, Tree
from app.models.entities import ProgressRecord


def trend_for(previous: Scan, current: Scan) -> str | None:
    """Trend label, or None when either scan has no diagnosis to compare."""
    # An undetermined scan is not evidence of change, so it yields no trend.
    if previous.status == 'pending' or current.status == 'pending':
        return None
    previous_healthy = previous.status == 'healthy'
    current_healthy = current.status == 'healthy'
    if previous_healthy == current_healthy:
        return 'STABLE'
    return 'IMPROVING' if current_healthy else 'WORSENING'


async def backfill() -> tuple[int, int]:
    created = 0
    skipped = 0
    async with AsyncSessionLocal() as session:
        tree_ids = (await session.scalars(select(Tree.id))).all()
        for tree_id in tree_ids:
            scans = (await session.scalars(
                select(Scan).where(Scan.tree_id == tree_id)
                .order_by(Scan.scanned_at.asc(), Scan.id.asc())
            )).all()
            for previous, current in zip(scans, scans[1:]):
                exists = await session.scalar(
                    select(ProgressRecord.id).where(
                        ProgressRecord.tree_id == tree_id,
                        ProgressRecord.previous_scan_id == previous.id,
                        ProgressRecord.current_scan_id == current.id,
                    )
                )
                if exists is not None:
                    skipped += 1
                    continue
                trend = trend_for(previous, current)
                if trend is None:
                    skipped += 1
                    continue
                session.add(ProgressRecord(
                    tree_id=tree_id,
                    previous_scan_id=previous.id,
                    current_scan_id=current.id,
                    trend=trend,
                ))
                created += 1
        await session.commit()
    return created, skipped


if __name__ == '__main__':
    made, kept = asyncio.run(backfill())
    print(f'progress records created: {made}, already present: {kept}')
