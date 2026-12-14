import { clearLogoutMark, clearTokens, getAccessToken, getRefreshToken, markLogout, saveTokens } from '@/lib/auth-storage';
import { assertServerAuthorized, setServerAuthorized } from '@/lib/network-authorization';
import { offlineIdentity } from '@/lib/offline-identity';
import { getDeviceId } from '@/lib/device-identity';
import { serverImageQualityMessage } from '@/lib/image-quality-errors';

// All token mutations performed here are serialized within this JS runtime.
let sessionGeneration = 0;
let tokenWrites: Promise<void> = Promise.resolve();
let logoutPending: Promise<void> = Promise.resolve();
function mutateTokens(generation: number, action: () => Promise<void>): Promise<boolean> {
  let applied = false;
  const operation = tokenWrites.then(async () => {
    if (generation !== sessionGeneration) return;
    await action();
    applied = generation === sessionGeneration;
  });
  tokenWrites = operation.catch(() => {});
  return operation.then(() => applied);
}

export function getSessionGeneration(): number { return sessionGeneration; }
export function assertSessionGeneration(generation: number): void {
  if (generation !== sessionGeneration) throw new ApiError(401, 'SESSION_CHANGED', 'Session superseded');
}
export async function getSessionAccessToken(generation: number): Promise<string | null> {
  assertSessionGeneration(generation);
  const token = await getAccessToken();
  assertSessionGeneration(generation);
  return token;
}
export function clearSessionTokens(generation: number): Promise<boolean> {
  return mutateTokens(generation, clearTokens);
}
export function clearSessionIdentity(generation: number): Promise<boolean> {
  return mutateTokens(generation, () => offlineIdentity.clear());
}
export function bindSessionIdentity(generation: number, user: User, expectedToken?: string): Promise<boolean> {
  return mutateTokens(generation, async () => {
    const token = await getRefreshToken();
    if (generation !== sessionGeneration || !token || (expectedToken && expectedToken !== token)) return;
    await offlineIdentity.save(user, token);
  });
}

const API_URL = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '');

export type User = {
  id: string;
  name: string;
  email: string;
  plan: string;
  subscription_end_date: string | null;
};

type TokenResponse = {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
};

type AuthResponse = {
  user: User;
  tokens: TokenResponse;
};

type ErrorPayload = {
  detail?: string;
  error?: { code?: string; message?: string };
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function getApiErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.code === 'IMAGE_NOT_VALID' && error.message !== error.code) return error.message;
  const messages: Record<string, string> = {
    INVALID_CREDENTIALS: 'Email atau password salah.',
    EMAIL_ALREADY_EXISTS: 'Email sudah terdaftar. Silakan gunakan email lain.',
    EMAIL_NOT_VERIFIED: 'Email Anda belum dikonfirmasi. Buka tautan konfirmasi di email, lalu coba lagi.',
    VERIFICATION_TOKEN_INVALID: 'Tautan konfirmasi tidak valid. Minta tautan baru dari halaman login.',
    VERIFICATION_TOKEN_EXPIRED: 'Tautan konfirmasi sudah kedaluwarsa. Minta tautan baru dari halaman login.',
    EMAIL_CHANGE_REQUIRES_VERIFICATION: 'Email dipakai untuk login dan tidak dapat diubah dari aplikasi.',
    TREE_NAME_TAKEN: 'Nama pohon sudah dipakai. Gunakan nama lain agar mudah dibedakan.',
    DUPLICATE_REQUEST: 'Data ini sudah tersimpan sebelumnya.',
    UNAUTHENTICATED: 'Sesi Anda sudah berakhir. Silakan login kembali.',
    VALIDATION_ERROR: 'Data yang dimasukkan belum valid.',
    INVALID_EMAIL: 'Format email tidak valid. Periksa kembali email Anda.',
    INVALID_PASSWORD: 'Password belum memenuhi ketentuan.',
    CURRENT_PASSWORD_INVALID: 'Password saat ini salah.',
    IMAGE_NOT_VALID: 'Foto tidak valid atau sisinya melebihi 2048 piksel.',
    IMAGE_VALIDATION_UNAVAILABLE: 'Layanan pemeriksaan foto belum tersedia. Silakan coba lagi nanti.',
    FILE_TOO_LARGE: 'Ukuran foto maksimal 10 MB.',
    SCAN_QUOTA_EXCEEDED: 'Kuota scan hari ini sudah habis.',
    RESOURCE_NOT_FOUND: 'Data scan tidak ditemukan.',
    REQUEST_FAILED: 'Permintaan belum berhasil. Coba lagi.',
    REQUEST_TIMEOUT: 'Layanan terlalu lama merespons. Periksa koneksi internet dan coba lagi.',
    NETWORK_ERROR: 'Tidak dapat terhubung ke layanan. Periksa koneksi internet dan coba lagi.',
  };
  return messages[error.code] ?? error.message ?? fallback;
}

