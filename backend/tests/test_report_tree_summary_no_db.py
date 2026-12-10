from datetime import date, datetime, timezone
from types import SimpleNamespace
from uuid import UUID, uuid4
import subprocess

import pytest
from app.api import reports


@pytest.mark.asyncio
async def test_tree_summary_uses_latest_scan_in_selected_period_and_unknown_health(monkeypatch):
    monkeypatch.setattr(reports, 'effective_plan', lambda user: 'pro')
    tree = uuid4()
    rows = [
        SimpleNamespace(id=UUID(int=1), scanned_at=datetime(2026, 1, 2, 1, tzinfo=timezone.utc), tree_id=tree, name='Blok A', latitude=-1., longitude=116.),
        SimpleNamespace(id=UUID(int=2), scanned_at=datetime(2026, 1, 2, 2, tzinfo=timezone.utc), tree_id=tree, name='Blok A', latitude=-1., longitude=116.),
        SimpleNamespace(id=uuid4(), scanned_at=datetime(2026, 1, 2, 3, tzinfo=timezone.utc), tree_id=None, name=None),
    ]
    class Session:
        async def execute(self, query):
            return SimpleNamespace(all=lambda: rows)
    response = await reports.export_pdf(date(2026, 1, 2), date(2026, 1, 2), SimpleNamespace(id=uuid4()), Session())
    text = subprocess.run(['pdftotext', '-layout', '-', '-'], input=response.body, capture_output=True, check=True).stdout.decode()
    assert 'Kondisi pohon dalam periode: tidak diketahui 1' in text
    assert 'Scan terbaru dalam periode per pohon' in text
    assert str(tree) in text
    assert '02-01-2026 10:00 WITA' in text
    assert 'Penanganan: belum tersedia' in text
