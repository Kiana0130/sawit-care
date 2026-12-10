const assert = require('node:assert/strict');
const fs = require('node:fs');

const profile = fs.readFileSync('app/(tabs)/profile.tsx', 'utf8');
assert.match(profile, /router\.push\('\/help'\)/, 'Profil harus menyediakan akses ke bantuan');
const help = fs.readFileSync('app/help.tsx', 'utf8');
for (const topic of ['Bantuan', 'Scan', 'Gratis', 'PRO', 'internet']) {
  assert.ok(help.includes(topic), `FAQ harus membahas ${topic}`);
}
assert.match(help, /ScrollView/, 'FAQ harus dapat digulir');
console.log('help screen contract passed');
