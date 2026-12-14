import uuid
from datetime import date, datetime, timezone

from sqlalchemy import Boolean, CheckConstraint, Date, DateTime, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin


class User(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "users"

    name: Mapped[str] = mapped_column(String(100))
    email: Mapped[str] = mapped_column(String(150), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    # Not in SDD: invalidates access tokens on logout, password change, and deletion.
    session_version: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    # NULL means the confirmation link was never clicked; login is refused until then.
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Stable Google account identifier ("sub" claim). NULL for password accounts.
    google_sub: Mapped[str | None] = mapped_column(String(64), unique=True, index=True, nullable=True)
    # Runtime only, not a column: set by attach_entitlement() from unrevoked subscriptions.
    pro_until = None

    refresh_tokens: Mapped[list["RefreshToken"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    scans: Mapped[list["Scan"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    daily_scan_usage: Mapped[list["DailyScanUsage"]] = relationship(back_populates="user", cascade="all, delete-orphan")


class RefreshToken(UUIDPrimaryKeyMixin, Base):
    # Not in SDD: refresh token storage for authentication.
    __tablename__ = "refresh_tokens"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    token_hash: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    user: Mapped[User] = relationship(back_populates="refresh_tokens")


class ConditionClass(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "condition_classes"

    code: Mapped[str] = mapped_column(String(50), unique=True)
    name: Mapped[str] = mapped_column(String(100))
    category: Mapped[str] = mapped_column(String(30))
    cause: Mapped[str | None] = mapped_column(Text, nullable=True)
    symptoms: Mapped[str | None] = mapped_column(Text, nullable=True)
    treatment: Mapped[str | None] = mapped_column(Text, nullable=True)

    scans: Mapped[list["Scan"]] = relationship(back_populates="condition_class")


class Tree(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "trees"
    __table_args__ = (
        CheckConstraint("latitude >= -90 AND latitude <= 90", name="ck_tree_latitude"),
        CheckConstraint("longitude >= -180 AND longitude <= 180", name="ck_tree_longitude"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    # SDD: numeric(9,6). Reads must convert to float before JSON responses.
    latitude: Mapped[float] = mapped_column(Numeric(9, 6), nullable=False)
    longitude: Mapped[float] = mapped_column(Numeric(9, 6), nullable=False)


class Scan(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "scans"
    __table_args__ = (UniqueConstraint("user_id", "client_id", name="uq_scans_user_client"),)

    # Not in SDD: client-generated ID for idempotent retries.
    client_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    tree_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("trees.id", ondelete="SET NULL"), nullable=True, index=True)
    condition_class_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("condition_classes.id", ondelete="SET NULL"), nullable=True
    )
    image_path: Mapped[str] = mapped_column(String(255), nullable=False)
    # Not in SDD: pending/healthy/sick drives the history filters.
    status: Mapped[str] = mapped_column(String(20), default="pending", server_default="pending", nullable=False)
    result_status: Mapped[str | None] = mapped_column(String(30), nullable=True)
    confidence: Mapped[float | None] = mapped_column(Numeric(5, 2), nullable=True)
    # Diagnostics only: the model's top class even when below threshold.
    top_condition_code: Mapped[str | None] = mapped_column(String(50), nullable=True)
    model1_version: Mapped[str | None] = mapped_column(String(50), nullable=True)
    model2_version: Mapped[str | None] = mapped_column(String(50), nullable=True)
    scanned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    user: Mapped[User] = relationship(back_populates="scans")
    condition_class: Mapped[ConditionClass | None] = relationship(back_populates="scans")


class ProgressRecord(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "progress_records"
    __table_args__ = (
        CheckConstraint("trend IN ('IMPROVING', 'STABLE', 'WORSENING')", name="ck_progress_trend"),
    )

    tree_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("trees.id", ondelete="CASCADE"), index=True)
    previous_scan_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("scans.id", ondelete="CASCADE"))
    current_scan_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("scans.id", ondelete="CASCADE"))
    trend: Mapped[str] = mapped_column(String(30), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class PhotoCleanupJob(UUIDPrimaryKeyMixin, Base):
    # Not in SDD: durable queue for deleting photos after account deletion.
    __tablename__ = "photo_cleanup_jobs"

    # Deliberately no foreign key: jobs must survive account deletion.
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    image_path: Mapped[str] = mapped_column(String(512), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)


class DailyScanUsage(Base):
    __tablename__ = "daily_scan_usage"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    usage_date: Mapped[date] = mapped_column(Date, primary_key=True)
    scan_count: Mapped[int] = mapped_column(default=0, server_default="0", nullable=False)

    user: Mapped[User] = relationship(back_populates="daily_scan_usage")


class SubscriptionPlan(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "subscription_plans"

    name: Mapped[str] = mapped_column(String(50))
    duration_days: Mapped[int] = mapped_column(Integer)
    price: Mapped[int] = mapped_column(Integer)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")


class Payment(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "payments"
    __table_args__ = (UniqueConstraint("user_id", "client_id", name="uq_payment_user_client"),)

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    plan_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("subscription_plans.id", ondelete="SET NULL"), nullable=True)
    # Not in SDD: client-generated ID for idempotent checkout.
    client_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    order_id: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    gross_amount: Mapped[int | None] = mapped_column(Integer, nullable=True)
    payment_type: Mapped[str | None] = mapped_column(String(50), nullable=True)
    # SDD lists pending/settlement/deny/cancel/expire/failure. The code also uses
    # created, checkout_uncertain, and review_required for checkout recovery.
    transaction_status: Mapped[str] = mapped_column(String(24), nullable=False, default="created")
    # Not in SDD: Snap redirect URL shown to the user until checkout completes.
    redirect_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Subscription(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "subscriptions"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    plan_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("subscription_plans.id", ondelete="SET NULL"), nullable=True)
    payment_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("payments.id", ondelete="CASCADE"), unique=True, nullable=False)
    # SDD uses date. Timestamps are kept so the WITA day boundary (NFR-10) and the
    # offline verification window (NFR-15) are computed on exact instants.
    start_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    end_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    # Not in SDD: a refund or chargeback revokes the unconsumed part of the period.
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class UserDevice(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "user_devices"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    device_identifier: Mapped[str] = mapped_column(String(255), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    registered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    last_active_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class EmailVerificationToken(UUIDPrimaryKeyMixin, Base):
    # Not in SDD: proof that the address belongs to the person who registered.
    __tablename__ = "email_verification_tokens"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash: Mapped[str] = mapped_column(String(255), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class PasswordResetToken(UUIDPrimaryKeyMixin, Base):
    # Not in SDD: proof that whoever asks to reset a password controls the
    # mailbox. Single-use, short-lived, and never returned to the client.
    __tablename__ = "password_reset_tokens"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash: Mapped[str] = mapped_column(String(255), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
