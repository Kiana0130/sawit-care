const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
let authorized = false, opened = 0;
const code = ts.transpile(fs.readFileSync('lib/payments.ts', 'utf8'), { module: ts.ModuleKind.CommonJS });
const moduleObject = { exports: {} };
vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(
  name => { throw Error(name); },
  moduleObject, moduleObject.exports);
(async () => {
  assert.equal(typeof moduleObject.exports.openAuthorizedCheckout, 'function', 'checkout must expose an authorization-gated launcher');
  const { openAuthorizedCheckout } = moduleObject.exports;
  const launch = async () => { opened++; };
  await assert.rejects(() => openAuthorizedCheckout('https://app.sandbox.midtrans.com/snap/v2/test', () => { if (!authorized) throw Error('offline'); }, launch), /offline/i);
  assert.equal(opened, 0);
  authorized = true;
  await openAuthorizedCheckout('https://app.sandbox.midtrans.com/snap/v2/test', () => { if (!authorized) throw Error('offline'); }, launch);
  assert.equal(opened, 1);
  await assert.rejects(() => openAuthorizedCheckout('https://evil.example/', () => {}, launch));
  assert.equal(opened, 1);
  console.log('checkout requires current server authorization and a safe URL');
})().catch(error => { console.error(error); process.exitCode = 1; });
