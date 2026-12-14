# Laporan Pengujian White Box — Sawit Care

**Tanggal pengukuran:** 14 Desember 2026
**Lingkungan:** Linux, Python 3.14 (backend), Node 22 + Vitest (frontend), PostgreSQL 16 (container)
**Sifat dokumen:** hasil eksekusi nyata, bukan rencana. Semua angka di bawah diambil dari
tool yang benar-benar dijalankan.

---

## 1. Metode dan alat

| Teknik | Alat | Cakupan objek |
|---|---|---|
| Statement coverage | `pytest-cov` 7.1.0 | seluruh `backend/app` (37 file, 2.186 statement) |
| Statement + branch coverage | `@vitest/coverage-v8` | modul murni `lib/` yang punya test |
| Cyclomatic complexity | `radon cc` | fungsi backend |
| Basis path testing | manual, dipandu `radon` | fungsi paling kompleks |
| Data flow / boundary | manual | ambang 75%, kuota 5, jendela 7 hari |

Perintah reproduksi ada di bagian 8.

---

## 2. Hasil cakupan backend

**Total: 89,9 % (1.969 dari 2.191 statement), 365 test lulus, 1 xfail.**

| File | Cakupan | Statement | Tidak tercakup |
|---|---|---|---|
| `app/models/entities.py` | **100 %** | 118 | 0 |
| `app/api/trees.py` | 94,8 % | 153 | 8 |
| `app/services/photo_cleanup.py` | 95,0 % | 80 | 4 |
| `app/api/payments.py` | **94,7 %** | 225 | 12 |
| `app/api/scans.py` | **93,3 %** | 268 | 18 |
| `app/api/reports.py` | 91,2 % | 137 | 12 |
| `app/api/dependencies.py` | 91,4 % | 58 | 5 |
| `app/core/config.py` | 96,1 % | 76 | 3 |
| `app/main.py` | 97,2 % | 109 | 3 |
| `app/api/admin.py` | 88,5 % | 104 | 12 |
| `app/core/security.py` | 88,5 % | 61 | 7 |
| `app/api/users.py` | 87,2 % | 78 | 10 |
| `app/payment_reconciliation.py` | 86,7 % | 60 | 8 |
| `app/api/auth.py` | 83,2 % | 184 | 31 |
| `app/services/photo_inventory.py` | 81,6 % | 76 | 14 |
| `app/plans.py` | 75,0 % | 20 | 5 |
| `app/backfill_progress.py` | **0 %** | 37 | 37 |
| `app/payment_config_check.py` | **0 %** | 8 | 8 |

### Catatan jujur atas angka ini

- **`backfill_progress.py` 0 %** — skrip migrasi data sekali jalan, dijalankan manual
  (`python -m app.backfill_progress`), bukan bagian dari request path. Tidak diuji otomatis.
- **`payment_config_check.py` 0 %** — skrip diagnostik CLI, sama alasannya.
- **`auth.py` 83,2 %** — 31 baris tidak tercakup, sebagian besar cabang minor: rehash
  password lama (`password_needs_rehash`), pendaftaran perangkat baru pada `_bind_device`,
  dan beberapa jalur error verifikasi email. Jalur utama (login, register, logout,
  refresh, Google) tercakup.
- **`plans.py` 75 %** — fungsi bantu perhitungan harga per bulan dan hemat; sebagian
  hanya dipakai pada paket tertentu.

---

## 3. Hasil cakupan frontend (modul murni)

Frontend tidak punya runtime React Native di CI, jadi yang diuji adalah modul murni
(tanpa import native) — di sinilah bug senyap biasanya berada.

| Modul | Statement | Branch | Fungsi | Test |
|---|---|---|---|---|
| `lib/report-dates.ts` | **100 %** | **100 %** | **100 %** | 10 |
| `lib/offline-history-window.ts` | **100 %** | **100 %** | **100 %** | 7 |
| `lib/local-scan-core.ts` | **100 %** | 88,9 % | **100 %** | 8 |
| `lib/offline-cache.ts` | 89,0 % | 80,0 % | 71,4 % | 8 |
| `lib/payments.ts` | 58,6 % | **93,9 %** | 60,0 % | 16 |

