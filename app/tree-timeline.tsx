import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { request } from '@/lib/api';
import { getScanPhoto, releaseScanPhoto, type ScanItem, type ScanPhotoSource } from '@/lib/scan-api';
import { loadTreeTimeline, scanDetailFromTimeline, type TreeTimelinePage } from '@/lib/tree-timeline';
import { rescanDestination } from '@/lib/tree-rescan';
import { useBottomInset } from '@/lib/use-bottom-inset';

type Trend = 'IMPROVING' | 'STABLE' | 'WORSENING';
type ProgressItem = { id: string; previous_scan_id: string; current_scan_id: string; trend: Trend; created_at: string };

const TREND_LABEL: Record<Trend, string> = {
  IMPROVING: 'Membaik',
  STABLE: 'Tetap',
  WORSENING: 'Memburuk',
};

const TREND_COLOR: Record<Trend, string> = {
  IMPROVING: '#1B5E20',
  STABLE: '#5C5C5C',
  WORSENING: '#B3261E',
};

function TrendBadge({ trend }: { trend: Trend }) {
  return <View style={[styles.trendBadge, { borderColor: TREND_COLOR[trend] }]}>
    <Text style={[styles.trendText, { color: TREND_COLOR[trend] }]}>{`Perubahan: ${TREND_LABEL[trend]}`}</Text>
  </View>;
}

function TimelinePhoto({ item, number, trend, onOpen }: { item: ScanItem; number: number; trend?: Trend; onOpen: () => void }) {
  const [photo, setPhoto] = useState<ScanPhotoSource | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let acquired: ScanPhotoSource | null = null;
    getScanPhoto(item.id).then(value => {
      if (!active) { releaseScanPhoto(value); return; }
      acquired = value;
      setPhoto(value);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (acquired) releaseScanPhoto(acquired); };
  }, [item.id]);
  return <View style={styles.card}>
    <Text style={styles.date}>Foto {number}</Text>
    {photo ? <Image source={photo} style={styles.photo} accessibilityLabel="Foto scan" /> : <View style={styles.placeholder}>{failed ? <Text>Foto tidak tersedia</Text> : <ActivityIndicator />}</View>}
    <Text style={styles.date}>{new Date(item.scanned_at).toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Makassar' })} WITA</Text>
    {trend ? <TrendBadge trend={trend} /> : null}
    <Pressable accessibilityRole="button" onPress={onOpen} style={styles.actionTarget}><Text style={styles.link}>Lihat detail scan</Text></Pressable>
  </View>;
}

