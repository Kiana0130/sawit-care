from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.core.config import settings


class Base(DeclarativeBase):
    pass


def _engine_kwargs() -> dict:
    """Connection options for both local Postgres and a managed provider.

    Two provider-specific hazards are handled here:

    * Managed Postgres (Supabase, Neon, RDS) requires TLS. `db_ssl=require`
      turns it on without touching the URL.
    * Supabase's transaction-mode pooler does not support prepared statements.
      With the pooler, `db_statement_cache_size=0` makes asyncpg use simple
      queries; otherwise every statement after the first fails with
      "prepared statement __asyncpg_stmt_N__ already exists".
    """
    kwargs: dict = {
        "echo": settings.db_echo,
        # Cheap liveness check; important when a pooler may have dropped a socket.
        "pool_pre_ping": True,
        "pool_size": settings.db_pool_size,
        "max_overflow": settings.db_max_overflow,
        "pool_recycle": settings.db_pool_recycle_seconds,
    }
    connect_args: dict = {}
    if settings.db_ssl.strip():
        connect_args["ssl"] = settings.db_ssl.strip()
    if settings.db_statement_cache_size == 0:
        connect_args["statement_cache_size"] = 0
        # Belt and braces: some asyncpg versions keep a second cache.
        connect_args["prepared_statement_cache_size"] = 0
    if connect_args:
        kwargs["connect_args"] = connect_args
    return kwargs


engine = create_async_engine(settings.database_url, **_engine_kwargs())
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session
