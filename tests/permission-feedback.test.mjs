import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { showPermissionDenied } from '../lib/permission-feedback-core.ts';

function setup(platform = 'android', fail = false) {
  const messages = []; const actions = []; let opens = 0;
  const deps = { platform, message: (title, text) => messages.push([title, text]), action: (title, text, label, callback) => actions.push({ title, text, label, callback }), openSettings: async () => { opens++; if (fail) throw Error('unsupported'); } };
  return { deps, messages, actions, get opens() { return opens; } };
}
test('native denial offers settings only on explicit action and handles failure', async () => {
  const env = setup('ios', true);
  showPermissionDenied('kamera', env.deps);
  assert.equal(env.opens, 0); assert.equal(env.actions[0].label, 'Buka pengaturan');
  await env.actions[0].callback();
  assert.equal(env.opens, 1); assert.match(env.messages[0][1], /pengaturan/i);
});
test('web denial gives browser instructions without native settings action', () => {
  const env = setup('web'); showPermissionDenied('lokasi', env.deps);
  assert.equal(env.actions.length, 0); assert.match(env.messages[0][1], /browser/i); assert.equal(env.opens, 0);
});
