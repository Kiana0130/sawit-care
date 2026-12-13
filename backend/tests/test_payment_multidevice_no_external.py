import asyncio
import uuid

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api import payments
from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import create_access_token
from app.main import app
from app.models import User
from app.models.entities import Payment


@pytest_asyncio.fixture
async def isolated_checkout(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'checkout.db'}")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions() as db:
        user = User(id=uuid.uuid4(), name='Test', email='checkout@example.invalid', password_hash='unused')
        db.add(user)
        await db.commit()
        user_id = user.id
    async def override():
        async with sessions() as db:
            yield db
    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override
    monkeypatch.setattr(settings, 'environment', 'sandbox')
    monkeypatch.setattr(settings, 'midtrans_server_key', 'test')
    monkeypatch.setattr(settings, 'midtrans_signature_key', 'test')
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test', headers={'Authorization': f'Bearer {create_access_token(str(user_id))}'}) as client:
            yield client, sessions
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        await engine.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize('same_id', [True, False], ids=['same-attempt', 'different-devices'])
async def test_overlapping_checkout_requests_create_only_one_order(isolated_checkout, monkeypatch, same_id):
    client, sessions = isolated_checkout
    entered, release = asyncio.Event(), asyncio.Event()
    calls = []
    async def provider(method, url, body=None):
        calls.append((method, body['transaction_details']['order_id']))
        entered.set()
        await release.wait()
        return {'redirect_url': 'https://app.sandbox.midtrans.com/snap/v2/test'}
    monkeypatch.setattr(payments, 'midtrans_request', provider)
    first_id = str(uuid.uuid4())
    second_id = first_id if same_id else str(uuid.uuid4())
    first = asyncio.create_task(client.post('/v1/payments', json={'client_id': first_id}))
    try:
        await asyncio.wait_for(entered.wait(), 5)
        second = asyncio.create_task(client.post('/v1/payments', json={'client_id': second_id}))
        await asyncio.sleep(.1)
        assert len(calls) == 1
    finally:
        release.set()
    responses = await asyncio.wait_for(asyncio.gather(first, second), 10)
    assert responses[0].status_code == 200
    assert responses[1].status_code == (200 if same_id else 409)
    if same_id:
        assert responses[0].json()['order_id'] == responses[1].json()['order_id']
    else:
        assert responses[1].json()['detail'] == 'PAYMENT_CHECKOUT_UNRESOLVED'
    async with sessions() as db:
        rows = (await db.scalars(select(Payment))).all()
        assert len(rows) == 1
        assert rows[0].order_id == calls[0][1]
    assert len(calls) == 1


@pytest.mark.asyncio
async def test_checkout_tells_midtrans_to_return_to_the_app(isolated_checkout, monkeypatch):
    """Without callbacks.finish, Snap falls back to its dashboard default page
    (example.com), so the user finishes paying and never gets back to the app.
    """
    client, _ = isolated_checkout
    captured = {}

    async def provider(method, url, body=None):
        captured.update(body or {})
        return {'redirect_url': 'https://app.sandbox.midtrans.com/snap/v2/test'}

    monkeypatch.setattr(payments, 'midtrans_request', provider)
    monkeypatch.setattr(settings, 'payment_finish_url', 'sawitcare://payment/finish')
    response = await client.post('/v1/payments', json={'client_id': str(uuid.uuid4())})
    assert response.status_code == 200, response.text
    assert captured['callbacks'] == {'finish': 'sawitcare://payment/finish'}
