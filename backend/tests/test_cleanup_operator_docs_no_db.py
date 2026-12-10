"""Validate the documented local-only aggregate against disposable SQLite."""
import re
import sqlite3
from pathlib import Path


def test_documented_queue_query_exposes_only_counts_and_does_not_mutate():
    text = (Path(__file__).parents[1] / 'PHOTO-CLEANUP-OPERATIONS.md').read_text()
    match = re.search(r'```sql\n(.*?)\n```', text, re.S)
    assert match is not None
    query = match.group(1)
    db = sqlite3.connect(':memory:')
    db.execute('CREATE TABLE photo_cleanup_jobs (id TEXT, user_id TEXT, image_object_key TEXT, attempts INTEGER NOT NULL)')
    db.executemany('INSERT INTO photo_cleanup_jobs VALUES (?, ?, ?, ?)', [
        ('sensitive-job', 'sensitive-user', 'sensitive-path', 0),
        ('another-job', 'another-user', '/private/path', 2),
    ])
    before = db.total_changes
    db.execute('PRAGMA query_only = ON')
    result = db.execute(query)
    assert [column[0] for column in result.description] == ['queued', 'retried']
    assert result.fetchall() == [(2, 1)]
    assert db.total_changes == before
    db.execute('PRAGMA query_only = OFF')
    db.execute('DELETE FROM photo_cleanup_jobs')
    db.execute('PRAGMA query_only = ON')
    assert db.execute(query).fetchall() == [(0, 0)]
