const assert = require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), ts=require('typescript');
const code=ts.transpileModule(fs.readFileSync('providers/auth-provider.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
let effect, restored=0; const states=[];
const react={createContext:()=>({Provider:'provider'}),useState:v=>[v,x=>states.push(x)],useEffect:f=>{effect=f},useMemo:f=>f(),useCallback:f=>f};
const mocks={react,'react/jsx-runtime':{jsx:(type,props)=>({type,props})},'expo-router':{router:{}},'@/lib/api':{getSessionGeneration:()=>0,getProfile:async()=>{throw {status:0}}},'@/lib/auth-storage':{isLogoutMarked:async()=>false,getAccessToken:async()=> 'token',getRefreshToken:async()=> 'refresh'},'@/lib/network-authorization':{setServerAuthorized(){}},'@/lib/offline-identity':{offlineIdentity:{restore:async()=>{restored++;return {id:'alice'}}}},'@/lib/offline-storage':{readCache:{}}};
const m={exports:{}};vm.runInThisContext('(function(require,module,exports){'+code+'\n})')(n=>mocks[n],m,m.exports);m.exports.AuthProvider({});effect();
setTimeout(()=>{try{assert.equal(restored,0,'unverified offline restore must stay disabled');assert.ok(!states.some(v=>v?.id==='alice'));console.log('offline restore disabled');}catch(e){console.error(e);process.exitCode=1}},30);
