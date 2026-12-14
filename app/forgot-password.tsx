import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { router } from 'expo-router';

import { ApiError, forgotPassword, getApiErrorMessage } from '@/lib/api';

const PRIMARY = '#1B5E20';

/**
 * Step one of password recovery: mail a single-use link.
 *
 * The message is deliberately the same whether or not the address is
 * registered — anything else turns this screen into a way to discover which
 * emails have an account.
 */
export default function ForgotPasswordScreen() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (busy) return;
    const value = email.trim().toLowerCase();
    if (!value) { setError('Masukkan email akun Anda.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) { setError('Format email belum valid.'); return; }
    setBusy(true); setError('');
    try {
      await forgotPassword(value);
      setSent(true);
    } catch (cause) {
      setError(cause instanceof ApiError
        ? getApiErrorMessage(cause, 'Permintaan belum berhasil. Coba lagi.')
        : 'Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.');
    } finally {
      setBusy(false);
    }
  };

  return <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}>
      <Text style={styles.title}>Lupa Password</Text>

      {sent ? <>
        <Text style={styles.body}>
          Kalau email itu terdaftar, kami sudah mengirim tautan untuk membuat password baru. Tautan hanya berlaku sekali dan kedaluwarsa dalam beberapa jam.
        </Text>
        <Text style={styles.body}>Tidak menerima email? Periksa folder spam, atau kirim ulang.</Text>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => setSent(false)} style={styles.secondary}>
          <Text style={styles.secondaryText}>Kirim ulang</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.replace('/login')} style={styles.primary}>
          <Text style={styles.primaryText}>Kembali ke login</Text>
        </Pressable>
      </> : <>
        <Text style={styles.body}>Masukkan email akun Anda. Kami akan mengirim tautan untuk membuat password baru.</Text>
        <Text style={styles.label}>Email</Text>
        <TextInput
          accessibilityLabel="Email"
          value={email}
          onChangeText={value => { setEmail(value); if (error) setError(''); }}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          inputMode="email"
          style={[styles.input, !!error && styles.inputError]}
          editable={!busy}
          onSubmitEditing={() => void submit()}
          returnKeyType="send"
        />
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void submit()} style={[styles.primary, busy && styles.disabled]}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>Kirim tautan</Text>}
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.replace('/login')} style={styles.forgotRow}>
          <Text style={styles.link}>Kembali ke login</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push('/reset-password')} style={styles.forgotRow}>
          <Text style={styles.link}>Sudah punya kode? Atur password sekarang</Text>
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
  label: { color: '#424242', fontWeight: '700', marginTop: 22, marginBottom: 7 },
  input: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#C9D6C9', borderRadius: 10, color: '#212121', padding: 14, minHeight: 50 },
  inputError: { borderColor: '#B3261E', borderWidth: 2 },
  error: { color: '#B3261E', marginTop: 10, lineHeight: 20 },
  primary: { alignItems: 'center', backgroundColor: PRIMARY, borderRadius: 10, justifyContent: 'center', marginTop: 24, minHeight: 52 },
  primaryText: { color: '#FFFFFF', fontWeight: '800', fontSize: 16 },
  secondary: { alignItems: 'center', borderColor: PRIMARY, borderWidth: 1, borderRadius: 10, justifyContent: 'center', marginTop: 20, minHeight: 50 },
  secondaryText: { color: PRIMARY, fontWeight: '800' },
  disabled: { opacity: 0.6 },
  forgotRow: { alignSelf: 'center', marginTop: 14, minHeight: 44, justifyContent: 'center' },
  link: { color: PRIMARY, fontWeight: '700', textAlign: 'center' },
});