async function parseError(response: Response): Promise<ApiError> {
  let payload: ErrorPayload = {};
  try {
    payload = (await response.json()) as ErrorPayload;
  } catch {
    // Keep the HTTP status when the backend does not return JSON.
  }
  const code = payload.error?.code ?? payload.detail ?? 'REQUEST_FAILED';
  const message = serverImageQualityMessage(payload) ?? payload.error?.message ?? payload.detail ?? 'Terjadi kesalahan. Silakan coba lagi.';
  return new ApiError(response.status, code, message);
}

const API_REQUEST_TIMEOUT_MS = 15_000;

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), API_REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new ApiError(0, 'REQUEST_TIMEOUT', 'Layanan terlalu lama merespons. Periksa koneksi internet dan coba lagi.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function requestResponse(path: string, init: RequestInit = {}, retry = true, generation = sessionGeneration): Promise<Response> {
  assertSessionGeneration(generation);
  const method = (init.method ?? 'GET').toUpperCase();
  const requiresAuthorization = !((path === '/auth/login' || path === '/auth/register') && method === 'POST') && !(path === '/users/me' && method === 'GET');
  if (requiresAuthorization) assertServerAuthorized();
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (init.body && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const accessToken = await getSessionAccessToken(generation);
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  let response: Response;
  if (requiresAuthorization) assertServerAuthorized();
  try {
    assertSessionGeneration(generation);
    response = await fetchWithTimeout(`${API_URL ?? 'http://localhost:8000/v1'}${path}`, { ...init, headers });
  } catch (error) {
    // A network failure says nothing about the session. Revoking authorization
    // here made one hiccup permanent: every later request short-circuited with
    // "mode offline" until the user signed out and back in. Only an auth failure
    // (401) may revoke it; connectivity is handled by the offline monitor.
    if (error instanceof ApiError) throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Tidak dapat terhubung ke layanan. Periksa koneksi internet dan coba lagi.');
  }

  assertSessionGeneration(generation);
  if (response.ok) {
    // Any successful authenticated call proves the session works, so a stale
    // "unauthorized" flag from an earlier failure heals by itself instead of
    // waiting for the user to sign out and back in.
    if (generation === sessionGeneration) setServerAuthorized(true);
    return response;
  }

  if (response.status === 401 && retry && generation === sessionGeneration && path !== '/auth/refresh' && path !== '/auth/login' && path !== '/auth/register') {
    const refreshed = await refreshSession(generation);
    if (refreshed) return requestResponse(path, init, false, generation);
  }

  if (response.status === 401 && generation === sessionGeneration && path !== '/auth/login' && path !== '/auth/register') setServerAuthorized(false);
  throw await parseError(response);
}

export async function request<T>(path: string, init: RequestInit = {}, generation = sessionGeneration): Promise<T> {
  const response = await requestResponse(path, init, true, generation);
  if (response.status === 204) return undefined as T;
  const result = (await response.json()) as T;
  assertSessionGeneration(generation);
  return result;
}

let refreshPromise: { generation: number; promise: Promise<boolean> } | null = null;

async function refreshSession(generation: number): Promise<boolean> {
  const refreshToken = await getRefreshToken();
  if (!refreshToken || generation !== sessionGeneration) return false;

  if (!refreshPromise || refreshPromise.generation !== generation) {
    const promise = (async () => {
      let response: Response;
      try {
        response = await fetchWithTimeout(`${API_URL ?? 'http://localhost:8000/v1'}/auth/refresh`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: refreshToken }),
        });
      } catch (error) {
        // Same rule as requestResponse: a network failure is not an auth failure.
        if (error instanceof ApiError) throw error;
        throw new ApiError(0, 'NETWORK_ERROR', 'Tidak dapat terhubung ke layanan. Periksa koneksi internet dan coba lagi.');
      }
      if (!response.ok) {
        if (response.status === 401) {
          await mutateTokens(generation, clearTokens);
          return false;
        }
        throw await parseError(response);
      }
      const tokens = (await response.json()) as TokenResponse;
      return await mutateTokens(generation, async () => {
        const user = await offlineIdentity.restore(refreshToken);
        // Invalidate first: interrupted token writes cannot preserve a binding.
        await offlineIdentity.clear();
        if (generation !== sessionGeneration || await getRefreshToken() !== refreshToken) return;
        await saveTokens(tokens.access_token, tokens.refresh_token);
        if (user && generation === sessionGeneration) await offlineIdentity.save(user, tokens.refresh_token);
      });
    })();
    refreshPromise = { generation, promise };
  }

  const current = refreshPromise;
  try {
    return await current.promise;
  } finally {
    if (refreshPromise === current) refreshPromise = null;
  }
}

