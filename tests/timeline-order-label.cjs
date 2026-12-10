const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('timeline explains its oldest-first ordering', () => {
  const screen = fs.readFileSync('app/tree-timeline.tsx', 'utf8');
  assert.match(screen, /dari yang (paling awal|terlama)/i);
  assert.doesNotMatch(screen, /dari yang terbaru/i);
});
