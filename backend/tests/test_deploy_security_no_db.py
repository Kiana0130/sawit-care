import os
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.core import security


@pytest.mark.parametrize("environment", ["production", "sandbox", "staging"])
@pytest.mark.parametrize("key", ["development-only-secret-change-before-deploy-32-bytes", " " * 40, "short"])
def test_non_development_rejects_weak_jwt(monkeypatch, environment, key):
    monkeypatch.setattr(security, "settings", SimpleNamespace(environment=environment, jwt_secret_key=key, jwt_algorithm="HS256"))
    with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"):
        security.validate_runtime_settings()


def test_development_allows_explicit_local_key(monkeypatch):
    monkeypatch.setattr(security, "settings", SimpleNamespace(environment="development", jwt_secret_key="local", jwt_algorithm="HS256"))
    security.validate_runtime_settings()


def test_deployment_rejects_development_mode(monkeypatch):
    monkeypatch.setattr(security, "settings", SimpleNamespace(environment="development", deployment=True, jwt_secret_key="local", jwt_algorithm="HS256"))
    with pytest.raises(RuntimeError, match="ENVIRONMENT"):
        security.validate_runtime_settings()


def test_sandbox_accepts_configured_key(monkeypatch):
    monkeypatch.setattr(security, "settings", SimpleNamespace(environment="sandbox", jwt_secret_key="rAndom-test-key-for-sandbox-1234567890", jwt_algorithm="HS256"))
    security.validate_runtime_settings()


def test_rejects_unsafe_jwt_algorithm(monkeypatch):
    monkeypatch.setattr(security, "settings", SimpleNamespace(environment="production", jwt_secret_key="rAndom-test-key-for-sandbox-1234567890", jwt_algorithm="none"))
    with pytest.raises(RuntimeError, match="JWT_ALGORITHM"):
        security.validate_runtime_settings()


def test_deploy_compose_requires_configuration_and_does_not_publish_internal_services(tmp_path):
    if not shutil.which("docker"):
        pytest.skip("docker compose unavailable")
    compose = Path(__file__).resolve().parents[1] / "docker-compose.deploy.yml"
    shutil.copy(compose, tmp_path / compose.name)
    (tmp_path / ".env").write_text("")
    env = {"PATH": os.environ["PATH"], "HOME": str(tmp_path), "DOCKER_CONFIG": str(tmp_path)}
    command = ["docker", "compose", "--project-directory", str(tmp_path), "-f", str(tmp_path / compose.name), "config"]
    missing = subprocess.run(command, env=env, text=True, capture_output=True)
    assert missing.returncode != 0
    env.update(POSTGRES_PASSWORD="example-db-password", MINIO_ROOT_USER="example-user", MINIO_ROOT_PASSWORD="example-minio-password", DATABASE_URL="postgresql+asyncpg://example:example@postgres:5432/example", ENVIRONMENT="sandbox", JWT_SECRET_KEY="example-test-only-jwt-key-1234567890")
    rendered = subprocess.run(command + ["--format", "json"], env=env, text=True, capture_output=True)
    assert rendered.returncode == 0, rendered.stderr
    import json
    services = json.loads(rendered.stdout)["services"]
    assert not services["postgres"].get("ports")
    assert not services["minio"].get("ports")
    assert services["api"]["ports"][0]["host_ip"] in ("127.0.0.1", "::1")
    assert services["api"]["environment"]["ENVIRONMENT"] == "sandbox"
    assert services["api"]["environment"]["DEPLOYMENT"] == "true"
    for variable in ("POSTGRES_PASSWORD", "MINIO_ROOT_USER", "MINIO_ROOT_PASSWORD", "DATABASE_URL", "ENVIRONMENT", "JWT_SECRET_KEY"):
        incomplete = dict(env)
        incomplete[variable] = ""
        assert subprocess.run(command, env=incomplete, text=True, capture_output=True).returncode != 0, variable


def test_local_compose_binds_development_services_to_loopback(tmp_path):
    if not shutil.which("docker"):
        pytest.skip("docker compose unavailable")
    compose = Path(__file__).resolve().parents[1] / "docker-compose.yml"
    shutil.copy(compose, tmp_path / compose.name)
    (tmp_path / ".env").write_text("")
    env = {"PATH": os.environ["PATH"], "HOME": str(tmp_path), "DOCKER_CONFIG": str(tmp_path)}
    result = subprocess.run(["docker", "compose", "--project-directory", str(tmp_path), "-f", str(tmp_path / compose.name), "config", "--format", "json"], env=env, text=True, capture_output=True)
    assert result.returncode == 0, result.stderr
    import json
    services = json.loads(result.stdout)["services"]
    for name in ("postgres", "minio", "api"):
        assert all(port["host_ip"] == "127.0.0.1" for port in services[name]["ports"])
