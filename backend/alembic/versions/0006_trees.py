"""Add owned GPS trees and optional scan association."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

revision = '0006_trees'
down_revision = '0005_payment_grants'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'trees',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        sa.Column('user_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('name', sa.String(100), nullable=False),
        sa.Column('latitude', sa.Float(), nullable=False),
        sa.Column('longitude', sa.Float(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint('latitude >= -90 AND latitude <= 90', name='ck_trees_ck_tree_latitude'),
        sa.CheckConstraint('longitude >= -180 AND longitude <= 180', name='ck_trees_ck_tree_longitude'),
    )
    op.create_index('ix_trees_user_id', 'trees', ['user_id'])
    op.add_column('scans', sa.Column('tree_id', UUID(as_uuid=True), nullable=True))
    op.create_foreign_key('fk_scans_tree_id_trees', 'scans', 'trees', ['tree_id'], ['id'], ondelete='SET NULL')
    op.create_index('ix_scans_tree_id', 'scans', ['tree_id'])


def downgrade():
    op.drop_index('ix_scans_tree_id', table_name='scans')
    op.drop_constraint('fk_scans_tree_id_trees', 'scans', type_='foreignkey')
    op.drop_column('scans', 'tree_id')
    op.drop_index('ix_trees_user_id', table_name='trees')
    op.drop_table('trees')
