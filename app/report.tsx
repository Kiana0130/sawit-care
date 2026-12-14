import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { router } from 'expo-router';
import { DatePicker } from '@/components/report-date-picker';
import { ApiError, getApiErrorMessage } from '@/lib/api';
import { exportReport } from '@/lib/report';
import { isValidReportRange } from '@/lib/report-dates';
import { reportErrorMessage } from '@/lib/report-errors';
import { useAuth } from '@/providers/auth-provider';
import { useBottomInset } from '@/lib/use-bottom-inset';

export default function ReportScreen() {
  const bottomInset = useBottomInset();
  const { user } = useAuth();
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  // Only one calendar may be open at a time; opening the second closes the first.
  const [openPicker, setOpenPicker] = useState<'start' | 'end' | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const generate = async () => {
    if (busyRef.current) return;
    if (!isValidReportRange(start, end)) {
      setMessage('Pilih rentang tanggal yang valid; tanggal mulai tidak boleh setelah tanggal akhir.'); return;
    }
    busyRef.current = true; setBusy(true); setMessage('');
    try {
      const result = await exportReport(start, end);
      setMessage(result === 'saved' ? 'Laporan disimpan di folder yang dipilih.' : result === 'cancelled' ? 'Penyimpanan dibatalkan.' : result === 'shared' ? 'Menu berbagi ditutup; penyimpanan tidak dapat dipastikan.' : 'Unduhan dimulai; periksa unduhan browser.');
    } catch (error) {
      if (error instanceof ApiError) setMessage(reportErrorMessage(error.code, error.status) ?? getApiErrorMessage(error, 'Gagal membuat laporan, coba lagi.'));
      else setMessage('Gagal mengekspor laporan. Periksa koneksi dan folder tujuan; file sebagian mungkin tertinggal di folder tersebut.');
    } finally { busyRef.current = false; setBusy(false); }
  };
  return <ScrollView contentContainerStyle={[styles.screen, { paddingBottom: bottomInset }]}>
    <Text style={styles.title}>Ekspor Laporan PDF</Text>
    {user?.plan !== 'pro' ? <><Text style={styles.text}>Ekspor laporan tersedia untuk pengguna PRO.</Text><Pressable accessibilityRole="button" onPress={() => router.push('/payments')} style={styles.actionTarget}><Text style={styles.link}>Lihat paket PRO</Text></Pressable></> : <>
      <Text style={styles.text}>Pilih rentang tanggal WITA. Kedua tanggal termasuk dalam laporan. Laporan dibuat dari data terbaru di server, sehingga membutuhkan koneksi internet.</Text>
      <DatePicker label="Tanggal mulai" value={start} onChange={setStart} disabled={busy} open={openPicker === 'start'} onOpenChange={next => setOpenPicker(next ? 'start' : null)} />
      <DatePicker label="Tanggal akhir" value={end} onChange={setEnd} disabled={busy} open={openPicker === 'end'} onOpenChange={next => setOpenPicker(next ? 'end' : null)} />
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => { void generate(); }} style={styles.button}>{busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Generate PDF</Text>}</Pressable>
    </>}
    {!!message && <Text accessibilityLiveRegion="polite" style={styles.text}>{message}</Text>}
  </ScrollView>;
}
const styles = StyleSheet.create({ actionTarget: { minWidth: 48, minHeight: 48, justifyContent: 'center' }, screen: { padding: 24, flexGrow: 1, backgroundColor: '#f5f5f5' }, title: { fontSize: 24, fontWeight: '800', color: '#173d27' }, text: { marginTop: 18, color: '#424242', lineHeight: 22 }, label: { marginTop: 18, color: '#212121', fontWeight: '600' }, input: { marginTop: 8, borderWidth: 1, borderColor: '#aaa', backgroundColor: '#fff', borderRadius: 8, padding: 12 }, button: { marginTop: 24, padding: 14, backgroundColor: '#1b5e20', borderRadius: 8, alignItems: 'center' }, buttonText: { color: 'white', fontWeight: '700' }, link: { color: '#1b5e20', marginTop: 15, fontWeight: '700' } });
