const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const screen = fs.readFileSync('app/(tabs)/map.tsx', 'utf8');
const nativeMap = fs.readFileSync('components/tree-map.native.tsx', 'utf8');

test('a marker selects its actual tree and opens its timeline from a named panel', () => {
  assert.match(nativeMap, /onPress=\{\(\) => onSelect\(tree\)\}/);
  assert.match(screen, /<TreeMap trees=\{mapTrees\} onSelect=\{setSelectedTree\}/);
  assert.match(screen, /selectedTree\.name/);
  assert.match(screen, /treeTimelineDestination\(selectedTree\.id\)/);
  assert.doesNotMatch(nativeMap, /penyakit|disease/i);
});

test('selection clears when map data reloads or the screen loses focus', () => {
  assert.match(screen, /setMapTrees\(\[\]\);\s*setSelectedTree\(null\)/);
  assert.match(screen, /return \(\) => \{[^}]*setSelectedTree\(null\)/);
});
