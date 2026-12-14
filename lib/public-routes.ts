/**
 * Which screens may be shown before anyone is signed in.
 *
 * `/forgot-password` and `/reset-password` were missing from this list, so the
 * "Lupa password?" link and the emailed reset deep link both bounced straight
 * back to the login screen — the recovery flow could never be reached. Keeping
 * the decision here, free of React Native imports, makes it testable.
 */
const PUBLIC = ['/login', '/register', '/forgot-password', '/reset-password', '/verify-email'] as const;

/** Screens that a signed-in user should be pushed away from. */
const ENTRY_ONLY = ['/login', '/register'] as const;

export const PUBLIC_ROUTES = PUBLIC;
export const ENTRY_ROUTES = ENTRY_ONLY;

function normalize(pathname: string): string {
  if (!pathname) return '/';
  const trimmed = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  return trimmed.toLowerCase();
}

/** True when the screen is reachable without a session. */
export function isPublicRoute(pathname: string): boolean {
  return (PUBLIC as readonly string[]).includes(normalize(pathname));
}

/** True when a signed-in user should be redirected to the app instead. */
export function isEntryRoute(pathname: string): boolean {
  return (ENTRY_ONLY as readonly string[]).includes(normalize(pathname));
}
