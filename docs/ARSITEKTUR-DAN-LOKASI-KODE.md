# Arsitektur & Peta Lokasi Kode — Sawit Care

Dokumen ini untuk persiapan presentasi dan tanya-jawab. Semua path dan angka
diambil langsung dari kode di repo ini, bukan dari ingatan.

---

## 1. Ringkasan satu menit

Sawit Care adalah aplikasi Android untuk mendeteksi penyakit daun kelapa sawit
dari foto. Pengguna memotret daun, **model AI berjalan di dalam HP** (bukan di
server), hasilnya langsung muncul, dan data disimpan ke server saat ada internet.
Pengguna gratis mendapat 5 scan per hari; langganan PRO membuka kuota tanpa
batas, penandaan pohon di peta, ekspor laporan PDF, dan riwayat per pohon.

Tiga hal yang paling sering ditanya dan jawabannya:

| Pertanyaan | Jawaban singkat |
|---|---|
| AI-nya di mana? | **Di HP pengguna**, bukan di server |
| Bisa dipakai offline? | **Ya** — scan, klasifikasi, dan riwayat tetap jalan |
| Foto dikirim ke mana? | Hanya ke server Sawit Care sendiri, bukan pihak ketiga |

---

## 2. Arsitektur sistem

```
┌──────────────────────────────────────────────────────────────┐
│  APLIKASI ANDROID (Expo / React Native)                      │
│                                                              │
│  UI (expo-router)  ──►  lib/ (logika)  ──►  SQLite lokal     │
│                              │                    │          │
│                              │                    ▼          │
│                              │              antrean sync      │
│                              ▼                               │
│                    Model 1 + Model 2 (TFLite, on-device)     │
│                    react-native-fast-tflite                  │
└──────────────────────────────┬───────────────────────────────┘
                               │ HTTPS (JSON + foto)
                               ▼
┌──────────────────────────────────────────────────────────────┐
│  BACKEND (FastAPI, Docker di VPS)                            │
│                                                              │
│  auth · scans · trees · payments · reports · admin           │
│  image quality · rate limit · PDF (reportlab)                │
└──────────────────────────────┬───────────────────────────────┘
                               │
              ┌────────────────┼────────────────┐
              ▼                ▼                ▼
      PostgreSQL        Midtrans Sandbox    SMTP (email)
     (Supabase)          (pembayaran)      (verifikasi/reset)
```

**Poin penting untuk sidang:** model AI **tidak ada di jalur server**.
`ai_edge_litert` hanya dipakai oleh `tools/` untuk evaluasi offline. Endpoint
`POST /v1/scans` menerima `condition_code` yang sudah dihitung klien, lalu
menyimpannya. Jadi server tidak pernah menjalankan inferensi.

---

## 3. Stack teknologi (versi terverifikasi)

### Frontend — `package.json`

| Komponen | Teknologi | Versi |
|---|---|---|
| Framework | Expo | `~58.1.3` |
| UI runtime | React | `19.3.0` |
| Native runtime | React Native | `0.88.2` |
| Navigasi | expo-router | `~58.1.0` |
| Bahasa | TypeScript | `~6.0.3` |
| Inferensi AI | react-native-fast-tflite | `^3.0.1` |
| Database lokal | expo-sqlite | `~58.0.19` |
| Penyimpanan token | expo-secure-store | `~58.0.4` |
| Peta native | react-native-maps | `1.29.11` |
| Peta fallback | react-native-webview | `14.0.1` |
| Kamera/galeri | expo-image-picker + expo-image-manipulator | `58.x` |
| Test | vitest | `^2.1.9` |

Total: **97 file** TypeScript/TSX di `app/ components/ lib/ providers/`.

### Backend — `backend/requirements.txt`

| Komponen | Teknologi | Versi |
|---|---|---|
| Framework | FastAPI | `>=0.115,<1.0` |
| Server | uvicorn | `>=0.34` |
| ORM | SQLAlchemy (async) | `>=2.0` |
| Driver DB | asyncpg | `>=0.30` |
| Migrasi | Alembic | `>=1.15` |
| Hash password | argon2-cffi (bcrypt hanya warisan) | `>=23.1` |
| Token | PyJWT (HS256) | `>=2.10` |
| PDF | reportlab | `>=4.4` |
| Gambar | Pillow | `>=11.0` |
| Evaluasi model | ai-edge-litert | `2.1.6` (hanya `tools/`) |
| Python | — | `3.14.8` |

