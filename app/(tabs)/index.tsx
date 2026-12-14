import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';

import { ScanApiError, getDashboardSummary, getScanQuota, type ScanQuota } from '@/lib/scan-api';
import { readCache } from '@/lib/offline-storage';
import { cacheTimeWita, type CacheResult } from '@/lib/offline-cache';
import { useAuth } from '@/providers/auth-provider';
import { useBottomInset } from '@/lib/use-bottom-inset';

type Summary = Awaited<ReturnType<typeof getDashboardSummary>>;
const PRIMARY = '#1B5E20';

export default function HomeScreen() {
  const { user, offline, refreshProfile } = useAuth();
  if (!user) return null;
  return <Dashboard key={user.id} userId={user.id} plan={user.plan} offline={offline} refreshProfile={refreshProfile} />;
}

function Dashboard({ userId, plan, offline, refreshProfile }: { userId: string; plan: string; offline: boolean; refreshProfile: () => Promise<void> }) {
  const bottomInset = useBottomInset();
  const [quota, setQuota] = useState<ScanQuota | null>(null);
  const [summary, setSummary] = useState<CacheResult<Summary> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true);
    setQuota(null); setSummary(null); setError(null);
    // Re-read the account on every visit: a PRO grant made by an operator, or a
    // payment that settled while the app was in the background, must appear
    // without forcing the user to sign out and back in.
    if (!offline) void refreshProfile().catch(() => {});
    if (!offline) getScanQuota().then(nextQuota => { if (active) setQuota(nextQuota); })
      .catch(() => { if (active) setQuota(null); });
    const summaryRequest = offline ? readCache.read<Summary>(userId, 'dashboard').then(result => { if (!result) throw new Error('Cache unavailable'); return result; }) : readCache.load(userId, 'dashboard', async () => {
      const data = await getDashboardSummary();
      if (!active) throw new Error('Session changed');
      return data;
    });
    summaryRequest
      .then(nextSummary => { if (active) { setSummary(nextSummary); setError(null); } })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof ScanApiError ? cause.message : 'Ringkasan tidak dapat dimuat. Periksa koneksi.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [userId, offline, refreshProfile]));

  const remaining = quota?.remaining;
  const limit = quota?.limit;
  const progress = typeof remaining === 'number' && typeof limit === 'number' && limit > 0
    ? `${Math.max(0, Math.min(100, ((limit - remaining) / limit) * 100))}%` as `${number}%`
    : '0%';

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.screenContent, { paddingBottom: bottomInset }]}>

      <View style={styles.header}><View><Text style={styles.greeting}>Halo, Petani!</Text><Text style={styles.subtitle}>Rawat kebun sawit lebih mudah.</Text></View><Pressable accessibilityRole="button" accessibilityLabel={plan === 'pro' ? 'Paket PRO, buka halaman perpanjangan' : 'Paket Gratis, buka halaman upgrade'} onPress={() => router.push('/payments')} style={styles.badgeButton}><Text style={styles.badge}>{plan === 'pro' ? 'Paket PRO' : 'Paket Gratis · Upgrade'}</Text></Pressable></View>
      {plan !== 'pro' && (
        <Pressable accessibilityRole="button" accessibilityLabel="Upgrade ke PRO" onPress={() => router.push('/payments')} style={styles.upgradeCard}>
          <View style={styles.upgradeIcon}><SymbolView name={{ ios: 'crown.fill', android: 'workspace_premium', web: 'workspace_premium' }} tintColor="#FFFFFF" size={20} /></View>
          <View style={styles.upgradeBody}>
            <Text style={styles.upgradeTitle}>Buka semua fitur dengan PRO</Text>
            <Text style={styles.upgradeText}>Scan tanpa batas, tandai pohon, dan ekspor laporan PDF. Mulai Rp25.000/bulan.</Text>
          </View>
          <Text style={styles.upgradeChevron}>›</Text>
        </Pressable>
      )}
      <View style={styles.quotaCard}>
        <View style={styles.row}><Text style={styles.cardTitle}>Sisa Kuota Scan Hari Ini</Text>{loading ? <ActivityIndicator color={PRIMARY} /> : <Text style={styles.quota}>{!quota ? '—' : limit === null ? '∞' : `${remaining ?? '—'}/${limit}`}</Text>}</View>
        {limit !== null && <View style={styles.progressBackground}><View style={[styles.progress, { width: progress }]} /></View>}
        <Text style={styles.helper}>{error ?? (!quota ? 'Kuota tidak tersedia tanpa koneksi.' : limit === null ? 'Kuota scan Anda tidak dibatasi.' : 'Kuota dihitung ulang setiap hari pukul 00.00 WITA.')}</Text>
      </View>
      <Text style={styles.sectionTitle}>Ringkasan Scan</Text>
      {summary?.source === 'cache' && <Text style={styles.summaryPeriod}>Tidak terhubung ke server. Data tersimpan {cacheTimeWita(summary.cachedAt)}; mungkin tidak terbaru. Scan baru dan perubahan memerlukan koneksi.</Text>}
      {quota && <Text style={styles.summaryPeriod}>{quota.plan === 'pro' ? 'Seluruh riwayat scan' : '7 hari terakhir'}</Text>}
      <View style={styles.statsRow}>
        <Pressable accessibilityRole="button" accessibilityLabel="Lihat riwayat scan" onPress={() => router.push('/(tabs)/history')} style={styles.statCard}><SymbolView name={{ ios: 'viewfinder', android: 'center_focus_strong', web: 'center_focus_strong' }} tintColor={PRIMARY} size={20} /><Text style={styles.statValue}>{summary?.data.total_scans ?? '—'}</Text><Text style={styles.statLabel}>Total Scan</Text></Pressable>
        <View style={styles.statCard}><SymbolView name={{ ios: 'questionmark.circle', android: 'help', web: 'help' }} tintColor="#757575" size={20} /><Text style={styles.statValue}>{summary?.data.pending_scans ?? '—'}</Text><Text style={styles.statLabel}>Belum ditentukan</Text></View>
      </View>
      <View style={styles.graphCard}>
        <Text style={styles.graphTitle}>Grafik Scan</Text>
        {loading ? <ActivityIndicator color={PRIMARY} /> : !summary ? (
          <Text style={styles.graphText}>{error ?? 'Statistik scan tidak tersedia.'}</Text>
        ) : summary.data.total_scans === 0 ? (
          <Text style={styles.graphText}>Belum ada scan pada periode ini.</Text>
        ) : (
          <>
            <Text style={styles.graphText}>Belum ditentukan berarti hasil model di bawah 75% atau model tidak tersedia. Ini bukan diagnosis.</Text>
            {([
              { label: 'Total scan', count: summary.data.total_scans },
              { label: 'Belum ditentukan', count: summary.data.pending_scans },
            ]).map(item => (
              <View key={item.label} accessible accessibilityLabel={`${item.label}: ${item.count} scan`} style={styles.graphRow}>
                <View style={styles.row}><Text style={styles.graphText}>{item.label}</Text><Text style={styles.graphCount}>{item.count}</Text></View>
                <View style={styles.graphTrack}><View style={[styles.graphBar, { width: `${Math.max(0, Math.min(100, item.count / summary.data.total_scans * 100))}%` }]} /></View>
              </View>
            ))}
          </>
        )}
      </View>
      <Pressable accessibilityRole="button" onPress={() => router.push('/(tabs)/scan')} style={styles.scanButton}><Text style={styles.scanButtonText}>Scan Sekarang</Text></Pressable>
      <View style={styles.infoCard}><Text style={styles.infoTitle}>Cara memakai hasil scan</Text><Text style={styles.infoText}>Hasil klasifikasi hanya menggambarkan bagian daun yang difoto, bukan kondisi seluruh pohon. Gunakan foto ulang dari sudut dan jarak yang sama untuk memantau perkembangan.</Text></View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F5F5F5' }, screenContent: { padding: 20, paddingTop: 58, paddingBottom: 32 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }, greeting: { color: '#1B1B1B', fontSize: 26, fontWeight: '800' }, subtitle: { color: '#757575', fontSize: 14, marginTop: 5 },
  badge: { color: PRIMARY, backgroundColor: '#E8F5E9', borderRadius: 16, fontSize: 12, fontWeight: '700', paddingHorizontal: 11, paddingVertical: 8 },
  badgeButton: { borderRadius: 16 },
  upgradeCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: PRIMARY, borderRadius: 16, padding: 16, marginBottom: 16 },
  upgradeIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  upgradeBody: { flex: 1 },
  upgradeTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  upgradeText: { color: '#D7EBD8', fontSize: 12, lineHeight: 17, marginTop: 3 },
  upgradeChevron: { color: '#FFFFFF', fontSize: 26, fontWeight: '300', marginLeft: 2 },
  quotaCard: { backgroundColor: '#FFFFFF', borderRadius: 16, padding: 18, marginBottom: 26, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 }, row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, cardTitle: { color: '#424242', fontSize: 15, fontWeight: '700' }, quota: { color: PRIMARY, fontSize: 18, fontWeight: '800' },
  progressBackground: { height: 9, backgroundColor: '#E0E0E0', borderRadius: 8, marginTop: 14, overflow: 'hidden' }, progress: { height: '100%', backgroundColor: PRIMARY, borderRadius: 8 }, helper: { color: '#757575', fontSize: 12, marginTop: 10 },
  sectionTitle: { color: '#212121', fontSize: 18, fontWeight: '800', marginBottom: 4 }, summaryPeriod: { color: '#757575', fontSize: 13, marginBottom: 12 }, statsRow: { flexDirection: 'row', gap: 12, marginBottom: 20 }, statCard: { flex: 1, backgroundColor: '#FFFFFF', borderRadius: 14, padding: 16 }, statValue: { color: '#212121', fontSize: 28, fontWeight: '800', marginTop: 4 }, statLabel: { color: '#757575', fontSize: 13, marginTop: 2 },
  infoCard: { backgroundColor: '#E8F5E9', borderRadius: 14, padding: 17 }, infoTitle: { color: PRIMARY, fontSize: 15, fontWeight: '800', marginBottom: 5 }, infoText: { color: '#4E6B50', fontSize: 13, lineHeight: 19 },
  graphCard: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 16, marginBottom: 16 }, graphTitle: { color: '#212121', fontSize: 17, fontWeight: '800', marginBottom: 8 }, graphText: { color: '#424242', fontSize: 14, lineHeight: 20 }, graphCount: { color: '#212121', fontSize: 14, fontWeight: '700' }, graphRow: { marginTop: 12 }, graphTrack: { height: 12, backgroundColor: '#E0E0E0', borderRadius: 6, marginTop: 5, overflow: 'hidden' }, graphBar: { height: '100%', backgroundColor: PRIMARY, borderRadius: 6 },
  scanButton: { backgroundColor: PRIMARY, borderRadius: 12, padding: 14, alignItems: 'center', marginBottom: 16 }, scanButtonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 16 },
});
