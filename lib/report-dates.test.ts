import { describe, expect, it } from 'vitest';
import { calendarDays, isValidReportRange } from '@/lib/report-dates';

describe('isValidReportRange', () => {
  it('accepts a well-formed range with both ends inclusive', () => {
    expect(isValidReportRange('2026-12-01', '2026-12-14')).toBe(true);
    expect(isValidReportRange('2026-12-14', '2026-12-14')).toBe(true);
  });

  it('rejects a reversed range', () => {
    expect(isValidReportRange('2026-12-14', '2026-12-01')).toBe(false);
  });

  it('rejects dates that do not exist', () => {
    expect(isValidReportRange('2026-02-30', '2026-03-01')).toBe(false);
    expect(isValidReportRange('2026-13-01', '2026-12-31')).toBe(false);
  });

  it('rejects malformed input', () => {
    expect(isValidReportRange('', '2026-12-14')).toBe(false);
    expect(isValidReportRange('14-12-2026', '2026-12-14')).toBe(false);
  });

  it('rejects the sentinel dates the server also refuses', () => {
    expect(isValidReportRange('0001-01-01', '2026-12-14')).toBe(false);
    expect(isValidReportRange('2026-12-14', '9999-12-31')).toBe(false);
  });

  it('accepts a leap day in a leap year and rejects it otherwise', () => {
    expect(isValidReportRange('2024-02-29', '2024-03-01')).toBe(true);
    expect(isValidReportRange('2026-02-29', '2026-03-01')).toBe(false);
  });
});

describe('calendarDays', () => {
  it('returns one entry per day of the month, plus leading blanks', () => {
    const days = (year: number, month: number) => calendarDays(year, month).filter(Boolean);
    expect(days(2026, 12)).toHaveLength(31);
    expect(days(2026, 2)).toHaveLength(28);
    expect(days(2024, 2)).toHaveLength(29);
  });

  it('pads the grid so the first day lands on its weekday column', () => {
    // 1 December 2026 is a Tuesday, so two blanks (Sunday, Monday) come first.
    const december = calendarDays(2026, 12);
    expect(december.slice(0, 2)).toEqual(['', '']);
    expect(december[2]).toBe('2026-12-01');
  });

  it('starts a month with no blank when it begins on Sunday', () => {
    // 1 March 2026 is a Sunday.
    const march = calendarDays(2026, 3);
    expect(march[0]).toBe('2026-03-01');
  });

  it('formats every date as a zero-padded ISO day', () => {
    const january = calendarDays(2026, 1).filter(Boolean);
    expect(january[0]).toBe('2026-01-01');
    expect(january[8]).toBe('2026-01-09');
    expect(january).toHaveLength(31);
  });
});
