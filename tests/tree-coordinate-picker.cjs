const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const screen = fs.readFileSync('app/(tabs)/map.tsx', 'utf8');
const native = fs.readFileSync('components/tree-coordinate-picker.native.tsx', 'utf8');
const fallback = fs.readFileSync('components/tree-coordinate-picker.tsx', 'utf8');
test('editing offers tap and drag with a separate optional location marker', () => {
  assert.match(native, /onPress=\{.*onChange\(.*nativeEvent\.coordinate\)/);
  assert.match(native, /draggable/);
  assert.match(native, /onDragEnd=\{.*onChange\(.*nativeEvent\.coordinate\)/);
  assert.match(native, /userLocation.*<Marker/s);
  assert.match(screen, /<TreeCoordinatePicker/);
  assert.match(screen, /requestForegroundPermissionsAsync/);
  assert.match(screen, /position\.coords\.accuracy/);
  assert.match(screen, /Gunakan lokasi saya untuk pohon/);
  assert.match(fallback, /Latitude dan Longitude/);
});
