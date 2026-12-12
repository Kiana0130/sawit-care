// Persist the scan photo outside the cache so a queued upload survives OS cache
// eviction and app restarts (NFR-2). Deleted only after a confirmed upload (NFR-14).
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { randomUUID } from 'expo-crypto';

const DIR_NAME = 'scan-photos';

function photoDir(): Directory {
  const dir = new Directory(Paths.document, DIR_NAME);
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

export async function saveLocalPhoto(uri: string): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    const source = new File(uri);
    const target = new File(photoDir(), `${randomUUID()}.jpg`);
    await source.copy(target);
    return target.uri;
  } catch {
    // Without a durable copy the scan can still be saved with metadata only.
    return null;
  }
}

export function deleteLocalPhoto(uri: string | null): void {
  if (!uri || Platform.OS === 'web') return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Best effort: the server copy is already confirmed.
  }
}
