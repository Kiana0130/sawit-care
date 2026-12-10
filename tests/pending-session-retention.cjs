const {test}=require('node:test'); const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
function load(path,mocks){const src=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;const mod={exports:{}};vm.runInThisContext('(function(require,module,exports){'+src+'\n})')(n=>mocks[n],mod,mod.exports);return mod.exports;}
for(const action of ['logout','deleteAccount']) test(`${action} preserves unresolved pending identifier through session cleanup`,async()=>{
 const data=new Map(); const store={get:async k=>data.get(k)??null,set:async(k,v)=>data.set(k,v),remove:async k=>data.delete(k)};
 const pending=load('lib/pending-scan.ts',{}).createPendingScans(store);
 await assert.rejects(pending.upload('alice','id',async()=>{throw Error('timeout')}));
 let i=0; const react={createContext:()=>({Provider:'provider'}),useState:()=>[[{id:'alice'},false,false,0][i++],()=>{}],useCallback:f=>f,useMemo:f=>f(),useEffect:()=>{}};
 const mocks={react,'react/jsx-runtime':{jsx:(type,props)=>({type,props})},'expo-router':{router:{replace(){}}},'@/lib/api':{getSessionGeneration:()=>0,logout:async()=>{},deleteAccount:async()=>{},clearSessionIdentity:async()=>{},clearSessionTokens:async()=>{}},'@/lib/auth-storage':{},'@/lib/offline-storage':{readCache:{clearUser:async()=>{}}},'@/lib/network-authorization':{setServerAuthorized(){}}};
 await load('providers/auth-provider.tsx',mocks).AuthProvider({}).props.value[action]('pw','confirm');
 assert.equal(await load('lib/pending-scan.ts',{}).createPendingScans(store).get('alice'),'id');
 assert.equal(await pending.get('bob'),null);
});
