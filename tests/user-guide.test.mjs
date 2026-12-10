import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openUserGuide } from '../lib/user-guide-core.ts';

test('native shares only a local PDF with the correct type', async () => {
  const calls = [];
  await openUserGuide({ platform: 'android', available: async () => true, load: async () => 'file:///cache/guide.pdf', share: async (...args) => calls.push(args), download: () => assert.fail('web only') });
  assert.deepEqual(calls, [['file:///cache/guide.pdf', { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Panduan Pengguna Sawit Care' }]]);
});

test('unavailable sharing and non-local asset fail safely', async () => {
  let shared = false;
  const deps = { platform: 'ios', available: async () => false, load: async () => 'https://example.com/file.pdf', share: async () => { shared = true; }, download: () => {} };
  await assert.rejects(openUserGuide(deps));
  await assert.rejects(openUserGuide({ ...deps, available: async () => true }));
  assert.equal(shared, false);
});

test('web uses a browser download rather than native sharing', async () => {
  let downloaded = false;
  await openUserGuide({ platform: 'web', download: () => { downloaded = true; }, available: async () => assert.fail(), load: async () => assert.fail(), share: async () => assert.fail() });
  assert.equal(downloaded, true);
});
