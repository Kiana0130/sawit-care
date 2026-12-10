import os

import pytest

from app.services import photo_cleanup


def test_worker_refuses_unverified_storage(tmp_path, monkeypatch):
    monkeypatch.setattr(photo_cleanup.scans, 'SCAN_STORAGE_DIR', tmp_path)
    monkeypatch.delenv('SCAN_STORAGE_ID', raising=False)
    with pytest.raises(RuntimeError, match='storage'):
        photo_cleanup.verify_worker_storage()


def test_worker_requires_matching_regular_marker(tmp_path, monkeypatch):
    monkeypatch.setattr(photo_cleanup.scans, 'SCAN_STORAGE_DIR', tmp_path)
    monkeypatch.setenv('SCAN_STORAGE_ID', 'volume-a')
    marker = tmp_path / '.sawit-storage-id'
    marker.write_text('volume-b\n')
    with pytest.raises(RuntimeError, match='storage'):
        photo_cleanup.verify_worker_storage()
    marker.write_text('volume-a\n')
    photo_cleanup.verify_worker_storage()
    marker.unlink()
    target = tmp_path / 'target'
    target.write_text('volume-a\n')
    marker.symlink_to(target)
    with pytest.raises((RuntimeError, OSError)):
        photo_cleanup.verify_worker_storage()
