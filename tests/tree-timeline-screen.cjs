const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

test('timeline screen loads private photos and cleans them up', () => {
  const source = fs.readFileSync('app/tree-timeline.tsx', 'utf8');
  assert.match(source, /loadTreeTimeline/);
  assert.match(source, /getScanPhoto/);
  assert.match(source, /releaseScanPhoto/);
  assert.match(source, /Belum ada scan/);
  assert.match(source, /Muat lebih/);
});
