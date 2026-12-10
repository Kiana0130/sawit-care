const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

test('rescan offers the complete timeline for the selected tree', () => {
  let slot = 0; const values = [{key:'tree-7:0',tree:{id:'tree-7',name:'Sawit'}}]; const pushed = [];
  const jsx = { jsx:(type,props)=>({type,props}), jsxs:(type,props)=>({type,props}) };
  const mocks = { 'react/jsx-runtime':jsx, react:{useState(init){const i=slot++; return [i in values ? values[i] : init,()=>{}]},useEffect(){}},
    'react-native':{ActivityIndicator:'ActivityIndicator',Pressable:'Pressable',StyleSheet:{create:x=>x},Text:'Text',View:'View'},
    'expo-router':{useLocalSearchParams:()=>({id:'tree-7'}),router:{push:x=>pushed.push(x)}},
    '@/lib/api':{},'@/lib/tree-detail':{},'@/lib/tree-timeline':{treeTimelineDestination:id=>({pathname:'/tree-timeline',params:{id}})},'@/lib/scan-api':{},'./(tabs)/scan':{} };
  const code=ts.transpileModule(fs.readFileSync('app/tree-rescan.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const mod={exports:{}}; vm.runInThisContext('(function(require,module,exports){'+code+'\n})')(name=>mocks[name],mod,mod.exports);
  const tree=mod.exports.default();
  function find(node){if(!node||typeof node!=='object')return; if(node.type==='Pressable' && JSON.stringify(node.props.children).includes('Lihat semua foto')) return node; for(const child of [node.props?.children].flat(Infinity)){const found=find(child);if(found)return found}}
  const button=find(tree); assert.ok(button); button.props.onPress();
  assert.deepEqual(pushed,[{pathname:'/tree-timeline',params:{id:'tree-7'}}]);
});
