import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadCache } from '../lib/offline-cache.ts';

test('offline reads started during a user clear do not expose data pending deletion', async () => {
  const records = new Map();
  let release, entered;
  const deleting = new Promise(resolve => { entered = resolve; });
  const cache = createReadCache({
    get: async key => records.get(key) ?? null,
    set: async (key, value) => { records.set(key, value); },
    remove: async key => { entered(); await new Promise(resolve => { release = resolve; }); records.delete(key); },
    keys: async () => [...records.keys()],
  });
  await cache.load('alice', 'dashboard', async () => 'private');
  const clear = cache.clearUser('alice');
  await deleting;
  const read = cache.read('alice', 'dashboard');
  let settled = false;
  read.then(() => { settled = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  release();
  await clear;
  assert.equal(await read, null);
});
