# Session revocation

Logout is account-wide: under the user row lock it increments the existing `session_version` and revokes all active refresh tokens in one transaction. Access tokens from every earlier session fail subsequent authentication; a later login creates a new valid session. Other accounts are unaffected. Password change uses the same version and lock; login and refresh take the user lock before issuing credentials. Logout or password change rejects an authenticated request whose version became stale while waiting for the lock. Concurrent login ordered after logout is a new session, not revoked retroactively.

No schema change is needed: migration `0003_session_version` already provides the version column. No migration was run for this change. Existing deployments must already have applied that migration before deploying the code.

Authentication checks occur at request start: a protected request already authorized before logout may complete afterward; logout is not a cancellation mechanism. Guarantees about concurrent issuance depend on PostgreSQL row locks and a single authoritative database; SQLite does not implement `FOR UPDATE`. A logout that cannot reach the server cannot revoke server tokens. Offline/local cleanup is separate from server revocation.

PostgreSQL concurrency tests are opt-in via `DISPOSABLE_SESSION_TEST_DATABASE_URL`; use only a newly provisioned, disposable local database, never application data. Some existing tests create and drop tables in that database. The logout tests use a uniquely named temporary schema. Never point the variable at an existing database.
