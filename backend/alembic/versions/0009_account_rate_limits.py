"""Add shared account request counters.

Revision ID: 0009_account_rate_limits
Revises: 0008_photo_cleanup_jobs
"""
from alembic import op
import sqlalchemy as sa

revision = '0009_account_rate_limits'
down_revision = '0008_photo_cleanup_jobs'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('account_rate_limits',
        sa.Column('key', sa.String(64), primary_key=True),
        sa.Column('window_start', sa.Integer(), nullable=False),
        sa.Column('count', sa.Integer(), nullable=False))


def downgrade():
    op.drop_table('account_rate_limits')
