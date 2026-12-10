const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript');
function load(path, mocks) {
  const source = ts.transpileModule(fs.readFileSync(path,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const mod={exports:{}}; vm.runInThisContext('(function(require,module,exports){'+source+'\n})')(n=>mocks[n],mod,mod.exports); return mod.exports;
}
test('network loss notifies active session and failed reconnect preserves it', async () => {
  const gate=load('lib/network-authorization.ts',{});
  let states=[{id:'alice'},false,false,0], i=0, effects=[];
  const react={createContext:()=>({Provider:'provider'}),useState:()=>{const n=i++;return [states[n],v=>{states[n]=typeof v==='function'?v(states[n]):v}];},useMemo:f=>f(),useCallback:f=>f,useEffect:f=>effects.push(f)};
  let fail=false;
  const alice={id:'alice'};
  const api={getSessionGeneration:()=>0,getProfile:async()=>{if(fail) throw {status:0}; return alice;},bindSessionIdentity:async()=>{}};
  const mocks={react,'react/jsx-runtime':{jsx:(type,props)=>({type,props})},'expo-router':{router:{}},'@/lib/api':api,'@/lib/auth-storage':{isLogoutMarked:async()=>false,getAccessToken:async()=> 'token'},'@/lib/offline-storage':{readCache:{}},'@/lib/network-authorization':gate};
  const provider=load('providers/auth-provider.tsx',mocks).AuthProvider({});
  effects.forEach(f=>f()); await new Promise(r=>setImmediate(r));
  gate.setServerAuthorized(true); gate.setServerAuthorized(false);
  assert.equal(states[2],true,'network loss must expose reconnect/read-only state');
  await provider.props.value.reconnect();
  assert.equal(states[0]?.id,'alice','failed reconnect must preserve already verified in-memory identity');
});
