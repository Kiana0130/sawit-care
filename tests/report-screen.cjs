const assert = require('node:assert/strict');
const fs = require('node:fs');
const screen = fs.readFileSync('app/report.tsx', 'utf8');
assert.match(screen, /Tanggal mulai/);
assert.match(screen, /Tanggal akhir/);
assert.match(screen, /exportReport/);
console.log('report screen contract passed');

assert.match(screen, /result === 'saved'/);
assert.match(screen, /result === 'cancelled'/);
assert.match(screen, /berbagi|dibagikan/i);
assert.match(screen, /file.*sebagian|sebagian.*file/i);
