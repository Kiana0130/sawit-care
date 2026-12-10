import { Platform } from 'react-native';
import { File, UploadType } from 'expo-file-system';
import { prepareScanImage } from '@/lib/scan-image';
import { ApiError, assertSessionGeneration, getSessionAccessToken, getSessionGeneration, request, type User } from '@/lib/api';
import { assertServerAuthorized, setServerAuthorized } from '@/lib/network-authorization';

const API_URL = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '') ?? 'http://localhost:8000/v1';
type ResponseData = { experimental: boolean; scores: Record<string, number> };

export async function classifyExperimental(uri: string, generation = getSessionGeneration()): Promise<Record<string, number>> {
  assertSessionGeneration(generation);
  assertServerAuthorized();
  const image = await prepareScanImage(uri);
  try {
    assertSessionGeneration(generation);
    let result: ResponseData;
    if (Platform.OS === 'web') {
      const blob = await (await fetch(image.uri)).blob();
      assertSessionGeneration(generation);
      const form = new FormData();
      form.append('image', blob, 'leaf-image.jpg');
      result = await request<ResponseData>('/experimental/classify', { method: 'POST', body: form }, generation);
    } else {
      const upload = async (token: string): Promise<ResponseData> => {
        assertSessionGeneration(generation);
        assertServerAuthorized();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 60_000);
        try {
          const response = await new File(image.uri).upload(`${API_URL}/experimental/classify`, {
            httpMethod: 'POST', uploadType: UploadType.MULTIPART, fieldName: 'image', mimeType: image.mimeType,
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: controller.signal,
          }).catch(() => {
            if (generation === getSessionGeneration()) setServerAuthorized(false);
            throw new ApiError(0, controller.signal.aborted ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR', 'Tidak dapat menghubungi layanan eksperimen.');
          });
          assertSessionGeneration(generation);
          if (response.status < 200 || response.status >= 300) {
            let code = 'REQUEST_FAILED';
            try { const payload = JSON.parse(response.body); code = payload.error?.code ?? payload.detail ?? code; } catch { /* use fallback */ }
            throw new ApiError(response.status, code, code);
          }
          return JSON.parse(response.body) as ResponseData;
        } finally { clearTimeout(timer); }
      };
      const token = await getSessionAccessToken(generation);
      if (!token) throw new ApiError(401, 'UNAUTHENTICATED', 'Sesi login tidak ditemukan.');
      try { result = await upload(token); }
      catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401 || error.code === 'SESSION_CHANGED') throw error;
        await request<User>('/users/me', {}, generation);
        const refreshed = await getSessionAccessToken(generation);
        if (!refreshed) throw error;
        try { result = await upload(refreshed); }
        catch (retry) {
          if (retry instanceof ApiError && retry.status === 401 && retry.code !== 'SESSION_CHANGED' && generation === getSessionGeneration()) setServerAuthorized(false);
          throw retry;
        }
      }
    }
    assertSessionGeneration(generation);
    if (result.experimental !== true || !result.scores || typeof result.scores !== 'object' || !Object.values(result.scores).length || Object.values(result.scores).some(score => typeof score !== 'number' || !Number.isFinite(score))) throw new Error('Respons eksperimen tidak valid.');
    return result.scores;
  } finally { image.release(); }
}
