import { describe, expect, it } from 'vitest';
import { FREE_DAILY_LIMIT, mayDeleteLocalPhoto, remainingQuota, witaDate } from '@/lib/local-scan-core';

describe('witaDate', () => {
  it('uses the WITA calendar day, not the device timezone', () => {
    // 17:00 UTC is already the next day in WITA (UTC+8).
    expect(witaDate(new Date('2026-12-14T17:00:00Z'))).toBe('2026-12-15');
    // 15:59 UTC is still the same day.
    expect(witaDate(new Date('2026-12-14T15:59:00Z'))).toBe('2026-12-14');
  });

  it('pads month and day so the string sorts chronologically', () => {
    expect(witaDate(new Date('2026-01-05T02:00:00Z'))).toBe('2026-01-05');
  });
});

describe('remainingQuota', () => {
  it('subtracts usage from the free daily limit', () => {
    expect(remainingQuota(0, false)).toBe(FREE_DAILY_LIMIT);
    expect(remainingQuota(2, false)).toBe(FREE_DAILY_LIMIT - 2);
  });

  it('never reports a negative remainder', () => {
    expect(remainingQuota(FREE_DAILY_LIMIT + 3, false)).toBe(0);
  });

  it('returns null for PRO, which means unlimited rather than zero', () => {
    expect(remainingQuota(0, true)).toBeNull();
    expect(remainingQuota(9999, true)).toBeNull();
  });
});

describe('mayDeleteLocalPhoto', () => {
  it('only deletes after a confirmed upload and with the auto-delete policy', () => {
    expect(mayDeleteLocalPhoto('UPLOADED', 'AUTO_DELETE')).toBe(true);
  });

  it('keeps the photo while the upload is unconfirmed', () => {
    expect(mayDeleteLocalPhoto('NOT_UPLOADED', 'AUTO_DELETE')).toBe(false);
    expect(mayDeleteLocalPhoto('UPLOADING', 'AUTO_DELETE')).toBe(false);
    expect(mayDeleteLocalPhoto('FAILED', 'AUTO_DELETE')).toBe(false);
  });

  it('keeps the photo under any other retention policy', () => {
    expect(mayDeleteLocalPhoto('UPLOADED', 'KEEP')).toBe(false);
    expect(mayDeleteLocalPhoto('UPLOADED', null)).toBe(false);
  });
});
