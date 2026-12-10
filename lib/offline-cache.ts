export type CacheStorage = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  keys?(): Promise<string[]>;
  clearUser?(user: string): Promise<void>;
};
export type CacheResult<T> = { data: T; source: 'network' | 'cache'; cachedAt: string };
const version = 1;

export function createReadCache(storage: CacheStorage) {
  const generations = new Map<string, number>();
  const resourceGenerations = new Map<string, number>();
  const latestSuccessfulLoads = new Map<string, number>();
  let nextLoad = 0;
  let writes = Promise.resolve();
  function key(user: string, resource: string) {
    if (!user || !resource) throw new Error('Cache requires a user and resource');
    return `sawit-read-v1-${encodeURIComponent(JSON.stringify([user, resource]))}`;
  }
  return {
    async read<T>(user: string, resource: string): Promise<CacheResult<T> | null> {
      const offline = { status: 0 };
      try {
        return await this.load<T>(user, resource, async () => { throw offline; });
      } catch (error) {
        if (error === offline) return null;
        throw error;
      }
    },
    async load<T>(user: string, resource: string, fetchData: () => Promise<T>): Promise<CacheResult<T>> {
      const cacheKey = key(user, resource);
      const loadOrder = ++nextLoad;
      const generation = generations.get(user) ?? 0;
      const resourceGeneration = resourceGenerations.get(cacheKey) ?? 0;
      try {
        const data = await fetchData();
        const cachedAt = new Date().toISOString();
        writes = writes.catch(() => {}).then(async () => {
          if ((generations.get(user) ?? 0) === generation && (resourceGenerations.get(cacheKey) ?? 0) === resourceGeneration && loadOrder > (latestSuccessfulLoads.get(cacheKey) ?? 0)) {
            latestSuccessfulLoads.set(cacheKey, loadOrder);
            await storage.set(cacheKey, JSON.stringify({ schema_version: version, user, resource, cached_at: cachedAt, data }));
          }
        });
        try { await writes; } catch { /* cache is optional */ }
        return { data, source: 'network', cachedAt };
      } catch (error) {
        if (!error || typeof error !== 'object' || !('status' in error) || error.status !== 0) throw error;
        try {
          await writes;
          const raw = await storage.get(cacheKey);
          if (raw && (generations.get(user) ?? 0) === generation && (resourceGenerations.get(cacheKey) ?? 0) === resourceGeneration) {
            let entry;
            try { entry = JSON.parse(raw); } catch { entry = null; }
            if (entry && typeof entry === 'object' && entry.schema_version === version && entry.user === user && entry.resource === resource && typeof entry.cached_at === 'string' && Number.isFinite(Date.parse(entry.cached_at)) && 'data' in entry) {
              return { data: entry.data as T, source: 'cache', cachedAt: entry.cached_at };
            }
            writes = writes.catch(() => {}).then(async () => {
              if ((generations.get(user) ?? 0) === generation && (resourceGenerations.get(cacheKey) ?? 0) === resourceGeneration && await storage.get(cacheKey) === raw) await storage.remove(cacheKey);
            });
            await writes;
          }
        } catch { /* keep unreadable entries: storage or keychain failures may be temporary */ }
        throw error;
      }
    },
    async clear(user: string, resource: string) {
      const cacheKey = key(user, resource);
      resourceGenerations.set(cacheKey, (resourceGenerations.get(cacheKey) ?? 0) + 1);
      writes = writes.catch(() => {}).then(() => storage.remove(cacheKey));
      return writes;
    },
    async clearUser(user: string) {
      if (!user) throw new Error('Cache requires a user');
      generations.set(user, (generations.get(user) ?? 0) + 1);
      writes = writes.catch(() => {}).then(async () => {
        try {
          if (!storage.keys) throw new Error('Cache storage cannot enumerate entries');
          const prefix = `sawit-read-v1-${encodeURIComponent(JSON.stringify([user]).slice(0, -1) + ',')}`;
          for (const entry of await storage.keys()) if (entry.startsWith(prefix)) await storage.remove(entry);
        } finally {
          await storage.clearUser?.(user);
        }
      });
      return writes;
    },
  };
}

export function cacheTimeWita(iso: string): string {
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Makassar', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)) + ' WITA';
}
