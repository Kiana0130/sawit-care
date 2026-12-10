from pathlib import Path
import os
import subprocess
import sys


def test_payment_amount_migration_preserves_unknown_legacy_values(tmp_path):
    path = Path(__file__).parents[1] / 'alembic/versions/0007_payment_amount.py'
    script = '''
import importlib.util, sys
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, text
spec = importlib.util.spec_from_file_location('payment_amount_migration', sys.argv[1])
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)
engine = create_engine('sqlite:///' + sys.argv[2])
with engine.begin() as conn:
    conn.execute(text('CREATE TABLE payments (id INTEGER PRIMARY KEY, created_at DATETIME NOT NULL)'))
    conn.execute(text("INSERT INTO payments VALUES (1, '2020-01-01 00:00:00')"))
    migration.op = Operations(MigrationContext.configure(conn))
    migration.upgrade()
    assert conn.execute(text('SELECT amount, created_at FROM payments')).one() == (None, '2020-01-01 00:00:00')
    migration.downgrade()
    assert conn.execute(text('SELECT created_at FROM payments')).scalar_one() == '2020-01-01 00:00:00'
engine.dispose()
'''
    env = os.environ.copy()
    env.pop('PYTHONPATH', None)
    result = subprocess.run([sys.executable, '-c', script, str(path), str(tmp_path / 'isolated.db')], cwd=tmp_path, env=env, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
