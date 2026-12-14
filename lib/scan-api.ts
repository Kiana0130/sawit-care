import { Platform } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { File as ExpoFile, Paths, UploadType } from 'expo-file-system';

import { prepareScanImage } from '@/lib/scan-image';
import { validateScanImage } from '@/lib/image-quality';
import { serverImageQualityMessage } from '@/lib/image-quality-errors';
import { ApiError, assertSessionGeneration, getSessionAccessToken, getSessionGeneration, getApiErrorMessage, request, requestResponse, type User } from '@/lib/api';
import { assertServerAuthorized, setServerAuthorized } from '@/lib/network-authorization';

const API_URL = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '') ?? 'http://localhost:8000/v1';

export class ScanApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = 'ScanApiError';
  }
}

async function requestScan<T>(path: string, init?: RequestInit, generation?: number): Promise<T> {
  try {
    return await request<T>(path, init, generation);
  } catch (error) {
    if (error instanceof ApiError) throw new ScanApiError(error.status, error.code, getApiErrorMessage(error, error.message));
    throw error;
  }
}

export type ScanStatus = 'pending' | 'healthy' | 'sick';

export type ScanItem = {
  id: string;
  client_id: string;
  status: ScanStatus;
  disease: string | null;
  category: string | null;
  treatment: string | null;
  confidence: number | null;
  result_status: string | null;
  image_url: string | null;
  scanned_at: string;
  tree_id: string | null;
};

/** Model 1 verdict and Model 2 verdict produced on the device. The server stores them. */
export type ScanClassification = {
  conditionCode: string;
  confidence: number;
  model2Version: string;
  model1Version: string;
};

export type ScanPhotoSource = { uri: string; headers?: Record<string, string> };

type ScanList = {
  items: ScanItem[];
  page: number;
  page_size: number;
  total: number;
  has_more: boolean;
  next_cursor?: string | null;
};

export type ScanQuota = {
  date: string;
  plan: string;
  limit: number | null;
  used: number;
  remaining: number | null;
};

type DashboardSummary = {
  total_scans: number;
  healthy_scans: number;
  sick_scans: number;
  pending_scans: number;
  sick_tree_count: number;
  last_updated_at: string | null;
};

export async function submitScan(uri: string, clientId = randomUUID(), beforeUpload?: () => Promise<void>, generation = getSessionGeneration(), classification?: ScanClassification) {
  assertSessionGeneration(generation);
  assertServerAuthorized();
  let prepared: Awaited<ReturnType<typeof prepareScanImage>> | undefined;
  try {
    try {
      prepared = await prepareScanImage(uri);
    } catch {
      throw new ScanApiError(0, 'IMAGE_QUALITY', 'File gambar tidak valid atau tidak dapat diproses. Pilih atau ambil foto lagi.');
    }
    const processed = prepared;
    const quality = await validateScanImage(processed.uri);
    if (quality.reason !== 'ok') {
      const messages = {
        dark: 'Foto mungkin terlalu gelap. Tambahkan pencahayaan dan ambil foto lagi.',
        bright: 'Foto mungkin terlalu terang. Kurangi pencahayaan dan ambil foto lagi.',
        blur: 'Foto mungkin buram atau kurang detail. Fokuskan kamera dan ambil foto lagi.',
        invalid: 'File gambar tidak valid atau tidak dapat diperiksa. Pilih atau ambil foto lagi.',
      };
      throw new ScanApiError(0, 'IMAGE_QUALITY', messages[quality.reason]);
    }
    await beforeUpload?.();
    assertSessionGeneration(generation);
    if (Platform.OS !== 'web') {
      const uploadNativeFile = async (token: string) => {
        assertSessionGeneration(generation);
        assertServerAuthorized();
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 60_000);
        try {
          const file = new ExpoFile(processed.uri);
          const result = await file.upload(`${API_URL}/scans`, {
            httpMethod: 'POST',
            uploadType: UploadType.MULTIPART,
            fieldName: 'image',
            mimeType: processed.mimeType,
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
            parameters: {
              client_id: clientId,
              ...(classification ? {
                condition_code: classification.conditionCode,
                confidence: String(classification.confidence),
                model1_version: classification.model1Version,
                model2_version: classification.model2Version,
              } : {}),
            },
            signal: controller.signal,
          }).catch((error: unknown) => {
            // Do NOT clear server authorization here. A single failed upload used
            // to set the global flag to false, and assertServerAuthorized() then
            // rejected every later attempt instantly, so one transient network
            // hiccup made the sync queue permanently stuck until a re-login.
            // Connectivity is owned by the offline monitor; only an auth failure
            // may revoke authorization.
            if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
              throw new ApiError(0, 'REQUEST_TIMEOUT', 'Server terlalu lama merespons. Periksa koneksi jaringan.');
            }
            throw new ApiError(0, 'NETWORK_ERROR', 'Tidak dapat terhubung ke layanan. Periksa koneksi internet dan coba lagi.');
          });
          assertSessionGeneration(generation);
          if (result.status >= 200 && result.status < 300) return JSON.parse(result.body) as ScanItem;
          let code = 'REQUEST_FAILED';
          let message: string | undefined;
          try {
            const payload = JSON.parse(result.body) as { detail?: string; error?: { code?: string } };
            code = payload.error?.code ?? payload.detail ?? code;
            message = serverImageQualityMessage(payload);
          } catch { /* use HTTP status fallback */ }
          throw new ApiError(result.status, code, message ?? code);
        } finally {
          clearTimeout(timeout);
        }
      };

      const token = await getSessionAccessToken(generation);
      if (!token) throw new ApiError(401, 'UNAUTHENTICATED', 'Sesi login tidak ditemukan. Silakan login kembali.');
      try {
        return await uploadNativeFile(token);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401 || error.code === 'SESSION_CHANGED') throw error;
        // Refresh only within the session that initiated this upload.
        await request<User>('/users/me', {}, generation);
        const refreshedToken = await getSessionAccessToken(generation);
        if (!refreshedToken) {
          if (generation === getSessionGeneration()) setServerAuthorized(false);
          throw error;
        }
        try {
          return await uploadNativeFile(refreshedToken);
        } catch (retryError) {
          if (retryError instanceof ApiError && retryError.status === 401 && retryError.code !== 'SESSION_CHANGED' && generation === getSessionGeneration()) setServerAuthorized(false);
          throw retryError;
        }
      }
    }

    const form = new FormData();
    form.append('client_id', clientId);
    if (classification) {
      form.append('condition_code', classification.conditionCode);
      form.append('confidence', String(classification.confidence));
      form.append('model1_version', classification.model1Version);
      form.append('model2_version', classification.model2Version);
    }
    const response = await fetch(processed.uri);
    form.append('image', await response.blob(), 'leaf-image.jpg');
    return await requestScan<ScanItem>('/scans', { method: 'POST', body: form }, generation);
  } catch (error) {
    if (error instanceof ApiError) throw new ScanApiError(error.status, error.code, getApiErrorMessage(error, error.message));
    if (error instanceof ScanApiError) throw error;
    throw new ScanApiError(0, 'UPLOAD_ERROR', error instanceof Error ? `Upload gagal: ${error.message}` : 'Upload foto gagal. Periksa izin file dan koneksi internet, lalu coba lagi.');
  } finally {
    prepared?.release();
  }
}

