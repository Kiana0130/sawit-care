const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm'); const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('providers/auth-provider.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
async function run(status) {
  const states = []; let effect; let saved = 0, cleared = 0;
  const user = { id:'alice', name:'Alice', email:'a@example.test', plan:'free', subscription_end_date:null };
  const react = { createContext: () => ({ Provider:'provider' }), useState: v => [v, x => states.push(x)], useCallback: fn => fn, useEffect: fn => { effect=fn; }, useMemo: fn => fn() };
  const mocks = { react, 'react/jsx-runtime': { jsx: (type, props) => ({type,props}) }, 'expo-router': {router:{}}, '@/lib/auth-storage': {getAccessToken:async()=> 'access', getRefreshToken:async()=> 'refresh', clearTokens:async()=>{cleared++}}, '@/lib/api': { getProfile:async()=> {throw {status}} }, '@/lib/offline-storage': {readCache:{}}, '@/lib/offline-identity': {offlineIdentity:{ restore:async t => t === 'refresh' ? user : null, save:async()=>{saved++}, clear:async()=>{} }} };
  mocks['@/lib/api'].getSessionGeneration = () => 0;
  mocks['@/lib/auth-storage'].isLogoutMarked = async () => false;
  mocks['@/lib/api'].clearSessionIdentity = async () => {};
  mocks['@/lib/api'].clearSessionTokens = async generation => { assert.equal(generation, 0); await mocks['@/lib/auth-storage'].clearTokens(); };
  const mod={exports:{}}; mocks['@/lib/network-authorization'] = { setServerAuthorized: () => {} }; vm.runInThisContext('(function(require,module,exports){'+source+'\n})')(name=>mocks[name],mod,mod.exports);
  mod.exports.AuthProvider({}); effect(); await new Promise(r=>setTimeout(r,20));
  return {states,cleared,saved,user};
}
(async()=>{ const offline=await run(0); assert.ok(!offline.states.includes(offline.user),'network failure must not restore unverified cached identity'); const denied=await run(401); assert.ok(!denied.states.includes(denied.user),'401 never restores identity'); assert.equal(denied.cleared,1); console.log('offline restore integration passed'); })().catch(e=>{console.error(e); process.exitCode=1});