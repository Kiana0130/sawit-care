const assert = require('node:assert/strict');
const fs = require('node:fs');
for (const [file, kinds] of [['app/(tabs)/scan.tsx', ['kamera', 'galeri foto']], ['app/(tabs)/map.tsx', ['lokasi']], ['app/scan-detail.tsx', ['lokasi']]]) {
  const source = fs.readFileSync(file, 'utf8');
  for (const kind of kinds) assert.match(source, new RegExp(`showPermissionDenied\\('${kind}'\\)`), `${file} offers recovery for ${kind}`);
}
console.log('permission recovery wired');