export function getScanHistory(page = 1, statusFilter: 'all' | 'healthy' | 'sick' | 'pending' = 'all', sort: 'latest' | 'oldest' = 'latest', start = '', end = '', cursor?: string) {
  const query = new URLSearchParams({ page: String(page), page_size: '20', status: statusFilter, sort });
  if (cursor) query.set('cursor', cursor);
  if (start && end) { query.set('start_date', start); query.set('end_date', end); }
  return requestScan<ScanList>(`/scans?${query}`);
}

export function getScanByClientId(id: string, generation = getSessionGeneration()) {
  return requestScan<ScanItem>(`/scans/by-client/${encodeURIComponent(id)}`, undefined, generation);
}

export function getScanDetail(id: string) {
  return requestScan<ScanItem>(`/scans/${id}`);
}

export function deleteScan(id: string) {
  return requestScan<void>(`/scans/${id}`, { method: 'DELETE' });
}

export function getScanQuota(generation = getSessionGeneration()) {
  return requestScan<ScanQuota>('/scans/quota', undefined, generation);
}

export function getDashboardSummary() {
  return requestScan<DashboardSummary>('/dashboard/summary');
}

export async function getScanPhoto(id: string): Promise<ScanPhotoSource> {
  try {
    const response = await requestResponse(`/scans/${encodeURIComponent(id)}/photo`, { headers: { Accept: 'image/*' } });
    if (Platform.OS === 'web') return { uri: URL.createObjectURL(await response.blob()) };
    const file = new ExpoFile(Paths.cache, `scan-photo-${randomUUID()}`);
    try {
      await file.write(new Uint8Array(await response.arrayBuffer()));
      return { uri: file.uri };
    } catch (error) {
      if (file.exists) file.delete();
      throw error;
    }
  } catch (error) {
    if (error instanceof ApiError) throw new ScanApiError(error.status, error.code, getApiErrorMessage(error, 'Foto scan tidak dapat dimuat.'));
    throw new ScanApiError(0, 'PHOTO_UNAVAILABLE', 'Foto scan tidak dapat dimuat.');
  }
}

export function releaseScanPhoto(photo: ScanPhotoSource) {
  if (Platform.OS === 'web') {
    if (photo.uri.startsWith('blob:')) URL.revokeObjectURL(photo.uri);
  } else {
    const file = new ExpoFile(photo.uri);
    if (file.exists) file.delete();
  }
}

export function getCurrentUser(): Promise<User> {
  return requestScan<User>('/users/me');
}
