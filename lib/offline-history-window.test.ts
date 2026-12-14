import { describe, expect, it } from 'vitest';
import { visibleCachedScan } from '@/lib/offline-history-window';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

const free = { plan: 'free', subscription_end_date: null };
const proActive = { plan: 'pro', subscription_end_date: iso(30 * DAY) };
const proExpired = { plan: 'pro', subscription_end_date: iso(-1 * DAY) };

const cachedAt = iso(-60 * 1000);

describe('visibleCachedScan', () => {
  it('shows a recent scan to a free user', () => {
    expect(visibleCachedScan({ scanned_at: iso(-2 * DAY) }, free, cachedAt, NOW)).toBe(true);
  });

  it('hides a free-user scan older than the seven-day window', () => {
    expect(visibleCachedScan({ scanned_at: iso(-8 * DAY) }, free, cachedAt, NOW)).toBe(false);
  });

  it('shows an older scan to an active PRO user', () => {
    expect(visibleCachedScan({ scanned_at: iso(-300 * DAY) }, proActive, cachedAt, NOW)).toBe(true);
  });

  it('falls back to the seven-day window once PRO has expired', () => {
    expect(visibleCachedScan({ scanned_at: iso(-300 * DAY) }, proExpired, cachedAt, NOW)).toBe(false);
    expect(visibleCachedScan({ scanned_at: iso(-2 * DAY) }, proExpired, cachedAt, NOW)).toBe(true);
  });

  it('hides everything when the device clock is behind the cache timestamp', () => {
    // A clock moved backwards must not extend access (NFR-15).
    expect(visibleCachedScan({ scanned_at: iso(-2 * DAY) }, free, cachedAt, NOW - DAY)).toBe(false);
  });

  it('hides entries with an unparseable scan or cache time', () => {
    expect(visibleCachedScan({ scanned_at: 'not-a-date' }, free, cachedAt, NOW)).toBe(false);
    expect(visibleCachedScan({ scanned_at: iso(-DAY) }, free, 'not-a-date', NOW)).toBe(false);
  });

  it('hides a scan timestamped in the future', () => {
    expect(visibleCachedScan({ scanned_at: iso(DAY) }, free, cachedAt, NOW)).toBe(false);
  });
});
