const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('app/(tabs)/profile.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const validation = ts.transpileModule(fs.readFileSync('lib/profile-validation.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const validationMod = { exports: {} };
vm.runInThisContext('(function(require,module,exports){' + validation + '\n})')(() => ({}), validationMod, validationMod.exports);
let states = [], cursor = 0, saved;
const user = { name: 'Budi', email: 'budi@example.com', plan: 'free' };
const native = { Platform: { OS: 'web' }, StyleSheet: { create: s => s }, Pressable: 'Pressable', Text: 'Text', View: 'View', ScrollView: 'ScrollView', KeyboardAvoidingView: 'KeyboardAvoidingView', TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator' };
const mocks = { react: { useState: initial => { const i = cursor++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; } }, 'react-native': native, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) }, 'expo-symbols': { SymbolView: 'SymbolView' }, 'expo-router': { router: {} }, '@/lib/api': {}, '@/lib/feedback': {}, '@/lib/profile-validation': validationMod.exports, '@/providers/auth-provider': { useAuth: () => ({ user, updateProfile: async (...args) => { saved = args; } }) } };
const mod = { exports: {} };
vm.runInThisContext('(function(require,module,exports){' + source + '\n})')(name => mocks[name], mod, mod.exports);
function flatten(node) { if (node == null || typeof node === 'boolean') return []; if (Array.isArray(node)) return node.flatMap(flatten); if (typeof node !== 'object') return [node]; if (typeof node.type === 'function') return flatten(node.type(node.props)); return [node, ...flatten(node.props?.children)]; }
function render() { cursor = 0; return flatten(mod.exports.default()); }
function byLabel(nodes, label) { return nodes.find(n => n?.props?.accessibilityLabel === label); }
(async () => {
  let nodes = render();
  const emailAction = byLabel(nodes, 'Edit Email');
  assert.ok(!emailAction || emailAction.props.disabled, 'email row must not offer an enabled edit action');
  assert.match(nodes.filter(n => typeof n === 'string').join(' '), /perubahan email.*belum tersedia/i);
  byLabel(nodes, 'Edit Nama lengkap').props.onPress();
  nodes = render();
  const emailInput = byLabel(nodes, 'Email');
  assert.ok(!emailInput || emailInput.props.editable === false, 'email must not be editable in profile form');
  byLabel(nodes, 'Nama lengkap').props.onChangeText('Nama Baru');
  nodes = render();
  const save = nodes.find(n => n?.type === 'Pressable' && flatten(n.props.children).includes('Simpan perubahan'));
  await save.props.onPress();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(saved, ['Nama Baru', 'budi@example.com']);
  console.log('profile email unavailable; name edit still saves');
})().catch(error => { console.error(error); process.exitCode = 1; });
