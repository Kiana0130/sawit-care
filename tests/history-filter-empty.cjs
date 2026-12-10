const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const states = []; let index = 0; let focused; const routes = [];
const react = {
  useState(initial) { const i = index++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; },
  useRef(initial) { const i = index++; if (!(i in states)) states[i] = { current: initial }; return states[i]; },
  useCallback(fn, deps) { const i = index++; if (!states[i] || deps.some((v, j) => v !== states[i].deps[j])) states[i] = { fn, deps }; return states[i].fn; },
};
const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
const source = ts.transpileModule(fs.readFileSync('app/(tabs)/history.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const mod = { exports: {} };
vm.runInThisContext('(function(require,module,exports){' + source + '\n})')((name) => ({
  react, 'react/jsx-runtime': jsx, 'react-native': { StyleSheet: { create: x => x } },
  'expo-router': { useFocusEffect: fn => { if (focused !== fn) { focused?.cleanup?.(); focused = fn; focused.cleanup = fn(); } }, router: { push: route => routes.push(route) } },
  'expo-symbols': {}, '@/lib/feedback': {}, '@/providers/auth-provider': { useAuth: () => ({ user: { id: '1' } }) },
  '@/components/report-date-picker': { DatePicker: 'DatePicker' }, '@/lib/report-dates': { isValidReportRange: () => true }, '@/lib/offline-cache': {}, '@/lib/offline-storage': { readCache: { load: (_u, _r, fetch) => fetch().then(data => ({ data, source: 'network' })) } },
  '@/lib/scan-api': { getScanHistory: async () => ({ items: [], page: 1, has_more: false }), ScanApiError: class extends Error {} },
})[name], mod, mod.exports);
function render() { index = 0; return mod.exports.default(); }
function nodes(node) { return !node || typeof node !== 'object' ? [] : [node, ...Object.values(node.props || {}).flatMap(value => Array.isArray(value) ? value.flatMap(nodes) : nodes(value))]; }
(async () => {
  render(); await new Promise(resolve => setImmediate(resolve));
  const tree = render();
  const scan = nodes(tree).find(n => n.props?.accessibilityLabel === 'Scan Sekarang');
  assert.ok(scan, 'empty history offers Scan Sekarang');
  assert.equal(scan.props.accessibilityRole, 'button');
  scan.props.onPress();
  assert.deepEqual(routes, ['/(tabs)/scan']);
  const pending = nodes(tree).find(n => n.props?.accessibilityState?.selected === false && n.props?.children?.props?.children === 'Menunggu');
  assert.ok(pending, 'pending filter exists'); pending.props.onPress();
  render(); await new Promise(resolve => setImmediate(resolve));
  const filtered = render();
  const clear = nodes(filtered).find(n => n.props?.accessibilityLabel === 'Reset filter riwayat');
  assert.ok(clear, 'filtered empty state offers reset');
  assert.equal(nodes(filtered).some(n => n.props?.accessibilityLabel === 'Scan Sekarang'), false);
  clear.props.onPress(); render(); await new Promise(resolve => setImmediate(resolve));
  assert.ok(nodes(render()).find(n => n.props?.accessibilityLabel === 'Scan Sekarang'));
  let dated = render();
  nodes(dated).find(n => n.type === 'DatePicker' && n.props.label === 'Tanggal mulai').props.onChange('2026-01-01');
  nodes(dated).find(n => n.type === 'DatePicker' && n.props.label === 'Tanggal akhir').props.onChange('2026-01-02');
  dated = render(); nodes(dated).find(n => n.props?.accessibilityLabel === 'Terapkan tanggal').props.onPress();
  render(); await new Promise(resolve => setImmediate(resolve));
  dated = render();
  const resetDate = nodes(dated).find(n => n.props?.accessibilityLabel === 'Reset filter riwayat');
  assert.ok(resetDate, 'empty date range offers reset'); resetDate.props.onPress();
  dated = render(); await new Promise(resolve => setImmediate(resolve)); dated = render();
  assert.equal(nodes(dated).find(n => n.type === 'DatePicker' && n.props.label === 'Tanggal mulai').props.value, '');
  assert.equal(nodes(dated).find(n => n.type === 'DatePicker' && n.props.label === 'Tanggal akhir').props.value, '');
  assert.ok(nodes(dated).find(n => n.props?.accessibilityLabel === 'Scan Sekarang'));
  console.log('history filtered empty recovery passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
