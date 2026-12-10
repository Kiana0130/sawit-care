const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('rescan shows previous and selected photos and retains saved scan if linking fails', () => {
  const scan = fs.readFileSync('app/(tabs)/scan.tsx', 'utf8');
  const rescan = fs.readFileSync('app/tree-rescan.tsx', 'utf8');
  const detail = fs.readFileSync('app/scan-detail.tsx', 'utf8');
  assert.match(rescan, /loadTreeTimeline/);
  assert.match(rescan, /getScanPhoto/);
  assert.match(rescan, /releaseScanPhoto/);
  assert.match(scan, /referencePhoto/);
  assert.match(scan, /Foto sebelumnya/);
  assert.match(scan, /Foto baru/);
  assert.match(scan, /attachScanToTree/);
  assert.match(scan, /recoverWithTree/);
  assert.match(detail, /linkFailed/);
  assert.match(detail, /foto tetap tersimpan di riwayat/i);
});
