import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Link, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';

import { getApiErrorMessage, resendVerification } from '@/lib/api';
import { showMessage } from '@/lib/feedback';
import { GoogleSignInCancelled, GoogleSignInUnavailable, getGoogleIdToken, googleSignInConfigured } from '@/lib/google-signin';
import { useAuth } from '@/providers/auth-provider';
import { useBottomInset } from '@/lib/use-bottom-inset';

const PRIMARY = '#1B5E20';

export default function LoginScreen() {
  const bottomInset = useBottomInset();
  const { passwordChanged } = useLocalSearchParams<{ passwordChanged?: string }>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [unverified, setUnverified] = useState(false);
  const [resending, setResending] = useState(false);
  const { login, loginWithGoogle, offline } = useAuth();

  const masukDenganGoogle = () => {
    if (googleSubmitting) return;
    setGoogleSubmitting(true);
    setUnverified(false);
    void getGoogleIdToken()
      .then((idToken) => loginWithGoogle(idToken))
      .then(() => showMessage('Login berhasil', 'Selamat datang kembali.'))
      .catch((error: unknown) => {
        // Closing the Google sheet is not a failure worth a dialog.
        if (error instanceof GoogleSignInCancelled) return;
        if (error instanceof GoogleSignInUnavailable) {
          showMessage('Google Sign-In', error.message);
          return;
        }
        showMessage('Login gagal', getApiErrorMessage(error, 'Tidak dapat terhubung ke server.'));
      })
      .finally(() => setGoogleSubmitting(false));
  };

  const masuk = () => {
    if (!email.trim() || !password) {
      showMessage('Data belum lengkap', 'Email dan password wajib diisi.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.trim().length > 254) {
      showMessage('Email tidak valid', 'Masukkan email dengan format yang valid.');
      return;
    }
    setSubmitting(true);
    setUnverified(false);
    void login(email.trim(), password)
      .then(() => showMessage('Login berhasil', `Selamat datang kembali, ${email.trim()}.`))
      .catch((error: unknown) => {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'EMAIL_NOT_VERIFIED') setUnverified(true);
        showMessage('Login gagal', getApiErrorMessage(error, 'Tidak dapat terhubung ke server.'));
      })
      .finally(() => setSubmitting(false));
  };

  const resend = () => {
    if (resending) return;
    setResending(true);
    void resendVerification(email.trim())
      .then(() => showMessage('Tautan dikirim', 'Jika email terdaftar dan belum dikonfirmasi, tautan baru sudah dikirim. Periksa kotak masuk dan folder spam.'))
      .catch(() => showMessage('Gagal mengirim', 'Tautan konfirmasi belum dapat dikirim. Coba lagi beberapa saat lagi.'))
      .finally(() => setResending(false));
  };

  return (
    // Expo apps are edge-to-edge on Android, so the window no longer resizes for
    // the keyboard; without a behavior the lower fields stay hidden under it.
    <KeyboardAvoidingView style={styles.screen} behavior="padding">
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: bottomInset }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      >
      <View style={styles.card}>
        <Text style={styles.logo}>Sawit Care</Text>
        <Text style={styles.title}>Selamat Datang</Text>
        <Text style={styles.subtitle}>Masuk untuk memantau kesehatan kebun Anda.</Text>
        {passwordChanged === '1' ? <Text accessibilityRole="alert" style={styles.notice}>Password berhasil diubah. Silakan masuk kembali dengan password baru.</Text> : null}
        <Text style={styles.label}>Email</Text>
        <TextInput autoCapitalize="none" autoComplete="email" keyboardType="email-address" onChangeText={setEmail} placeholder="Masukkan email" placeholderTextColor="#9E9E9E" style={styles.input} value={email} />
        <Text style={styles.label}>Password</Text>
        <View style={styles.passwordRow}>
          <TextInput autoCapitalize="none" autoComplete="password" onChangeText={setPassword} placeholder="Masukkan password" placeholderTextColor="#9E9E9E" secureTextEntry={!showPassword} style={styles.passwordInput} value={password} />
          <Pressable accessibilityRole="button" accessibilityLabel={showPassword ? 'Sembunyikan password' : 'Tampilkan password'} onPress={() => setShowPassword((visible) => !visible)} style={styles.passwordToggle}>
            {showPassword ? <SymbolView name={{ ios: 'eye.slash', android: 'visibility_off', web: 'visibility_off' }} tintColor={PRIMARY} size={19} /> : <SymbolView name={{ ios: 'eye', android: 'visibility', web: 'visibility' }} tintColor={PRIMARY} size={19} />}
          </Pressable>
        </View>
        {unverified ? <View style={styles.verifyBox}>
          <Text accessibilityRole="alert" style={styles.verifyText}>Email Anda belum dikonfirmasi. Buka tautan konfirmasi di email Anda, lalu login lagi.</Text>
          <Pressable accessibilityRole="button" disabled={resending || !email.trim()} onPress={resend} style={styles.verifyButton}>
            <Text style={styles.verifyButtonText}>{resending ? 'Mengirim...' : 'Kirim ulang tautan konfirmasi'}</Text>
          </Pressable>
        </View> : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Masuk" accessibilityState={{ disabled: submitting }} disabled={submitting} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed, submitting && styles.disabled]} onPress={masuk}>
          {submitting ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>Masuk</Text>}
        </Pressable>
        {offline ? <View style={styles.verifyBox}>
          <Text accessibilityRole="alert" style={styles.verifyText}>Tidak ada koneksi ke server. Login memerlukan internet karena akun diperiksa di server. Sambungkan kembali, lalu coba lagi.</Text>
        </View> : null}
        <Link href={{ pathname: '/forgot-password' }} asChild><Pressable accessibilityRole="link" style={styles.forgotRow}><Text style={styles.link}>Lupa password?</Text></Pressable></Link>
        {googleSignInConfigured ? (
          <>
            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>atau</Text>
              <View style={styles.dividerLine} />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Masuk dengan Google"
              accessibilityState={{ disabled: googleSubmitting }}
              disabled={googleSubmitting}
              onPress={masukDenganGoogle}
              style={({ pressed }) => [styles.googleButton, pressed && styles.pressed, googleSubmitting && styles.disabled]}
            >
              {googleSubmitting ? <ActivityIndicator color="#3C4043" /> : (
                <>
                  <Text style={styles.googleMark}>G</Text>
                  <Text style={styles.googleButtonText}>Masuk dengan Google</Text>
                </>
              )}
            </Pressable>
          </>
        ) : (
          // Hiding the button entirely made the feature look like it had been
          // removed. Say why it is unavailable instead of rendering nothing.
          <View style={styles.googleUnavailable}>
            <Text style={styles.googleUnavailableText}>Masuk dengan Google belum diaktifkan pada build ini. Gunakan email dan password.</Text>
          </View>
        )}
        <View style={styles.footerRow}>
          <Text style={styles.footerText}>Belum punya akun? </Text>
          <Link href={{ pathname: '/register' }} asChild><Pressable accessibilityRole="link" style={styles.footerLink}><Text style={styles.link}>Daftar di sini</Text></Pressable></Link>
        </View>
      </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: '#F5F5F5', flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 20, padding: 22 },
  logo: { color: PRIMARY, fontSize: 30, fontWeight: '800', textAlign: 'center' },
  title: { color: '#212121', fontSize: 24, fontWeight: '800', marginTop: 22, textAlign: 'center' },
  subtitle: { color: '#757575', fontSize: 14, lineHeight: 20, marginTop: 8, textAlign: 'center' },
  notice: { color: '#17652F', fontSize: 14, lineHeight: 20, marginTop: 16, textAlign: 'center' },
  verifyBox: { backgroundColor: '#FFF7E4', borderColor: '#F0DDA7', borderWidth: 1, borderRadius: 12, marginTop: 16, padding: 14, gap: 10 },
  verifyText: { color: '#775300', fontSize: 13, lineHeight: 19 },
  googleUnavailable: { marginTop: 18, padding: 12, borderRadius: 10, backgroundColor: '#F1F3F1' },
  googleUnavailableText: { color: '#5A6B5E', fontSize: 12, lineHeight: 18, textAlign: 'center' },
  forgotRow: { alignSelf: 'center', marginTop: 16, minHeight: 44, justifyContent: 'center' },
  verifyButton: { alignItems: 'center', borderColor: '#B98A00', borderRadius: 10, borderWidth: 1, justifyContent: 'center', minHeight: 44 },
  verifyButtonText: { color: '#775300', fontSize: 14, fontWeight: '800' },
  label: { color: '#424242', fontSize: 14, fontWeight: '700', marginBottom: 7, marginTop: 22 },
  input: { borderColor: '#D6D6D6', borderRadius: 10, borderWidth: 1, color: '#212121', fontSize: 15, minHeight: 52, paddingHorizontal: 14 },
  passwordRow: { alignItems: 'center', borderColor: '#D6D6D6', borderRadius: 10, borderWidth: 1, flexDirection: 'row' },
  passwordInput: { color: '#212121', flex: 1, fontSize: 15, minHeight: 52, paddingHorizontal: 14 },
  passwordToggle: { alignItems: 'center', justifyContent: 'center', minWidth: 48, minHeight: 48, paddingHorizontal: 12 },
  primaryButton: { alignItems: 'center', backgroundColor: PRIMARY, borderRadius: 10, justifyContent: 'center', marginTop: 26, minHeight: 52 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  dividerRow: { alignItems: 'center', flexDirection: 'row', gap: 12, marginTop: 20 },
  dividerLine: { backgroundColor: '#E0E0E0', flex: 1, height: 1 },
  dividerText: { color: '#9E9E9E', fontSize: 13 },
  googleButton: { alignItems: 'center', borderColor: '#DADCE0', borderRadius: 10, borderWidth: 1, flexDirection: 'row', gap: 10, justifyContent: 'center', marginTop: 16, minHeight: 52 },
  googleMark: { color: '#4285F4', fontSize: 19, fontWeight: '900' },
  googleButtonText: { color: '#3C4043', fontSize: 15, fontWeight: '700' },
  footerRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'center', marginTop: 22 },
  footerLink: { minHeight: 48, minWidth: 48, justifyContent: 'center' },
  footerText: { color: '#757575', fontSize: 14 },
  link: { color: PRIMARY, fontSize: 14, fontWeight: '800' },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.6 },
});
