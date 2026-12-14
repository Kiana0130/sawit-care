// Drains the local sync queue to the server (SRS 4.25, NFR-18).
// Metadata and photo states are updated independently so a photo failure never
// hides a metadata success (NFR-14).
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

import { submitScan, ScanApiError, type ScanItem } from '@/lib/scan-api';
import { getSessionGeneration } from '@/lib/api';
import {
  listScans,
  setMetadataStatus,
  setPhotoStatus,
  dequeue,
  bumpRetry,
  localUsage,
  setLocalUsage,
} from '@/lib/local-scan-db';
import { mayDeleteLocalPhoto, type LocalScan } from '@/lib/local-scan-core';

export type SyncOutcome = { synced: number; failed: number; remaining: number };

/** Terminal client errors must not be retried forever (bad image, quota, invalid code). */
function isTerminal(error: unknown): boolean {
  if (!(error instanceof ScanApiError)) return false;
  if (error.status === 0) return false; // network/timeout: retry later
  if (error.status === 401 || error.status === 408 || error.status === 429) return false;
  if (error.status >= 500) return false;
  return error.status >= 400;
}

async function deleteLocalPhoto(scan: LocalScan): Promise<void> {
  if (!scan.photoLocalUri || Platform.OS === 'web') return;
  try {
    const file = new File(scan.photoLocalUri);
    if (file.exists) file.delete();
  } catch {
    // Retention cleanup is best effort; the server copy already exists.
  }
}

/**
 * Push one local scan. Returns the stored scan when the server confirmed it.
 */
export async function syncScan(scan: LocalScan, generation = getSessionGeneration()): Promise<ScanItem | null> {
  await setMetadataStatus(scan.id, 'SYNCING', null);
  await setPhotoStatus(scan.id, scan.photoLocalUri ? 'UPLOADING' : 'NOT_APPLICABLE');
  try {
    const item = await submitScan(
      scan.photoLocalUri ?? '',
      scan.id,
      undefined,
      generation,
      scan.conditionCode && scan.confidence !== null
        ? { conditionCode: scan.conditionCode, confidence: scan.confidence, model2Version: scan.model2Version ?? 'unknown', model1Version: scan.model1Version ?? 'unknown' }
        : undefined,
    );
    await setMetadataStatus(scan.id, 'SYNCED', null);
    await setPhotoStatus(scan.id, scan.photoLocalUri ? 'UPLOADED' : 'NOT_APPLICABLE');
    await dequeue(scan.id);
    if (mayDeleteLocalPhoto('UPLOADED', scan.retentionPolicy)) await deleteLocalPhoto(scan);
    return item;
  } catch (error) {
    // Record the real reason. A generic "Gagal" hid whether the server rejected
    // the photo, the session expired, or the connection dropped.
    const reason = describeSyncFailure(error);
    await setMetadataStatus(scan.id, 'FAILED', reason);
    await setPhotoStatus(scan.id, scan.photoLocalUri ? 'FAILED' : 'NOT_APPLICABLE');
    if (isTerminal(error)) {
      // Stop retrying a request the server will always reject.
      await dequeue(scan.id);
    } else {
      await bumpRetry(scan.id);
    }
    return null;
  }
}

/** Short, user-readable explanation of a failed upload. */
function describeSyncFailure(error: unknown): string {
  if (error instanceof ScanApiError) {
    const status = error.status ? `HTTP ${error.status}` : 'jaringan';
    return `${error.code} (${status}): ${error.message}`.slice(0, 300);
  }
  if (error instanceof Error) return error.message.slice(0, 300);
  return 'Kesalahan tidak dikenal';
}

/** Sync every queued scan for one account. Safe to call repeatedly and on reconnect. */
export async function syncPendingScans(userId: string, generation = getSessionGeneration()): Promise<SyncOutcome> {
  const scans = await listScans(userId, 100);
  const pending = scans.filter(scan => scan.metadataSyncStatus !== 'SYNCED' && scan.metadataSyncStatus !== 'SYNCING');
  let synced = 0;
  let failed = 0;
  for (const scan of pending) {
    if (generation !== getSessionGeneration()) break;
    if (await syncScan(scan, generation)) synced += 1;
    else failed += 1;
  }
  const after = await listScans(userId, 100);
  const remaining = after.filter(scan => scan.metadataSyncStatus !== 'SYNCED').length;
  return { synced, failed, remaining };
}

/**
 * Reconcile offline quota with the server (FR-15). The server is authoritative;
 * local counts are raised to at least the server value so offline use is never
 * silently discarded.
 */
export async function reconcileQuota(userId: string, serverUsed: number): Promise<number> {
  const local = await localUsage(userId);
  if (serverUsed > local.scanCount) {
    await setLocalUsage(userId, serverUsed);
    return serverUsed;
  }
  return local.scanCount;
}
