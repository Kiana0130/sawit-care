const assert = require('node:assert/strict'); const fs=require('node:fs'); const ts=require('typescript'); const vm=require('node:vm');
const compile=f=>ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
(async()=>{
 let token='old', blocked=false, effect, state=[null,true,false], i=0, calls=0, authorized=false;
 const storage={getAccessToken:async()=>token,getRefreshToken:async()=>token,clearTokens:async()=>{throw Error('delete failed')},markLogout:async()=>{blocked=true},isLogoutMarked:async()=>blocked,clearLogoutMark:async()=>{blocked=false}};
 const apiMod={exports:{}};vm.runInNewContext(compile('lib/api.ts'),{module:apiMod,exports:apiMod.exports,require:n=>n==='@/lib/auth-storage'?storage:n==='@/lib/offline-identity'?{offlineIdentity:{clear:async()=>{}}}:{assertServerAuthorized(){},setServerAuthorized(){}},Headers,AbortController,setTimeout,clearTimeout,process,FormData,fetch:async()=>new Response(null,{status:204})});
 await assert.rejects(apiMod.exports.logout(false)); assert.equal(blocked,true,'logout must durably mark before cleanup');
 const react={createContext:()=>({Provider:'provider'}),useState:()=>{const n=i++;return [state[n],v=>{state[n]=v}]},useCallback:f=>f,useMemo:f=>f(),useEffect:f=>{effect=f}};
 const mocks={react,'react/jsx-runtime':{jsx:(type,props)=>({type,props})},'expo-router':{router:{}},'@/lib/api':{getSessionGeneration:()=>0,getProfile:async()=>{calls++;return {id:'old'}}},'@/lib/auth-storage':storage,'@/lib/offline-storage':{readCache:{}},'@/lib/network-authorization':{setServerAuthorized:v=>{authorized=v}}};
 const mod={exports:{}};vm.runInThisContext('(function(require,module,exports){'+compile('providers/auth-provider.tsx')+'\n})')(n=>mocks[n],mod,mod.exports);mod.exports.AuthProvider({});effect();await new Promise(r=>setImmediate(r));
 assert.equal(calls,0);assert.equal(state[0],null);assert.equal(authorized,false);console.log('logout restart security passed');
})().catch(e=>{console.error(e);process.exitCode=1});