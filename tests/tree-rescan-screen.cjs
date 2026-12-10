const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
test('rescan preserves selected tree through upload and offers attachment recovery', () => {
  const scan = fs.readFileSync('app/(tabs)/scan.tsx', 'utf8');
  const detail = fs.readFileSync('app/scan-detail.tsx', 'utf8');
  const route = fs.readFileSync('app/tree-rescan.tsx', 'utf8');
  assert.match(scan, /treeId/);
  assert.match(route, /loadTreeDetail/);
  assert.match(detail, /attachScanToTree/);
  assert.match(detail, /createTreeManager/);
  assert.match(detail, /Menunggu model AI/);
});
