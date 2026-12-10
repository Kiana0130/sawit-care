import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createReadCache } from '../lib/offline-cache.ts';

test('clearing an account removes every resource and prevents in-flight reads restoring it', async () => {
  const records = new Map();
  const storage = { get: async k => records.get(k) ?? null, set: async (k,v) => { records.set(k,v); }, remove: async k => { records.delete(k); }, keys: async () => [...records.keys()] };
  const cache = createReadCache(storage);
  await cache.load('alice', 'history:1', async () => 1);
  await cache.load('alice', 'dashboard', async () => 2);
  await cache.load('bob', 'dashboard', async () => 3);
  let resolve;
  const pending = cache.load('alice', 'trees', () => new Promise(r => { resolve = r; }));
  await cache.clearUser('alice');
  resolve(4);
  await pending;
  assert.equal(records.size, 1);
  await assert.rejects(cache.load('alice', 'history:1', async () => { throw { status: 0 }; }));
  assert.equal((await cache.load('bob', 'dashboard', async () => { throw { status: 0 }; })).data, 3);
});
