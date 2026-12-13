"""Sign in with Google.

Adds `users.google_sub`, the stable Google account identifier ("sub" claim).
It is the only reliable key for linking: an email can be changed in the Google
account, but `sub` never changes.

`password_hash` stays NOT NULL, so a Google-only account stores an unguessable
random hash. That account simply cannot use the password login path, which is
the intended behaviour rather than an accident.

Revision ID: 0014_google_sign_in
Revises: 0013_scan_top_condition
"""
from alembic import op
import sqlalchemy as sa

revision = "0014_google_sign_in"
down_revision = "0013_scan_top_condition"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("google_sub", sa.String(64), nullable=True))
    # Unique so one Google account maps to at most one local user.
    op.create_index("ix_users_google_sub", "users", ["google_sub"], unique=True)


def downgrade():
    op.drop_index("ix_users_google_sub", table_name="users")
    op.drop_column("users", "google_sub")
