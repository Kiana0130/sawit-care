const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const coreMod = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/offline-identity-core.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { module: coreMod, exports: coreMod.exports });
function load(platform) {
  const values = new Map();
  const mocks = {
    'react-native': { Platform: { OS: platform } },
    'expo-secure-store': { getItemAsync: async k => values.get(k) ?? null, setItemAsync: async (k,v) => values.set(k,v), deleteItemAsync: async k => values.delete(k) },
    'expo-crypto': { CryptoDigestAlgorithm: { SHA256: 'SHA256' }, digestStringAsync: async (_, token) => require('node:crypto').createHash('sha256').update(token).digest('hex') },
    './offline-identity-core': coreMod.exports,
  };
  const mod = { exports: {} };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/offline-identity.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { module: mod, exports: mod.exports, require: name => mocks[name] });
  return { identity: mod.exports.offlineIdentity, values };
}
(async () => {
  const user = { id: '1', name: 'User', email: 'u@example.test', plan: 'free', subscription_end_date: null };
  const native = load('android');
  await native.identity.save(user, 'secret-token');
  assert.equal((await native.identity.restore('secret-token')).id, '1');
  assert.equal(JSON.stringify([...native.values.values()]).includes('secret-token'), false);
  await native.identity.clear();
  assert.equal(await native.identity.restore('secret-token'), null);
  const web = load('web');
  await web.identity.save(user, 'secret-token');
  assert.equal(await web.identity.restore('secret-token'), null);
  assert.equal(web.values.size, 0);
  console.log('native secure identity storage and web fail-closed verified');
})().catch(error => { console.error(error); process.exitCode = 1; });
