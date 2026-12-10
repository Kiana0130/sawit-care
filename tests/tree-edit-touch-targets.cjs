const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync('app/(tabs)/map.tsx', 'utf8');
for (const action of ['locate', 'save', '() => setEdit(null)', '() => beginEdit(tree)', '() => remove(tree)']) {
  const position = source.indexOf(`onPress={${action}}`);
  assert.notEqual(position, -1, `missing action ${action}`);
  const opening = source.slice(source.lastIndexOf('<Pressable', position), position);
  assert.match(opening, /style=\{styles\.actionTarget\}/, `${action} needs a sized Pressable`);
}
assert.match(source, /actionTarget:\s*\{[^}]*minWidth:\s*48[^}]*minHeight:\s*48/);
console.log('tree edit touch target wiring passed');
