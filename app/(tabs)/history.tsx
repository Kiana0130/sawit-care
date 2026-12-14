import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, router } from 'expo-router';
import { SymbolView } from 'expo-symbols';

import { deleteScan, ScanApiError, getScanHistory } from '@/lib/scan-api';
import { listScans } from '@/lib/local-scan-db';
import { syncPendingScans } from '@/lib/scan-sync';
import { METADATA_LABELS, PHOTO_LABELS, type LocalScan } from '@/lib/local-scan-core';
import { mediumDateTime, shortDateTime } from '@/lib/date-format';
import { showConfirm } from '@/lib/feedback';
import { readCache } from '@/lib/offline-storage';
import { cacheTimeWita } from '@/lib/offline-cache';
import { visibleCachedScan } from '@/lib/offline-history-window';
import { useAuth } from '@/providers/auth-provider';
import { HistoryThumbnail } from '@/components/history-thumbnail';
import { DatePicker } from '@/components/report-date-picker';
import { isValidReportRange } from '@/lib/report-dates';
import { useBottomInset } from '@/lib/use-bottom-inset';

type Filter = 'all' | 'healthy' | 'sick' | 'pending';
type ScanItem = Awaited<ReturnType<typeof getScanHistory>>['items'][number];

const PRIMARY = '#1B5E20';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'Semua' }, { key: 'healthy', label: 'Sehat' },
  { key: 'sick', label: 'Sakit' }, { key: 'pending', label: 'Belum ditentukan' },
];

