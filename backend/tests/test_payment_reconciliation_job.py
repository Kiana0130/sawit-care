import importlib.util
import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.database import Base
from app.models import User
from app.models.entities import Payment, Subscription


@pytest.mark.asyncio
async def test_missed_notification_job_reconciles_all_pages_and_is_idempotent(tmp_path, monkeypatch):
    assert importlib.util.find_spec('app.payment_reconciliation') is not None
    from app.payment_reconciliation import reconcile_all
    from app.api import payments
    from app.core.config import settings

    monkeypatch.setattr(settings, 'midtrans_server_key', 'sandbox-test')
    monkeypatch.setattr(settings, 'midtrans_signature_key', 'sandbox-test')
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'job.db'}")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        async with sessions() as db:
            user = User(id=uuid.uuid4(), name='test', email='job@example.com', password_hash='unused')
            db.add(user)
            for order in ('one', 'two'):
                db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id=order, transaction_status='pending', gross_amount=25000))
            await db.commit()
        async def request(method, url, body=None):
            order = url.split('/')[-2]
            return {'order_id': order, 'gross_amount': '25000', 'transaction_status': 'settlement', 'status_code': '200'}
        monkeypatch.setattr(payments, 'midtrans_request', request)
        for _ in range(2):
            result = await reconcile_all(sessions, batch_size=1)
            assert result['checked'] == 2
            assert result['failed'] == 0
        async with sessions() as db:
            assert len((await db.scalars(select(Subscription))).all()) == 2
            assert all(p.transaction_status == 'settlement' for p in (await db.scalars(select(Payment))).all())
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_failed_order_is_reported_and_does_not_block_later_orders(tmp_path, monkeypatch):
    from fastapi import HTTPException
    from app.payment_reconciliation import reconcile_all
    from app.api import payments
    from app.core.config import settings
    monkeypatch.setattr(settings, "midtrans_server_key", "sandbox-test")
    monkeypatch.setattr(settings, "midtrans_signature_key", "sandbox-test")
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'failure.db'}")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        async with sessions() as db:
            user = User(id=uuid.uuid4(), name="test", email="failure@example.com", password_hash="unused")
            db.add(user)
            for order in ("bad", "good"):
                db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id=order, transaction_status="pending", gross_amount=25000))
            await db.commit()
        async def request(method, url, body=None):
            order = url.split("/")[-2]
            if order == "bad":
                raise HTTPException(503, "PAYMENT_SERVICE_UNAVAILABLE")
            return {"order_id": order, "gross_amount": "25000", "transaction_status": "settlement", "status_code": "200"}
        monkeypatch.setattr(payments, "midtrans_request", request)
        result = await reconcile_all(sessions, batch_size=1)
        assert result["failed_orders"] == ["bad"]
        assert result["failed"] == 1
        async with sessions() as db:
            assert (await db.scalar(select(Payment).where(Payment.order_id == "good"))).transaction_status == "settlement"
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_unstarted_provider_404_is_reported_for_manual_review(tmp_path, monkeypatch):
    from app.payment_reconciliation import reconcile_all
    from app.api import payments
    from app.core.config import settings
    monkeypatch.setattr(settings, "midtrans_server_key", "sandbox-test")
    monkeypatch.setattr(settings, "midtrans_signature_key", "sandbox-test")
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'missing.db'}")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        async with sessions() as db:
            user = User(id=uuid.uuid4(), name="test", email="missing@example.com", password_hash="unused")
            db.add(user)
            db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id="missing", transaction_status="checkout_uncertain", gross_amount=25000))
            await db.commit()
        async def request(method, url, body=None):
            return None
        monkeypatch.setattr(payments, "midtrans_request", request)
        result = await reconcile_all(sessions)
        assert result["failed_orders"] == ["missing"]
        async with sessions() as db:
            assert (await db.scalar(select(Payment))).transaction_status == "checkout_uncertain"
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_job_bounds_work_and_reports_resume_cursor(tmp_path, monkeypatch):
    from app.payment_reconciliation import reconcile_all
    from app.api import payments
    monkeypatch.setattr(payments, "configured", lambda: None)
    seen = []
    async def reconcile(order, db, review_reversals=False):
        seen.append(order)
    monkeypatch.setattr(payments, "reconcile", reconcile)
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'limit.db'}")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        async with sessions() as db:
            user = User(id=uuid.uuid4(), name="test", email="limit@example.com", password_hash="unused")
            db.add(user)
            for order in ("a", "b", "c"):
                db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id=order, transaction_status="pending", gross_amount=25000))
            await db.commit()
        result = await reconcile_all(sessions, batch_size=2, max_orders=2)
        assert seen == ["a", "b"]
        assert result["resume_after"] == "b"
        await reconcile_all(sessions, max_orders=2, after=result["resume_after"])
        assert seen == ["a", "b", "c"]
    finally:
        await engine.dispose()


