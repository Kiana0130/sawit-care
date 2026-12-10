from datetime import datetime, timedelta, timezone
from uuid import uuid4

from app.api.dependencies import user_response
from app.models import User


def test_active_pro_response_contains_timezone_aware_expiry():
    expiry = datetime.now(timezone.utc) + timedelta(days=10)
    user = User(id=uuid4(), name='Budi', email='budi@example.com', plan='pro', pro_expires_at=expiry)
    response = user_response(user)
    assert response.plan == 'pro'
    assert datetime.fromisoformat(response.subscription_end_date) == expiry


def test_free_response_does_not_expose_stale_expiry():
    user = User(id=uuid4(), name='Budi', email='budi@example.com', plan='pro', pro_expires_at=datetime.now(timezone.utc) - timedelta(days=1))
    response = user_response(user)
    assert response.plan == 'free'
    assert response.subscription_end_date is None
