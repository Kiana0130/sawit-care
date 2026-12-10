const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
let state = [], index = 0, dialog, calls = [];
const react = { useState: initial => { const i = index++; if (!(i in state)) state[i] = initial; return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value; }]; } };
const native = { Platform: { OS: 'web' }, StyleSheet: { create: value => value } };
const mocks = { react, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) }, 'react-native': native, 'expo-symbols': {}, 'expo-router': { router: {} }, '@/lib/api': { getApiErrorMessage: () => 'error' }, '@/lib/feedback': { showConfirm: (...args) => { dialog = args; } }, '@/lib/profile-validation': {}, '@/providers/auth-provider': { useAuth: () => ({ user: { id: '1' }, deleteAccount: async (...args) => calls.push(args) }) } };
const code = ts.transpileModule(fs.readFileSync('app/(tabs)/profile.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const mod = { exports: {} };
vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(name => mocks[name], mod, mod.exports);
function render() { index = 0; return mod.exports.default(); }
function walk(node, predicate) { if (!node || typeof node !== 'object') return null; if (predicate(node)) return node; for (const child of [].concat(node.props?.children ?? [])) { const found = walk(child, predicate); if (found) return found; } return null; }
function label(tree, text) { return walk(tree, n => n.props?.accessibilityLabel === text); }
function button(tree, text) { return walk(tree, n => n.props?.accessibilityRole === 'button' && n.props?.children?.props?.children === text); }
(async () => {
  button(render(), 'Hapus akun').props.onPress();
  let tree = render();
  button(tree, 'Hapus akun permanen').props.onPress();
  assert.equal(dialog, undefined);
  tree = render();
  assert.ok(walk(tree, n => n.props?.accessibilityRole === 'alert'));
  label(tree, 'Password saat ini untuk hapus akun').props.onChangeText('secret');
  label(tree, 'Ketik HAPUS untuk konfirmasi').props.onChangeText('HAPUS');
  tree = render(); button(tree, 'Hapus akun permanen').props.onPress();
  assert.ok(dialog); assert.deepEqual(calls, []); // cancelling never invokes callback
  dialog[3](); await Promise.resolve();
  assert.deepEqual(calls, [['secret', 'HAPUS']]);
  console.log('account deletion form validation and confirmation passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