def test_cli_requires_explicit_sandbox_and_apply(monkeypatch):
    from app import payment_reconciliation as job
    monkeypatch.setattr(job.settings, "environment", "production")
    monkeypatch.setattr("sys.argv", ["job", "--apply"])
    with pytest.raises(SystemExit):
        job.main()
    monkeypatch.setattr(job.settings, "environment", "sandbox")
    monkeypatch.setattr("sys.argv", ["job"])
    with pytest.raises(SystemExit):
        job.main()


@pytest.mark.asyncio
async def test_job_refuses_unconfirmed_reversal_of_granted_payment(tmp_path, monkeypatch):
    from app.payment_reconciliation import reconcile_all
    from app.api import payments
    monkeypatch.setattr(payments, "configured", lambda: None)
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'stale.db'}")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        async with sessions() as db:
            user = User(id=uuid.uuid4(), name="test", email="stale@example.com", password_hash="unused")
            db.add(user)
            db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id="stale", transaction_status="pending", gross_amount=25000))
            await db.commit()
        state = "settlement"
        async def request(method, url, body=None):
            return {"order_id": "stale", "gross_amount": "25000", "transaction_status": state, "status_code": "200"}
        monkeypatch.setattr(payments, "midtrans_request", request)
        assert (await reconcile_all(sessions))["failed"] == 0
        state = "refund"
        assert (await reconcile_all(sessions))["failed_orders"] == ["stale"]
        async with sessions() as db:
            assert (await db.scalar(select(Payment))).transaction_status == "settlement"
            assert (await db.scalar(select(Subscription))).revoked_at is None
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_operator_rejects_non_postgres_without_running(tmp_path):
    from app.payment_reconciliation import run_locked
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'lock.db'}")
    try:
        with pytest.raises(RuntimeError, match="PostgreSQL"):
            await run_locked(async_sessionmaker(engine), 1, 1, None)
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_operator_rejects_held_advisory_lock():
    from app.payment_reconciliation import run_locked
    class Connection:
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def scalar(self, query): return False
    class Engine:
        class dialect: name = "postgresql"
        def connect(self): return Connection()
    class Sessions:
        kw = {"bind": Engine()}
    with pytest.raises(RuntimeError, match="another reconciliation"):
        await run_locked(Sessions(), 1, 1, None)


@pytest.mark.asyncio
async def test_advisory_lock_is_transaction_scoped_and_survives_order_commits(monkeypatch):
    from app import payment_reconciliation as job
    statements = []
    class Connection:
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def scalar(self, query):
            statements.append(str(query))
            return True
        async def execute(self, query):
            statements.append(str(query))
    class Engine:
        class dialect: name = "postgresql"
        def connect(self): return Connection()
    class Sessions:
        kw = {"bind": Engine()}
    async def reconcile(*args): return {"checked": 0}
    monkeypatch.setattr(job, "reconcile_all", reconcile)
    assert await job.run_locked(Sessions(), 1, 1, None) == {"checked": 0}
    assert statements == ["SELECT pg_try_advisory_xact_lock(734927318)"]
