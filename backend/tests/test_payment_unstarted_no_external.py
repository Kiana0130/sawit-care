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
@pytest.mark.parametrize('state', ['settlement', 'capture'])
async def test_unstarted_order_never_grants_on_provider_success(payment_client, monkeypatch, state):
    monkeypatch.setattr(settings, 'environment', 'sandbox')
    monkeypatch.setattr(settings, 'midtrans_server_key', 'test')
    monkeypatch.setattr(settings, 'midtrans_signature_key', 'test')
    client, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='unstarted', transaction_status='created', gross_amount=25000))
        await db.commit()

    async def provider(method, url, body=None):
        assert method == 'GET'
        return {'order_id': 'unstarted', 'gross_amount': '25000', 'transaction_status': state, 'status_code': '200'}
    monkeypatch.setattr(payments, 'midtrans_request', provider)
    response = await client.get('/v1/payments/unstarted')
    assert response.status_code == 409
    assert response.json()['detail'] == 'PAYMENT_TERMINAL_REVIEW_REQUIRED'
    async with sessions() as db:
        payment = await db.scalar(select(Payment))
        assert payment.transaction_status == 'review_required'
        client_id = str(payment.client_id)
        assert await pro_end(db, (await db.scalar(select(User))).id) is None
        assert await db.scalar(select(Subscription)) is None
    assert (await client.post('/v1/payments', json={'client_id': client_id})).status_code == 409
    assert (await client.post('/v1/payments', json={'client_id': str(uuid.uuid4())})).status_code == 409
    assert (await client.get('/v1/payments/unstarted')).status_code == 409
