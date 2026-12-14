import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { router } from 'expo-router';

import { bindSessionIdentity, changePassword as apiChangePassword, clearSessionIdentity, clearSessionTokens, getSessionGeneration, deleteAccount as apiDeleteAccount, getProfile, googleLogin as apiGoogleLogin, login as apiLogin, logout as apiLogout, register as apiRegister, updateProfile as apiUpdateProfile, User } from '@/lib/api';
import type { RegisterResult } from '@/lib/api';
import { getAccessToken, isLogoutMarked } from '@/lib/auth-storage';
import { readCache } from '@/lib/offline-storage';
import { startConnectivityMonitor } from '@/lib/connectivity-monitor';
import { saveEntitlement, offlinePlan } from '@/lib/entitlement-cache';

import { setServerAuthorized, subscribeServerAuthorization } from '@/lib/network-authorization';

type AuthContextValue = {
  user: User | null;
  tokenGeneration: number;
  loading: boolean;
  offline: boolean;
  reconnect: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  loginWithGoogle: (idToken: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<RegisterResult>;
  updateProfile: (name: string, email: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  deleteAccount: (password: string, confirmation: string) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [tokenGeneration, setTokenGeneration] = useState(getSessionGeneration);
  const session = useMemo(() => ({ generation: 0, identityWrites: Promise.resolve(), locked: false }), []);

  const identityMutation = useCallback((generation: number, action: () => Promise<void>, reportFailure = false) => {
    const operation = session.identityWrites.then(async () => {
      if (generation === session.generation) await action();
    });
    session.identityWrites = operation.catch(() => {});
    return reportFailure ? operation : operation.catch(() => {});
  }, [session]);

  const loadSession = useCallback(async () => {
    if (session.locked) return;
    const generation = ++session.generation;
    const tokenGeneration = getSessionGeneration();
    setServerAuthorized(false);
    try {
      const logoutMarked = await isLogoutMarked();
      if (generation !== session.generation) return;
      if (logoutMarked) { setUser(null); return; }
      const token = await getAccessToken();
      if (generation !== session.generation) return;
      if (token) {
        const profile = await getProfile();
        if (generation !== session.generation) return;
        await identityMutation(generation, async () => { await bindSessionIdentity(tokenGeneration, profile); });
        if (generation !== session.generation) return;
        // Remember the server-verified entitlement for offline use (FR-18).
        await saveEntitlement(profile.id, profile.plan, profile.subscription_end_date);
        setServerAuthorized(true);
        setOffline(false);
        setTokenGeneration(tokenGeneration);
        setUser(profile);
      }
    } catch (error) {
      if (generation !== session.generation) return;
      if (error && typeof error === 'object' && 'status' in error && error.status === 401) {
        setUser(null);
        await clearSessionTokens(tokenGeneration).catch(() => {});
        await identityMutation(generation, async () => { await clearSessionIdentity(tokenGeneration); });
      } else if (error && typeof error === 'object' && 'status' in error && error.status === 0) {
        // Offline identity restoration stays disabled until end-to-end account
        // isolation, authorization, and native storage behavior are verified.
        setOffline(true);
        // Keep only an already authenticated in-memory session. Cold-start
        // restoration from persisted identity remains disabled.
        // PRO offline requires a server verification at most seven days old (NFR-15).
        setUser(current => {
          if (!current || current.plan !== 'pro') return current;
          void offlinePlan(current.id).then(plan => {
            if (plan !== 'pro') setUser(latest => latest && latest.id === current.id ? { ...latest, plan: 'free', subscription_end_date: null } : latest);
          });
          return current;
        });

      } else {
        setUser(null);
      }
    } finally {
      if (generation === session.generation) setLoading(false);
    }
  }, [session, identityMutation]);

  useEffect(() => {
    const unsubscribe = subscribeServerAuthorization?.(authorized => {
      if (!authorized) setOffline(true);
    });
    // Second source of truth: a periodic probe, so losing mobile data shows the
    // offline banner without the user having to trigger a request first, and
    // regaining it clears the banner without a manual refresh.
    const stopMonitor = startConnectivityMonitor(online => setOffline(!online));
    void loadSession();
    return () => {
      unsubscribe?.();
      stopMonitor();
    };
  }, [loadSession]);

  /**
   * Re-read the account from the server.
   *
   * Must keep a stable identity across renders: screens call it from
   * `useFocusEffect`, so a callback that changes whenever `user` changes makes
   * the effect re-run forever (visible as a spinner that never stops).
   * It also keeps the previous object when nothing changed, so a refresh does
   * not by itself trigger another render pass.
   */
  const refreshProfile = useCallback(async () => {
    const updated = await getProfile();
    setUser(current => {
      if (!current || current.id !== updated.id) return current;
      const same = current.name === updated.name
        && current.email === updated.email
        && current.plan === updated.plan
        && (current.subscription_end_date ?? null) === (updated.subscription_end_date ?? null);
      return same ? current : updated;
    });
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    user,
    tokenGeneration,
    loading,
    offline,
    reconnect: loadSession,
    async login(email, password) {
      const generation = ++session.generation;
      const pending = apiLogin(email, password);
      const tokenGeneration = getSessionGeneration();
      const result = await pending;
      if (generation !== session.generation) return;
      await identityMutation(generation, async () => { await bindSessionIdentity(tokenGeneration, result.user, result.tokens.refresh_token); });
      if (generation !== session.generation) return;
      setLoading(false);
      session.locked = false;
      setServerAuthorized(true); setOffline(false);
      setTokenGeneration(tokenGeneration);
      setUser(result.user);
      router.replace('/(tabs)');
    },
    async loginWithGoogle(idToken) {
      const generation = ++session.generation;
      const pending = apiGoogleLogin(idToken);
      const tokenGeneration = getSessionGeneration();
      const result = await pending;
      if (generation !== session.generation) return;
      await identityMutation(generation, async () => { await bindSessionIdentity(tokenGeneration, result.user, result.tokens.refresh_token); });
      if (generation !== session.generation) return;
      setLoading(false);
      session.locked = false;
      setServerAuthorized(true); setOffline(false);
      setTokenGeneration(tokenGeneration);
      setUser(result.user);
      router.replace('/(tabs)');
    },
    async register(name, email, password) {
      // No session is created: the confirmation link must be opened first.
      // The caller needs `verification_sent` to tell the user the truth when
      // delivery fails (quota, bad credentials) instead of "check your email".
      return apiRegister(name, email, password);
    },
    async updateProfile(name, email) {
      const updated = await apiUpdateProfile(name, email);
      setUser(current => current && current.id === updated.id ? updated : current);
    },
    async refreshProfile() {
      await refreshProfile();
    },
    async changePassword(currentPassword, newPassword) {
      const generation = session.generation;
      const tokenGeneration = getSessionGeneration();
      await apiChangePassword(currentPassword, newPassword);
      if (generation !== session.generation) return;
      const cleanupGeneration = ++session.generation;
      session.locked = true;
      setServerAuthorized(false);
      await identityMutation(cleanupGeneration, async () => { await clearSessionIdentity(tokenGeneration); });
      try {
        await clearSessionTokens(tokenGeneration);
      } finally {
        if (cleanupGeneration === session.generation) {
          setLoading(false); setUser(null);
          router.replace({ pathname: '/login', params: { passwordChanged: '1' } });
        }
      }
    },
    async deleteAccount(password, confirmation) {
      const generation = session.generation;
      const tokenGeneration = getSessionGeneration();
      await apiDeleteAccount(password, confirmation);
      if (generation !== session.generation) return;
      const cleanupGeneration = ++session.generation;
      session.locked = true;
      setServerAuthorized(false);
      await identityMutation(cleanupGeneration, async () => {
        await clearSessionIdentity(tokenGeneration).catch(() => {});
        if (user && cleanupGeneration === session.generation) await readCache.clearUser(user.id);
      });
      try { await clearSessionTokens(tokenGeneration); } finally {
        if (cleanupGeneration === session.generation) {
          setLoading(false); setUser(null); router.replace('/login');
        }
      }
    },
    async logout() {
      const generation = ++session.generation;
      session.locked = true;
      let tokenGeneration = getSessionGeneration();
      setServerAuthorized(false);
      setUser(null);
      try {
        const pending = apiLogout(!offline);
        tokenGeneration = getSessionGeneration();
        await pending;
      } finally {
        try {
          try {
            await identityMutation(generation, async () => {
              await clearSessionIdentity(tokenGeneration);
            }, true);
          } finally {
            if (user && generation === session.generation) await readCache.clearUser(user.id);
          }
        } finally {
          if (generation === session.generation) {
            setLoading(false); setUser(null); router.replace('/login');
          }
        }
      }
    },
  }), [loading, user, tokenGeneration, offline, loadSession, refreshProfile, session, identityMutation]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth harus digunakan di dalam AuthProvider');
  return context;
}
