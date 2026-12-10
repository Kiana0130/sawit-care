const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm'); const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('providers/auth-provider.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
async function run() {
  let effect, profileCalls = 0, logoutCalls = 0, auth = true, marked = false, release; const states = [null, true, false]; let i = 0;
  const react = { createContext: () => ({ Provider: 'provider' }), useState: () => { const n = i++; return [states[n], v => { states[n] = v; }]; }, useCallback: f => f, useMemo: f => f(), useEffect: f => { effect = f; } };
  const api = { getSessionGeneration: () => 0, bindSessionIdentity: async () => {}, getProfile: async () => { profileCalls++; return { id: 'old' }; }, logout: async () => { logoutCalls++; await new Promise(r => { release = r; }); marked = true; throw Error('secure storage failed'); }, clearSessionIdentity: async () => {}, clearSessionTokens: async () => {} };
  const mocks = { react, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) }, 'expo-router': { router: { replace() {} } }, '@/lib/api': api, '@/lib/auth-storage': { getAccessToken: async () => 'old-token' }, '@/lib/offline-storage': { readCache: { clearUser: async () => {} } }, '@/lib/network-authorization': { setServerAuthorized: v => { auth = v; } } };
  mocks['@/lib/auth-storage'].isLogoutMarked = async () => marked;
  const mod = { exports: {} }; vm.runInThisContext('(function(require,module,exports){' + source + '\n})')(name => mocks[name], mod, mod.exports);
  const value = mod.exports.AuthProvider({}).props.value; effect(); await new Promise(r => setImmediate(r));
  assert.equal(profileCalls, 1, 'cold start verifies persisted credentials online');
  await value.reconnect(); assert.equal(profileCalls, 2);
  const logout = value.logout(); await value.reconnect(); assert.equal(profileCalls, 2, 'reconnect must not restore while logout is pending'); release();
  await assert.rejects(logout); assert.equal(logoutCalls, 1); assert.equal(auth, false); assert.equal(states[0], null);
  await value.reconnect(); assert.equal(profileCalls, 2, 'failed logout must remain locked out');
}
run().then(() => console.log('logout fail-closed passed')).catch(e => { console.error(e); process.exitCode = 1; });