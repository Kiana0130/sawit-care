const assert = require('node:assert/strict'); const fs = require('node:fs'); const vm = require('node:vm'); const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('lib/network-authorization.ts','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
const mod={exports:{}}; vm.runInNewContext(source,{module:mod,exports:mod.exports});
const gate=mod.exports;
assert.throws(()=>gate.assertServerAuthorized(),/offline/i);
gate.setServerAuthorized(true); assert.doesNotThrow(()=>gate.assertServerAuthorized());
gate.setServerAuthorized(false); assert.throws(()=>gate.assertServerAuthorized(),/offline/i);
console.log('network authorization defaults closed and revokes');