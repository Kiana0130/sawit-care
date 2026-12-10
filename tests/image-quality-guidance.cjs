const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

test('scan and rescan show close-up capture guidance and provisional limits', () => {
  const code = ts.transpileModule(fs.readFileSync('app/(tabs)/scan.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
  const mocks = {
    'react/jsx-runtime': jsx,
    react: { useState: initial => [initial, () => {}], useRef: initial => ({ current: initial }), useEffect: () => {} },
    'react-native': { StyleSheet: { create: x => x }, View: 'View', Text: 'Text', Pressable: 'Pressable', Image: 'Image', ActivityIndicator: 'ActivityIndicator', ScrollView: 'ScrollView' },
    'expo-router': {}, 'expo-image-picker': {}, 'expo-symbols': {}, 'expo-crypto': {},
    '@/lib/feedback': {}, '@/lib/api': {}, '@/lib/tree-rescan': {}, '@/lib/scan-api': {}, '@/lib/pending-scan-storage': {},
    '@/providers/auth-provider': { useAuth: () => ({ user: { id: 'user' } }) },
  };
  const module = { exports: {} };
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(name => { if (!(name in mocks)) throw Error(name); return mocks[name]; }, module, module.exports);
  const text = node => typeof node === 'string' ? node : node && typeof node === 'object' ? [node.props?.children].flat(Infinity).map(text).join(' ') : '';
  for (const props of [{}, { treeId: 'tree' }]) {
    const visible = text(module.exports.default(props));
    assert.match(visible, /bagian.*daun/i);
    assert.match(visible, /bukan.*pohon.*pelepah/i);
    assert.match(visible, /fokus/i);
    assert.match(visible, /cahaya/i);
    assert.match(visible, /buram/i);
    assert.match(visible, /belum.*terkalibrasi/i);
    assert.match(visible, /foto.*baik.*ditolak/i);
    assert.match(visible, /tidak.*memastikan.*daun/i);
  }
});
