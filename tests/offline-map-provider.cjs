const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync('app/(tabs)/map.tsx', 'utf8');
assert.match(source, /const readOnly = offline \|\|/);
assert.match(source, /pageCache\.source === 'cache' \|\| mapCache\.source === 'cache'/);
assert.match(source, /readOnly\s*\?\s*<Text[^>]*>[^<]*peta[^<]*<\/Text>\s*:\s*<MainMapLocation>\{location => <TreeMap trees=\{mapTrees\}/i, 'cached or offline map must not instantiate the network-backed native map');
console.log('offline map does not instantiate network-backed provider');
