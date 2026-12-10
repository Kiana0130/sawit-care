import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createAttemptManager } from '../lib/payments.ts';

test('overlapping managers cannot overwrite or remove an unresolved payment attempt', async () => {
  const data = new Map();
  const store = { get: async key => data.get(key) ?? null, set: async (key, value) => { data.set(key, value); }, remove: async key => { data.delete(key); } };
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const first = createAttemptManager(store, () => 'first');
  const second = createAttemptManager(store, () => 'second');
  const request = first.create('user', undefined, async id => { entered(id); await wait; throw Error('timeout'); });
  assert.equal(await started, 'first');
  let secondCalled = false;
  await assert.rejects(second.create('user', undefined, async () => { secondCalled = true; return 'ok'; }));
  release();
  await assert.rejects(request, /timeout/);
  assert.equal(secondCalled, false);
  assert.equal(data.get('payment_attempt_user'), 'first');
});
