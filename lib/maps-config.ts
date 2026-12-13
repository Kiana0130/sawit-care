// Google Maps needs a native API key baked into the Android manifest at build time.
// That key lives in app.json (android.config.googleMaps.apiKey), but Expo Go ships
// its own manifest and never reads the project's key, so MapView throws
// "API key not found" there and takes the whole screen down.
// This module decides up front whether MapView is safe to mount.
import Constants from 'expo-constants';
import { Platform } from 'react-native';

type MapsConfig = { apiKey?: string };

/** True when the JS bundle runs inside the Expo Go client. */
export function isExpoGo(): boolean {
  // expoGoConfig is populated only by the Expo Go client.
  if (Constants.expoGoConfig != null) return true;
  // Deprecated fallback, kept for older clients.
  return Constants.appOwnership === 'expo';
}

function configuredKey(): string {
  const config = Constants.expoConfig?.android?.config as { googleMaps?: MapsConfig } | undefined;
  const key = config?.googleMaps?.apiKey?.trim() ?? '';
  if (!key || key.startsWith('YOUR_') || key === 'your-api-key') return '';
  return key;
}

/** The API key, or an empty string when it is missing or still a placeholder. */
export function googleMapsApiKey(): string {
  return configuredKey();
}

/**
 * True when MapView can be mounted. On iOS the default provider is Apple Maps,
 * which needs no key, so only Android is gated.
 */
export function mapsAvailable(): boolean {
  if (Platform.OS !== 'android') return true;
  if (isExpoGo()) return false;
  return configuredKey().length > 0;
}

export function mapsUnavailableReason(): 'expo-go' | 'no-key' | null {
  if (Platform.OS !== 'android') return null;
  if (isExpoGo()) return 'expo-go';
  if (configuredKey().length === 0) return 'no-key';
  return null;
}

const EXPO_GO_HINT =
  'Peta Google tidak dapat tampil di Expo Go karena kunci API hanya tertanam pada build aplikasi. Buat development build untuk memakai peta. Daftar pohon dan koordinat tetap dapat digunakan.';

const NO_KEY_HINT =
  'Kunci API Google Maps belum diisi. Tambahkan di app.json pada android.config.googleMaps.apiKey, lalu buat ulang development build. Daftar pohon dan koordinat tetap dapat digunakan.';

export function mapsSetupHint(): string {
  return mapsUnavailableReason() === 'expo-go' ? EXPO_GO_HINT : NO_KEY_HINT;
}
