"""Verification of Google ID tokens.

The device obtains an ID token from Google Sign-In. That token is a signed JWT
issued by Google, so the server verifies it instead of trusting whatever the
client claims about the user's identity.

Verification checks, all of which matter:
  * signature, against Google's published keys (fetched and cached by PyJWT)
  * `iss` is Google (a token from another issuer must never be accepted)
  * `aud` is one of our own client IDs (a token minted for a different app must
    never be accepted, otherwise any Google app could impersonate our users)
  * `exp` has not passed
  * `email_verified` is true, because we use the address to link accounts
"""
import logging

import jwt
from jwt import PyJWKClient

from app.core.config import settings

logger = logging.getLogger(__name__)

GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs"
VALID_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}


class GoogleTokenError(Exception):
    """Raised when a token cannot be trusted. Message is safe to log."""


def allowed_audiences() -> list[str]:
    return [item.strip() for item in settings.google_client_ids.split(",") if item.strip()]


_jwk_client: PyJWKClient | None = None


def _keys() -> PyJWKClient:
    global _jwk_client
    if _jwk_client is None:
        # Caches Google's keys and refreshes them when a new `kid` appears.
        _jwk_client = PyJWKClient(GOOGLE_CERTS_URL)
    return _jwk_client


def verify_google_id_token(token: str) -> dict:
    """Return the verified claims, or raise GoogleTokenError."""
    audiences = allowed_audiences()
    if not audiences:
        # Fail closed: without configured audiences any token would be accepted.
        raise GoogleTokenError("google_sign_in_not_configured")
    try:
        signing_key = _keys().get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            audience=audiences,
            options={"require": ["exp", "iss", "aud", "sub"]},
        )
    except jwt.PyJWKClientError as exc:
        raise GoogleTokenError(f"signing_key_unavailable: {exc}") from exc
    except jwt.InvalidTokenError as exc:
        raise GoogleTokenError(f"invalid_token: {exc}") from exc

    if claims.get("iss") not in VALID_ISSUERS:
        raise GoogleTokenError("invalid_issuer")
    if not claims.get("sub"):
        raise GoogleTokenError("missing_sub")
    if not claims.get("email"):
        raise GoogleTokenError("missing_email")
    if claims.get("email_verified") not in (True, "true"):
        raise GoogleTokenError("email_not_verified")
    return claims
