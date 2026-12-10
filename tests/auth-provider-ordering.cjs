const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('providers/auth-provider.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function scenario(method) {
  const pending = deferred(), started = deferred();
  let state = [{id:'old'}, false, false], n = 0, token = 'old', identity = 'old', authorized = true, routes = [];
  const react = {createContext:()=>({Provider:'provider'}), useState:()=>{const i=n++; return [state[i], x=>{state[i]=typeof x==='function'?x(state[i]):x}];}, useCallback:f=>f, useEffect:()=>{}, useMemo:f=>f()};
  let generation = 0;
  const api = {getSessionGeneration:()=>generation, bindSessionIdentity:async(g,u,t)=>{if(g===generation && t===token) identity=u.id}, clearSessionTokens:async g=>{if(g===generation) token=null}, login:async()=>{++generation; token='new'; return {user:{id:'new'},tokens:{refresh_token:'new'}};}, logout:async()=>{++generation; started.resolve(); await pending.promise;}, changePassword:async()=>{started.resolve(); await pending.promise;}};
  const mocks={react,'react/jsx-runtime':{jsx:(type,props)=>({type,props})},'expo-router':{router:{replace:r=>routes.push(r)}},'@/lib/api':api,'@/lib/auth-storage':{getRefreshToken:async()=>token,clearTokens:async()=>{token=null}},'@/lib/offline-storage':{readCache:{clearUser:async()=>{}}},'@/lib/offline-identity':{offlineIdentity:{save:async u=>{identity=u.id},clear:async()=>{identity=null}}},'@/lib/network-authorization':{setServerAuthorized:v=>{authorized=v}}};
  const mod={exports:{}}; vm.runInThisContext('(function(require,module,exports){'+source+'\n})')(name=>mocks[name],mod,mod.exports);
  const auth=mod.exports.AuthProvider({}).props.value;
  const old = method === 'logout' ? auth.logout() : auth.changePassword('old','new');
  await started.promise;
  await auth.login('new','pw');
  pending.resolve(); await old;
  assert.equal(state[0]?.id,'new',`${method} must not clear new user`);
  assert.equal(token,'new',`${method} must not clear new tokens`);
  assert.equal(identity,'new',`${method} must not clear new identity`);
  assert.equal(authorized,true,`${method} must not revoke new authorization`);
  assert.deepEqual(routes,['/(tabs)']);
}
(async()=>{for(const m of ['logout','changePassword']) {await scenario(m); console.log('PASS',m)}})().catch(e=>{console.error(e);process.exitCode=1});
