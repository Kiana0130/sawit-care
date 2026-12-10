import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createReadCache } from '../lib/offline-cache.ts';

test('invalidating a resource prevents an older in-flight response restoring it', async () => {
  const records = new Map();
  const storage = { get: async k => records.get(k) ?? null, set: async (k, v) => { records.set(k, v); }, remove: async k => { records.delete(k); }, keys: async () => [...records.keys()] };
  const cache = createReadCache(storage);
  let resolve;
  const pending = cache.load('alice', 'history:all:1', () => new Promise(r => { resolve = r; }));
  await cache.clear('alice', 'history:all:1');
  resolve('old');
  await pending;
  await assert.rejects(cache.load('alice', 'history:all:1', async () => { throw { status: 0 }; }));
});
