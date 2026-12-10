import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadCache } from '../lib/offline-cache.ts';

test('an older response cannot overwrite a newer cached snapshot', async () => {
  const records = new Map();
  const storage = {
    get: async key => records.get(key) ?? null,
    set: async (key, value) => { records.set(key, value); },
    remove: async key => { records.delete(key); },
  };
  const cache = createReadCache(storage);
  let finishOld;
  const oldRequest = cache.load('user', 'dashboard', () => new Promise(resolve => { finishOld = resolve; }));
  await cache.load('user', 'dashboard', async () => 'new');
  finishOld('old');
  await oldRequest;
  assert.equal((await cache.read('user', 'dashboard')).data, 'new');
});
