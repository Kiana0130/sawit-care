const memoryStore = new Map<string, string>();

const ACCESS_TOKEN_KEY = 'sawitcare.access_token';
const REFRESH_TOKEN_KEY = 'sawitcare.refresh_token';
const LOGOUT_KEY = 'sawitcare.logout_pending';

export async function markLogout(): Promise<void> { memoryStore.set(LOGOUT_KEY, '1'); }
export async function isLogoutMarked(): Promise<boolean> { return memoryStore.has(LOGOUT_KEY); }
export async function clearLogoutMark(): Promise<void> { memoryStore.delete(LOGOUT_KEY); }

export async function getAccessToken(): Promise<string | null> {
  return memoryStore.get(ACCESS_TOKEN_KEY) ?? null;
}

export async function getRefreshToken(): Promise<string | null> {
  return memoryStore.get(REFRESH_TOKEN_KEY) ?? null;
}

export async function saveTokens(accessToken: string, refreshToken: string): Promise<void> {
  memoryStore.set(ACCESS_TOKEN_KEY, accessToken);
  memoryStore.set(REFRESH_TOKEN_KEY, refreshToken);
}

export async function clearTokens(): Promise<void> {
  memoryStore.delete(ACCESS_TOKEN_KEY);
  memoryStore.delete(REFRESH_TOKEN_KEY);
}
