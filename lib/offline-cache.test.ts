import { describe, expect, it } from 'vitest';
import { createReadCache, type CacheStorage } from '@/lib/offline-cache';

/** In-memory storage so the cache logic can be exercised without a device. */
function memoryStorage(): CacheStorage & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    async get(key) { return entries.get(key) ?? null; },
    async set(key, value) { entries.set(key, value); },
    async remove(key) { entries.delete(key); },
    async keys() { return [...entries.keys()]; },
    async clearUser() { /* per-user keys are removed by clearUser below */ },
  };
}

const offline = () => Object.assign(new Error('offline'), { status: 0 });

describe('createReadCache', () => {
  it('returns network data and records it for later offline reads', async () => {
    const storage = memoryStorage();
    const cache = createReadCache(storage);
    const first = await cache.load('user-1', 'dashboard', async () => ({ total: 3 }));
    expect(first.source).toBe('network');
    expect(first.data).toEqual({ total: 3 });
    expect(storage.entries.size).toBe(1);
  });

  it('serves the stored copy when the network fails', async () => {
    const cache = createReadCache(memoryStorage());
    await cache.load('user-1', 'dashboard', async () => ({ total: 3 }));
    const offlineRead = await cache.load('user-1', 'dashboard', async () => { throw offline(); });
    expect(offlineRead.source).toBe('cache');
    expect(offlineRead.data).toEqual({ total: 3 });
  });

  it('does not leak one account cache into another', async () => {
    const storage = memoryStorage();
    const cache = createReadCache(storage);
    await cache.load('user-1', 'history:1', async () => ({ items: ['a'] }));
    // user-2 has no entry, so an offline read must fail rather than return user-1 data.
    await expect(cache.load('user-2', 'history:1', async () => { throw offline(); })).rejects.toMatchObject({ status: 0 });
  });

  it('keeps resources separate for the same account', async () => {
    const cache = createReadCache(memoryStorage());
    await cache.load('user-1', 'history:1', async () => ({ items: ['page-1'] }));
    await expect(cache.load('user-1', 'history:2', async () => { throw offline(); })).rejects.toMatchObject({ status: 0 });
  });

  it('rejects a non-network error instead of masking it as offline', async () => {
    const cache = createReadCache(memoryStorage());
    const serverError = Object.assign(new Error('boom'), { status: 500 });
    await expect(cache.load('user-1', 'dashboard', async () => { throw serverError; })).rejects.toBe(serverError);
  });

  it('read() returns null offline instead of throwing', async () => {
    const cache = createReadCache(memoryStorage());
    expect(await cache.read('user-1', 'dashboard')).toBeNull();
  });

  it('drops an entry written by an older schema version', async () => {
    const storage = memoryStorage();
    const cache = createReadCache(storage);
    const [key] = await (async () => {
      await cache.load('user-1', 'dashboard', async () => ({ total: 1 }));
      return [...storage.entries.keys()];
    })();
    storage.entries.set(key, JSON.stringify({ schema_version: 0, user: 'user-1', resource: 'dashboard', cached_at: new Date().toISOString(), data: { total: 99 } }));
    await expect(cache.load('user-1', 'dashboard', async () => { throw offline(); })).rejects.toMatchObject({ status: 0 });
  });

  it('clearUser removes that account entries and keeps others', async () => {
    const storage = memoryStorage();
    const cache = createReadCache(storage);
    await cache.load('user-1', 'dashboard', async () => ({ total: 1 }));
    await cache.load('user-2', 'dashboard', async () => ({ total: 2 }));
    await cache.clearUser('user-1');
    // user-1 is gone, user-2 still cached.
    await expect(cache.load('user-1', 'dashboard', async () => { throw offline(); })).rejects.toMatchObject({ status: 0 });
    const other = await cache.load('user-2', 'dashboard', async () => { throw offline(); });
    expect(other.data).toEqual({ total: 2 });
  });
});
