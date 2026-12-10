import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createReadCache } from '../lib/offline-cache.ts';

test('cache-only reads cached data without a network request and isolates users', async () => {
  const data = new Map();
  const cache = createReadCache({ get: async k => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); }, remove: async k => { data.delete(k); } });
  await cache.load('alice', 'dashboard', async () => 42);
  assert.equal((await cache.read('alice', 'dashboard')).data, 42);
  assert.equal(await cache.read('bob', 'dashboard'), null);
});
