const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: 'Fragment' };
function load(file, mocks) {
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext('(function(require,module,exports){' + source + '\n})')(name => { if (!(name in mocks)) throw Error(name); return mocks[name]; }, mod, mod.exports);
  return mod.exports;
}
function find(node, predicate) {
  if (!node || typeof node !== 'object') return;
  if (predicate(node)) return node;
  for (const child of [node.props?.children].flat(Infinity)) { const result = find(child, predicate); if (result) return result; }
}
const native = { StyleSheet: { create: x => x }, Pressable: 'Pressable', Text: 'Text', View: 'View', ScrollView: 'ScrollView', ActivityIndicator: 'ActivityIndicator' };
test('dashboard total scan card opens history', () => {
  const calls = [];
  const screen = load('app/(tabs)/index.tsx', { 'react/jsx-runtime': jsx, react: { useState: x => [x, () => {}], useCallback: x => x }, 'react-native': native, 'expo-router': { router: { push: x => calls.push(x) }, useFocusEffect: () => {} }, 'expo-symbols': { SymbolView: 'SymbolView' }, '@/lib/scan-api': {}, '@/lib/offline-storage': {}, '@/lib/offline-cache': {}, '@/providers/auth-provider': { useAuth: () => ({ user: { id: '1' }, offline: false }) } });
  const home = screen.default();
  const dashboard = home.type(home.props);
  const card = find(dashboard, x => x.type === 'Pressable' && x.props.accessibilityLabel === 'Lihat riwayat scan');
  assert.ok(card); card.props.onPress(); assert.equal(calls[0], '/(tabs)/history');
});
test('global offline banner is shown only for an offline signed-in user and reconnects', () => {
  let state = { user: { id: '1' }, offline: true, reconnect: () => { calls++; } }; let calls = 0;
  const banner = load('components/offline-banner.tsx', { 'react/jsx-runtime': jsx, 'react-native': native, 'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' }, '@/providers/auth-provider': { useAuth: () => state } }).OfflineBanner;
  const view = banner();
  const button = find(view, x => x.type === 'Pressable'); assert.ok(button); button.props.onPress(); assert.equal(calls, 1);
  state = { ...state, offline: false }; assert.equal(banner(), null);
  state = { ...state, offline: true, user: null }; assert.equal(banner(), null);
});
