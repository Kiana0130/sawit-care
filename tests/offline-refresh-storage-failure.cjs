const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('lib/api.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;

(async () => {
  const storageFailure = new Error('identity storage unavailable');
  const storage = { getAccessToken: async () => 'access', getRefreshToken: async () => 'refresh', clearTokens: async () => {}, saveTokens: async () => {} };
  const identity = { restore: async () => null, clear: async () => { throw storageFailure; }, save: async () => {} };
  const mod = { exports: {} };
  const fetch = async url => url.endsWith('/auth/refresh')
    ? new Response(JSON.stringify({ access_token: 'new', refresh_token: 'new' }), { status: 200 })
    : new Response('{}', { status: 401 });
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require: n => n === '@/lib/auth-storage' ? storage : n === '@/lib/offline-identity' ? { offlineIdentity: identity } : { assertServerAuthorized() {}, setServerAuthorized() {} }, Headers, AbortController, setTimeout, clearTimeout, process, FormData, fetch });
  await assert.rejects(mod.exports.getProfile(), error => error === storageFailure, 'a local storage failure after a successful refresh must not be reported as a network outage');
  console.log('refresh storage failure is not a network error');
})().catch(error => { console.error(error); process.exitCode = 1; });
