const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function setup(platform = 'android', options = {}) {
  const calls = [];
  class File {
    constructor() { this.uri = 'cache'; this.exists = false; }
    async write(bytes) { calls.push(['cache-write', ...bytes]); await new Promise(resolve => setTimeout(resolve, 5)); this.exists = true; if (options.failCacheWrite) throw Error('cache write failed'); }
    async base64() { if (!this.exists) throw Error('cache write not complete'); return 'AQID'; }
    delete() { calls.push(['cache-delete']); this.exists = false; }
  }
  const saf = {
    async requestDirectoryPermissionsAsync() { calls.push(['pick']); return options.cancel ? { granted: false } : { granted: true, directoryUri: 'chosen' }; },
    async createFileAsync(...args) { calls.push(['create', ...args]); return 'destination'; },
    async writeAsStringAsync(...args) { calls.push(['write', ...args]); if (options.failWrite) throw Error('private path'); },
    async deleteAsync(uri) { calls.push(['delete', uri]); },
  };
  const mocks = {
    'react-native': { Platform: { OS: platform } },
    'expo-file-system': { File, Paths: { cache: 'cache-dir' } },
    'expo-file-system/legacy': { StorageAccessFramework: saf, EncodingType: { Base64: 'base64' } },
    'expo-sharing': { isAvailableAsync: async () => true, shareAsync: async () => { calls.push(['share']); } },
    '@/lib/api': { requestResponse: async () => ({ arrayBuffer: async () => new Uint8Array([1,2,3]).buffer }) },
  };
  const code = ts.transpileModule(fs.readFileSync('lib/report.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(name => mocks[name], mod, mod.exports);
  return { calls, exportReport: mod.exports.exportReport };
}

test('Android writes PDF to user-selected directory and confirms save', async () => {
  const { calls, exportReport } = setup();
  assert.equal(await exportReport('2026-01-01', '2026-01-02'), 'saved');
  assert.deepEqual(calls.map(c => c[0]), ['pick', 'cache-write', 'create', 'write', 'cache-delete']);
  assert.equal(calls[2][1], 'chosen');
  assert.equal(calls[2][3], 'application/pdf');
  assert.deepEqual(calls[3], ['write', 'destination', 'AQID', { encoding: 'base64' }]);
});

 test('Android cancellation does not write or share', async () => {
  const { calls, exportReport } = setup('android', { cancel: true });
  assert.equal(await exportReport('a', 'b'), 'cancelled');
  assert.deepEqual(calls, [['pick']]);
});

test('cache write failure does not create a destination and removes partial cache', async () => {
  const { calls, exportReport } = setup('android', { failCacheWrite: true });
  await assert.rejects(exportReport('a', 'b'), /cache write failed/);
  assert.deepEqual(calls.map(c => c[0]), ['pick', 'cache-write', 'cache-delete']);
});

test('iOS shares only after cache write completes', async () => {
  const { calls, exportReport } = setup('ios');
  assert.equal(await exportReport('a', 'b'), 'shared');
  assert.deepEqual(calls.map(c => c[0]), ['cache-write', 'share', 'cache-delete']);
});

test('failed destination write removes partial file and cache', async () => {
  const { calls, exportReport } = setup('android', { failWrite: true });
  await assert.rejects(exportReport('a', 'b'));
  assert.deepEqual(calls.slice(-2), [['delete', 'destination'], ['cache-delete']]);
});
