import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';

import { getApiErrorMessage, verifyEmail } from '@/lib/api';

const PRIMARY = '#1B5E20';

type State = 'checking' | 'done' | 'failed';

export default function VerifyEmailScreen() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  const [state, setState] = useState<State>(token ? 'checking' : 'failed');
  const [message, setMessage] = useState(token ? '' : 'Tautan konfirmasi tidak memuat token. Buka tautan langsung dari email Anda.');
  const started = useRef(false);

  useEffect(() => {
    if (started.current || !token) return;
    started.current = true;
    verifyEmail(token)
      .then(() => setState('done'))
      .catch((error: unknown) => {
        setState('failed');
        setMessage(getApiErrorMessage(error, 'Konfirmasi belum berhasil. Coba buka tautan sekali lagi.'));
      });
  }, [token]);

  return (
    <View style={styles.screen}>
      <View style={styles.card}>
        <Text style={styles.logo}>Sawit Care</Text>
        {state === 'checking' ? <>
          <ActivityIndicator color={PRIMARY} size="large" style={styles.spinner} />
          <Text style={styles.title}>Mengonfirmasi email...</Text>
        </> : null}
        {state === 'done' ? <>
          <Text style={styles.title}>Email terkonfirmasi</Text>
          <Text style={styles.body}>Akun Anda sudah aktif. Silakan login untuk mulai memindai daun kelapa sawit.</Text>
          <Pressable accessibilityRole="button" style={styles.button} onPress={() => router.replace('/login')}>
            <Text style={styles.buttonText}>Masuk sekarang</Text>
          </Pressable>
        </> : null}
        {state === 'failed' ? <>
          <Text style={styles.title}>Konfirmasi belum berhasil</Text>
          <Text accessibilityRole="alert" style={styles.body}>{message}</Text>
          <Text style={styles.body}>Anda dapat meminta tautan baru dari halaman login.</Text>
          <Pressable accessibilityRole="button" style={styles.button} onPress={() => router.replace('/login')}>
            <Text style={styles.buttonText}>Ke halaman login</Text>
          </Pressable>
        </> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: '#F5F5F5', flex: 1, justifyContent: 'center', padding: 20 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 20, padding: 24 },
  logo: { color: PRIMARY, fontSize: 30, fontWeight: '800', textAlign: 'center' },
  spinner: { marginTop: 22 },
  title: { color: '#212121', fontSize: 21, fontWeight: '800', marginTop: 20, textAlign: 'center' },
  body: { color: '#616161', fontSize: 14, lineHeight: 21, marginTop: 12, textAlign: 'center' },
  button: { alignItems: 'center', backgroundColor: PRIMARY, borderRadius: 10, justifyContent: 'center', marginTop: 24, minHeight: 52 },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
});
