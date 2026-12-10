import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { attachScanToTree, rescanDestination } from '../lib/tree-rescan.ts';

test('association uses the owned tree and scan endpoint', async () => {
  const calls = [];
  await attachScanToTree(async (...args) => { calls.push(args); }, 'tree 1', 'scan 1');
  assert.deepEqual(calls, [['/trees/tree%201/scans/scan%201', { method: 'PUT' }]]);
});

test('association failures propagate for safe retry', async () => {
  await assert.rejects(attachScanToTree(async () => { throw Error('offline'); }, 'tree', 'scan'), /offline/);
});

test('rescan destination retains the selected tree', () => {
  assert.deepEqual(rescanDestination('tree-1'), { pathname: '/tree-rescan', params: { id: 'tree-1' } });
});
