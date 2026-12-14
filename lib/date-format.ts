/**
 * Indonesian date formatting without `toLocaleString`.
 *
 * The screens used `toLocaleString('id-ID', …)`, which depends on the JS
 * engine's ICU data and on the device locale. Hermes builds ship truncated ICU,
 * so the same instant could render with a wrong weekday or month name — the
 * reported "14 Desember 2026 is a Wednesday" while that date is a Monday. These
 * formatters use fixed tables, so the output is identical on every device and
 * is unit-tested.
 */

const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'] as const;
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'] as const;
const BULAN_SINGKAT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'] as const;

/** WITA is UTC+8 with no daylight saving. */
const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;

export type WitaParts = { year: number; month: number; day: number; weekday: number; hours: number; minutes: number };

/** Split an instant into WITA calendar parts. */
export function witaParts(value: string | number | Date): WitaParts | null {
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  if (Number.isNaN(time)) return null;
  const shifted = new Date(time + WITA_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    hours: shifted.getUTCHours(),
    minutes: shifted.getUTCMinutes(),
  };
}

function clock(parts: WitaParts): string {
  return `${String(parts.hours).padStart(2, '0')}.${String(parts.minutes).padStart(2, '0')}`;
}

/** "Senin, 14 Desember 2026, 10.37 WITA" */
export function longDateTime(value: string | number | Date): string {
  const parts = witaParts(value);
  if (!parts) return 'Tanggal tidak tersedia';
  return `${HARI[parts.weekday]}, ${parts.day} ${BULAN[parts.month]} ${parts.year}, ${clock(parts)} WITA`;
}

/** "Senin, 14 Desember 2026" */
export function longDate(value: string | number | Date): string {
  const parts = witaParts(value);
  if (!parts) return 'Tanggal tidak tersedia';
  return `${HARI[parts.weekday]}, ${parts.day} ${BULAN[parts.month]} ${parts.year}`;
}

/** "14 Des 2026, 10.37 WITA" */
export function mediumDateTime(value: string | number | Date): string {
  const parts = witaParts(value);
  if (!parts) return 'Tanggal tidak tersedia';
  return `${parts.day} ${BULAN_SINGKAT[parts.month]} ${parts.year}, ${clock(parts)} WITA`;
}

/** "14/12/2026 10.37 WITA" — compact, for dense list rows. */
export function shortDateTime(value: string | number | Date): string {
  const parts = witaParts(value);
  if (!parts) return 'Tanggal tidak tersedia';
  return `${String(parts.day).padStart(2, '0')}/${String(parts.month + 1).padStart(2, '0')}/${parts.year} ${clock(parts)} WITA`;
}

export const WEEKDAY_HEADERS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'] as const;
export const MONTH_NAMES = BULAN;
