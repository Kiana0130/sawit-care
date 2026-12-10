const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(path, mocks) {
 const code = ts.transpileModule(fs.readFileSync(path,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const mod = {exports:{}};
 vm.runInThisContext('(function(require,module,exports){'+code+'\n})')(n => { if (!(n in mocks)) throw Error(n); return mocks[n]; },mod,mod.exports);
 return mod.exports;
}
test('recovery button retries original rescan link and navigates to saved scan', async () => {
 const {createPendingScans} = load('lib/pending-scan.ts',{});
 const data = new Map(); const store = {get:async k=>data.get(k)??null,set:async(k,v)=>data.set(k,v),remove:async k=>data.delete(k)};
 const pending = createPendingScans(store);
 await assert.rejects(pending.upload('user','client',async()=>{throw Error('timeout')},undefined,'original',async()=>{}));
 let slots=[], index=0, effect; const messages=[], routes=[], links=[]; let fail=true;
 const react={useState:init=>{let i=index++; if (!(i in slots)) slots[i]=init; return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v}];},useRef:init=>{let i=index++; return slots[i]??(slots[i]={current:init});},useEffect:fn=>{effect=fn;}};
 const jsx={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props}),Fragment:'fragment'};
 const mocks={'react':react,'react/jsx-runtime':jsx,'react-native':{StyleSheet:{create:x=>x},View:'View',Text:'Text',Pressable:'Pressable',Image:'Image',ActivityIndicator:'ActivityIndicator'},'expo-router':{router:{push:x=>routes.push(x)}},'expo-image-picker':{},'expo-symbols':{},'expo-crypto':{},'@/lib/feedback':{showMessage:(...x)=>messages.push(x)},'@/lib/api':{request:()=>{}},'@/lib/tree-rescan':{attachScanToTree:async(_,tree,id)=>{links.push([tree,id]); if(fail) throw Error('timeout');}},'@/lib/scan-api':{getScanByClientId:async id=>{assert.equal(id,'client');return {id:'saved'};}},'@/lib/pending-scan-storage':{pendingScans:pending},'@/providers/auth-provider':{useAuth:()=>({user:{id:'user'}})}};
 const Screen=load('app/(tabs)/scan.tsx',mocks).default;
 const render=()=>{index=0; return Screen({treeId:'different'});};
 render(); effect(); await new Promise(setImmediate);
 function button(node,label){if(!node||typeof node!=='object') return; const children=[node.props?.children].flat(Infinity); if(node.type==='Pressable' && children.some(x=>x?.props?.children===label)) return node; for(const child of children){const found=button(child,label);if(found)return found;}}
 const recovery = button(render(),'Periksa status scan');
 const risky = button(render(),'Mulai scan baru meski berisiko duplikat');
 const submit = button(render(),'Simpan Foto Scan');
 assert.equal(recovery.props.accessibilityRole, 'button');
 assert.equal(risky.props.accessibilityRole, 'button');
 const flatten = value => Object.assign({}, ...[value].flat(Infinity).filter(Boolean));
 const recoveryStyle = flatten(recovery.props.style({pressed:false}));
 const riskyStyle = flatten(risky.props.style({pressed:false}));
 assert.ok(recoveryStyle.minHeight >= 44 && riskyStyle.minHeight >= 44);
 assert.notEqual(recoveryStyle.backgroundColor, riskyStyle.backgroundColor);
 assert.equal(submit.props.disabled, true);
 assert.equal(submit.props.accessibilityState.disabled, true);
 assert.notEqual(flatten(submit.props.style({pressed:false})).backgroundColor, recoveryStyle.backgroundColor);
 await recovery.props.onPress();
 assert.equal(messages.at(-1)[0],'Belum dapat dipastikan'); assert.ok(await pending.get('user')); assert.equal(routes.length,0);
 fail=false; await button(render(),'Periksa status scan').props.onPress();
 assert.deepEqual(links,[['original','saved'],['original','saved']]);
 assert.deepEqual(routes,[{pathname:'/scan-detail',params:{id:'saved',treeId:'original'}}]);
 assert.equal(await pending.get('user'),null);
});