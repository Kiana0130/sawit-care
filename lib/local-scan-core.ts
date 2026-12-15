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

/**
 * The local photo copy is never deleted after upload.
 *
 * There used to be a "photo storage" setting with an auto-delete option. It is
 * gone: the copy is what lets Riwayat show the photo offline, and the screen that
 * controlled it confused users more than it helped. The retention_policy column
 * is still written so older rows keep their shape.
 */
export const LOCAL_PHOTO_RETENTION = 'SAVE_ALWAYS';
