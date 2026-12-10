const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
function load() {
  const code = ts.transpileModule(fs.readFileSync('lib/pending-scan.ts','utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = {exports:{}}; vm.runInThisContext('(function(exports,module){'+code+'})')(mod.exports,mod); return mod.exports;
}
test('ambiguous upload remains pending and blocks another upload until recovery', async () => {
 const {createPendingScans} = load(); const data = new Map();
 const store = {get: async k => data.get(k) ?? null, set: async (k,v) => data.set(k,v), remove: async k => data.delete(k)};
 const pending = createPendingScans(store); let calls=0;
 await assert.rejects(pending.upload('a','id',async()=>{calls++; throw Error('timeout')}));
 await assert.rejects(pending.upload('a','other',async()=>{calls++}), /pending/i);
 assert.equal(calls,1); assert.equal(await pending.get('a'),'id'); assert.equal(await pending.get('b'),null);
 assert.equal(await pending.recover('a',async id=>({id})), 'id'); assert.equal(await pending.get('a'),null);
});
test('storage failure prevents sending and failed lookup preserves pending', async () => {
 const {createPendingScans} = load(); let sent = 0;
 const broken = createPendingScans({ get: async()=>null, set: async()=>{throw Error('storage')}, remove: async()=>{} });
 await assert.rejects(broken.upload('a','id',async()=>{sent++})); assert.equal(sent,0);
 const data = new Map(); const p = createPendingScans({get:async k=>data.get(k)??null,set:async(k,v)=>data.set(k,v),remove:async k=>data.delete(k)});
 await assert.rejects(p.upload('a','id',async()=>{throw Error('timeout')}));
 await assert.rejects(p.recover('a',async()=>{throw Error('404')})); assert.equal(await p.get('a'),'id');
});
test('scan screen exposes recovery without requiring quota or photo', () => {
 const src=fs.readFileSync('app/(tabs)/scan.tsx','utf8');
 assert.match(src,/Periksa status scan/); assert.match(src,/recoverPendingScan/); assert.match(src,/Belum dapat dipastikan/);
});

test('rescan remains recoverable across restart when linking times out', async () => {
 const {createPendingScans} = load(); const data = new Map();
 const store = {get: async k => data.get(k) ?? null, set: async (k,v) => data.set(k,v), remove: async k => data.delete(k)};
 let sends = 0, links = 0;
 const first = createPendingScans(store);
 await assert.rejects(first.upload('a','client', async () => { sends++; return {id:'scan'}; }, undefined, 'tree-original', async () => { links++; throw Error('timeout'); }), /timeout/);
 const restarted = createPendingScans(store);
 await assert.rejects(restarted.upload('a','other',async()=>{sends++}), /pending/i);
 const recovered = await restarted.recoverWithTree('a', async id => { assert.equal(id,'client'); return {id:'scan'}; }, async (tree, scan) => { links++; assert.equal(tree,'tree-original'); assert.equal(scan,'scan'); });
 assert.deepEqual(recovered, {id:'scan',treeId:'tree-original'});
 assert.equal(sends,1); assert.equal(links,2); assert.equal(await restarted.get('a'),null);
});

test('ambiguous rescan upload recovers original target and retries failed link', async () => {
 const {createPendingScans} = load(); const data = new Map();
 const store = {get: async k => data.get(k) ?? null, set: async (k,v) => data.set(k,v), remove: async k => data.delete(k)};
 const p = createPendingScans(store); let sent = 0;
 await assert.rejects(p.upload('a','client',async()=>{sent++; throw Error('upload timeout')}, undefined,'original',async()=>{}));
 const restarted = createPendingScans(store);
 await assert.rejects(restarted.recoverWithTree('a',async()=>({id:'saved'}),async()=>{throw Error('link timeout')}), /link timeout/);
 assert.ok(await restarted.get('a'));
 const result = await restarted.recoverWithTree('a',async id=>{assert.equal(id,'client'); return {id:'saved'}},async(tree,id)=>{assert.equal(tree,'original'); assert.equal(id,'saved')});
 assert.deepEqual(result,{id:'saved',treeId:'original'}); assert.equal(sent,1); assert.equal(await restarted.get('a'),null);
});
