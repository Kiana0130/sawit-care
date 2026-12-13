"""Seed scripts must work on an empty database, because a fresh deploy runs them.

The container entrypoint runs `alembic upgrade head && python -m app.seed_plans
&& python -m app.seed_conditions` on every start, so both must be idempotent and
must not depend on data that only exists in a developer's database.
"""
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import seed_conditions, seed_plans
from app.core.database import Base
from app.models import ConditionClass, SubscriptionPlan
from app.plans import PRO_PLANS


@pytest_asyncio.fixture
async def factory(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'seed.sqlite'}")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    # Both modules import AsyncSessionLocal directly, so point them at the test DB.
    monkeypatch.setattr(seed_plans, "AsyncSessionLocal", session_factory)
    monkeypatch.setattr(seed_conditions, "AsyncSessionLocal", session_factory)
    try:
        yield session_factory
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_seed_plans_fills_an_empty_database(factory):
    assert await seed_plans.seed() == len(PRO_PLANS)
    async with factory() as session:
        plans = (await session.scalars(select(SubscriptionPlan).order_by(SubscriptionPlan.duration_days))).all()
    assert len(plans) == len(PRO_PLANS)
    assert [plan.duration_days for plan in plans] == [30, 90, 180, 365]
    assert [plan.price for plan in plans] == [25000, 65000, 120000, 220000]
    assert all(plan.is_active for plan in plans)


@pytest.mark.asyncio
async def test_seed_plans_is_idempotent_and_syncs_prices(factory):
    await seed_plans.seed()
    # Running twice must not duplicate rows.
    await seed_plans.seed()
    async with factory() as session:
        plans = (await session.scalars(select(SubscriptionPlan))).all()
        assert len(plans) == len(PRO_PLANS)
        # And a price change in app/plans.py must propagate on restart.
        plans[0].price = 1
        await session.commit()
    await seed_plans.seed()
    async with factory() as session:
        refreshed = await session.scalar(
            select(SubscriptionPlan).where(SubscriptionPlan.id == PRO_PLANS[0]["plan_id"])
        )
        assert refreshed.price == PRO_PLANS[0]["price"]


@pytest.mark.asyncio
async def test_seed_conditions_adds_all_seven_classes(factory):
    assert await seed_conditions.seed() == len(seed_conditions.CONDITIONS)
    async with factory() as session:
        codes = set((await session.scalars(select(ConditionClass.code))).all())
    # Codes must match the model's output order exactly.
    assert codes == {item["code"] for item in seed_conditions.CONDITIONS}
    assert len(codes) == 7
    assert "SEHAT" in codes and "Leaf_Spot" in codes


@pytest.mark.asyncio
async def test_seed_conditions_keeps_edited_text(factory):
    """Re-running must not overwrite text an agronomy reviewer has corrected."""
    await seed_conditions.seed()
    async with factory() as session:
        row = await session.scalar(select(ConditionClass).where(ConditionClass.code == "SEHAT"))
        row.treatment = "Teks yang sudah dikoreksi ahli."
        await session.commit()
    assert await seed_conditions.seed() == 0
    async with factory() as session:
        row = await session.scalar(select(ConditionClass).where(ConditionClass.code == "SEHAT"))
        assert row.treatment == "Teks yang sudah dikoreksi ahli."
