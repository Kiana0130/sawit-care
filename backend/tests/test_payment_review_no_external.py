import importlib.util
import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.database import Base
from app.models.entities import Payment, Subscription, User


@pytest.mark.asyncio
async def test_review_lists_only_unresolved_orders_with_bounded_cursor_and_no_mutation(tmp_path):
    assert importlib.util.find_spec('app.payment_review') is not None, 'read-only payment review command missing'
    from app.payment_review import review_orders
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'review.db'}")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        async with sessions() as db:
            user = User(id=uuid.uuid4(), name='private name', email='private@example.test', password_hash='secret')
            db.add(user)
            for order, status in [('a', 'created'), ('b', 'checkout_uncertain'), ('c', 'pending'), ('d', 'settlement'), ('e', 'review_required')]:
                db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id=order, transaction_status=status, gross_amount=25000, redirect_url='https://secret.example/token'))
            await db.commit()
        first = await review_orders(sessions, limit=2)
        assert [item['order_id'] for item in first['orders']] == ['a', 'b']
        assert all(set(item) == {'order_id', 'status', 'created_at'} for item in first['orders'])
        assert first['resume_after'] == 'b'
        second = await review_orders(sessions, limit=2, after=first['resume_after'])
        assert [item['order_id'] for item in second['orders']] == ['c', 'e']
        assert second['resume_after'] is None
        async with sessions() as db:
            assert [(p.order_id, p.transaction_status) for p in (await db.scalars(select(Payment).order_by(Payment.order_id))).all()] == [('a', 'created'), ('b', 'checkout_uncertain'), ('c', 'pending'), ('d', 'settlement'), ('e', 'review_required')]
            assert (await db.scalars(select(Subscription))).all() == []
    finally:
        await engine.dispose()


def test_cli_requires_sandbox_and_valid_limit_before_database(monkeypatch, capsys):
    from app import payment_review
    monkeypatch.setattr(payment_review.settings, 'environment', 'production')
    monkeypatch.setattr('sys.argv', ['review'])
    with pytest.raises(SystemExit) as exc:
        payment_review.main()
    assert exc.value.code == 2
    assert 'sandbox' in capsys.readouterr().err
    monkeypatch.setattr(payment_review.settings, 'environment', 'sandbox')
    monkeypatch.setattr('sys.argv', ['review', '--limit', '1001'])
    with pytest.raises(SystemExit) as exc:
        payment_review.main()
    assert exc.value.code == 2
