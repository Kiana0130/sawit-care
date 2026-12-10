const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function loadDates() {
  const source = fs.existsSync('lib/report-dates.ts') ? fs.readFileSync('lib/report-dates.ts', 'utf8') : '';
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(module,exports){${code}\n})`)(mod, mod.exports);
  return mod.exports;
}

test('report range validates real calendar dates and inclusive ordering', () => {
  const dates = loadDates();
  assert.equal(typeof dates.isValidReportRange, 'function');
  assert.equal(dates.isValidReportRange('2024-02-29', '2024-02-29'), true);
  for (const [start, end] of [['', '2024-01-01'], ['2023-02-29', '2023-03-01'], ['2024-02-02', '2024-02-01'], ['0001-01-01', '2024-01-01'], ['2024-01-01', '9999-12-31']]) {
    assert.equal(dates.isValidReportRange(start, end), false);
  }
});

test('calendar produces correct leap-year cells and date strings', () => {
  const dates = loadDates();
  assert.equal(dates.calendarDays(2024, 2).filter(Boolean).length, 29);
  assert.equal(dates.calendarDays(2024, 2)[4], '2024-02-01');
  assert.equal(dates.calendarDays(2023, 2).filter(Boolean).length, 28);
});

test('report uses accessible non-typing date selection', () => {
  const screen = fs.readFileSync('app/report.tsx', 'utf8');
  assert.doesNotMatch(screen, /TextInput/);
  assert.match(screen, /DatePicker/);
  assert.match(screen, /isValidReportRange/);
});
