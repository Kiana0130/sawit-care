from io import BytesIO

import pytest
from fastapi import HTTPException, UploadFile
from PIL import Image
from starlette.datastructures import Headers

from app.api.scans import _read_and_validate_image
from app.core.config import Settings, settings
from app.services.image_quality import quality_reasons


def upload(color):
    data = BytesIO()
    Image.new('RGB', (32, 32), color).save(data, format='PNG')
    return UploadFile(file=BytesIO(data.getvalue()), headers=Headers({'content-type': 'image/png'}))


@pytest.mark.asyncio
async def test_dark_image_is_rejected_with_structured_reason():
    with pytest.raises(HTTPException) as error:
        await _read_and_validate_image(upload('black'))
    assert error.value.status_code == 422
    assert error.value.detail == {'code': 'IMAGE_NOT_VALID', 'reasons': ['too_dark', 'blurry']}


@pytest.mark.asyncio
@pytest.mark.parametrize(('color', 'reasons'), [('white', ['too_bright', 'blurry']), ('gray', ['blurry'])])
async def test_uniform_images_are_rejected(color, reasons):
    with pytest.raises(HTTPException) as error:
        await _read_and_validate_image(upload(color))
    assert error.value.detail['reasons'] == reasons


@pytest.mark.asyncio
async def test_textured_image_passes():
    image = Image.new('RGB', (32, 32))
    image.putdata([(30, 30, 30) if (x + y) % 2 else (220, 220, 220) for y in range(32) for x in range(32)])
    data = BytesIO()
    image.save(data, format='PNG')
    assert await _read_and_validate_image(UploadFile(file=BytesIO(data.getvalue()), headers=Headers({'content-type': 'image/png'}))) == data.getvalue()


def test_thresholds_configurable_and_equality_passes(monkeypatch):
    monkeypatch.setattr(settings, 'image_quality_min_brightness', 128)
    monkeypatch.setattr(settings, 'image_quality_max_brightness', 128)
    monkeypatch.setattr(settings, 'image_quality_min_laplacian_variance', 0)
    assert quality_reasons(Image.new('RGB', (4, 4), (128, 128, 128))) == []


def test_invalid_configuration_fails_closed():
    with pytest.raises(ValueError):
        Settings(_env_file=None, image_quality_min_brightness=221, image_quality_max_brightness=220)
    with pytest.raises(ValueError):
        Settings(_env_file=None, image_quality_min_laplacian_variance=float('nan'))


@pytest.mark.asyncio
async def test_too_small_for_laplacian_is_rejected():
    image = Image.new('RGB', (2, 10), 'gray')
    data = BytesIO()
    image.save(data, format='PNG')
    with pytest.raises(HTTPException) as error:
        await _read_and_validate_image(UploadFile(file=BytesIO(data.getvalue()), headers=Headers({'content-type': 'image/png'})))
    assert error.value.detail['reasons'] == ['invalid_dimensions']


@pytest.mark.asyncio
async def test_http_scan_rejection_has_code_and_reasons_without_storage(monkeypatch, tmp_path):
    from types import SimpleNamespace
    from uuid import uuid4
    from httpx import ASGITransport, AsyncClient
    from app.main import app
    from app.api import scans
    from app.api.dependencies import get_current_user
    from app.core.database import get_db

    user = SimpleNamespace(id=uuid4(), plan='free', pro_expires_at=None)
    class FakeSession:
        async def get(self, *_args):
            return SimpleNamespace(scan_count=0)
        async def execute(self, *_args):
            pass
        async def scalar(self, *_args):
            return user if not hasattr(self, 'seen') else None
    session = FakeSession()
    async def scalar(*_args):
        if not hasattr(session, 'seen'):
            session.seen = True
            return user
        return None
    session.scalar = scalar
    async def no_lock(*_args):
        pass
    monkeypatch.setattr(scans, '_lock_daily_usage', no_lock)
    monkeypatch.setattr(scans, 'SCAN_STORAGE_DIR', tmp_path / 'photos')
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: user)
    monkeypatch.setitem(app.dependency_overrides, get_db, lambda: session)
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        response = await client.post('/v1/scans', data={'client_id': str(uuid4())}, files={'image': ('black.png', upload('black').file.read(), 'image/png')})
    assert response.status_code == 422
    assert response.json()['error']['code'] == 'IMAGE_NOT_VALID'
    assert response.json()['error']['details']['reasons'] == ['too_dark', 'blurry']
    assert not scans.SCAN_STORAGE_DIR.exists()
