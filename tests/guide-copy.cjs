const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

test('guide PDF preserves safety limitations and matches current user-facing copy', () => {
  const guide = JSON.parse(fs.readFileSync('docs/panduan-pengguna.json', 'utf8'));
  const source = guide.elements.map(element => element.text || '').join(' ').replace(/&amp;/g, '&');
  const pdf = execFileSync('pdftotext', ['docs/panduan-pengguna.pdf', '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ');
  for (const phrase of ['Model AI belum tersedia', 'Pemeriksaan belum terkalibrasi', 'mode uji coba Midtrans sandbox', 'Jangan gunakan rekening bank', 'Pembayaran sandbox & riwayat']) {
    assert.ok(source.includes(phrase), `missing from source: ${phrase}`);
    assert.ok(pdf.includes(phrase), `missing from PDF: ${phrase}`);
  }
  assert.doesNotMatch(source, /versi pengembangan|masih dalam pengembangan/i);
  assert.doesNotMatch(pdf, /versi pengembangan|masih dalam pengembangan/i);
});

test('dashboard does not promise detection or improved harvest', () => {
  const source = fs.readFileSync('app/(tabs)/index.tsx', 'utf8');
  assert.doesNotMatch(source, /deteksi dini|panen lebih baik/i);
  assert.match(source, /Hasil diagnosis belum tersedia/);
});
