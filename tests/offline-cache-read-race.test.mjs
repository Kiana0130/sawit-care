import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createReadCache } from '../lib/offline-cache.ts';

test('in-flight offline fallback is rejected after the user cache is cleared', async () => {
  const records = new Map();
  let release;
  const storage = { get: async k => { const value = records.get(k); await new Promise(r => { release = r; }); return value ?? null; }, set: async (k, v) => { records.set(k, v); }, remove: async k => { records.delete(k); }, keys: async () => [...records.keys()] };
  const cache = createReadCache(storage);
  await cache.load('alice', 'dashboard', async () => 'private');
  const pending = cache.load('alice', 'dashboard', async () => { throw { status: 0 }; });
  while (!release) await Promise.resolve();
  await cache.clearUser('alice');
  release();
  await assert.rejects(pending);
});
