const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('lib/api.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
let cleared = 0;
const storage = { getAccessToken: async () => 'access', getRefreshToken: async () => 'refresh', clearTokens: async () => { cleared++; }, saveTokens: async () => {} };
const mod = { exports: {} };
const quality = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/image-quality-errors.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { module: quality, exports: quality.exports });
const dependencies = {
  '@/lib/auth-storage': storage,
  '@/lib/network-authorization': { assertServerAuthorized() {}, setServerAuthorized() {} },
  '@/lib/offline-identity': {},
  '@/lib/image-quality-errors': quality.exports,
};
vm.runInNewContext(source, { module: mod, exports: mod.exports, require: name => { if (!(name in dependencies)) throw Error(`Unexpected dependency: ${name}`); return dependencies[name]; }, Headers, Response, AbortController, setTimeout, clearTimeout, process, FormData, fetch: async url => new Response('{}', { status: url.endsWith('/auth/refresh') ? 503 : 401 }) });
(async () => {
  await assert.rejects(mod.exports.request('/users/me'), e => e.status === 503);
  assert.equal(cleared, 0);
  console.log('refresh server failure preserves tokens');
})().catch(error => { console.error(error); process.exitCode = 1; });