### Database

PostgreSQL (Supabase), **15 tabel** di `backend/app/models/entities.py`:

`users` · `refresh_tokens` · `condition_classes` · `trees` · `scans` ·
`progress_records` · `photo_cleanup_jobs` · `daily_scan_usage` ·
`subscription_plans` · `payments` · `subscriptions` · `user_devices` ·
`email_verification_tokens` · `password_reset_tokens`

---

## 4. Login dan keamanan sesi

| Aspek | Nilai / Teknologi | Lokasi |
|---|---|---|
| Algoritma token | **JWT HS256** | `backend/app/core/config.py:32` |
| Umur access token | **15 menit** | `backend/app/core/config.py:33` |
| Umur refresh token | **30 hari** | `backend/app/core/config.py:34` |
| Hash password | **Argon2id** (bcrypt lama otomatis di-upgrade) | `backend/app/core/security.py` |
| Penyimpanan token di HP | **SecureStore** (terenkripsi OS) | `lib/auth-storage.ts` |
| Alur login | `POST /v1/auth/login` → access + refresh | `backend/app/api/auth.py` |
| Auto-refresh | request 401 → refresh → ulangi sekali | `lib/api.ts` |

Endpoint auth (12): `register`, `verify-email`, `resend-verification`, `login`,
`refresh`, `me`, `logout`, `forgot-password`, `reset-password`, `google`
(tidak dipakai klien lagi), plus halaman HTML `verify-email` dan `reset-password`.

**Kenapa access token hanya 15 menit?** Kalau token bocor, masa berlakunya
pendek; refresh token 30 hari disimpan terenkripsi dan bisa dicabut server.

Ada juga `session_version` di tabel `users`: setiap logout/ubah password,
nomornya naik, sehingga token lama otomatis tidak berlaku.

---

## 5. Alur satu scan (end-to-end)

```
1. Pengguna foto           app/(tabs)/scan.tsx
2. Model 1 cek daun?       lib/classify-model.ts  (on-device)
   └─ bukan daun → tolak, kuota TIDAK terpakai
3. Model 2 klasifikasi     lib/classify-model.ts  (on-device)
4. Simpan lokal dulu       lib/local-scan-db.ts   (SQLite)
5. Ada internet?           ya  → POST /v1/scans → server
                           tidak → masuk antrean, hasil tetap ditampilkan
6. Server terima           backend/app/api/scans.py
   └─ validasi kuota, simpan foto, catat kondisi
7. Layar hasil             app/result.tsx / app/scan-detail.tsx
```

Langkah 4 adalah inti desain **offline-first**: aplikasi tidak menunggu server.
Ini alasan scan tetap bisa dilakukan tanpa sinyal.

---

## 6. Peta fitur → lokasi kode

Ini bagian yang Anda minta: kalau mau mengubah sesuatu, buka file ini.

### Pengaturan bisnis (paling sering ditanya)

| Yang mau diubah | File | Keterangan |
|---|---|---|
| **Harga paket PRO** | `backend/app/plans.py` | 4 paket: 25.000 / 65.000 / 120.000 / 220.000 |
| Terapkan harga ke DB | `backend/app/seed_plans.py` | jalankan `python -m app.seed_plans` |
| **Kuota scan gratis** | `backend/app/api/scans.py:38` | `FREE_DAILY_SCAN_LIMIT = 5` |
| Kuota versi klien (offline) | `lib/local-scan-core.ts` | `FREE_DAILY_LIMIT` — **harus sama** |
| Ambang keyakinan 75 % | `backend/app/api/scans.py` | prediksi < 75 % tidak divonis |
| Batas ukuran foto | `backend/app/main.py:30` | 10 MB + 1 MB kelonggaran |
| Sisi maksimum foto | `backend/app/api/scans.py:33` | `MAX_IMAGE_SIDE = 2048` px |
| Batas scan per laporan | `backend/app/api/reports.py` | `MAX_REPORT_SCANS = 5000` |
| Rate limit akun | `backend/app/core/rate_limit.py` | fixed-window per IP, 60 detik |

> **Catatan penting:** kuota gratis ada di **dua tempat** — server dan klien.
> Kalau hanya salah satu diubah, aplikasi offline dan server akan tidak sinkron.

### Fitur aplikasi

