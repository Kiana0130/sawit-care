const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = p => fs.readFileSync(p, 'utf8');
const calendar = read('components/report-date-picker.tsx');
assert.match(calendar, /control: \{ minWidth: 48, minHeight: 48/);
assert.match(calendar, /day: \{ width: '14\.2857%', minWidth: 48, minHeight: 48/);
assert.match(calendar, /close: \{ minWidth: 48, minHeight: 48/);
assert.match(calendar, /horizontal/);
const history = read('app/(tabs)/history.tsx');
assert.match(history, /deleteButton: \{ width: 48, height: 48/);
assert.match(history, /chip: \{ minWidth: 48, minHeight: 48/);
assert.match(history, /accessibilityState=\{\{ selected: filter === item\.key \}\}/);
for (const file of ['app/login.tsx', 'app/register.tsx']) {
  const source = read(file);
  assert.match(source, /passwordToggle: \{[^}]*minWidth: 48[^}]*minHeight: 48/);
  assert.match(source, /<Pressable accessibilityRole="button" accessibilityLabel=\{showPassword/);
}
console.log('mobile target source checks passed');
