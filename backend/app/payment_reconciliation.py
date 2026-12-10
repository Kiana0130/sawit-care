"""Operator-invoked sandbox reconciliation; no checkout requests are made."""
import argparse
import asyncio
import json

from sqlalchemy import select, text

from app.api import payments
from app.core.database import AsyncSessionLocal
from app.core.config import settings
from app.models.entities import Payment


async def reconcile_all(sessions, batch_size=100, max_orders=100, after=None):
    if batch_size < 1 or batch_size > 1000:
        raise ValueError('batch_size must be between 1 and 1000')
    if not 1 <= max_orders <= 1000:
        raise ValueError('max_orders must be between 1 and 1000')
    payments.configured()
    checked = 0
    failed_orders = []
    cursor = after
    while checked < max_orders:
        async with sessions() as db:
            query = select(Payment.order_id).order_by(Payment.order_id).limit(min(batch_size, max_orders - checked))
            if cursor is not None:
                query = query.where(Payment.order_id > cursor)
            orders = list((await db.scalars(query)).all())
        if not orders:
            break
        for order in orders:
            checked += 1
            async with sessions() as db:
                try:
                    await payments.reconcile(order, db, review_reversals=True)
                except Exception:
                    await db.rollback()
                    failed_orders.append(order)
        cursor = orders[-1]
    return {'checked': checked, 'failed': len(failed_orders), 'failed_orders': failed_orders,
            'resume_after': cursor if checked == max_orders else None}


async def run_locked(sessions, batch_size, max_orders, after):
    engine = sessions.kw['bind']
    if engine.dialect.name != 'postgresql':
        raise RuntimeError('reconciliation requires PostgreSQL advisory locking')
    # A dedicated transaction holds the lock across per-order commits. Closing
    # the connection rolls it back, releasing the lock even on cancellation or
    # failure; session locks can otherwise leak into a pooled connection.
    async with engine.connect() as conn:
        acquired = await conn.scalar(text('SELECT pg_try_advisory_xact_lock(734927318)'))
        if not acquired:
            raise RuntimeError('another reconciliation job is running')
        return await reconcile_all(sessions, batch_size, max_orders, after)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--batch-size', type=int, default=100)
    parser.add_argument('--max-orders', type=int, default=100)
    parser.add_argument('--after')
    parser.add_argument('--apply', action='store_true', help='acknowledge status changes and entitlement risks')
    args = parser.parse_args()
    if settings.environment != 'sandbox' or not args.apply:
        parser.error('requires ENVIRONMENT=sandbox and explicit --apply')
    if not 1 <= args.batch_size <= 1000 or not 1 <= args.max_orders <= 1000:
        parser.error('batch-size and max-orders must be between 1 and 1000')
    result = asyncio.run(run_locked(AsyncSessionLocal, args.batch_size, args.max_orders, args.after))
    print(json.dumps(result))
    return 1 if result['failed'] else 0


if __name__ == '__main__':
    raise SystemExit(main())
