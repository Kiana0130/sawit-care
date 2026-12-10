import os
import subprocess
import sys
from pathlib import Path

import pytest


@pytest.mark.parametrize(('environment', 'server', 'signature', 'expected', 'code'), [
    ('sandbox', 'fake-server', 'fake-signature', 'ready', 0),
    ('development', 'fake-server', 'fake-signature', 'environment_not_sandbox', 1),
    ('production', 'fake-server', 'fake-signature', 'environment_not_sandbox', 1),
    ('sandbox', '', 'fake-signature', 'missing_server_key', 1),
    ('sandbox', 'fake-server', ' ', 'missing_signature_key', 1),
])
def test_payment_diagnostic_uses_isolated_configuration(tmp_path, environment, server, signature, expected, code):
    backend = Path(__file__).resolve().parents[1]
    env = {'PATH': os.defpath, 'HOME': str(tmp_path), 'PYTHONPATH': str(backend),
           'ENVIRONMENT': environment, 'MIDTRANS_SERVER_KEY': server,
           'MIDTRANS_SIGNATURE_KEY': signature}
    result = subprocess.run([sys.executable, '-m', 'app.payment_config_check'], cwd=tmp_path,
                            env=env, capture_output=True, text=True, timeout=10)
    assert result.returncode == code, result.stderr
    assert expected in result.stdout
    assert 'fake-server' not in result.stdout + result.stderr
    assert 'fake-signature' not in result.stdout + result.stderr
