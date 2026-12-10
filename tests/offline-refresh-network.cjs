const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('lib/api.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
let cleared = 0;
const storage = { getAccessToken: async () => 'access', getRefreshToken: async () => 'refresh', clearTokens: async () => { cleared++; }, saveTokens: async () => {} };
const moduleObject = { exports: {} };
const context = { module: moduleObject, exports: moduleObject.exports, require: name => name === '@/lib/network-authorization' ? { setServerAuthorized() {}, assertServerAuthorized() {} } : storage, Headers, AbortController, setTimeout, clearTimeout, process, FormData, fetch: async url => {
  if (url.endsWith('/auth/refresh')) throw new TypeError('network unavailable');
  return new Response(JSON.stringify({ detail: 'expired' }), { status: 401 });
} };
vm.runInNewContext(source, context);
(async () => {
  await assert.rejects(moduleObject.exports.request('/users/me'), e => e.status === 0 && e.code === 'NETWORK_ERROR');
  assert.equal(cleared, 0);
  console.log('refresh network failure preserves session');
})().catch(error => { console.error(error); process.exitCode = 1; });
