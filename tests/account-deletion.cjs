const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function setup(deleteAccount) {
  const events = [];
  const react = { createContext: () => ({ Provider: 'provider' }), useCallback: f => f, useContext: () => null, useEffect: () => {}, useMemo: f => f(), useState: value => [value, v => events.push(['user', v])] };
  const mocks = { react, 'react/jsx-runtime': { jsx: (_type, props) => props }, 'expo-router': { router: { replace: route => events.push(['route', route]) } }, '@/lib/api': { deleteAccount }, '@/lib/auth-storage': { clearTokens: async () => events.push(['clear']), getAccessToken: async () => null } };
  mocks['@/lib/network-authorization'] = { setServerAuthorized() {} }; mocks['@/lib/offline-identity'] = { offlineIdentity: { clear: async () => {} } };
  mocks['@/lib/api'].getSessionGeneration = () => 0;
  mocks['@/lib/api'].clearSessionTokens = async generation => { assert.equal(generation, 0); await mocks['@/lib/auth-storage'].clearTokens(); };
  const code = ts.transpile(fs.readFileSync('providers/auth-provider.tsx', 'utf8'), { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX });
  const mod = { exports: {} };
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(name => mocks[name], mod, mod.exports);
  return { auth: mod.exports.AuthProvider({ children: null }).value, events };
}
(async () => {
  const success = setup(async (password, confirmation) => success.events.push(['deleted', password, confirmation]));
  await success.auth.deleteAccount('password', 'HAPUS');
  assert.deepEqual(success.events, [['deleted', 'password', 'HAPUS'], ['clear'], ['user', false], ['user', null], ['route', '/login']]);
  const failure = setup(async () => { throw Error('wrong password'); });
  await assert.rejects(failure.auth.deleteAccount('bad', 'HAPUS'), /wrong password/);
  assert.deepEqual(failure.events, []);
  console.log('account deletion session success/failure passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
