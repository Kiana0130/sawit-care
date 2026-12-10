let serverAuthorized = false;
const listeners = new Set<(authorized: boolean) => void>();

export function setServerAuthorized(value: boolean): void {
  if (value === serverAuthorized) return;
  serverAuthorized = value;
  for (const listener of listeners) listener(value);
}
export function subscribeServerAuthorization(listener: (authorized: boolean) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function assertServerAuthorized(): void {
  if (!serverAuthorized) {
    const error = new Error('Mode offline: tindakan ini memerlukan otorisasi server.');
    throw Object.assign(error, { status: 0, code: 'NETWORK_ERROR' });
  }
}
