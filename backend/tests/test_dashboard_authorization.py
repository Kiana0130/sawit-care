import uuid
from datetime import datetime, timezone

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.core.security import create_access_token
from app.main import app
from app.models import Scan, User


@pytest.mark.asyncio
async def test_dashboard_requires_auth_and_only_counts_own_scans():
    engine = create_async_engine('sqlite+aiosqlite://', poolclass=StaticPool)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    users = [User(id=uuid.uuid4(), name='Farmer', email=f'{uuid.uuid4()}@example.com', password_hash='unused', plan='free') for _ in range(2)]
    async with sessions() as session:
        session.add_all(users)
        session.add(Scan(id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=users[0].id, image_object_key='unused', status='pending', scanned_at=datetime.now(timezone.utc)))
        await session.commit()
    async def override():
        async with sessions() as session:
            yield session
    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
            assert (await client.get('/v1/dashboard/summary')).status_code == 401
            for user, expected in zip(users, (1, 0)):
                response = await client.get('/v1/dashboard/summary', headers={'Authorization': f'Bearer {create_access_token(str(user.id))}'})
                assert response.status_code == 200
                assert response.json()['total_scans'] == expected
                assert response.json()['pending_scans'] == expected
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        await engine.dispose()
