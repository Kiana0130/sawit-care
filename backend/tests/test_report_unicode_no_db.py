from datetime import date, datetime, timezone
from types import SimpleNamespace
from uuid import uuid4
import subprocess

import pytest

from app.api import reports


@pytest.mark.asyncio
async def test_report_preserves_accented_tree_names(monkeypatch):
    monkeypatch.setattr(reports, 'effective_plan', lambda user: 'pro')
    row = SimpleNamespace(id=uuid4(), scanned_at=datetime(2026, 1, 2, tzinfo=timezone.utc), tree_id=uuid4(), tree_name='Kebun Łódź', latitude=-1.0, longitude=116.0, condition_name=None, treatment=None, confidence=None)

    class Session:
        async def execute(self, query):
            return SimpleNamespace(all=lambda: [row])

    response = await reports.export_pdf(date(2026, 1, 2), date(2026, 1, 2), SimpleNamespace(id=uuid4()), Session())
    text = subprocess.run(['pdftotext', '-', '-'], input=response.body, capture_output=True, check=True).stdout.decode()
    assert 'Kebun Łódź' in text


@pytest.mark.asyncio
async def test_accented_tree_name_survives_a_page_break(monkeypatch):
    monkeypatch.setattr(reports, 'effective_plan', lambda user: 'pro')
    rows = [SimpleNamespace(id=uuid4(), scanned_at=datetime(2026, 1, 2, tzinfo=timezone.utc), tree_id=uuid4(), tree_name='Kebun Łódź', latitude=-1.0, longitude=116.0, condition_name=None, treatment=None, confidence=None) for _ in range(40)]

    class Session:
        async def execute(self, query):
            return SimpleNamespace(all=lambda: rows)

    response = await reports.export_pdf(date(2026, 1, 2), date(2026, 1, 2), SimpleNamespace(id=uuid4()), Session())
    text = subprocess.run(['pdftotext', '-', '-'], input=response.body, capture_output=True, check=True).stdout.decode()
    assert text.count('Kebun Łódź') >= len(rows)
    assert text.count('\f') > 1
