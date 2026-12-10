import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProfileFields } from '../lib/profile-validation.ts';

test('menampilkan kesalahan nama dan email secara bersamaan', () => {
  const result = validateProfileFields(' ', 'salah');
  assert.ok(result.errors.name);
  assert.ok(result.errors.email);
  assert.equal(result.value, null);
});

test('mengembalikan nilai bersih dan kesalahan kosong untuk profil valid', () => {
  assert.deepEqual(validateProfileFields(' Budi ', ' BUDI@example.com '), {
    value: { name: 'Budi', email: 'budi@example.com' }, errors: {},
  });
});
