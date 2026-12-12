"""Create the Sawit Care schema from SDD (3), plus runtime tables not in SDD.

Revision ID: 0011_sdd_schema
Revises:

Replaces the incremental 0001-0010 history, which was discarded together with
the development database on 2026-12-12 (backup retained outside the repo).
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0011_sdd_schema"
down_revision = None
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)


def _ts(name, nullable=True):
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable)


def upgrade():
    op.create_table(
        "users",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("email", sa.String(150), nullable=False),
        sa.Column("password_hash", sa.String(255), nullable=False),
        sa.Column("session_version", sa.Integer(), nullable=False, server_default="0"),
        _ts("created_at", False),
        _ts("updated_at", False),
        sa.UniqueConstraint("email", name="uq_users_email"),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)

    op.create_table(
        "refresh_tokens",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("user_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("token_hash", sa.String(255), nullable=False),
        _ts("expires_at", False),
        _ts("revoked_at"),
        sa.UniqueConstraint("token_hash", name="uq_refresh_tokens_token_hash"),
    )
    op.create_index("ix_refresh_tokens_token_hash", "refresh_tokens", ["token_hash"])

    op.create_table(
        "condition_classes",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("code", sa.String(50), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("category", sa.String(30), nullable=False),
        sa.Column("cause", sa.Text(), nullable=True),
        sa.Column("symptoms", sa.Text(), nullable=True),
        sa.Column("treatment", sa.Text(), nullable=True),
        sa.UniqueConstraint("code", name="uq_condition_classes_code"),
    )

    op.create_table(
        "trees",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("user_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("latitude", sa.Numeric(9, 6), nullable=False),
        sa.Column("longitude", sa.Numeric(9, 6), nullable=False),
        _ts("created_at", False),
        _ts("updated_at", False),
        sa.CheckConstraint("latitude >= -90 AND latitude <= 90", name="ck_tree_latitude"),
        sa.CheckConstraint("longitude >= -180 AND longitude <= 180", name="ck_tree_longitude"),
    )
    op.create_index("ix_trees_user_id", "trees", ["user_id"])

    op.create_table(
        "scans",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("user_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("tree_id", UUID, sa.ForeignKey("trees.id", ondelete="SET NULL"), nullable=True),
        sa.Column("condition_class_id", UUID, sa.ForeignKey("condition_classes.id", ondelete="SET NULL"), nullable=True),
        sa.Column("image_path", sa.String(255), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("result_status", sa.String(30), nullable=True),
        sa.Column("confidence", sa.Numeric(5, 2), nullable=True),
        sa.Column("model1_version", sa.String(50), nullable=True),
        sa.Column("model2_version", sa.String(50), nullable=True),
        _ts("scanned_at"),
        _ts("created_at", False),
        _ts("updated_at", False),
        sa.UniqueConstraint("user_id", "client_id", name="uq_scans_user_client"),
    )
    op.create_index("ix_scans_tree_id", "scans", ["tree_id"])

    op.create_table(
        "progress_records",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("tree_id", UUID, sa.ForeignKey("trees.id", ondelete="CASCADE"), nullable=False),
        sa.Column("previous_scan_id", UUID, sa.ForeignKey("scans.id", ondelete="CASCADE"), nullable=False),
        sa.Column("current_scan_id", UUID, sa.ForeignKey("scans.id", ondelete="CASCADE"), nullable=False),
        sa.Column("trend", sa.String(30), nullable=False),
        _ts("created_at", False),
        sa.CheckConstraint("trend IN ('IMPROVING', 'STABLE', 'WORSENING')", name="ck_progress_trend"),
    )
    op.create_index("ix_progress_records_tree_id", "progress_records", ["tree_id"])

    op.create_table(
        "daily_scan_usage",
        sa.Column("user_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("usage_date", sa.Date(), primary_key=True),
        sa.Column("scan_count", sa.Integer(), nullable=False, server_default="0"),
    )

    op.create_table(
        "subscription_plans",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("name", sa.String(50), nullable=False),
        sa.Column("duration_days", sa.Integer(), nullable=False),
        sa.Column("price", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
    )

    op.create_table(
        "payments",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("user_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("plan_id", UUID, sa.ForeignKey("subscription_plans.id", ondelete="SET NULL"), nullable=True),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("order_id", sa.String(100), nullable=False),
        sa.Column("gross_amount", sa.Integer(), nullable=True),
        sa.Column("payment_type", sa.String(50), nullable=True),
        sa.Column("transaction_status", sa.String(24), nullable=False, server_default="created"),
        sa.Column("redirect_url", sa.String(512), nullable=True),
        _ts("paid_at"),
        _ts("created_at", False),
        _ts("updated_at", False),
        sa.UniqueConstraint("order_id", name="uq_payments_order_id"),
        sa.UniqueConstraint("user_id", "client_id", name="uq_payment_user_client"),
    )
    op.create_index("ix_payments_user_id", "payments", ["user_id"])

    op.create_table(
        "subscriptions",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("user_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("plan_id", UUID, sa.ForeignKey("subscription_plans.id", ondelete="SET NULL"), nullable=True),
        sa.Column("payment_id", UUID, sa.ForeignKey("payments.id", ondelete="CASCADE"), nullable=False),
        _ts("start_date", False),
        _ts("end_date", False),
        _ts("revoked_at"),
        _ts("created_at", False),
        sa.UniqueConstraint("payment_id", name="uq_subscriptions_payment_id"),
    )
    op.create_index("ix_subscriptions_user_id", "subscriptions", ["user_id"])

    op.create_table(
        "user_devices",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("user_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("device_identifier", sa.String(255), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        _ts("registered_at", False),
        _ts("last_active_at", False),
    )
    op.create_index("ix_user_devices_user_id", "user_devices", ["user_id"])

    # Runtime tables not in SDD (see app/core/rate_limit.py and app/services/photo_cleanup.py).
    op.create_table(
        "photo_cleanup_jobs",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("user_id", UUID, nullable=False),
        sa.Column("image_path", sa.String(512), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
    )

    op.create_table(
        "account_rate_limits",
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("window_start", sa.Integer(), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False),
    )
    op.create_index("ix_account_rate_limits_window_start", "account_rate_limits", ["window_start"])


def downgrade():
    # Destructive by design: this migration is the baseline for an empty database.
    # Restore from the pre-reset backup instead of reversing it.
    raise RuntimeError("0011_sdd_schema cannot be downgraded; restore from backup")
