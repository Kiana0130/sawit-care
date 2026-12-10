const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function submit(email, password) {
  const messages = [];
  const calls = [];
  const initial = [email, password, false, false];
  const mocks = {
    react: { useState: () => [initial.shift(), () => {}] },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    'react-native': { ActivityIndicator: 'ActivityIndicator', KeyboardAvoidingView: 'KeyboardAvoidingView', Platform: { OS: 'web' }, Pressable: 'Pressable', StyleSheet: { create: x => x }, Text: 'Text', TextInput: 'TextInput', View: 'View' },
    'expo-router': { Link: 'Link', useLocalSearchParams: () => ({}) },
    'expo-symbols': { SymbolView: 'SymbolView' },
    '@/lib/api': { getApiErrorMessage: () => '' },
    '@/lib/feedback': { showMessage: (...args) => messages.push(args) },
    '@/providers/auth-provider': { useAuth: () => ({ login: (...args) => { calls.push(args); return Promise.resolve(); } }) },
  };
  const code = ts.transpile(fs.readFileSync('app/login.tsx', 'utf8'), { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX });
  const mod = { exports: {} };
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(name => { if (!(name in mocks)) return require(name); return mocks[name]; }, mod, mod.exports);
  function find(node) {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'Pressable' && node.props.onPress && node.props.disabled !== undefined) return node;
    return [].concat(node.props?.children ?? []).map(find).find(Boolean);
  }
  find(mod.exports.default()).props.onPress();
  return { messages, calls };
}

for (const [email, password] of [[' ', 'password'], ['user@example.com', ''], ['invalid-email', 'password'], ['user @example.com', 'password']]) {
  const result = submit(email, password);
  assert.equal(result.calls.length, 0, `invalid credentials submitted: ${email}`);
  assert.ok(result.messages.length, 'validation message expected');
}
assert.deepEqual(submit(' user@example.com ', 'password').calls, [['user@example.com', 'password']]);
console.log('login input validation: passed');
