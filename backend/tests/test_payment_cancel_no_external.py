"""Abandoning a checkout must not trap the user on a plan they no longer want.

Before this endpoint existed, one abandoned Snap page (a DANA payment that never
completed, for example) made every later purchase fail with
PAYMENT_CHECKOUT_UNRESOLVED: the user could only resume the old transaction.
"""
import uuid

import pytest
from sqlalchemy import select

from app.api import payments
from app.core.config import settings
from app.models import User
from app.models.entities import Payment, Subscription

from .support import pro_end
from tests.test_payments import payment_client


def sandbox(monkeypatch):
    monkeypatch.setattr(settings, 'environment', 'sandbox')
    monkeypatch.setattr(settings, 'midtrans_server_key', 'test')
    monkeypatch.setattr(settings, 'midtrans_signature_key', 'test')


@pytest.mark.asyncio
async def test_cancelled_checkout_unblocks_the_next_purchase(payment_client, monkeypatch):
    sandbox(monkeypatch)
    client, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='stuck-dana',
                       transaction_status='pending', gross_amount=220000,
                       redirect_url='https://app.sandbox.midtrans.com/snap/v4/redirection/abc'))
        await db.commit()

    async def provider(method, url, body=None):
        assert method == 'GET'
        return {'order_id': 'stuck-dana', 'gross_amount': '220000', 'transaction_status': 'pending'}
    monkeypatch.setattr(payments, 'midtrans_request', provider)

    # The old transaction blocks a new one.
    blocked = await client.post('/v1/payments', json={'client_id': str(uuid.uuid4()), 'plan_code': 'pro_3m'})
    assert blocked.status_code == 409
    assert blocked.json()['detail'] == 'PAYMENT_CHECKOUT_UNRESOLVED'

    cancelled = await client.post('/v1/payments/stuck-dana/cancel')
    assert cancelled.status_code == 200
    assert cancelled.json()['status'] == 'cancel'

    async with sessions() as db:
        payment = await db.scalar(select(Payment).where(Payment.order_id == 'stuck-dana'))
        assert payment.transaction_status == 'cancel'
        assert await db.scalar(select(Subscription)) is None

    # A different plan can now be bought.
    async def checkout(method, url, body=None):
        assert method == 'POST'
        return {'redirect_url': 'https://app.sandbox.midtrans.com/snap/v4/redirection/new'}
    monkeypatch.setattr(payments, 'midtrans_request', checkout)
    fresh = await client.post('/v1/payments', json={'client_id': str(uuid.uuid4()), 'plan_code': 'pro_3m'})
    assert fresh.status_code == 200
    assert fresh.json()['status'] == 'pending'
    assert fresh.json()['plan_code'] == 'pro_3m'


@pytest.mark.asyncio
async def test_cancel_refuses_a_transaction_that_was_already_granted(payment_client, monkeypatch):
    sandbox(monkeypatch)
    client, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        payment = Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='paid',
                          transaction_status='settlement', gross_amount=25000)
        db.add(payment)
        await db.flush()
        db.add(Subscription(user_id=user.id, plan_id=uuid.UUID('00000000-0000-4000-8000-000000000001'),
                            payment_id=payment.id, start_date=payment.created_at, end_date=payment.created_at))
        await db.commit()

    response = await client.post('/v1/payments/paid/cancel')
    assert response.status_code == 409
    assert response.json()['detail'] == 'PAYMENT_ALREADY_PAID'


@pytest.mark.asyncio
async def test_provider_not_found_is_not_a_validation_error(payment_client, monkeypatch):
    """Midtrans answers an unknown order with HTTP 200 and status_code "404".

    Snap only creates the transaction when the payment page is opened, so an
    abandoned checkout legitimately has no provider record. That must read as
    "not started yet", not as a corrupt response: previously it surfaced as
    PAYMENT_STATUS_INVALID, so the user could neither check nor cancel it.
    """
    sandbox(monkeypatch)
    client, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='never-opened',
                       transaction_status='pending', gross_amount=25000,
                       redirect_url='https://app.sandbox.midtrans.com/snap/v4/redirection/abc'))
        await db.commit()

    async def provider(method, url, body=None):
        assert method == 'GET'
        return {'status_code': '404', 'status_message': "Transaction doesn't exist.",
                'transaction_status': None, 'order_id': None, 'gross_amount': None}
    monkeypatch.setattr(payments, 'midtrans_request', provider)

    checked = await client.get('/v1/payments/never-opened')
    assert checked.status_code == 200
    assert checked.json()['status'] == 'pending'

    cancelled = await client.post('/v1/payments/never-opened/cancel')
    assert cancelled.status_code == 200
    assert cancelled.json()['status'] == 'cancel'

    async with sessions() as db:
        payment = await db.scalar(select(Payment).where(Payment.order_id == 'never-opened'))
        assert payment.transaction_status == 'cancel'
        assert await db.scalar(select(Subscription)) is None


@pytest.mark.asyncio
async def test_cancel_grants_when_the_provider_says_it_was_paid(payment_client, monkeypatch):
    """Cancelling must not swallow money: if Midtrans reports settlement the
    subscription is created and the user is told the payment succeeded."""
    sandbox(monkeypatch)
    client, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='late',
                       transaction_status='pending', gross_amount=25000,
                       redirect_url='https://app.sandbox.midtrans.com/snap/v4/redirection/abc'))
        await db.commit()

    async def provider(method, url, body=None):
        return {'order_id': 'late', 'gross_amount': '25000', 'transaction_status': 'settlement', 'status_code': '200'}
    monkeypatch.setattr(payments, 'midtrans_request', provider)

    response = await client.post('/v1/payments/late/cancel')
    assert response.status_code == 409
    assert response.json()['detail'] == 'PAYMENT_ALREADY_PAID'

    async with sessions() as db:
        user = await db.scalar(select(User))
        assert await pro_end(db, user.id) is not None
        assert await db.scalar(select(Subscription)) is not None
        payment = await db.scalar(select(Payment).where(Payment.order_id == 'late'))
        assert payment.transaction_status == 'settlement'


