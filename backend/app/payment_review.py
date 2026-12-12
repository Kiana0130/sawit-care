"""List locally unresolved sandbox orders without contacting the provider or changing state."""
import argparse
import asyncio
import json

from sqlalchemy import select

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.entities import Payment


async def review_orders(sessions, limit=100, after=None):
    if not 1 <= limit <= 1000:
        raise ValueError('limit must be between 1 and 1000')
    query = (select(Payment.order_id, Payment.transaction_status.label('status'), Payment.created_at)
             .where(Payment.transaction_status.in_(('created', 'checkout_uncertain', 'pending', 'review_required')))
             .order_by(Payment.order_id).limit(limit + 1))
    if after is not None:
        query = query.where(Payment.order_id > after)
    async with sessions() as db:
        rows = (await db.execute(query)).all()
    page = rows[:limit]
    return {
        'orders': [{'order_id': row.order_id, 'status': row.status,
                    'created_at': row.created_at.isoformat()} for row in page],
        'resume_after': page[-1].order_id if len(rows) > limit else None,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--limit', type=int, default=100)
    parser.add_argument('--after', help='sensitive order ID cursor')
    args = parser.parse_args()
    if settings.environment != 'sandbox':
        parser.error('requires ENVIRONMENT=sandbox')
    if not 1 <= args.limit <= 1000:
        parser.error('limit must be between 1 and 1000')
    print(json.dumps(asyncio.run(review_orders(AsyncSessionLocal, args.limit, args.after))))


if __name__ == '__main__':
    main()
