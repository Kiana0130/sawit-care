const assert = require('node:assert/strict');
const fs = require('node:fs'); const vm = require('node:vm'); const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('providers/auth-provider.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
async function scenario(action, failCleanup = false, failDelete = false) {
  const calls = []; const user = { id: 'alice' }; let stateIndex = 0;
  const react = { createContext: () => ({ Provider: 'provider' }), useState: () => [stateIndex++ === 0 ? user : false, v => calls.push(['state', v])], useCallback: fn => fn, useEffect: () => {}, useMemo: fn => fn() };
  const mocks = { react, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) }, 'expo-router': { router: { replace: () => calls.push(['navigate']) } }, '@/lib/auth-storage': { clearTokens: async () => calls.push(['tokens']) }, '@/lib/api': { logout: async () => calls.push(['logout']), deleteAccount: async () => { calls.push(['delete']); if (failDelete) throw new Error('rejected'); } }, '@/lib/offline-storage': { readCache: { clearUser: async id => { calls.push(['cache', id]); if (failCleanup) throw new Error('storage'); } } } };
  mocks['@/lib/network-authorization'] = { setServerAuthorized() {} }; mocks['@/lib/offline-identity'] = { offlineIdentity: { clear: async () => {} } };
  mocks['@/lib/api'].getSessionGeneration = () => 0;
  mocks['@/lib/api'].clearSessionIdentity = async () => {};
  mocks['@/lib/api'].clearSessionTokens = async generation => { assert.equal(generation, 0); await mocks['@/lib/auth-storage'].clearTokens(); };
  const mod = { exports: {} }; vm.runInThisContext('(function(require,module,exports){' + source + '\n})')(name => mocks[name], mod, mod.exports);
  const value = mod.exports.AuthProvider({}).props.value;
  if (failDelete) await assert.rejects(value.deleteAccount('x', 'HAPUS')); else if (action === 'logout') await value.logout().catch(() => {}); else await value.deleteAccount('x', 'HAPUS').catch(() => {});
  if (failDelete) assert.ok(!calls.some(c => c[0] === 'cache')); else { assert.ok(calls.some(c => c[0] === 'cache' && c[1] === 'alice')); assert.ok(calls.some(c => c[0] === 'navigate')); }
}
(async () => { await scenario('logout'); await scenario('delete'); await scenario('logout', true); await scenario('delete', true); await scenario('delete', false, true); console.log('auth cleanup passed'); })().catch(e => { console.error(e); process.exitCode = 1; });
