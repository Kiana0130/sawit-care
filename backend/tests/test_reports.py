from datetime import datetime, timedelta, timezone
import subprocess
from uuid import uuid4

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.core.security import create_access_token
from app.main import app
from app.models import Scan, Subscription, User

from .support import grant_pro


@pytest_asyncio.fixture
async def report_context():
    engine = create_async_engine('sqlite+aiosqlite://', poolclass=StaticPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async def override():
        async with sessions() as session:
            yield session
    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override
    user = User(id=uuid4(), name='Petani', email='report@example.com', password_hash='unused')
    async with sessions() as session:
        session.add(user)
        await grant_pro(session, user)
        session.add(Scan(id=uuid4(), client_id=uuid4(), user_id=user.id, image_path='unused', status='pending', scanned_at=datetime(2026, 1, 1, 16, tzinfo=timezone.utc)))
        await session.commit()
    try:
        yield sessions, user, {'Authorization': f'Bearer {create_access_token(str(user.id))}'}
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        await engine.dispose()


@pytest.mark.asyncio
async def test_pro_can_export_a4_pdf_with_pending_scan(report_context):
    _, _, headers = report_context
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        response = await client.get('/v1/reports/pdf?start_date=2026-01-02&end_date=2026-01-02', headers=headers)
    assert response.status_code == 200
    assert response.headers['content-type'] == 'application/pdf'
    assert response.content.startswith(b'%PDF-')
    assert b'Menunggu AI' in response.content
    assert b'MediaBox' in response.content


@pytest.mark.asyncio
async def test_report_enforces_authentication_and_active_pro(report_context):
    sessions, user, headers = report_context
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        url = '/v1/reports/pdf?start_date=2026-01-02&end_date=2026-01-02'
        assert (await client.get(url)).status_code == 401
        async with sessions() as session:
            # PRO is derived from subscriptions, so ending the period removes access.
            subscription = await session.scalar(select(Subscription).where(Subscription.user_id == user.id))
            subscription.end_date = datetime.now(timezone.utc) - timedelta(seconds=1)
            await session.commit()
        assert (await client.get(url, headers=headers)).status_code == 403


@pytest.mark.asyncio
async def test_report_rejects_more_than_scan_limit(report_context, monkeypatch):
    from app.api import reports
    monkeypatch.setattr(reports, 'MAX_REPORT_SCANS', 1, raising=False)
    sessions, user, headers = report_context
    async with sessions() as session:
        session.add(Scan(id=uuid4(), client_id=uuid4(), user_id=user.id, image_path='unused', status='pending', scanned_at=datetime(2026, 1, 1, 17, tzinfo=timezone.utc)))
        await session.commit()
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        response = await client.get('/v1/reports/pdf?start_date=2026-01-02&end_date=2026-01-02', headers=headers)
    assert response.status_code == 422
    assert response.json()['detail'] == 'REPORT_TOO_LARGE'


@pytest.mark.asyncio
async def test_report_contains_only_owners_scans_in_wita_interval(report_context):
    sessions, user, headers = report_context
    other = User(id=uuid4(), name='Other', email='other-report@example.com', password_hash='unused')
    ids = [uuid4() for _ in range(5)]
    times = [datetime(2026, 1, 1, 15, 59, 59, tzinfo=timezone.utc), datetime(2026, 1, 1, 16, tzinfo=timezone.utc), datetime(2026, 1, 2, 15, 59, 59, tzinfo=timezone.utc), datetime(2026, 1, 2, 16, tzinfo=timezone.utc), datetime(2026, 1, 1, 17, tzinfo=timezone.utc)]
    async with sessions() as session:
        session.add(other)
        await grant_pro(session, other)
        for i, timestamp in enumerate(times):
            session.add(Scan(id=ids[i], client_id=uuid4(), user_id=other.id if i == 4 else user.id, image_path='unused', status='pending', scanned_at=timestamp))
        await session.commit()
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        response = await client.get('/v1/reports/pdf?start_date=2026-01-02&end_date=2026-01-02', headers=headers)
        other_response = await client.get('/v1/reports/pdf?start_date=2026-01-02&end_date=2026-01-02', headers={'Authorization': f'Bearer {create_access_token(str(other.id))}'})
    assert response.status_code == other_response.status_code == 200
    text = subprocess.run(['pdftotext', '-', '-'], input=response.content, capture_output=True, check=True).stdout.decode()
    other_text = subprocess.run(['pdftotext', '-', '-'], input=other_response.content, capture_output=True, check=True).stdout.decode()
    assert all(str(ids[i]) in text for i in (1, 2))
    assert all(str(ids[i]) not in text for i in (0, 3, 4))
    assert str(ids[4]) in other_text and str(ids[1]) not in other_text
    assert '02-01-2026 00:00 WITA' in text and '02-01-2026 23:59 WITA' in text
    assert 'Jumlah scan: 3' in text
    assert 'Menunggu AI' in text
    assert 'Peta sebaran penyakit belum tersedia tanpa hasil AI.' in text


@pytest.mark.asyncio
async def test_report_rejects_unrepresentable_wita_start(report_context):
    _, _, headers = report_context
    async with AsyncClient(transport=ASGITransport(app=app, raise_app_exceptions=False), base_url='http://test') as client:
        response = await client.get('/v1/reports/pdf?start_date=0001-01-01&end_date=0001-01-01', headers=headers)
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_report_empty_and_invalid_range(report_context):
    _, _, headers = report_context
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        assert (await client.get('/v1/reports/pdf?start_date=2026-01-03&end_date=2026-01-03', headers=headers)).status_code == 404
        assert (await client.get('/v1/reports/pdf?start_date=2026-01-03&end_date=2026-01-02', headers=headers)).status_code == 422