| Fitur | Layar | Logika | Backend |
|---|---|---|---|
| Login / register | `app/login.tsx`, `app/register.tsx` | `providers/auth-provider.tsx`, `lib/api.ts` | `app/api/auth.py` |
| Lupa password | `app/forgot-password.tsx`, `app/reset-password.tsx` | `lib/api.ts` | `app/api/auth.py` (2 endpoint + halaman HTML) |
| Scan daun | `app/(tabs)/scan.tsx` | `lib/classify-model.ts` | `app/api/scans.py` |
| Hasil scan | `app/result.tsx`, `app/scan-detail.tsx` | `lib/condition-info.ts` (nama + saran) | — |
| Riwayat | `app/(tabs)/history.tsx` | `lib/scan-api.ts`, `lib/local-scan-db.ts` | `app/api/scans.py` |
| Peta pohon | `app/(tabs)/map.tsx` | `components/tree-map*.tsx` | `app/api/trees.py` |
| Timeline pohon | `app/tree-timeline.tsx` | `lib/tree-timeline.ts` | `app/api/trees.py` |
| Pembayaran PRO | `app/payments.tsx` | `lib/payments.ts` | `app/api/payments.py` |
| Ekspor PDF | `app/report.tsx` | `lib/report.ts` | `app/api/reports.py` |
| Profil & password | `app/(tabs)/profile.tsx` | `providers/auth-provider.tsx` | `app/api/users.py` |
| Foto di perangkat | `app/photo-settings.tsx` | `lib/photo-retention.ts` | — (lokal saja) |
| Bantuan | `app/help.tsx` | `lib/user-guide-core.ts` | — |

### Model AI

| Item | Lokasi |
|---|---|
| Model 1 (validasi daun) | `assets/models-model1.tflite` |
| Model 2 (klasifikasi penyakit) | `assets/models-model2.tflite` |
| Kode inferensi | `lib/classify-model.ts` |
| Urutan 7 kelas | `lib/classify-model.ts` → `CONDITION_CLASSES` |
| Daftar kelas di DB | `backend/app/seed_conditions.py` |
| Nama & saran penanganan (UI) | `lib/condition-info.ts` |
| Alat evaluasi | `tools/evaluate_models.py`, `tools/diagnose_crop_sensitivity.py` |
| Hasil evaluasi | `reports/model-eval-SUMMARY.md` |

Urutan kelas **wajib** sejajar antara model, `CONDITION_CLASSES`, dan
`seed_conditions.py`. Kalau tertukar, hasil jadi salah tanpa error apa pun.

### Offline

| Item | Lokasi |
|---|---|
| Database lokal (SQLite) | `lib/local-scan-db.ts` — `sawitcare-local.db` |
| Antrean sinkronisasi | `lib/scan-sync.ts` |
| Cache baca untuk mode offline | `lib/offline-storage.ts` |
| Identitas offline (fingerprint token) | `lib/offline-identity.ts` |
| Deteksi koneksi | `lib/connectivity-monitor.ts` |
| Banner offline | `components/offline-banner.tsx` |

### Pembayaran

| Item | Nilai |
|---|---|
| Provider | **Midtrans Sandbox** (wajib sandbox) |
| URL transaksi | `https://app.sandbox.midtrans.com/snap/v1/transactions` |
| URL cek status | `https://api.sandbox.midtrans.com/v2/{order}/status` |
| Webhook | `POST /v1/payments/webhook` (verifikasi signature SHA-512) |
| Kode | `backend/app/api/payments.py` + `lib/payments.ts` |

Midtrans **tidak punya auto-renewal** di implementasi ini: PRO berakhir sendiri,
pengguna memperpanjang manual.

---

## 7. Daftar endpoint API

**48 endpoint** dalam 8 modul router:

| Prefix | Jumlah | Isi |
|---|---|---|
| `/v1/auth` | 12 | register, login, refresh, verifikasi email, reset password |
| `/v1/trees` | 9 | CRUD pohon, timeline, progress |
| `/v1/scans` | 7 | upload, kuota, detail, foto, hapus |
| `/v1/payments` | 7 | buat, status, batal, webhook, pulihkan |
| `/v1/admin` | 7 | kelola user, grant PRO, verifikasi manual |
| `/v1/users` | 4 | profil, ubah password, hapus akun |
| `/v1/reports` | 1 | ekspor PDF |
| `/v1/health` | 1 | health check |

Catatan: router `/v1/dashboard` didefinisikan **di dalam** `app/api/scans.py`
(bukan file sendiri) sebagai `dashboard_router`, lalu didaftarkan di
`app/main.py:144`.

