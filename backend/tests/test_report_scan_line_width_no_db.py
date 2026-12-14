from datetime import date, datetime, timezone
from types import SimpleNamespace
from uuid import UUID
import subprocess
import xml.etree.ElementTree as ET

import pytest

from app.api import reports


@pytest.mark.asyncio
async def test_scan_details_fit_within_pdf_page_margins(monkeypatch):
    monkeypatch.setattr(reports, 'effective_plan', lambda user: 'pro')
    scan_id = UUID('ffffffff-ffff-ffff-ffff-ffffffffffff')
    row = SimpleNamespace(id=scan_id, scanned_at=datetime(2026, 1, 2, tzinfo=timezone.utc), tree_name=None, condition_name=None, treatment=None, confidence=None, latitude=None, longitude=None)

    class Session:
        async def execute(self, query):
            return SimpleNamespace(all=lambda: [row])

    response = await reports.export_pdf(date(2026, 1, 2), date(2026, 1, 2), SimpleNamespace(id=scan_id), Session())
    bbox = subprocess.run(['pdftotext', '-bbox', '-', '-'], input=response.body, capture_output=True, check=True).stdout
    root = ET.fromstring(bbox)
    words = [node for node in root.iter() if node.tag.endswith('word')]
    assert any('Tanpa' in (word.text or '') or 'terklasifikasi' in (word.text or '') for word in words)
    assert all(float(word.attrib['xMax']) <= 550 for word in words)
