const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
test('dashboard uses per-user cache and marks cached data with WITA time', () => {
  const source = fs.readFileSync('app/(tabs)/index.tsx', 'utf8');
  assert.match(source, /readCache\.load\(userId, 'dashboard'/);
  assert.match(source, /source === 'cache'/);
  assert.match(source, /cacheTimeWita/);
  assert.match(source, /userId/);
});
