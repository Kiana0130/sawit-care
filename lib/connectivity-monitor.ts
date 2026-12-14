import { AppState, type AppStateStatus } from 'react-native';

/**
 * Live connectivity monitor.
 *
 * The app derived "offline" only from a failed request, so turning mobile data
 * off changed nothing on screen until the user triggered an action — the banner
 * looked missing and a manual refresh was the only way to make it appear. It
 * also never recovered on its own.
 *
 * A lightweight probe against the API's health endpoint makes the state live
 * without pulling in a native network-observer dependency (which would force a
 * rebuild and is not available in Expo Go). Probing is cheap, so it runs slowly
 * while the connection works and quickly while it is down.
 */

const ONLINE_INTERVAL_MS = 60_000;
const OFFLINE_INTERVAL_MS = 8_000;
const PROBE_TIMEOUT_MS = 5_000;

function healthUrl(): string {
  const base = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '') ?? 'http://localhost:8000/v1';
  return `${base}/health`;
}

/** True when the API answered, regardless of the payload. */
export async function probeApi(): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(healthUrl(), { method: 'GET', signal: controller.signal, headers: { Accept: 'application/json' } });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Probe now, whenever the app returns to the foreground, and on a repeating
 * interval. `onChange` fires only when the answer actually changes.
 */
export function startConnectivityMonitor(onChange: (online: boolean) => void): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let online = true;

  const schedule = () => {
    if (cancelled) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(run, online ? ONLINE_INTERVAL_MS : OFFLINE_INTERVAL_MS);
  };

  const run = async () => {
    if (cancelled) return;
    const reachable = await probeApi();
    if (cancelled) return;
    if (reachable !== online) {
      online = reachable;
      onChange(reachable);
    }
    schedule();
  };

  const onAppState = (state: AppStateStatus) => {
    // A phone that was asleep may have changed networks entirely.
    if (state === 'active') void run();
  };

  void run();
  const subscription = AppState.addEventListener('change', onAppState);

  return () => {
    cancelled = true;
    if (timer) clearTimeout(timer);
    subscription.remove();
  };
}
