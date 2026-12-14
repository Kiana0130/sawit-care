import { useCallback, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { router, useFocusEffect, type Href } from 'expo-router';

import { getApiErrorMessage } from '@/lib/api';
import { showConfirm, showMessage } from '@/lib/feedback';
import { validatePasswordChange, validateProfileFields } from '@/lib/profile-validation';
import { useAuth } from '@/providers/auth-provider';
import { useKeyboardScroll } from '@/lib/use-keyboard-scroll';
import { useBottomInset } from '@/lib/use-bottom-inset';

type Form = 'profile' | 'password' | 'delete' | null;

export default function ProfileScreen() {
  const { changePassword, deleteAccount, logout, refreshProfile, updateProfile, user } = useAuth();
  const { ref: scrollRef, scrollToInput } = useKeyboardScroll();
const bottomInset = useBottomInset();
  const [form, setForm] = useState<Form>(null);
  const [name, setName] = useState('');

  // A PRO grant or an expiry made elsewhere must show up as soon as this tab is
  // opened, not only after a full sign-out and sign-in.
  useFocusEffect(useCallback(() => {
    void refreshProfile().catch(() => {});
  }, [refreshProfile]));

  const [visible, setVisible] = useState({ current: false, next: false, confirmation: false });
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; email?: string }>({});
  const [success, setSuccess] = useState('');
  const expiry = user?.plan === 'pro' && user.subscription_end_date ? new Date(user.subscription_end_date) : null;
  const expiryLabel = expiry && !Number.isNaN(expiry.getTime())
    ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Makassar' }).format(expiry) + ' WITA'
    : null;

  const open = (next: Form) => {
    setName(user?.name ?? '');
    setVisible({ current: false, next: false, confirmation: false });
    setCurrentPassword(''); setNewPassword(''); setConfirmation('');
    setError(''); setFieldErrors({}); setSuccess(''); setForm(next);
    // The form renders at the bottom of a long screen, so it opened off-screen and
    // looked like nothing happened. Bring it into view once it has mounted.
    if (next) setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
  };
  const save = async () => {
    if (!user || !form || busy) return;
    setError('');
    const profile = form === 'profile' ? validateProfileFields(name, user.email) : null;
    if (profile) {
      setFieldErrors(profile.errors);
      if (!profile.value) return;
    }
    const validationError = form === 'password' ? validatePasswordChange(currentPassword, newPassword, confirmation) : null;
    if (validationError) { setError(validationError); return; }
    setBusy(true);
    try {
      if (form === 'password') {
        await changePassword(currentPassword, newPassword);
        return;
      }
      if (profile?.value) await updateProfile(profile.value.name, user.email);
      open(null);
      setSuccess('Profil berhasil diperbarui.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Perubahan belum berhasil disimpan. Coba lagi.'));
    } finally { setBusy(false); }
  };
  const confirmLogout = () => showConfirm('Keluar dari akun?', 'Anda perlu masuk kembali untuk menggunakan akun ini.', 'Ya, Keluar', () => {
    setBusy(true);
    void logout().catch(() => showMessage('Keluar belum tuntas', 'Pembersihan penyimpanan atau pencabutan sesi gagal. Data dapat muncul kembali setelah aplikasi mulai ulang, dan sesi mungkin masih aktif di server. Sambungkan kembali dan hubungi dukungan.')).finally(() => setBusy(false));
  });
  const confirmDelete = () => {
    if (!user || busy) return;
    if (!currentPassword || confirmation !== 'HAPUS') {
      setError('Masukkan password dan ketik HAPUS untuk melanjutkan.');
      return;
    }
    showConfirm('Hapus akun secara permanen?', 'Akun, riwayat scan, foto, pohon, dan riwayat pembayaran akan dihapus. Tindakan ini tidak dapat dibatalkan.', 'Hapus akun', () => {
      setBusy(true); setError('');
      void deleteAccount(currentPassword, confirmation).catch(err => setError(getApiErrorMessage(err, 'Akun belum berhasil dihapus. Coba lagi.'))).finally(() => setBusy(false));
    });
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scrollRef} contentContainerStyle={[styles.content, { paddingBottom: bottomInset }]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <Text style={styles.heading}>Profil Saya</Text>
        <Text style={styles.subheading}>Kelola informasi dan keamanan akun Anda</Text>
        <View style={styles.hero}>
          <View style={styles.avatar}><SymbolView name={{ ios: 'person.fill', android: 'person', web: 'person' }} tintColor="#1B5E20" size={32} /></View>
          <View style={styles.heroText}><Text style={styles.name}>{user?.name ?? 'Profil Petani'}</Text><Text style={styles.email}>{user?.email ?? 'Memuat informasi akun...'}</Text>{user?.plan ? <Text style={styles.plan}>Paket {user.plan.toUpperCase()}</Text> : null}{user?.plan === 'pro' ? <Text style={styles.email}>PRO berakhir: {expiryLabel ?? 'Tanggal tidak tersedia'}</Text> : null}</View>
        </View>
        {success ? <Text accessibilityRole="alert" style={styles.success}>{success}</Text> : null}
        <Text style={styles.section}>INFORMASI PRIBADI</Text>
        <View style={styles.card}>
          <ProfileRow title="Nama lengkap" detail={user?.name ?? '—'} action={() => open('profile')} disabled={!user || busy} />
          <View style={styles.divider} />
          <View style={styles.row}><View style={styles.rowIcon}><SymbolView name={{ ios: 'envelope', android: 'mail', web: 'mail' }} tintColor="#24733D" size={20} /></View><View style={styles.rowText}><Text style={styles.rowTitle}>Email</Text><Text style={styles.rowDetail}>{user?.email ?? '—'}</Text><Text style={styles.hint}>Email dipakai untuk login dan tidak dapat diubah dari aplikasi.</Text></View></View>
        </View>
        <Text style={styles.section}>KEAMANAN</Text>
        <View style={styles.card}>
          <ProfileRow title="Password" detail="Ubah password akun Anda" action={() => open('password')} disabled={!user || busy} />
        </View>
        <Text style={styles.section}>PENGATURAN</Text>
        <Pressable accessibilityRole="button" disabled={!user || busy} onPress={() => router.push('/photo-settings' as Href)} style={styles.primary}><Text style={styles.primaryText}>Foto di perangkat</Text></Pressable>
        <Text style={styles.hint}>Atur apakah foto scan disimpan di HP setelah terkirim ke server.</Text>
        <Text style={styles.section}>BANTUAN</Text>
        <Pressable accessibilityRole="button" onPress={() => router.push('/help')} style={styles.primary}><Text style={styles.primaryText}>Bantuan dan pertanyaan umum</Text></Pressable>
        <Text style={styles.section}>LANGGANAN</Text>
        <Pressable accessibilityRole="button" disabled={!user || busy} onPress={() => router.push('/payments')} style={styles.primary}><Text style={styles.primaryText}>{user?.plan === 'pro' ? 'Perpanjang langganan PRO' : 'Upgrade ke PRO'}</Text></Pressable>
        <Pressable accessibilityRole="button" disabled={!user || busy} onPress={() => router.push('/payments')} style={styles.secondaryRow}><Text style={styles.secondaryText}>Riwayat pembelian paket PRO</Text></Pressable>
        {form === 'delete' ? <View style={styles.form}>
          <Text style={styles.formTitle}>Hapus akun permanen</Text>
          <Text style={styles.hint}>Akun, foto dan riwayat scan, pohon, serta riwayat pembayaran akan dihapus dan tidak dapat dipulihkan.</Text>
          <Text style={styles.label}>Password saat ini</Text>
          <TextInput onFocus={scrollToInput} accessibilityLabel="Password saat ini untuk hapus akun" autoCapitalize="none" autoCorrect={false} secureTextEntry maxLength={128} editable={!busy} onChangeText={setCurrentPassword} style={styles.input} value={currentPassword} />
          <Text style={styles.label}>Ketik HAPUS untuk konfirmasi</Text>
          <TextInput onFocus={scrollToInput} accessibilityLabel="Ketik HAPUS untuk konfirmasi" autoCapitalize="characters" autoCorrect={false} maxLength={20} editable={!busy} onChangeText={setConfirmation} style={styles.input} value={confirmation} />
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <Pressable accessibilityRole="button" disabled={busy} onPress={confirmDelete} style={[styles.logout, busy && styles.disabled]}>{busy ? <ActivityIndicator /> : <Text style={styles.logoutText}>Hapus akun permanen</Text>}</Pressable>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => open(null)} style={styles.cancel}><Text style={styles.cancelText}>Batal</Text></Pressable>
        </View> : form ? <View style={styles.form}>
          <Text style={styles.formTitle}>{form === 'profile' ? 'Edit profil' : 'Ubah password'}</Text>
          {form === 'password' ? <>
            <Text style={styles.label}>Password saat ini</Text>
            <View style={styles.passwordRow}>
              <TextInput onFocus={scrollToInput} accessibilityLabel="Password saat ini" autoCapitalize="none" autoCorrect={false} secureTextEntry={!visible.current} maxLength={128} editable={!busy} onChangeText={setCurrentPassword} style={styles.passwordInput} value={currentPassword} />
              <Pressable accessibilityRole="button" accessibilityLabel={`${visible.current ? 'Sembunyikan' : 'Tampilkan'} password saat ini`} disabled={busy} onPress={() => setVisible(current => ({ ...current, current: !current.current }))} style={styles.visibility}><SymbolView name={visible.current ? { ios: 'eye.slash', android: 'visibility_off', web: 'visibility_off' } : { ios: 'eye', android: 'visibility', web: 'visibility' }} tintColor="#1B5E20" size={19} /></Pressable>
            </View>
            <Text style={styles.label}>Password baru</Text>
            <View style={styles.passwordRow}>
              <TextInput onFocus={scrollToInput} accessibilityLabel="Password baru" autoCapitalize="none" autoCorrect={false} secureTextEntry={!visible.next} maxLength={128} editable={!busy} onChangeText={setNewPassword} style={styles.passwordInput} value={newPassword} />
              <Pressable accessibilityRole="button" accessibilityLabel={`${visible.next ? 'Sembunyikan' : 'Tampilkan'} password baru`} disabled={busy} onPress={() => setVisible(current => ({ ...current, next: !current.next }))} style={styles.visibility}><SymbolView name={visible.next ? { ios: 'eye.slash', android: 'visibility_off', web: 'visibility_off' } : { ios: 'eye', android: 'visibility', web: 'visibility' }} tintColor="#1B5E20" size={19} /></Pressable>
            </View>
            <Text style={styles.hint}>Minimal 12 karakter.</Text>
            <Text style={styles.label}>Konfirmasi password baru</Text>
            <View style={styles.passwordRow}>
              <TextInput onFocus={scrollToInput} accessibilityLabel="Konfirmasi password baru" autoCapitalize="none" autoCorrect={false} secureTextEntry={!visible.confirmation} maxLength={128} editable={!busy} onChangeText={setConfirmation} style={styles.passwordInput} value={confirmation} />
              <Pressable accessibilityRole="button" accessibilityLabel={`${visible.confirmation ? 'Sembunyikan' : 'Tampilkan'} konfirmasi password baru`} disabled={busy} onPress={() => setVisible(current => ({ ...current, confirmation: !current.confirmation }))} style={styles.visibility}><SymbolView name={visible.confirmation ? { ios: 'eye.slash', android: 'visibility_off', web: 'visibility_off' } : { ios: 'eye', android: 'visibility', web: 'visibility' }} tintColor="#1B5E20" size={19} /></Pressable>
            </View>
          </> : <>
            <Text style={styles.label}>Nama lengkap</Text>
            <TextInput accessibilityLabel="Nama lengkap" autoCapitalize="words" autoCorrect={false} maxLength={100} editable={!busy} onChangeText={text => { setName(text); setFieldErrors(previous => ({ ...previous, name: undefined })); }} style={styles.input} value={name} />
            {fieldErrors.name ? <Text accessibilityRole="alert" style={styles.error}>{fieldErrors.name}</Text> : null}
            <Text style={styles.label}>Email</Text>
            <Text style={styles.rowDetail}>{user?.email}</Text>
            <Text style={styles.hint}>Email dipakai untuk login dan tidak dapat diubah dari aplikasi.</Text>
          </>}
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void save()} style={[styles.primary, busy && styles.disabled]}>{busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Simpan perubahan</Text>}</Pressable>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => open(null)} style={styles.cancel}><Text style={styles.cancelText}>Batal</Text></Pressable>
        </View> : null}
        <Pressable accessibilityRole="button" disabled={!user || busy} onPress={() => open('delete')} style={[styles.logout, busy && styles.disabled]}><Text style={styles.logoutText}>Hapus akun</Text></Pressable>
        <Pressable accessibilityRole="button" disabled={busy} onPress={confirmLogout} style={[styles.logout, busy && styles.disabled]}><Text style={styles.logoutText}>Keluar dari akun</Text></Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ProfileRow({ title, detail, action, disabled }: { title: string; detail: string; action: () => void; disabled: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${title}`} disabled={disabled} onPress={action} style={({ pressed }) => [styles.row, (pressed || disabled) && styles.disabled]}>
    <View style={styles.rowIcon}><SymbolView name={title === 'Password' ? { ios: 'lock', android: 'lock', web: 'lock' } : title === 'Email' ? { ios: 'envelope', android: 'mail', web: 'mail' } : { ios: 'person', android: 'person', web: 'person' }} tintColor="#24733D" size={20} /></View><View style={styles.rowText}><Text style={styles.rowTitle}>{title}</Text><Text style={styles.rowDetail}>{detail}</Text></View><Text style={styles.edit}>Ubah  ›</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F8F4' },
  content: { padding: 24, paddingTop: 38, paddingBottom: 48, width: '100%', maxWidth: 600, alignSelf: 'center' },
  heading: { fontSize: 27, fontWeight: '800', color: '#173D27' },
  subheading: { marginTop: 6, fontSize: 14, color: '#6E8071' },
  hero: { marginTop: 26, backgroundColor: '#E6F1E5', borderRadius: 20, padding: 20, flexDirection: 'row', alignItems: 'center' },
  avatar: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  heroText: { flex: 1, marginLeft: 16 }, name: { color: '#173D27', fontSize: 19, fontWeight: '800' }, email: { color: '#607768', marginTop: 5 },
  plan: { color: '#24733D', fontSize: 12, fontWeight: '700', marginTop: 6 },
  section: { color: '#75877A', fontSize: 11, fontWeight: '800', letterSpacing: 1, marginTop: 28, marginBottom: 10 },
  card: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E7EEE6', overflow: 'hidden' },
  row: { minHeight: 76, padding: 16, flexDirection: 'row', alignItems: 'center' }, rowIcon: { width: 38, height: 38, borderRadius: 10, backgroundColor: '#EDF5ED', alignItems: 'center', justifyContent: 'center', marginRight: 12 }, rowText: { flex: 1 }, rowTitle: { fontSize: 15, fontWeight: '700', color: '#263C2B' }, rowDetail: { color: '#728176', marginTop: 5 }, edit: { color: '#24733D', fontWeight: '700', marginLeft: 8 }, divider: { height: 1, backgroundColor: '#EDF2ED', marginHorizontal: 16 },
  form: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2ECE1', borderRadius: 16, marginTop: 20, padding: 18 }, formTitle: { color: '#173D27', fontSize: 18, fontWeight: '800' },
  label: { color: '#344C39', fontWeight: '700', marginBottom: 6, marginTop: 16 }, input: { backgroundColor: '#FAFCFA', borderColor: '#CDDCCF', borderRadius: 10, borderWidth: 1, minHeight: 50, paddingHorizontal: 14, color: '#212121' }, hint: { color: '#728176', marginTop: 5, fontSize: 12 },
  passwordRow: { alignItems: 'center', backgroundColor: '#FAFCFA', borderColor: '#CDDCCF', borderRadius: 10, borderWidth: 1, flexDirection: 'row' }, passwordInput: { color: '#212121', flex: 1, minHeight: 50, paddingHorizontal: 14 }, visibility: { minWidth: 48, alignItems: 'center', justifyContent: 'center', minHeight: 48, paddingHorizontal: 12 },
  error: { color: '#B3261E', marginTop: 12 }, success: { color: '#17652F', marginTop: 16 },
  primary: { alignItems: 'center', backgroundColor: '#206B38', borderRadius: 10, justifyContent: 'center', minHeight: 50, marginTop: 20 },  primaryText: { color: '#FFF', fontWeight: '800' }, secondaryRow: { alignItems: 'center', borderColor: '#C9DCCB', borderRadius: 10, borderWidth: 1, justifyContent: 'center', marginTop: 10, minHeight: 48 }, secondaryText: { color: '#206B38', fontWeight: '700' }, cancel: { alignItems: 'center', justifyContent: 'center', minHeight: 48 }, cancelText: { color: '#526357', fontWeight: '700' },
  logout: { alignItems: 'center', borderColor: '#E9C8C6', backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, justifyContent: 'center', marginTop: 28, minHeight: 52 }, logoutText: { color: '#B3261E', fontWeight: '800' }, disabled: { opacity: 0.55 },
});
