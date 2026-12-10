import pytest
import pytest_asyncio
from sqlalchemy import insert, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.rate_limit import account_rate_limits
from app.rate_limit_cleanup import cleanup_expired


@pytest_asyncio.fixture
async def sessions():
    engine = create_async_engine('sqlite+aiosqlite:///:memory:')
    async with engine.begin() as conn:
        await conn.run_sync(account_rate_limits.create)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest.mark.asyncio
async def test_cleanup_is_bounded_and_preserves_active_windows(sessions):
    async with sessions() as db:
        await db.execute(insert(account_rate_limits), [
            {'key': 'old1', 'window_start': 1, 'count': 5},
            {'key': 'old2', 'window_start': 2, 'count': 5},
            {'key': 'old3', 'window_start': 3, 'count': 5},
            {'key': 'active', 'window_start': 9941, 'count': 10},
        ])
        await db.commit()
    assert await cleanup_expired(sessions, now=10000, batch_size=2) == 2
    async with sessions() as db:
        assert set((await db.scalars(select(account_rate_limits.c.key))).all()) == {'old3', 'active'}
    assert await cleanup_expired(sessions, now=10000, batch_size=2) == 1
    assert await cleanup_expired(sessions, now=10000, batch_size=2) == 0


@pytest.mark.asyncio
@pytest.mark.parametrize('size', [0, -1, 1001])
async def test_cleanup_rejects_invalid_bounds(sessions, size):
    with pytest.raises(ValueError):
        await cleanup_expired(sessions, now=10000, batch_size=size)