# Basis paths of cancel_payment that no test reached. Each covers one branch that
# coverage reported as dead: an unknown order, a foreign order, a transaction the
# operator must review, an already terminal transaction, and one that turned
# terminal at the provider between opening the page and pressing cancel.

@pytest.mark.asyncio
async def test_cancel_a_created_order_never_contacts_the_provider(payment_client, monkeypatch):
    """A checkout that was never sent to Midtrans is written off locally.

    This is basis path P6: `created` skips reconcile entirely, so cancelling must
    work even when the provider is unreachable.
    """
    sandbox(monkeypatch)
    client, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='never-sent',
                       transaction_status='created', gross_amount=25000))
        await db.commit()

    async def provider(method, url, body=None):
        raise AssertionError('cancel must not call the provider for a created order')
    monkeypatch.setattr(payments, 'midtrans_request', provider)

    response = await client.post('/v1/payments/never-sent/cancel')
    assert response.status_code == 200
    assert response.json()['status'] == 'cancel'
    async with sessions() as db:
        payment = await db.scalar(select(Payment).where(Payment.order_id == 'never-sent'))
        assert payment.transaction_status == 'cancel'
        assert await db.scalar(select(Subscription)) is None


@pytest.mark.asyncio
async def test_cancel_unknown_order_is_not_found(payment_client, monkeypatch):
    sandbox(monkeypatch)
    client, _ = payment_client
    response = await client.post('/v1/payments/does-not-exist/cancel')
    assert response.status_code == 404
    assert response.json()['detail'] == 'RESOURCE_NOT_FOUND'


@pytest.mark.asyncio
async def test_cancel_never_touches_another_users_payment(payment_client, monkeypatch):
    """The lookup is scoped to the owner, so a guessed order id must not be cancellable."""
    sandbox(monkeypatch)
    client, sessions = payment_client
    async with sessions() as db:
        owner = await db.scalar(select(User))
        db.add(Payment(user_id=owner.id, client_id=uuid.uuid4(), order_id='someone-else',
                       transaction_status='pending', gross_amount=25000,
                       redirect_url='https://app.sandbox.midtrans.com/snap/v4/redirection/abc'))
        await db.commit()
    # The client is authenticated as the fixture user, which is that same owner,
    # so prove the scoping with a second user instead.
    async with sessions() as db:
        from app.models import User as UserModel
        other = UserModel(id=uuid.uuid4(), name='Other', email='other@example.com', password_hash='unused')
        db.add(other)
        await db.commit()
        other_id = str(other.id)
    from app.core.security import create_access_token
    from httpx import ASGITransport, AsyncClient
    from app.main import app
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test',
                           headers={'Authorization': f'Bearer {create_access_token(other_id)}'}) as stranger:
        response = await stranger.post('/v1/payments/someone-else/cancel')
    assert response.status_code == 404
    async with sessions() as db:
        payment = await db.scalar(select(Payment).where(Payment.order_id == 'someone-else'))
        assert payment.transaction_status == 'pending'


@pytest.mark.asyncio
async def test_cancel_refuses_a_transaction_awaiting_operator_review(payment_client, monkeypatch):
    sandbox(monkeypatch)
    client, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='contradictory',
                       transaction_status='review_required', gross_amount=25000))
        await db.commit()
    response = await client.post('/v1/payments/contradictory/cancel')
    assert response.status_code == 409
    assert response.json()['detail'] == 'PAYMENT_TERMINAL_REVIEW_REQUIRED'


@pytest.mark.asyncio
async def test_cancel_on_an_already_terminal_transaction_is_a_no_op(payment_client, monkeypatch):
    """Cancelling an expired transaction must not error or reopen it."""
    sandbox(monkeypatch)
    client, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='expired-one',
                       transaction_status='expire', gross_amount=25000))
        await db.commit()
    response = await client.post('/v1/payments/expired-one/cancel')
    assert response.status_code == 200
    assert response.json()['status'] == 'expire'
    async with sessions() as db:
        payment = await db.scalar(select(Payment).where(Payment.order_id == 'expired-one'))
        assert payment.transaction_status == 'expire'


@pytest.mark.asyncio
async def test_cancel_returns_the_provider_state_when_it_turned_terminal(payment_client, monkeypatch):
    """A checkout that expired at Midtrans is reported, not forced to 'cancel'."""
    sandbox(monkeypatch)
    client, sessions = payment_client
    async with sessions() as db:
        user = await db.scalar(select(User))
        db.add(Payment(user_id=user.id, client_id=uuid.uuid4(), order_id='expired-later',
                       transaction_status='pending', gross_amount=25000,
                       redirect_url='https://app.sandbox.midtrans.com/snap/v4/redirection/abc'))
        await db.commit()

    async def provider(method, url, body=None):
        return {'order_id': 'expired-later', 'gross_amount': '25000', 'transaction_status': 'expire'}
    monkeypatch.setattr(payments, 'midtrans_request', provider)

    response = await client.post('/v1/payments/expired-later/cancel')
    assert response.status_code == 200
    assert response.json()['status'] == 'expire'
