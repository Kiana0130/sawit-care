"""Opt-in PostgreSQL migration and locking tests; never use the app database.

Set RATE_LIMIT_TEST_DATABASE_URL to a loopback-only disposable PostgreSQL URL
whose database is named disposable_rate_review. Each run uses a new schema.
"""
import asyncio
import importlib.util
import os
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import pytest
import pytest_asyncio
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import insert, select, text, update
from starlette.requests import Request

import app.core.rate_limit as limiter
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.rate_limit import account_rate_limits
from app.rate_limit_cleanup import cleanup_expired


@pytest_asyncio.fixture
async def pg():
    url = os.getenv('RATE_LIMIT_TEST_DATABASE_URL')
    if not url:
        pytest.skip('requires a disposable PostgreSQL instance')
    parsed = urlsplit(url)
    if parsed.hostname not in ('127.0.0.1', 'localhost', '::1') or parsed.path != '/disposable_rate_review':
        raise ValueError('test URL must use loopback and disposable_rate_review database')
    schema = 'rate_test_' + uuid4().hex
    admin = create_async_engine(url)
    async with admin.begin() as conn:
        await conn.execute(text(f'CREATE SCHEMA {schema}'))
    engine = create_async_engine(url, connect_args={'server_settings': {'search_path': schema}})
    try:
        yield engine, async_sessionmaker(engine, expire_on_commit=False)
    finally:
        await engine.dispose()
        async with admin.begin() as conn:
            await conn.execute(text(f'DROP SCHEMA {schema} CASCADE'))
        await admin.dispose()


def migration(name):
    path = Path(__file__).resolve().parents[1] / 'alembic/versions' / name
    spec = importlib.util.spec_from_file_location(name[:-3], path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.asyncio
async def test_migration_creates_rate_limit_table_and_index_on_postgres(pg):
    """The consolidated baseline (0011) owns the rate-limit table.

    The earlier 0009/0010 migrations were merged into 0011, which is deliberately
    irreversible, so this checks the resulting schema instead of a round trip.
    """
    engine, _ = pg
    baseline = migration('0011_sdd_schema.py')
    async with engine.begin() as conn:
        def run(sync):
            baseline.op = Operations(MigrationContext.configure(sync))
            baseline.upgrade()
            table = sync.scalar(text(
                "SELECT count(*) FROM information_schema.tables "
                "WHERE table_schema = current_schema() AND table_name = 'account_rate_limits'"
            ))
            assert table == 1
            index = sync.scalar(text(
                "SELECT count(*) FROM pg_indexes WHERE schemaname = current_schema() "
                "AND indexname = 'ix_account_rate_limits_window_start'"
            ))
            assert index == 1
        await conn.run_sync(run)


async def create_table(engine):
    async with engine.begin() as conn:
        await conn.run_sync(account_rate_limits.create)


@pytest.mark.asyncio
async def test_concurrent_refresh_is_not_deleted(pg):
    engine, sessions = pg
    await create_table(engine)
    async with sessions() as s:
        await s.execute(insert(account_rate_limits).values(key='k', window_start=1, count=10))
        await s.commit()
    async with sessions() as updater:
        await updater.execute(update(account_rate_limits).where(account_rate_limits.c.key == 'k').values(window_start=9999, count=1))
        task = asyncio.create_task(cleanup_expired(sessions, now=10000))
        await asyncio.sleep(.2)
        assert not task.done(), 'cleanup should wait for the row lock'
        await updater.commit()
        assert await asyncio.wait_for(task, 5) == 0
    async with sessions() as s:
        assert (await s.execute(select(account_rate_limits.c.window_start, account_rate_limits.c.count))).one() == (9999, 1)


@pytest.mark.asyncio
async def test_upsert_waiting_for_cleanup_recreates_counter(pg, monkeypatch):
    engine, sessions = pg
    await create_table(engine)
    monkeypatch.setattr(limiter.time, 'time', lambda: 9999)
    request = Request({'type': 'http', 'method': 'POST', 'path': '/login', 'query_string': b'', 'headers': [], 'client': ('127.0.0.1', 1234), 'server': ('localhost', 80), 'scheme': 'http'})
    import hashlib
    key = hashlib.sha256(b'/login|127.0.0.1').hexdigest()
    async with sessions() as s:
        await s.execute(insert(account_rate_limits).values(key=key, window_start=1, count=10))
        await s.commit()
    # Intercept cleanup's commit after its real DELETE has acquired the lock.
    deleted = asyncio.Event()
    release = asyncio.Event()
    class HeldSession:
        def __init__(self):
            self.session = sessions()
        async def __aenter__(self):
            await self.session.__aenter__()
            return self
        async def __aexit__(self, *args):
            return await self.session.__aexit__(*args)
        async def execute(self, stmt):
            result = await self.session.execute(stmt)
            deleted.set()
            await release.wait()
            return result
        async def commit(self):
            await self.session.commit()
    cleanup = asyncio.create_task(cleanup_expired(HeldSession, now=10000))
    try:
        await asyncio.wait_for(deleted.wait(), 5)
        async def run_request():
            async with sessions() as s:
                await limiter.limit_account_requests(request, s)
        task = asyncio.create_task(run_request())
        await asyncio.sleep(.2)
        assert not task.done(), 'upsert should wait for the deleting transaction'
        release.set()
        assert await asyncio.wait_for(cleanup, 5) == 1
        await asyncio.wait_for(task, 5)
    finally:
        release.set()
        if not cleanup.done():
            await cleanup
    async with sessions() as s:
        assert (await s.execute(select(account_rate_limits.c.window_start, account_rate_limits.c.count))).one() == (9999, 1)
