import { describe, expect, it } from 'vitest';
import { createAttemptManager, paymentAmountLabel, paymentStatusLabel, planDurationLabel, planPriceLabel, safeCheckoutUrl } from '@/lib/payments';

describe('safeCheckoutUrl', () => {
  it('accepts the sandbox Snap host', () => {
    expect(safeCheckoutUrl('https://app.sandbox.midtrans.com/snap/v4/redirection/abc')).toBe(true);
  });

  it('rejects the production host, so a sandbox build cannot send real money', () => {
    expect(safeCheckoutUrl('https://app.midtrans.com/snap/v4/redirection/abc')).toBe(false);
  });

  it('rejects plain http and other hosts', () => {
    expect(safeCheckoutUrl('http://app.sandbox.midtrans.com/x')).toBe(false);
    expect(safeCheckoutUrl('https://evil.example.com/x')).toBe(false);
  });

  it('rejects embedded credentials, ports and lookalike hosts', () => {
    expect(safeCheckoutUrl('https://user:pass@app.sandbox.midtrans.com/x')).toBe(false);
    expect(safeCheckoutUrl('https://app.sandbox.midtrans.com:8443/x')).toBe(false);
    expect(safeCheckoutUrl('https://app.sandbox.midtrans.com.evil.test/x')).toBe(false);
  });

  it('rejects non-URL input without throwing', () => {
    expect(safeCheckoutUrl('')).toBe(false);
    expect(safeCheckoutUrl('not a url')).toBe(false);
  });
});

describe('paymentStatusLabel', () => {
  it('translates the provider states the app can receive', () => {
    expect(paymentStatusLabel('settlement')).toBe('Pembayaran berhasil');
    expect(paymentStatusLabel('capture')).toBe('Pembayaran berhasil');
    expect(paymentStatusLabel('pending')).toBe('Menunggu pembayaran');
    expect(paymentStatusLabel('expire')).toBe('Pembayaran kedaluwarsa');
  });

  it('has a fallback instead of printing an unknown state', () => {
    expect(paymentStatusLabel('something-new')).toBe('Status belum diketahui');
  });

  it('does not resolve inherited object keys', () => {
    expect(paymentStatusLabel('constructor')).toBe('Status belum diketahui');
    expect(paymentStatusLabel('toString')).toBe('Status belum diketahui');
  });
});

describe('labels', () => {
  it('formats prices in Indonesian rupiah', () => {
    expect(planPriceLabel({ plan_code: 'pro_1m', name: 'PRO 1 Bulan', price: 25000, price_per_month: 25000, savings: 0, duration_days: 30 })).toBe('Rp25.000');
    expect(paymentAmountLabel(220000)).toBe('Rp220.000');
    expect(paymentAmountLabel(null)).toBe('Jumlah tidak tersedia');
  });

  it('describes durations in months and years', () => {
    expect(planDurationLabel({ plan_code: 'pro_1m', name: '', price: 0, price_per_month: 0, savings: 0, duration_days: 30 })).toBe('1 bulan');
    expect(planDurationLabel({ plan_code: 'pro_3m', name: '', price: 0, price_per_month: 0, savings: 0, duration_days: 90 })).toBe('3 bulan');
    expect(planDurationLabel({ plan_code: 'pro_12m', name: '', price: 0, price_per_month: 0, savings: 0, duration_days: 365 })).toBe('1 tahun');
  });
});

describe('createAttemptManager', () => {
  function storage() {
    const map = new Map<string, string>();
    return {
      map,
      get: async (key: string) => map.get(key) ?? null,
      set: async (key: string, value: string) => { map.set(key, value); },
      remove: async (key: string) => { map.delete(key); },
    };
  }

  it('reuses the stored client id after a crash so a retry cannot duplicate a charge', async () => {
    const store = storage();
    const manager = createAttemptManager(store, () => 'generated');
    await store.set('payment_attempt_user-1', 'stored-id');
    const created = await manager.create('user-1', undefined, async id => id);
    expect(created).toBe('stored-id');
  });

  it('clears the attempt once the server answered', async () => {
    const store = storage();
    const manager = createAttemptManager(store, () => 'generated');
    const created = await manager.create('user-1', undefined, async id => id);
    expect(created).toBe('generated');
    expect(store.map.size).toBe(0);
  });

  it('refuses a second concurrent attempt for the same account', async () => {
    const store = storage();
    const manager = createAttemptManager(store, () => 'generated');
    let release: (value: string) => void = () => {};
    const first = manager.create('user-1', undefined, () => new Promise<string>(resolve => { release = resolve; }));
    await expect(manager.create('user-1', undefined, async id => id)).rejects.toThrow('Payment attempt already in progress');
    release('done');
    await expect(first).resolves.toBe('done');
  });

  it('rejects an unsafe user id instead of building a cache key from it', async () => {
    const manager = createAttemptManager(storage(), () => 'generated');
    await expect(manager.create('../etc', undefined, async id => id)).rejects.toThrow('Invalid user ID');
  });

  it('clear() forgets a written-off attempt so the next purchase is fresh', async () => {
    const store = storage();
    const manager = createAttemptManager(store, () => 'generated');
    await store.set('payment_attempt_user-1', 'abandoned');
    await manager.clear('user-1', 'abandoned');
    expect(store.map.size).toBe(0);
  });

  it('clear() leaves an unrelated attempt alone', async () => {
    const store = storage();
    const manager = createAttemptManager(store, () => 'generated');
    await store.set('payment_attempt_user-1', 'newer');
    await manager.clear('user-1', 'older');
    expect(store.map.get('payment_attempt_user-1')).toBe('newer');
  });
});
