const WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type Entitlement = { plan: string; subscription_end_date: string | null };

/** Local wall-clock policy only; the server remains authoritative. */
export function visibleCachedScan(scan: { scanned_at: string }, user: Entitlement, cachedAt: string, now = Date.now()): boolean {
  const scanned = Date.parse(scan.scanned_at);
  const saved = Date.parse(cachedAt);
  if (!Number.isFinite(scanned) || !Number.isFinite(saved) || !Number.isFinite(now)) return false;
  const expiry = user.subscription_end_date ? Date.parse(user.subscription_end_date) : NaN;
  if (user.plan === 'pro' && Number.isFinite(expiry) && expiry > now && now >= saved) return true;
  return now >= saved && scanned >= now - WINDOW_MS && scanned <= now;
}
