const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync('app/(tabs)/map.tsx', 'utf8');
const openings = [...source.matchAll(/<Pressable\b([^>]*(?:=>[^>]*)?)[>]/g)];
assert.equal(openings.length, 13, 'audit every map Pressable');
for (const [opening] of openings) {
  assert.match(opening, /style=\{styles\.actionTarget\}/, `unsized Pressable: ${opening}`);
}
assert.match(source, /actionTarget:\s*\{[^}]*minWidth:\s*48[^}]*minHeight:\s*48/);
assert.match(source, /row:\s*\{[^}]*flexDirection:\s*'row'[^}]*gap:\s*24/);
assert.doesNotMatch(source, /hitSlop=/, 'touch targets should not overlap through hit slop');
console.log('map Pressable target source audit passed');
