from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


class RegisterRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=2, max_length=100)
    email: EmailStr = Field(max_length=150)
    password: str = Field(min_length=12, max_length=128)
    device_id: str | None = Field(default=None, min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).lower()


class LoginRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    # Optional so web and older clients keep working; the server enforces
    # single-device only when a stable device identifier is supplied.
    device_id: str | None = Field(default=None, min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).lower()


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=1, max_length=512)


class UserResponse(BaseModel):
    id: str
    name: str
    email: EmailStr
    plan: str
    subscription_end_date: str | None = None


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int


class AuthResponse(BaseModel):
    user: UserResponse
    tokens: TokenResponse


class RegisterResponse(BaseModel):
    """Registration no longer signs the user in: the address must be confirmed first."""

    email: EmailStr
    email_verified: bool = False
    verification_sent: bool


class VerifyEmailRequest(BaseModel):
    token: str = Field(min_length=16, max_length=512)


class ResendVerificationRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    email: EmailStr

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).lower()


class GoogleLoginRequest(BaseModel):
    """An ID token issued by Google Sign-In on the device.

    The token is verified server-side (signature, issuer, audience) before any
    account is created or linked; the client is never trusted for identity.
    """

    model_config = ConfigDict(str_strip_whitespace=True)

    id_token: str = Field(min_length=32, max_length=4096)
    device_id: str | None = Field(default=None, min_length=8, max_length=128)


class SimpleMessage(BaseModel):
    message: str


class ForgotPasswordRequest(BaseModel):
    """Ask for a reset link. The response never reveals whether the address exists."""

    model_config = ConfigDict(str_strip_whitespace=True)

    email: EmailStr

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).lower()


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=16, max_length=512)
    # Same floor as registration, so a reset can never weaken the account.
    password: str = Field(min_length=12, max_length=128)
