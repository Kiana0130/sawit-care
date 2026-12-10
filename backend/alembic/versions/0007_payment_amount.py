"""Store the checkout amount without inventing values for old payments."""
from alembic import op
import sqlalchemy as sa

revision = '0007_payment_amount'
down_revision = '0006_trees'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('payments', sa.Column('amount', sa.Integer(), nullable=True))


def downgrade():
    op.drop_column('payments', 'amount')
