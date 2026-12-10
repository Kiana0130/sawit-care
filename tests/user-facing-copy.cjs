const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(path, mocks) {
  const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(name => mocks[name] ?? {}, mod, mod.exports);
  return mod.exports;
}
test('connection and photo service errors give actionable non-technical guidance', () => {
  const api = load('lib/api.ts', {});
  for (const code of ['NETWORK_ERROR', 'REQUEST_TIMEOUT', 'IMAGE_VALIDATION_UNAVAILABLE']) {
    const message = api.getApiErrorMessage(new api.ApiError(0, code, code), '');
    assert.doesNotMatch(message, /backend|firewall|alamat API|server API/i);
    assert.match(message, /coba lagi/i);
  }
});

function renderedText(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  return [node.props?.children].flat(Infinity).map(renderedText).join(' ');
}
const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
const native = { StyleSheet: { create: x => x }, View: 'View', Text: 'Text', Pressable: 'Pressable', ScrollView: 'ScrollView', ActivityIndicator: 'ActivityIndicator' };
test('payment screen clearly describes simulation without claiming unavailable features', () => {
  const react = { useState: initial => [initial, () => {}], useRef: initial => ({ current: initial }), useEffect: () => {}, useCallback: fn => fn };
  const payments = { createPaymentClient: () => ({}), createAttemptManager: () => ({}) };
  const screen = load('app/payments.tsx', { react, 'react/jsx-runtime': jsx, 'react-native': native, '@/lib/payments': payments, '@/providers/auth-provider': { useAuth: () => ({ user: null }) } }).default();
  const text = renderedText(screen);
  assert.match(text, /simulasi/i);
  assert.match(text, /tidak ada pembayaran nyata/i);
  assert.match(text, /jangan gunakan rekening bank, kartu, atau dompet digital asli/i);
  assert.doesNotMatch(text, /masih dalam pengembangan/i);
});
test('pending result explains no AI diagnosis without dataset jargon', () => {
  const screen = load('app/result.tsx', { 'react/jsx-runtime': jsx, 'react-native': native }).default();
  const text = renderedText(screen);
  assert.match(text, /AI belum tersedia/i);
  assert.match(text, /belum ada diagnosis/i);
  assert.doesNotMatch(text, /dataset/i);
});
