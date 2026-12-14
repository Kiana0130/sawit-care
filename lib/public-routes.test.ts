import { describe, expect, it } from 'vitest';
import { isEntryRoute, isPublicRoute } from '@/lib/public-routes';

describe('public-routes', () => {
  it('lets a signed-out user reach password recovery', () => {
    // The regression: these were not public, so "Lupa password?" and the emailed
    // reset link both redirected to /login and the flow could never start.
    expect(isPublicRoute('/forgot-password')).toBe(true);
    expect(isPublicRoute('/reset-password')).toBe(true);
    expect(isPublicRoute('/verify-email')).toBe(true);
  });

  it('still keeps the app itself behind a session', () => {
    for (const path of ['/(tabs)', '/(tabs)/scan', '/payments', '/report', '/scan-detail', '/tree-timeline']) {
      expect(isPublicRoute(path)).toBe(false);
    }
  });

  it('tolerates a trailing slash and casing', () => {
    expect(isPublicRoute('/forgot-password/')).toBe(true);
    expect(isPublicRoute('/Reset-Password')).toBe(true);
  });

  it('bounces a signed-in user only from the entry screens', () => {
    expect(isEntryRoute('/login')).toBe(true);
    expect(isEntryRoute('/register')).toBe(true);
    // A signed-in user must still be able to open these from an email.
    expect(isEntryRoute('/reset-password')).toBe(false);
    expect(isEntryRoute('/verify-email')).toBe(false);
  });
});
