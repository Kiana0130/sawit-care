const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('lib/api.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function scenario(action, rejected = false) {
  let access = 'old-access', refresh = 'old-refresh';
  const started = deferred(), response = deferred();
  const storage = {
    markLogout: async () => {}, clearLogoutMark: async () => {},
    getAccessToken: async () => access, getRefreshToken: async () => refresh,
    saveTokens: async (a, r) => { access = a; refresh = r; },
    clearTokens: async () => { access = null; refresh = null; },
  };
  const moduleObject = { exports: {} };
  const fetch = async url => {
    if (url.endsWith('/auth/refresh')) { started.resolve(); return response.promise; }
    if (url.endsWith('/auth/logout')) return new Response(null, { status: 204 });
    if (url.endsWith('/auth/login')) return new Response(JSON.stringify({ user: { id: 'new-user' }, tokens: { access_token: 'new-access', refresh_token: 'new-refresh' } }), { status: 200 });
    return new Response(JSON.stringify({ detail: 'expired' }), { status: 401 });
  };
  vm.runInNewContext(source, { module: moduleObject, exports: moduleObject.exports, require: name => name === '@/lib/auth-storage' ? storage : name === '@/lib/offline-identity' ? { offlineIdentity: { restore: async () => null, clear: async () => {}, save: async () => {} } } : { assertServerAuthorized() {}, setServerAuthorized() {} }, Headers, AbortController, setTimeout, clearTimeout, process, FormData, fetch });
  const api = moduleObject.exports;
  const pending = api.getProfile().catch(() => {});
  await started.promise;
  if (action === 'logout') await api.logout();
  else await api.login('new@example.com', 'password');
  response.resolve(rejected ? new Response(JSON.stringify({ detail: 'UNAUTHENTICATED' }), { status: 401 }) : new Response(JSON.stringify({ access_token: 'rotated-old-access', refresh_token: 'rotated-old-refresh' }), { status: 200 }));
  await pending;
  assert.equal(refresh, action === 'logout' ? null : 'new-refresh', `stale refresh must not overwrite ${action}`);
}
(async () => { let failed = false; for (const action of ['logout', 'login']) for (const rejected of [false, true]) { try { await scenario(action, rejected); console.log(`PASS ${action} refresh-${rejected ? '401' : 'success'}`); } catch (error) { failed = true; console.error(error); } } if (failed) process.exitCode = 1; })();
