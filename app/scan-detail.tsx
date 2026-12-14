import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Location from 'expo-location';
import { randomUUID } from 'expo-crypto';
import * as attemptStorage from '@/lib/payment-attempt-storage';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ApiError, getApiErrorMessage, request } from '@/lib/api';
import { createTreeMarker } from '@/lib/tree-marking';
import { showPermissionDenied } from '@/lib/feedback';
import { loadTreeDetail, type TreeDetail } from '@/lib/tree-detail';
import { createTreeManager } from '@/lib/tree-management';
import { attachScanToTree } from '@/lib/tree-rescan';
import { treeTimelineDestination } from '@/lib/tree-timeline';
import { useAuth } from '@/providers/auth-provider';
import { readCache } from '@/lib/offline-storage';
import { cacheTimeWita } from '@/lib/offline-cache';
import { useKeyboardScroll } from '@/lib/use-keyboard-scroll';
import { visibleCachedScan } from '@/lib/offline-history-window';
import { SymbolView } from 'expo-symbols';

import { ScanApiError, getScanDetail, getScanPhoto, releaseScanPhoto, type ScanPhotoSource } from '@/lib/scan-api';
import { useBottomInset } from '@/lib/use-bottom-inset';

const PRIMARY = '#1B5E20';

function resultLabel(item: { status: string; disease: string | null; confidence: number | null }) {
  if (item.disease && item.confidence !== null) return `${item.disease} · ${item.confidence.toFixed(1)}%`;
  return 'Belum Dapat Ditentukan';
}

