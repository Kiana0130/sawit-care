const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('a pending scan lookup cannot use the next account token after a delayed token read', async () => {
  let access = 'alice-token', refresh = 'alice-refresh', hold = true;
  const started = deferred(), resume = deferred(), calls = [];
  const storage = {
    getAccessToken: async () => { if (hold) { hold = false; started.resolve(); await resume.promise; } return access; },
    getRefreshToken: async () => refresh,
    saveTokens: async (a,r) => { access=a; refresh=r; }, clearTokens: async () => {},
    clearLogoutMark: async () => {}, markLogout: async () => {},
  };
  const source = ts.transpileModule(fs.readFileSync('lib/api.ts','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const moduleObject = {exports:{}};
  const fetch = async (url, init) => { calls.push([url, init.headers.get('Authorization')]); return new Response(JSON.stringify(url.endsWith('/auth/login') ? {user:{id:'bob'},tokens:{access_token:'bob-token',refresh_token:'bob-refresh'}} : {id:'alice-scan'}),{status:200}); };
  vm.runInNewContext(source, {module:moduleObject,exports:moduleObject.exports,require:n=>n==='@/lib/auth-storage'?storage:n==='@/lib/offline-identity'?{offlineIdentity:{clear:async()=>{},save:async()=>{},restore:async()=>null}}:{assertServerAuthorized(){},setServerAuthorized(){}},Headers,AbortController,setTimeout,clearTimeout,process,FormData,fetch});
  const api = moduleObject.exports;
  const lookup = api.request('/scans/by-client/alice-client').then(() => null, e => e);
  await started.promise;
  await api.login('bob@example.test','password');
  resume.resolve();
  const error = await lookup;
  assert.ok(error, 'stale lookup must reject');
  assert.equal(calls.filter(([url])=>url.includes('/scans/')).length,0,'must not send Alice lookup with Bob token');
});


test('native upload cannot adopt another account after image preparation', async () => {
  let generation = 1, uploads = 0; const started = deferred(), resume = deferred();
  class File { async upload() { uploads++; return {status:200,body:'{"id":"scan"}'}; } }
  class ApiError extends Error { constructor(status,code,message){ super(message); this.status=status; this.code=code; } }
  const mocks = {
    'react-native': {Platform:{OS:'android'}}, 'expo-crypto': {randomUUID:()=> 'id'},
    'expo-file-system': {File,UploadType:{MULTIPART:1}},
    '@/lib/scan-image': {prepareScanImage:async()=>{started.resolve(); await resume.promise; return {uri:'image',mimeType:'image/jpeg',release(){}};}},
    '@/lib/image-quality': {validateScanImage:async()=>({reason:'ok'})},
    '@/lib/auth-storage': {getAccessToken:async()=>generation===1?'alice':'bob'},
    '@/lib/api': {ApiError, getApiErrorMessage:(e)=>e.message, getSessionGeneration:()=>generation,
      assertSessionGeneration:g=>{if(g!==generation) throw new ApiError(401,'SESSION_CHANGED','changed');},
      getSessionAccessToken:async g=>{if(g!==generation) throw new ApiError(401,'SESSION_CHANGED','changed'); return 'alice';}},
    '@/lib/network-authorization': {assertServerAuthorized(){}},
  };
  const source=ts.transpileModule(fs.readFileSync('lib/scan-api.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const mod={exports:{}}; vm.runInThisContext('(function(require,module,exports){'+source+'\n})')(n=>mocks[n],mod,mod.exports);
  const operation=mod.exports.submitScan('image','client').then(()=>null,e=>e);
  await started.promise; generation=2; resume.resolve();
  assert.ok(await operation, 'stale upload must reject'); assert.equal(uploads,0);
});


test('association using a captured session rejects before reading next account credentials', async () => {
  let token='alice', reads=0; const calls=[];
  const storage={getAccessToken:async()=>{reads++; return token;},getRefreshToken:async()=>null,saveTokens:async a=>{token=a;},clearTokens:async()=>{},clearLogoutMark:async()=>{},markLogout:async()=>{}};
  const code=ts.transpileModule(fs.readFileSync('lib/api.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const mod={exports:{}};
  const fetch=async(url,init)=>{calls.push(url);return new Response(JSON.stringify({user:{id:'bob'},tokens:{access_token:'bob',refresh_token:'r'}}),{status:200});};
  vm.runInNewContext(code,{module:mod,exports:mod.exports,require:n=>n==='@/lib/auth-storage'?storage:n==='@/lib/offline-identity'?{offlineIdentity:{clear:async()=>{},save:async()=>{},restore:async()=>null}}:{assertServerAuthorized(){},setServerAuthorized(){}},Headers,AbortController,setTimeout,clearTimeout,process,FormData,fetch});
  const api=mod.exports; const aliceSession=api.getSessionGeneration(); await api.login('bob','password'); const before=reads;
  await assert.rejects(api.request('/trees/alice-tree/scans/alice-scan',{method:'PUT'},aliceSession),{code:'SESSION_CHANGED'});
  assert.equal(reads,before); assert.equal(calls.filter(x=>x.includes('/trees/')).length,0);
});
