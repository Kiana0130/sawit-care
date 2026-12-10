const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const states = []; let index = 0; let focused; const calls = []; const resources = [];
const react = {
  useState(initial) { const i = index++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; },
  useRef(initial) { const i = index++; if (!(i in states)) states[i] = { current: initial }; return states[i]; },
  useCallback(fn, deps) { const i = index++; if (!states[i] || deps.some((v, j) => v !== states[i].deps[j])) states[i] = { fn, deps }; return states[i].fn; },
};
const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
const source = ts.transpileModule(fs.readFileSync('app/(tabs)/history.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const moduleObj = { exports: {} };
const responses = [];
vm.runInThisContext('(function(require,module,exports){' + source + '\n})')((name) => ({
  react, 'react/jsx-runtime': jsx,
  'react-native': { StyleSheet: { create: x => x } },
  'expo-router': { useFocusEffect: fn => { if (focused !== fn) { focused?.cleanup?.(); focused = fn; focused.cleanup = fn(); } }, router: {} },
  'expo-symbols': {}, '@/lib/feedback': {},
  '@/providers/auth-provider': { useAuth: () => ({ user: { id: '1' } }) },
  '@/components/report-date-picker': { DatePicker: 'DatePicker' }, '@/lib/report-dates': { isValidReportRange: (a,b) => !!a && !!b && a <= b }, '@/lib/offline-cache': {}, '@/lib/offline-storage': { readCache: { load: (_u, resource, fetch) => { resources.push(resource); return fetch().then(data => ({ data, source: 'network' })); } } },
  '@/lib/scan-api': { getScanHistory: (page, filter, sort, start, end) => { calls.push([page, filter, start, end]); return new Promise((resolve, reject) => responses.push({ resolve, reject })); }, ScanApiError: class extends Error {} },
})[name], moduleObj, moduleObj.exports);
function render() { index = 0; return moduleObj.exports.default(); }
function nodes(node) { return !node || typeof node !== 'object' ? [] : [node, ...Object.values(node.props || {}).flatMap(value => Array.isArray(value) ? value.flatMap(nodes) : nodes(value))]; }
function button(tree, label) { return nodes(tree).find(n => n.props?.accessibilityLabel === label); }
const tick = () => new Promise(resolve => setImmediate(resolve));
(async () => {
  let tree = render(); responses.shift().resolve({ items: [], page: 1, has_more: false }); await tick();
  tree = render();
  let pickers = nodes(tree).filter(n => n.type === 'DatePicker');
  assert.equal(pickers.length, 2, 'history offers two calendar pickers');
  pickers[0].props.onChange('2026-05-02'); tree = render();
  pickers = nodes(tree).filter(n => n.type === 'DatePicker'); pickers[1].props.onChange('2026-05-03'); tree = render();
  button(tree, 'Terapkan tanggal').props.onPress(); render();
  assert.deepEqual(calls.at(-1), [1, 'all', '2026-05-02', '2026-05-03']);
  assert.equal(resources.at(-1), 'history:all:1:2026-05-02:2026-05-03');
  responses.shift().resolve({items: [], page: 1, has_more: true, next_cursor: 'boundary'}); await tick(); tree = render();
  button(tree, 'Halaman berikutnya').props.onPress();
  assert.deepEqual(calls.at(-1), [2, 'all', '2026-05-02', '2026-05-03']);
  assert.equal(resources.at(-1), 'history:all:2:2026-05-02:2026-05-03:cursor:boundary');
  responses.shift().resolve({items: [], page: 2, has_more: false}); await tick(); tree = render();
  button(tree, 'Hapus filter tanggal').props.onPress(); render();
  assert.deepEqual(calls.at(-1), [1, 'all', '', '']);
  console.log('history date range interaction passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
