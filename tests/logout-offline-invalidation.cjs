const assert = require('node:assert/strict'); const fs = require('node:fs'); const vm = require('node:vm'); const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('lib/api.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
async function scenario(failIdentity, failTokens, failRead = false) {
  let token = 'old', identity = 'old', fetches = 0, identityAttempts = 0, tokenAttempts = 0;
  const storage = { getAccessToken: async () => { if (failRead) throw Error('read'); return token; }, getRefreshToken: async () => token, clearTokens: async () => { tokenAttempts++; if (failTokens) throw Error('tokens'); token = null; } };
  storage.markLogout = async () => {};
  const offlineIdentity = { clear: async () => { identityAttempts++; if (failIdentity) throw Error('identity'); identity = null; } };
  const mod = { exports: {} }; vm.runInNewContext(source, { module: mod, exports: mod.exports, require: n => n === '@/lib/auth-storage' ? storage : n === '@/lib/offline-identity' ? { offlineIdentity } : { assertServerAuthorized() {}, setServerAuthorized() {} }, Headers, AbortController, setTimeout, clearTimeout, process, FormData, fetch: async () => { fetches++; return new Response(null, { status: 204 }); } });
  await assert.rejects(mod.exports.logout(false));
  assert.equal(fetches, 0); assert.equal(identityAttempts, 1); assert.equal(tokenAttempts, 1);
  if (!failTokens) assert.equal(token, null); if (!failIdentity) assert.equal(identity, null);
}
(async () => { await scenario(false, false); await scenario(true, false); await scenario(false, true); await scenario(false, false, true); console.log('offline invalidation passed'); })().catch(e => { console.error(e); process.exitCode = 1; });