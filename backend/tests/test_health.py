from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app

client = TestClient(app)


def test_root() -> None:
    response = client.get("/")
    assert response.status_code == 200
    assert response.json()["service"] == "Sawit Care API"


def test_health() -> None:
    response = client.get("/v1/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "sawit-care-api"
    # Deployment hints are reported as a list, empty when everything is configured.
    assert isinstance(body["warnings"], list)
    assert isinstance(body["admin_console"], bool)


def test_health_flags_missing_storage_volume_on_deployment(monkeypatch) -> None:
    """A PaaS deploy without a mounted volume silently loses photos on redeploy."""
    monkeypatch.setattr(settings, "deployment", True)
    monkeypatch.setattr(settings, "scan_storage_dir", "")
    body = client.get("/v1/health").json()
    assert "scan_storage_dir_not_set" in body["warnings"]


def test_health_is_quiet_when_storage_is_configured(monkeypatch) -> None:
    monkeypatch.setattr(settings, "deployment", True)
    monkeypatch.setattr(settings, "scan_storage_dir", "/data/scans")
    monkeypatch.setattr(settings, "environment", "sandbox")
    monkeypatch.setattr(settings, "midtrans_server_key", "x")
    monkeypatch.setattr(settings, "midtrans_signature_key", "x")
    monkeypatch.setattr(settings, "email_mode", "console")
    body = client.get("/v1/health").json()
    assert "scan_storage_dir_not_set" not in body["warnings"]
