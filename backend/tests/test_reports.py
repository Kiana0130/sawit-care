from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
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
from app.api.reports import _hari, _plot_positions
from app.main import app
from app.models import Scan, Subscription, Tree, User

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
    assert b'MediaBox' in response.content
    # A scan with no condition is reported as unclassified, not as "waiting for
    # the AI": the model runs on the device, the server never waits for it.
    text = subprocess.run(['pdftotext', '-', '-'], input=response.content, capture_output=True, check=True).stdout.decode()
    assert 'Belum terklasifikasi' in text
    assert 'Menunggu AI' not in text and 'Menunggu model AI' not in text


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
    mine = Tree(id=uuid4(), user_id=user.id, name='Pohon Milik Sendiri', latitude=Decimal('-1.200000'), longitude=Decimal('116.800000'))
    theirs = Tree(id=uuid4(), user_id=other.id, name='Pohon Milik Orang Lain', latitude=Decimal('-1.300000'), longitude=Decimal('116.900000'))
    ids = [uuid4() for _ in range(5)]
    times = [datetime(2026, 1, 1, 15, 59, 59, tzinfo=timezone.utc), datetime(2026, 1, 1, 16, tzinfo=timezone.utc), datetime(2026, 1, 2, 15, 59, 59, tzinfo=timezone.utc), datetime(2026, 1, 2, 16, tzinfo=timezone.utc), datetime(2026, 1, 1, 17, tzinfo=timezone.utc)]
    async with sessions() as session:
        session.add(other)
        await grant_pro(session, other)
        session.add_all([mine, theirs])
        for i, timestamp in enumerate(times):
            owner = other.id if i == 4 else user.id
            session.add(Scan(id=ids[i], client_id=uuid4(), user_id=owner, image_path='unused', status='pending',
                             tree_id=theirs.id if i == 4 else mine.id, scanned_at=timestamp))
        await session.commit()
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        response = await client.get('/v1/reports/pdf?start_date=2026-01-02&end_date=2026-01-02', headers=headers)
        other_response = await client.get('/v1/reports/pdf?start_date=2026-01-02&end_date=2026-01-02', headers={'Authorization': f'Bearer {create_access_token(str(other.id))}'})
    assert response.status_code == other_response.status_code == 200
    text = subprocess.run(['pdftotext', '-', '-'], input=response.content, capture_output=True, check=True).stdout.decode()
    other_text = subprocess.run(['pdftotext', '-', '-'], input=other_response.content, capture_output=True, check=True).stdout.decode()
    # The table names the tree instead of printing a raw scan UUID, so the tree
    # name is what proves the WITA window and the owner filter both apply.
    assert 'Pohon Milik Sendiri' in text
    assert 'Pohon Milik Orang Lain' not in text
    assert 'Pohon Milik Orang Lain' in other_text and 'Pohon Milik Sendiri' not in other_text
    # Scans at 15:59:59 and 16:00 UTC on 2 January fall inside/outside the WITA day.
    assert '02-01-2026 00:00' in text and '02-01-2026 23:59' in text
    assert 'Periode: 02-01-2026 s.d. 02-01-2026 (WITA)' in text
    # The fixture already holds one scan that lands on 2 January WITA, so the
    # owner sees 3 of the 5 rows created here and none of the other user's.
    assert 'Jumlah scan: 3' in text
    assert 'Belum terklasifikasi' in text
    # The scan UUIDs must not leak into the report at all.
    assert all(str(scan_id) not in text for scan_id in ids)


