from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field, model_validator


class Settings(BaseSettings):
    app_name: str = "Sawit Care API"
    environment: str = "development"
    deployment: bool = False
    api_v1_prefix: str = "/v1"
    database_url: str = "postgresql+asyncpg://sawitcare:sawitcare@localhost:5432/sawitcare"
    db_echo: bool = False
    # Supabase (and most managed Postgres) require TLS. Empty = no TLS, which is
    # correct for a local database.
    db_ssl: str = ""
    # Supabase's transaction-mode pooler (port 6543) does not support prepared
    # statements. asyncpg must disable its caches there or every query fails with
    # "prepared statement already exists". Keep 0 when using the pooler.
    db_statement_cache_size: int = Field(default=100, ge=0)
    db_pool_size: int = Field(default=5, ge=1, le=50)
    db_max_overflow: int = Field(default=5, ge=0, le=50)
    # Recycle before the pooler drops an idle connection underneath us.
    db_pool_recycle_seconds: int = Field(default=1800, ge=60)
    cors_origins: str = "http://localhost:8081,http://localhost:19006"
    port: int = 8000
    midtrans_server_key: str = ""
    midtrans_signature_key: str = ""
    # Where Midtrans sends the browser after a payment finishes. The app scheme
    # makes Android/iOS hand control back to Sawit Care instead of leaving the
    # user on a dead page. Without this, Snap uses its dashboard default.
    payment_finish_url: str = "sawitcare://payment/finish"
    jwt_secret_key: str = "development-only-secret-change-before-deploy-32-bytes"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 30
    image_quality_min_brightness: float = Field(default=40, ge=0, le=255, allow_inf_nan=False)
    image_quality_max_brightness: float = Field(default=220, ge=0, le=255, allow_inf_nan=False)
    image_quality_min_laplacian_variance: float = Field(default=100, ge=0, allow_inf_nan=False)
    # Email verification. "console" writes the link to the log for local testing;
    # "smtp" delivers real mail and requires the SMTP settings below.
    email_mode: str = "console"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = "Sawit Care <no-reply@sawitcare.local>"
    smtp_starttls: bool = True
    email_verification_ttl_hours: int = Field(default=24, ge=1, le=168)
    # Short on purpose: a reset link is a password change waiting to happen.
    password_reset_ttl_hours: int = Field(default=2, ge=1, le=48)
    app_public_url: str = "http://localhost:8081"
    # Comma-separated Google OAuth client IDs whose ID tokens we accept. Both the
    # web client ID (what the app requests the token with) and any Android/iOS
    # client ID may be listed. Empty disables Google sign-in entirely.
    google_client_ids: str = ""
    # Operator console (see app/api/admin.py). Empty disables the whole console,
    # which is the safe default: no token, no access.
    admin_token: str = ""
    # Where uploaded scan photos live. On PaaS this MUST point at a mounted
    # persistent volume (or object storage); the container disk is ephemeral.
    scan_storage_dir: str = ""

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

    def email_config_issues(self) -> list[str]:
        if self.email_mode == "console":
            return []
        if self.email_mode != "smtp":
            return ["unknown_email_mode"]
        issues = []
        if not self.smtp_host.strip():
            issues.append("missing_smtp_host")
        if not self.smtp_from.strip():
            issues.append("missing_smtp_from")
        # A link built on a dev host is dead for the person reading the mail, and
        # nothing else in the system would notice.
        public = self.app_public_url.strip().rstrip("/")
        if not public.startswith("https://"):
            issues.append("app_public_url_not_https")
        elif "localhost" in public or "127.0.0.1" in public:
            issues.append("app_public_url_is_localhost")
        return issues

    def admin_enabled(self) -> bool:
        return bool(self.admin_token.strip())

    def storage_warning(self) -> str | None:
        """Warn when photos would land on a disk that a redeploy wipes."""
        if not self.deployment:
            return None
        if self.scan_storage_dir.strip():
            return None
        return "scan_storage_dir_not_set"


settings = Settings()
