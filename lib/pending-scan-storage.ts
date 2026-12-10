import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { createPendingScans } from './pending-scan';

const legacyPrefix = 'pending-scan-v1-';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

// Hashing avoids putting the account identifier directly in the key, but is not
// encryption: web storage remains readable by scripts and device users.
async function privateKey(key: string) {
  if (!key.startsWith(legacyPrefix)) throw new Error('Invalid pending scan key');
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, key.slice(legacyPrefix.length));
  return `pending-scan-v2-${digest}`;
}
async function read(key: string) {
  if (Platform.OS !== 'web') return SecureStore.getItemAsync(key);
  if (typeof localStorage === 'undefined') throw new Error('Storage unavailable');
  return localStorage.getItem(key);
}
async function write(key: string, value: string) {
  if (Platform.OS !== 'web') return SecureStore.setItemAsync(key, value, options);
  if (typeof localStorage === 'undefined') throw new Error('Storage unavailable');
  localStorage.setItem(key, value);
}
async function remove(key: string) {
  if (Platform.OS !== 'web') return SecureStore.deleteItemAsync(key);
  if (typeof localStorage === 'undefined') throw new Error('Storage unavailable');
  localStorage.removeItem(key);
}

export const pendingScans = createPendingScans({
  async get(key) {
    const target = await privateKey(key);
    const current = await read(target);
    const legacy = await read(key);
    if (legacy !== null) {
      // Never overwrite either unresolved marker on a conflicting migration.
      if (current !== null && current !== legacy) throw new Error('Conflicting pending scans');
      if (current === null) await write(target, legacy);
      await remove(key);
      return legacy;
    }
    return current;
  },
  async set(key, value) { await write(await privateKey(key), value); },
  async remove(key) { await remove(await privateKey(key)); },
});
