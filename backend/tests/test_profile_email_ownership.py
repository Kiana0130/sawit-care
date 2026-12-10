import pytest

from tests.test_email_race_security import client  # noqa: F401


@pytest.mark.asyncio
async def test_profile_rejects_unverified_email_change_without_mutating_name(client):
    response = await client.post('/v1/auth/register', json={'name': 'Farmer', 'email': 'owner@example.com', 'password': 'old-password-123'})
    assert response.status_code == 201
    headers = {'Authorization': 'Bearer ' + response.json()['tokens']['access_token']}
    response = await client.patch('/v1/users/me', headers=headers, json={'name': 'Changed', 'email': 'unverified@example.com'})
    assert response.status_code == 403
    assert response.json()['detail'] == 'EMAIL_CHANGE_REQUIRES_VERIFICATION'
    profile = await client.get('/v1/users/me', headers=headers)
    assert profile.json()['email'] == 'owner@example.com'
    assert profile.json()['name'] == 'Farmer'
