import test from 'node:test';
import assert from 'node:assert/strict';
import { imageQualityErrorMessage, serverImageQualityMessage } from '../lib/image-quality-errors.ts';

test('structured quality response is interpreted for both upload transports', () => {
  const payload = { error: { code: 'IMAGE_NOT_VALID', details: { reasons: ['too_dark'] } } };
  assert.match(serverImageQualityMessage(payload), /pencahayaan/i);
  assert.equal(serverImageQualityMessage({ detail: 'IMAGE_NOT_VALID' }), undefined);
});

test('server quality reasons give actionable advice without claiming certainty', () => {
  const message = imageQualityErrorMessage(['too_dark', 'blurry']);
  assert.match(message, /mungkin/i);
  assert.match(message, /pencahayaan/i);
  assert.match(message, /fokus/i);
});

test('unknown or malformed reasons use a safe retry message', () => {
  assert.match(imageQualityErrorMessage(['<untrusted>']), /foto lagi/i);
  assert.doesNotMatch(imageQualityErrorMessage(['<untrusted>']), /<untrusted>/);
  assert.match(imageQualityErrorMessage(null), /foto lagi/i);
});
