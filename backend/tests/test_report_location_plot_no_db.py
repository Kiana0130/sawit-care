from datetime import date, datetime, timezone
from types import SimpleNamespace
from uuid import uuid4
import subprocess

import pytest

from app.api import reports


@pytest.mark.asyncio
async def test_report_plots_unique_locations_without_claiming_disease(monkeypatch):
    monkeypatch.setattr(reports, 'effective_plan', lambda user: 'pro')
    now = datetime(2026, 1, 2, tzinfo=timezone.utc)
    tree = uuid4()
    rows = [SimpleNamespace(id=uuid4(), scanned_at=now, tree_id=tree, tree_name='Blok A', latitude=-1., longitude=116., condition_name=None, treatment=None, confidence=None),
            SimpleNamespace(id=uuid4(), scanned_at=now, tree_id=tree, tree_name='Blok A', latitude=-1., longitude=116., condition_name=None, treatment=None, confidence=None)]

    class Session:
        async def execute(self, query):
            return SimpleNamespace(all=lambda: rows)

    response = await reports.export_pdf(date(2026, 1, 2), date(2026, 1, 2), SimpleNamespace(id=uuid4()), Session())
    text = subprocess.run(['pdftotext', '-layout', '-', '-'], input=response.body, capture_output=True, check=True).stdout.decode()
    assert 'Peta skematis lokasi pohon' in text
    assert '1 lokasi unik' in text
    assert 'bukan peta sebaran penyakit' in text
    assert '-1.00000' in text and '116.00000' in text
