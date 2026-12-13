import json
import os
from pathlib import Path
import subprocess


import pytest


@pytest.mark.parametrize(('trusted', 'expected'), [(None, ''), ('10.2.0.5', '10.2.0.5')])
def test_container_requires_explicit_trusted_proxy(tmp_path, trusted, expected):
    dockerfile = (Path(__file__).resolve().parents[1] / 'Dockerfile').read_text()
    command = json.loads(next(line[4:] for line in dockerfile.splitlines() if line.startswith('CMD ')))
    # The entrypoint chains migrations and seeds before uvicorn, so every
    # executable it calls must be stubbed or the test would touch a real database.
    for name in ('alembic', 'python', 'uvicorn'):
        executable = tmp_path / name
        executable.write_text('#!/bin/sh\n' + ('printf "%s\\n" "$@"\n' if name == 'uvicorn' else 'exit 0\n'))
        executable.chmod(0o755)
    env = {'PATH': str(tmp_path) + os.pathsep + os.defpath, 'PORT': '8000'}
    if trusted is not None:
        env['TRUSTED_PROXY_IPS'] = trusted
    args = subprocess.check_output(command, env=env, text=True).splitlines()
    assert '--forwarded-allow-ips' in args
    assert args[args.index('--forwarded-allow-ips') + 1] == expected
