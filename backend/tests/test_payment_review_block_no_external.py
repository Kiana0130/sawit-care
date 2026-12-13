import uuid

import pytest
from sqlalchemy import select

from app.api import payments
from app.core.config import settings
from app.models import User
from app.models.entities import Payment
from tests.test_payments import payment_client


@pytest.mark.asyncio
@pytest.mark.parametrize('status', ['created', 'pending'])
async def test_review_blocks_existing_other_checkout(payment_client, monkeypatch, status):
    monkeypatch.setattr(settings, 'environment', 'sandbox')
    monkeypatch.setattr(settings, 'midtrans_server_key', 'test')
    monkeypatch.setattr(settings, 'midtrans_signature_key', 'test')
    async def no_provider(*args, **kwargs):
        pytest.fail('review hold must block provider checkout')
    monkeypatch.setattr(payments, 'midtrans_request', no_provider)
    client, sessions = payment_client
    client_id = uuid.uuid4()
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add_all([
            Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='review', transaction_status='review_required'),
            Payment(user_id=user.id, client_id=client_id, order_id='other', transaction_status=status,
                    redirect_url='https://app.sandbox.midtrans.com/old' if status == 'pending' else None),
        ])
        await db.commit()
    response = await client.post('/v1/payments', json={'client_id': str(client_id)})
    assert response.status_code == 409
    assert response.json()['detail'] == 'PAYMENT_CHECKOUT_UNRESOLVED'
