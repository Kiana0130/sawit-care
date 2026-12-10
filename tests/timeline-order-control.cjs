const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

test('timeline lets users switch to newest first and discards the old request', async () => {
  let slots = [], index = 0, focusEffect, cleanup;
  const pending = [];
  const react = {
    useState(init) { const i = index++; if (!(i in slots)) slots[i] = init; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useRef(init) { const i = index++; return slots[i] ?? (slots[i] = { current: init }); },
    useCallback(fn) { return fn; }, useEffect() {},
  };
  const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
  const mocks = { react, 'react/jsx-runtime': jsx,
    'react-native': { ActivityIndicator: 'ActivityIndicator', Image: 'Image', Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View', StyleSheet: { create: x => x } },
    'expo-router': { router: {}, useLocalSearchParams: () => ({ id: 'tree' }), useFocusEffect: fn => { focusEffect = fn; } },
    '@/lib/api': { request() {} }, '@/lib/scan-api': {}, '@/lib/tree-rescan': {},
    '@/lib/tree-timeline': { loadTreeTimeline(_request, tree, cursor, order) { return new Promise(resolve => pending.push({ tree, cursor, order, resolve })); } },
  };
  const code = ts.transpileModule(fs.readFileSync('app/tree-timeline.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} }; vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(name => mocks[name], mod, mod.exports);
  function render() { index = 0; return mod.exports.default(); }
  function button(node, label) { if (!node || typeof node !== 'object') return; const children = [node.props?.children].flat(Infinity); if (node.type === 'Pressable' && children.some(x => x?.props?.children === label)) return node; for (const child of children) { const found = button(child, label); if (found) return found; } }
  render(); cleanup = focusEffect(); const old = pending.shift();
  const newest = button(render(), 'Terbaru dahulu'); assert.ok(newest); newest.props.onPress();
  cleanup(); render(); cleanup = focusEffect(); const fresh = pending.shift(); assert.equal(fresh.order, 'newest');
  const page = id => ({ items: [{ id }], page: 1, page_size: 20, total: 1, has_more: false, next_cursor: null });
  fresh.resolve(page('new')); await new Promise(setImmediate); old.resolve(page('old')); await new Promise(setImmediate);
  const cards = render().props.children.flat(Infinity).filter(x => x?.props?.item).map(x => x.props.item.id);
  assert.deepEqual(cards, ['new']); cleanup();
});
