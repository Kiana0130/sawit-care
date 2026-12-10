const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm'); const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('providers/auth-provider.tsx', 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
async function start(status) {
  const states=[null,true,false]; let i=0,effect,authorized=false, calls=0, cleared=0;
  const user={id:'alice'};
  const react={createContext:()=>({Provider:'provider'}),useState:()=>{const n=i++;return [states[n],v=>{states[n]=v}]},useCallback:f=>f,useMemo:f=>f(),useEffect:f=>{effect=f}};
  const api={getSessionGeneration:()=>0,getProfile:async()=>{calls++;if(status!==200) throw {status};return user},bindSessionIdentity:async()=>{},clearSessionTokens:async()=>{cleared++},clearSessionIdentity:async()=>{}};
  const mocks={react,'react/jsx-runtime':{jsx:(type,props)=>({type,props})},'expo-router':{router:{replace(){}}},'@/lib/api':api,'@/lib/auth-storage':{isLogoutMarked:async()=>false,getAccessToken:async()=> 'valid',getRefreshToken:async()=> 'refresh'},'@/lib/offline-identity':{offlineIdentity:{restore:async()=>null}},'@/lib/offline-storage':{readCache:{}},'@/lib/network-authorization':{setServerAuthorized:v=>{authorized=v}}};
  const mod={exports:{}};vm.runInThisContext('(function(require,module,exports){'+source+'\n})')(n=>mocks[n],mod,mod.exports);
  mod.exports.AuthProvider({});effect();await new Promise(r=>setImmediate(r));
  return {states,user,authorized,calls,cleared};
}
(async()=>{let x=await start(200);assert.equal(x.calls,1);assert.equal(x.states[0],x.user);assert.equal(x.authorized,true);x=await start(401);assert.equal(x.states[0],null);assert.equal(x.cleared,1);assert.equal(x.authorized,false);x=await start(0);assert.equal(x.states[0],null);assert.equal(x.states[2],true);assert.equal(x.authorized,false);console.log('online startup regression passed')})().catch(e=>{console.error(e);process.exitCode=1});