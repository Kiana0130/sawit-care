const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const code = ts.transpileModule(fs.readFileSync('lib/scan-api.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
function load(reason) {
  let uploads = 0, releases = 0;
  class ApiError extends Error {}
  class File { async upload() { uploads++; return { status: 200, body: '{"id":"ok"}' }; } }
  const mocks = {
    '@/lib/network-authorization': { assertServerAuthorized() {} },
    'react-native': { Platform: { OS: 'android' } },
    'expo-crypto': { randomUUID: () => 'id' },
    'expo-file-system': { File, UploadType: { MULTIPART: 1 } },
    '@/lib/scan-image': { prepareScanImage: async () => ({ uri: 'processed', mimeType: 'image/jpeg', release: () => releases++ }) },
    '@/lib/image-quality': { validateScanImage: async () => ({ reason }) },
    '@/lib/auth-storage': { getAccessToken: async () => 'token' },
    '@/lib/api': { ApiError, getApiErrorMessage: () => 'error', getSessionGeneration: () => 0, assertSessionGeneration() {}, getSessionAccessToken: async () => 'token' },
  };
  const mod = { exports: {} };
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(name => mocks[name], mod, mod.exports);
  return { submit: mod.exports.submitScan, counts: () => ({ uploads, releases }) };
}
for (const reason of ['dark', 'bright', 'blur', 'invalid']) test(`${reason} blocks native upload and releases temporary image`, async () => {
  const { submit, counts } = load(reason);
  await assert.rejects(submit('image'), { code: 'IMAGE_QUALITY' });
  assert.deepEqual(counts(), { uploads: 0, releases: 1 });
});
test('uncalibrated quality warnings acknowledge uncertainty and offer a retry', async () => {
  for (const reason of ['dark', 'bright', 'blur']) {
    const { submit } = load(reason);
    await assert.rejects(submit('image'), error => {
      assert.match(error.message, /mungkin/i);
      assert.match(error.message, /ambil foto lagi/i);
      return true;
    });
  }
});
test('accepted image uploads and releases temporary image', async () => {
  const { submit, counts } = load('ok');
  assert.equal((await submit('image')).id, 'ok');
  assert.deepEqual(counts(), { uploads: 1, releases: 1 });
});
