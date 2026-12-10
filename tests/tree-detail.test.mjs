import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { loadTreeDetail } from '../lib/tree-detail.ts';

test('loads the exact linked tree through the authenticated request', async () => {
  const calls = [];
  const tree = { id: 'tree-1', name: 'Pohon A', latitude: -1.5, longitude: 120.2 };
  const result = await loadTreeDetail(async path => { calls.push(path); return tree; }, 'tree-1');
  assert.deepEqual(calls, ['/trees/tree-1']);
  assert.deepEqual(result, tree);
});

test('propagates request failure rather than showing stale coordinates', async () => {
  await assert.rejects(loadTreeDetail(async () => { throw new Error('offline'); }, 'tree-1'), /offline/);
});
