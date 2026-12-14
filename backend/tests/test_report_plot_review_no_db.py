from datetime import date, datetime, timezone
from types import SimpleNamespace
from uuid import uuid4
import subprocess

import pytest
from app.api import reports


@pytest.mark.asyncio
async def test_plot_counts_distinct_coordinates_not_tree_ids(monkeypatch):
    monkeypatch.setattr(reports, 'effective_plan', lambda user: 'pro')
    rows = [SimpleNamespace(id=uuid4(), scanned_at=datetime(2026, 1, 2, tzinfo=timezone.utc), tree_id=uuid4(), tree_name='Tree', latitude=1., longitude=2., condition_name=None, treatment=None, confidence=None) for _ in range(2)]
    class Session:
        async def execute(self, query):
            return SimpleNamespace(all=lambda: rows)
    response = await reports.export_pdf(date(2026, 1, 2), date(2026, 1, 2), SimpleNamespace(id=uuid4()), Session())
    text = subprocess.run(['pdftotext', '-', '-'], input=response.body, capture_output=True, check=True).stdout.decode()
    assert '1 lokasi unik' in text


@pytest.mark.asyncio
async def test_plot_warns_when_longitudes_span_antimeridian(monkeypatch):
    monkeypatch.setattr(reports, 'effective_plan', lambda user: 'pro')
    rows = [SimpleNamespace(id=uuid4(), scanned_at=datetime(2026, 1, 2, tzinfo=timezone.utc), tree_id=uuid4(), tree_name='Tree', latitude=1., longitude=lon, condition_name=None, treatment=None, confidence=None) for lon in (179.9, -179.9)]
    class Session:
        async def execute(self, query):
            return SimpleNamespace(all=lambda: rows)
    response = await reports.export_pdf(date(2026, 1, 2), date(2026, 1, 2), SimpleNamespace(id=uuid4()), Session())
    text = subprocess.run(['pdftotext', '-', '-'], input=response.body, capture_output=True, check=True).stdout.decode()
    assert 'antimeridian' in text.lower()
    assert 'jarak' in text.lower()
