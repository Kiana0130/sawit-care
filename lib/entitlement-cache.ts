// Offline PRO entitlement (FR-18, NFR-15).
// PRO may be used offline only when the server verified it and the verification
// is at most seven days old. Device clock changes must not extend access.
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';

export const OFFLINE_VERIFICATION_DAYS = 7;

export type Entitlement = {
  plan: string;
  subscriptionEndDate: string | null;
  verifiedAt: string;
};

async function keyName(userId: string): Promise<string> {
  return 'sawitcare.entitlement.' + await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, userId);
}

export async function saveEntitlement(userId: string, plan: string, subscriptionEndDate: string | null, now = new Date()): Promise<void> {
  if (Platform.OS === 'web') return;
  const value: Entitlement = { plan, subscriptionEndDate, verifiedAt: now.toISOString() };
  try {
    await SecureStore.setItemAsync(await keyName(userId), JSON.stringify(value));
  } catch {
    // Caching is best effort; a failure only removes offline PRO access.
  }
}

export async function loadEntitlement(userId: string): Promise<Entitlement | null> {
  if (Platform.OS === 'web') return null;
  try {
    const raw = await SecureStore.getItemAsync(await keyName(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Entitlement;
    if (typeof parsed.plan !== 'string' || typeof parsed.verifiedAt !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function clearEntitlement(userId: string): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.deleteItemAsync(await keyName(userId));
  } catch {
    // Best effort.
  }
}

/** Pure decision so it can be unit-tested. */
export function offlineProAllowed(entitlement: Entitlement | null, now = new Date()): boolean {
  if (!entitlement || entitlement.plan !== 'pro') return false;
  const verified = new Date(entitlement.verifiedAt).getTime();
  if (!Number.isFinite(verified)) return false;
  const ageDays = (now.getTime() - verified) / 86_400_000;
  // A clock moved backwards would make the age negative: treat as untrusted.
  if (ageDays < 0 || ageDays > OFFLINE_VERIFICATION_DAYS) return false;
  if (entitlement.subscriptionEndDate) {
    const end = new Date(entitlement.subscriptionEndDate).getTime();
    if (!Number.isFinite(end) || end <= now.getTime()) return false;
  }
  return true;
}

/** Effective plan for an already-authenticated session that lost connectivity. */
export async function offlinePlan(userId: string, now = new Date()): Promise<'pro' | 'free'> {
  const entitlement = await loadEntitlement(userId);
  return offlineProAllowed(entitlement, now) ? 'pro' : 'free';
}
