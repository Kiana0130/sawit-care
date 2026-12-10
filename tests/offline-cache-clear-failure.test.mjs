import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadCache } from '../lib/offline-cache.ts';

test('clearUser destroys encryption key even when deleting a cache file fails', async () => {
  const entries = new Map();
  let keyExists = true;
  const cache = createReadCache({
    get: async key => entries.get(key) ?? null,
    set: async (key, value) => { entries.set(key, value); },
    keys: async () => [...entries.keys()],
    remove: async () => { throw new Error('file deletion failed'); },
    clearUser: async () => { keyExists = false; },
  });
  await cache.load('alice', 'dashboard', async () => 'data');
  await assert.rejects(cache.clearUser('alice'), /file deletion failed/);
  assert.equal(keyExists, false);
});

test('clearUser rejects when encryption key deletion fails even after file removal', async () => {
  const entries = new Map();
  const cache = createReadCache({
    get: async key => entries.get(key) ?? null,
    set: async (key, value) => { entries.set(key, value); },
    keys: async () => [...entries.keys()],
    remove: async key => { entries.delete(key); },
    clearUser: async () => { throw new Error('key deletion failed'); },
  });
  await cache.load('alice', 'dashboard', async () => 'data');
  await assert.rejects(cache.clearUser('alice'), /key deletion failed/);
  assert.equal(entries.size, 0);
});
