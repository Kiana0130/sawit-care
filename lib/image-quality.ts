import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';
import { evaluateJpeg, type QualityResult } from '@/lib/image-quality-core';

/** Analyze a bounded JPEG copy of the exact image prepared for upload. */
export async function validateScanImage(uri: string): Promise<QualityResult> {
  let context: ReturnType<typeof ImageManipulator.manipulate> | undefined;
  let output: string | undefined;
  try {
    context = ImageManipulator.manipulate(uri, { maxWidth: 256, maxHeight: 256 });
    const rendered = await context.renderAsync();
    try {
      const result = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.95 });
      output = result.uri;
      const bytes = Platform.OS === 'web'
        ? new Uint8Array(await (await fetch(output)).arrayBuffer())
        : await new File(output).bytes();
      return evaluateJpeg(bytes);
    } finally {
      try { rendered.release(); } catch { /* cleanup must not invalidate the analysis */ }
    }
  } catch {
    return { reason: 'invalid' };
  } finally {
    try { context?.release(); } catch { /* continue cleaning up the temporary file */ }
    if (output && output !== uri) {
      try {
        if (Platform.OS === 'web') { if (output.startsWith('blob:')) URL.revokeObjectURL(output); }
        else { const file = new File(output); if (file.exists) file.delete(); }
      } catch { /* best-effort cleanup */ }
    }
  }
}
