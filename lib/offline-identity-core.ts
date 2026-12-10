import type { User } from './api';

type Store = { get(): Promise<string | null>; set(value: string): Promise<void>; clear(): Promise<void> };

export function createOfflineIdentity(store: Store, digest: (token: string) => Promise<string>) {
  return {
    async save(user: User, token: string) {
      await store.set(JSON.stringify({ version: 1, fingerprint: await digest(token), user }));
    },
    async restore(token: string | null): Promise<User | null> {
      if (!token) return null;
      try {
        const raw = await store.get();
        if (!raw) return null;
        const record = JSON.parse(raw);
        const user = record?.user;
        if (record.version !== 1 || record.fingerprint !== await digest(token) ||
          !user || typeof user.id !== 'string' || !user.id || typeof user.name !== 'string' ||
          typeof user.email !== 'string' || typeof user.plan !== 'string' ||
          !(user.subscription_end_date === null || typeof user.subscription_end_date === 'string')) return null;
        return user as User;
      } catch { return null; }
    },
    clear: () => store.clear(),
  };
}
