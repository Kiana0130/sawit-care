"""Index expired account counters for bounded maintenance.

Revision ID: 0010_rate_limit_expiry_index
Revises: 0009_account_rate_limits
"""
from alembic import op

revision = '0010_rate_limit_expiry_index'
down_revision = '0009_account_rate_limits'
branch_labels = None
depends_on = None


def upgrade():
    op.create_index('ix_account_rate_limits_window_start_key', 'account_rate_limits', ['window_start', 'key'])


def downgrade():
    op.drop_index('ix_account_rate_limits_window_start_key', table_name='account_rate_limits')
