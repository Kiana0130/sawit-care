const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load() {
  const source = fs.existsSync('lib/report-errors.ts') ? fs.readFileSync('lib/report-errors.ts', 'utf8') : '';
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(module,exports){${code}\n})`)(mod, mod.exports);
  return mod.exports;
}

test('oversized reports advise narrowing the period instead of calling dates invalid', () => {
  const { reportErrorMessage } = load();
  assert.equal(typeof reportErrorMessage, 'function');
  assert.match(reportErrorMessage('REPORT_TOO_LARGE', 422), /terlalu banyak/i);
  assert.match(reportErrorMessage('REPORT_TOO_LARGE', 422), /rentang.*lebih pendek/i);
});

test('other report errors retain distinct actionable messages', () => {
  const { reportErrorMessage } = load();
  assert.match(reportErrorMessage('REPORT_EMPTY', 404), /tidak ada scan/i);
  assert.match(reportErrorMessage('PRO_REQUIRED', 403), /PRO/i);
  assert.match(reportErrorMessage('INVALID_DATE_RANGE', 422), /tanggal tidak valid/i);
  assert.equal(reportErrorMessage('OTHER', 500), undefined);
});
