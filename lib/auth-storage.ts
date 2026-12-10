import * as SecureStore from 'expo-secure-store';

const ACCESS_TOKEN_KEY = 'sawitcare.access_token';
const REFRESH_TOKEN_KEY = 'sawitcare.refresh_token';
const LOGOUT_KEY = 'sawitcare.logout_pending';

export async function markLogout(): Promise<void> { await SecureStore.setItemAsync(LOGOUT_KEY, '1'); }
export async function isLogoutMarked(): Promise<boolean> { return (await SecureStore.getItemAsync(LOGOUT_KEY)) !== null; }
export async function clearLogoutMark(): Promise<void> { await SecureStore.deleteItemAsync(LOGOUT_KEY); }

export async function getAccessToken(): Promise<string | null> {
  return SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
}

export async function getRefreshToken(): Promise<string | null> {
  return SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
}

export async function saveTokens(accessToken: string, refreshToken: string): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_TOKEN_KEY, accessToken),
    SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken),
  ]);
}

export async function clearTokens(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
    SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
  ]);
}
