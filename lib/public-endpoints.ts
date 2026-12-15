/**
 * Which API calls may run without a signed-in session.
 *
 * The client used to demand server authorization for everything except login and
 * register. Password recovery and email confirmation are used precisely by people
 * who cannot sign in, so the guard rejected the request before it ever left the
 * device — the app then blamed the network ("Periksa koneksi") for what was a
 * local authorization check. Keeping the rule here makes it testable.
 */
const PUBLIC_POST_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/resend-verification',
  '/auth/verify-email',
] as const;

/** `/users/me` stays readable before the profile is confirmed by the server. */
const PUBLIC_GET_PATHS = ['/users/me'] as const;

export const PUBLIC_POSTS = PUBLIC_POST_PATHS;
export const PUBLIC_GETS = PUBLIC_GET_PATHS;

export function requiresServerAuthorization(path: string, method: string): boolean {
  const verb = method.toUpperCase();
  if (verb === 'POST' && (PUBLIC_POST_PATHS as readonly string[]).includes(path)) return false;
  if (verb === 'GET' && (PUBLIC_GET_PATHS as readonly string[]).includes(path)) return false;
  return true;
}
