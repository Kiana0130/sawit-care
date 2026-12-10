const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
test('scan screen discloses retention, privacy and recovery consequences before upload',()=>{
 const src=fs.readFileSync('app/(tabs)/scan.tsx','utf8');
 assert.match(src,/penanda pemulihan/i); assert.match(src,/browser.*tidak terenkripsi/i); assert.match(src,/keluar akun.*tidak menghapus/i); assert.match(src,/uninstall/i);
});
