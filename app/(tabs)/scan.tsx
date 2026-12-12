import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import { randomUUID } from 'expo-crypto';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { showConfirm, showMessage, showPermissionDenied } from '@/lib/feedback';
import { request } from '@/lib/api';
import { attachScanToTree } from '@/lib/tree-rescan';
import { ScanApiError, getScanByClientId, type ScanPhotoSource, type ScanClassification } from '@/lib/scan-api';
import { classifyCondition, topCondition, MODEL2_VERSION } from '@/lib/classify-model';
import { insertScan, getScan, incrementLocalUsage, localUsage } from '@/lib/local-scan-db';
import { saveLocalPhoto } from '@/lib/scan-photo-store';
import { syncScan } from '@/lib/scan-sync';
import { remainingQuota } from '@/lib/local-scan-core';
import { loadPhotoRetention } from '@/lib/photo-retention';

import { pendingScans } from '@/lib/pending-scan-storage';
import { useAuth } from '@/providers/auth-provider';

const PRIMARY = '#1B5E20';

export default function ScanScreen({ treeId, referencePhoto, referenceState, onRetryReference }: { treeId?: string; referencePhoto?: ScanPhotoSource | null; referenceState?: string; onRetryReference?: () => void } = {}) {
  const [image, setImage] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [loading, setLoading] = useState(false);
  const { user, tokenGeneration, offline } = useAuth();
  const account = user?.id ?? '';
  const currentAccount = useRef(account);
  const currentSession = useRef(tokenGeneration);
  const [pending, setPending] = useState<string | null>(null);
  const [readyAccount, setReadyAccount] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [experiment, setExperiment] = useState<{ uri: string; generation: number; scores: Record<string, number> } | null>(null);
  const [experimentLoading, setExperimentLoading] = useState(false);
  useEffect(() => {
    currentAccount.current = account;
    currentSession.current = tokenGeneration;
    let active = true;
    // Reset account-bound state before loading the next account's pending marker.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReadyAccount(''); setPending(null); setStorageError(false); setImage(null); setExperiment(null); setExperimentLoading(false);
    if (account) pendingScans.get(account).then(value => {
      if (active) { setPending(value); setReadyAccount(account); }
    }).catch(() => { if (active) setStorageError(true); });
    return () => { active = false; };
  }, [account, tokenGeneration]);

  const recoverPendingScan = async () => {
    if (!account || readyAccount !== account) return;
    setLoading(true);
    try {
      const result = await pendingScans.recoverWithTree(account, async clientId => {
        if (currentAccount.current !== account) throw new Error('Account changed');
        const result = await getScanByClientId(clientId, tokenGeneration);
        if (currentAccount.current !== account) throw new Error('Account changed');
        return result;
      }, async (targetTree, scanId) => {
        if (currentAccount.current !== account) throw new Error('Account changed');
        await attachScanToTree((path, init) => request(path, init, tokenGeneration), targetTree, scanId);
        if (currentAccount.current !== account) throw new Error('Account changed');
      });
      if (currentAccount.current === account) { setPending(null); router.push({ pathname: '/scan-detail', params: { id: result.id, ...(result.treeId ? { treeId: result.treeId } : {}) } }); }
    } catch (cause) {
      if (currentAccount.current === account) {
        if (cause && typeof cause === 'object' && 'code' in cause && cause.code === 'HISTORY_UPGRADE_REQUIRED') showMessage('Scan sudah tersimpan', 'Scan lebih dari 7 hari tersimpan, tetapi hanya dapat dibuka dengan PRO aktif. Status tetap disimpan agar dapat diperiksa kembali.');
        else showMessage('Belum dapat dipastikan', 'Scan atau hubungan ke pohon belum dapat dipastikan. Coba periksa lagi nanti; foto mungkin sudah tersimpan di riwayat.');
      }
    } finally { setLoading(false); }
  };
  const forgetPending = () => showConfirm('Mulai scan baru?', 'Scan sebelumnya mungkin sudah tersimpan atau masih diproses. Periksa riwayat terlebih dahulu. Melanjutkan dapat membuat scan duplikat.', 'Saya mengerti', () => {
    if (currentAccount.current !== account) return;
    void pendingScans.discard(account).then(() => { if (currentAccount.current === account) setPending(null); }).catch(() => showMessage('Penyimpanan tidak tersedia', 'Tidak dapat menghapus status scan. Coba lagi.'));
  });

  const takePhoto = async () => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        showPermissionDenied('kamera');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ allowsEditing: true, aspect: [4, 3], quality: 0.8 });
      if (!result.canceled && currentAccount.current === account && currentSession.current === tokenGeneration) setImage(result.assets[0]);
    } catch {
      showMessage('Kamera tidak tersedia', 'Tidak dapat membuka kamera. Silakan coba lagi.');
    }
  };

  const pickImage = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showPermissionDenied('galeri foto');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [4, 3], quality: 0.8 });
      if (!result.canceled && currentAccount.current === account && currentSession.current === tokenGeneration) setImage(result.assets[0]);
    } catch {
      showMessage('Galeri tidak tersedia', 'Tidak dapat membuka galeri. Silakan coba lagi.');
    }
  };

  const testModel = () => {
    if (!image || !account || experimentLoading) return;
    const selected = image.uri;
    showConfirm('Uji model eksperimental', 'Foto akan dikirim ke server untuk pengujian. Skor mentah tidak andal dan bukan probabilitas terkalibrasi, bukan diagnosis dan tidak boleh digunakan untuk keputusan atau perawatan. Hasil tidak tersimpan dalam riwayat atau scan; foto dapat diproses sementara di server. Lanjutkan?', 'Kirim untuk uji', () => {
      if (currentAccount.current !== account || currentSession.current !== tokenGeneration) return;
      setExperiment(null); setExperimentLoading(true);
      void import('@/lib/experimental-classify').then(module => module.classifyExperimental(selected, tokenGeneration)).then(scores => {
        if (currentAccount.current === account && currentSession.current === tokenGeneration) setExperiment({ uri: selected, generation: tokenGeneration, scores });
      }).catch((error: unknown) => {
        if (currentAccount.current !== account || currentSession.current !== tokenGeneration) return;
        const status = error && typeof error === 'object' && 'status' in error ? error.status : 0;
        showMessage('Uji eksperimental gagal', status === 404 ? 'Fitur eksperimen dinonaktifkan atau tidak tersedia di server.' : status === 503 ? 'Model eksperimental tidak tersedia di server.' : status === 401 ? 'Sesi berakhir. Silakan login kembali.' : 'Foto atau layanan tidak dapat diproses. Periksa koneksi dan coba lagi.');
      }).finally(() => { if (currentAccount.current === account && currentSession.current === tokenGeneration) setExperimentLoading(false); });
    });
  };

  const submit = async () => {
    if (!account || readyAccount !== account || pending || storageError) return;
    if (!image) {
      showMessage('Pilih foto', 'Ambil foto atau pilih gambar daun sebelum menyimpan.');
      return;
    }
    setLoading(true);
    try {
      // Quota: server while online, local ledger while offline (FR-13, FR-14).
      let remaining: number | null = null;
      if (!offline) {
        try {
          remaining = (await import('@/lib/scan-api').then((module) => module.getScanQuota(tokenGeneration))).remaining;
        } catch {
          remaining = null;
        }
      }
      if (remaining === null) {
        const local = await localUsage(account);
        remaining = remainingQuota(local.scanCount, user?.plan === 'pro');
      }
      if (remaining !== null && remaining <= 0) {
        showMessage('Kuota habis', 'Kuota scan harian Anda sudah digunakan. Coba lagi besok pukul 00.00 WITA.');
        return;
      }
      if (currentAccount.current !== account) return;
      // Model 2 runs on the device (SRS 1.3.1). Model 1 is not available yet, so
      // every photo is treated as an oil-palm leaf per the current product decision.
      let classification: ScanClassification | undefined;
      try {
        const scores = await classifyCondition(image.uri);
        const top = topCondition(scores);
        classification = { conditionCode: top.condition, confidence: top.confidence, model2Version: MODEL2_VERSION };
      } catch {
        // A missing model or an unreadable image must not block saving the photo.
        classification = undefined;
      }
      if (currentAccount.current !== account) return;

      // Save locally first, then sync (SDD 3.2 offline-first).
      const clientId = randomUUID();
      const photoUri = await saveLocalPhoto(image.uri);
      const policy = await loadPhotoRetention(account).catch(() => null);
      await insertScan({
        id: clientId,
        userId: account,
        treeId: treeId ?? null,
        conditionCode: classification?.conditionCode ?? null,
        resultStatus: classification ? 'CLASSIFIED' : 'UNDETERMINED',
        confidence: classification?.confidence ?? null,
        model2Version: classification?.model2Version ?? null,
        scannedAt: new Date().toISOString(),
        photoLocalUri: photoUri,
        retentionPolicy: policy,
      });
      await incrementLocalUsage(account);

      if (!offline) {
        const stored = await getScan(account, clientId);
        const item = stored ? await syncScan(stored, tokenGeneration) : null;
        if (item) {
          if (currentAccount.current !== account) return;
          if (treeId) {
            try {
              await attachScanToTree((path, init) => request(path, init, tokenGeneration), treeId, item.id);
            } catch {
              showMessage('Scan tersimpan', 'Hasil sudah tersimpan, tetapi belum terhubung ke pohon. Hubungkan dari halaman detail.');
            }
          }
          router.push({ pathname: '/scan-detail', params: { id: item.id, ...(treeId ? { treeId } : {}) } });
          return;
        }
      }
      showMessage('Tersimpan di perangkat', 'Hasil pemeriksaan sudah disimpan dan akan disinkronkan otomatis saat koneksi tersedia. Lihat statusnya di Riwayat.');
      router.push('/(tabs)/history');
    } catch (cause) {
      if (currentAccount.current !== account) return;
      try {
        const value = await pendingScans.get(account);
        setPending(value);
        if (value) { showMessage('Status scan belum pasti', 'Periksa status scan sebelum mengirim ulang. Scan mungkin sudah tersimpan.'); return; }
      } catch { setStorageError(true); }
      const message = cause instanceof ScanApiError ? cause.message : 'Penyimpanan atau pengiriman tidak tersedia. Coba lagi.';
      showMessage('Scan tidak dapat dikirim', message);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return <View style={styles.loadingContainer}><ActivityIndicator size="large" color={PRIMARY} /><Text style={styles.loadingText}>Menganalisis foto...</Text><Text style={styles.loadingSubtext}>Klasifikasi berjalan di perangkat, lalu hasil disimpan.</Text></View>;
  }

  const submitDisabled = !account || readyAccount !== account || !!pending || storageError;
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
      <Text style={styles.headerTitle}>Pindai Daun Sawit</Text>
      <Text style={styles.prototypeNote}>Untuk memeriksa kiriman yang belum pasti, penanda pemulihan berisi ID scan dan bila ada ID pohon disimpan di perangkat, bukan foto. Di browser data ini tidak terenkripsi dan dapat dibaca pengguna perangkat atau skrip situs; jangan gunakan perangkat bersama. Di aplikasi, data dilindungi penyimpanan aman perangkat. Keluar akun tidak menghapus penanda yang belum selesai; penanda dihapus setelah pemulihan berhasil, penolakan pasti, atau Anda memilih mulai ulang dengan risiko duplikat. Menghapus data browser atau uninstall dapat menghilangkan pemulihan (di iOS data dapat tetap tersimpan setelah uninstall).</Text>
      {storageError && <Text>Penyimpanan tidak tersedia. Tutup dan buka kembali layar ini sebelum mengirim scan.</Text>}
      {pending && readyAccount === account && <View style={styles.pendingCard}>
        <Text style={styles.pendingNotice}>Status scan sebelumnya belum pasti. Periksa status atau riwayat sebelum membuat scan baru.</Text>
        <Pressable accessibilityRole="button" style={({ pressed }) => [styles.recoveryButton, pressed && styles.pressed]} onPress={recoverPendingScan}><Text style={styles.recoveryText}>Periksa status scan</Text></Pressable>
        <Pressable accessibilityRole="button" style={({ pressed }) => [styles.riskyButton, pressed && styles.pressed]} onPress={forgetPending}><Text style={styles.riskyText}>Mulai scan baru meski berisiko duplikat</Text></Pressable>
      </View>}
      {treeId ? <View style={styles.compare}>
        <View style={styles.compareItem}><Text>Foto sebelumnya (terbaru, sebagai acuan)</Text>{referencePhoto ? <Image source={referencePhoto} style={styles.comparePhoto} /> : <><Text>{referenceState}</Text>{referenceState?.includes('tidak dapat') && <Pressable accessibilityRole="button" onPress={onRetryReference} style={styles.retryReference}><Text style={styles.buttonSecondaryText}>Coba lagi</Text></Pressable>}</>}</View>
        <View style={styles.compareItem}><Text>Foto baru</Text>{image ? <Image source={{ uri: image.uri }} style={styles.comparePhoto} /> : <Text>Belum ada foto dipilih</Text>}</View>
      </View> : <View style={styles.imageContainer}>
        {image ? <Image source={{ uri: image.uri }} style={styles.image} /> : <View style={styles.placeholder}><SymbolView name={{ ios: 'camera', android: 'photo_camera', web: 'photo_camera' }} tintColor="#9E9E9E" size={48} /><Text style={styles.placeholderText}>Belum ada foto dipilih</Text></View>}
      </View>}
      <View style={styles.hint}><SymbolView name={{ ios: 'lightbulb', android: 'lightbulb', web: 'lightbulb' }} tintColor="#616161" size={16} /><Text style={styles.hintText}>Foto dari dekat bagian daun yang ingin diperiksa, bukan seluruh pohon atau pelepah. Isi sebagian besar bingkai dengan bagian tersebut; sertakan area yang berubah warna dan sekitarnya. Gunakan cahaya cukup tanpa silau, ketuk untuk fokus bila tersedia, dan pegang kamera stabil. Periksa hasilnya; ambil ulang jika buram.</Text></View>
      <Text style={styles.prototypeNote}>Pemeriksaan kualitas belum terkalibrasi: foto yang baik bisa ditolak dan foto yang buruk bisa lolos. Pemeriksaan tidak memastikan adanya daun atau kelayakan diagnosis.</Text>
      <View style={styles.buttonRow}>
        <Pressable accessibilityRole="button" style={[styles.buttonSecondary, styles.buttonHalf]} onPress={takePhoto}><SymbolView name={{ ios: 'camera', android: 'photo_camera', web: 'photo_camera' }} tintColor={PRIMARY} size={19} /><Text style={styles.buttonSecondaryText}>Ambil Foto</Text></Pressable>
        <Pressable accessibilityRole="button" style={[styles.buttonSecondary, styles.buttonHalf]} onPress={pickImage}><SymbolView name={{ ios: 'photo', android: 'photo_library', web: 'photo_library' }} tintColor={PRIMARY} size={19} /><Text style={styles.buttonSecondaryText}>Galeri</Text></Pressable>
      </View>
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: !image || !account || experimentLoading }} disabled={!image || !account || experimentLoading} style={[styles.buttonSecondary, (!image || !account || experimentLoading) && styles.buttonDisabled]} onPress={testModel}><Text style={styles.buttonSecondaryText}>{experimentLoading ? 'Menguji model...' : 'Uji model eksperimental (opsional)'}</Text></Pressable>
      {experiment && image?.uri === experiment.uri && tokenGeneration === experiment.generation && <View style={styles.pendingCard}><Text style={styles.pendingNotice}>Skor mentah eksperimen — tidak andal, bukan probabilitas terkalibrasi dan bukan diagnosis. Jangan gunakan untuk keputusan atau perawatan. Hasil tidak tersimpan.</Text>{Object.entries(experiment.scores).map(([name, score]) => <Text key={name}>{name}: {score.toFixed(6)}</Text>)}</View>}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: submitDisabled }} style={({ pressed }) => [styles.buttonPrimary, submitDisabled && styles.buttonDisabled, pressed && !submitDisabled && styles.pressed]} onPress={submit} disabled={submitDisabled}><SymbolView name={{ ios: 'square.and.arrow.up', android: 'upload', web: 'upload' }} tintColor="#FFFFFF" size={19} /><Text style={styles.buttonPrimaryText}>Analisis & Simpan</Text></Pressable>
      <Text style={styles.prototypeNote}>Model klasifikasi berjalan di perangkat. Hasil dan tingkat keyakinan ditampilkan di halaman hasil; di bawah 75% hasil dinyatakan belum dapat ditentukan.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  retryReference: { minWidth: 48, minHeight: 48, justifyContent: 'center' },
  compare: { flexDirection: 'row', gap: 12, marginBottom: 16 }, compareItem: { flex: 1, gap: 8 }, comparePhoto: { width: '100%', height: 200, borderRadius: 8 },
  scroll: { flex: 1, backgroundColor: '#F5F5F5' }, container: { flexGrow: 1, padding: 20, paddingTop: 60 },
  pendingCard: { backgroundColor: '#FFF8E8', borderColor: '#B86E00', borderWidth: 1, borderRadius: 12, padding: 12, gap: 10, marginBottom: 16 },
  pendingNotice: { color: '#593500', fontSize: 14, lineHeight: 20 },
  recoveryButton: { minHeight: 48, backgroundColor: PRIMARY, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 10 },
  recoveryText: { color: '#FFF', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  riskyButton: { minHeight: 48, backgroundColor: '#FFF', borderColor: '#A13B1C', borderWidth: 2, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 10 },
  riskyText: { color: '#8A2E14', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  buttonDisabled: { backgroundColor: '#767676' },
  headerTitle: { fontSize: 24, fontWeight: '800', color: '#212121', marginBottom: 20, textAlign: 'center' },
  imageContainer: { backgroundColor: '#FFF', borderRadius: 16, height: 300, justifyContent: 'center', alignItems: 'center', marginBottom: 16, overflow: 'hidden', elevation: 2, borderWidth: 1, borderColor: '#E0E0E0' }, image: { width: '100%', height: '100%' }, placeholder: { alignItems: 'center', gap: 8 }, placeholderText: { color: '#9E9E9E', fontSize: 16 },
  hint: { alignItems: 'center', flexDirection: 'row', gap: 6, justifyContent: 'center', marginBottom: 24 }, hintText: { color: '#616161', flex: 1, fontSize: 13, textAlign: 'center' }, buttonRow: { flexDirection: 'row', gap: 12, marginBottom: 12 }, buttonHalf: { flex: 1 },
  buttonPrimary: { alignItems: 'center', backgroundColor: PRIMARY, flexDirection: 'row', gap: 8, justifyContent: 'center', marginTop: 8, paddingVertical: 16, borderRadius: 12 }, buttonSecondary: { alignItems: 'center', backgroundColor: '#FFF', flexDirection: 'row', gap: 8, justifyContent: 'center', paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: '#E0E0E0' }, buttonPrimaryText: { color: '#FFF', fontSize: 16, fontWeight: '800' }, buttonSecondaryText: { color: PRIMARY, fontSize: 15, fontWeight: '700' }, pressed: { opacity: 0.8 },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F5F5F5', padding: 24 }, loadingText: { fontSize: 18, fontWeight: '700', color: PRIMARY, marginTop: 16 }, loadingSubtext: { fontSize: 14, color: '#757575', marginTop: 8, textAlign: 'center', paddingHorizontal: 20 }, prototypeNote: { color: '#757575', fontSize: 12, marginTop: 14, textAlign: 'center' },
});
