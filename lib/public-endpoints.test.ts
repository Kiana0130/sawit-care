import { describe, expect, it } from 'vitest';
import { requiresServerAuthorization } from '@/lib/public-endpoints';

describe('public-endpoints', () => {
  it('lets password recovery run with no session', () => {
    // The regression: these required authorization, so a signed-out user's request
    // never left the device and the app showed "Periksa koneksi" instead.
    expect(requiresServerAuthorization('/auth/forgot-password', 'POST')).toBe(false);
    expect(requiresServerAuthorization('/auth/reset-password', 'POST')).toBe(false);
    expect(requiresServerAuthorization('/auth/resend-verification', 'POST')).toBe(false);
    expect(requiresServerAuthorization('/auth/verify-email', 'POST')).toBe(false);
    expect(requiresServerAuthorization('/auth/login', 'POST')).toBe(false);
    expect(requiresServerAuthorization('/auth/register', 'POST')).toBe(false);
  });

  it('still requires a session for real account data', () => {
    for (const [path, method] of [
      ['/scans', 'POST'],
      ['/trees', 'GET'],
      ['/payments', 'POST'],
      ['/reports/pdf', 'GET'],
      ['/users/me/password', 'POST'],
    ] as const) {
      expect(requiresServerAuthorization(path, method)).toBe(true);
    }
  });

  it('accepts only the documented verb for a public path', () => {
    // A public POST must not become a public GET, or the rule silently widens.
    expect(requiresServerAuthorization('/auth/reset-password', 'GET')).toBe(true);
    expect(requiresServerAuthorization('/users/me', 'POST')).toBe(true);
  });
});
