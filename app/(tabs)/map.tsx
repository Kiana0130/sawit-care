import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import { router, useFocusEffect } from 'expo-router';
import * as Location from 'expo-location';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError, getApiErrorMessage, request } from '@/lib/api';
import { showConfirm, showMessage, showPermissionDenied } from '@/lib/feedback';
import { readCache } from '@/lib/offline-storage';
import { cacheTimeWita, type CacheResult } from '@/lib/offline-cache';
import type { TreeDetail } from '@/lib/tree-detail';
import { createTreeManager, type TreePage } from '@/lib/tree-management';
import { useKeyboardScroll } from '@/lib/use-keyboard-scroll';
import { loadMapTrees } from '@/lib/tree-map';
import { treeTimelineDestination } from '@/lib/tree-timeline';
import TreeMap from '@/components/tree-map';
import MainMapLocation from '@/components/main-map-location';
import TreeCoordinatePicker from '@/components/tree-coordinate-picker';
import { useAuth } from '@/providers/auth-provider';
import { useBottomInset } from '@/lib/use-bottom-inset';

const manager = createTreeManager(request);
const emptyPage: TreePage = { items: [], page: 1, page_size: 20, total: 0, has_more: false };

export default function MapScreen() {
  const { user, loading: authLoading, offline } = useAuth();
  if (authLoading) return <View style={styles.center}><ActivityIndicator color="#1B5E20" /></View>;
  if (user?.plan !== 'pro') return <View style={styles.center}><Text style={styles.title}>Kelola Pohon</Text><Text style={styles.body}>Pengelolaan pohon tersedia untuk paket PRO.</Text><Pressable accessibilityRole="button" style={styles.actionTarget} onPress={() => router.push('/payments')}><Text style={styles.link}>Lihat paket PRO</Text></Pressable></View>;
  return <ProMap key={user.id} userId={user.id} offline={offline} />;
}

