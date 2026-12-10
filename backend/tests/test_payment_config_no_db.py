import pytest
from fastapi import HTTPException

from app.api.payments import configured
from app.core.config import settings


@pytest.mark.parametrize('environment', ['production', 'development', '', 'Sandbox', ' sandbox '])
def test_payments_fail_closed_without_explicit_sandbox(monkeypatch, environment):
    monkeypatch.setattr(settings, 'environment', environment)
    monkeypatch.setattr(settings, 'midtrans_server_key', 'test-server')
    monkeypatch.setattr(settings, 'midtrans_signature_key', 'test-signature')
    with pytest.raises(HTTPException) as error:
        configured()
    assert error.value.status_code == 503
    assert error.value.detail == 'PAYMENT_SERVICE_UNAVAILABLE'


def test_payments_allow_explicit_sandbox_with_both_keys(monkeypatch):
    monkeypatch.setattr(settings, 'environment', 'sandbox')
    monkeypatch.setattr(settings, 'midtrans_server_key', 'test-server')
    monkeypatch.setattr(settings, 'midtrans_signature_key', 'test-signature')
    configured()


@pytest.mark.parametrize('server,signature', [('', 'test-signature'), ('test-server', ''), ('  ', 'test-signature'), ('test-server', '  ')])
def test_payments_reject_missing_or_blank_keys(monkeypatch, server, signature):
    monkeypatch.setattr(settings, 'environment', 'sandbox')
    monkeypatch.setattr(settings, 'midtrans_server_key', server)
    monkeypatch.setattr(settings, 'midtrans_signature_key', signature)
    with pytest.raises(HTTPException) as error:
        configured()
    assert error.value.status_code == 503
