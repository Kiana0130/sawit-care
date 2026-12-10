const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('app/(tabs)/profile.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
let user;
const native = { Platform: { OS: 'web' }, StyleSheet: { create: s => s }, Pressable: 'Pressable', Text: 'Text', View: 'View', ScrollView: 'ScrollView', KeyboardAvoidingView: 'KeyboardAvoidingView', TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator' };
const mocks = { react: { useState: initial => [initial, () => {}] }, 'react-native': native, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) }, 'expo-symbols': { SymbolView: 'SymbolView' }, 'expo-router': { router: {} }, '@/lib/api': {}, '@/lib/feedback': {}, '@/lib/profile-validation': {}, '@/providers/auth-provider': { useAuth: () => ({ user }) } };
const mod = { exports: {} };
vm.runInThisContext('(function(require,module,exports){' + source + '\n})')(name => mocks[name], mod, mod.exports);
function texts(node) { if (node == null || typeof node === 'boolean') return []; if (typeof node === 'string' || typeof node === 'number') return [String(node)]; if (Array.isArray(node)) return node.flatMap(texts); return texts(node.props?.children); }
user = { id: '1', name: 'A', email: 'a@b.test', plan: 'pro', subscription_end_date: '2026-01-01T16:30:00Z' };
assert.match(texts(mod.exports.default()).join(' '), /2 Januari 2026.*00[.:]30 WITA/);
user = { ...user, plan: 'free', subscription_end_date: null };
assert.doesNotMatch(texts(mod.exports.default()).join(' '), /berakhir|kedaluwarsa/i);
console.log('profile expiry rendering verified');
