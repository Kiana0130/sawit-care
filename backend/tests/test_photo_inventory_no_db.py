from app.services.photo_inventory import inventory

USER = '11111111-1111-4111-8111-111111111111'
A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg'
B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png'


def test_inventory_only_reports_unreferenced_regular_canonical_files(tmp_path):
    root = tmp_path / 'scans'
    directory = root / USER
    directory.mkdir(parents=True)
    (directory / A).write_bytes(b'a')
    (directory / B).write_bytes(b'b')
    (directory / 'unexpected-name').write_bytes(b'x')
    (directory / 'cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg').symlink_to(directory / A)
    result = inventory(root, {str(directory / A)})
    assert result.candidates == [f'{USER}/{B}']
    assert result.skipped == 2
    assert (directory / B).read_bytes() == b'b'


def test_inventory_never_follows_user_symlink(tmp_path):
    root = tmp_path / 'scans'
    root.mkdir()
    outside = tmp_path / 'outside'
    outside.mkdir()
    (outside / A).write_bytes(b'x')
    (root / USER).symlink_to(outside, target_is_directory=True)
    result = inventory(root, set())
    assert result.candidates == []
    assert result.skipped == 1


def test_inventory_aborts_on_user_directory_permission_error(tmp_path, monkeypatch):
    import errno
    import os
    import pytest
    from app.services import photo_inventory

    root = tmp_path / 'scans'
    (root / USER).mkdir(parents=True)
    real_open = os.open

    def denied(path, flags, *args, **kwargs):
        if path == USER:
            raise PermissionError(errno.EACCES, 'permission denied')
        return real_open(path, flags, *args, **kwargs)

    monkeypatch.setattr(photo_inventory.os, 'open', denied)
    with pytest.raises(PermissionError):
        inventory(root, set())


def test_root_symlink_is_rejected(tmp_path):
    import pytest
    root = tmp_path / 'real'
    root.mkdir()
    link = tmp_path / 'link'
    link.symlink_to(root, target_is_directory=True)
    with pytest.raises(OSError):
        inventory(link, set())


def test_cli_uses_both_scan_and_cleanup_job_keys(tmp_path, monkeypatch, capsys):
    import asyncio
    import json
    from app.api import scans
    from app.core import database
    from app.services import photo_cleanup, photo_inventory

    root = tmp_path / 'scans'
    directory = root / USER
    directory.mkdir(parents=True)
    (directory / A).write_bytes(b'a')
    (directory / B).write_bytes(b'b')

    class Result:
        def __init__(self, value):
            self.value = value
        def all(self):
            return [self.value]

    class Session:
        async def __aenter__(self):
            return self
        async def __aexit__(self, *args):
            return False
        async def scalars(self, query):
            table = query.column_descriptions[0]['entity'].__tablename__
            return Result(str(directory / (A if table == 'scans' else B)))

    monkeypatch.setattr(scans, 'SCAN_STORAGE_DIR', root)
    monkeypatch.setattr(database, 'AsyncSessionLocal', Session)
    monkeypatch.setattr(photo_cleanup, 'verify_worker_storage', lambda: None)
    asyncio.run(photo_inventory._main())
    result = json.loads(capsys.readouterr().out)
    assert result['candidate_count'] == 0
    assert 'not proof' in result['warning']


def test_report_redacts_identifiers_by_default():
    from app.services.photo_inventory import report, Inventory
    result = Inventory([f'{USER}/{A}'], 0)
    assert USER not in str(report(result))
    assert A not in str(report(result))
    assert report(result)['candidate_count'] == 1
    assert report(result, include_identifiers=True)['candidates'] == [f'{USER}/{A}']