export default function TreeTimelineScreen() {
  const { id, from } = useLocalSearchParams<{ id?: string; from?: string }>();
const bottomInset = useBottomInset();
  const [result, setResult] = useState<TreeTimelinePage | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);
  const current = useRef<{ id: string | undefined; active: boolean; paging: boolean } | null>(null);
  const [order, setOrder] = useState<'oldest' | 'newest'>('oldest');
  const [trends, setTrends] = useState<Record<string, Trend>>({});
  useEffect(() => {
    let active = true;
    if (!id) {
      // Defer so the reset does not run synchronously inside the effect.
      const timer = setTimeout(() => { if (active) setTrends({}); }, 0);
      return () => { active = false; clearTimeout(timer); };
    }
    // Trend pairs come from the server; a missing pair simply shows no badge.
    request<{ items: ProgressItem[] }>(`/trees/${encodeURIComponent(id)}/progress`)
      .then(value => {
        if (!active) return;
        const map: Record<string, Trend> = {};
        for (const row of value.items) map[row.current_scan_id] = row.trend;
        setTrends(map);
      })
      .catch(() => { if (active) setTrends({}); });
    return () => { active = false; };
  }, [id]);
  const changeOrder = (next: 'oldest' | 'newest') => {
    if (next === order) return;
    if (current.current) current.current.active = false;
    setResult(null); setError(''); setLoading(true); setOrder(next);
  };
  useFocusEffect(useCallback(() => {
    void reload;
    const session = { id, active: true, paging: false };
    current.current = session;
    setResult(null); setError(''); setLoading(false);
    if (!id) { setError('ID pohon tidak ditemukan.'); return () => { session.active = false; }; }
    setLoading(true);
    loadTreeTimeline(path => request<TreeTimelinePage>(path), id, null, order)
      .then(value => { if (session.active) setResult(value); })
      .catch(() => { if (session.active) setError('Timeline tidak dapat dimuat. Pastikan akun PRO dan koneksi tersedia.'); })
      .finally(() => { if (session.active) setLoading(false); });
    return () => { session.active = false; };
  }, [id, reload, order]));
  const more = async () => {
    const session = current.current;
    if (!id || !result?.next_cursor || loading || !session?.active || session.id !== id || session.paging) return;
    session.paging = true;
    setLoading(true); setError('');
    try {
      const next = await loadTreeTimeline(path => request<TreeTimelinePage>(path), id, result.next_cursor, order);
      if (session.active) setResult(previous => previous ? { ...next, items: [...previous.items, ...next.items] } : previous);
    } catch { if (session.active) setError('Halaman berikutnya tidak dapat dimuat. Coba lagi.'); }
    finally { session.paging = false; if (session.active) setLoading(false); }
  };
  return <ScrollView contentContainerStyle={[styles.screen, { paddingBottom: bottomInset }]}>
    <Text style={styles.title}>Progress pohon</Text>
    <Text style={styles.intro}>Foto scan yang terhubung ke pohon ini, {order === 'oldest' ? 'dari yang paling awal' : 'mulai dengan foto terbaru'}. Label perubahan dibandingkan dengan pemeriksaan sebelumnya pada pohon yang sama.</Text>
    <View style={styles.orderRow}>
      <Pressable accessibilityRole="button" accessibilityState={{ selected: order === 'oldest' }} onPress={() => changeOrder('oldest')} style={[styles.orderButton, order === 'oldest' && styles.orderSelected]}><Text style={styles.orderText}>Terlama dahulu</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityState={{ selected: order === 'newest' }} onPress={() => changeOrder('newest')} style={[styles.orderButton, order === 'newest' && styles.orderSelected]}><Text style={styles.orderText}>Terbaru dahulu</Text></Pressable>
    </View>
    {id && <Pressable accessibilityRole="button" onPress={() => router.navigate(rescanDestination(id))} style={styles.actionTarget}><Text style={styles.link}>Foto ulang pohon</Text></Pressable>}
    {result && result.total === 1 && <Text style={styles.intro}>Belum ada progress. Foto ulang pohon untuk memantau perkembangannya.</Text>}
    {result && <Text style={styles.intro}>Menampilkan {result.items.length} dari {result.total} foto.</Text>}
    {result?.items.map((item, index) => <TimelinePhoto
      key={item.id}
      item={item}
      number={index + 1}
      trend={trends[item.id]}
      // The photo we came from is already on the stack: going back collapses the
      // cycle instead of pushing a second detail screen.
      onOpen={() => { if (from && item.id === from) router.back(); else router.push(scanDetailFromTimeline(item.id)); }}
    />)}
    {result && result.items.length === 0 && <Text style={styles.intro}>Belum ada scan untuk pohon ini.</Text>}
    {!!error && <Text accessibilityRole="alert" style={styles.intro}>{error}</Text>}
    {loading && <ActivityIndicator />}
    {!loading && !result && !!id && <Pressable accessibilityRole="button" onPress={() => setReload(value => value + 1)} style={styles.actionTarget}><Text style={styles.link}>Coba lagi</Text></Pressable>}
    {!loading && result?.has_more && <Pressable accessibilityRole="button" onPress={() => { void more(); }} style={styles.actionTarget}><Text style={styles.link}>Muat lebih banyak</Text></Pressable>}
  </ScrollView>;
}

const styles = StyleSheet.create({ actionTarget: { minWidth: 48, minHeight: 48, justifyContent: 'center' },
  screen: { padding: 20, gap: 16, backgroundColor: '#F5F5F5', flexGrow: 1 },
  title: { fontSize: 22, fontWeight: '800', color: '#173D27' },
  intro: { fontSize: 15, lineHeight: 22, color: '#424242' },
  orderRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  orderButton: { minHeight: 48, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1, borderColor: '#1B5E20', borderRadius: 8 },
  orderSelected: { backgroundColor: '#C8E6C9', borderWidth: 2 },
  orderText: { color: '#173D27', fontWeight: '700' },
  card: { padding: 12, backgroundColor: 'white', borderRadius: 12, gap: 10 },
  photo: { width: '100%', height: 220, borderRadius: 8 },
  placeholder: { height: 220, justifyContent: 'center', alignItems: 'center', backgroundColor: '#E8F5E9' },
  date: { color: '#424242' }, link: { color: '#1B5E20', fontWeight: '700', paddingVertical: 12 },
  trendBadge: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  trendText: { fontSize: 13, fontWeight: '700' },
});
