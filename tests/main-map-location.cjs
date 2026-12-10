const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
test('main map has an opt-in location distinct from tree markers', () => {
  const screen = fs.readFileSync('app/(tabs)/map.tsx', 'utf8');
  const map = fs.readFileSync('components/tree-map.native.tsx', 'utf8');
  assert.match(screen, /<MainMapLocation/);
  assert.match(map, /Lokasi Anda \(perkiraan\)/);
  assert.match(map, /pinColor="blue"/);
  assert.match(screen, /readOnly \?[^\n]*<MainMapLocation/);
});
