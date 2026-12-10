"""Persist pending photo cleanup independently of deleted accounts."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = '0008_photo_cleanup_jobs'
down_revision = '0007_payment_amount'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'photo_cleanup_jobs',
        sa.Column('id', postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column('user_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('image_object_key', sa.String(512), nullable=False),
        sa.Column('attempts', sa.Integer(), nullable=False, server_default='0'),
    )


def downgrade():
    op.drop_table('photo_cleanup_jobs')
