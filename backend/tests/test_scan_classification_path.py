"""Whitebox gap: the classification branch of POST /v1/scans was never executed.

Coverage showed lines 259-274 of app/api/scans.py unreached: every existing test
uploaded a photo without `condition_code`, so the path the real app uses on every
scan — send the on-device verdict, let the server apply the confidence threshold — had no
test at all.

These cases walk each branch of that block:
  condition_code absent            -> pending / UNDETERMINED
  unknown code                     -> 422 INVALID_CONDITION_CODE
  code without confidence          -> 422 INVALID_CONFIDENCE
  SEHAT at/above threshold         -> healthy / CLASSIFIED
  disease at/above threshold       -> sick / CLASSIFIED
  anything below threshold         -> pending, class discarded, raw score kept
"""
import uuid

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.main import app
from app.models import ConditionClass, Scan

from .test_scans_api import (  # noqa: F401
    SessionLocal, create_test_database, image_upload, make_jpeg, request_headers, scan_user,
)


@pytest.fixture(autouse=True)
def _database(create_test_database):
    """Reuse the schema/override fixture from test_scans_api for this module too."""
    yield


async def seed_condition(code: str, name: str, category: str = "penyakit") -> None:
    async with SessionLocal() as session:
        if await session.scalar(select(ConditionClass).where(ConditionClass.code == code)) is None:
            session.add(ConditionClass(code=code, name=name, category=category, treatment=f"Penanganan {name}."))
            await session.commit()


async def upload(token: str, **classification: str):
    data, files = image_upload(str(uuid.uuid4()), make_jpeg())
    data.update(classification)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        return await client.post("/v1/scans", headers=request_headers(token), data=data, files=files)


@pytest.mark.asyncio
async def test_classified_healthy_scan_is_stored_as_healthy(scan_user):
    _, token = scan_user
    await seed_condition("SEHAT", "Sehat", "sehat")
    response = await upload(token, condition_code="SEHAT", confidence="91.7",
                            model1_version="model1_palm_leaf", model2_version="m2_v3")
    assert response.status_code == 201
    body = response.json()
    assert body["status"] == "healthy"
    assert body["disease"] == "Sehat"
    assert body["category"] == "sehat"
    assert body["confidence"] == 91.7
    assert body["result_status"] == "CLASSIFIED"


@pytest.mark.asyncio
async def test_classified_disease_scan_is_stored_as_sick(scan_user):
    _, token = scan_user
    await seed_condition("Fusarium_Wilt", "Fusarium Wilt")
    response = await upload(token, condition_code="Fusarium_Wilt", confidence="83.5")
    assert response.status_code == 201
    body = response.json()
    assert body["status"] == "sick"
    assert body["disease"] == "Fusarium Wilt"
    assert body["confidence"] == 83.5


@pytest.mark.asyncio
async def test_scan_at_exactly_the_threshold_counts_as_determined(scan_user):
    """The threshold is inclusive: 60.0 is a verdict, 59.9 is not."""
    _, token = scan_user
    await seed_condition("Leaf_Spot", "Bercak Daun")
    response = await upload(token, condition_code="Leaf_Spot", confidence="60")
    assert response.status_code == 201
    assert response.json()["status"] == "sick"


@pytest.mark.asyncio
async def test_below_threshold_keeps_the_raw_score_but_hides_the_class(scan_user):
    """NFR-7: never present a class the model was not confident about."""
    _, token = scan_user
    await seed_condition("Leaf_Spot", "Bercak Daun")
    response = await upload(token, condition_code="Leaf_Spot", confidence="59.9")
    assert response.status_code == 201
    body = response.json()
    assert body["status"] == "pending"
    assert body["disease"] is None
    assert body["confidence"] is None
    assert body["result_status"] == "UNDETERMINED"
    # The score is kept for calibration even though it is not shown as a result.
    async with SessionLocal() as session:
        stored = await session.scalar(select(Scan).where(Scan.id == uuid.UUID(body["id"])))
        assert stored is not None
        assert stored.confidence is not None
        assert float(stored.confidence) == 59.9
        assert stored.top_condition_code == "Leaf_Spot"


@pytest.mark.asyncio
async def test_unknown_condition_code_is_rejected(scan_user):
    _, token = scan_user
    response = await upload(token, condition_code="Tidak_Ada", confidence="90")
    assert response.status_code == 422
    assert response.json()["detail"] == "INVALID_CONDITION_CODE"


@pytest.mark.asyncio
async def test_code_without_confidence_is_rejected(scan_user):
    _, token = scan_user
    await seed_condition("SEHAT", "Sehat", "sehat")
    response = await upload(token, condition_code="SEHAT")
    assert response.status_code == 422
    assert response.json()["detail"] == "INVALID_CONFIDENCE"


@pytest.mark.asyncio
async def test_rejected_classification_does_not_consume_quota(scan_user):
    """A 422 must not burn a daily scan (ADR-009)."""
    _, token = scan_user
    await upload(token, condition_code="Tidak_Ada", confidence="90")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        quota = await client.get("/v1/scans/quota", headers=request_headers(token))
    assert quota.json()["used"] == 0


@pytest.mark.asyncio
async def test_model_versions_are_persisted_for_traceability(scan_user):
    """NFR-16: every scan must be identifiable by the model versions used."""
    _, token = scan_user
    await seed_condition("SEHAT", "Sehat", "sehat")
    response = await upload(token, condition_code="SEHAT", confidence="99",
                            model1_version="model1_palm_leaf",
                            model2_version="sawitcare_mobilenetv3small_v3_float16")
    assert response.status_code == 201
    async with SessionLocal() as session:
        stored = await session.scalar(select(Scan).where(Scan.id == uuid.UUID(response.json()["id"])))
        assert stored is not None
        assert stored.model1_version == "model1_palm_leaf"
        assert stored.model2_version == "sawitcare_mobilenetv3small_v3_float16"
