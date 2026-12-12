import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export const PHOTO_RETENTION_OPTIONS = [
  {
    value: 'SAVE_ALWAYS',
    title: 'Simpan Selalu',
    description: 'Foto tetap disimpan di perangkat setelah berhasil diunggah ke server.',
  },
  {
    value: 'AUTO_DELETE',
    title: 'Hapus Otomatis Setelah Sinkronisasi',
    description: 'Foto lokal dihapus hanya setelah server mengonfirmasi unggah berhasil. Foto yang belum diunggah tidak pernah dihapus.',
  },
  {
    value: 'ASK_EACH_TIME',
    title: 'Tanyakan Setiap Kali',
    description: 'Aplikasi menanyakan pilihan Anda setiap kali setelah hasil scan.',
  },
] as const;

export type PhotoRetentionPolicy = (typeof PHOTO_RETENTION_OPTIONS)[number]['value'];

// Default paling aman: foto tidak pernah dihapus tanpa pilihan pengguna.
export const DEFAULT_PHOTO_RETENTION: PhotoRetentionPolicy = 'SAVE_ALWAYS';

function isPolicy(value: string | null): value is PhotoRetentionPolicy {
  return PHOTO_RETENTION_OPTIONS.some(option => option.value === value);
}

async function keyName(userId: string): Promise<string> {
  return 'sawitcare.photo_retention.' + await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, userId);
}

export async function loadPhotoRetention(userId: string): Promise<PhotoRetentionPolicy> {
  if (Platform.OS === 'web') return DEFAULT_PHOTO_RETENTION;
  const stored = await SecureStore.getItemAsync(await keyName(userId));
  return isPolicy(stored) ? stored : DEFAULT_PHOTO_RETENTION;
}

export async function savePhotoRetention(userId: string, policy: PhotoRetentionPolicy): Promise<void> {
  if (Platform.OS === 'web') throw new Error('Photo retention setting unavailable on web');
  await SecureStore.setItemAsync(await keyName(userId), policy);
}