export default function HistoryScreen() {
  const { user, offline } = useAuth();
  const userId = user?.id;
const bottomInset = useBottomInset();
  const [sort, setSort] = useState<'latest' | 'oldest'>('latest');
  const [filter, setFilter] = useState<Filter>('all');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  // One calendar at a time: opening the second closes the first.
  const [openPicker, setOpenPicker] = useState<'start' | 'end' | null>(null);
  const [range, setRange] = useState({ start: '', end: '' });
  const [rangeError, setRangeError] = useState('');
  const [items, setItems] = useState<ScanItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [cachedResource, setCachedResource] = useState('');
  const [, setClockTick] = useState(0);
  const clockTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [cacheOwner, setCacheOwner] = useState<string | undefined>(undefined);
  const [localPending, setLocalPending] = useState<LocalScan[]>([]);
  const [syncing, setSyncing] = useState(false);
  const requestId = useRef(0);
  const requestedPageRef = useRef(1);
  const cursors = useRef<(string | undefined)[]>([undefined]);

  const load = useCallback((requestedPage = 1) => {
    requestedPageRef.current = requestedPage;
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    if (!userId) { setItems([]); setCachedAt(null); setLoading(false); return; }
    const baseResource = sort === 'latest' ? `history:${filter}:${requestedPage}` : `history:${filter}:${sort}:${requestedPage}`;
    const boundary = cursors.current[requestedPage - 1];
    const resource = `${range.start ? `${baseResource}:${range.start}:${range.end}` : baseResource}${boundary ? `:cursor:${encodeURIComponent(boundary)}` : ''}`;
    const fetchHistory = () => getScanHistory(requestedPage, filter, sort, range.start, range.end, boundary);
    const result = requestedPage > 1 && !boundary
      ? (offline ? Promise.reject(new Error('Cache unavailable')) : fetchHistory().then(data => ({ data, source: 'network' as const, cachedAt: '' })))
      : offline ? readCache.read<Awaited<ReturnType<typeof getScanHistory>>>(userId, resource).then(value => { if (!value) throw new Error('Cache unavailable'); return value; }) : readCache.load(userId, resource, fetchHistory);
    result
      .then(({ data, source, cachedAt: time }) => { if (id === requestId.current) { setCacheOwner(userId); if (clockTimer.current) clearInterval(clockTimer.current); clockTimer.current = source === 'cache' ? setInterval(() => setClockTick(value => value + 1), 1000) : null; cursors.current = [...cursors.current.slice(0, requestedPage), data.next_cursor ?? undefined]; setItems(data.items); setPage(data.page); setHasMore(data.has_more); setCachedAt(source === 'cache' ? time : null); setCachedResource(resource); } })
      .catch((cause: unknown) => { if (id === requestId.current) setError(cause instanceof ScanApiError ? cause.message : 'Riwayat tidak dapat dimuat. Periksa koneksi.'); })
      .finally(() => { if (id === requestId.current) setLoading(false); });
  }, [filter, sort, userId, offline, range]);

  useFocusEffect(useCallback(() => { cursors.current = [undefined]; load(); return () => { if (clockTimer.current) clearInterval(clockTimer.current); requestId.current++; }; }, [load]));

  const loadLocal = useCallback(() => {
    if (!userId) { setLocalPending([]); return; }
    listScans(userId, 100)
      .then(scans => setLocalPending(scans.filter(scan => scan.metadataSyncStatus !== 'SYNCED')))
      .catch(() => setLocalPending([]));
  }, [userId]);

  useFocusEffect(useCallback(() => { loadLocal(); }, [loadLocal]));

  const retrySync = async () => {
    if (!userId || syncing) return;
    setSyncing(true);
    try {
      await syncPendingScans(userId);
      loadLocal();
      load(1);
    } catch {
      setError('Sinkronisasi belum berhasil. Periksa koneksi lalu coba lagi.');
    } finally {
      setSyncing(false);
    }
  };

  const remove = async (id: string) => {
    if (cachedAt || !user) return;
    setBusyId(id);
    try {
      await deleteScan(id);
      try { await readCache.clearUser(user.id); } catch { /* cache cleanup is best effort */ }
      load(1);
    } catch (cause) {
      setError(cause instanceof ScanApiError ? cause.message : 'Scan gagal dihapus.');
    } finally {
      setBusyId(null);
    }
  };

  const renderItem = ({ item }: { item: ScanItem }) => {
    const date = mediumDateTime(item.scanned_at);
    const pending = item.status === 'pending';
    const healthy = item.status === 'healthy';
    return (
      <View style={styles.card}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Lihat detail scan ${date} WITA`} style={styles.itemButton} onPress={() => router.push({ pathname: '/scan-detail', params: { id: item.id, ...(cachedAt ? { cacheResource: cachedResource, cacheOnly: '1' } : {}) } })}>
          <HistoryThumbnail key={`${item.id}:${!!offline || !!cachedAt}`} id={item.id} offline={!!offline || !!cachedAt} />
          <View style={styles.info}>
            <Text style={styles.date}>{date} WITA</Text>
            <Text style={styles.disease}>{item.disease ?? (pending ? 'Belum dapat ditentukan' : healthy ? 'Sehat' : 'Terdeteksi sakit')}</Text>
            <Text style={styles.confidence}>{item.confidence !== null ? `Keyakinan ${item.confidence.toFixed(1)}%` : 'Belum dapat ditentukan.'}</Text>
          </View>
        </Pressable>
        <Pressable disabled={!!cachedAt || busyId === item.id} accessibilityRole="button" accessibilityLabel="Hapus riwayat" onPress={() => { if (!cachedAt) showConfirm('Hapus riwayat scan?', `Hapus riwayat scan pada ${date} WITA? Tindakan ini tidak dapat dibatalkan.`, 'Hapus', () => { void remove(item.id); }); }} style={styles.deleteButton}>
          {busyId === item.id ? <ActivityIndicator size="small" color="#C62828" /> : <SymbolView name={{ ios: 'trash', android: 'delete', web: 'delete' }} tintColor="#C62828" size={19} />}
        </Pressable>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View><Text style={styles.headerTitle}>Riwayat Scan</Text>{user?.plan !== 'pro' && <Text style={styles.stateText}>Free menampilkan riwayat 7 hari terakhir. Riwayat lama tidak dihapus dan dapat dibuka lagi dengan PRO aktif. Offline bergantung pada jam perangkat.</Text>}</View>
      <FlatList
        ListHeaderComponent={<>{localPending.length > 0 ? <View style={styles.syncCard}>
          <Text style={styles.syncTitle}>{`${localPending.length} pemeriksaan belum tersinkron`}</Text>
          {localPending.slice(0, 5).map(scan => <View key={scan.id}>
            <Text style={styles.syncLine}>{`${shortDateTime(scan.scannedAt)} · Data: ${METADATA_LABELS[scan.metadataSyncStatus]} · Foto: ${PHOTO_LABELS[scan.photoUploadStatus]}`}</Text>
            {!!scan.syncError && <Text style={styles.syncError}>{`Alasan: ${scan.syncError}`}</Text>}
          </View>)}
          <Pressable accessibilityRole="button" disabled={syncing} onPress={() => void retrySync()} style={[styles.retry, syncing && styles.syncDisabled]}><Text style={styles.retry}>{syncing ? 'Menyinkronkan...' : 'Coba Lagi'}</Text></Pressable>
        </View> : null}{cachedAt && !loading && !error ? <Text style={styles.stateText}>{`Data tersimpan ${cacheTimeWita(cachedAt)}. Mode offline: foto dan penghapusan tidak tersedia.`}</Text> : null}<Pressable accessibilityRole="button" onPress={() => router.push('/report')}><Text style={styles.retry}>Ekspor Laporan PDF</Text></Pressable><View style={styles.filterContainer}>{(['latest', 'oldest'] as const).map(value => <Pressable key={value} accessibilityRole="button" accessibilityLabel={value === 'latest' ? 'Urutkan terbaru' : 'Urutkan terlama'} accessibilityState={{ selected: sort === value }} onPress={() => setSort(value)} style={[styles.chip, sort === value && styles.chipActive]}><Text style={sort === value ? styles.chipTextActive : styles.chipText}>{value === 'latest' ? 'Terbaru' : 'Terlama'}</Text></Pressable>)}</View><Text style={styles.stateText}>Rentang tanggal WITA (kedua tanggal termasuk)</Text><DatePicker label="Tanggal mulai" value={start} onChange={setStart} disabled={false} open={openPicker === 'start'} onOpenChange={next => setOpenPicker(next ? 'start' : null)} /><DatePicker label="Tanggal akhir" value={end} onChange={setEnd} disabled={false} open={openPicker === 'end'} onOpenChange={next => setOpenPicker(next ? 'end' : null)} /><View style={styles.filterContainer}><Pressable accessibilityRole="button" accessibilityLabel="Terapkan tanggal" onPress={() => { if (!isValidReportRange(start, end)) { setRangeError('Pilih rentang tanggal yang valid.'); return; } setRangeError(''); setRange({ start, end }); }}><Text style={styles.retry}>Terapkan tanggal</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel="Hapus filter tanggal" onPress={() => { setStart(''); setEnd(''); setRangeError(''); setRange({ start: '', end: '' }); }}><Text style={styles.retry}>Hapus tanggal</Text></Pressable></View>{!!rangeError && <Text accessibilityLiveRegion="polite" style={styles.stateText}>{rangeError}</Text>}<View style={styles.filterContainer}>{FILTERS.map((item) => <Pressable key={item.key} accessibilityRole="button" accessibilityState={{ selected: filter === item.key }} onPress={() => setFilter(item.key)} style={[styles.chip, filter === item.key && styles.chipActive]}><Text style={filter === item.key ? styles.chipTextActive : styles.chipText}>{item.label}</Text></Pressable>)}</View></>}
        data={!loading && !error ? cachedAt ? items.filter(item => !!user && cacheOwner === userId && visibleCachedScan(item, user, cachedAt)) : items : []}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={[styles.listContent, { paddingBottom: bottomInset }]}
        showsVerticalScrollIndicator={false}
        ListFooterComponent={!loading && !error && (page > 1 || hasMore) ? <View style={styles.pagination}>
          {page > 1 && <Pressable accessibilityRole="button" accessibilityLabel="Halaman sebelumnya" onPress={() => load(page - 1)}><Text style={styles.retry}>Sebelumnya</Text></Pressable>}
          <Text style={styles.stateText}>Halaman {page}</Text>
          {hasMore && <Pressable accessibilityRole="button" accessibilityLabel="Halaman berikutnya" onPress={() => load(page + 1)}><Text style={styles.retry}>Berikutnya</Text></Pressable>}
        </View> : undefined}
        ListEmptyComponent={loading ? <View style={styles.state}><ActivityIndicator size="large" color={PRIMARY} /><Text style={styles.stateText}>Memuat riwayat...</Text></View> : error ? <View style={styles.state}><Text style={styles.stateText}>{error}</Text><Pressable accessibilityRole="button" onPress={() => load(requestedPageRef.current)}><Text style={styles.retry}>Coba lagi</Text></Pressable></View> : filter !== 'all' || !!range.start ? <View style={styles.state}><Text style={styles.emptyTitle}>Tidak ada scan yang cocok</Text><Text style={styles.stateText}>Coba ubah atau reset filter dan rentang tanggal.</Text><Pressable accessibilityRole="button" accessibilityLabel="Reset filter riwayat" onPress={() => { setFilter('all'); setStart(''); setEnd(''); setRangeError(''); setRange({ start: '', end: '' }); }} style={styles.emptyButton}><Text style={styles.emptyButtonText}>Reset filter</Text></Pressable></View> : <View style={styles.state}><SymbolView name={{ ios: 'doc.text.magnifyingglass', android: 'history', web: 'history' }} tintColor="#9E9E9E" size={44} /><Text style={styles.emptyTitle}>Belum ada riwayat scan</Text><Text style={styles.stateText}>Foto yang kamu simpan akan tampil di sini.</Text><Pressable accessibilityRole="button" accessibilityLabel="Scan Sekarang" onPress={() => router.push('/(tabs)/scan')} style={styles.emptyButton}><Text style={styles.emptyButtonText}>Scan Sekarang</Text></Pressable></View>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F5F5', paddingTop: 60, paddingHorizontal: 20 },
  headerTitle: { fontSize: 24, fontWeight: '800', color: '#212121', marginBottom: 16 },
  filterContainer: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  chip: { minWidth: 48, minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E0E0E0' },
  chipActive: { backgroundColor: PRIMARY, borderColor: PRIMARY }, chipText: { color: '#757575', fontSize: 13, fontWeight: '600' }, chipTextActive: { color: '#FFF', fontSize: 13, fontWeight: '700' },
  listContent: { paddingBottom: 20 }, card: { flexDirection: 'row', backgroundColor: '#FFF', borderRadius: 12, padding: 12, marginBottom: 12, alignItems: 'center', elevation: 1 },
  itemButton: { flex: 1, flexDirection: 'row', alignItems: 'center' }, iconWrap: { width: 52, height: 52, borderRadius: 10, alignItems: 'center', justifyContent: 'center' }, info: { flex: 1, marginHorizontal: 12 }, date: { fontSize: 11, color: '#9E9E9E', marginBottom: 4 }, disease: { fontSize: 15, fontWeight: '700', color: '#212121', marginBottom: 4 }, confidence: { fontSize: 12, color: '#757575' }, deleteButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 }, stateText: { color: '#757575', textAlign: 'center', fontSize: 14 }, emptyTitle: { color: '#212121', fontSize: 17, fontWeight: '700' }, retry: { minHeight: 48, minWidth: 48, color: PRIMARY, fontWeight: '700', padding: 10 },
  emptyButton: { minHeight: 48, minWidth: 140, alignItems: 'center', justifyContent: 'center', backgroundColor: PRIMARY, borderRadius: 10, paddingHorizontal: 16 }, emptyButtonText: { color: '#FFF', fontWeight: '700' },
  pagination: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 12 },
  syncCard: { backgroundColor: '#FFF8E8', borderColor: '#B86E00', borderWidth: 1, borderRadius: 12, padding: 12, gap: 6, marginBottom: 12 },
  syncTitle: { color: '#593500', fontSize: 14, fontWeight: '700' },
  syncLine: { color: '#593500', fontSize: 12 },
  syncError: { color: '#8A3A00', fontSize: 11, lineHeight: 16, marginTop: 2, marginBottom: 4 },
  syncDisabled: { opacity: 0.6 },
});
