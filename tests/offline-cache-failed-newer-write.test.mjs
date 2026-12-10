import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadCache } from '../lib/offline-cache.ts';

test('older response cannot cache after newer network success whose cache write failed', async () => {
  const records = new Map();
  let fail = true;
  const cache = createReadCache({
    get: async k => records.get(k) ?? null,
    set: async (k, v) => { if (fail) { fail = false; throw new Error('disk error'); } records.set(k, v); },
    remove: async k => { records.delete(k); },
  });
  let finish;
  const older = cache.load('alice', 'dashboard', () => new Promise(resolve => { finish = resolve; }));
  await cache.load('alice', 'dashboard', async () => 'new');
  finish('old');
  await older;
  assert.equal(await cache.read('alice', 'dashboard'), null);
});
