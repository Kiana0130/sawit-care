const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
function load(mocks) {
  const code = ts.transpileModule(fs.readFileSync('lib/experimental-classify.ts','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const module = {exports:{}};
  new Function('require','module','exports',code)(name => mocks[name] ?? require(name),module,module.exports);
  return module.exports;
}
test('web experiment sends opted-in image with generation and returns only raw scores', async () => {
  let sent; let released = 0;
  const mocks = {'react-native':{Platform:{OS:'web'}},'expo-file-system':{},'@/lib/scan-image':{prepareScanImage:async()=>({uri:'data:image/jpeg;base64,YQ==',mimeType:'image/jpeg',release(){released++}})},'@/lib/network-authorization':{assertServerAuthorized(){}},'@/lib/api':{getSessionGeneration:()=>7,assertSessionGeneration(){},request:async(path,init,generation)=>{sent={path,init,generation}; return {experimental:true,predicted_class:'SEHAT',scores:{SEHAT:0.4,Leaf_Spot:0.6}}}}};
  const result = await load(mocks).classifyExperimental('photo',7);
  assert.deepEqual(result,{SEHAT:0.4,Leaf_Spot:0.6});
  assert.equal(sent.path,'/experimental/classify'); assert.equal(sent.generation,7); assert.ok(sent.init.body.get('image')); assert.equal(released,1);
});

test('scan screen requires explicit consent and exposes experimental raw scores separately', () => {
 const src=fs.readFileSync('app/(tabs)/scan.tsx','utf8');
 assert.match(src,/Uji model eksperimental/); assert.match(src,/showConfirm\(/); assert.match(src,/classifyExperimental/); assert.match(src,/skor mentah/i); assert.match(src,/bukan diagnosis/i); assert.match(src,/tidak.*tersimpan/i);
});

test('native 401 refresh retry cannot cross a changed session', async () => {
 let generation=1, sends=0, release=0;
 class File { async upload() { sends++; return {status:401,body:'{}'}; } }
 class ApiError extends Error { constructor(status,code,message){ super(message); this.status=status; this.code=code; } }
 const api={ApiError,getSessionGeneration:()=>generation,assertSessionGeneration(g){if(g!==generation) throw new ApiError(401,'SESSION_CHANGED','changed');},getSessionAccessToken:async()=> 'token',request:async()=>{generation=2; throw new ApiError(401,'SESSION_CHANGED','changed');}};
 const mocks={'react-native':{Platform:{OS:'android'}},'expo-file-system':{File,UploadType:{MULTIPART:1}},'@/lib/scan-image':{prepareScanImage:async()=>({uri:'photo',mimeType:'image/jpeg',release(){release++}})},'@/lib/network-authorization':{assertServerAuthorized(){},setServerAuthorized(){}},'@/lib/api':api};
 await assert.rejects(load(mocks).classifyExperimental('photo',1),{code:'SESSION_CHANGED'}); assert.equal(sends,1); assert.equal(release,1);
});
