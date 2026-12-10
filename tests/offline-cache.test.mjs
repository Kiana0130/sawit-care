import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createReadCache } from '../lib/offline-cache.ts';

function storage() {
  const data = new Map();
  return { data, get: async key => data.get(key) ?? null, set: async (key, value) => { data.set(key, value); }, remove: async key => { data.delete(key); } };
}

test('network result is cached per user and restored only on network failure', async () => {
  const store = storage(); const cache = createReadCache(store);
  assert.equal((await cache.load('alice', 'dashboard', async () => ({ total: 3 }))).source, 'network');
  const offline = () => Promise.reject({ status: 0 });
  const result = await cache.load('alice', 'dashboard', offline);
  assert.deepEqual(result.data, { total: 3 }); assert.equal(result.source, 'cache'); assert.ok(result.cachedAt);
  await assert.rejects(cache.load('bob', 'dashboard', offline));
  await assert.rejects(cache.load('alice', 'dashboard', () => Promise.reject({ status: 403 })));
});

test('user and resource boundaries cannot collide', async () => {
  const cache = createReadCache(storage());
  await cache.load('a-b', 'c', async () => 'private');
  await assert.rejects(cache.load('a', 'b-c', () => Promise.reject({ status: 0 })));
  await cache.load('a', 'b-c', async () => 'other');
  assert.equal((await cache.load('a-b', 'c', () => Promise.reject({ status: 0 }))).data, 'private');
});

test('corrupt and incompatible records are discarded', async () => {
  const store = storage(); const cache = createReadCache(store);
  await cache.load('a', 'dashboard', async () => 1);
  const key = [...store.data.keys()][0];
  store.data.set(key, '{');
  await assert.rejects(cache.load('a', 'dashboard', () => Promise.reject({ status: 0 })));
  assert.equal(store.data.size, 0);
});
