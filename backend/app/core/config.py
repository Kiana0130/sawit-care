from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field, model_validator


class Settings(BaseSettings):
    app_name: str = "Sawit Care API"
    environment: str = "development"
    deployment: bool = False
    api_v1_prefix: str = "/v1"
    database_url: str = "postgresql+asyncpg://sawitcare:sawitcare@localhost:5432/sawitcare"
    db_echo: bool = False
    cors_origins: str = "http://localhost:8081,http://localhost:19006"
    port: int = 8000
    midtrans_server_key: str = ""
    midtrans_signature_key: str = ""
    jwt_secret_key: str = "development-only-secret-change-before-deploy-32-bytes"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 30
    image_quality_min_brightness: float = Field(default=40, ge=0, le=255, allow_inf_nan=False)
    image_quality_max_brightness: float = Field(default=220, ge=0, le=255, allow_inf_nan=False)
    image_quality_min_laplacian_variance: float = Field(default=100, ge=0, allow_inf_nan=False)

    @model_validator(mode="after")
    def validate_quality_thresholds(self):
        if self.image_quality_min_brightness > self.image_quality_max_brightness:
            raise ValueError("image quality brightness minimum exceeds maximum")
        return self

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    def payment_config_issues(self) -> list[str]:
        issues = []
        if self.environment != "sandbox":
            issues.append("environment_not_sandbox")
        if not self.midtrans_server_key.strip():
            issues.append("missing_server_key")
        if not self.midtrans_signature_key.strip():
            issues.append("missing_signature_key")
        return issues

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


settings = Settings()
