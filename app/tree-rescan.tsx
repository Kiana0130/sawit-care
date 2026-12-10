import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { request } from '@/lib/api';
import { loadTreeDetail, type TreeDetail } from '@/lib/tree-detail';
import { loadTreeTimeline, treeTimelineDestination, type TreeTimelinePage } from '@/lib/tree-timeline';
import { getScanPhoto, releaseScanPhoto, type ScanPhotoSource } from '@/lib/scan-api';
import ScanScreen from './(tabs)/scan';

export default function TreeRescanScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [state, setState] = useState<{ key: string; tree?: TreeDetail; error?: string } | null>(null);
  const [reference, setReference] = useState<{ key: string; photo?: ScanPhotoSource; message?: string } | null>(null);
  const [referenceRetry, setReferenceRetry] = useState(0);
  const [retry, setRetry] = useState(0);
  const [takingPhoto, setTakingPhoto] = useState(false);
  const key = `${id ?? ''}:${retry}`;
  const tree = state?.key === key ? state.tree : undefined;
  const error = !id ? 'Pohon tidak ditemukan.' : state?.key === key ? state.error : undefined;
  useEffect(() => {
    let active = true;
    if (!id) return () => { active = false; };
    loadTreeDetail(path => request<TreeDetail>(path), id).then(value => { if (active) setState({ key, tree: value }); }).catch(() => { if (active) setState({ key, error: 'Pohon tidak tersedia. Periksa akses PRO dan koneksi.' }); });
    return () => { active = false; };
  }, [id, key]);
  const referenceKey = `${tree?.id ?? ''}:${referenceRetry}`;
  const referencePhoto = reference?.key === referenceKey ? reference.photo : undefined;
  const referenceState = reference?.key === referenceKey ? reference.message : 'Memuat foto sebelumnya...';
  useEffect(() => {
    let active = true;
    let acquired: ScanPhotoSource | null = null;
    if (tree) loadTreeTimeline(path => request<TreeTimelinePage>(path), tree.id, null, 'newest').then(async page => {
      if (!page.items.length) { if (active) setReference({ key: referenceKey, message: 'Belum ada foto sebelumnya.' }); return; }
      const photo = await getScanPhoto(page.items[0].id);
      if (!active) { releaseScanPhoto(photo); return; }
      acquired = photo; setReference({ key: referenceKey, photo });
    }).catch(() => { if (active) setReference({ key: referenceKey, message: 'Foto sebelumnya tidak dapat dimuat.' }); });
    return () => { active = false; if (acquired) releaseScanPhoto(acquired); };
  }, [tree, referenceKey]);
  if (takingPhoto && tree) return <ScanScreen treeId={tree.id} referencePhoto={referencePhoto} referenceState={referenceState} onRetryReference={() => setReferenceRetry(x => x + 1)} />;
  return <View style={styles.screen}>
    {error ? <><Text accessibilityRole="alert">{error}</Text><Pressable accessibilityRole="button" onPress={() => setRetry(x => x + 1)} style={styles.actionTarget}><Text style={styles.action}>Coba lagi</Text></Pressable></> : !tree ? <ActivityIndicator /> : <>
      <Text style={styles.title}>Scan ulang: {tree.name}</Text>
      <Text style={styles.body}>Foto baru disimpan sebagai scan terpisah. Scan akan dihubungkan ke pohon setelah foto tersimpan. Hasil AI belum tersedia.</Text>
      <Text style={styles.body}>Saat mengambil foto, hanya foto terbaru ditampilkan sebagai acuan. Foto lain tetap tersedia di timeline.</Text>
      <Pressable accessibilityRole="button" onPress={() => router.push(treeTimelineDestination(tree.id))} style={styles.actionTarget}><Text style={styles.action}>Lihat semua foto di timeline</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={() => setTakingPhoto(true)} style={styles.actionTarget}><Text style={styles.action}>Ambil atau pilih foto</Text></Pressable>
    </>}
  </View>;
}
const styles = StyleSheet.create({ actionTarget: { minWidth: 48, minHeight: 48, justifyContent: 'center' }, screen: { flex: 1, padding: 24, backgroundColor: '#F5F5F5', gap: 16 }, title: { fontSize: 22, fontWeight: '800', color: '#173D27' }, body: { fontSize: 15, lineHeight: 23 }, action: { color: '#1B5E20', fontWeight: '700', paddingVertical: 16 } });
