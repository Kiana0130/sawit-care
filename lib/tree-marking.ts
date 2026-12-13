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

export function createTreeMarker(deps: Dependencies) {
  let pending: string | null = null;
  let running = false;
  return {
    pendingTreeId: () => pending,
    async mark(scanId: string, name: string, userId: string) {
      if (running) throw new Error('Permintaan masih berlangsung.');
      if (!/^[a-zA-Z0-9_-]+$/.test(userId) || !/^[a-zA-Z0-9_-]+$/.test(scanId)) throw new Error('Sesi atau scan tidak valid.');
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
        } else {
          const trimmed = name.trim();
          if (!trimmed) throw new Error('Nama pohon wajib diisi sebelum menandai lokasi.');
          if (trimmed.length > 100) throw new Error('Nama pohon maksimal 100 karakter.');
          operation = { id: deps.randomId(), scanId, name: trimmed, ...await deps.locate() };
          await deps.storage.set(key, JSON.stringify(operation));
        }
        pending = operation.id;
        const { scanId: target, ...tree } = operation;
        const created = await deps.create(tree);
        if (created.id !== tree.id) throw new Error('Respons pohon tidak sesuai. Coba lagi.');
        await deps.associate(tree.id, target);
        await deps.storage.remove(key);
        pending = null;
        return tree.id;
      } finally { running = false; activeAttempts.delete(key); }
    },
  };
}
