"""Database-backed per-peer fixed-window limits for account endpoints."""
import hashlib
import time

from fastapi import Depends, HTTPException, Request
from sqlalchemy import Column, Integer, String, Table
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy import case
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import Base, get_db

account_rate_limits = Table(
    'account_rate_limits', Base.metadata,
    Column('key', String(64), primary_key=True),
    Column('window_start', Integer, nullable=False),
    Column('count', Integer, nullable=False),
)


async def limit_account_requests(request: Request, db: AsyncSession = Depends(get_db)) -> None:
    # Trust only the ASGI peer. Configure the server's trusted-proxy handling
    # explicitly; never read an arbitrary forwarded header here.
    peer = request.client.host if request.client else 'unknown'
    key = hashlib.sha256(f'{request.url.path}|{peer}'.encode()).hexdigest()
    now = int(time.time())
    dialect = db.get_bind().dialect.name
    if dialect == 'postgresql':
        insert = pg_insert(account_rate_limits)
    elif dialect == 'sqlite':
        insert = sqlite_insert(account_rate_limits)
    else:
        raise RuntimeError('Unsupported database for account rate limiting')
    expired = account_rate_limits.c.window_start <= now - 60
    stmt = insert.values(key=key, window_start=now, count=1).on_conflict_do_update(
        index_elements=[account_rate_limits.c.key],
        set_={'window_start': case((expired, now), else_=account_rate_limits.c.window_start),
              'count': case((expired, 1), else_=account_rate_limits.c.count + 1)},
    ).returning(account_rate_limits.c.count, account_rate_limits.c.window_start)
    count, start = (await db.execute(stmt)).one()
    await db.commit()
    if count > 10:
        raise HTTPException(status_code=429, detail='RATE_LIMITED', headers={'Retry-After': str(max(1, start + 60 - now))})