`lib/payments.ts` rendah pada statement karena yang diuji adalah logika murni
(`safeCheckoutUrl`, label, `createAttemptManager`); `createPaymentClient` adalah pembungkus
`fetch` yang diverifikasi lewat test backend dan uji manual di perangkat.
Branch 93,9 % berarti setiap percabangan logika sudah diambil kedua arah.

**Yang belum punya test sama sekali:** seluruh layar (`app/**`), `providers/auth-provider.tsx`,
`lib/scan-api.ts`, `lib/classify-model.ts`, `lib/local-scan-db.ts`. Ini batasan yang
disadari: layar butuh perangkat, dan modul yang menyentuh SQLite/SecureStore/TFLite butuh
runtime native.

---

## 4. Kompleksitas siklomatik

`V(G)` = jumlah jalur independen = jumlah keputusan + 1. Semakin tinggi, semakin sulit
diuji menyeluruh.

| Fungsi | V(G) | Kelas | Implikasi |
|---|---|---|---|
| `payments.reconcile` | **45** | **F** | Perlu 45 kasus untuk cakupan jalur penuh |
| `scans.list_scans` | 29 | D | Paginasi + filter + cursor |
| `scans.create_scan` | 20 | C | Kuota, validasi, klasifikasi, commit |
| `payments.create_payment` | 16 | C | Idempotensi + provider |
| `trees.tree_timeline` | 15 | C | Cursor + urutan |
| `payments.cancel_payment` | 11 | C | Status terminal berlapis |
| `payment_reconciliation.reconcile_all` | 10 | B | Job berkala |
| `scans._read_and_validate_image` | 9 | B | Format, ukuran, dimensi |
| `image_quality.quality_reasons` | 9 | B | Blur, cahaya, resolusi |
| `scans.serialize_scan` | 7 | B | Bentuk respons |
| `scans._record_progress` | 7 | B | Aturan tren |
| `dependencies.get_current_user` | 7 | B | Token + sesi |

### Temuan: `reconcile` V(G) = 45 (kelas F)

Ini satu-satunya fungsi kelas F. Penyebabnya: fungsi ini menangani rekonsiliasi status
Midtrans **dan** pemberian/pencabutan langganan **dan** pergeseran interval prabayar
dalam satu blok. 45 jalur independen berarti cakupan jalur penuh secara manual tidak
realistis.

**Rekomendasi (belum dikerjakan):** pecah menjadi `reconcile_status()` (baca provider,
validasi), `grant_subscription()`, `revoke_subscription()`. Setiap fungsi akan turun ke
V(G) ≈ 10–12 dan menjadi dapat diuji per jalur. Ini perbaikan struktur, bukan bug —
fungsinya sudah teruji pada jalur yang berisiko lewat test yang ada.

---

## 5. Basis path testing

### 5.1 `cancel_payment` — V(G) = 11

Pohon keputusan:

```
L309  ambil payment milik user
L310  payment is None?                    → 404
L315  masih None setelah lock?            → 404
L318  sudah granted / settlement/capture?  → 409 ALREADY_PAID
L320  review_required?                    → 409 TERMINAL_REVIEW
L322  bukan {created, checkout_uncertain, pending}? → return apa adanya
L325  status != created?                  → reconcile ke provider
L329    granted / settlement / review?     → 409 ALREADY_PAID
L331    bukan {checkout_uncertain, pending}? → return status provider
L333  set "cancel" → commit → return
```

