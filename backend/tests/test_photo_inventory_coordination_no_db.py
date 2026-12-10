import asyncio
import json

import pytest

from app.services import photo_inventory

USER = '11111111-1111-4111-8111-111111111111'
PHOTO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg'


def test_inflight_photo_is_only_an_uncoordinated_candidate(tmp_path):
    root = tmp_path / 'scans'
    directory = root / USER
    directory.mkdir(parents=True)
    photo = directory / PHOTO
    photo.write_bytes(b'pending writer')

    result = photo_inventory.report(photo_inventory.inventory(root, set()), include_identifiers=True)

    assert result['candidates'] == [f'{USER}/{PHOTO}']
    assert result['writer_coordination'] == 'none'
    assert result['deletion_safe'] is False
    assert photo.read_bytes() == b'pending writer'


def test_reference_query_failure_produces_no_inventory(tmp_path, monkeypatch, capsys):
    from app.api import scans
    from app.core import database
    from app.services import photo_cleanup

    root = tmp_path / 'scans'
    directory = root / USER
    directory.mkdir(parents=True)
    photo = directory / PHOTO
    photo.write_bytes(b'potentially committed')

    class Session:
        async def __aenter__(self):
            return self
        async def __aexit__(self, *args):
            return False
        async def scalars(self, query):
            raise ConnectionError('uncertain database')

    monkeypatch.setattr(scans, 'SCAN_STORAGE_DIR', root)
    monkeypatch.setattr(database, 'AsyncSessionLocal', Session)
    monkeypatch.setattr(photo_cleanup, 'verify_worker_storage', lambda: None)
    with pytest.raises(ConnectionError):
        asyncio.run(photo_inventory._main())
    assert capsys.readouterr().out == ''
    assert photo.read_bytes() == b'potentially committed'