export type RegisterResult = { email: string; email_verified: boolean; verification_sent: boolean };

/** Registration does not sign in: the emailed link must be opened first. */
export async function register(name: string, email: string, password: string): Promise<RegisterResult> {
  const generation = ++sessionGeneration;
  await logoutPending;
  const deviceId = await getDeviceId();
  return request<RegisterResult>('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name, email, password, ...(deviceId ? { device_id: deviceId } : {}) }),
  }, generation);
}

export async function verifyEmail(token: string): Promise<void> {
  await request<{ message: string }>('/auth/verify-email', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
}

export async function resendVerification(email: string): Promise<void> {
  await request<{ message: string }>('/auth/resend-verification', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

/**
 * Ask for a reset link. The server answers identically for unknown addresses, so
 * the caller must not treat the response as proof the email exists.
 */
export async function forgotPassword(email: string): Promise<void> {
  await request<{ message: string }>('/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

/** Consume a reset token and set a new password. */
export async function resetPassword(token: string, password: string): Promise<void> {
  await request<{ message: string }>('/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, password }),
  });
}

export async function login(email: string, password: string): Promise<AuthResponse> {
  const generation = ++sessionGeneration;
  await logoutPending;
  const deviceId = await getDeviceId();
  const result = await request<AuthResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password, ...(deviceId ? { device_id: deviceId } : {}) }),
  }, generation);
  if (!await mutateTokens(generation, async () => {
    await offlineIdentity.clear();
    if (generation === sessionGeneration) await saveTokens(result.tokens.access_token, result.tokens.refresh_token);
    if (generation === sessionGeneration) await clearLogoutMark();
  })) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Session superseded');
  }
  return result;
}

export async function getProfile(): Promise<User> {
  return request<User>('/users/me');
}

/**
 * Sign in with a Google ID token. The token is verified by the server; the app
 * never decides who the user is.
 */
export async function googleLogin(idToken: string): Promise<AuthResponse> {
  const generation = ++sessionGeneration;
  await logoutPending;
  const deviceId = await getDeviceId();
  const result = await request<AuthResponse>('/auth/google', {
    method: 'POST',
    body: JSON.stringify({ id_token: idToken, ...(deviceId ? { device_id: deviceId } : {}) }),
  }, generation);
  if (!await mutateTokens(generation, async () => {
    await offlineIdentity.clear();
    if (generation === sessionGeneration) await saveTokens(result.tokens.access_token, result.tokens.refresh_token);
    if (generation === sessionGeneration) await clearLogoutMark();
  })) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Session superseded');
  }
  return result;
}

export async function updateProfile(name: string, email: string): Promise<User> {
  return request<User>('/users/me', {
    method: 'PATCH',
    body: JSON.stringify({ name, email }),
  });
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await request<void>('/users/me/password', {
    method: 'POST',
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
  });
}

export async function deleteAccount(password: string, confirmation: string): Promise<void> {
  await request<void>('/users/me', { method: 'DELETE', body: JSON.stringify({ password, confirmation }) });
}

export async function logout(online = true): Promise<void> {
  ++sessionGeneration;
  // Reserve cleanup before a later login can advance the generation or write tokens.
  // The login waits for logoutPending, so this cleanup cannot erase its new session.
  let accessToken: string | null = null;
  const cleanup = tokenWrites.then(async () => {
    accessToken = online ? await getAccessToken().catch(() => null) : null;
    const markResult = await Promise.allSettled([markLogout()]);
    const results = [...markResult, ...await Promise.allSettled([offlineIdentity.clear(), clearTokens()])];
    const failure = results.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  });
  tokenWrites = cleanup.catch(() => {});
  const operation = (async () => {
    await cleanup;
    if (!online) throw new Error('Server revocation could not be confirmed while offline');
    if (!accessToken) return;
    try {
      const response = await fetchWithTimeout(`${API_URL ?? 'http://localhost:8000/v1'}/auth/logout`, {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok && response.status !== 401) throw await parseError(response);
    } catch (error) {
      throw error;
    }
  })();
  logoutPending = operation.catch(() => {});
  await operation;
}