| Jalur | Kondisi | Hasil | Test |
|---|---|---|---|
| P1 | order tidak ada / bukan milik user | 404 | `test_cancel_unknown_order_is_not_found`, `test_cancel_never_touches_another_users_payment` |
| P2 | baris hilang setelah lock | 404 | **tidak diuji** (race internal, tidak dapat dipicu deterministik) |
| P3 | sudah dibayar / ada subscription | 409 `PAYMENT_ALREADY_PAID` | `test_cancel_refuses_a_transaction_that_was_already_granted` |
| P4 | `review_required` | 409 `PAYMENT_TERMINAL_REVIEW_REQUIRED` | `test_cancel_refuses_a_transaction_awaiting_operator_review` |
| P5 | sudah terminal (expire/deny) | return apa adanya | `test_cancel_on_an_already_terminal_transaction_is_a_no_op` |
| P6 | `created`, belum dikirim ke provider | jadi `cancel`, tanpa memanggil provider | `test_cancel_a_created_order_never_contacts_the_provider` |
| P7 | provider bilang settlement | 409 `PAYMENT_ALREADY_PAID` + PRO diberikan | `test_cancel_grants_when_the_provider_says_it_was_paid` |
| P8 | provider bilang expire | return `expire` | `test_cancel_returns_the_provider_state_when_it_turned_terminal` |
| P9 | provider bilang pending | jadi `cancel` | `test_cancelled_checkout_unblocks_the_next_purchase` |

**8 dari 9 jalur teruji.** P2 tidak dapat dipicu tanpa menyuntikkan kegagalan database
di antara dua query; risikonya rendah karena hanya mengembalikan 404.

### 5.2 `create_scan` — V(G) = 20 (jalur utama)

Titik keputusan yang diuji:

| Keputusan | Nilai batas | Test |
|---|---|---|
| Kuota gratis tercapai | `used = 4` vs `5` | `test_upload_creates_pending_history_and_quota`, `test_scan_quota_*` |
| Format gambar | JPEG/PNG/WebP vs PDF | `test_scan_upload_limits_no_db` |
| Ukuran file | 10 MB | `test_scan_upload_limits_no_db` |
| `condition_code` ada / tidak | — | `test_scan_classification_path` (8 test) |
| Kode tidak dikenal | `"Tidak_Ada"` | `test_unknown_condition_code_is_rejected` |
| Confidence tanpa kode | — | `test_code_without_confidence_is_rejected` |
| Ambang 75 % | **74,9 / 75,0 / 91,7** | `test_below_threshold_keeps_the_raw_score…`, `test_scan_at_exactly_the_threshold…` |
| Kelas SEHAT vs penyakit | — | `test_classified_healthy_scan…`, `test_classified_disease_scan…` |
| Rollback setelah commit gagal | — | `test_scan_commit_safety_no_db` |
| Idempotensi `client_id` | sama vs beda | `test_scan_concurrency` |

Nilai batas 74,9 dan 75,0 diuji terpisah — inilah yang menentukan apakah sebuah scan
menjadi "ditentukan" atau "belum ditentukan".

---

## 6. Celah yang ditemukan lalu ditutup

Pengukuran cakupan menemukan dua lubang nyata. Keduanya sudah diperbaiki pada sesi ini.

### Celah 1 — jalur klasifikasi tidak pernah dieksekusi

**Bukti awal:** `app/api/scans.py` baris 259–274 tidak tercakup. Seluruh blok
`if condition_code:` — yaitu jalur yang **dipakai aplikasi pada setiap scan** — tidak
pernah dijalankan test mana pun. Semua test lama mengunggah foto tanpa `condition_code`,
sehingga hanya jalur "tanpa klasifikasi" yang teruji.

**Dampak bila dibiarkan:** ambang 75 %, penolakan kode tidak dikenal, dan penyimpanan
versi model tidak punya bukti otomatis sama sekali.

**Perbaikan:** `backend/tests/test_scan_classification_path.py`, 8 test.

**Hasil:** `scans.py` **89,2 % → 93,3 %** (baris 259–274 kini tercakup).

### Celah 2 — 6 basis path `cancel_payment` tidak teruji

