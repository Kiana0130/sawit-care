// Stable per-install identifier used to enforce one active device per account (FR-32).
// Stored in SecureStore; on web it returns null and the server skips device binding.
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { randomUUID } from 'expo-crypto';

const KEY = 'sawitcare.device_id';

let cached: string | null | undefined;

export async function getDeviceId(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  if (cached !== undefined) return cached;
  try {
    const stored = await SecureStore.getItemAsync(KEY);
    if (stored) {
      cached = stored;
      return stored;
    }
    const created = randomUUID();
    await SecureStore.setItemAsync(KEY, created);
    cached = created;
    return created;
  } catch {
    // Without secure storage the account simply is not bound to a device.
    cached = null;
    return null;
  }
}
