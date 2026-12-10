from sqlalchemy.exc import IntegrityError


def is_email_conflict(error: IntegrityError) -> bool:
    original = error.orig
    # asyncpg exposes its constraint through the wrapped cause; SQLite uses a
    # stable column-qualified message. Never mask unrelated integrity failures.
    cause = getattr(original, '__cause__', None)
    constraint = getattr(original, 'constraint_name', None) or getattr(cause, 'constraint_name', None)
    return constraint == 'ix_users_email' or str(original) == 'UNIQUE constraint failed: users.email'