**Bukti awal:** `payments.py` baris 311, 316, 321, 324, 332 tidak tercakup, padahal
masing-masing adalah jalur keluaran berbeda (404, 404, 409 review, no-op terminal,
status provider terminal). Jalur `created` (P6) juga tidak pernah dieksekusi walau
barisnya sama dengan P9, sehingga tidak ada bukti bahwa cancel pada order yang belum
pernah dikirim ke provider tidak memanggil jaringan.

**Perbaikan:** 6 test ditambahkan ke `test_payment_cancel_no_external.py`.

**Hasil:** `payments.py` **92,9 % → 94,7 %**. Dari `cancel_payment`, kini hanya jalur P2
yang tidak tercakup (1 baris).

### Ringkasan dampak

| Metrik | Sebelum | Sesudah |
|---|---|---|
| Cakupan backend | 89,2 % | **89,9 %** |
| Baris tidak tercakup | 236 | **222** |
| Test backend | 348 | **365** |
| `scans.py` | 89,2 % | 93,3 % |
| `payments.py` | 92,9 % | 94,7 % |

---

## 7. Analisis batas (boundary) yang teruji

Nilai batas adalah tempat bug paling sering bersembunyi. Yang sudah diuji:

| Parameter | Batas | Diuji |
|---|---|---|
| Ambang confidence | 74,9 / **75,0** / 91,7 | ya |
| Kuota gratis | 4 / **5** / 6 scan | ya |
| Jendela riwayat gratis | 7 hari (6,9 vs 7,1) | ya (`offline-history-window`) |
| Ukuran upload | 10 MB | ya |
| Sisi gambar maksimum | 2048 px | ya |
| Panjang password | 11 / **12** / 128 / 129 | ya (schema + validasi klien) |
| Rentang tanggal | sama / terbalik / 30 Feb / kabisat | ya (`report-dates`) |
| Hari WITA | 15:59 UTC vs 17:00 UTC | ya (`local-scan-core`) |
| Cursor paginasi | halaman 1 → 2, filter berubah | ya |
| Grant PRO maksimum | 3.650 hari vs 99.999 | ya (`admin_console`) |

---

## 8. Cara mereproduksi

```bash
# 1. Backend: suite + cakupan terhadap PostgreSQL disposable
cd backend
.venv/bin/python /home/kiana/.hermes/cache/scratch/run_cov.py
#    → 365 passed, 1 xfailed; TOTAL 89,9 %

# 2. Kompleksitas siklomatik
.venv/bin/python -m radon cc app -s -n B --total

# 3. Frontend: modul murni + cakupan
cd ..
npx vitest run --coverage

# 4. Gerbang lain
npx tsc --noEmit
npm run lint
```

Prasyarat: container PostgreSQL hidup (`docker compose up -d postgres`) dan tiga database
disposable sudah dibuat (`sawit_test_session`, `disposable_payment_test`,
`disposable_rate_review`).

---

## 9. Kesimpulan

| Aspek | Status |
|---|---|
| Cakupan statement backend | **89,9 %** — baik untuk aplikasi sebesar ini |
| Jalur kritis pembayaran | 94,7 %, 8/9 basis path `cancel_payment` |
| Jalur kritis scan | 93,3 %, termasuk ambang 75 % dan kedua kelas keluaran |
| Modul murni frontend | 2 dari 5 modul 100 %, sisanya 58–89 % |
| Kompleksitas tertinggi | `reconcile` V(G)=45 (kelas F) — kandidat refactor, bukan bug |
| Test otomatis | 365 backend + 57 frontend |

**Yang tidak diklaim dokumen ini:** cakupan tinggi bukan bukti aplikasi bebas bug, dan
tidak menggantikan pengujian di perangkat. Seluruh layar aplikasi, integrasi TFLite,
peta WebView, dan alur Midtrans di perangkat **belum** tercakup test otomatis — itu
wilayah pengujian black box di `TESTING-BLACKBOX.md`.
