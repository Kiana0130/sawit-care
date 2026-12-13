"""Store the model's top class even when the confidence threshold rejects it.

Without this, an UNDETERMINED scan keeps no trace of what the model actually
predicted, which makes threshold calibration and NFR-16 evaluation impossible.

Revision ID: 0013_scan_top_condition
Revises: 0012_email_verification
"""
from alembic import op
import sqlalchemy as sa

revision = "0013_scan_top_condition"
down_revision = "0012_email_verification"
branch_labels = None
depends_on = None


def upgrade():
    # Diagnostics only: never shown as a result, never used for advice.
    op.add_column("scans", sa.Column("top_condition_code", sa.String(50), nullable=True))


def downgrade():
    op.drop_column("scans", "top_condition_code")
