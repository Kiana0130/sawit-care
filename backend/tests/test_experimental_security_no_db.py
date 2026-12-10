from io import BytesIO
from types import SimpleNamespace

from fastapi.testclient import TestClient
from PIL import Image


def test_production_cannot_enable_experiment(monkeypatch):
    from app.main import app
    from app.api.dependencies import get_current_user
    from app.core.config import settings

    monkeypatch.setenv('EXPERIMENTAL_TFLITE_ENABLED', 'true')
    monkeypatch.setattr(settings, 'environment', 'production')
    previous = app.dependency_overrides.copy()
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id='test-user')
    image = BytesIO()
    Image.new('RGB', (20, 20)).save(image, format='PNG')
    try:
        with TestClient(app) as client:
            result = client.post('/v1/experimental/classify', files={'image': ('x.png', image.getvalue(), 'image/png')})
        assert result.status_code == 404
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)


def test_authenticated_user_rate_limit(monkeypatch):
    from app.main import app
    from app.api.dependencies import get_current_user
    from app.core.config import settings

    monkeypatch.setenv('EXPERIMENTAL_TFLITE_ENABLED', 'true')
    monkeypatch.setattr(settings, 'environment', 'sandbox')
    previous = app.dependency_overrides.copy()
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id='rate-limit-user')
    image = BytesIO()
    Image.new('RGB', (20, 20)).save(image, format='PNG')
    try:
        with TestClient(app) as client:
            statuses = [client.post('/v1/experimental/classify', files={'image': ('x.png', image.getvalue(), 'image/png')}).status_code for _ in range(6)]
        assert statuses == [200] * 5 + [429]
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)


def test_inference_busy_rejects_without_queueing(monkeypatch):
    import concurrent.futures
    import threading
    from app.main import app
    from app.api.dependencies import get_current_user
    from app.core.config import settings
    from app.services import experimental_tflite

    entered, release = threading.Event(), threading.Event()
    real_classify = experimental_tflite.classify

    def slow_real_classify(*args):
        entered.set()
        assert release.wait(10)
        return real_classify(*args)

    monkeypatch.setattr(experimental_tflite, 'classify', slow_real_classify)
    monkeypatch.setenv('EXPERIMENTAL_TFLITE_ENABLED', 'true')
    monkeypatch.setattr(settings, 'environment', 'sandbox')
    previous = app.dependency_overrides.copy()
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id='concurrency-user')
    image = BytesIO()
    Image.new('RGB', (20, 20)).save(image, format='PNG')
    def post(client):
        return client.post('/v1/experimental/classify', files={'image': ('x.png', image.getvalue(), 'image/png')})
    try:
        with TestClient(app) as client, concurrent.futures.ThreadPoolExecutor() as pool:
            first = pool.submit(post, client)
            try:
                assert entered.wait(5)
                assert post(client).status_code == 503
            finally:
                release.set()
            assert first.result().status_code == 200
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)
