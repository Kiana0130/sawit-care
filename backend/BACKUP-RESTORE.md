# PostgreSQL and scan-photo backup / restore guide

## Scope and safety

This is an operator procedure, not an automated backup system. PostgreSQL contains private records; scan files contain private photos. Limit authorization, use encrypted storage and transport, define retention, test recovery regularly, and never paste credentials, database URLs, dump contents, file names, user identifiers, or SQL transcripts into tickets or shared logs. Do not commit backups, `.env`, password files, or photos. A dump is not encrypted by `pg_dump`. Roles, global objects and external providers (including payment systems) are not backed up by this procedure; inventory and recover them separately. Check PostgreSQL client/server version compatibility, extensions and sufficient disk space before proceeding.

Identify the **actual running** API database and storage configuration, including Compose environment overrides, rather than assuming the development `.env` is authoritative. The default local photo directory is `backend/uploads/scans`; Compose mounts the `sawitcare-uploads` volume at `/app/uploads/scans`. MinIO is configured separately, but is not the default scan-photo storage. Confirm all actual roots and additional stores. A storage marker alone does not prove it belongs to a particular database. See [photo reconciliation](SCAN-PHOTO-RECONCILIATION.md) and [cleanup operations](PHOTO-CLEANUP-OPERATIONS.md).

For a mutually consistent database and filesystem recovery point, fence and stop **all** API writers, background cleanup workers, scheduled jobs, and other database/storage writers; confirm termination and drain in-flight work before taking both backups. Stop immediately if fencing or pairing is uncertain. A PostgreSQL logical dump is transactionally consistent for the database itself but is not atomic with the filesystem. If downtime is unacceptable, design and validate a coordinated snapshot protocol instead; this guide does not provide one. Record the backup time, schema revision, database/storage identities privately, software versions and encryption/key recovery information. Re-enable writers only after both captures complete and are securely stored.

## Capture PostgreSQL

Use a least-privilege backup account with required read privileges on all schemas, sequences and large objects, and a trusted private execution environment. `pg_dump` may take locks and consume resources even though it does not intentionally change source data. Select a `pg_dump` version compatible with the source (PostgreSQL 16 client for a PostgreSQL 16 source). Do not put passwords in command arguments, shell history, scripts, or output. Use a protected `PGPASSFILE` (mode 0600) or an approved secret manager; set `PGHOST`, `PGPORT`, `PGUSER`, and `PGDATABASE` privately, not a SQLAlchemy `postgresql+asyncpg` URL. TLS and certificate verification must be configured as appropriate for remote servers. Never disable remote TLS merely to make a backup work.

With the source identity independently verified, and a private encrypted backup directory already created with restrictive permissions:

```sh
umask 077
pg_dump --format=custom --no-owner --no-acl --file="$BACKUP_DIR/database.dump"
pg_restore --list "$BACKUP_DIR/database.dump" > /dev/null
```

Run with `PGPASSFILE` and the standard `PG*` variables set in the private environment. Keep stderr private: failure output can contain sensitive details. `--list` checks archive readability, not recoverability or data integrity. Verify command exit status and transfer the dump to access-controlled encrypted backup storage. `--no-owner --no-acl` intentionally omits ownership and grants; restore access controls separately from reviewed infrastructure configuration. Do not use `--clean` or restore onto the source.

## Capture uploads

After fencing writers, archive the verified photo root read-only to a private encrypted destination. For example, with `SCAN_ROOT` pointing to the verified host directory or to a **read-only mounted** Compose volume:

```sh
umask 077
tar -C "$SCAN_ROOT" -czf "$BACKUP_DIR/scans.tar.gz" .
```

Treat paths and archive contents as sensitive. Check archive creation and readability privately, and preserve the corresponding backup identity and configuration. Review symlinks and special files before backup; never blindly extract an untrusted archive. Back up any other configured storage separately. An independently timed file copy may not correspond to the database dump, even if both operations succeed.

## Isolated restore drill

Use a separate disposable PostgreSQL server, not merely a different database on the source server. Never point a restore at the original instance. The example assumes Docker and a protected `RESTORE_ENV` file containing a fresh `POSTGRES_PASSWORD` in `KEY=value` form, and `BACKUP_DIR` as above. Use an approved pinned PostgreSQL image matching the source major; the name below must not already exist. `--network none` publishes no ports; it is not a security boundary against Docker administrators. Do not attach the original volume. Ensure the backup contains trusted SQL: restoring a dump executes code chosen by source superusers.

```sh
docker run -d --name sawit-restore-drill --network none \
  --env-file "$RESTORE_ENV" postgres:16-alpine
# Wait for readiness; fail rather than restore if it never becomes ready.
docker exec sawit-restore-drill pg_isready -U postgres
# Repeat readiness check as necessary, with a bounded timeout.
docker exec -i sawit-restore-drill pg_restore -U postgres -d postgres \
  --no-owner --no-acl --exit-on-error < "$BACKUP_DIR/database.dump"
```

Compare the restored Alembic revision and aggregate counts of relevant tables against privately recorded source values taken under the same write fence. Inspect restore errors, required extensions and constraints; run application-specific integrity checks and a private application smoke test against the isolated copy. Matching counts/revision alone cannot prove equality of rows, business correctness, photos, permissions, or complete recovery. Reconcile photo references against the paired restored files privately without deleting anything; don't publish identifiers. Restore upload archives only into an empty disposable directory with restrictive permissions after validating archive safety, then compare paths and content privately. Never extract into the live scan root.

After the drill, remove the exact disposable container **and its anonymous data volume** using `docker rm -f -v sawit-restore-drill`; verify both container and volume are absent (record the volume ID from `docker inspect` before removal). Remove private scratch copies and temporary secrets with the organization's secure disposal procedure; preserve only the approved encrypted backups. Do not run blanket Docker volume pruning. `rm` is not guaranteed secure erasure on SSD, copy-on-write, snapshots or cloud disks; use encrypted ephemeral storage and destroy keys where appropriate. Test cleanup on error paths too.

## Development drill evidence (2026-11-29)

The configured local development PostgreSQL source was read through PostgreSQL 16 `pg_dump` into a private custom archive. It was restored with `--exit-on-error` to a newly created PostgreSQL 16 container with `--network none`, not the source. Aggregate counts across all 11 public tables and the Alembic revision matched source read-only snapshots before and after the dump; no public constraints were marked unvalidated. The source snapshots were unchanged by those measures. Container, its anonymous data volume and private scratch archive were removed and absence verified. The volume required explicit removal after container deletion. No database records, credentials, revision value, or counts were published.

A separate scratch-only upload drill archived and restored a synthetic file and compared its relative path and contents; scratch cleanup was verified. Actual scan files were not read or backed up. The database dump and synthetic photo drill were not a coordinated real database/photo backup. Counts and constraint metadata do not prove full logical or business integrity, data equality, a usable application, storage pairing, or production recovery. The dump omitted ownership and grants; no globals, actual upload restore, encrypted/off-site retention, remote transport, or disaster recovery process was validated. The source was not fenced; unchanged before/after counts and revision do not exclude concurrent same-count updates. This was an ephemeral drill, not a retained backup.
