const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const code = ts.transpileModule(fs.readFileSync('lib/offline-storage.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
async function check(platform) {
  const records = new Map();
  global.localStorage = { get length() { return records.size; }, key: i => [...records.keys()][i] ?? null, getItem: k => records.get(k) ?? null, setItem: (k,v) => records.set(k,v), removeItem: k => records.delete(k) };
  let failDelete = false;
  class File { constructor(_dir, name) { this.name = name; } get exists() { return records.has(this.name); } async text() { return records.get(this.name); } create() {} async write(v) { await new Promise(resolve => setTimeout(resolve, 10)); records.set(this.name, v); } delete() { if (failDelete) throw new Error('file deletion failed'); records.delete(this.name); } }
  const cacheDir = { list: () => [...records.keys()].map(k => new File(null, k)) };
  const mod = { exports: {} };
  const { createReadCache } = await import('../lib/offline-cache.ts');
  const crypto = require('node:crypto');
  class Key { constructor(bytes) { this.bytes = bytes; } static async generate() { return new Key(crypto.randomBytes(32)); } static async import(s) { return new Key(Buffer.from(s, 'base64')); } async encoded() { return this.bytes.toString('base64'); } }
  const aes = { AESEncryptionKey: Key, CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (_a,s) => crypto.createHash('sha256').update(s).digest('hex'), AESSealedData: { fromCombined: s => Buffer.from(s, 'base64') }, aesEncryptAsync: async (data,k) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm',k.bytes,iv); const sealed = Buffer.concat([iv,c.update(data),c.final(),c.getAuthTag()]); return { combined: async () => sealed.toString('base64') }; }, aesDecryptAsync: async (data,k) => { const d = crypto.createDecipheriv('aes-256-gcm',k.bytes,data.subarray(0,12)); d.setAuthTag(data.subarray(-16)); return Buffer.concat([d.update(data.subarray(12,-16)),d.final()]); } };
  const keys = new Map();
  const secure = { getItemAsync: async k => keys.get(k) ?? null, setItemAsync: async (k,v) => keys.set(k,v), deleteItemAsync: async k => keys.delete(k) };
  const mocks = { 'expo-file-system': { File, Paths: { cache: cacheDir } }, 'react-native': { Platform: { OS: platform } }, 'expo-crypto': aes, 'expo-secure-store': secure, './offline-cache': { createReadCache } };
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(name => mocks[name], mod, mod.exports);
  const cache = mod.exports.readCache;
  await cache.load('alice', 'history:1:all', async () => 1);
  await cache.load('alice', 'dashboard', async () => 2);
  await cache.load('bob', 'history:1:all', async () => 3);
  await cache.clearUser('alice');
  if (platform === 'web') {
    assert.equal(records.size, 0);
    await assert.rejects(cache.load('bob', 'history:1:all', async () => { throw { status: 0 }; }));
  } else {
    assert.equal(records.size, 1);
    assert.equal((await cache.load('bob', 'history:1:all', async () => { throw { status: 0 }; })).data, 3);
    failDelete = true;
    await assert.rejects(cache.clearUser('bob'), /file deletion failed/);
    assert.equal(keys.size, 0);
    assert.equal(records.size, 1);
    failDelete = false;
    await cache.load('charlie', 'dashboard', async () => 4);
    records.set('sawit-read-v1-legacy', 'plaintext');
    failDelete = true;
    await assert.rejects(cache.clearUser('charlie'), /file deletion failed/);
    assert.equal(keys.size, 0);
  }
}
(async () => { await check('web'); await check('ios'); console.log('storage cleanup web/native passed'); })().catch(e => { console.error(e); process.exitCode = 1; });
