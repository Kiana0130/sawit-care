const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function harness() {
  let slots = [], index = 0, focusEffect, cleanup, id = 'a';
  const pending = [];
  const react = {
    useState(init) { const i = index++; if (!(i in slots)) slots[i] = init; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useRef(init) { const i = index++; return slots[i] ?? (slots[i] = { current: init }); },
    useCallback(fn) { return fn; }, useEffect() {},
  };
  const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
  const mocks = {
    react, 'react/jsx-runtime': jsx,
    'react-native': { ActivityIndicator: 'ActivityIndicator', Image: 'Image', Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View', StyleSheet: { create: x => x } },
    'expo-router': { router: {}, useLocalSearchParams: () => ({ id }), useFocusEffect: fn => { focusEffect = fn; } },
    '@/lib/api': { request() {} }, '@/lib/scan-api': {}, '@/lib/tree-rescan': {},
    '@/lib/tree-timeline': { loadTreeTimeline(_request, tree, page = 1) { return new Promise((resolve, reject) => pending.push({ tree, page, resolve, reject })); } },
  };
  const code = ts.transpileModule(fs.readFileSync('app/tree-timeline.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(name => { if (!(name in mocks)) throw Error(name); return mocks[name]; }, mod, mod.exports);
  function render() { index = 0; return mod.exports.default(); }
  function focus() { render(); cleanup = focusEffect(); }
  function blur() { cleanup(); }
  function button(node, label) { if (!node || typeof node !== 'object') return; const children = [node.props?.children].flat(Infinity); if (node.type === 'Pressable' && children.some(x => x?.props?.children === label)) return node; for (const child of children) { const found = button(child, label); if (found) return found; } }
  const page = (item, number = 1) => ({ items: [{ id: item }], page: number, page_size: 20, total: 40, has_more: true, next_cursor: `cursor-${item}` });
  return { render, focus, blur, pending, page, setId(value) { id = value; }, more() { button(render(), 'Muat lebih banyak').props.onPress(); }, button };
}
const flush = () => new Promise(setImmediate);

test('a stale page cannot append to another tree or clear its loading state', async () => {
  const h = harness(); h.focus(); h.pending.shift().resolve(h.page('a1')); await flush();
  h.more(); const stale = h.pending.shift(); assert.equal(stale.page, 'cursor-a1'); h.blur(); h.setId('b'); h.focus(); const current = h.pending.shift();
  current.resolve(h.page('b1')); await flush(); h.more(); const next = h.pending.shift(); assert.equal(next.page, 'cursor-b1');
  stale.resolve(h.page('a2', 2)); await flush();
  assert.equal(h.button(h.render(), 'Muat lebih banyak'), undefined, 'current page must remain loading');
  next.resolve(h.page('b2', 2)); await flush();
  const tree = h.render(); const cards = tree.props.children.flat(Infinity).filter(x => x?.props?.item).map(x => x.props.item.id);
  assert.deepEqual(cards, ['b1', 'b2']);
});

test('a rejected page after blur does not show an error on refocus', async () => {
  const h = harness(); h.focus(); h.pending.shift().resolve(h.page('a1')); await flush();
  h.more(); const stale = h.pending.shift(); h.blur(); h.focus(); h.pending.shift().resolve(h.page('fresh')); await flush();
  stale.reject(Error('old failure')); await flush();
  const children = h.render().props.children.flat(Infinity);
  assert.ok(!children.some(x => x?.props?.accessibilityRole === 'alert'));
});

test('repeated presses before rerender start only one page request', async () => {
  const h = harness(); h.focus(); h.pending.shift().resolve(h.page('a1')); await flush();
  const press = h.button(h.render(), 'Muat lebih banyak').props.onPress;
  press(); press(); assert.equal(h.pending.length, 1);
  h.pending.shift().resolve(h.page('a2', 2)); await flush();
});


test('timeline labels the loaded photos and offers all remaining photos', async () => {
  const h = harness(); h.focus(); h.pending.shift().resolve(h.page('a1')); await flush();
  let screen = h.render();
  let card = screen.props.children.flat(Infinity).find(x => x?.props?.item);
  assert.equal(card.props.number, 1);
  assert.ok(h.button(screen, 'Muat lebih banyak'));
  h.button(screen, 'Muat lebih banyak').props.onPress();
  h.pending.shift().resolve(h.page('a2', 2)); await flush();
  screen = h.render();
  assert.deepEqual(screen.props.children.flat(Infinity).filter(x => x?.props?.item).map(x => x.props.number), [1, 2]);
});


test('photo card displays its chronological number', () => {
  const h = harness();
  const code = fs.readFileSync('app/tree-timeline.tsx', 'utf8');
  assert.match(code, /Foto \{number\}/);
});
