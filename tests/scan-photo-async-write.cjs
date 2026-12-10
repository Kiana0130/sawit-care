const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function loadScan(write) {
  const files = [];
  class File {
    constructor() { this.uri = 'file:///cache/photo'; this.exists = true; this.deleted = false; files.push(this); }
    write(bytes) { assert.deepEqual([...bytes], [1, 2, 3]); return write(); }
    delete() { this.deleted = true; this.exists = false; }
  }
  class ApiError extends Error {}
  const mocks = {
    'react-native': { Platform: { OS: 'android' } },
    'expo-crypto': { randomUUID: () => 'uuid' },
    'expo-file-system': { File, Paths: { cache: 'cache' } },
    '@/lib/scan-image': {}, '@/lib/image-quality': {}, '@/lib/image-quality-errors': {}, '@/lib/network-authorization': {},
    '@/lib/api': { ApiError, requestResponse: async () => new Response(new Uint8Array([1, 2, 3])) },
  };
  const code = ts.transpile(fs.readFileSync('lib/scan-api.ts', 'utf8'), { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 });
  const module = { exports: {} };
  vm.runInThisContext('(function(require,module,exports,process){' + code + '\n})')(
    name => { if (!(name in mocks)) throw Error(name); return mocks[name]; }, module, module.exports, process,
  );
  return { scan: module.exports, files };
}

(async () => {
  const pending = deferred();
  const { scan, files } = loadScan(() => pending.promise);
  let settled = false;
  const photo = scan.getScanPhoto('id').then(value => { settled = true; return value; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false, 'photo must not be returned before file write completes');
  pending.resolve();
  assert.deepEqual(await photo, { uri: 'file:///cache/photo' });
  assert.equal(files[0].deleted, false);

  const failed = deferred();
  const failure = loadScan(() => failed.promise);
  const result = failure.scan.getScanPhoto('id');
  await new Promise(resolve => setImmediate(resolve));
  failed.reject(new Error('disk full'));
  await assert.rejects(result, error => error.code === 'PHOTO_UNAVAILABLE');
  assert.equal(failure.files[0].deleted, true, 'partial file must be deleted after write failure');
  console.log('scan photo async write ordering and cleanup: passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
