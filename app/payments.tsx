import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';

import { ApiError, request } from '@/lib/api';
import * as attemptStorage from '@/lib/payment-attempt-storage';
import {
  createAttemptManager, createPaymentClient, openAuthorizedCheckout, paymentAmountLabel, paymentDateLabel,
  paymentErrorMessage, paymentGrantLabel, paymentStatusLabel, planDurationLabel, planPriceLabel,
  safeCheckoutUrl, type Payment, type Plan,
} from '@/lib/payments';
import { assertServerAuthorized } from '@/lib/network-authorization';
import { useAuth } from '@/providers/auth-provider';
import { useBottomInset } from '@/lib/use-bottom-inset';

const api = createPaymentClient(request);
const attempts = createAttemptManager(attemptStorage, Crypto.randomUUID);

export default function UpgradeScreen() {
  const { user, refreshProfile } = useAuth();
const bottomInset = useBottomInset();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selected, setSelected] = useState<string>('pro_1m');
  const [items, setItems] = useState<Payment[]>([]);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const hasUncertainCheckout = items.some(item => ['checkout_uncertain', 'pending', 'created'].includes(item.status));
  // An unfinished transaction that still has a checkout URL can simply be resumed,
  // instead of blocking the user with "there is an unfinished transaction".
  const resumable = items.find(item => ['created', 'pending'].includes(item.status) && item.redirect_url && safeCheckoutUrl(item.redirect_url));
  const isPro = user?.plan === 'pro';

  const history = useCallback(async () => {
    const result = await api.history();
    setItems(result.items);
    setLoaded(true);
    try { await refreshProfile(); }
    catch { setNotice('Riwayat diperbarui, tetapi profil belum dapat dimuat ulang. Periksa lagi.'); }
  }, [refreshProfile]);

  // Coming back from the Midtrans browser (or through sawitcare://payment/finish)
  // should show the current status without asking the user to refresh by hand.
  const firstFocus = useRef(true);
  useFocusEffect(useCallback(() => {
    if (firstFocus.current) { firstFocus.current = false; return; }
    void history().catch(() => {});
  }, [history]));

  useEffect(() => {
    let active = true;
    void api.plans().then(result => {
      if (active) setPlans(result.items);
    }).catch(() => { if (active) setError('Daftar paket belum dapat dimuat. Periksa koneksi lalu coba lagi.'); });
    void api.history().then(result => {
      if (active) { setItems(result.items); setLoaded(true); }
    }).catch(err => { if (active) setError(paymentErrorMessage(err instanceof ApiError ? err.code : undefined)); });
    return () => { active = false; };
  }, []);

  const run = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(); }
    catch (err) {
      if (err instanceof ApiError && err.code === 'PAYMENT_CHECKOUT_UNRESOLVED') {
        setError('Masih ada transaksi yang belum selesai. Periksa riwayat pembelian di bawah.');
      } else setError(paymentErrorMessage(err instanceof ApiError ? err.code : undefined));
    }
    finally { lock.current = false; setBusy(false); }
  };

  const create = (clientId?: string) => void run(async () => {
    if (!user) return;
    const planCode = selected;
    let payment = await attempts.create(user.id, clientId, id => api.create(id, planCode));
    // A checkout that already finished must never be reopened as a new purchase.
    // Reusing a stored attempt id after the app was killed mid-checkout made the
    // server answer with the previous, already-settled order: "Bayar" for a
    // renewal landed on the first payment's success page, with no way to pay.
    // Drop that id and start a genuinely new order.
    if (clientId === undefined && ['settlement', 'capture'].includes(payment.status)) {
      await attempts.clear(user.id, payment.client_id).catch(() => {});
      payment = await attempts.create(user.id, undefined, id => api.create(id, planCode));
    }
    setItems(current => [payment, ...current.filter(item => item.order_id !== payment.order_id)]);
    // Open the checkout straight away: leaving the user to find the row in the
    // history list below is where they were getting stuck.
    await pay(payment);
  });

  const recover = () => void run(async () => {
    if (!user) return;
    const payment = await attempts.recover(user.id, api.recover);
    if (!payment) { setNotice('Tidak ada transaksi tersimpan di perangkat ini.'); return; }
    setItems(current => [payment, ...current.filter(item => item.order_id !== payment.order_id)]);
    try { await refreshProfile(); }
    catch { setNotice('Transaksi dipulihkan, tetapi profil belum dapat dimuat ulang.'); return; }
    setNotice('Transaksi dipulihkan. Periksa statusnya di riwayat pembelian.');
  });

  /**
   * Open the Midtrans page, then ask the server for the real status.
   *
   * Closing the browser is not proof of payment, so the status always comes from
   * the server. Without this the user had to reopen the app to see PRO active.
   * Settlement can lag a moment behind the provider's success screen, so the
   * status is polled a few times before giving up.
   */
  const pay = async (payment: Payment) => {
    if (!payment.redirect_url || !safeCheckoutUrl(payment.redirect_url)) throw new Error('invalid checkout URL');
    await openAuthorizedCheckout(payment.redirect_url, assertServerAuthorized, WebBrowser.openBrowserAsync);
    const settled = (status: string) => status === 'settlement' || status === 'capture';
    let updated: Payment | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      updated = await api.status(payment.order_id).catch(() => null);
      if (!updated) break;
      setItems(current => current.map(item => item.order_id === updated!.order_id ? updated! : item));
      if (settled(updated.status)) break;
      if (!['pending', 'created', 'checkout_uncertain'].includes(updated.status)) break;
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    try { await refreshProfile(); } catch { /* profile refresh is best effort */ }
    if (!updated) {
      setNotice('Halaman pembayaran ditutup. Tekan "Periksa status" untuk memperbarui.');
    } else if (settled(updated.status)) {
      setNotice('Pembayaran berhasil. Paket PRO sudah aktif.');
    } else if (updated.status === 'pending') {
      setNotice('Pembayaran belum diterima. Kalau di halaman Midtrans muncul tulisan "Payment completed", itu petunjuk cara bayar, bukan bukti pembayaran. Selesaikan sampai muncul bukti pembayaran, lalu tekan "Periksa status".');
    } else {
      setNotice('Status pembayaran sudah diperbarui.');
    }
  };

  const open = (payment: Payment) => void run(async () => { await pay(payment); });

  const check = (payment: Payment) => void run(async () => {
    const updated = await api.status(payment.order_id);
    setItems(current => current.map(item => item.order_id === updated.order_id ? updated : item));
    try { await refreshProfile(); }
    catch { setNotice('Status diperbarui, tetapi profil belum dapat dimuat ulang.'); return; }
    setNotice('Status dan profil diperbarui dari server.');
  });

  const cancelPayment = (payment: Payment) => void run(async () => {
    if (!user) return;
    const updated = await api.cancel(payment.order_id);
    setItems(current => current.map(item => item.order_id === updated.order_id ? updated : item));
    await attempts.clear(user.id, payment.client_id).catch(() => {});
    try { await refreshProfile(); } catch { /* profile refresh is best effort */ }
    setNotice(updated.status === 'cancel'
      ? 'Transaksi dibatalkan. Sekarang Anda bisa memilih paket lain.'
      : `Status transaksi: ${paymentStatusLabel(updated.status)}.`);
  });

  const activePlan = plans.find(plan => plan.plan_code === selected);

  return <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: bottomInset }]}>
    <Text style={styles.eyebrow}>LANGGANAN SAWIT CARE</Text>
    <Text style={styles.title}>{isPro ? 'Perpanjang PRO' : 'Upgrade ke PRO'}</Text>
    <Text style={styles.intro}>Buka peta pohon, riwayat perkembangan, laporan PDF, dan scan tanpa batas.</Text>

    {user?.subscription_end_date ? <View style={styles.activeCard}>
      <Text style={styles.activeTitle}>PRO aktif</Text>
      <Text style={styles.activeText}>Berlaku sampai {paymentDateLabel(user.subscription_end_date)}</Text>
    </View> : null}

    <Text style={styles.sectionTitle}>Pilih paket</Text>
    {plans.length === 0 ? <ActivityIndicator color="#206B38" style={styles.loading} /> : null}
    <View style={styles.planGrid}>
      {plans.map(plan => {
        const active = plan.plan_code === selected;
        return <Pressable
          key={plan.plan_code}
          accessibilityRole="radio"
          accessibilityState={{ checked: active, disabled: busy }}
          disabled={busy}
          onPress={() => setSelected(plan.plan_code)}
          style={[styles.planCard, active && styles.planCardActive]}
        >
          <View style={styles.planTop}>
            <Text style={[styles.planName, active && styles.planNameActive]}>{planDurationLabel(plan)}</Text>
            {plan.savings > 0 ? <Text style={[styles.saveBadge, active && styles.saveBadgeActive]}>{`Hemat Rp${new Intl.NumberFormat('id-ID').format(plan.savings)}`}</Text> : null}
          </View>
          <Text style={[styles.planPrice, active && styles.planPriceActive]}>{planPriceLabel(plan)}</Text>
          <Text style={[styles.planPerMonth, active && styles.planPerMonthActive]}>
            {`≈ Rp${new Intl.NumberFormat('id-ID').format(plan.price_per_month)} / bulan`}
          </Text>
          <Text style={[styles.planDays, active && styles.planDaysActive]}>{`${plan.duration_days} hari`}</Text>
        </Pressable>;
      })}
    </View>

    <View style={styles.benefits}>
      <Text style={styles.benefitsTitle}>Yang Anda dapatkan</Text>
      <Text style={styles.benefit}>Scan tanpa batas selama masa aktif</Text>
      <Text style={styles.benefit}>Penandaan lokasi pohon dan peta sebaran</Text>
      <Text style={styles.benefit}>Riwayat perkembangan pohon</Text>
      <Text style={styles.benefit}>Ekspor laporan PDF</Text>
      <Text style={styles.benefitNote}>Sekali bayar, tanpa perpanjangan otomatis.</Text>
    </View>

    {resumable ? <View style={styles.pendingCard}>
      <Text style={styles.pendingTitle}>Pembayaran belum selesai</Text>
      <Text style={styles.pendingText}>{`${resumable.plan_name ?? 'Paket PRO'} · ${paymentAmountLabel(resumable.amount)}. Selesaikan pembayaran ini, atau batalkan kalau ingin memilih paket lain.`}</Text>
      <View style={styles.pendingActions}>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => open(resumable)} style={[styles.pendingButton, styles.pendingPrimary]}><Text style={styles.pendingPrimaryText}>Lanjutkan</Text></Pressable>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => cancelPayment(resumable)} style={[styles.pendingButton, styles.pendingGhost]}><Text style={styles.pendingGhostText}>Batalkan</Text></Pressable>
      </View>
    </View> : null}

    <Pressable
      accessibilityRole="button"
      disabled={busy || !loaded || !activePlan || hasUncertainCheckout}
      onPress={() => create()}
      style={[styles.payButton, (busy || !loaded || !activePlan || hasUncertainCheckout) && styles.disabled]}
    >
      <Text style={styles.payButtonText}>{hasUncertainCheckout ? 'Selesaikan pembayaran di atas dulu' : activePlan ? `Bayar ${planPriceLabel(activePlan)}` : 'Pilih paket'}</Text>
    </Pressable>
    {hasUncertainCheckout && !resumable ? <View style={styles.warningBox}>
      <Text style={styles.warning}>Ada transaksi yang statusnya belum pasti, jadi pembayaran baru belum bisa dibuat.</Text>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => { const stuck = items.find(item => ['checkout_uncertain', 'created', 'pending'].includes(item.status)); if (stuck) cancelPayment(stuck); }} style={styles.action}><Text style={styles.link}>Batalkan transaksi yang macet</Text></Pressable>
    </View> : null}

    {busy ? <ActivityIndicator color="#206B38" style={styles.loading} /> : null}
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {notice ? <Text accessibilityRole="alert" style={styles.notice}>{notice}</Text> : null}

    <View style={styles.heading}>
      <View style={styles.headingText}>
        <Text style={styles.sectionTitle}>Riwayat pembelian</Text>
        <Text style={styles.caption}>Semua transaksi paket PRO Anda</Text>
      </View>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => void run(history)} style={styles.refresh}><Text style={styles.link}>Muat ulang</Text></Pressable>
    </View>
    {loaded && items.length === 0 ? <View style={styles.empty}><Text style={styles.emptyTitle}>Belum ada pembelian</Text><Text style={styles.caption}>Transaksi Anda akan muncul di sini setelah Anda memilih paket.</Text></View> : null}
    {items.map(item => <View key={item.order_id} style={styles.card}>
      <View style={styles.transactionHeader}>
        <Text style={styles.transactionTitle}>{item.plan_name ?? 'Paket PRO'}</Text>
        <Text style={styles.status}>{paymentStatusLabel(item.status)}</Text>
      </View>
      <Text style={styles.caption}>Tanggal dibuat</Text><Text style={styles.text}>{paymentDateLabel(item.created_at)}</Text>
      <Text style={styles.caption}>Jumlah</Text><Text style={styles.text}>{paymentAmountLabel(item.amount)}</Text>
      <Text style={styles.caption}>ID transaksi</Text><Text selectable style={styles.order}>{item.order_id}</Text>
      <Text style={styles.text}>{paymentGrantLabel(item)}</Text>
      {item.status === 'checkout_uncertain' ? <Text style={styles.error}>Pembuatan pembayaran belum pasti. Batalkan transaksi ini sebelum membayar lagi.</Text> : null}
      {item.redirect_url && ['created', 'pending'].includes(item.status) ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => open(item)} style={styles.action}><Text style={styles.link}>Lanjutkan pembayaran</Text></Pressable> : null}
      {!item.redirect_url && item.status === 'created' ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => create(item.client_id)} style={styles.action}><Text style={styles.link}>Selesaikan pembuatan pembayaran</Text></Pressable> : null}
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => check(item)} style={styles.action}><Text style={styles.link}>Periksa status</Text></Pressable>
      {['created', 'pending', 'checkout_uncertain'].includes(item.status) ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => cancelPayment(item)} style={styles.action}><Text style={styles.cancelLink}>Batalkan transaksi</Text></Pressable> : null}
    </View>)}
    <Pressable accessibilityRole="button" disabled={busy} onPress={recover} style={styles.recover}><Text style={styles.link}>Pulihkan transaksi tersimpan</Text></Pressable>
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F5F8F4' },
  content: { padding: 24, paddingBottom: 48, width: '100%', maxWidth: 600, alignSelf: 'center', flexGrow: 1 },
  eyebrow: { color: '#67816C', fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { fontSize: 27, fontWeight: '800', color: '#173D27', marginTop: 8 },
  intro: { color: '#6E8071', marginTop: 6, lineHeight: 21 },
  activeCard: { marginTop: 18, backgroundColor: '#E7F3E7', borderRadius: 14, padding: 16, borderWidth: 1, borderColor: '#C3E0C4' },
  activeTitle: { color: '#17652F', fontWeight: '800' },
  activeText: { color: '#3C5C43', marginTop: 4 },
  sectionTitle: { fontSize: 17, fontWeight: '800', color: '#173D27', marginTop: 24 },
  planGrid: { marginTop: 12, gap: 10 },
  planCard: { backgroundColor: '#FFFFFF', borderRadius: 16, padding: 18, borderWidth: 2, borderColor: '#E7EEE6' },
  planCardActive: { borderColor: '#206B38', backgroundColor: '#173D27' },
  planTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  planName: { color: '#173D27', fontSize: 17, fontWeight: '800' },
  planNameActive: { color: '#FFFFFF' },
  saveBadge: { color: '#17652F', backgroundColor: '#DFF2DF', overflow: 'hidden', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5, fontSize: 11, fontWeight: '800' },
  saveBadgeActive: { color: '#173D27', backgroundColor: '#B7E4B9' },
  planPrice: { color: '#173D27', fontSize: 26, fontWeight: '800', marginTop: 10 },
  planPriceActive: { color: '#FFFFFF' },
  planPerMonth: { color: '#6E8071', fontSize: 13, marginTop: 2 },
  planPerMonthActive: { color: '#C8DFCD' },
  planDays: { color: '#8A9A8D', fontSize: 12, marginTop: 6 },
  planDaysActive: { color: '#A8C4AF' },
  benefits: { marginTop: 20, backgroundColor: '#FFFFFF', borderRadius: 16, padding: 18, borderWidth: 1, borderColor: '#E7EEE6' },
  benefitsTitle: { color: '#173D27', fontWeight: '800', marginBottom: 8 },
  benefit: { color: '#526357', lineHeight: 24 },
  benefitNote: { color: '#728176', fontSize: 12, marginTop: 8 },
  payButton: { marginTop: 18, backgroundColor: '#206B38', minHeight: 52, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  payButtonText: { color: '#FFFFFF', fontWeight: '800', fontSize: 16 },
  disabled: { opacity: 0.5 },
  warning: { color: '#8A5A00', backgroundColor: '#FFF7E4', borderRadius: 10, padding: 12, marginTop: 12, lineHeight: 20 },
  warningBox: { backgroundColor: '#FFF7E4', borderRadius: 10, marginTop: 12, paddingHorizontal: 12 },
  pendingCard: { marginTop: 18, backgroundColor: '#FFF7E4', borderRadius: 14, padding: 16, borderWidth: 1, borderColor: '#F0DBA8' },
  pendingTitle: { color: '#8A5A00', fontWeight: '800' },
  pendingText: { color: '#6B4A10', marginTop: 6, lineHeight: 20 },
  pendingActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  pendingButton: { flex: 1, minHeight: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  pendingPrimary: { backgroundColor: '#206B38' },
  pendingPrimaryText: { color: '#FFFFFF', fontWeight: '800' },
  pendingGhost: { borderWidth: 1, borderColor: '#C9A96A', backgroundColor: '#FFFFFF' },
  pendingGhostText: { color: '#8A5A00', fontWeight: '800' },
  loading: { marginTop: 16 },
  heading: { flexDirection: 'row', alignItems: 'center', marginTop: 30, marginBottom: 12 },
  headingText: { flex: 1 },
  caption: { color: '#728176', fontSize: 12, marginTop: 5, lineHeight: 18 },
  refresh: { minHeight: 48, justifyContent: 'center', paddingLeft: 12 },
  card: { backgroundColor: '#FFF', borderRadius: 16, padding: 18, marginTop: 10, borderWidth: 1, borderColor: '#E7EEE6' },
  transactionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 },
  transactionTitle: { color: '#173D27', fontWeight: '800', fontSize: 15, flexShrink: 1 },
  status: { color: '#206B38', fontWeight: '700', flexShrink: 1, textAlign: 'right' },
  order: { color: '#344C39', fontSize: 13, marginTop: 3 },
  text: { color: '#526357', marginTop: 10, lineHeight: 21 },
  empty: { backgroundColor: '#FFF', borderRadius: 16, padding: 20, borderWidth: 1, borderColor: '#E7EEE6' },
  emptyTitle: { color: '#344C39', fontWeight: '700' },
  action: { minHeight: 48, justifyContent: 'center', borderTopWidth: 1, borderTopColor: '#EDF2ED', marginTop: 8 },
  recover: { minHeight: 48, justifyContent: 'center', alignItems: 'center', marginTop: 12 },
  link: { color: '#206B38', fontWeight: '700' },
  cancelLink: { color: '#B3261E', fontWeight: '700' },
  error: { color: '#B3261E', marginTop: 10, lineHeight: 20 },
  notice: { color: '#17652F', marginTop: 10, lineHeight: 20 },
});
