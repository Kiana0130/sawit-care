const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('app/(tabs)/profile.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const messages = [];
const react = { useState: initial => [initial, () => {}] };
const native = { Platform: { OS: 'web' }, StyleSheet: { create: s => s }, Pressable: 'Pressable', Text: 'Text', View: 'View', ScrollView: 'ScrollView', KeyboardAvoidingView: 'KeyboardAvoidingView', TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator' };
const mocks = { react, 'react-native': native, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) }, 'expo-symbols': { SymbolView: 'SymbolView' }, 'expo-router': { router: { push() {} } }, '@/lib/api': {}, '@/lib/feedback': { showConfirm: (_a, _b, _c, confirm) => confirm(), showMessage: (...args) => messages.push(args) }, '@/lib/profile-validation': {}, '@/providers/auth-provider': { useAuth: () => ({ user: { id: 'u' }, logout: async () => { throw Error('secure storage failed'); } }) } };
const mod = { exports: {} };
vm.runInThisContext('(function(require,module,exports){' + source + '\n})')(name => mocks[name], mod, mod.exports);
function find(node) { if (!node || typeof node !== 'object') return null; if (node.type === 'Pressable' && node.props.children?.props?.children === 'Keluar dari akun') return node; for (const child of [node.props?.children].flat(Infinity)) { const found = find(child); if (found) return found; } return null; }
(async () => { const button = find(mod.exports.default()); assert.ok(button, 'logout control rendered'); button.props.onPress(); await new Promise(resolve => setImmediate(resolve)); assert.equal(messages.length, 1, 'logout failure must be visible after routing'); assert.match(messages[0][1], /muncul kembali.*(?:mulai ulang|restart)/i); console.log('logout UI failure reported'); })().catch(error => { console.error(error); process.exitCode = 1; });
