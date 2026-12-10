const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'); const ts=require('typescript'); const vm=require('node:vm'); const crypto=require('node:crypto');
function load(platform, records, failRemove=false) {
 const source=ts.transpileModule(fs.readFileSync('lib/pending-scan-storage.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 const localStorage={getItem:k=>records.get(k)??null,setItem:(k,v)=>records.set(k,v),removeItem:k=>{if(failRemove)throw Error('remove');records.delete(k)}};
 const secure={getItemAsync:async k=>records.get(k)??null,setItemAsync:async(k,v)=>records.set(k,v),deleteItemAsync:async k=>{if(failRemove)throw Error('remove');records.delete(k)},WHEN_UNLOCKED_THIS_DEVICE_ONLY:1};
 const core=ts.transpileModule(fs.readFileSync('lib/pending-scan.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 const cm={exports:{}}; vm.runInThisContext('(function(exports,module){'+core+'})')(cm.exports,cm);
 const mocks={'react-native':{Platform:{OS:platform}},'expo-secure-store':secure,'expo-crypto':{CryptoDigestAlgorithm:{SHA256:'SHA-256'},digestStringAsync:async(_,s)=>crypto.createHash('sha256').update(s).digest('hex')},'./pending-scan':cm.exports};
 const m={exports:{}};vm.runInNewContext('(function(require,module,exports,localStorage){'+source+'})')(n=>mocks[n],m,m.exports,localStorage);return m.exports.pendingScans;
}
test('new web markers do not expose account identity in storage keys and remain recoverable after restart',async()=>{
 const records=new Map();const p=load('web',records);await assert.rejects(p.upload('alice@example.com','client',async()=>{throw Error('timeout')}));
 assert.equal([...records.keys()].some(k=>k.includes('alice@example.com')),false);
 assert.equal(await load('web',records).get('alice@example.com'),'client');
});
test('native unresolved markers survive restart and migrate without plaintext account keys',async()=>{
 const records=new Map([['pending-scan-v1-alice','client']]);
 const p=load('ios',records); assert.equal(await p.get('alice'),'client');
 assert.equal(records.has('pending-scan-v1-alice'),false);
 assert.equal(await load('ios',records).get('alice'),'client');
});
test('conflicting legacy and new markers fail closed without deleting either',async()=>{
 const target='pending-scan-v2-'+crypto.createHash('sha256').update('alice').digest('hex');
 const records=new Map([['pending-scan-v1-alice','old'],[target,'new']]);
 await assert.rejects(load('web',records).get('alice'),/conflict/i);
 assert.equal(records.get('pending-scan-v1-alice'),'old'); assert.equal(records.get(target),'new');
});
test('legacy pending markers are migrated without losing recoverability on cleanup failure',async()=>{
 const records=new Map([['pending-scan-v1-alice','client']]);
 await assert.rejects(load('web',records,true).get('alice'));
 assert.equal(records.get('pending-scan-v1-alice'),'client');
 assert.equal(await load('web',records).get('alice'),'client');
 assert.equal(records.has('pending-scan-v1-alice'),false);
});
