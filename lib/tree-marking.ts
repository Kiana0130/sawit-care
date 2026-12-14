type Coordinates = { latitude: number; longitude: number };
type Operation = Coordinates & { id: string; name: string; scanId: string };
type Dependencies = {
  storage: { get: (key: string) => Promise<string | null>; set: (key: string, value: string) => Promise<void>; remove: (key: string) => Promise<void> };
  randomId: () => string;
  locate: () => Promise<Coordinates>;
  create: (data: Coordinates & { id: string; name: string }) => Promise<{ id: string }>;
  associate: (treeId: string, scanId: string) => Promise<void>;
};

const activeAttempts = new Set<string>();

/** Server codes this module reacts to. */
function codeOf(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('code' in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

export function createTreeMarker(deps: Dependencies) {
  let pending: string | null = null;
  let running = false;
  return {
    pendingTreeId: () => pending,
    async mark(scanId: string, name: string, userId: string) {
      if (running) throw new Error('Permintaan masih berlangsung.');
      if (!/^[a-zA-Z0-9_-]+$/.test(userId) || !/^[a-zA-Z0-9_-]+$/.test(scanId)) throw new Error('Sesi atau scan tidak valid.');
      const trimmed = name.trim();
      if (!trimmed) throw new Error('Nama pohon wajib diisi sebelum menandai lokasi.');
      if (trimmed.length > 100) throw new Error('Nama pohon maksimal 100 karakter.');
      const key = `tree_attempt_${userId}_${scanId}`;
      if (activeAttempts.has(key)) throw new Error('Permintaan masih berlangsung.');
      activeAttempts.add(key);
      running = true;
      try {
        const saved = await deps.storage.get(key);
        let operation: Operation;
        if (saved !== null) {
          try {
            operation = JSON.parse(saved) as Operation;
            if (!operation || typeof operation.id !== 'string' || operation.scanId !== scanId || typeof operation.name !== 'string' || !Number.isFinite(operation.latitude) || !Number.isFinite(operation.longitude)) throw new Error();
          } catch { throw new Error('Data penandaan tersimpan tidak valid. Hubungi dukungan.'); }
          // The user may have typed a different name while retrying. Honour it.
          // The stored id is kept so a retry stays idempotent, but resending a
          // stale name meant every retry repeated the same rejection: the server
          // answered TREE_NAME_TAKEN for a name the user was no longer typing, and
          // the scan stayed stuck because the saved attempt was never replaced.
          if (operation.name !== trimmed) {
            operation = { ...operation, name: trimmed };
            await deps.storage.set(key, JSON.stringify(operation));
          }
        } else {
          operation = { id: deps.randomId(), scanId, name: trimmed, ...await deps.locate() };
          await deps.storage.set(key, JSON.stringify(operation));
        }
        pending = operation.id;
        const { scanId: target, ...tree } = operation;
        let created: { id: string };
        try {
          created = await deps.create(tree);
        } catch (error) {
          const code = codeOf(error);
          if (code === 'DUPLICATE_REQUEST') {
            // An earlier attempt already committed this tree under the same id;
            // the only thing missing is the link to this scan.
            await deps.associate(tree.id, target);
            await deps.storage.remove(key);
            pending = null;
            return tree.id;
          }
          if (code === 'TREE_NAME_TAKEN' || code === 'INVALID_INPUT' || code === 'UNPROCESSABLE_ENTITY') {
            // The create was rejected, so nothing was stored on the server. Forget
            // the attempt: keeping it is what made "tambah pohon" impossible to
            // recover from, because every retry resent the rejected name.
            await deps.storage.remove(key);
            pending = null;
          }
          throw error;
        }
        if (created.id !== tree.id) throw new Error('Respons pohon tidak sesuai. Coba lagi.');
        await deps.associate(tree.id, target);
        await deps.storage.remove(key);
        pending = null;
        return tree.id;
      } finally { running = false; activeAttempts.delete(key); }
    },
  };
}
