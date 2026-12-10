"""Exercise migration 0008 without connecting to an application database."""
import importlib.util
import os
from pathlib import Path
import subprocess
import sys

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations


MIGRATION = Path(__file__).resolve().parents[1] / 'alembic/versions/0008_photo_cleanup_jobs.py'


def test_alembic_library_importable_from_backend():
    backend = MIGRATION.parents[2]
    env = os.environ.copy()
    env.pop('PYTHONPATH', None)
    result = subprocess.run([sys.executable, '-c', 'from alembic.migration import MigrationContext'],
                            cwd=backend, env=env, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


def test_photo_cleanup_migration_round_trip():
    spec = importlib.util.spec_from_file_location('photo_cleanup_migration', MIGRATION)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    engine = sa.create_engine('sqlite://')
    try:
        with engine.begin() as connection:
            migration.op = Operations(MigrationContext.configure(connection))
            migration.upgrade()
            columns = {column['name']: column for column in sa.inspect(connection).get_columns('photo_cleanup_jobs')}
            assert set(columns) == {'id', 'user_id', 'image_object_key', 'attempts'}
            assert columns['user_id']['nullable'] is False
            assert columns['image_object_key']['nullable'] is False
            assert not sa.inspect(connection).get_foreign_keys('photo_cleanup_jobs')
            connection.execute(sa.text("INSERT INTO photo_cleanup_jobs (id, user_id, image_object_key) VALUES (:id, :user_id, :key)"),
                               {'id': '1' * 32, 'user_id': '2' * 32, 'key': '/example/photo.jpg'})
            assert connection.scalar(sa.text('SELECT attempts FROM photo_cleanup_jobs')) == 0
            migration.downgrade()
            assert not sa.inspect(connection).has_table('photo_cleanup_jobs')
    finally:
        engine.dispose()
