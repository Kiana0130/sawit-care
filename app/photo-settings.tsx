import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import { showMessage } from '@/lib/feedback';
import {
  DEFAULT_PHOTO_RETENTION,
  PHOTO_RETENTION_OPTIONS,
  loadPhotoRetention,
  savePhotoRetention,
  type PhotoRetentionPolicy,
} from '@/lib/photo-retention';
import { useAuth } from '@/providers/auth-provider';
import { useBottomInset } from '@/lib/use-bottom-inset';

const PRIMARY = '#1B5E20';

export default function PhotoSettingsScreen() {
  const { user } = useAuth();
  const userId = user?.id;
const bottomInset = useBottomInset();
  const [selected, setSelected] = useState<PhotoRetentionPolicy>(DEFAULT_PHOTO_RETENTION);
  const [saved, setSaved] = useState<PhotoRetentionPolicy>(DEFAULT_PHOTO_RETENTION);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (!userId) return;
    loadPhotoRetention(userId)
      .then(value => { if (active) { setSelected(value); setSaved(value); } })
      .catch(() => { if (active) setError('Pengaturan tidak dapat dimuat. Coba lagi.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [userId]);

  const save = async () => {
    if (!userId || busy || selected === saved) return;
    setBusy(true);
    setError('');
    try {
      await savePhotoRetention(userId, selected);
      setSaved(selected);
      showMessage('Pengaturan disimpan', 'Kebijakan penyimpanan foto sudah diperbarui.');
    } catch {
      setError('Pengaturan belum tersimpan. Periksa penyimpanan perangkat lalu coba lagi.');
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    setSelected(saved);
    router.back();
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, { paddingBottom: bottomInset }]}>
      <Text style={styles.heading}>Foto di Perangkat</Text>
      <Text style={styles.body}>Atur apakah aplikasi menyimpan salinan fotonya sendiri setelah foto berhasil dikirim ke server.</Text>
      <View style={styles.help}>
        <Text style={styles.helpTitle}>Yang perlu diketahui</Text>
        <Text style={styles.helpText}>Aplikasi tidak pernah menulis ke galeri atau Google Photos. Pengaturan ini hanya mengatur salinan di dalam aplikasi, yang dipakai untuk menampilkan foto di Riwayat. Foto asli tetap tersimpan di server, jadi menghapus salinan tidak membuat hasil scan hilang.</Text>
      </View>

      {loading && userId ? (
        <ActivityIndicator color={PRIMARY} size="large" style={styles.loader} />
      ) : (
        PHOTO_RETENTION_OPTIONS.map(option => {
          const checked = selected === option.value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ checked, disabled: busy }}
              disabled={busy || !userId}
              onPress={() => setSelected(option.value)}
              style={({ pressed }) => [styles.option, checked && styles.optionChecked, pressed && styles.pressed]}
            >
              <View style={[styles.radio, checked && styles.radioChecked]} />
              <View style={styles.optionText}>
                <Text style={styles.optionTitle}>{option.title}</Text>
                <Text style={styles.optionDescription}>{option.description}</Text>
              </View>
            </Pressable>
          );
        })
      )}

      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

      <Pressable
        accessibilityRole="button"
        disabled={busy || loading || selected === saved || !userId}
        onPress={() => void save()}
        style={({ pressed }) => [styles.primary, (busy || selected === saved) && styles.disabled, pressed && styles.pressed]}
      >
        {busy ? <ActivityIndicator color="#FFF" /> : <Text style={styles.primaryText}>Simpan</Text>}
      </Pressable>
      <Pressable accessibilityRole="button" disabled={busy} onPress={cancel} style={styles.cancel}>
        <Text style={styles.cancelText}>Batal</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F5F5' },
  content: { padding: 20, gap: 12 },
  heading: { fontSize: 22, fontWeight: '800', color: '#212121' },
  body: { fontSize: 14, color: '#616161', lineHeight: 20 },
  help: { backgroundColor: '#E8F5E9', borderRadius: 12, padding: 14, gap: 4 },
  helpTitle: { fontSize: 14, fontWeight: '800', color: PRIMARY },
  helpText: { fontSize: 13, color: '#4E6B50', lineHeight: 19 },
  loader: { marginVertical: 24 },
  option: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, minHeight: 48, backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E0E0E0', padding: 14 },
  optionChecked: { borderColor: PRIMARY },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: '#9E9E9E', marginTop: 2 },
  radioChecked: { borderColor: PRIMARY, backgroundColor: PRIMARY },
  optionText: { flex: 1, gap: 4 },
  optionTitle: { fontSize: 15, fontWeight: '700', color: '#212121' },
  optionDescription: { fontSize: 13, color: '#616161', lineHeight: 18 },
  error: { color: '#C62828', fontSize: 14 },
  primary: { minHeight: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: PRIMARY, borderRadius: 12, marginTop: 8 },
  primaryText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
  cancel: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: PRIMARY, fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.7 },
});
