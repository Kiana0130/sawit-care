// Local SQLite store for scans, quota, and the sync queue (SDD 3.3.3).
// Tables mirror SDD local_* names so a future sync worker maps 1:1.
import { Platform } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';

import {
  METADATA_SYNC_STATES,
  PHOTO_UPLOAD_STATES,
  type LocalScan,
  type LocalScanUsage,
  type MetadataSyncStatus,
  type PhotoUploadStatus,
  type QueueEntry,
  witaDate,
} from './local-scan-core';

const DB_NAME = 'sawitcare-local.db';

let dbPromise: Promise<SQLiteDatabase> | null = null;

function assertNative(): void {
  if (Platform.OS === 'web') throw new Error('Local scan store is unavailable on web');
}

async function open(): Promise<SQLiteDatabase> {
  assertNative();
  dbPromise ??= (async () => {
    const { openDatabaseAsync } = await import('expo-sqlite');
    const db = await openDatabaseAsync(DB_NAME);
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS local_scans (
        id TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL,
        tree_id TEXT,
        condition_code TEXT,
        result_status TEXT NOT NULL,
        confidence REAL,
        model1_version TEXT,
        model2_version TEXT,
        scanned_at TEXT NOT NULL,
        metadata_sync_status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_local_scans_user ON local_scans (user_id, scanned_at);
      CREATE TABLE IF NOT EXISTS local_scan_photos (
        scan_id TEXT PRIMARY KEY NOT NULL,
        local_uri TEXT,
        remote_path TEXT,
        upload_status TEXT NOT NULL,
        retention_policy TEXT,
        FOREIGN KEY (scan_id) REFERENCES local_scans (id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS local_scan_usage (
        user_id TEXT NOT NULL,
        usage_date TEXT NOT NULL,
        scan_count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, usage_date)
      );
      CREATE TABLE IF NOT EXISTS sync_queue (
        id TEXT PRIMARY KEY NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_sync_queue_created ON sync_queue (created_at);
    `);
    // Devices that installed before Model 1 existed need the column added.
    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(local_scans)');
    if (!columns.some(column => column.name === 'model1_version')) {
      await db.execAsync('ALTER TABLE local_scans ADD COLUMN model1_version TEXT');
    }
    // Why the last sync attempt failed. Without it the UI could only say "Gagal",
    // which made a server rejection and a dropped connection look identical.
    if (!columns.some(column => column.name === 'sync_error')) {
      await db.execAsync('ALTER TABLE local_scans ADD COLUMN sync_error TEXT');
    }
    return db;
  })();
  return dbPromise;
}

function isMetadataStatus(value: unknown): value is MetadataSyncStatus {
  return typeof value === 'string' && (METADATA_SYNC_STATES as readonly string[]).includes(value);
}

function isPhotoStatus(value: unknown): value is PhotoUploadStatus {
  return typeof value === 'string' && (PHOTO_UPLOAD_STATES as readonly string[]).includes(value);
}

export type NewLocalScan = {
  id: string;
  userId: string;
  treeId: string | null;
  conditionCode: string | null;
  resultStatus: 'CLASSIFIED' | 'UNDETERMINED';
  confidence: number | null;
  model1Version: string | null;
  model2Version: string | null;
  scannedAt: string;
  photoLocalUri: string | null;
  retentionPolicy: string | null;
};

export async function insertScan(scan: NewLocalScan): Promise<void> {
  const db = await open();
  const createdAt = new Date().toISOString();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO local_scans (id, user_id, tree_id, condition_code, result_status, confidence, model1_version, model2_version, scanned_at, metadata_sync_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
      [scan.id, scan.userId, scan.treeId, scan.conditionCode, scan.resultStatus, scan.confidence, scan.model1Version, scan.model2Version, scan.scannedAt, createdAt],
    );
    await db.runAsync(
      `INSERT INTO local_scan_photos (scan_id, local_uri, upload_status, retention_policy)
       VALUES (?, ?, ?, ?)`,
      [scan.id, scan.photoLocalUri, scan.photoLocalUri ? 'NOT_UPLOADED' : 'NOT_APPLICABLE', scan.retentionPolicy],
    );
    await db.runAsync(
      `INSERT INTO sync_queue (id, entity_type, entity_id, operation, retry_count, created_at)
       VALUES (?, 'SCAN', ?, 'CREATE', 0, ?)`,
      [`${scan.id}:CREATE`, scan.id, createdAt],
    );
  });
}

export async function listScans(userId: string, limit = 100): Promise<LocalScan[]> {
  const db = await open();
  const rows = await db.getAllAsync<Record<string, unknown>>(
    `SELECT s.id, s.user_id, s.tree_id, s.condition_code, s.result_status, s.confidence, s.model1_version, s.model2_version,
            s.scanned_at, s.metadata_sync_status, s.sync_error, p.upload_status, p.local_uri, p.retention_policy
     FROM local_scans s LEFT JOIN local_scan_photos p ON p.scan_id = s.id
     WHERE s.user_id = ? ORDER BY s.scanned_at DESC LIMIT ?`,
    [userId, limit],
  );
  return rows.map(row => ({
    id: String(row.id),
    userId: String(row.user_id),
    treeId: row.tree_id === null ? null : String(row.tree_id),
    conditionCode: row.condition_code === null ? null : String(row.condition_code),
    resultStatus: row.result_status === 'CLASSIFIED' ? 'CLASSIFIED' : 'UNDETERMINED',
    confidence: row.confidence === null ? null : Number(row.confidence),
    model1Version: row.model1_version === null ? null : String(row.model1_version),
    model2Version: row.model2_version === null ? null : String(row.model2_version),
    scannedAt: String(row.scanned_at),
    metadataSyncStatus: isMetadataStatus(row.metadata_sync_status) ? row.metadata_sync_status : 'FAILED',
    photoUploadStatus: isPhotoStatus(row.upload_status) ? row.upload_status : 'NOT_UPLOADED',
    photoLocalUri: row.local_uri === null ? null : String(row.local_uri),
    retentionPolicy: row.retention_policy === null ? null : String(row.retention_policy),
    syncError: row.sync_error === null || row.sync_error === undefined ? null : String(row.sync_error),
  }));
}

export async function getScan(userId: string, id: string): Promise<LocalScan | null> {
  const scans = await listScans(userId, 1000);
  return scans.find(scan => scan.id === id) ?? null;
}

export async function setMetadataStatus(id: string, status: MetadataSyncStatus, error?: string | null): Promise<void> {
  const db = await open();
  await db.runAsync(
    'UPDATE local_scans SET metadata_sync_status = ?, sync_error = ? WHERE id = ?',
    [status, error ?? null, id],
  );
}

export async function setPhotoStatus(id: string, status: PhotoUploadStatus, remotePath?: string | null): Promise<void> {
  const db = await open();
  await db.runAsync(
    'UPDATE local_scan_photos SET upload_status = ?, remote_path = COALESCE(?, remote_path) WHERE scan_id = ?',
    [status, remotePath ?? null, id],
  );
}

export async function removeScan(id: string): Promise<void> {
  const db = await open();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM local_scan_photos WHERE scan_id = ?', [id]);
    await db.runAsync('DELETE FROM local_scans WHERE id = ?', [id]);
    await db.runAsync('DELETE FROM sync_queue WHERE entity_id = ?', [id]);
  });
}

export async function dequeue(entityId: string): Promise<void> {
  const db = await open();
  await db.runAsync('DELETE FROM sync_queue WHERE entity_id = ?', [entityId]);
}

export async function bumpRetry(entityId: string): Promise<void> {
  const db = await open();
  await db.runAsync('UPDATE sync_queue SET retry_count = retry_count + 1 WHERE entity_id = ?', [entityId]);
}

export async function queued(entityId: string): Promise<QueueEntry | null> {
  const db = await open();
  const row = await db.getFirstAsync<Record<string, unknown>>(
    'SELECT id, entity_type, entity_id, operation, retry_count, created_at FROM sync_queue WHERE entity_id = ? ORDER BY created_at LIMIT 1',
    [entityId],
  );
  if (!row) return null;
  return {
    id: String(row.id),
    entityType: row.entity_type === 'TREE' || row.entity_type === 'PROGRESS' ? row.entity_type : 'SCAN',
    entityId: String(row.entity_id),
    operation: row.operation === 'UPDATE' || row.operation === 'DELETE' ? row.operation : 'CREATE',
    retryCount: Number(row.retry_count),
    createdAt: String(row.created_at),
  };
}

export async function queueDepth(): Promise<number> {
  const db = await open();
  const row = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM sync_queue');
  return row?.count ?? 0;
}

export async function localUsage(userId: string, date = witaDate()): Promise<LocalScanUsage> {
  const db = await open();
  const row = await db.getFirstAsync<{ scan_count: number }>(
    'SELECT scan_count FROM local_scan_usage WHERE user_id = ? AND usage_date = ?',
    [userId, date],
  );
  return { userId, usageDate: date, scanCount: row?.scan_count ?? 0 };
}

export async function incrementLocalUsage(userId: string, date = witaDate()): Promise<number> {
  const db = await open();
  await db.runAsync(
    `INSERT INTO local_scan_usage (user_id, usage_date, scan_count) VALUES (?, ?, 1)
     ON CONFLICT (user_id, usage_date) DO UPDATE SET scan_count = scan_count + 1`,
    [userId, date],
  );
  return (await localUsage(userId, date)).scanCount;
}

export async function setLocalUsage(userId: string, count: number, date = witaDate()): Promise<void> {
  const db = await open();
  await db.runAsync(
    `INSERT INTO local_scan_usage (user_id, usage_date, scan_count) VALUES (?, ?, ?)
     ON CONFLICT (user_id, usage_date) DO UPDATE SET scan_count = excluded.scan_count`,
    [userId, date, count],
  );
}

export async function clearUser(userId: string): Promise<void> {
  const db = await open();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM local_scan_photos WHERE scan_id IN (SELECT id FROM local_scans WHERE user_id = ?)', [userId]);
    await db.runAsync('DELETE FROM local_scans WHERE user_id = ?', [userId]);
    await db.runAsync('DELETE FROM local_scan_usage WHERE user_id = ?', [userId]);
    await db.runAsync('DELETE FROM sync_queue WHERE entity_id IN (SELECT id FROM local_scans WHERE user_id = ?)', [userId]);
  });
}
