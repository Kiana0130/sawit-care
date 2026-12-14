export type Payment = {
  order_id: string;
  client_id: string;
  status: string;
  redirect_url: string | null;
  granted_until: string | null;
  created_at: string;
  amount: number | null;
  plan_code: string | null;
  plan_name: string | null;
  duration_days: number | null;
};

export type Plan = {
  plan_code: string;
  name: string;
  duration_days: number;
  price: number;
  price_per_month: number;
  savings: number;
};

export function planPriceLabel(plan: Plan): string {
  return `Rp${new Intl.NumberFormat('id-ID').format(plan.price)}`;
}

export function planDurationLabel(plan: Plan): string {
  const months = Math.round(plan.duration_days / 30);
  if (months >= 12) return `${Math.round(months / 12)} tahun`;
  return `${months} bulan`;
}

export function paymentAmountLabel(amount: number | null): string {
  return amount == null ? 'Jumlah tidak tersedia' : `Rp${new Intl.NumberFormat('id-ID').format(amount)}`;
}

export function paymentDateLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Tanggal tidak tersedia';
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const time = `${String(shifted.getUTCHours()).padStart(2, '0')}.${String(shifted.getUTCMinutes()).padStart(2, '0')}`;
  return `${shifted.getUTCDate()} ${months[shifted.getUTCMonth()]} ${shifted.getUTCFullYear()}, ${time} WITA`;
}

type Request = <T>(path: string, init?: RequestInit) => Promise<T>;

export function createPaymentClient(request: Request) {
  return {
    plans: () => request<{ items: Plan[] }>('/payments/plans'),
    create: (clientId: string, planCode: string) => request<Payment>('/payments', { method: 'POST', body: JSON.stringify({ client_id: clientId, plan_code: planCode }) }),
    recover: (clientId: string) => request<Payment>('/payments/recover', { method: 'POST', body: JSON.stringify({ client_id: clientId }) }),
    history: () => request<{ items: Payment[] }>('/payments'),
    status: (orderId: string) => request<Payment>(`/payments/${encodeURIComponent(orderId)}`),
    cancel: (orderId: string) => request<Payment>(`/payments/${encodeURIComponent(orderId)}/cancel`, { method: 'POST' }),
  };
}

export async function openAuthorizedCheckout(value: string, assertAuthorized: () => void, launch: (url: string) => Promise<unknown>): Promise<void> {
  assertAuthorized();
  if (!safeCheckoutUrl(value)) throw new Error('invalid checkout URL');
  await launch(value);
}

export function safeCheckoutUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'app.sandbox.midtrans.com' && !url.port && !url.username && !url.password;
  } catch {
    return false;
  }
}


type AttemptStorage = {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
};

// Shared across manager instances in this JS runtime, including separate screens.
const activeAttempts = new Set<string>();

async function withAttemptLock<T>(userId: string, operation: (key: string) => Promise<T>): Promise<T> {
  if (!/^[a-zA-Z0-9_-]+$/.test(userId)) throw new Error('Invalid user ID');
  const key = `payment_attempt_${userId}`;
  if (activeAttempts.has(key)) throw new Error('Payment attempt already in progress');
  activeAttempts.add(key);
  try {
    return await operation(key);
  } finally {
    activeAttempts.delete(key);
  }
}

export function createAttemptManager(storage: AttemptStorage, randomId: () => string) {
  return {
    async recover<T>(userId: string, recover: (id: string) => Promise<T>): Promise<T | null> {
      return withAttemptLock(userId, async key => {
        const id = await storage.get(key);
        if (!id) return null;
        const result = await recover(id);
        await storage.remove(key);
        return result;
      });
    },
    async create<T>(userId: string, requestedId: string | undefined, create: (id: string) => Promise<T>): Promise<T> {
      return withAttemptLock(userId, async key => {
        const existing = await storage.get(key);
        if (existing && requestedId && existing !== requestedId) throw new Error('Unresolved payment attempt');
        const id = existing ?? requestedId ?? randomId();
        if (!existing) await storage.set(key, id);
        const result = await create(id);
        await storage.remove(key);
        return result;
      });
    },
    /**
     * Forget a stored attempt. Needed after the user writes off a checkout:
     * otherwise the next purchase keeps reusing the abandoned client_id.
     */
    async clear(userId: string, clientId?: string): Promise<void> {
      await withAttemptLock(userId, async key => {
        const existing = await storage.get(key);
        if (!existing || (clientId && existing !== clientId)) return;
        await storage.remove(key);
      });
    },
  };
}

export function paymentStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    created: 'Sedang dibuat', checkout_uncertain: 'Pembuatan pembayaran belum pasti', pending: 'Menunggu pembayaran', settlement: 'Pembayaran berhasil',
    capture: 'Pembayaran berhasil', deny: 'Pembayaran ditolak', cancel: 'Pembayaran dibatalkan',
    expire: 'Pembayaran kedaluwarsa', failure: 'Pembayaran gagal', refund: 'Pembayaran dikembalikan',
    partial_refund: 'Pembayaran dikembalikan sebagian', chargeback: 'Pembayaran disengketakan',
    partial_chargeback: 'Pembayaran disengketakan sebagian',
  };
  return Object.hasOwn(labels, status) ? labels[status] : 'Status belum diketahui';
}

export function paymentGrantLabel(payment: Pick<Payment, 'granted_until' | 'status'>): string {
  return payment.granted_until
    ? `Akhir pemberian akses awal: ${payment.granted_until}. Akses saat ini dapat berubah; periksa profil.`
    : 'Belum ada akses yang dikonfirmasi. Periksa status untuk memperbarui.';
}

export function paymentErrorMessage(code?: string): string {
  const messages: Record<string, string> = {
    PAYMENT_SERVICE_UNAVAILABLE: 'Layanan pembayaran belum tersedia. Silakan coba lagi.',
    PAYMENT_CHECKOUT_UNCERTAIN: 'Pembuatan pembayaran belum pasti. Jangan buat pembayaran baru; muat ulang riwayat dan hubungi operator dengan ID order untuk pemeriksaan manual.',
    PAYMENT_CHECKOUT_UNRESOLVED: 'Masih ada transaksi yang belum selesai. Batalkan transaksi itu di riwayat pembelian, lalu pilih paket lagi.',
    PAYMENT_ALREADY_PAID: 'Transaksi ini ternyata sudah dibayar. Muat ulang riwayat; paket akan aktif setelah status dikonfirmasi.',
    PAYMENT_LEGACY_GRANT_REVIEW_REQUIRED: 'Transaksi lama memerlukan pemeriksaan manual oleh operator. Status akses belum dapat diperbarui.',
    PAYMENT_TERMINAL_REVIEW_REQUIRED: 'Status pembayaran bertentangan dan perlu diperiksa operator. Jangan buat pembayaran baru; hubungi operator dengan ID order.',
    PAYMENT_STATUS_INVALID: 'Status pembayaran belum dapat diverifikasi. Silakan coba lagi.',
    UNAUTHENTICATED: 'Sesi Anda sudah berakhir. Silakan login kembali.',
    RESOURCE_NOT_FOUND: 'Transaksi pembayaran tidak ditemukan.',
    REQUEST_TIMEOUT: 'Server terlalu lama merespons. Coba lagi untuk melanjutkan transaksi yang sama.',
    NETWORK_ERROR: 'Tidak dapat terhubung ke server. Periksa koneksi dan coba lagi.',
  };
  return code && Object.hasOwn(messages, code) ? messages[code] : 'Permintaan pembayaran belum berhasil. Silakan coba lagi.';
}
