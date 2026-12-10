const advice: Record<string, string> = {
  too_dark: 'Foto mungkin terlalu gelap. Tambahkan pencahayaan.',
  too_bright: 'Foto mungkin terlalu terang. Kurangi pencahayaan.',
  blurry: 'Foto mungkin buram atau kurang detail. Fokuskan kamera.',
  invalid_dimensions: 'Ukuran foto terlalu kecil untuk diperiksa.',
};

export function serverImageQualityMessage(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object' || !('error' in payload)) return undefined;
  const error = payload.error;
  if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'IMAGE_NOT_VALID' || !('details' in error)) return undefined;
  const details = error.details;
  return imageQualityErrorMessage(details && typeof details === 'object' && 'reasons' in details ? details.reasons : null);
}

export function imageQualityErrorMessage(reasons: unknown): string {
  const messages = Array.isArray(reasons)
    ? [...new Set(reasons.filter((reason): reason is string => typeof reason === 'string' && Object.hasOwn(advice, reason)))].map(reason => advice[reason])
    : [];
  return `${messages.length ? messages.join(' ') : 'Foto belum dapat diperiksa.'} Ambil foto lagi.`;
}
