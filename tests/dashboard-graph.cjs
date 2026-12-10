const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function render(summary, error = null, loading = false) {
  let i = 0;
  const states = [{ plan: 'free', limit: 5, remaining: 4 }, summary, error, loading];
  const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
  const mocks = {
    react: { useCallback: fn => fn, useState: () => [states[i++], () => {}] },
    'react/jsx-runtime': jsx,
    'react-native': { StyleSheet: { create: x => x }, Text: 'Text', View: 'View', ScrollView: 'ScrollView', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator' },
    'expo-router': { useFocusEffect: () => {}, router: { push: () => {} } },
    'expo-symbols': { SymbolView: 'SymbolView' },
    '@/lib/scan-api': { ScanApiError: class extends Error {} },
    '@/providers/auth-provider': { useAuth: () => ({ user: { id: 'test' } }) },
    '@/lib/offline-storage': {}, '@/lib/offline-cache': { cacheTimeWita: () => 'waktu cache' },
  };
  const source = ts.transpileModule(fs.readFileSync('app/(tabs)/index.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const module = { exports: {} };
  vm.runInThisContext('(function(require,module,exports){' + source + '\n})')(name => mocks[name], module, module.exports);
  const wrapper = module.exports.default();
  return wrapper.type(wrapper.props);
}
function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || !node.props) return [];
  return [node, ...nodes(node.props.children)];
}
function text(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join(' ');
  return node && node.props ? text(node.props.children) : '';
}
test('graph represents real scan counts with accessible labels', () => {
  const tree = render({ source: 'network', data: { total_scans: 8, pending_scans: 3 } });
  const all = nodes(tree);
  assert.ok(all.some(n => /Total scan.*8/i.test(n.props.accessibilityLabel || '')));
  assert.ok(all.some(n => /Menunggu AI.*3/i.test(n.props.accessibilityLabel || '')));
  assert.match(text(tree), /Grafik.*Scan/i);
});
test('empty and error states never present fabricated graph data', () => {
  const empty = render({ source: 'network', data: { total_scans: 0, pending_scans: 0 } });
  assert.match(text(empty), /belum ada scan/i);
  assert.match(text(empty), /scan sekarang/i);
  const error = render(null, 'Ringkasan gagal');
  assert.match(text(error), /Ringkasan gagal/);
  assert.ok(!nodes(error).some(n => /Total scan.*0/i.test(n.props.accessibilityLabel || '')));
});
test('cached graph remains visibly marked as potentially stale', () => {
  const tree = render({ source: 'cache', cachedAt: '2026-01-01', data: { total_scans: 4, pending_scans: 4 } });
  assert.match(text(tree), /mungkin tidak terbaru/i);
  assert.match(text(tree), /waktu cache/i);
});
