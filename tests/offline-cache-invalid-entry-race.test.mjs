import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadCache } from '../lib/offline-cache.ts';

test('a stale invalid read cannot delete a newer cached response', async () => {
  const records = new Map();
  let release, started;
  const ready = new Promise(resolve => { started = resolve; });
  let block = false;
  const cache = createReadCache({
    get: async k => { const value = records.get(k); if (block) { started(); await new Promise(resolve => { release = resolve; }); } return value ?? null; },
    set: async (k, v) => { records.set(k, v); },
    remove: async k => { records.delete(k); },
  });
  await cache.load('alice', 'dashboard', async () => 'initial');
  const key = [...records.keys()][0];
  records.set(key, '{bad json');
  block = true;
  const pending = cache.read('alice', 'dashboard');
  await ready;
  await cache.load('alice', 'dashboard', async () => 'new');
  block = false;
  release();
  await pending;
  assert.equal((await cache.read('alice', 'dashboard')).data, 'new');
});
