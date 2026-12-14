import hashlib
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
@pytest.mark.parametrize('terminal', ['expire', 'failure'])
@pytest.mark.parametrize('success', ['capture', 'settlement'])
@pytest.mark.parametrize('pending_first', [False, True])
async def test_stale_provider_responses_do_not_revive_terminal_order(payment_client, monkeypatch, terminal, success, pending_first):
    monkeypatch.setattr(settings, 'midtrans_server_key', 'test')
    monkeypatch.setattr(settings, 'midtrans_signature_key', 'test')
    client, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='terminal-order', transaction_status='pending'))
        await db.commit()
    state = terminal
    async def provider(method, url, body=None):
        return {'order_id': 'terminal-order', 'gross_amount': '25000', 'transaction_status': state, 'status_code': '200'}
    monkeypatch.setattr(payments, 'midtrans_request', provider)
    assert (await client.get('/v1/payments/terminal-order')).json()['status'] == terminal
    if pending_first:
        state = 'pending'
        assert (await client.get('/v1/payments/terminal-order')).json()['status'] == terminal
    state = success
    assert (await client.get('/v1/payments/terminal-order')).json()['detail'] == 'PAYMENT_TERMINAL_REVIEW_REQUIRED'
    signature = hashlib.sha512(b'terminal-order20025000test').hexdigest()
    response = await client.post('/v1/payments/webhook', json={'order_id': 'terminal-order', 'status_code': '200', 'gross_amount': '25000', 'signature_key': signature})
    # A conflicting success cannot be safely classified as stale or current.
    assert response.status_code == 409
    assert response.json()['detail'] == 'PAYMENT_TERMINAL_REVIEW_REQUIRED'
    async with sessions() as db:
        assert (await db.scalar(select(Payment))).transaction_status == 'review_required'
        assert await pro_end(db, (await db.scalar(select(User))).id) is None
        assert await db.scalar(select(Subscription)) is None


@pytest.mark.asyncio
@pytest.mark.parametrize('terminal', ['failure', 'expire', 'deny', 'cancel'])
async def test_missing_provider_record_reports_stored_terminal_status(payment_client, monkeypatch, terminal):
    """A failed payment whose Midtrans record is gone must not read as an outage.

    Midtrans answers an unknown order with HTTP 200 + status_code "404", and it
    also purges old transactions. Pressing "Periksa status" on such a row used to
    raise 503 PAYMENT_SERVICE_UNAVAILABLE, which the app rendered as "Layanan
    pembayaran belum tersedia" — telling the user the payment service was down
    when the real answer was the outcome already stored locally.
    """
    monkeypatch.setattr(settings, 'midtrans_server_key', 'test')
    monkeypatch.setattr(settings, 'midtrans_signature_key', 'test')
    client, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='vanished-order', transaction_status=terminal))
        await db.commit()

    async def provider(method, url, body=None):
        return None

    monkeypatch.setattr(payments, 'midtrans_request', provider)
    response = await client.get('/v1/payments/vanished-order')
    assert response.status_code == 200, response.text
    assert response.json()['status'] == terminal
    async with sessions() as db:
        assert await pro_end(db, (await db.scalar(select(User))).id) is None
        assert await db.scalar(select(Subscription)) is None


@pytest.mark.asyncio
async def test_missing_provider_record_for_a_mid_checkout_order_is_still_an_outage(payment_client, monkeypatch):
    # The counterpart: an order we believe is still being set up has no local
    # outcome to report, so the 503 must stay rather than inventing a status.
    monkeypatch.setattr(settings, 'midtrans_server_key', 'test')
    monkeypatch.setattr(settings, 'midtrans_signature_key', 'test')
    client, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='created-order', transaction_status='created'))
        await db.commit()

    async def provider(method, url, body=None):
        return None

    monkeypatch.setattr(payments, 'midtrans_request', provider)
    response = await client.get('/v1/payments/created-order')
    assert response.status_code == 503
    assert response.json()['detail'] == 'PAYMENT_SERVICE_UNAVAILABLE'


@pytest.mark.asyncio
async def test_reconciliation_job_reports_terminal_success_conflict(payment_client, monkeypatch):
    from app.payment_reconciliation import reconcile_all
    monkeypatch.setattr(settings, 'midtrans_server_key', 'test')
    monkeypatch.setattr(settings, 'midtrans_signature_key', 'test')
    _, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='conflict', transaction_status='expire'))
        await db.commit()
    async def provider(method, url, body=None):
        return {'order_id': 'conflict', 'gross_amount': '25000', 'transaction_status': 'settlement', 'status_code': '200'}
    monkeypatch.setattr(payments, 'midtrans_request', provider)
    result = await reconcile_all(sessions)
    assert result['failed_orders'] == ['conflict']
    async with sessions() as db:
        assert (await db.scalar(select(Payment))).transaction_status == 'review_required'
        assert await db.scalar(select(Subscription)) is None
