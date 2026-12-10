const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

test('timeline tells users with one scan that there is no progress yet', () => {
  const source = fs.readFileSync('app/tree-timeline.tsx', 'utf8');
  assert.match(source, /result\.total\s*===\s*1/);
  assert.match(source, /Belum ada progress/);
  assert.match(source, /Foto ulang pohon/);
});
