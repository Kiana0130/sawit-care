import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { EncodingType, StorageAccessFramework } from 'expo-file-system/legacy';
import { requestResponse } from '@/lib/api';

export async function exportReport(start: string, end: string): Promise<'saved' | 'cancelled' | 'shared' | 'downloaded'> {
  const query = new URLSearchParams({ start_date: start, end_date: end });
  const response = await requestResponse(`/reports/pdf?${query}`, { headers: { Accept: 'application/pdf' } });
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = 'laporan-sawit-care.pdf';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return 'downloaded';
  }
  if (Platform.OS === 'android') {
    const permission = await StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (!permission.granted) return 'cancelled';
    const file = new File(Paths.cache, `laporan-sawit-${Date.now()}.pdf`);
    try {
      await file.write(new Uint8Array(await response.arrayBuffer()));
      const destination = await StorageAccessFramework.createFileAsync(permission.directoryUri, `laporan-sawit-${Date.now()}`, 'application/pdf');
      try {
        await StorageAccessFramework.writeAsStringAsync(destination, await file.base64(), { encoding: EncodingType.Base64 });
      } catch (error) {
        try { await StorageAccessFramework.deleteAsync(destination); } catch { /* A partial file may remain in the chosen folder. */ }
        throw error;
      }
      return 'saved';
    } finally {
      if (file.exists) file.delete();
    }
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error('Penyimpanan laporan tidak tersedia di perangkat ini.');
  const file = new File(Paths.cache, `laporan-sawit-${Date.now()}.pdf`);
  try {
    await file.write(new Uint8Array(await response.arrayBuffer()));
    await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', dialogTitle: 'Simpan atau bagikan laporan' });
    return 'shared';
  } finally {
    if (file.exists) file.delete();
  }
}
