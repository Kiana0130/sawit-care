import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useFocusEffect } from 'expo-router';
import * as Location from 'expo-location';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { showPermissionDenied } from '@/lib/feedback';

type Position = { latitude: number; longitude: number; accuracy: number | null };

export default function MainMapLocation({ children }: { children: (location: Position | null) => ReactNode }) {
  const [position, setPosition] = useState<Position | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  useFocusEffect(useCallback(() => () => { generation.current++; setPosition(null); setBusy(false); setError(''); }, []));
  async function locate() {
    if (busy) return;
    const id = ++generation.current;
    setBusy(true); setError(''); setPosition(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (id !== generation.current) return;
      if (!permission.granted) { showPermissionDenied('lokasi'); return; }
      if (!(await Location.hasServicesEnabledAsync())) throw new Error('Layanan lokasi mati. Aktifkan GPS di pengaturan perangkat.');
      if (id !== generation.current) return;
      const result = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      if (id === generation.current) setPosition({ latitude: result.coords.latitude, longitude: result.coords.longitude, accuracy: result.coords.accuracy });
    } catch {
      if (id === generation.current) setError('Lokasi tidak tersedia. Periksa layanan lokasi dan coba lagi.');
    } finally {
      if (id === generation.current) setBusy(false);
    }
  }
  return <View>
    {children(position)}
    {Platform.OS === 'web' ? <Text>Lokasi pada peta tersedia di Android dan iOS.</Text> : <>
      <Text>Lokasi hanya perkiraan, bukan penentu pohon terdekat. Peta daring dapat membagikan area yang dilihat kepada penyedia peta.</Text>
      <Pressable style={styles.button} accessibilityRole="button" disabled={busy} onPress={() => void locate()}><Text style={styles.buttonText}>{busy ? 'Mencari lokasi…' : 'Tampilkan lokasi saya (opsional)'}</Text></Pressable>
      {!!error && <Text>{error}</Text>}
      {position && <><Text>Lokasi Anda adalah perkiraan. {position.accuracy != null && Number.isFinite(position.accuracy) && position.accuracy >= 0 ? `Ketidakpastian GPS sekitar ${Math.ceil(position.accuracy)} meter.` : 'Ketidakpastian GPS tidak tersedia.'}</Text><Pressable accessibilityRole="button" style={styles.hideButton} onPress={() => { generation.current++; setPosition(null); }}><Text>Sembunyikan lokasi saya</Text></Pressable></>}
    </>}
  </View>;
}

const styles = StyleSheet.create({
  button: { backgroundColor: '#1B5E20', borderRadius: 8, padding: 14, marginVertical: 8, alignItems: 'center' },
  hideButton: { minHeight: 48, minWidth: 48, justifyContent: 'center' },
  buttonText: { color: '#fff', fontWeight: '700' },
});
