const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = p => fs.readFileSync(p, 'utf8');
const scan = read('app/(tabs)/scan.tsx');
assert.match(scan, /accessibilityRole="button" style=\{\[styles.buttonSecondary, styles.buttonHalf\]\} onPress=\{takePhoto\}/);
assert.match(scan, /accessibilityRole="button" style=\{\[styles.buttonSecondary, styles.buttonHalf\]\} onPress=\{pickImage\}/);
assert.match(scan, /onPress=\{onRetryReference\} style=\{styles.retryReference\}/);
assert.match(scan, /retryReference: \{ minWidth: 48, minHeight: 48/);
for (const path of ['app/tree-rescan.tsx', 'app/tree-timeline.tsx', 'app/report.tsx', 'app/scan-detail.tsx']) {
  const source = read(path);
  for (const match of source.matchAll(/<Pressable\b(.*?)><Text style=\{styles\.(?:action|link)\}/g)) {
    assert.match(match[1], /style=\{styles\.(?:actionTarget|retry)\}/, `${path} has an unsized text action`);
  }
  assert.match(source, /actionTarget: \{ minWidth: 48, minHeight: 48/);
}
console.log('scan and tree mobile target source checks passed');
