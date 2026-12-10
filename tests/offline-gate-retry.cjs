const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm'), ts=require('typescript');
function load(path, mocks){const code=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText; const m={exports:{}}; vm.runInThisContext('(function(require,module,exports){'+code+'\n})')(n=>mocks[n],m,m.exports); return m.exports;}
test('closed gate yields network-classified error allowing cached reads',async()=>{
 const gate=load('lib/network-authorization.ts',{}); const api=load('lib/api.ts',{'@/lib/network-authorization':gate});
 await assert.rejects(api.request('/trees'),e=>e.status===0);
});
test('refresh transport failure closes gate without erasing tokens',async()=>{
 const gate=load('lib/network-authorization.ts',{}); let cleared=0,calls=0;
 const storage={getAccessToken:async()=> 'access',getRefreshToken:async()=> 'refresh',clearTokens:async()=>{cleared++}};
 const api=load('lib/api.ts',{'@/lib/network-authorization':gate,'@/lib/auth-storage':storage}); const old=global.fetch;
 global.fetch=async()=>{if(++calls===1)return new Response('',{status:401});throw new TypeError('offline');};
 try {gate.setServerAuthorized(true); await assert.rejects(api.request('/trees'),e=>e.status===0); assert.throws(()=>gate.assertServerAuthorized()); assert.equal(cleared,0);} finally {global.fetch=old;}
});
