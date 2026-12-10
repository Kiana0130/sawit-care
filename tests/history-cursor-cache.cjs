const assert = require('node:assert/strict');
global.setInterval = () => 0; global.clearInterval = () => {};
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const states = []; let index = 0, focused, offline = false, user = 'alice', destination;
const react = {
  useState(initial) { const i = index++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; },
  useRef(initial) { const i = index++; if (!(i in states)) states[i] = { current: initial }; return states[i]; },
  useCallback(fn, deps) { const i = index++; if (!states[i] || deps.some((v, j) => v !== states[i].deps[j])) states[i] = { fn, deps }; return states[i].fn; },
};
const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
const source = ts.transpileModule(fs.readFileSync('app/(tabs)/history.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const mod = { exports: {} }, cache = new Map(), responses = [], calls = [];
const key = (u, r) => JSON.stringify([u, r]);
const result = data => ({ data, source: 'cache', cachedAt: '2026-01-01T00:00:00Z' });
vm.runInThisContext('(function(require,module,exports){' + source + '\n})')(name => ({
  react, 'react/jsx-runtime': jsx, 'react-native': { StyleSheet: { create: x => x } },
  'expo-router': { useFocusEffect: fn => { if (focused !== fn) { focused?.cleanup?.(); focused = fn; focused.cleanup = fn(); } }, router: { push: v => { destination = v; } } },
  'expo-symbols': {}, '@/lib/feedback': {}, '@/components/history-thumbnail': { HistoryThumbnail: 'HistoryThumbnail' },
  '@/providers/auth-provider': { useAuth: () => ({ user: { id: user }, offline }) },
  '@/components/report-date-picker': { DatePicker: 'DatePicker' }, '@/lib/report-dates': { isValidReportRange: () => true }, '@/lib/offline-history-window': { visibleCachedScan: () => true }, '@/lib/offline-cache': { cacheTimeWita: () => 'time' },
  '@/lib/offline-storage': { readCache: {
    load: async (u, r, fetch) => { try { const data = await fetch(); cache.set(key(u,r), data); return { data, source: 'network' }; } catch (e) { if (e.status === 0 && cache.has(key(u,r))) return result(cache.get(key(u,r))); throw e; } },
    read: async (u,r) => cache.has(key(u,r)) ? result(cache.get(key(u,r))) : null,
  } },
  '@/lib/scan-api': { getScanHistory: (...args) => { calls.push(args); return new Promise((resolve,reject) => responses.push({resolve,reject})); }, ScanApiError: class extends Error {} },
})[name], mod, mod.exports);
const render = () => { index = 0; return mod.exports.default(); };
const nodes = n => !n || typeof n !== 'object' ? [] : [n, ...Object.values(n.props || {}).flatMap(v => Array.isArray(v) ? v.flatMap(nodes) : nodes(v))];
const button = (t,label) => nodes(t).find(n => n.props?.accessibilityLabel === label);
const tick = () => new Promise(r => setImmediate(r));
const page = (id, n, cursor, more = true) => ({items:[{id,status:'pending',scanned_at:'2026-01-01T00:00:00Z'}],page:n,has_more:more,next_cursor:cursor});
(async () => {
  render(); responses.shift().resolve(page('first',1,'old')); await tick();
  button(render(),'Halaman berikutnya').props.onPress(); responses.shift().resolve(page('old-second',2,null,false)); await tick();
  button(render(),'Halaman sebelumnya').props.onPress(); responses.shift().resolve(page('new-first',1,'new')); await tick();
  button(render(),'Halaman berikutnya').props.onPress(); responses.shift().reject({status:0}); await tick();
  let tree = render(); assert.equal(tree.props.children[1].props.data.length, 0, 'new boundary must not return old cached page');
  // A legacy server may return has_more without a cursor. Offset pages cannot
  // safely be reused from cache after the first page changes.
  const retry = nodes(tree).find(n => n.props?.children === 'Coba lagi');
  nodes(tree).find(n => n.props?.children === retry).props.onPress(); responses.shift().resolve(page('new-second',2,null,false)); await tick();
  button(render(),'Halaman sebelumnya').props.onPress(); responses.shift().resolve(page('legacy-first',1,null,true)); await tick();
  cache.set(key('alice','history:all:2'), page('stale-legacy',2,null,false));
  button(render(),'Halaman berikutnya').props.onPress(); responses.shift().reject({status:0}); await tick();
  tree = render(); assert.equal(tree.props.children[1].props.data.length, 0, 'legacy offset page must fail closed rather than use stale cache');
  // Returning to the old boundary must recover the matching cached page only.
  const retryLegacy = nodes(tree).find(n => n.props?.children === 'Coba lagi');
  nodes(tree).find(n => n.props?.children === retryLegacy).props.onPress(); responses.shift().resolve(page('legacy-second',2,null,false)); await tick();
  button(render(),'Halaman sebelumnya').props.onPress(); responses.shift().resolve(page('first',1,'old')); await tick();
  button(render(),'Halaman berikutnya').props.onPress(); responses.shift().reject({status:0}); await tick();
  tree = render(); assert.equal(tree.props.children[1].props.data[0].id, 'old-second');
  const card = tree.props.children[1].props.renderItem({item: tree.props.children[1].props.data[0]});
  assert.equal(card.props.children[1].props.disabled, true, 'cached result is read-only');
  card.props.children[0].props.onPress(); assert.match(destination.params.cacheResource, /:cursor:old$/); assert.equal(destination.params.cacheOnly, '1');
  user = 'bob'; render(); responses.shift().reject({status:0}); await tick();
  assert.equal(render().props.children[1].props.data.length, 0, 'other account cannot read cached data');
  console.log('history cursor cache passed');
})().catch(e => { console.error(e); process.exitCode = 1; });