export default function ScanDetailScreen() {
  const { id, treeId: suggestedTreeId, linkFailed, cacheResource, cacheOnly, from } = useLocalSearchParams<{ id?: string; treeId?: string; linkFailed?: string; cacheResource?: string; cacheOnly?: string; from?: string }>();
  const [item, setItem] = useState<Awaited<ReturnType<typeof getScanDetail>> | null>(null);
  const [photo, setPhoto] = useState<ScanPhotoSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const { user, offline } = useAuth();
  const userId = user?.id;
  const readOnly = !!offline || cacheOnly === '1';
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [cacheOwner, setCacheOwner] = useState<string | undefined>(undefined);
  const [, setClockTick] = useState(0);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  const { ref: scrollRef, scrollToInput } = useKeyboardScroll();
const bottomInset = useBottomInset();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [notice, setNotice] = useState('');
  const [treeState, setTreeState] = useState<{ key: string; tree?: TreeDetail; error?: string } | null>(null);
  const [treeRetry, setTreeRetry] = useState(0);
  const [trees, setTrees] = useState<TreeDetail[]>([]);
  const [treePage, setTreePage] = useState(0);
  const [moreTrees, setMoreTrees] = useState(true);
  const [selectedTree, setSelectedTree] = useState(suggestedTreeId ?? '');
  const [listBusy, setListBusy] = useState(false);
  const [listError, setListError] = useState('');
  const treeId = item?.tree_id;
  useEffect(() => { if (!readOnly) return; const timer = setInterval(() => setClockTick(value => value + 1), 1000); return () => clearInterval(timer); }, [readOnly]);
  const treeKey = `${treeId ?? ''}:${treeRetry}`;
  useEffect(() => {
    let active = true;
    if (readOnly || !treeId || user?.plan !== 'pro') return () => { active = false; };
    loadTreeDetail(path => request<TreeDetail>(path), treeId)
      .then(tree => { if (active) setTreeState({ key: treeKey, tree }); })
      .catch(() => { if (active) setTreeState({ key: treeKey, error: 'Lokasi pohon belum dapat dimuat. Periksa koneksi dan coba lagi.' }); });
    return () => { active = false; };
  }, [treeId, treeKey, user?.plan, readOnly]);
  const tree = treeState?.key === treeKey ? treeState.tree : undefined;
  const treeError = treeState?.key === treeKey ? treeState.error : undefined;
  const treeLoading = !!treeId && user?.plan === 'pro' && treeState?.key !== treeKey;
  const marker = useMemo(() => createTreeMarker({
    storage: attemptStorage,
    randomId: randomUUID,
    locate: async () => {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') { showPermissionDenied('lokasi'); throw new Error('Izin lokasi ditolak.'); }
      if (!(await Location.hasServicesEnabledAsync())) throw new Error('Layanan lokasi mati. Aktifkan GPS di pengaturan perangkat.');
      try {
        const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        return { latitude: position.coords.latitude, longitude: position.coords.longitude };
      } catch { throw new Error('Lokasi tidak dapat diperoleh. Periksa GPS dan coba lagi di area terbuka.'); }
    },
    create: data => request<{ id: string }>('/trees', { method: 'POST', body: JSON.stringify(data) }),
    associate: (treeId, scanId) => {
      if (scanId !== id || !user?.id) throw new Error('Sesi atau scan berubah.');
      return request<void>(`/trees/${encodeURIComponent(treeId)}/scans/${encodeURIComponent(scanId)}`, { method: 'PUT' });
    },
  }), [id, user?.id]);

  const loadTrees = async () => {
    if (readOnly || listBusy) return;
    setListBusy(true); setListError('');
    try {
      const page = await createTreeManager(request).list(treePage + 1);
      setTrees(current => [...current, ...page.items]);
      setTreePage(page.page); setMoreTrees(page.has_more);
    } catch { setListError('Daftar pohon tidak dapat dimuat. Coba lagi.'); }
    finally { setListBusy(false); }
  };

  const attach = async () => {
    if (readOnly || !id || !selectedTree || busyRef.current) return;
    busyRef.current = true; setBusy(true); setNotice('');
    try {
      await attachScanToTree(request, selectedTree, id);
      setItem(current => current ? { ...current, tree_id: selectedTree } : current);
      setNotice('Scan terhubung ke pohon.');
    } catch (cause) {
      setNotice(cause instanceof ApiError ? getApiErrorMessage(cause, 'Scan belum terhubung. Coba lagi.') : 'Scan belum terhubung. Coba lagi; foto tetap tersimpan di riwayat.');
    } finally { busyRef.current = false; setBusy(false); }
  };

  const mark = async () => {
    if (readOnly || !id || !user?.id || busyRef.current) return;
    // Validate before touching GPS so an empty name never starts a tree attempt.
    if (!name.trim()) { setNameError('Nama pohon wajib diisi sebelum menandai lokasi.'); return; }
    setNameError('');
    busyRef.current = true;
    setBusy(true); setNotice('');
    try {
      const treeId = await marker.mark(id, name, user!.id);
      setItem(current => current ? { ...current, tree_id: treeId } : current);
      setNotice('Lokasi pohon tersimpan dan scan terhubung.');
    } catch (cause) {
      const message = cause instanceof ApiError ? getApiErrorMessage(cause, 'Permintaan gagal.') : cause instanceof Error ? cause.message : 'Permintaan gagal.';
      setNotice(marker.pendingTreeId() ? `Penandaan belum selesai. Coba lagi untuk melanjutkan operasi yang sama. ${message}` : message);
    } finally { busyRef.current = false; setBusy(false); }
  };

  useFocusEffect(useCallback(() => {
    let active = true;
    if (!id) {
      setError('ID riwayat tidak ditemukan.');
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    if (readOnly) {
      setItem(null); setPhoto(null); setCachedAt(null);
      if (!userId || !cacheResource) {
        setError('Detail offline tidak tersedia. Buka dari riwayat tersimpan.'); setLoading(false);
        return () => { active = false; };
      }
      readCache.read<{ items: Awaited<ReturnType<typeof getScanDetail>>[] }>(userId, cacheResource)
        .then(value => {
          const found = value?.data.items.find(scan => scan.id === id);
          if (active) { setCacheOwner(userId); setItem(found ?? null); setCachedAt(value?.cachedAt ?? null); setError(found ? null : 'Detail tidak tersedia dalam riwayat tersimpan.'); }
        })
        .catch(() => { if (active) setError('Detail offline tidak tersedia.'); })
        .finally(() => { if (active) setLoading(false); });
      return () => { active = false; };
    }
    getScanDetail(id)
      .then(async (value) => {
        if (!active) return;
        const image = await getScanPhoto(id);
        if (active) { setItem(value); setPhoto(image); setError(null); }
        else releaseScanPhoto(image);
      })
      .catch((cause: unknown) => { if (active) setError(cause instanceof ScanApiError ? cause.message : 'Detail scan tidak dapat dimuat.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, readOnly, userId, cacheResource]));

  useEffect(() => () => {
    if (photo) releaseScanPhoto(photo);
  }, [photo]);

  if (loading) return <View style={styles.state}><ActivityIndicator size="large" color={PRIMARY} /><Text style={styles.text}>Memuat detail scan...</Text></View>;
  if (error || !item) return <View style={styles.state}><Text style={styles.title}>Detail tidak tersedia</Text><Text style={styles.text}>{error ?? 'Scan tidak ditemukan.'}</Text></View>;
  if (readOnly && !cachedAt) return <View style={styles.state}><ActivityIndicator size="large" color={PRIMARY} /><Text style={styles.text}>Memuat detail offline...</Text></View>;
  if (readOnly && (!user || cacheOwner !== userId || !cachedAt || !visibleCachedScan(item, user, cachedAt))) return <View style={styles.state}><Text style={styles.title}>Detail tidak tersedia</Text><Text style={styles.text}>Riwayat berada di luar batas offline atau jam perangkat berubah.</Text></View>;

  const date = new Date(item.scanned_at).toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Makassar' });
  if (readOnly) return <ScrollView contentContainerStyle={[styles.screen, { paddingBottom: bottomInset }]}>
    <Text style={styles.title}>Detail riwayat offline</Text>
    <Text style={styles.body}>Mode offline: hanya baca. Foto tidak disimpan dan tidak tersedia tanpa koneksi.</Text>
    {cachedAt ? <Text style={styles.meta}>{`Data tersimpan ${cacheTimeWita(cachedAt)}`}</Text> : null}
    <Text style={styles.meta}>Disimpan {date} WITA</Text>
    <Text style={styles.body}>{resultLabel(item)}</Text>
    <Text style={styles.body}>{item.tree_id ? 'Scan terhubung ke pohon; detail lokasi tidak tersedia offline.' : 'Scan belum terhubung ke pohon.'}</Text>
  </ScrollView>;
  return (
    // iOS needs explicit padding because it does not resize the window; Android
    // already resizes (softwareKeyboardLayoutMode=resize), so adding padding
    // there double-shifted the form. The scroll-on-focus below covers Android.
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView ref={scrollRef} contentContainerStyle={[styles.screen, { paddingBottom: bottomInset }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      {photo ? <Image source={photo} style={styles.photo} resizeMode="cover" /> : <View style={styles.photoPlaceholder}><SymbolView name={{ ios: 'leaf', android: 'eco', web: 'eco' }} tintColor="#9E9E9E" size={50} /><Text style={styles.text}>Foto tidak tersedia</Text></View>}
      <View style={styles.pending}><SymbolView name={{ ios: 'leaf', android: 'eco', web: 'eco' }} tintColor={PRIMARY} size={24} /><Text style={styles.pendingTitle}>{resultLabel(item)}</Text></View>
      {item.disease ? <Text style={styles.body}>{`Kategori: ${item.category ?? 'tidak diketahui'}. Keyakinan model ${item.confidence?.toFixed(1) ?? '—'}%.`}</Text> : <Text style={styles.body}>Tingkat keyakinan model di bawah 75% atau model tidak tersedia, sehingga hasil belum dapat dipastikan. Ambil foto ulang dengan pencahayaan lebih baik atau konsultasikan dengan tenaga ahli.</Text>}
      {item.treatment ? <Text style={styles.body}>{`Saran tindak lanjut: ${item.treatment}`}</Text> : null}
      <Text style={styles.body}>Hasil ini hanya menggambarkan bagian daun yang difoto, bukan diagnosis seluruh pohon.</Text>
      <Text style={styles.meta}>Disimpan {date} WITA</Text>
      <Text style={styles.title}>Lokasi pohon</Text>
      {item.tree_id ? user?.plan !== 'pro' ? <Text style={styles.body}>Detail lokasi tersedia untuk pengguna PRO.</Text> : <>
        {treeLoading ? <ActivityIndicator color={PRIMARY} /> : null}
        {tree ? <View style={styles.locationCard}>
          <Text style={styles.locationName}>{tree.name}</Text>
          <Text style={styles.locationText}>Lintang: {tree.latitude}</Text>
          <Text style={styles.locationText}>Bujur: {tree.longitude}</Text>
          <Text style={styles.meta}>Koordinat tersimpan dari lokasi perangkat saat penandaan; ketepatan GPS dapat berbeda.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`Lihat progress pohon ${tree.name}`} onPress={() => { if (from === 'timeline') router.back(); else router.navigate(treeTimelineDestination(tree.id, id)); }} style={styles.actionTarget}><Text style={styles.link}>Lihat progress pohon</Text></Pressable>
        </View> : null}
        {treeError ? <><Text accessibilityRole="alert" style={styles.body}>{treeError}</Text><Pressable accessibilityRole="button" onPress={() => setTreeRetry(value => value + 1)} style={styles.retry}><Text style={styles.link}>Coba lagi</Text></Pressable></> : null}
      </> : user?.plan !== 'pro' ? <><Text style={styles.body}>Penandaan lokasi tersedia untuk PRO.</Text><Pressable accessibilityRole="button" onPress={() => router.push('/payments')} style={styles.actionTarget}><Text style={styles.link}>Lihat paket PRO</Text></Pressable></> : <>
        <Text style={styles.body}>{linkFailed === '1' ? 'Scan belum terhubung; foto tetap tersimpan di riwayat. Coba lagi menghubungkan ke pohon.' : 'Hubungkan scan yang tersimpan ke pohon yang sudah ada.'}</Text>
        {suggestedTreeId && !trees.some(t => t.id === suggestedTreeId) ? <Text style={styles.body}>Pohon dari scan ulang dipilih. Anda dapat menghubungkan atau memilih pohon lain.</Text> : null}
        {trees.map(t => <Pressable key={t.id} accessibilityRole="button" accessibilityState={{ selected: selectedTree === t.id, disabled: busy }} disabled={busy} onPress={() => setSelectedTree(t.id)} style={styles.retry}><Text style={styles.link}>{selectedTree === t.id ? '✓ ' : ''}{t.name}</Text></Pressable>)}
        {listError ? <Text accessibilityRole="alert" style={styles.body}>{listError}</Text> : null}
        {moreTrees ? <Pressable accessibilityRole="button" disabled={listBusy || busy} onPress={() => { void loadTrees(); }} style={styles.retry}><Text style={styles.link}>{listBusy ? 'Memuat...' : treePage ? 'Muat pohon lainnya' : 'Pilih pohon yang ada'}</Text></Pressable> : !trees.length ? <Text style={styles.body}>Belum ada pohon tersimpan.</Text> : null}
        {selectedTree ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => { void attach(); }} style={[styles.button, busy && styles.disabled]}><Text style={styles.buttonText}>{busy ? 'Menghubungkan...' : 'Hubungkan ke pohon terpilih'}</Text></Pressable> : null}
        <Text style={styles.body}>Berdiri di dekat pohon. Lokasi perangkat akan digunakan hanya saat Anda menekan tombol.</Text>
        <TextInput accessibilityLabel="Nama pohon" placeholder="Nama pohon" value={name} onChangeText={value => { setName(value); if (nameError) setNameError(''); }} onFocus={scrollToInput} maxLength={100} editable={!busy && !marker.pendingTreeId()} style={[styles.input, !!nameError && styles.inputError]} />
        {!!nameError && <Text accessibilityRole="alert" style={styles.inputErrorText}>{nameError}</Text>}
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => { void mark(); }} style={[styles.button, busy && styles.disabled]}><Text style={styles.buttonText}>{busy ? 'Menyimpan...' : marker.pendingTreeId() ? 'Coba lagi' : 'Tandai lokasi pohon'}</Text></Pressable>
      </>}
      {!!notice && <Text accessibilityLiveRegion="polite" style={styles.body}>{notice}</Text>}
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({ actionTarget: { minWidth: 48, minHeight: 48, justifyContent: 'center' },
  flex: { flex: 1, backgroundColor: '#F5F5F5' },
  screen: { flexGrow: 1, backgroundColor: '#F5F5F5', padding: 20, paddingTop: 32 },
  locationCard: { marginTop: 12, padding: 16, borderRadius: 12, backgroundColor: '#FFFFFF' }, locationName: { color: '#173D27', fontWeight: '800', fontSize: 17 }, locationText: { color: '#424242', marginTop: 8 }, retry: { minHeight: 48, justifyContent: 'center' },
  input: { borderWidth: 1, borderColor: '#BDBDBD', borderRadius: 8, padding: 12, marginTop: 12, backgroundColor: '#fff' },
  inputError: { borderColor: '#B3261E', borderWidth: 2 },
  inputErrorText: { color: '#B3261E', fontSize: 13, marginTop: 6 },
  button: { backgroundColor: PRIMARY, borderRadius: 8, padding: 14, marginTop: 12, alignItems: 'center' },
  disabled: { opacity: 0.5 }, buttonText: { color: '#fff', fontWeight: '700' }, link: { color: PRIMARY, marginTop: 12, fontWeight: '700' },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  photo: { height: 230, width: '100%', borderRadius: 16, backgroundColor: '#E8F5E9' },
  photoPlaceholder: { height: 230, borderRadius: 16, backgroundColor: '#E8F5E9', alignItems: 'center', justifyContent: 'center', gap: 10 },
  pending: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFF8E1', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9, marginTop: 24 },
  pendingTitle: { color: '#8D6E00', fontSize: 14, fontWeight: '800' }, title: { color: '#212121', fontSize: 20, fontWeight: '800' },
  body: { color: '#424242', fontSize: 15, lineHeight: 23, marginTop: 18 }, meta: { color: '#757575', fontSize: 13, marginTop: 16 }, text: { color: '#757575', textAlign: 'center' },
});
