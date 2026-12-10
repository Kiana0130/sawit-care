const assert = require('node:assert/strict');
global.setInterval = () => 0; global.clearInterval = () => {};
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
const responses = []; const cacheCalls = []; let cached = false; let destination;
vm.runInThisContext('(function(require,module,exports){' + source + '\n})')((name) => ({
  react, 'react/jsx-runtime': jsx,
  'react-native': { StyleSheet: { create: x => x } },
  'expo-router': { useFocusEffect: fn => { if (focused !== fn) { focused?.cleanup?.(); focused = fn; focused.cleanup = fn(); } }, router: { push: value => { destination = value; } } },
  'expo-symbols': {}, '@/lib/feedback': {}, '@/components/history-thumbnail': { HistoryThumbnail: 'HistoryThumbnail' },
  '@/providers/auth-provider': { useAuth: () => ({ user: { id: 'alice' } }) },
  '@/components/report-date-picker': { DatePicker: 'DatePicker' }, '@/lib/report-dates': { isValidReportRange: () => true }, '@/lib/offline-history-window': { visibleCachedScan: () => true }, '@/lib/offline-cache': { cacheTimeWita: () => 'WITA time' },
  '@/lib/offline-storage': { readCache: { load: (user, resource, fetch) => { cacheCalls.push([user, resource]); return fetch().then(data => ({ data, source: cached ? 'cache' : 'network', cachedAt: '2026-01-01T00:00:00Z' })); } } },
  '@/lib/scan-api': { getScanHistory: (page, filter) => { calls.push([page, filter]); return new Promise((resolve, reject) => responses.push({ resolve, reject })); }, ScanApiError: class extends Error {} },
})[name], moduleObj, moduleObj.exports);
function render() { index = 0; return moduleObj.exports.default(); }
function nodes(node) { return !node || typeof node !== 'object' ? [] : [node, ...Object.values(node.props || {}).flatMap(value => Array.isArray(value) ? value.flatMap(nodes) : nodes(value))]; }
function button(tree, label) { return nodes(tree).find(n => n.props?.accessibilityLabel === label); }
const tick = () => new Promise(resolve => setImmediate(resolve));
(async () => {
  render();
  assert.deepEqual(cacheCalls, [['alice', 'history:all:1']]);
  cached = true;
  responses.shift().resolve({ items: [{ id: 'first', status: 'pending', scanned_at: '2026-01-01T00:00:00Z' }], page: 1, has_more: false }); await tick();
  const tree = render();
  assert.ok(nodes(tree).some(n => typeof n.props?.children === 'string' && n.props.children.includes('WITA time')), 'cache timestamp visible');
  const card = tree.props.children[1].props.renderItem({ item: tree.props.children[1].props.data[0] });
  card.props.children[0].props.onPress();
  assert.deepEqual(destination.params, { id: 'first', cacheResource: 'history:all:1', cacheOnly: '1' });
  assert.equal(nodes(card).find(n => n.type === 'HistoryThumbnail').props.offline, true, 'cached history does not fetch photos');
  assert.ok(!card.props.children[1] || card.props.children[1].props.disabled, 'cached history cannot be deleted');
  console.log('offline history passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
