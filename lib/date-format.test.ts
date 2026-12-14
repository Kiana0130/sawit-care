import { describe, expect, it } from 'vitest';
import { longDate, longDateTime, mediumDateTime, shortDateTime, witaParts } from '@/lib/date-format';

describe('date-format', () => {
  // 2026-12-14 is a Monday. The app used to print "Rabu" for it.
  const monday = '2026-12-14T10:37:00+08:00';

  it('names 14 Desember 2026 as Senin, not Rabu', () => {
    expect(longDate(monday)).toBe('Senin, 14 Desember 2026');
    expect(longDateTime(monday)).toBe('Senin, 14 Desember 2026, 10.37 WITA');
  });

  it('covers every weekday in the fixed table', () => {
    const days = ['2026-12-13T08:00:00+08:00', '2026-12-14T08:00:00+08:00', '2026-12-15T08:00:00+08:00',
      '2026-12-16T08:00:00+08:00', '2026-12-17T08:00:00+08:00', '2026-12-18T08:00:00+08:00', '2026-12-19T08:00:00+08:00'];
    expect(days.map(day => longDate(day).split(',')[0])).toEqual(
      ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'],
    );
  });

  it('rolls the calendar day across midnight WITA', () => {
    // 17:30 UTC on the 13th is 01:30 WITA on the 14th.
    expect(longDate('2026-12-13T17:30:00Z')).toBe('Senin, 14 Desember 2026');
    expect(longDate('2026-12-13T15:30:00Z')).toBe('Minggu, 13 Desember 2026');
  });

  it('formats the compact variants', () => {
    expect(mediumDateTime(monday)).toBe('14 Des 2026, 10.37 WITA');
    expect(shortDateTime(monday)).toBe('14/12/2026 10.37 WITA');
  });

  it('reports unusable input instead of NaN', () => {
    expect(longDate('bukan tanggal')).toBe('Tanggal tidak tersedia');
    expect(witaParts('bukan tanggal')).toBeNull();
  });

  it('handles the last and first day of a year', () => {
    expect(longDate('2026-12-31T23:59:00+08:00')).toBe('Kamis, 31 Desember 2026');
    expect(longDate('2027-01-01T00:00:00+08:00')).toBe('Jumat, 1 Januari 2027');
  });
});
