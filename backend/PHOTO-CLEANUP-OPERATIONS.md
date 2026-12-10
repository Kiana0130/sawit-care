# Photo cleanup: operator runbook

This is an operator procedure, not an installed scheduler or a public health endpoint. Follow [deployment prerequisites](DEPLOYMENT.md#maintenance-opt-in), including revision 0008, verified matching database/storage, recoverable backups and the storage identity marker. The marker is checked by the scheduled worker only; immediate API cleanup does not check it. Never enable the worker against an unverified volume: a missing user directory is treated as successful cleanup. The identity marker alone does not prove the pairing.

## Operating procedure

1. Before enabling, verify revision 0008 and that the API and worker use the same authoritative database, `SCAN_STORAGE_DIR`, and mounted upload volume. Confirm recoverable backups and provision the marker as described in deployment prerequisites. Existing queued absolute paths must resolve identically in the worker. Verify the pairing independently: the marker is not proof.
2. Enable only the opt-in maintenance service after those checks. Run one replica. Ensure its invocation-failure output and container lifecycle are monitored; do not treat container uptime as proof of success.
3. Record aggregate queue and retry counts periodically using the read-only query below. Set thresholds according to workload and investigate persistent growth or failed invocations privately. For unrestricted batches larger than one, up to half the slots first select previously failed jobs, ordered by attempts and ID; the remaining slots select other jobs ordered by attempts and ID. This reserves retry capacity under sustained new work and still gives new work capacity, but does not guarantee fairness within either class, especially with continuous arrivals, locked rows, or a batch size of one. Targeted request-time batches retain the original ordering.
4. If pairing or filesystem integrity is uncertain, stop the maintenance service, preserve logs and evidence, and separately assess API request-time cleanup: stopping the worker does not disable that path. Restore or correct the underlying storage/configuration before resuming; do not manually purge the queue. A file already deleted cannot be restored by stopping a worker.
5. Validate alert delivery and recovery on isolated test infrastructure before relying on them. There is no installed watchdog, timeout, queue-age metric, or automatic recovery verification.

Only explicit cleanup jobs are processed; no orphan inventory or automatic orphan deletion is performed. Do not turn inventory candidates into deletion jobs.

## Scheduling and failure signals

The opt-in Compose service runs at most 100 jobs per invocation, then sleeps 300 seconds **after the invocation finishes**. A hung invocation stops further runs; runtime adds to the interval. Container running status and `/v1/health` do not prove jobs are draining. Individual unlink errors increment attempts and are logged; after committing the retry counts, the scheduled invocation exits nonzero if any job failed. Startup, storage verification, database and commit failures also cause a nonzero process exit; those failures may occur before retry counts are committed, so queue counts alone cannot detect every failed invocation. The Compose shell logs the failure and retries after sleeping, so the container itself remains running. Request-time cleanup retains failed jobs without changing the API response. Independently alert on container stops/restarts, failed invocations, prolonged runs, backlog growth, and retries. No alerting is installed. Use one replica and no second scheduler unless separately assessed. Request-time cleanup may also run concurrently; PostgreSQL row locking and `skip_locked` coordinate selection, but production concurrency and storage behavior remain unverified here.

The queue has no enqueue timestamp: its age cannot be calculated from this table. A nonzero retry count indicates at least one previous failure, not necessarily a current failure or its cause. A zero count is only a snapshot and is not proof of file removal, correct storage pairing, or scheduler health. Persistent failures can need intervention; do not delete or edit jobs merely to clear alerts. Successful filesystem deletion followed by a failed database commit is retried idempotently. Backups and external provider data follow separate retention policies.

## Local, read-only aggregate check

An authorized operator may execute the following query in an existing private, read-only PostgreSQL session against the **verified intended database**, with least-privilege access to the queue. It returns counts only; it is not exposed over HTTP. Avoid logging credentials, connection strings, SQL session transcripts or job rows. Never share identifiers, paths, individual records, or worker exception logs in public channels. Limit access and retention for all logs: existing worker/API exception logs can include job, scan, user identifiers and filesystem paths. The query works on an empty queue.

```sql
SELECT COUNT(*) AS queued,
       COUNT(CASE WHEN attempts > 0 THEN 1 END) AS retried
FROM photo_cleanup_jobs;
```

Compare snapshots over time against workload and alert on a growing or persistently retried queue, using thresholds set by the operator. Counts cannot identify an individual failure. Investigate privately with appropriate authorization; stop the worker and preserve evidence if database/storage pairing is uncertain. Stopping it does not stop immediate cleanup in API processes. Never use photo inventory results as a deletion list; see [reconciliation](SCAN-PHOTO-RECONCILIATION.md). Do not assume stopping the worker undoes completed deletions.

This guidance and its aggregate query were checked offline using disposable SQLite only; PostgreSQL, deployed scheduling, alerts and recovery remain to be validated in an isolated environment. No live system was inspected or changed.
