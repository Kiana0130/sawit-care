const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm'); const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('providers/auth-provider.tsx','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
(async () => {
  const states=[null,true,false]; let i=0, effect, authorized=false, calls=0;
  const react={createContext:()=>({Provider:'provider'}),useState:()=>{const n=i++;return [states[n],v=>{states[n]=v}]},useCallback:f=>f,useMemo:f=>f(),useEffect:f=>{effect=f}};
  const api={getSessionGeneration:()=>0,getProfile:async()=>{if (++calls===1) return {id:'alice'}; throw {status:401}},bindSessionIdentity:async()=>{},clearSessionTokens:async()=>{throw Error('storage failure')},clearSessionIdentity:async()=>{}};
  const mocks={react,'react/jsx-runtime':{jsx:(type,props)=>({type,props})},'expo-router':{router:{}},'@/lib/api':api,'@/lib/auth-storage':{isLogoutMarked:async()=>false,getAccessToken:async()=> 'token'},'@/lib/offline-storage':{readCache:{}},'@/lib/network-authorization':{setServerAuthorized:v=>{authorized=v}}};
  const mod={exports:{}};vm.runInThisContext('(function(require,module,exports){'+source+'\n})')(n=>mocks[n],mod,mod.exports);
  const provider=mod.exports.AuthProvider({}); effect(); await new Promise(r=>setImmediate(r));
  assert.equal(states[0].id,'alice');
  await provider.props.value.reconnect();
  assert.equal(states[0],null); assert.equal(authorized,false);
  console.log('auth startup storage failure passed');
})().catch(e=>{console.error(e);process.exitCode=1});
