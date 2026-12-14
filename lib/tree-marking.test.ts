import { describe, expect, it } from 'vitest';
import { createTreeMarker } from '@/lib/tree-marking';

function storage() {
  const map = new Map<string, string>();
  return {
    map,
    get: async (key: string) => map.get(key) ?? null,
    set: async (key: string, value: string) => { map.set(key, value); },
    remove: async (key: string) => { map.delete(key); },
  };
}

function deps(overrides: Partial<Parameters<typeof createTreeMarker>[0]> = {}) {
  const store = storage();
  const created: { id: string; name: string }[] = [];
  const associated: { treeId: string; scanId: string }[] = [];
  const base = {
    storage: store,
    randomId: () => 'generated-id',
    locate: async () => ({ latitude: -1.14, longitude: 116.86 }),
    create: async (data: { id: string; name: string }) => { created.push(data); return { id: data.id }; },
    associate: async (treeId: string, scanId: string) => { associated.push({ treeId, scanId }); },
    ...overrides,
  };
  return { deps: base, store, created, associated };
}

const serverError = (code: string) => Object.assign(new Error(code), { status: 409, code });

describe('createTreeMarker', () => {
  it('creates the tree and links the scan on the happy path', async () => {
    const { deps: d, created, associated, store } = deps();
    const marker = createTreeMarker(d);
    const treeId = await marker.mark('scan-1', 'Pohon 2', 'user-1');
    expect(treeId).toBe('generated-id');
    expect(created[0].name).toBe('Pohon 2');
    expect(associated).toEqual([{ treeId: 'generated-id', scanId: 'scan-1' }]);
    expect(store.map.size).toBe(0);
    expect(marker.pendingTreeId()).toBeNull();
  });

  it('reuses the stored id so a retry cannot create a second tree', async () => {
    const { deps: d, store, created } = deps();
    await store.set('tree_attempt_user-1_scan-1', JSON.stringify({
      id: 'stored-id', scanId: 'scan-1', name: 'Pohon 2', latitude: -1.14, longitude: 116.86,
    }));
    const marker = createTreeMarker(d);
    await marker.mark('scan-1', 'Pohon 2', 'user-1');
    expect(created[0].id).toBe('stored-id');
  });

  it('honours a new name typed while retrying instead of resending the stale one', async () => {
    // The bug: the stored attempt kept the rejected name, so every retry repeated
    // the same TREE_NAME_TAKEN and the user could never add the tree.
    const { deps: d, store, created } = deps();
    await store.set('tree_attempt_user-1_scan-1', JSON.stringify({
      id: 'stored-id', scanId: 'scan-1', name: 'POHON 1', latitude: -1.14, longitude: 116.86,
    }));
    const marker = createTreeMarker(d);
    await marker.mark('scan-1', 'Pohon 5', 'user-1');
    expect(created[0]).toMatchObject({ id: 'stored-id', name: 'Pohon 5' });
  });

  it('forgets the attempt after the server rejects the name, so the next press can succeed', async () => {
    const { deps: d, store } = deps({ create: async () => { throw serverError('TREE_NAME_TAKEN'); } });
    const marker = createTreeMarker(d);
    await expect(marker.mark('scan-1', 'Pohon 2', 'user-1')).rejects.toMatchObject({ code: 'TREE_NAME_TAKEN' });
    expect(store.map.size).toBe(0);
    expect(marker.pendingTreeId()).toBeNull();
  });

  it('recovers when the tree was already committed under the same id', async () => {
    const { deps: d, store, associated } = deps({ create: async () => { throw serverError('DUPLICATE_REQUEST'); } });
    await store.set('tree_attempt_user-1_scan-1', JSON.stringify({
      id: 'stored-id', scanId: 'scan-1', name: 'Pohon 2', latitude: -1.14, longitude: 116.86,
    }));
    const marker = createTreeMarker(d);
    const treeId = await marker.mark('scan-1', 'Pohon 2', 'user-1');
    expect(treeId).toBe('stored-id');
    expect(associated).toEqual([{ treeId: 'stored-id', scanId: 'scan-1' }]);
    expect(store.map.size).toBe(0);
  });

  it('keeps the attempt on a network failure so the retry stays idempotent', async () => {
    const { deps: d, store } = deps({
      create: async () => { throw Object.assign(new Error('offline'), { status: 0, code: 'NETWORK_ERROR' }); },
    });
    const marker = createTreeMarker(d);
    await expect(marker.mark('scan-1', 'Pohon 2', 'user-1')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(store.map.size).toBe(1);
    expect(marker.pendingTreeId()).toBe('generated-id');
  });

  it('rejects an empty name before touching GPS or the network', async () => {
    let located = false;
    const { deps: d } = deps({ locate: async () => { located = true; return { latitude: 0, longitude: 0 }; } });
    const marker = createTreeMarker(d);
    await expect(marker.mark('scan-1', '   ', 'user-1')).rejects.toThrow('Nama pohon wajib diisi');
    expect(located).toBe(false);
  });

  it('rejects an unsafe user or scan id', async () => {
    const { deps: d } = deps();
    const marker = createTreeMarker(d);
    await expect(marker.mark('scan-1', 'Pohon', '../etc')).rejects.toThrow('Sesi atau scan tidak valid');
    await expect(marker.mark('../x', 'Pohon', 'user-1')).rejects.toThrow('Sesi atau scan tidak valid');
  });
});
