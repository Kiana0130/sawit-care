const assert = require('node:assert/strict');
const fs = require('node:fs');
const history = fs.readFileSync('app/(tabs)/history.tsx', 'utf8');
const scan = fs.readFileSync('app/(tabs)/scan.tsx', 'utf8');
assert.match(history, /7 hari terakhir/);
assert.match(history, /tidak dihapus/);
assert.match(scan, /HISTORY_UPGRADE_REQUIRED/);
assert.match(scan, /Scan sudah tersimpan/);
assert.match(scan, /error\.code !== 'HISTORY_UPGRADE_REQUIRED'/);
