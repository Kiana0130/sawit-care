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
  '@/lib/scan-api': { getScanHistory: (page, filter, sort, start, end, cursor) => { calls.push([page, filter, cursor]); return new Promise((resolve, reject) => responses.push({ resolve, reject })); }, ScanApiError: class extends Error {} },
})[name], moduleObj, moduleObj.exports);
function render() { index = 0; return moduleObj.exports.default(); }
function nodes(node) { return !node || typeof node !== 'object' ? [] : [node, ...Object.values(node.props || {}).flatMap(value => Array.isArray(value) ? value.flatMap(nodes) : nodes(value))]; }
function button(tree, label) { return nodes(tree).find(n => n.props?.accessibilityLabel === label); }
const tick = () => new Promise(resolve => setImmediate(resolve));
(async () => {
  render(); assert.deepEqual(calls, [[1, 'all', undefined]]);
  responses.shift().resolve({ items: [{ id: 'first' }], page: 1, has_more: true, next_cursor: 'boundary' }); await tick();
  let tree = render();
  assert.ok(button(tree, 'Halaman berikutnya'), 'next page control is available when backend has more');
  button(tree, 'Halaman berikutnya').props.onPress();
  assert.deepEqual(calls.at(-1), [2, 'all', 'boundary']);
  responses.shift().resolve({ items: [{ id: 'second' }], page: 2, has_more: false }); await tick();
  tree = render(); assert.equal(tree.props.children[1].props.data[0].id, 'second');
  button(tree, 'Halaman sebelumnya').props.onPress();
  responses.shift().reject(new Error('offline')); await tick();
  tree = render();
  const retry = nodes(tree).find(n => n.props?.children === 'Coba lagi');
  nodes(tree).find(n => n.props?.children === retry).props.onPress();
  assert.deepEqual(calls.at(-1), [1, 'all', undefined]);
  responses.shift().resolve({ items: [{ id: 'first' }], page: 1, has_more: true, next_cursor: 'boundary' }); await tick();
  tree = render(); button(tree, 'Halaman berikutnya').props.onPress();
  responses.shift().reject(new Error('offline')); await tick();
  tree = render();
  const retryNext = nodes(tree).find(n => n.props?.children === 'Coba lagi');
  nodes(tree).find(n => n.props?.children === retryNext).props.onPress();
  assert.deepEqual(calls.at(-1), [2, 'all', 'boundary'], 'retry requests the failed page');
  responses.shift().resolve({ items: [{ id: 'second' }], page: 2, has_more: false }); await tick();
  tree = render();
  assert.ok(button(tree, 'Halaman sebelumnya')); assert.equal(button(tree, 'Halaman berikutnya'), undefined);
  console.log('history pagination navigation passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
