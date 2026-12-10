const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const states = []; let index = 0; let focused; const calls = [];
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
  '@/components/report-date-picker': { DatePicker: 'DatePicker' }, '@/lib/report-dates': { isValidReportRange: () => true }, '@/lib/offline-cache': {}, '@/lib/offline-storage': { readCache: { load: (_u, _r, fetch) => fetch().then(data => ({ data, source: 'network' })) } },
  '@/lib/scan-api': { getScanHistory: (page, filter, sort) => { calls.push([page, filter, sort]); return new Promise((resolve, reject) => responses.push({ resolve, reject })); }, ScanApiError: class extends Error {} },
})[name], moduleObj, moduleObj.exports);
function render() { index = 0; return moduleObj.exports.default(); }
function nodes(node) { return !node || typeof node !== 'object' ? [] : [node, ...Object.values(node.props || {}).flatMap(value => Array.isArray(value) ? value.flatMap(nodes) : nodes(value))]; }
function button(tree, label) { return nodes(tree).find(n => n.props?.accessibilityLabel === label); }
const tick = () => new Promise(resolve => setImmediate(resolve));
(async () => {
  render(); assert.deepEqual(calls.at(-1), [1, 'all', 'latest']);
  responses.shift().resolve({ items: [], page: 1, has_more: true }); await tick();
  let tree = render();
  const oldest = button(tree, 'Urutkan terlama');
  assert.ok(oldest, 'oldest sort control exists'); oldest.props.onPress();
  render(); assert.deepEqual(calls.at(-1), [1, 'all', 'oldest']);
  responses.shift().resolve({ items: [], page: 1, has_more: true }); await tick();
  tree = render(); button(tree, 'Halaman berikutnya').props.onPress();
  assert.deepEqual(calls.at(-1), [2, 'all', 'oldest']);
  console.log('history sort and pagination passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
