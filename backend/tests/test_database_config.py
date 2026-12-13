"""Connection options must suit both a local database and a managed pooler.

These pin the two Supabase traps: TLS is required, and transaction-mode pooling
cannot use prepared statements. Both are easy to regress and hard to notice
until a deploy fails with an opaque asyncpg error.
"""
from app.core.config import settings
from app.core.database import _engine_kwargs


def test_local_database_gets_no_connect_args(monkeypatch):
    """A local Postgres has no TLS and supports prepared statements."""
    monkeypatch.setattr(settings, "db_ssl", "")
    monkeypatch.setattr(settings, "db_statement_cache_size", 100)
    kwargs = _engine_kwargs()
    assert "connect_args" not in kwargs
    assert kwargs["pool_pre_ping"] is True


def test_ssl_is_passed_through_for_managed_postgres(monkeypatch):
    monkeypatch.setattr(settings, "db_ssl", "require")
    monkeypatch.setattr(settings, "db_statement_cache_size", 100)
    assert _engine_kwargs()["connect_args"] == {"ssl": "require"}


def test_transaction_pooler_disables_prepared_statement_caches(monkeypatch):
    """Supabase transaction mode (port 6543) rejects prepared statements."""
    monkeypatch.setattr(settings, "db_ssl", "require")
    monkeypatch.setattr(settings, "db_statement_cache_size", 0)
    connect_args = _engine_kwargs()["connect_args"]
    assert connect_args["statement_cache_size"] == 0
    assert connect_args["prepared_statement_cache_size"] == 0


def test_session_pooler_keeps_prepared_statements(monkeypatch):
    """Session mode (port 5432) supports them, so the cache stays on."""
    monkeypatch.setattr(settings, "db_ssl", "require")
    monkeypatch.setattr(settings, "db_statement_cache_size", 100)
    connect_args = _engine_kwargs()["connect_args"]
    assert "statement_cache_size" not in connect_args


def test_pool_sizes_are_bounded_for_a_small_provider(monkeypatch):
    monkeypatch.setattr(settings, "db_pool_size", 5)
    monkeypatch.setattr(settings, "db_max_overflow", 5)
    monkeypatch.setattr(settings, "db_pool_recycle_seconds", 1800)
    kwargs = _engine_kwargs()
    assert kwargs["pool_size"] == 5
    assert kwargs["max_overflow"] == 5
    # Recycle before the pooler silently drops an idle connection.
    assert kwargs["pool_recycle"] == 1800
