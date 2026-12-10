import { decode } from 'jpeg-js';

export type QualityReason = 'ok' | 'dark' | 'bright' | 'blur' | 'invalid';
export type QualityResult = { reason: QualityReason; brightness?: number; laplacianVariance?: number };

// Provisional heuristics; calibrate against labelled leaf photos before release.
export const MIN_BRIGHTNESS = 40;
export const MAX_BRIGHTNESS = 220;
export const MIN_LAPLACIAN_VARIANCE = 100;

export function evaluateJpeg(bytes: Uint8Array): QualityResult {
  try {
    const { width, height, data } = decode(bytes, { useTArray: true, maxResolutionInMP: 1, maxMemoryUsageInMB: 32, tolerantDecoding: false });
    if (width < 3 || height < 3 || data.length !== width * height * 4) return { reason: 'invalid' };
    const gray = new Float64Array(width * height);
    let brightness = 0;
    for (let i = 0; i < gray.length; i++) {
      const p = i * 4;
      gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      brightness += gray[i];
    }
    brightness /= gray.length;
    let sum = 0, sumSquares = 0, count = 0;
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const lap = gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width] - 4 * gray[i];
      sum += lap;
      sumSquares += lap * lap;
      count++;
    }
    const laplacianVariance = Math.max(0, sumSquares / count - (sum / count) ** 2);
    const reason = brightness < MIN_BRIGHTNESS ? 'dark' : brightness > MAX_BRIGHTNESS ? 'bright' : laplacianVariance < MIN_LAPLACIAN_VARIANCE ? 'blur' : 'ok';
    return { reason, brightness, laplacianVariance };
  } catch {
    return { reason: 'invalid' };
  }
}
