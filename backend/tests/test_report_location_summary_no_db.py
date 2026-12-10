from datetime import date, datetime, timezone
from types import SimpleNamespace
from uuid import uuid4
import subprocess

import pytest

from app.api import reports


@pytest.mark.asyncio
async def test_report_summarizes_linked_scans_and_distinct_trees(monkeypatch):
    monkeypatch.setattr(reports, 'effective_plan', lambda user: 'pro')
    tree = uuid4()
    now = datetime(2026, 1, 2, tzinfo=timezone.utc)
    rows = [SimpleNamespace(id=uuid4(), scanned_at=now, tree_id=tree, name='Blok A', latitude=-1., longitude=116.),
            SimpleNamespace(id=uuid4(), scanned_at=now, tree_id=tree, name='Blok A', latitude=-1., longitude=116.),
            SimpleNamespace(id=uuid4(), scanned_at=now, tree_id=None, name=None)]

    class Session:
        async def execute(self, query):
            return SimpleNamespace(all=lambda: rows)

    response = await reports.export_pdf(date(2026, 1, 2), date(2026, 1, 2), SimpleNamespace(id=uuid4()), Session())
    text = subprocess.run(['pdftotext', '-layout', '-', '-'], input=response.body, capture_output=True, check=True).stdout.decode()
    assert 'Pohon berbeda dengan scan: 1' in text
    assert 'Scan terhubung ke pohon: 2' in text
    assert 'Scan tanpa pohon: 1' in text
    assert 'Jumlah scan: 3' in text
