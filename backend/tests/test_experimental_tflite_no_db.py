import hashlib
from io import BytesIO

import numpy as np
from PIL import Image


def test_real_model_preprocessing_and_probabilities():
    from app.services.experimental_tflite import CLASSES, classify, preprocess
    from app.api.experimental import MODEL

    assert MODEL.name == 'sawitcare_mobilenetv3small_v3_float16.tflite'
    assert hashlib.sha256(MODEL.read_bytes()).hexdigest() == 'b0b4a85dcc0692df17302d899b2f75df9a9a8af1412131ecb545ef568b003ca8'
    assert CLASSES == ('Fusarium_Wilt', 'Leaf_Spot', 'Magnesium_Deficiency',
                       'Manganese_Deficiency', 'Potassium_Deficiency', 'Rachis_Blight', 'SEHAT')

    image = Image.new('RGB', (13, 7), (12, 128, 250))
    buf = BytesIO()
    image.save(buf, format='PNG')
    tensor = preprocess(buf.getvalue())
    assert tensor.shape == (1, 224, 224, 3)
    assert tensor.dtype == np.float32
    np.testing.assert_array_equal(tensor[0, 100, 100], [12, 128, 250])
    result = classify(buf.getvalue(), MODEL)
    assert result['experimental'] is True
    assert len(result['scores']) == 7
    assert abs(sum(result['scores'].values()) - 1) < 1e-4
    assert result['predicted_class'] in result['scores']


def test_experiment_is_opt_in_authenticated_and_does_not_persist(monkeypatch):
    from fastapi.testclient import TestClient
    from app.main import app
    from app.api.dependencies import get_current_user

    from types import SimpleNamespace
    buf = BytesIO()
    Image.new('RGB', (200, 200), (40, 100, 30)).save(buf, format='PNG')
    monkeypatch.delenv('EXPERIMENTAL_TFLITE_ENABLED', raising=False)
    with TestClient(app) as client:
        assert client.post('/v1/experimental/classify', files={'image': ('x.png', buf.getvalue(), 'image/png')}).status_code in (401, 403, 404)
        app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id='existing-test-user')
        try:
            assert client.post('/v1/experimental/classify', files={'image': ('x.png', buf.getvalue(), 'image/png')}).status_code == 404
            monkeypatch.setenv('EXPERIMENTAL_TFLITE_ENABLED', 'true')
            response = client.post('/v1/experimental/classify', files={'image': ('x.png', buf.getvalue(), 'image/png')})
            assert response.status_code == 200
            assert response.headers['cache-control'] == 'no-store'
            assert response.json()['experimental'] is True
            assert client.post('/v1/experimental/classify', files={'image': ('x.png', b'bad', 'image/png')}).status_code == 422
            assert client.post('/v1/experimental/classify', files={'image': ('x.txt', b'bad', 'text/plain')}).status_code == 422
            assert client.post('/v1/experimental/classify', files={'image': ('x.png', b'x' * (11 * 1024 * 1024), 'image/png')}).status_code == 413
        finally:
            app.dependency_overrides.pop(get_current_user, None)
