import { File, Paths } from 'expo-file-system';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { createReadCache, type CacheStorage } from './offline-cache';

const legacyPrefix = 'sawit-read-v1-';
const encryptedPrefix = 'sawit-encrypted-v1-';
const keyPrefix = 'sawit-cache-key-v1-';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function userFor(key: string): string {
  if (!key.startsWith(legacyPrefix)) throw new Error('Invalid cache key');
  const parts: unknown = JSON.parse(decodeURIComponent(key.slice(legacyPrefix.length)));
  if (!Array.isArray(parts) || parts.length !== 2 || typeof parts[0] !== 'string' || !parts[0] || typeof parts[1] !== 'string' || !parts[1]) throw new Error('Invalid cache key');
  return parts[0];
}

// Old plaintext entries are discarded, never copied. Re-run on every operation so a
// failed removal cannot silently mark migration complete.
function purgeLegacy() {
  if (Platform.OS === 'web') {
    if (typeof localStorage === 'undefined') return;
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) if (key?.startsWith(legacyPrefix)) localStorage.removeItem(key);
  } else {
    for (const entry of Paths.cache.list()) if (entry.name.startsWith(legacyPrefix)) {
      const file = new File(Paths.cache, entry.name);
      if (file.exists) file.delete();
    }
  }
}

// Attempt cleanup at module load as well as on every operation. Failures remain
// retryable and prevent subsequent cache operations from proceeding.
try { purgeLegacy(); } catch { /* retry on the next cache operation */ }

async function secureKeyName(user: string) {
  return keyPrefix + await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, user);
}

const keyLocks = new Map<string, Promise<Crypto.AESEncryptionKey | null>>();
async function getKey(user: string, create: boolean): Promise<Crypto.AESEncryptionKey | null> {
  const pending = keyLocks.get(user);
  if (pending) {
    const key = await pending;
    return key || !create ? key : getKey(user, true);
  }
  const operation = (async () => {
    const name = await secureKeyName(user);
    const stored = await SecureStore.getItemAsync(name);
    if (stored !== null) return Crypto.AESEncryptionKey.import(stored, 'base64');
    if (!create) return null;
    const key = await Crypto.AESEncryptionKey.generate();
    await SecureStore.setItemAsync(name, await key.encoded('base64'));
    return key;
  })();
  keyLocks.set(user, operation);
  try { return await operation; } finally { keyLocks.delete(user); }
}

export const storage: CacheStorage = {
  async get(key) {
    purgeLegacy();
    if (Platform.OS === 'web') return null;
    const user = userFor(key);
    const file = new File(Paths.cache, encryptedPrefix + key.slice(legacyPrefix.length));
    if (!file.exists) return null;
    const encryptionKey = await getKey(user, false);
    if (!encryptionKey) throw new Error('Cache encryption key missing');
    const sealed = Crypto.AESSealedData.fromCombined(await file.text());
    return decoder.decode(await Crypto.aesDecryptAsync(sealed, encryptionKey, { additionalData: encoder.encode(key) }));
  },
  async set(key, value) {
    purgeLegacy();
    if (Platform.OS === 'web') throw new Error('Encrypted cache unavailable on web');
    const user = userFor(key);
    const encryptionKey = await getKey(user, true);
    if (!encryptionKey) throw new Error('Cache encryption key missing');
    const sealed = await Crypto.aesEncryptAsync(encoder.encode(value), encryptionKey, { additionalData: encoder.encode(key) });
    const ciphertext = await sealed.combined('base64');
    const file = new File(Paths.cache, encryptedPrefix + key.slice(legacyPrefix.length));
    if (!file.exists) file.create();
    await file.write(ciphertext);
  },
  async keys() {
    purgeLegacy();
    if (Platform.OS === 'web') return [];
    return Paths.cache.list().map(entry => entry.name).filter(name => name.startsWith(encryptedPrefix)).map(name => legacyPrefix + name.slice(encryptedPrefix.length));
  },
  async remove(key) {
    purgeLegacy();
    if (Platform.OS === 'web') return;
    userFor(key);
    const file = new File(Paths.cache, encryptedPrefix + key.slice(legacyPrefix.length));
    if (file.exists) file.delete();
  },
  async clearUser(user) {
    if (Platform.OS !== 'web') await SecureStore.deleteItemAsync(await secureKeyName(user));
  },
};

export const readCache = createReadCache(storage);
