const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('lib/api.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
(async () => {
  let access = 'old-access', refresh = 'old-refresh', marked = false, identity = 'old-user';
  const readStarted = deferred(), finishRead = deferred();
  const storage = {
    getAccessToken: async () => { readStarted.resolve(); await finishRead.promise; return access; },
    getRefreshToken: async () => refresh,
    clearTokens: async () => { access = refresh = null; },
    saveTokens: async (a, r) => { access = a; refresh = r; },
    markLogout: async () => { marked = true; }, clearLogoutMark: async () => { marked = false; },
  };
  const mod = { exports: {} };
  const fetch = async url => url.endsWith('/auth/logout') ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ detail: 'INVALID_CREDENTIALS' }), { status: 401 });
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require: n => n === '@/lib/auth-storage' ? storage : n === '@/lib/offline-identity' ? { offlineIdentity: { clear: async () => { identity = null; } } } : n === '@/lib/image-quality-errors' ? { serverImageQualityMessage: () => null } : { assertServerAuthorized() {}, setServerAuthorized() {} }, Headers, AbortController, setTimeout, clearTimeout, process, FormData, fetch });
  const logout = mod.exports.logout();
  await readStarted.promise;
  const login = mod.exports.login('new@example.com', 'wrong').catch(e => e);
  finishRead.resolve();
  await logout;
  assert.equal((await login).status, 401);
  assert.equal(access, null, 'failed concurrent login must not preserve logged-out access token');
  assert.equal(refresh, null);
  assert.equal(identity, null);
  assert.equal(marked, true);
  console.log('logout concurrent failed login clears old session');
})().catch(e => { console.error(e); process.exitCode = 1; });
