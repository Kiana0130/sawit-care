import { Asset } from 'expo-asset';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { openUserGuide } from '../lib/user-guide-core';
import { useBottomInset } from '@/lib/use-bottom-inset';

const guideModule = require('../docs/panduan-pengguna.pdf');

const questions = [
  { question: 'Bagaimana cara melakukan Scan?', answer: 'Buka tab Scan, ambil foto atau pilih dari galeri, lalu tekan Analisis & Simpan. Klasifikasi berjalan langsung di perangkat, sehingga scan tetap dapat dilakukan tanpa koneksi internet selama model dan kuota tersedia.' },
  { question: 'Apa perbedaan paket Gratis dan PRO?', answer: 'Paket Gratis memiliki batas 5 scan per hari dan riwayat 7 hari terakhir. PRO menyediakan scan tanpa batas, penandaan lokasi pohon, peta sebaran, progress tracking, dan ekspor laporan PDF.' },
  { question: 'Apa arti hasil "Belum Dapat Ditentukan"?', answer: 'Artinya tingkat keyakinan model di bawah 60%, sehingga sistem tidak menetapkan diagnosis. Ambil foto ulang dengan pencahayaan lebih baik dan bagian daun yang lebih dekat, atau konsultasikan dengan tenaga ahli.' },
  { question: 'Mengapa hasil scan berbeda saat diambil ulang?', answer: 'Hasil hanya menggambarkan bagian daun yang difoto pada saat itu. Sudut, jarak, dan pencahayaan memengaruhi hasil, jadi gunakan cara pengambilan foto yang sama ketika memantau perkembangan pohon.' },
  { question: 'Mengapa lokasi tidak muncul?', answer: 'Pastikan izin lokasi dan layanan lokasi perangkat aktif. Lokasi yang diperoleh dapat berbeda dari posisi pohon sebenarnya; periksa kembali sebelum menyimpan.' },
  { question: 'Mengapa laporan atau scan tidak dapat dibuat?', answer: 'Pastikan internet tersedia dan coba lagi. Ekspor laporan memerlukan paket PRO dan data yang sesuai dengan rentang tanggal yang dipilih.' },
  { question: 'Apakah hasil aplikasi menggantikan pemeriksaan ahli?', answer: 'Tidak. Hasil deteksi hanya referensi awal dan bukan pengganti konsultasi dengan ahli tanaman.' },
];

export default function HelpScreen() {
  const bottomInset = useBottomInset();
  const [busy, setBusy] = useState(false);
  const [guideError, setGuideError] = useState('');

  async function handleGuide() {
    if (busy) return;
    setBusy(true);
    setGuideError('');
    try {
      await openUserGuide({
        platform: Platform.OS,
        available: Sharing.isAvailableAsync,
        load: async () => (await Asset.fromModule(guideModule).downloadAsync()).localUri,
        share: Sharing.shareAsync,
        download: () => {
          const link = document.createElement('a');
          link.href = Asset.fromModule(guideModule).uri;
          link.download = 'panduan-pengguna.pdf';
          document.body.appendChild(link);
          link.click();
          link.remove();
        },
      });
    } catch {
      const message = 'Panduan tidak dapat dibuka. Silakan coba lagi.';
      setGuideError(message);
      if (Platform.OS !== 'web') Alert.alert('Panduan tidak tersedia', message);
    } finally {
      setBusy(false);
    }
  }

  return <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: bottomInset }]}>
    <Text accessibilityRole="header" style={styles.heading}>Bantuan dan pertanyaan umum</Text>
    <Text style={styles.intro}>Panduan singkat menggunakan Sawit Care.</Text>
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={handleGuide} style={styles.guideButton}>
      <Text style={styles.guideButtonText}>{busy ? 'Menyiapkan panduan…' : Platform.OS === 'web' ? 'Unduh panduan pengguna (PDF)' : 'Buka atau bagikan panduan pengguna (PDF)'}</Text>
    </Pressable>
    {guideError ? <Text accessibilityRole="alert" style={styles.error}>{guideError}</Text> : null}
    {questions.map(item => <View key={item.question} style={styles.card}>
      <Text accessibilityRole="header" style={styles.question}>{item.question}</Text>
      <Text style={styles.answer}>{item.answer}</Text>
    </View>)}
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F5F8F4' },
  content: { padding: 24, paddingBottom: 48, width: '100%', maxWidth: 600, alignSelf: 'center' },
  heading: { color: '#173D27', fontSize: 25, fontWeight: '800' },
  intro: { color: '#607768', marginTop: 8, marginBottom: 12 },
  guideButton: { backgroundColor: '#176637', borderRadius: 12, padding: 16, marginTop: 8 },
  guideButtonText: { color: '#FFF', fontWeight: '700', textAlign: 'center' },
  error: { color: '#A32020', marginTop: 8 },
  card: { backgroundColor: '#FFF', borderColor: '#E2ECE1', borderRadius: 16, borderWidth: 1, marginTop: 12, padding: 18 },
  question: { color: '#173D27', fontSize: 16, fontWeight: '700' },
  answer: { color: '#425748', fontSize: 14, lineHeight: 22, marginTop: 8 },
});
