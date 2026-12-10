import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { loadMapTrees } from '../lib/tree-map.ts';

test('loads every page and removes repeated ids', async () => {
  const pages = [];
  const trees = await loadMapTrees(async page => {
    pages.push(page);
    return page === 1 ? {items: [{id:'a'}, {id:'b'}], has_more:true} : {items: [{id:'b'}, {id:'c'}], has_more:false};
  });
  assert.deepEqual(pages, [1, 2]);
  assert.deepEqual(trees.map(tree => tree.id), ['a','b','c']);
});

test('propagates page failures rather than displaying incomplete results', async () => {
  await assert.rejects(loadMapTrees(async page => {
    if (page === 2) throw new Error('offline');
    return {items:[{id:'a'}], has_more:true};
  }), /offline/);
});
