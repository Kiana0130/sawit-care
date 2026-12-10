import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';
import { createOfflineIdentity } from './offline-identity-core';

const key = 'sawitcare.offline_identity_v1';
export const offlineIdentity = createOfflineIdentity({
  get: () => Platform.OS === 'web' ? Promise.resolve(null) : SecureStore.getItemAsync(key),
  set: value => Platform.OS === 'web' ? Promise.resolve() : SecureStore.setItemAsync(key, value),
  clear: () => Platform.OS === 'web' ? Promise.resolve() : SecureStore.deleteItemAsync(key),
}, token => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, token));
