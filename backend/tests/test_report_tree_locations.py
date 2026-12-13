from datetime import datetime, timedelta, timezone
import subprocess
import xml.etree.ElementTree as ET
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
from app.models import Scan, Tree, User

from .support import grant_pro


@pytest_asyncio.fixture
async def context():
    engine = create_async_engine('sqlite+aiosqlite://', poolclass=StaticPool)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async def override():
        async with sessions() as session:
            yield session
    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override
    user = User(id=uuid4(), name='User', email='locations@example.com', password_hash='unused')
    tree = Tree(id=uuid4(), user_id=user.id, name='Blok Timur', latitude=-1.23456, longitude=116.78901)
    async with sessions() as session:
        session.add_all([user, tree])
        await grant_pro(session, user)
        session.add(Scan(id=uuid4(), client_id=uuid4(), user_id=user.id, tree_id=tree.id, image_path='unused', status='pending', scanned_at=datetime(2026, 1, 1, 16, tzinfo=timezone.utc)))
        await session.commit()
    try:
        yield {'Authorization': f'Bearer {create_access_token(str(user.id))}'}
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        await engine.dispose()


@pytest.mark.asyncio
async def test_report_shows_recorded_tree_location_even_while_ai_is_pending(context):
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        response = await client.get('/v1/reports/pdf?start_date=2026-01-02&end_date=2026-01-02', headers=context)
    assert response.status_code == 200
    text = subprocess.run(['pdftotext', '-', '-'], input=response.content, capture_output=True, check=True).stdout.decode()
    assert 'Blok Timur' in text
    assert 'Pohon berbeda dengan scan: 1' in text
    assert 'Scan terhubung ke pohon: 1' in text
    assert 'Scan tanpa pohon: 0' in text
    assert '-1.23456' in text
    assert '116.78901' in text


@pytest.mark.asyncio
async def test_report_keeps_coordinates_inside_page_for_wide_tree_name(context):
    async for session in app.dependency_overrides[get_db]():
        tree = await session.scalar(select(Tree))
        tree.name = 'W' * 100
        await session.commit()
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        response = await client.get('/v1/reports/pdf?start_date=2026-01-02&end_date=2026-01-02', headers=context)
    assert response.status_code == 200
    bbox = subprocess.run(['pdftotext', '-bbox', '-', '-'], input=response.content, capture_output=True, check=True).stdout
    root = ET.fromstring(bbox)
    words = [node for node in root.iter() if node.tag.endswith('word')]
    coordinate = next(node for node in words if '116.78901' in (node.text or ''))
    assert float(coordinate.attrib['xMax']) <= 550

