import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createTreeMarker } from '../lib/tree-marking.ts';

test('retry after failed association reuses created tree and location', async () => {
  const calls = []; const data = new Map();
  let fail = true;
  const marker = createTreeMarker({
    storage: { get: async k => data.get(k) ?? null, set: async (k,v) => data.set(k,v), remove: async k => data.delete(k) },
    randomId: () => 'tree-1',
    locate: async () => { calls.push('location'); return { latitude: -1, longitude: 120 }; },
    create: async data => { calls.push(data); return { id: 'tree-1' }; },
    associate: async (tree, scan) => { calls.push([tree, scan]); if (fail) { fail = false; throw Error('offline'); } },
  });
  await assert.rejects(marker.mark('scan-1', 'Pohon 1', 'user-a'));
  assert.equal(marker.pendingTreeId(), 'tree-1');
  await marker.mark('scan-1', 'Pohon 1', 'user-a');
  assert.deepEqual(calls, ['location', { id: 'tree-1', name: 'Pohon 1', latitude: -1, longitude: 120 }, ['tree-1', 'scan-1'], { id: 'tree-1', name: 'Pohon 1', latitude: -1, longitude: 120 }, ['tree-1', 'scan-1']]);
});


test('restarts retry same persisted tree after uncertain create', async () => {
  const data = new Map(); const sent = []; let fail = true;
  const deps = { storage: { get: async k => data.get(k) ?? null, set: async (k,v) => data.set(k,v), remove: async k => data.delete(k) }, randomId: () => 'tree-uuid', locate: async () => ({latitude: 1, longitude: 2}), create: async x => { sent.push(x); if (fail) { fail = false; throw Error('timeout'); } return {id:x.id}; }, associate: async () => {} };
  await assert.rejects(createTreeMarker(deps).mark('scan-1', 'Palm', 'user-a'));
  assert.equal(await createTreeMarker(deps).mark('scan-1', 'changed', 'user-a'), 'tree-uuid');
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(data.size, 0);
});


test('account-scoped attempts do not reuse another account operation', async () => {
  const data = new Map(); let count = 0; const ids = [];
  const deps = { storage: { get: async k => data.get(k) ?? null, set: async (k,v) => data.set(k,v), remove: async () => {} }, randomId: () => `id-${++count}`, locate: async () => ({latitude:1, longitude:2}), create: async x => { ids.push(x.id); return {id:x.id}; }, associate: async () => { throw Error('timeout'); } };
  await assert.rejects(createTreeMarker(deps).mark('scan-1', 'Palm', 'user-a'));
  await assert.rejects(createTreeMarker(deps).mark('scan-1', 'Palm', 'user-b'));
  assert.deepEqual(ids, ['id-1', 'id-2']);
});

test('a failed durable write prevents create', async () => {
  let created = false;
  const marker = createTreeMarker({ storage: {get: async () => null, set: async () => {throw Error('unavailable');}, remove: async () => {}}, randomId: () => 'id', locate: async () => ({latitude:1, longitude:2}), create: async () => {created = true; return {id:'id'};}, associate: async () => {} });
  await assert.rejects(marker.mark('scan-1', 'Palm', 'user-a'));
  assert.equal(created, false);
});


test('concurrent marker instances cannot create two trees for one scan', async () => {
  const data = new Map(); let release; const gate = new Promise(resolve => { release = resolve; });
  let locations = 0; let ids = 0;
  const deps = { storage: {get: async k => data.get(k) ?? null, set: async (k,v) => data.set(k,v), remove: async k => data.delete(k)}, randomId: () => `id-${++ids}`, locate: async () => { locations++; await gate; return {latitude:1, longitude:2}; }, create: async x => ({id:x.id}), associate: async () => {} };
  const first = createTreeMarker(deps).mark('scan', 'Palm', 'user');
  const second = createTreeMarker(deps).mark('scan', 'Palm', 'user');
  const resultPromise = Promise.allSettled([first, second]);
  await new Promise(resolve => setImmediate(resolve));
  release();
  const result = await resultPromise;
  assert.equal(result.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(locations, 1);
});
