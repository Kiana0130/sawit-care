const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
test('tree screen uses user-scoped offline snapshot with read-only stale display', () => {
  const source = fs.readFileSync('app/(tabs)/map.tsx', 'utf8');
  assert.match(source, /readCache\.load\(userId, `trees:\$\{page\}`/);
  assert.match(source, /source === 'cache'/);
  assert.match(source, /cacheTimeWita\(/);
  assert.match(source, /if \(readOnly\) return/);
  assert.match(source, /key=\{user\.id\}/);
});
test('server entitlement failures suppress both cached views', () => {
  const source = fs.readFileSync('app/(tabs)/map.tsx', 'utf8');
  assert.match(source, /setAccessDenied\(true\)/);
  assert.match(source, /if \(accessDenied\) return/);
});
