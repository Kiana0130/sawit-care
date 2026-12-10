const assert = require('node:assert/strict');
const fs = require('node:fs');
const history = fs.readFileSync('app/(tabs)/history.tsx', 'utf8');
const detail = fs.readFileSync('app/scan-detail.tsx', 'utf8');
assert.match(history, /visibleCachedScan\(/, 'cached list enforces the rolling window');
assert.match(detail, /visibleCachedScan\(/, 'cached detail enforces the same window');
assert.match(history, /setInterval\(/, 'open list periodically refreshes the window');
assert.match(detail, /setInterval\(/, 'open detail periodically refreshes the window');
