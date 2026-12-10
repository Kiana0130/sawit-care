const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const compile = p => ts.transpileModule(fs.readFileSync(p, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const user = { id:'alice', name:'Alice', email:'a@example.com', plan:'free', subscription_end_date:null };
async function scenario(failWrite = false) {
  let access='old-access', refresh='old-refresh', record=null;
  const core={exports:{}}; vm.runInNewContext(compile('lib/offline-identity-core.ts'), {module:core,exports:core.exports});
  const identity=core.exports.createOfflineIdentity({get:async()=>record,set:async v=>{record=v},clear:async()=>{record=null}},async t=>'hash:'+t);
  await identity.save(user,refresh);
  const storage={getAccessToken:async()=>access,getRefreshToken:async()=>refresh,clearTokens:async()=>{access=refresh=null},saveTokens:async(a,r)=>{refresh=r;if(failWrite) throw Error('interrupted');access=a}};
  let calls=0;
  const fetch=async url=>url.endsWith('/auth/refresh') ? new Response(JSON.stringify({access_token:'rotated-access',refresh_token:'rotated-refresh'}),{status:200}) : ++calls===1 ? new Response('{}',{status:401}) : new Response(JSON.stringify(user),{status:200});
  const mod={exports:{}};
  vm.runInNewContext(compile('lib/api.ts'),{module:mod,exports:mod.exports,require:n=>n==='@/lib/auth-storage'?storage:n==='@/lib/offline-identity'?{offlineIdentity:identity}:{assertServerAuthorized(){},setServerAuthorized(){}},Headers,AbortController,setTimeout,clearTimeout,process,FormData,fetch});
  await mod.exports.getProfile().catch(()=>{});
  const restored=await identity.restore(refresh);
  if(failWrite) assert.equal(restored,null,'interrupted rotation must not restore stale identity');
  else assert.equal(restored?.id,'alice','successful refresh rotates identity binding');
}
(async()=>{await scenario();await scenario(true);console.log('offline rotation scenarios passed')})().catch(e=>{console.error(e);process.exitCode=1});
