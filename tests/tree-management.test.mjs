import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createTreeManager } from '../lib/tree-management.ts';

test('lists the requested page using the existing tree API', async () => {
  const calls = [];
  const manager = createTreeManager(async (path, init) => { calls.push([path, init]); return { items: [], page: 2, has_more: false }; });
  assert.equal((await manager.list(2)).page, 2);
  assert.equal(calls[0][0], '/trees?page=2&page_size=20');
});

test('validates edits and sends normalized tree updates', async () => {
  const calls = [];
  const manager = createTreeManager(async (path, init) => { calls.push([path, init]); return {}; });
  await assert.rejects(manager.update('a/b', { name: ' ', latitude: '1', longitude: '2' }), /Nama/);
  await assert.rejects(manager.update('a/b', { name: 'A', latitude: '', longitude: '2' }), /Koordinat/);
  await assert.rejects(manager.update('a/b', { name: 'A', latitude: '91', longitude: '2' }), /Koordinat/);
  await manager.update('a/b', { name: ' A ', latitude: '-1.5', longitude: '120' });
  assert.equal(calls[0][0], '/trees/a%2Fb');
  assert.deepEqual(JSON.parse(calls[0][1].body), { name: 'A', latitude: -1.5, longitude: 120 });
});

test('deletes only the selected tree', async () => {
  const calls = [];
  const manager = createTreeManager(async (path, init) => { calls.push([path, init]); });
  await manager.remove('a/b');
  assert.deepEqual(calls, [['/trees/a%2Fb', { method: 'DELETE' }]]);
});
