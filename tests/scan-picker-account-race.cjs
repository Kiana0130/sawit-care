const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
test('a photo picker opened by one account cannot populate the next account', async () => {
 let resolvePicker; const picker = new Promise(r => resolvePicker = r); let account = 'alice';
 let slots = [], index = 0, effect; const react = {useState:init=>{const i=index++; if(!(i in slots)) slots[i]=init; return [slots[i],v=>slots[i]=typeof v==='function'?v(slots[i]):v];},useRef:init=>{const i=index++; return slots[i]??(slots[i]={current:init});},useEffect:fn=>{effect=fn;}};
 const jsx={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};
 const mocks={'react':react,'react/jsx-runtime':jsx,'react-native':{StyleSheet:{create:x=>x},View:'View',Text:'Text',Pressable:'Pressable',Image:'Image',ActivityIndicator:'ActivityIndicator'},'expo-router':{router:{}},'expo-image-picker':{requestMediaLibraryPermissionsAsync:async()=>({granted:true}),launchImageLibraryAsync:()=>picker},'expo-symbols':{},'expo-crypto':{},'@/lib/feedback':{},'@/lib/api':{},'@/lib/tree-rescan':{},'@/lib/scan-api':{},'@/lib/pending-scan-storage':{pendingScans:{get:async()=>null}},'@/providers/auth-provider':{useAuth:()=>({user:{id:account},tokenGeneration:account})}};
 const code=ts.transpileModule(fs.readFileSync('app/(tabs)/scan.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText; const mod={exports:{}};
 vm.runInThisContext('(function(require,module,exports){'+code+'\n})')(n=>mocks[n],mod,mod.exports);
 const render=()=>{index=0;return mod.exports.default();};
 function button(node,label){if(!node||typeof node!=='object')return; const children=[node.props?.children].flat(Infinity);if(node.type==='Pressable'&&children.some(x=>x?.props?.children===label))return node;for(const child of children){const found=button(child,label);if(found)return found;}}
 render();effect();await new Promise(setImmediate);
 const pending=button(render(),'Galeri').props.onPress(); await new Promise(setImmediate);
 account='bob';render();effect();await new Promise(setImmediate);
 resolvePicker({canceled:false,assets:[{uri:'alice-private-photo'}]}); await pending;
 assert.equal(slots[0],null,'previous account photo must not be selected in new account');
});
