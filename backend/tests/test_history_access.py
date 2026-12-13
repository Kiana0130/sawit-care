from datetime import datetime, timedelta, timezone
import uuid

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.security import create_access_token
from app.main import app
from app.models import Scan
from tests.test_scans_api import create_test_database, scan_user, SessionLocal, request_headers, image_upload

from .support import grant_pro


@pytest.mark.asyncio
async def test_old_history_is_hidden_but_preserved_and_reappears_for_active_pro(scan_user, tmp_path):
    user, token = scan_user
    photo = tmp_path / 'old.jpg'
    photo.write_bytes(b'photo')
    scan = Scan(id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=user.id, image_path=str(photo), status='pending', scanned_at=datetime.now(timezone.utc) - timedelta(days=8))
    async with SessionLocal() as session:
        session.add(scan)
        await session.commit()
    headers = request_headers(token)
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        assert (await client.get('/v1/scans', headers=headers)).json()['total'] == 0
        assert (await client.get(f'/v1/scans/{scan.id}', headers=headers)).status_code == 404
        assert (await client.get(f'/v1/scans/{scan.id}/photo', headers=headers)).status_code == 404
        recovery = await client.get(f'/v1/scans/by-client/{scan.client_id}', headers=headers)
        assert recovery.status_code == 403
        assert recovery.json()['detail'] == 'HISTORY_UPGRADE_REQUIRED'
        data, files = image_upload(str(scan.client_id))
        duplicate = await client.post('/v1/scans', headers=headers, data=data, files=files)
        assert duplicate.status_code == 403
        assert duplicate.json()['detail'] == 'HISTORY_UPGRADE_REQUIRED'
        async with SessionLocal() as session:
            saved_user = await session.get(type(user), user.id)
            # PRO is derived from an unrevoked subscription row.
            await grant_pro(session, saved_user, days=1)
            await session.commit()
        assert (await client.get('/v1/scans', headers=headers)).json()['total'] == 1
        assert (await client.get(f'/v1/scans/{scan.id}', headers=headers)).status_code == 200
        assert (await client.get(f'/v1/scans/{scan.id}/photo', headers=headers)).content == b'photo'
        assert (await client.get(f'/v1/scans/by-client/{scan.client_id}', headers=headers)).status_code == 200


@pytest.mark.asyncio
async def test_free_owner_may_delete_hidden_scan_but_other_account_may_not(scan_user, tmp_path):
    user, token = scan_user
    scan = Scan(id=uuid.uuid4(), client_id=uuid.uuid4(), user_id=user.id, image_path=str(tmp_path / 'missing.jpg'), status='pending', scanned_at=datetime.now(timezone.utc) - timedelta(days=8))
    async with SessionLocal() as session:
        session.add(scan)
        await session.commit()
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        assert (await client.delete(f'/v1/scans/{scan.id}', headers=request_headers(create_access_token(str(uuid.uuid4()))))).status_code == 401
        assert (await client.delete(f'/v1/scans/{scan.id}', headers=request_headers(token))).status_code == 204
        assert (await client.delete(f'/v1/scans/{scan.id}', headers=request_headers(token))).status_code == 404


def test_visibility_exact_cutoff_and_expired_pro(monkeypatch):
    from app.api import scans
    from app.models import User
    now = datetime(2026, 1, 10, tzinfo=timezone.utc)
    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return now
    monkeypatch.setattr(scans, 'datetime', FrozenDateTime)
    user = User()
    scan = Scan(scanned_at=now - timedelta(days=7))
    assert scans.history_visible(scan, user)
    scan.scanned_at -= timedelta(microseconds=1)
    assert not scans.history_visible(scan, user)
    # PRO comes from an unrevoked subscription end date, so set the runtime field.
    user.pro_until = datetime.now(timezone.utc) + timedelta(days=1)
    assert scans.history_visible(scan, user)
    user.pro_until = datetime.now(timezone.utc) - timedelta(seconds=1)
    assert not scans.history_visible(scan, user)
