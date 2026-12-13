import uuid

import pytest
from sqlalchemy import select

from app.api import payments
from app.core.config import settings
from app.models import User
from app.models.entities import Payment, Subscription

from .support import pro_end
from tests.test_payments import payment_client


@pytest.mark.asyncio
@pytest.mark.parametrize('terminal', ['expire', 'failure', 'deny', 'cancel', 'refund', 'partial_refund', 'chargeback', 'partial_chargeback'])
@pytest.mark.parametrize('success', ['capture', 'settlement'])
async def test_terminal_success_conflict_is_durable_visible_and_blocks_replacement(payment_client, monkeypatch, terminal, success):
    from app.payment_review import review_orders

    monkeypatch.setattr(settings, 'environment', 'sandbox')
    monkeypatch.setattr(settings, 'midtrans_server_key', 'test')
    monkeypatch.setattr(settings, 'midtrans_signature_key', 'test')
    client, sessions = payment_client
    client_id = uuid.uuid4()
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=client_id, order_id='conflict-order', transaction_status=terminal, gross_amount=25000, redirect_url='https://app.sandbox.midtrans.com/old'))
        await db.commit()

    async def provider(method, url, body=None):
        assert method == 'GET'
        return {'order_id': 'conflict-order', 'gross_amount': '25000', 'transaction_status': success, 'status_code': '200'}

    monkeypatch.setattr(payments, 'midtrans_request', provider)
    assert (await client.get('/v1/payments/conflict-order')).status_code == 409
    same = await client.post('/v1/payments', json={'client_id': str(client_id)})
    assert same.status_code == 409
    assert same.json()['detail'] == 'PAYMENT_TERMINAL_REVIEW_REQUIRED'
    assert [row['order_id'] for row in (await review_orders(sessions))['orders']] == ['conflict-order']
    # A later provider observation cannot clear the durable hold.
    assert (await client.get('/v1/payments/conflict-order')).status_code == 409
    response = await client.post('/v1/payments', json={'client_id': str(uuid.uuid4())})
    assert response.status_code == 409
    assert response.json()['detail'] == 'PAYMENT_CHECKOUT_UNRESOLVED'
    async with sessions() as db:
        assert (await db.scalar(select(Payment))).transaction_status == 'review_required'
        assert await pro_end(db, (await db.scalar(select(User))).id) is None
        assert await db.scalar(select(Subscription)) is None
