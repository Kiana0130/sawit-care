"""Password reset tokens.

Lets a user who forgot their password prove control of the mailbox and set a new
one. Mirrors `email_verification_tokens`: only a hash is stored, the token is
single-use, and it expires quickly.

Revision ID: 0015_password_reset
Revises: 0014_google_sign_in
"""
from alembic import op
import sqlalchemy as sa

revision = "0015_password_reset"
down_revision = "0014_google_sign_in"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "password_reset_tokens",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("token_hash", sa.String(255), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_password_reset_tokens_user_id", "password_reset_tokens", ["user_id"])


def downgrade():
    op.drop_index("ix_password_reset_tokens_user_id", table_name="password_reset_tokens")
    op.drop_table("password_reset_tokens")
