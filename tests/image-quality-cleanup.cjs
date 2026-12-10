const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const code = ts.transpileModule(fs.readFileSync('lib/image-quality.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;

test('render cleanup failure does not reject a valid analysis', async () => {
  const deleted = [];
  class File {
    constructor(uri) { this.uri = uri; this.exists = true; }
    async bytes() { return new Uint8Array([1]); }
    delete() { deleted.push(this.uri); }
  }
  const context = {
    async renderAsync() { return { async saveAsync() { return { uri: 'temporary' }; }, release() { throw new Error('release failed'); } }; },
    release() {},
  };
  const mocks = {
    'expo-file-system': { File },
    'expo-image-manipulator': { ImageManipulator: { manipulate: () => context }, SaveFormat: { JPEG: 'jpeg' } },
    'react-native': { Platform: { OS: 'android' } },
    '@/lib/image-quality-core': { evaluateJpeg: () => ({ reason: 'ok' }) },
  };
  const mod = { exports: {} };
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(name => mocks[name], mod, mod.exports);
  assert.equal((await mod.exports.validateScanImage('original')).reason, 'ok');
  assert.deepEqual(deleted, ['temporary']);
});

test('temporary analysis file is deleted even if context release throws', async () => {
  const deleted = [];
  class File {
    constructor(uri) { this.uri = uri; this.exists = true; }
    async bytes() { return new Uint8Array([1]); }
    delete() { deleted.push(this.uri); }
  }
  const context = {
    async renderAsync() { return { async saveAsync() { return { uri: 'temporary' }; }, release() {} }; },
    release() { throw new Error('release failed'); },
  };
  const mocks = {
    'expo-file-system': { File },
    'expo-image-manipulator': { ImageManipulator: { manipulate: () => context }, SaveFormat: { JPEG: 'jpeg' } },
    'react-native': { Platform: { OS: 'android' } },
    '@/lib/image-quality-core': { evaluateJpeg: () => ({ reason: 'ok' }) },
  };
  const mod = { exports: {} };
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(name => mocks[name], mod, mod.exports);
  await mod.exports.validateScanImage('original');
  assert.deepEqual(deleted, ['temporary']);
});
