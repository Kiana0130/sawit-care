const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript');
function load(path, req) { const m = {exports:{}}; vm.runInThisContext('(function(require,module,exports){' + ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText + '\n})')(req,m,m.exports); return m.exports; }
const gate = load('lib/network-authorization.ts',()=>{});
let release, calls=0;
const storage = {getAccessToken: () => new Promise(resolve => {release=resolve;})};
const api=load('lib/api.ts',n=>n==='@/lib/network-authorization'?gate:storage);
const original=global.fetch; global.fetch=async()=>{calls++;return new Response('{}')};
(async()=>{gate.setServerAuthorized(true); const pending=api.requestResponse('/trees',{method:'POST'}); while(!release) await new Promise(r=>setImmediate(r)); gate.setServerAuthorized(false); release('access'); await assert.rejects(pending,/offline/i); assert.equal(calls,0,'revoked mutation cannot dispatch after token read'); console.log('in-flight gate rechecked');})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>global.fetch=original);
