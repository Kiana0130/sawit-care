import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { visibleCachedScan } from '../lib/offline-history-window.ts';

const now = Date.parse('2026-06-10T00:00:00Z');
const free = { plan: 'free', subscription_end_date: null };
const pro = { plan: 'pro', subscription_end_date: '2026-06-11T00:00:00Z' };
const scan = scanned_at => ({ scanned_at });
test('free cutoff rolls continuously and includes the exact boundary', () => {
  assert.equal(visibleCachedScan(scan('2026-06-03T00:00:00Z'), free, '2026-06-09T00:00:00Z', now), true);
  assert.equal(visibleCachedScan(scan('2026-06-03T00:00:00Z'), free, '2026-06-09T00:00:00Z', now + 1), false);
});
test('valid pro may read old data until entitlement expiry', () => {
  assert.equal(visibleCachedScan(scan('2020-01-01T00:00:00Z'), pro, '2026-06-09T00:00:00Z', now), true);
  assert.equal(visibleCachedScan(scan('2020-01-01T00:00:00Z'), pro, '2026-06-09T00:00:00Z', Date.parse(pro.subscription_end_date)), false);
});
test('invalid dates and clock rollback fail closed for free', () => {
  assert.equal(visibleCachedScan(scan('bad'), free, '2026-06-09T00:00:00Z', now), false);
  assert.equal(visibleCachedScan(scan('2026-06-09T00:00:00Z'), free, '2026-06-11T00:00:00Z', now), false);
});