Dokumentasi interaktif otomatis: `https://sawitcare-api.duckdns.org/docs`.

---

## 8. Deployment

| Komponen | Teknologi | Keterangan |
|---|---|---|
| Server | VPS (VPSIndonesia) + **Docker Compose** | lihat `docs/DEPLOY-SUPABASE-VPS.md` |
| Reverse proxy + TLS | **Caddy** | `backend/Caddyfile`, sertifikat otomatis |
| Domain API | `https://sawitcare-api.duckdns.org` | |
| Database produksi | **Supabase PostgreSQL** (Session pooler) | |
| Aplikasi Android | **EAS Build** (APK preview) | |
| Webhook | `https://sawitcare-api.duckdns.org/v1/payments/webhook` | |

Login ke dashboard admin memakai header `X-Admin-Token`, bukan akun — jadi
tidak ada UI admin terpisah, hanya endpoint.

---

## 9. Pengujian

| Jenis | Jumlah | Lokasi |
|---|---|---|
| Test backend | **71 file** (387 test lulus) | `backend/tests/` |
| Test frontend | **10 file** (75 test lulus) | `lib/*.test.ts` |
| Test hanya PostgreSQL | 13 test | dilewati tanpa `DISPOSABLE_*_DATABASE_URL` |
| Skenario blackbox | — | `docs/TESTING-BLACKBOX.md` |
| Skenario whitebox | — | `docs/TESTING-WHITEBOX.md` |

Dokumen SRS dan SDD ada di `~/Documents/` (`SRS.docx.md`, `SDD.md`).

---

## 10. Persiapan tanya-jawab

**"Kenapa AI-nya tidak di server?"**
Tiga alasan: (1) petani sering tidak punya sinyal di kebun, (2) server tidak perlu
menanggung beban GPU, (3) foto tidak harus keluar dari HP untuk dianalisis.
Konsekuensinya: ukuran APK bertambah ~5 MB dan akurasi terbatas pada model kecil.

**"Apakah akurat?"**
Macro F1 **0,879** dan akurasi **87,3 %** pada 166 foto uji yang tidak dipakai
melatih. Standar yang kami tetapkan (NFR-16) minimal 0,80 — lulus. Kelemahan
jujur: foto yang di-crop sangat rapat turun ke ~46 %. Angka lengkapnya di
`reports/model-eval-SUMMARY.md`.

**"Bagaimana kalau internet mati?"**
Scan tetap jalan karena inferensi di HP, hasil disimpan di SQLite, dan dikirim
otomatis saat koneksi kembali (`lib/scan-sync.ts`). Login pertama tetap butuh
internet; setelah itu sesi bisa dipulihkan offline.

**"Bagaimana mencegah orang menyalahgunakan kuota?"**
Kuota dihitung **di server** (`daily_scan_usage`), bukan hanya di aplikasi, jadi
mengubah jam HP atau install ulang tidak menambah kuota. Aplikasi juga menyimpan
hitungan lokal hanya untuk mencegah scan ditolak setelah terlanjur difoto.

**"Kenapa pembayaran sandbox?"**
Ini keputusan yang ditetapkan sejak awal untuk keamanan pengujian — tidak ada
uang sungguhan yang berpindah. Untuk produksi, cukup mengganti URL dan kunci
Midtrans menjadi mode production.

**"Apa yang terjadi kalau dua HP dipakai bersamaan?"**
Ada `session_version` per user dan penguncian baris (`SELECT ... FOR UPDATE`)
saat login dan pembayaran, sehingga logout di satu perangkat membatalkan token
perangkat lain secara terkontrol.

**"Kenapa Expo, bukan Android Studio murni?"**
Satu basis kode TypeScript, build APK lewat cloud (EAS), dan modul native tetap
bisa dipakai (`react-native-fast-tflite`, `react-native-maps`). Kekurangannya:
beberapa modul native butuh development build, tidak bisa di Expo Go.

---

## 11. Kalau ditanya "coba tunjukkan di kode"

Urutan demo yang aman:

1. `backend/app/plans.py` — harga
2. `backend/app/api/scans.py:38` — kuota gratis
3. `lib/classify-model.ts` — inferensi on-device
4. `app/(tabs)/scan.tsx` — alur scan
5. `lib/local-scan-db.ts` — penyimpanan offline
6. `backend/app/api/reports.py` — PDF
7. `reports/model-eval-SUMMARY.md` — bukti akurasi
