"""Delete a bounded batch of old account rate-limit counters."""
import argparse
import asyncio
import json
import time

from sqlalchemy import delete, select

from app.core.database import AsyncSessionLocal
from app.core.rate_limit import account_rate_limits

# Retain expired counters for an hour to allow for modest clock skew.
RETENTION_SECONDS = 3600


async def cleanup_expired(sessions, *, now, batch_size=500):
    if not 1 <= batch_size <= 1000:
        raise ValueError('batch_size must be between 1 and 1000')
    cutoff = now - RETENTION_SECONDS
    table = account_rate_limits
    candidates = (select(table.c.key).where(table.c.window_start <= cutoff)
                  .order_by(table.c.window_start, table.c.key).limit(batch_size))
    # Recheck expiry after any concurrent upsert has finished waiting on locks.
    stmt = (delete(table).where(table.c.key.in_(candidates), table.c.window_start <= cutoff)
            .returning(table.c.key))
    async with sessions() as db:
        deleted = len((await db.execute(stmt)).all())
        await db.commit()
    return deleted


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--batch-size', type=int, default=500)
    parser.add_argument('--apply', action='store_true', help='confirm deletion')
    args = parser.parse_args()
    if not args.apply or not 1 <= args.batch_size <= 1000:
        parser.error('requires --apply and batch-size between 1 and 1000')
    deleted = asyncio.run(cleanup_expired(AsyncSessionLocal, now=int(time.time()), batch_size=args.batch_size))
    print(json.dumps({'deleted': deleted}))


if __name__ == '__main__':
    main()
