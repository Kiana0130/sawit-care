const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript');
function load(path, requireFn) {
  const mod = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(requireFn, mod, mod.exports);
  return mod.exports;
}
const gate = load('lib/network-authorization.ts', () => {});
const api = load('lib/api.ts', name => name === '@/lib/network-authorization' ? gate : { getAccessToken: async () => 'access' });
const original = global.fetch;
let calls = 0;
global.fetch = async () => { calls++; throw new TypeError('network down'); };
(async () => {
  gate.setServerAuthorized(true);
  await assert.rejects(api.requestResponse('/trees'));
  await assert.rejects(api.requestResponse('/trees', { method: 'POST' }), /offline/i);
  assert.equal(calls, 1, 'mutation must not be dispatched after connection loss');
  console.log('network loss closes mutation gate');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { global.fetch = original; });
