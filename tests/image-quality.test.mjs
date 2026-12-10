import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateJpeg } from '../lib/image-quality-core.ts';

for (const [name, expected] of [['dark', 'dark'], ['bright', 'bright'], ['blurry', 'blur'], ['good', 'ok']]) {
  test(`${name} JPEG is classified as ${expected}`, () => {
    const bytes = readFileSync(new URL(`./fixtures/image-quality/${name}.jpg`, import.meta.url));
    assert.equal(evaluateJpeg(bytes).reason, expected);
  });
}
test('corrupt JPEG fails closed', () => {
  assert.equal(evaluateJpeg(new Uint8Array([1, 2, 3])).reason, 'invalid');
});
