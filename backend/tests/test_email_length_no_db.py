import pytest
from pydantic import ValidationError

from app.schemas.auth import RegisterRequest
from app.schemas.user import UpdateProfileRequest


# Valid email syntax, but longer than users.email VARCHAR(150).
LONG_EMAIL = f"{'a' * 64}@{'b' * 63}.{'c' * 25}.com"


@pytest.mark.parametrize("model,fields", [
    (RegisterRequest, {"name": "Test User", "password": "a-secure-password"}),
    (UpdateProfileRequest, {}),
])
def test_account_email_rejects_values_longer_than_database_column(model, fields):
    assert len(LONG_EMAIL) > 150
    with pytest.raises(ValidationError):
        model(email=LONG_EMAIL, **fields)
