type Store = { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<unknown>; remove(key: string): Promise<unknown> };
type Pending = { clientId: string; treeId?: string };

export function createPendingScans(store: Store) {
  const busy = new Set<string>();
  const key = (user: string) => `pending-scan-v1-${user}`;
  const get = (user: string) => store.get(key(user));
  function decode(value: string): Pending {
    if (!value.startsWith('{')) return { clientId: value };
    const parsed = JSON.parse(value) as Pending;
    if (typeof parsed.clientId !== 'string' || !parsed.clientId || typeof parsed.treeId !== 'string' || !parsed.treeId) throw new Error('Invalid pending scan');
    return parsed;
  }
  async function exclusive<T>(user: string, action: () => Promise<T>): Promise<T> {
    if (!user || busy.has(user)) throw new Error('Pending scan operation already in progress');
    busy.add(user);
    try { return await action(); } finally { busy.delete(user); }
  }
  async function recoverWithTree<T extends { id: string }>(user: string, lookup: (id: string) => Promise<T>, link: (treeId: string, scanId: string) => Promise<unknown>) {
    return exclusive(user, async () => {
      const value = await get(user);
      if (!value) throw new Error('No pending scan');
      const pending = decode(value);
      const found = await lookup(pending.clientId);
      if (pending.treeId) await link(pending.treeId, found.id);
      await store.remove(key(user));
      return { id: found.id, ...(pending.treeId ? { treeId: pending.treeId } : {}) };
    });
  }
  return {
    get,
    upload: <T extends { id: string }>(user: string, id: string, send: () => Promise<T>, definitive?: (error: unknown) => boolean, treeId?: string, link?: (treeId: string, scanId: string) => Promise<unknown>) => exclusive(user, async () => {
      if (await get(user)) throw new Error('Pending scan exists');
      if (treeId && !link) throw new Error('Missing tree link handler');
      await store.set(key(user), treeId ? JSON.stringify({ clientId: id, treeId }) : id);
      let result: T;
      try { result = await send(); } catch (error) {
        if (definitive?.(error)) await store.remove(key(user));
        throw error;
      }
      if (treeId && link) await link(treeId, result.id);
      await store.remove(key(user));
      return result;
    }),
    recoverWithTree,
    recover: async <T extends { id: string }>(user: string, lookup: (id: string) => Promise<T>) => {
      const result = await recoverWithTree(user, lookup, async () => { throw new Error('Tree link handler required'); });
      return result.id;
    },
    discard: (user: string) => exclusive(user, async () => { await store.remove(key(user)); }),
  };
}