function ProMap({ userId, offline }: { userId: string; offline: boolean }) {
  const bottomInset = useBottomInset();
  const { ref: scrollRef, scrollToInput } = useKeyboardScroll();
  const nameInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [data, setData] = useState<TreePage>(emptyPage);
  const [pageCache, setPageCache] = useState<CacheResult<TreePage> | null>(null);
  const [mapCache, setMapCache] = useState<CacheResult<TreeDetail[]> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [mapTrees, setMapTrees] = useState<TreeDetail[]>([]);
  const [selectedTree, setSelectedTree] = useState<TreeDetail | null>(null);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapError, setMapError] = useState('');
  const mapRequestId = useRef(0);
  const [edit, setEdit] = useState<TreeDetail | null>(null);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number; accuracy: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const requestId = useRef(0);
  const busyRef = useRef(false);
  const requestedPage = useRef(1);
  const loadMap = useCallback(() => {
    const id = ++mapRequestId.current;
    setMapLoading(true); setMapError(''); setMapTrees([]); setSelectedTree(null);
    setMapCache(null);
    const promise = offline ? readCache.read<TreeDetail[]>(userId, 'trees:map').then(value => { if (!value) throw new Error('Cache unavailable'); return value; }) : readCache.load(userId, 'trees:map', async () => {
      const trees = await loadMapTrees(manager.list);
      if (id !== mapRequestId.current) throw new Error('Session changed');
      return trees;
    });
    promise.then(result => { if (id === mapRequestId.current) { setMapTrees(result.data); setMapCache(result); } })
      .catch((cause: unknown) => { if (id === mapRequestId.current) { if (cause instanceof ApiError && (cause.code === 'PRO_REQUIRED' || cause.status === 401 || cause.status === 403)) setAccessDenied(true); else setMapError('Peta tidak dapat dimuat. Periksa koneksi dan coba lagi.'); } })
      .finally(() => { if (id === mapRequestId.current) setMapLoading(false); });
  }, [userId, offline]);
  const load = useCallback((page: number) => {
    requestedPage.current = page;
    const id = ++requestId.current;
    setLoading(true); setError(''); setPageCache(null); setEdit(null);
    const promise = offline ? readCache.read<TreePage>(userId, `trees:${page}`).then(value => { if (!value) throw new Error('Cache unavailable'); return value; }) : readCache.load(userId, `trees:${page}`, async () => {
      const result = await manager.list(page);
      if (id !== requestId.current) throw new Error('Session changed');
      return result;
    });
    promise.then(result => { if (id === requestId.current) { setData(result.data); setPageCache(result); } })
      .catch((cause: unknown) => { if (id === requestId.current) { if (cause instanceof ApiError && (cause.code === 'PRO_REQUIRED' || cause.status === 401 || cause.status === 403)) setAccessDenied(true); else setError(getApiErrorMessage(cause, 'Daftar pohon tidak dapat dimuat.')); } })
      .finally(() => { if (id === requestId.current) setLoading(false); });
  }, [userId, offline]);
  useFocusEffect(useCallback(() => {
    load(1); loadMap();
    return () => { requestId.current++; mapRequestId.current++; setSelectedTree(null); };
  }, [load, loadMap]));

  const readOnly = offline || accessDenied || loading || mapLoading || !!error || !!mapError || !pageCache || !mapCache || pageCache.source === 'cache' || mapCache.source === 'cache';
  const readOnlyRef = useRef(readOnly);
  useLayoutEffect(() => { readOnlyRef.current = readOnly; }, [readOnly]);

  function beginEdit(tree: TreeDetail) {
    if (readOnly) return;
    setUserLocation(null); setEdit(tree); setName(tree.name); setNameError(''); setLatitude(String(tree.latitude)); setLongitude(String(tree.longitude));
  }
  async function run(action: () => Promise<void>) {
    if (readOnlyRef.current || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await action(); } catch (cause) {
      if (cause instanceof ApiError && (cause.code === 'PRO_REQUIRED' || cause.status === 401 || cause.status === 403)) setAccessDenied(true);
      showMessage('Tidak berhasil', cause instanceof ApiError ? (cause.code === 'PRO_REQUIRED' ? 'Paket PRO diperlukan untuk mengelola pohon.' : getApiErrorMessage(cause, 'Coba lagi.')) : cause instanceof Error ? cause.message : 'Coba lagi.');
    } finally { busyRef.current = false; setBusy(false); }
  }
  function save() {
    if (!edit) return;
    if (!name.trim()) { setNameError('Nama pohon wajib diisi.'); return; }
    setNameError('');
    void run(async () => { await manager.update(edit.id, { name, latitude, longitude }); try { await readCache.clearUser(userId); } catch { /* best effort */ } setEdit(null); load(data.page); loadMap(); });
  }
  function locate() {
    void run(async () => {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) { showPermissionDenied('lokasi'); return; }
      if (!(await Location.hasServicesEnabledAsync())) throw new Error('Layanan lokasi mati. Aktifkan GPS di pengaturan perangkat.');
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setUserLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy });
    });
  }
  function remove(tree: TreeDetail) {
    if (readOnly) return;
    showConfirm('Hapus pohon?', `Hapus ${tree.name}? Riwayat scan tetap tersimpan, tetapi tidak lagi terkait dengan pohon ini.`, 'Hapus', () => {
      void run(async () => { await manager.remove(tree.id); try { await readCache.clearUser(userId); } catch { /* best effort */ } setEdit(null); load(data.items.length === 1 && data.page > 1 ? data.page - 1 : data.page); loadMap(); });
    });
  }

  if (accessDenied) return <View style={styles.center}><Text style={styles.body}>Akses pohon tidak tersedia. Periksa sesi dan paket PRO Anda.</Text></View>;
  // iOS needs explicit padding; Android already resizes the window for the
  // keyboard, so padding there double-shifted the form. Scrolling on focus is
  // what actually keeps the "Nama pohon" field visible on Android.
  return <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
  <ScrollView ref={scrollRef} contentContainerStyle={[styles.container, { paddingBottom: bottomInset }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
    <Text style={styles.title}>Kelola Pohon</Text>
    <Text style={styles.body}>Pohon yang ditandai dari riwayat scan ditampilkan di sini.</Text>
    <Text style={styles.heading}>Peta pohon</Text>
    {mapCache?.source === 'cache' && <Text style={styles.body}>Peta tersimpan {cacheTimeWita(mapCache.cachedAt)}; mungkin tidak terbaru. Hanya baca.</Text>}
    {mapLoading ? <ActivityIndicator color="#1B5E20" /> : mapError ? <View><Text style={styles.error}>{mapError}</Text><Pressable accessibilityRole="button" style={styles.actionTarget} onPress={loadMap}><Text style={styles.link}>Coba lagi</Text></Pressable></View> : mapTrees.length === 0 ? <Text style={styles.body}>Belum ada pohon yang ditandai.</Text> : readOnly ? <Text style={styles.body}>Peta daring tidak tersedia dalam mode hanya baca. Koordinat tersimpan tersedia di daftar.</Text> : <MainMapLocation>{location => <TreeMap trees={mapTrees} onSelect={setSelectedTree} userLocation={location} />}</MainMapLocation>}
    {!readOnly && selectedTree && <View style={styles.card}>
      <Text style={styles.body}>Pohon dipilih</Text>
      <Text style={styles.heading}>{selectedTree.name}</Text>
      <Text style={styles.body}>{selectedTree.latitude}, {selectedTree.longitude}</Text>
      <Pressable accessibilityRole="button" style={styles.actionTarget} accessibilityLabel={`Lihat progress pohon ${selectedTree.name}`} onPress={() => router.navigate(treeTimelineDestination(selectedTree.id))}><Text style={styles.link}>Lihat progress pohon</Text></Pressable>
    </View>}
    {pageCache?.source === 'cache' && <Text style={styles.body}>Daftar tersimpan {cacheTimeWita(pageCache.cachedAt)}; mungkin tidak terbaru. Hanya baca.</Text>}
    {loading ? <ActivityIndicator color="#1B5E20" /> : error ? <View><Text style={styles.error}>{error}</Text><Pressable accessibilityRole="button" style={styles.actionTarget} onPress={() => load(requestedPage.current)}><Text style={styles.link}>Coba lagi</Text></Pressable></View> : <>
      {data.items.length === 0 && <Text style={styles.body}>Belum ada pohon yang ditandai.</Text>}
      {data.items.map(tree => <View key={tree.id} style={styles.card}>
        <Text style={styles.heading}>{tree.name}</Text><Text style={styles.body}>{tree.latitude}, {tree.longitude}</Text>
        <Pressable accessibilityRole="button" style={styles.actionTarget} onPress={() => router.navigate(treeTimelineDestination(tree.id))}><Text style={styles.link}>Lihat progress pohon</Text></Pressable>
        {!readOnly && (edit?.id === tree.id ? <View>
          <Text style={styles.label}>Nama pohon</Text><TextInput ref={nameInputRef} accessibilityLabel="Nama pohon" value={name} onChangeText={value => { setName(value); if (nameError) setNameError(''); }} onFocus={() => scrollToInput(nameInputRef.current)} maxLength={100} style={[styles.input, !!nameError && styles.inputError]} />
          {!!nameError && <Text accessibilityRole="alert" style={styles.inputErrorText}>{nameError}</Text>}
          <Text style={styles.label}>Latitude</Text><TextInput accessibilityLabel="Latitude" value={latitude} onChangeText={setLatitude} keyboardType="numbers-and-punctuation" style={styles.input} />
          <Text style={styles.label}>Longitude</Text><TextInput accessibilityLabel="Longitude" value={longitude} onChangeText={setLongitude} keyboardType="numbers-and-punctuation" style={styles.input} />
          <Text style={styles.body}>Ketuk peta atau geser penanda pohon untuk memilih koordinat. Lokasi peta adalah perkiraan.</Text>
          <TreeCoordinatePicker coordinate={latitude.trim() && longitude.trim() && Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude)) && Math.abs(Number(latitude)) <= 90 && Math.abs(Number(longitude)) <= 180 ? { latitude: Number(latitude), longitude: Number(longitude) } : { latitude: tree.latitude, longitude: tree.longitude }} userLocation={userLocation} onChange={coordinate => { setLatitude(String(coordinate.latitude)); setLongitude(String(coordinate.longitude)); }} />
          <Pressable accessibilityRole="button" style={styles.actionTarget} disabled={busy} onPress={locate}><Text style={styles.link}>Tampilkan lokasi saya (opsional)</Text></Pressable>
          {userLocation && <View><Text style={styles.body}>Lokasi Anda adalah perkiraan. {userLocation.accuracy != null && Number.isFinite(userLocation.accuracy) && userLocation.accuracy >= 0 ? `Ketidakpastian GPS sekitar ${Math.ceil(userLocation.accuracy)} meter.` : 'Ketidakpastian GPS tidak tersedia.'}</Text><Pressable accessibilityRole="button" style={styles.actionTarget} disabled={busy} onPress={() => { setLatitude(String(userLocation.latitude)); setLongitude(String(userLocation.longitude)); }}><Text style={styles.link}>Gunakan lokasi saya untuk pohon</Text></Pressable></View>}
          <View style={styles.row}><Pressable accessibilityRole="button" style={styles.actionTarget} disabled={busy} onPress={save}><Text style={styles.link}>Simpan</Text></Pressable><Pressable accessibilityRole="button" style={styles.actionTarget} disabled={busy} onPress={() => setEdit(null)}><Text style={styles.link}>Batal</Text></Pressable></View>
        </View> : <View style={styles.row}><Pressable accessibilityRole="button" style={styles.actionTarget} disabled={busy} onPress={() => beginEdit(tree)}><Text style={styles.link}>Edit</Text></Pressable><Pressable accessibilityRole="button" style={styles.actionTarget} disabled={busy} onPress={() => remove(tree)}><Text style={styles.danger}>Hapus</Text></Pressable></View>)}
      </View>)}
      <View style={styles.row}>{data.page > 1 && <Pressable accessibilityRole="button" style={styles.actionTarget} onPress={() => load(data.page - 1)}><Text style={styles.link}>Sebelumnya</Text></Pressable>}{data.has_more && <Pressable accessibilityRole="button" style={styles.actionTarget} onPress={() => load(data.page + 1)}><Text style={styles.link}>Berikutnya</Text></Pressable>}</View>
    </>}
  </ScrollView>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#F5F5F5' },
  container: { flexGrow: 1, padding: 24, paddingTop: 60, gap: 16, backgroundColor: '#F5F5F5' },
  flex: { flex: 1, backgroundColor: '#F5F5F5' },
  title: { color: '#212121', fontSize: 24, fontWeight: '800' },
  heading: { color: '#212121', fontSize: 18, fontWeight: '700' },
  body: { color: '#616161', fontSize: 14, marginVertical: 6 },
  label: { color: '#424242', marginTop: 12, marginBottom: 4 },
  card: { backgroundColor: '#fff', borderRadius: 12, padding: 16 },
  input: { borderWidth: 1, borderColor: '#BDBDBD', borderRadius: 8, padding: 10, color: '#212121' },
  inputError: { borderColor: '#B3261E', borderWidth: 2 },
  inputErrorText: { color: '#B3261E', fontSize: 13, marginTop: 6 },
  row: { flexDirection: 'row', gap: 24, marginTop: 14 },
  actionTarget: { minWidth: 48, minHeight: 48, justifyContent: 'center' },
  link: { minHeight: 48, minWidth: 48, color: '#1B5E20', fontWeight: '700', paddingVertical: 8 },
  danger: { minHeight: 48, minWidth: 48, color: '#B3261E', fontWeight: '700', paddingVertical: 8 },
  error: { color: '#B3261E' },
});
