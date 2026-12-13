"""Seed the PRO subscription plans.

Idempotent: existing rows are updated to match app/plans.py so a price change
propagates without duplicating rows. Run: python -m app.seed_plans
"""
import asyncio

from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.entities import SubscriptionPlan
from app.plans import PRO_PLANS


async def seed() -> int:
    changed = 0
    async with AsyncSessionLocal() as session:
        for plan in PRO_PLANS:
            existing = await session.scalar(select(SubscriptionPlan).where(SubscriptionPlan.id == plan["plan_id"]))
            if existing is None:
                session.add(SubscriptionPlan(
                    id=plan["plan_id"], name=plan["name"],
                    duration_days=plan["duration_days"], price=plan["price"], is_active=True,
                ))
                changed += 1
            else:
                existing.name = plan["name"]
                existing.duration_days = plan["duration_days"]
                existing.price = plan["price"]
                existing.is_active = True
                changed += 1
        await session.commit()
    return changed


if __name__ == "__main__":
    print(f"subscription_plans synced: {asyncio.run(seed())}")
