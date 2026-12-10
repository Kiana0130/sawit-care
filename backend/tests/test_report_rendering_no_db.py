from datetime import date, datetime, timezone
from types import SimpleNamespace
from uuid import uuid4
import subprocess

import pytest

from app.api import reports


@pytest.mark.asyncio
async def test_long_tree_name_is_preserved_in_pdf_without_database(monkeypatch):
    monkeypatch.setattr(reports, 'effective_plan', lambda user: 'pro')
    name = 'Kebun-' + 'W' * 100
    row = SimpleNamespace(id=uuid4(), scanned_at=datetime(2026, 1, 2, tzinfo=timezone.utc), name=name, latitude=-1.23456, longitude=116.78901)

    class Session:
        async def execute(self, query):
            return SimpleNamespace(all=lambda: [row])

    response = await reports.export_pdf(date(2026, 1, 2), date(2026, 1, 2), SimpleNamespace(id=uuid4()), Session())
    text = subprocess.run(['pdftotext', '-layout', '-', '-'], input=response.body, capture_output=True, check=True).stdout.decode()
    assert ''.join(text.split()).count('W' * 100) == 1
    assert '-1.23456,116.78901' in ''.join(text.split())
