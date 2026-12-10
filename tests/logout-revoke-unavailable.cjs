const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm'); const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('lib/api.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
async function run(online) {
  let marked = false, cleared = false;
  const storage = { getAccessToken: async () => 'access', markLogout: async () => { marked = true; }, clearTokens: async () => { cleared = true; } };
  const mod = { exports: {} };
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require: n => n === '@/lib/auth-storage' ? storage : n === '@/lib/offline-identity' ? { offlineIdentity: { clear: async () => {} } } : { assertServerAuthorized() {}, setServerAuthorized() {} }, Headers, AbortController, setTimeout, clearTimeout, process, FormData, fetch: async () => { throw Error('offline'); } });
  await assert.rejects(mod.exports.logout(online), 'unconfirmed server revocation must be reported');
  assert.equal(marked, true); assert.equal(cleared, true);
}
(async () => { await run(false); await run(true); console.log('unconfirmed revocation reported after local cleanup'); })().catch(e => { console.error(e); process.exitCode = 1; });
