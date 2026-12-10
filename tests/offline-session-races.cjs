const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('providers/auth-provider.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
async function run() {
  let effect, resolveProfile, state = [null, true, false], n = 0, authorized = false;
  const alice = {id:'alice', name:'Alice', email:'a@test', plan:'free', subscription_end_date:null};
  const bob = {id:'bob', name:'Bob', email:'b@test', plan:'free', subscription_end_date:null};
  const react = {createContext:()=>({Provider:'provider'}), useState: initial => {const i=n++; return [state[i], v => {state[i]=typeof v === 'function' ? v(state[i]) : v;}];}, useRef: v => ({current:v}), useCallback: f=>f, useEffect: f=>{effect=f}, useMemo:f=>f()};
  const api = {getProfile:()=>new Promise(r=>{resolveProfile=r}), login:async()=>({user:bob,tokens:{refresh_token:'refresh'}}), bindSessionIdentity:async()=>{}};
  const mocks = {react, 'react/jsx-runtime':{jsx:(type,props)=>({type,props})}, 'expo-router':{router:{replace(){}}}, '@/lib/api':api, '@/lib/auth-storage':{getAccessToken:async()=> 'access', getRefreshToken:async()=> 'refresh', clearTokens:async()=>{}}, '@/lib/offline-storage':{readCache:{clearUser:async()=>{}}}, '@/lib/offline-identity':{offlineIdentity:{save:async()=>{},restore:async()=>alice,clear:async()=>{}}}, '@/lib/network-authorization':{setServerAuthorized:v=>{authorized=v}}};
  mocks['@/lib/api'].getSessionGeneration = () => 0;
  mocks['@/lib/auth-storage'].isLogoutMarked = async () => false;
  mocks['@/lib/api'].clearSessionIdentity = async () => {};
  mocks['@/lib/api'].clearSessionTokens = async generation => { assert.equal(generation, 0); await mocks['@/lib/auth-storage'].clearTokens(); };
  const mod={exports:{}}; vm.runInThisContext('(function(require,module,exports){'+source+'\n})')(name=>mocks[name],mod,mod.exports);
  const provider=mod.exports.AuthProvider({}); effect(); await new Promise(r=>setImmediate(r));
  await provider.props.value.login('b@test','pw'); resolveProfile(alice); await new Promise(r=>setImmediate(r));
  assert.equal(state[0].id,'bob','older reconnect must not overwrite newly logged-in user');
  assert.equal(authorized,true);
}
async function logoutRace() {
  let effect, resolveProfile, state = [null,true,false], n=0;
  const alice = {id:'alice',name:'Alice',email:'a@test',plan:'free',subscription_end_date:null};
  const react={createContext:()=>({Provider:'provider'}),useState:v=>{const i=n++;return [state[i],x=>{state[i]=x}];},useCallback:f=>f,useEffect:f=>{effect=f},useMemo:f=>f()};
  const mocks={react,'react/jsx-runtime':{jsx:(type,props)=>({type,props})},'expo-router':{router:{replace(){}}},'@/lib/api':{getProfile:()=>new Promise(r=>{resolveProfile=r}),logout:async()=>{}},'@/lib/auth-storage':{getAccessToken:async()=> 'access',getRefreshToken:async()=> 'refresh',clearTokens:async()=>{}},'@/lib/offline-storage':{readCache:{}},'@/lib/offline-identity':{offlineIdentity:{save:async()=>{},clear:async()=>{}}},'@/lib/network-authorization':{setServerAuthorized(){}}};
  mocks['@/lib/api'].getSessionGeneration = () => 0;
  mocks['@/lib/auth-storage'].isLogoutMarked = async () => false;
  mocks['@/lib/api'].clearSessionIdentity = async () => {};
  mocks['@/lib/api'].clearSessionTokens = async generation => { assert.equal(generation, 0); await mocks['@/lib/auth-storage'].clearTokens(); };
  const mod={exports:{}}; vm.runInThisContext('(function(require,module,exports){'+source+'\n})')(name=>mocks[name],mod,mod.exports);
  const provider=mod.exports.AuthProvider({}); effect(); await new Promise(r=>setImmediate(r));
  await provider.props.value.logout(); resolveProfile(alice); await new Promise(r=>setImmediate(r));
  assert.equal(state[0],null,'older reconnect must not restore user after logout');
}
run().then(logoutRace).then(()=>console.log('session race passed')).catch(e=>{console.error(e);process.exitCode=1});
