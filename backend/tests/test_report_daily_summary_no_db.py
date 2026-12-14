from datetime import date, datetime, timezone
from types import SimpleNamespace
from uuid import uuid4
import subprocess

import pytest

from app.api import reports


@pytest.mark.asyncio
async def test_pdf_summarizes_scan_counts_by_wita_day(monkeypatch):
    monkeypatch.setattr(reports, 'effective_plan', lambda user: 'pro')
    rows = [
        SimpleNamespace(id=uuid4(), scanned_at=datetime(2026, 1, 1, 15, tzinfo=timezone.utc), tree_name=None, condition_name=None, treatment=None, confidence=None, latitude=None, longitude=None),
        SimpleNamespace(id=uuid4(), scanned_at=datetime(2026, 1, 1, 16, tzinfo=timezone.utc), tree_name=None, condition_name=None, treatment=None, confidence=None, latitude=None, longitude=None),
        SimpleNamespace(id=uuid4(), scanned_at=datetime(2026, 1, 2, 1, tzinfo=timezone.utc), tree_name=None, condition_name=None, treatment=None, confidence=None, latitude=None, longitude=None),
    ]

    class Session:
        async def execute(self, query):
            return SimpleNamespace(all=lambda: rows)

    response = await reports.export_pdf(date(2026, 1, 1), date(2026, 1, 2), SimpleNamespace(id=uuid4()), Session())
    text = subprocess.run(['pdftotext', '-layout', '-', '-'], input=response.body, capture_output=True, check=True).stdout.decode()
    assert 'Ringkasan scan per hari (WITA)' in text
    assert '01-01-2026: 1 scan' in text
    assert '02-01-2026: 2 scan' in text
    assert text.index('01-01-2026: 1 scan') < text.index('02-01-2026: 2 scan')
    assert 'Ringkasan scan per hari (WITA)' in text
