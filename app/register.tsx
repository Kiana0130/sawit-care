import { Link, router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { getApiErrorMessage } from '@/lib/api';
import { showMessage } from '@/lib/feedback';
import { useAuth } from '@/providers/auth-provider';
import { useBottomInset } from '@/lib/use-bottom-inset';

const PRIMARY = '#1B5E20';

export default function RegisterScreen() {
  const bottomInset = useBottomInset();
  const [nama, setNama] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [konfirmasiPassword, setKonfirmasiPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { register } = useAuth();

  const daftar = () => {
    if (!nama.trim() || !email.trim() || !password || !konfirmasiPassword) {
      showMessage('Data belum lengkap', 'Nama, email, password, dan konfirmasi password wajib diisi.');
      return;
    }
    if (password !== konfirmasiPassword) {
      showMessage('Registrasi gagal', 'Password dan konfirmasi password tidak sama.');
      return;
    }
    if (password.length < 12) {
      showMessage('Registrasi gagal', 'Password minimal 12 karakter.');
      return;
    }

    setSubmitting(true);
    void register(nama.trim(), email.trim(), password)
      .then((result) => {
        if (result.verification_sent) {
          showMessage(
            'Cek email Anda',
            `Kami mengirim tautan konfirmasi ke ${email.trim()}. Buka tautan itu dulu, lalu login. Periksa juga folder spam.`,
          );
        } else {
          // Saying "check your email" here would strand the account: nothing was sent.
          showMessage(
            'Akun dibuat, email belum terkirim',
            `Akun ${email.trim()} sudah terdaftar, tetapi email konfirmasi gagal dikirim. Coba "Kirim ulang tautan konfirmasi" di halaman login beberapa saat lagi, atau hubungi admin.`,
          );
        }
        router.replace('/login');
      })
      .catch((error: unknown) => showMessage('Registrasi gagal', getApiErrorMessage(error, 'Tidak dapat terhubung ke server.')))
      .finally(() => setSubmitting(false));
  };

  return (
    // Expo apps are edge-to-edge on Android, so the window no longer resizes for
    // the keyboard; without a behavior the lower fields stay hidden under it.
    <KeyboardAvoidingView style={styles.screen} behavior="padding">
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: bottomInset }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        // Keeps the last field reachable above the keyboard on Android too.
        automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      >
        <View style={styles.card}>
        <Text style={styles.logo}>Sawit Care</Text>
        <Text style={styles.title}>Buat Akun Baru</Text>
        <Text style={styles.subtitle}>Daftarkan diri Anda untuk mulai merawat kebun. Kami akan mengirim tautan konfirmasi ke email Anda.</Text>

        <Text style={styles.label}>Nama Lengkap</Text>
        <TextInput autoComplete="name" onChangeText={setNama} placeholder="Masukkan nama lengkap" placeholderTextColor="#9E9E9E" style={styles.input} value={nama} />
        <Text style={styles.label}>Email</Text>
        <TextInput autoCapitalize="none" autoComplete="email" keyboardType="email-address" onChangeText={setEmail} placeholder="Masukkan email" placeholderTextColor="#9E9E9E" style={styles.input} value={email} />
        <Text style={styles.label}>Password</Text>
        <View style={styles.passwordRow}>
          <TextInput autoCapitalize="none" autoComplete="new-password" onChangeText={setPassword} placeholder="Masukkan password (min. 12 karakter)" placeholderTextColor="#9E9E9E" secureTextEntry={!showPassword} style={styles.passwordInput} value={password} />
          <Pressable accessibilityRole="button" accessibilityLabel={showPassword ? 'Sembunyikan password' : 'Tampilkan password'} onPress={() => setShowPassword((visible) => !visible)} style={styles.passwordToggle}>
            {showPassword ? <SymbolView name={{ ios: 'eye.slash', android: 'visibility_off', web: 'visibility_off' }} tintColor={PRIMARY} size={19} /> : <SymbolView name={{ ios: 'eye', android: 'visibility', web: 'visibility' }} tintColor={PRIMARY} size={19} />}
          </Pressable>
        </View>
        <Text style={styles.label}>Konfirmasi Password</Text>
        <View style={styles.passwordRow}>
          <TextInput autoCapitalize="none" autoComplete="new-password" onChangeText={setKonfirmasiPassword} placeholder="Ulangi password" placeholderTextColor="#9E9E9E" secureTextEntry={!showConfirmation} style={styles.passwordInput} value={konfirmasiPassword} />
          <Pressable accessibilityRole="button" accessibilityLabel={showConfirmation ? 'Sembunyikan konfirmasi password' : 'Tampilkan konfirmasi password'} onPress={() => setShowConfirmation((visible) => !visible)} style={styles.passwordToggle}>
            {showConfirmation ? <SymbolView name={{ ios: 'eye.slash', android: 'visibility_off', web: 'visibility_off' }} tintColor={PRIMARY} size={19} /> : <SymbolView name={{ ios: 'eye', android: 'visibility', web: 'visibility' }} tintColor={PRIMARY} size={19} />}
          </Pressable>
        </View>

        <Pressable accessibilityRole="button" accessibilityLabel="Daftar" accessibilityState={{ disabled: submitting }} disabled={submitting} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed, submitting && styles.disabled]} onPress={daftar}>
          {submitting ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>Daftar</Text>}
        </Pressable>
        <View style={styles.footerRow}>
          <Text style={styles.footerText}>Sudah punya akun? </Text>
          <Link href={{ pathname: '/login' }} asChild><Pressable accessibilityRole="link" style={styles.footerLink}><Text style={styles.link}>Login di sini</Text></Pressable></Link>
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
  title: { color: '#212121', fontSize: 24, fontWeight: '800', marginTop: 16, textAlign: 'center' },
  subtitle: { color: '#757575', fontSize: 14, lineHeight: 20, marginTop: 8, textAlign: 'center' },
  label: { color: '#424242', fontSize: 14, fontWeight: '700', marginBottom: 7, marginTop: 16 },
  input: { borderColor: '#D6D6D6', borderRadius: 10, borderWidth: 1, color: '#212121', fontSize: 15, minHeight: 48, paddingHorizontal: 14 },
  passwordRow: { alignItems: 'center', borderColor: '#D6D6D6', borderRadius: 10, borderWidth: 1, flexDirection: 'row' },
  passwordInput: { color: '#212121', flex: 1, fontSize: 15, minHeight: 48, paddingHorizontal: 14 },
  passwordToggle: { alignItems: 'center', justifyContent: 'center', minWidth: 48, minHeight: 48, paddingHorizontal: 12 },
  primaryButton: { alignItems: 'center', backgroundColor: PRIMARY, borderRadius: 10, justifyContent: 'center', marginTop: 24, minHeight: 52 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  footerRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'center', marginTop: 20 },
  footerLink: { minHeight: 48, minWidth: 48, justifyContent: 'center' },
  footerText: { color: '#757575', fontSize: 14 },
  link: { color: PRIMARY, fontSize: 14, fontWeight: '800' },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.6 },
});