@pytest.mark.asyncio
async def test_report_plots_tree_coordinates_without_crashing(report_context):
    """Regression: a report with a located tree returned 500 on every export.

    Latitude/longitude arrive as Decimal (Numeric(9,6)) while the page geometry is
    float, and `float * Decimal` raises TypeError. The app showed the generic
    "Permintaan belum berhasil" because a 500 has no JSON body to explain itself.
    """
    sessions, user, headers = report_context
    tree_id = uuid4()
    async with sessions() as session:
        session.add(Tree(id=tree_id, user_id=user.id, name='Pohon Uji', latitude=Decimal('-1.237800'), longitude=Decimal('116.852400')))
        session.add(Scan(id=uuid4(), client_id=uuid4(), user_id=user.id, tree_id=tree_id, image_path='unused',
                         status='pending', scanned_at=datetime(2026, 1, 1, 17, tzinfo=timezone.utc)))
        session.add(Scan(id=uuid4(), client_id=uuid4(), user_id=user.id, tree_id=tree_id, image_path='unused',
                         status='pending', scanned_at=datetime(2026, 1, 1, 18, tzinfo=timezone.utc)))
        await session.commit()
    async with AsyncClient(transport=ASGITransport(app=app, raise_app_exceptions=False), base_url='http://test') as client:
        response = await client.get('/v1/reports/pdf?start_date=2026-01-02&end_date=2026-01-02', headers=headers)
    assert response.status_code == 200, response.text[:400]
    assert response.headers['content-type'] == 'application/pdf'
    text = subprocess.run(['pdftotext', '-', '-'], input=response.content, capture_output=True, check=True).stdout.decode()
    assert 'Peta skematis lokasi pohon' in text
    assert 'bukan peta sebaran penyakit' in text


@pytest.mark.asyncio
async def test_report_names_the_weekday_in_indonesian(report_context):
    sessions, user, headers = report_context
    async with sessions() as session:
        session.add(Scan(id=uuid4(), client_id=uuid4(), user_id=user.id, image_path='unused',
                         status='pending', scanned_at=datetime(2026, 1, 1, 17, tzinfo=timezone.utc)))
        await session.commit()
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        response = await client.get('/v1/reports/pdf?start_date=2026-01-02&end_date=2026-01-02', headers=headers)
    assert response.status_code == 200
    text = subprocess.run(['pdftotext', '-', '-'], input=response.content, capture_output=True, check=True).stdout.decode()
    # 2 January 2026 is a Friday; the report must say Jumat, not the server locale's name.
    assert 'Jumat' in text
    assert 'Friday' not in text


def test_plot_positions_accepts_decimal_coordinates():
    """Regression for the PDF that always answered 500.

    `Numeric(9,6)` columns come back as `Decimal` on PostgreSQL while the page
    geometry is `float`, and `float * Decimal` raises TypeError — so every report
    that plotted a tree died before writing a single point, and the app could only
    show "Permintaan belum berhasil" for the resulting 500.

    A database-backed test cannot catch this: SQLite hands back plain floats, so
    the helper is exercised directly with Decimal input instead.
    """
    points = [
        (Decimal('-1.237800'), Decimal('116.852400')),
        (Decimal('-1.241100'), Decimal('116.900100')),
        (Decimal('-1.200000'), Decimal('116.870000')),
    ]
    page_width, plot_height = 445.2755905511812, 280
    positions, coords, (min_lat, max_lat), (min_lon, max_lon) = _plot_positions(points, 75, 412, page_width, plot_height)

    assert len(positions) == len(points)
    for x, y in positions:
        assert isinstance(x, float) and isinstance(y, float)
        assert 75 <= x <= 75 + page_width + 0.001
        assert 412 <= y <= 412 + plot_height + 0.001
    assert all(isinstance(value, float) for pair in coords for value in pair)
    assert (min_lat, max_lat) == (-1.2411, -1.2)
    assert (min_lon, max_lon) == (116.8524, 116.9001)


def test_plot_positions_survives_a_degenerate_axis():
    # One tree, then two trees sharing a longitude: the scale falls back to the
    # centre instead of dividing by zero.
    positions, _, _, _ = _plot_positions([(Decimal('-1.5'), Decimal('116.0'))], 75, 412, 445.0, 280)
    assert positions == [(75 + 445.0 * .5, 412 + 280 * .5)]

    same_lon = [(Decimal('-1.0'), Decimal('116.0')), (Decimal('-2.0'), Decimal('116.0'))]
    positions, _, _, _ = _plot_positions(same_lon, 75, 412, 445.0, 280)
    assert all(x == 75 + 445.0 * .5 for x, _ in positions)


def test_hari_never_depends_on_the_server_locale():
    # 14 December 2026 is a Monday; the app reported "Rabu" (Wednesday) for it.
    assert _hari(date(2026, 12, 14)) == 'Senin'
    assert _hari(date(2026, 12, 13)) == 'Minggu'
    assert _hari(date(2026, 12, 19)) == 'Sabtu'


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
