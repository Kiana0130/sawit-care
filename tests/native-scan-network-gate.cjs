const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript');
function load(path, requireFn) {
  const mod = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(requireFn, mod, mod.exports);
  return mod.exports;
}
function setup(upload) {
  const gate = load('lib/network-authorization.ts', () => {});
  const storage = { getAccessToken: async () => 'token', getRefreshToken: async () => null, markLogout: async () => {}, clearTokens: async () => {} };
  const api = load('lib/api.ts', name => name === '@/lib/network-authorization' ? gate : name === '@/lib/offline-identity' ? { offlineIdentity: { clear: async () => {} } } : storage);
  let uploads = 0, releases = 0;
  class File { upload() { uploads++; return upload(); } }
  const mocks = {
    'react-native': { Platform: { OS: 'android' } },
    'expo-crypto': { randomUUID: () => 'id' },
    'expo-file-system': { File, UploadType: { MULTIPART: 1 } },
    '@/lib/scan-image': { prepareScanImage: async () => ({ uri: 'image', mimeType: 'image/jpeg', release: () => releases++ }) },
    '@/lib/image-quality': { validateScanImage: async () => ({ reason: 'ok' }) },
    '@/lib/network-authorization': gate, '@/lib/api': api,
  };
  const scan = load('lib/scan-api.ts', name => mocks[name]);
  gate.setServerAuthorized(true);
  return { api, gate, scan, counts: () => ({ uploads, releases }) };
}
test('native transport loss closes gate and blocks subsequent mutations', async () => {
  const ctx = setup(async () => { throw new TypeError('network down'); });
  await assert.rejects(ctx.scan.submitScan('image'), { status: 0, code: 'NETWORK_ERROR' });
  await assert.rejects(ctx.api.request('/trees', { method: 'POST' }), /offline/i);
  await assert.rejects(ctx.scan.submitScan('image'), /offline/i);
  assert.deepEqual(ctx.counts(), { uploads: 1, releases: 1 });
});
test('native upload timeout closes the gate', async () => {
  const ctx = setup(async () => { const error = new Error('aborted'); error.name = 'AbortError'; throw error; });
  await assert.rejects(ctx.scan.submitScan('image'), { status: 0, code: 'REQUEST_TIMEOUT' });
  assert.throws(() => ctx.gate.assertServerAuthorized(), /offline/i);
});
test('repeated 401 closes the gate after the retry', async () => {
  const ctx = setup(async () => ({ status: 401, body: '{}' }));
  const original = global.fetch;
  global.fetch = async () => new Response('{}', { status: 200 });
  try {
    await assert.rejects(ctx.scan.submitScan('image'), { status: 401 });
    assert.throws(() => ctx.gate.assertServerAuthorized(), /offline/i);
    assert.equal(ctx.counts().uploads, 2);
  } finally { global.fetch = original; }
});
test('HTTP server error does not close authorization gate', async () => {
  const ctx = setup(async () => ({ status: 500, body: '{}' }));
  await assert.rejects(ctx.scan.submitScan('image'), { status: 500 });
  assert.doesNotThrow(() => ctx.gate.assertServerAuthorized());
  assert.deepEqual(ctx.counts(), { uploads: 1, releases: 1 });
});
test('stale upload failure cannot revoke a newer session', async () => {
  let rejectUpload, started;
  const ready = new Promise(resolve => { started = resolve; });
  const ctx = setup(() => new Promise((_, reject) => { rejectUpload = reject; started(); }));
  const pending = ctx.scan.submitScan('image');
  await ready;
  await assert.rejects(ctx.api.logout(false));
  ctx.gate.setServerAuthorized(true);
  rejectUpload(new TypeError('network down'));
  await assert.rejects(pending);
  assert.doesNotThrow(() => ctx.gate.assertServerAuthorized());
  assert.deepEqual(ctx.counts(), { uploads: 1, releases: 1 });
});
