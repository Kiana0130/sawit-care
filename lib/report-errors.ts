export function reportErrorMessage(code: string | undefined, status: number): string | undefined {
  if (code === 'REPORT_TOO_LARGE') return 'Terlalu banyak scan untuk satu laporan. Pilih rentang tanggal yang lebih pendek.';
  if (code === 'REPORT_EMPTY') return 'Tidak ada scan dalam rentang tanggal tersebut.';
  if (code === 'PRO_REQUIRED') return 'Ekspor laporan memerlukan langganan PRO aktif.';
  if (status === 422) return 'Rentang tanggal tidak valid.';
  return undefined;
}
