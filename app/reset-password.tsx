import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';

import { ApiError, resetPassword } from '@/lib/api';

const PRIMARY = '#1B5E20';
// Matches the server's floor (RegisterRequest.password: min_length=12).
const MIN_PASSWORD = 12;

/**
 * Step two of password recovery: trade the mailed token for a new password.
 *
 * The token can arrive as a deep link (`sawitcare://reset-password?token=…`) or
 * be typed in, which is why the field is editable rather than hidden.
 */
const MESSAGES: Record<string, string> = {
  RESET_TOKEN_INVALID: 'Kode tidak valid atau sudah dipakai. Minta tautan baru dari halaman Lupa Password.',
  RESET_TOKEN_EXPIRED: 'Kode sudah kedaluwarsa. Minta tautan baru dari halaman Lupa Password.',
  INVALID_PASSWORD: `Password minimal ${MIN_PASSWORD} karakter.`,
  REQUEST_TIMEOUT: 'Server terlalu lama merespons. Coba lagi.',
  NETWORK_ERROR: 'Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.',
};

export default function ResetPasswordScreen() {
  const params = useLocalSearchParams<{ token?: string }>();
  const [token, setToken] = useState(typeof params.token === 'string' ? params.token : '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (busy) return;
    if (!token.trim()) { setError('Kode dari email belum diisi.'); return; }
    if (password.length < MIN_PASSWORD) { setError(`Password minimal ${MIN_PASSWORD} karakter.`); return; }
    if (password !== confirm) { setError('Konfirmasi password belum sama.'); return; }
    setBusy(true); setError('');
    try {
      await resetPassword(token.trim(), password);
      setDone(true);
    } catch (cause) {
      if (cause instanceof ApiError) setError(MESSAGES[cause.code] ?? cause.message ?? 'Password belum dapat diubah. Coba lagi.');
      else setError('Password belum dapat diubah. Periksa koneksi lalu coba lagi.');
    } finally {
      setBusy(false);
    }
  };

  return <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}>
      <Text style={styles.title}>Atur Ulang Password</Text>

      {done ? <>
        <Text style={styles.body}>Password baru sudah tersimpan. Semua sesi lain di akun Anda sudah diakhiri, jadi masuk kembali dengan password baru.</Text>
        <Pressable accessibilityRole="button" onPress={() => router.replace('/login')} style={styles.primary}>
          <Text style={styles.primaryText}>Masuk sekarang</Text>
        </Pressable>
      </> : <>
        <Text style={styles.body}>Tempel kode dari email, lalu buat password baru.</Text>
        <Text style={styles.label}>Kode dari email</Text>
        <TextInput
          accessibilityLabel="Kode dari email"
          value={token}
          onChangeText={value => { setToken(value); if (error) setError(''); }}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, !!error && styles.inputError]}
          editable={!busy}
        />
        <Text style={styles.label}>Password baru</Text>
        <TextInput
          accessibilityLabel="Password baru"
          value={password}
          onChangeText={value => { setPassword(value); if (error) setError(''); }}
          secureTextEntry
          autoCapitalize="none"
          textContentType="newPassword"
          style={styles.input}
          editable={!busy}
        />
        <Text style={styles.label}>Ulangi password baru</Text>
        <TextInput
          accessibilityLabel="Ulangi password baru"
          value={confirm}
          onChangeText={value => { setConfirm(value); if (error) setError(''); }}
          secureTextEntry
          autoCapitalize="none"
          textContentType="newPassword"
          style={styles.input}
          editable={!busy}
        />
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <Text style={styles.hint}>{`Minimal ${MIN_PASSWORD} karakter.`}</Text>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void submit()} style={[styles.primary, busy && styles.disabled]}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>Simpan password baru</Text>}
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.replace('/forgot-password')} style={styles.forgotRow}>
          <Text style={styles.link}>Minta tautan baru</Text>
        </Pressable>
      </>}
    </ScrollView>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#F5F8F4' },
  screen: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  title: { fontSize: 26, fontWeight: '800', color: '#173D27' },
  body: { color: '#526357', lineHeight: 22, marginTop: 14 },
  label: { color: '#424242', fontWeight: '700', marginTop: 20, marginBottom: 7 },
  input: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#C9D6C9', borderRadius: 10, color: '#212121', padding: 14, minHeight: 50 },
  inputError: { borderColor: '#B3261E', borderWidth: 2 },
  error: { color: '#B3261E', marginTop: 10, lineHeight: 20 },
  hint: { color: '#6E8071', fontSize: 12, marginTop: 8 },
  primary: { alignItems: 'center', backgroundColor: PRIMARY, borderRadius: 10, justifyContent: 'center', marginTop: 24, minHeight: 52 },
  primaryText: { color: '#FFFFFF', fontWeight: '800', fontSize: 16 },
  disabled: { opacity: 0.6 },
  forgotRow: { alignSelf: 'center', marginTop: 16, minHeight: 44, justifyContent: 'center' },
  link: { color: PRIMARY, fontWeight: '700' },
});
