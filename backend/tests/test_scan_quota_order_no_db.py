import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import select

from app.api import scans
from app.core.security import create_access_token
from app.models import DailyScanUsage, Scan
from tests.test_scan_concurrency import concurrent_client


@pytest.mark.asyncio
async def test_quota_rejected_before_decode_but_retry_still_succeeds(concurrent_client, monkeypatch):
    client, sessions, user, _ = concurrent_client
    headers = {'Authorization': f'Bearer {create_access_token(str(user.id))}'}
    # Seed quota without needing image decoding.
    existing_id = uuid.uuid4()
    existing_client_id = uuid.uuid4()
    async with sessions() as session:
        session.add(DailyScanUsage(user_id=user.id, usage_date=scans._wita_today(), scan_count=5))
        session.add(Scan(id=existing_id, client_id=existing_client_id, user_id=user.id,
                         image_object_key='unused', status='pending', scanned_at=datetime.now(timezone.utc)))
        await session.commit()
    async def forbidden_decode(_image):
        raise AssertionError('quota must be checked before image decode')
    monkeypatch.setattr(scans, '_read_and_validate_image', forbidden_decode)
    response = await client.post('/v1/scans', headers=headers, data={'client_id': str(uuid.uuid4())}, files={'image': ('x.jpg', b'invalid', 'image/jpeg')})
    assert response.status_code == 429
    retry = await client.post('/v1/scans', headers=headers, data={'client_id': str(existing_client_id)}, files={'image': ('x.jpg', b'invalid', 'image/jpeg')})
    assert retry.status_code == 201
    assert retry.json()['id'] == str(existing_id)
    async with sessions() as session:
        usage = await session.scalar(select(DailyScanUsage))
        assert usage.scan_count == 5
