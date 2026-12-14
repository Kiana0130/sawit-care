// Pure logic for the local scan store and sync queue (SDD 3.3.3 local tables).
// No native imports: this module must stay unit-testable.

export const METADATA_SYNC_STATES = ['PENDING', 'SYNCING', 'SYNCED', 'FAILED'] as const;
export type MetadataSyncStatus = (typeof METADATA_SYNC_STATES)[number];

export const PHOTO_UPLOAD_STATES = ['NOT_UPLOADED', 'UPLOADING', 'UPLOADED', 'FAILED', 'NOT_APPLICABLE'] as const;
export type PhotoUploadStatus = (typeof PHOTO_UPLOAD_STATES)[number];

/** SRS 3.1.5: Indonesian labels shown in the app for each stored status. */
export const METADATA_LABELS: Record<MetadataSyncStatus, string> = {
  PENDING: 'Menunggu',
  SYNCING: 'Sedang dikirim',
  SYNCED: 'Berhasil',
  FAILED: 'Gagal',
};

export const PHOTO_LABELS: Record<PhotoUploadStatus, string> = {
  NOT_UPLOADED: 'Belum diunggah',
  UPLOADING: 'Sedang diunggah',
  UPLOADED: 'Berhasil diunggah',
  FAILED: 'Gagal diunggah',
  NOT_APPLICABLE: 'Tidak berlaku',
};

export type LocalScan = {
  id: string;
  userId: string;
  treeId: string | null;
  conditionCode: string | null;
  resultStatus: 'CLASSIFIED' | 'UNDETERMINED';
  confidence: number | null;
  model1Version: string | null;
  model2Version: string | null;
  scannedAt: string;
  metadataSyncStatus: MetadataSyncStatus;
  photoUploadStatus: PhotoUploadStatus;
  photoLocalUri: string | null;
  retentionPolicy: string | null;
  /** Why the last sync attempt failed, for display and diagnosis. */
  syncError?: string | null;
};

export type LocalScanUsage = { userId: string; usageDate: string; scanCount: number };

export type QueueEntry = {
  id: string;
  entityType: 'SCAN' | 'TREE' | 'PROGRESS';
  entityId: string;
  operation: 'CREATE' | 'UPDATE' | 'DELETE';
  retryCount: number;
  createdAt: string;
};

export const FREE_DAILY_LIMIT = 5;

/** Quota is tracked per WITA calendar day (NFR-10). */
export function witaDate(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Makassar', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function remainingQuota(used: number, isPro: boolean): number | null {
  if (isPro) return null;
  return Math.max(0, FREE_DAILY_LIMIT - used);
}

export function canScanOffline(used: number, isPro: boolean): boolean {
  const remaining = remainingQuota(used, isPro);
  return remaining === null || remaining > 0;
}

/** Local usage is reconciled upward only: the server is authoritative for the day. */
export function reconcileUsage(localCount: number, serverCount: number): number {
  return Math.max(localCount, serverCount);
}

/** A scan counts against quota whenever Model 2 produced a verdict, including UNDETERMINED. */
export function countsAgainstQuota(resultStatus: 'CLASSIFIED' | 'UNDETERMINED'): boolean {
  return resultStatus === 'CLASSIFIED' || resultStatus === 'UNDETERMINED';
}

/** Photo is only deletable after the server confirmed upload (NFR-14). */
export function mayDeleteLocalPhoto(status: PhotoUploadStatus, policy: string | null): boolean {
  return status === 'UPLOADED' && policy === 'AUTO_DELETE';
}

export function nextRetryCount(current: number): number {
  return Math.min(current + 1, 1000);
}

/** Metadata and photo states are independent so a failed photo keeps synced metadata. */
export function metadataAfterResult(ok: boolean): MetadataSyncStatus {
  return ok ? 'SYNCED' : 'FAILED';
}

export function photoAfterResult(ok: boolean, hadPhoto: boolean): PhotoUploadStatus {
  if (!hadPhoto) return 'NOT_APPLICABLE';
  return ok ? 'UPLOADED' : 'FAILED';
}

export function queueEntry(entityId: string, entityType: QueueEntry['entityType'] = 'SCAN', operation: QueueEntry['operation'] = 'CREATE', now: Date = new Date()): Omit<QueueEntry, 'id'> {
  return { entityType, entityId, operation, retryCount: 0, createdAt: now.toISOString() };
}

export function pendingCount(scans: LocalScan[]): number {
  return scans.filter(scan => scan.metadataSyncStatus !== 'SYNCED' || scan.photoUploadStatus === 'NOT_UPLOADED' || scan.photoUploadStatus === 'FAILED').length;
}
