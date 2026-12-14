import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';

import { conditionInfo } from '@/lib/condition-info';
import { useBottomInset } from '@/lib/use-bottom-inset';

/**
 * Result of a scan, including one that has not reached the server yet.
 *
 * Classification runs on the device (TFLite), so an offline scan already knows
 * its diagnosis. Showing only "Tersimpan di perangkat" hid that answer behind an
 * upload the user might not be able to perform for hours. This screen renders the
 * local result immediately and marks the upload as still pending.
 */
export default function ResultScreen() {
  const bottomInset = useBottomInset();
  const params = useLocalSearchParams<{
    condition?: string;
    confidence?: string;
    photoUri?: string;
    treeName?: string;
    pending?: string;
  }>();

  const code = typeof params.condition === 'string' ? params.condition : '';
  const info = conditionInfo(code || null);
  const confidenceValue = Number(params.confidence);
  const confidence = Number.isFinite(confidenceValue) ? confidenceValue : null;
  const photoUri = typeof params.photoUri === 'string' ? params.photoUri : '';
  const treeName = typeof params.treeName === 'string' ? params.treeName : '';
  const pending = params.pending === '1';

  return <ScrollView contentContainerStyle={[styles.screen, { paddingBottom: bottomInset }]}>
    <Text style={styles.title}>Hasil Pemeriksaan</Text>

    {pending ? <View style={styles.badge}>
      <Text style={styles.badgeText}>Belum tersinkron · hasil dihitung di perangkat dan akan dikirim otomatis saat ada koneksi</Text>
    </View> : null}

    {photoUri ? <Image source={{ uri: photoUri }} style={styles.photo} resizeMode="cover" accessibilityLabel="Foto daun yang diperiksa" /> : null}

    <View style={styles.card}>
      <Text style={styles.cardLabel}>Hasil deteksi</Text>
      <Text style={styles.condition}>{info.label}</Text>
      {confidence !== null ? <Text style={styles.confidence}>{`Keyakinan model: ${confidence.toFixed(1)}%`}</Text> : null}
      {treeName ? <Text style={styles.meta}>{`Pohon: ${treeName}`}</Text> : null}
    </View>

    <View style={styles.card}>
      <Text style={styles.cardLabel}>Saran penanganan</Text>
      <Text style={styles.advice}>{info.advice}</Text>
    </View>

    <Text style={styles.caveat}>
      Hasil ini adalah skrining dari foto daun, bukan diagnosis resmi. Pastikan dengan penyuluh pertanian sebelum melakukan penanganan berskala luas.
    </Text>

    <Pressable accessibilityRole="button" style={styles.button} onPress={() => router.replace('/(tabs)/history')}>
      <Text style={styles.buttonText}>Lihat Riwayat</Text>
    </Pressable>
    <Pressable accessibilityRole="button" style={styles.secondary} onPress={() => router.replace('/(tabs)/scan')}>
      <Text style={styles.secondaryText}>Scan Lagi</Text>
    </Pressable>
  </ScrollView>;
}

const PRIMARY = '#1B5E20';

const styles = StyleSheet.create({
  screen: { flexGrow: 1, backgroundColor: '#F5F8F4', padding: 20, paddingTop: 24 },
  title: { color: '#173D27', fontSize: 24, fontWeight: '800' },
  badge: { backgroundColor: '#FFF4D6', borderRadius: 10, marginTop: 14, padding: 12 },
  badgeText: { color: '#6B4E00', fontSize: 12, lineHeight: 18 },
  photo: { width: '100%', height: 220, borderRadius: 12, marginTop: 16, backgroundColor: '#E0E4E0' },
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, marginTop: 16, padding: 16 },
  cardLabel: { color: '#6E8071', fontSize: 12, fontWeight: '700' },
  condition: { color: '#173D27', fontSize: 22, fontWeight: '800', marginTop: 6 },
  confidence: { color: '#425748', fontSize: 14, marginTop: 6 },
  meta: { color: '#6E8071', fontSize: 13, marginTop: 6 },
  advice: { color: '#334437', fontSize: 14, lineHeight: 22, marginTop: 8 },
  caveat: { color: '#5A6B5E', fontSize: 12, lineHeight: 18, marginTop: 16 },
  button: { alignItems: 'center', backgroundColor: PRIMARY, borderRadius: 12, justifyContent: 'center', marginTop: 24, minHeight: 52 },
  buttonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  secondary: { alignItems: 'center', justifyContent: 'center', marginTop: 8, minHeight: 48 },
  secondaryText: { color: PRIMARY, fontSize: 15, fontWeight: '700' },
});
