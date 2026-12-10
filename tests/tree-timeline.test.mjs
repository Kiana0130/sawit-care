import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { loadTreeTimeline, treeTimelineDestination } from '../lib/tree-timeline.ts';

test('encodes a continuation cursor instead of a shifting page offset', async () => {
  const calls = [];
  await loadTreeTimeline(async path => { calls.push(path); return { items: [], page: 1, page_size: 20, total: 0, has_more: false, next_cursor: null }; }, 'tree-1', 'a+/=');
  assert.deepEqual(calls, ['/trees/tree-1/timeline?page_size=20&cursor=a%2B%2F%3D']);
});

test('loads the first tree timeline page through the authenticated client', async () => {
  const calls = [];
  const result = { items: [], page: 2, page_size: 20, total: 0, has_more: false };
  assert.equal(await loadTreeTimeline(async path => { calls.push(path); return result; }, 'tree/one'), result);
  assert.deepEqual(calls, ['/trees/tree%2Fone/timeline?page_size=20']);
});

test('exports a typed destination carrying the tree ID', () => {
  assert.deepEqual(treeTimelineDestination('tree-1'), { pathname: '/tree-timeline', params: { id: 'tree-1' } });
});

test('requests newest first for the rescan reference', async () => {
  const calls = [];
  await loadTreeTimeline(async path => { calls.push(path); return { items: [], page: 1, page_size: 20, total: 0, has_more: false }; }, 'tree-1', null, 'newest');
  assert.deepEqual(calls, ['/trees/tree-1/timeline?page_size=20&order=newest']);
});
