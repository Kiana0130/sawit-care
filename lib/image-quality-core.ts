import { decode } from 'jpeg-js';

export type QualityReason = 'ok' | 'dark' | 'bright' | 'blur' | 'invalid';
export type QualityResult = { reason: QualityReason; brightness?: number; laplacianVariance?: number };

// Provisional heuristics; calibrate against labelled leaf photos before release.
export const MIN_BRIGHTNESS = 40;
export const MAX_BRIGHTNESS = 220;
export const MIN_LAPLACIAN_VARIANCE = 100;
/**
 * Analysis grid. The server measures sharpness on an image whose long side is at
 * most 256px, so the client must use the same grid: computing on a ~1MP decode
 * produced a much higher Laplacian variance, which let photos pass on the device
 * and then be rejected by the server as "blurry".
 */
export const ANALYSIS_MAX_SIDE = 256;

/** Box-average downscale of a single-channel image, so both sides sample alike. */
function downscale(gray: Float64Array, width: number, height: number): { gray: Float64Array; width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= ANALYSIS_MAX_SIDE) return { gray, width, height };
  const scale = ANALYSIS_MAX_SIDE / longest;
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  const out = new Float64Array(targetWidth * targetHeight);
  for (let y = 0; y < targetHeight; y++) {
    const y0 = Math.floor((y * height) / targetHeight);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / targetHeight));
    for (let x = 0; x < targetWidth; x++) {
      const x0 = Math.floor((x * width) / targetWidth);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / targetWidth));
      let total = 0;
      let count = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          total += gray[sy * width + sx];
          count++;
        }
      }
      out[y * targetWidth + x] = total / count;
    }
  }
  return { gray: out, width: targetWidth, height: targetHeight };
}

export function evaluateJpeg(bytes: Uint8Array): QualityResult {
  try {
    const decoded = decode(bytes, { useTArray: true, maxResolutionInMP: 4, maxMemoryUsageInMB: 64, tolerantDecoding: false });
    if (decoded.width < 3 || decoded.height < 3 || decoded.data.length !== decoded.width * decoded.height * 4) {
      return { reason: 'invalid' };
    }
    const full = new Float64Array(decoded.width * decoded.height);
    let brightness = 0;
    for (let i = 0; i < full.length; i++) {
      const p = i * 4;
      full[i] = 0.299 * decoded.data[p] + 0.587 * decoded.data[p + 1] + 0.114 * decoded.data[p + 2];
      brightness += full[i];
    }
    brightness /= full.length;
    // Brightness is scale-independent, so it is measured on the full image;
    // sharpness is not, so it uses the shared analysis grid.
    const { gray, width, height } = downscale(full, decoded.width, decoded.height);
    if (width < 3 || height < 3) return { reason: 'invalid', brightness };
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
