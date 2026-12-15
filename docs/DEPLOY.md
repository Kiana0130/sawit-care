# Panduan Deploy

> **Untuk setup yang dipilih (Supabase + VPS Indonesia + EAS Build), pakai
> [`DEPLOY-SUPABASE-VPS.md`](./DEPLOY-SUPABASE-VPS.md).** Dokumen ini menjelaskan
> opsi platform secara umum (Railway, Render, VPS) sebagai pembanding.

Tiga bagian yang di-deploy terpisah: **backend API**, **PostgreSQL**, dan
**aplikasi Android**. Backend dan database tinggal di platform yang sama.

## Yang wajib diselesaikan sebelum deploy

### 1. Penyimpanan foto (paling penting)

Foto scan disimpan di disk (`SCAN_STORAGE_DIR`). Di hampir semua PaaS, disk
container bersifat **sementara**: foto hilang setiap redeploy atau restart.

Kalau foto hilang, data untuk mengukur kualitas model ikut hilang. Jadi:

* Isi `SCAN_STORAGE_DIR` dengan path ke **volume permanen**, misal `/data/scans`.
* Atau pindahkan ke object storage (Cloudflare R2 / S3). R2 punya 10 GB gratis.

Saat `DEPLOYMENT=true` dan `SCAN_STORAGE_DIR` kosong, backend tetap jalan tapi
`settings.storage_warning()` mengembalikan `scan_storage_dir_not_set`.

### 2. `APP_PUBLIC_URL`

Tautan konfirmasi email dibentuk dari nilai ini. Harus URL HTTPS publik backend,
bukan `localhost`:

```
APP_PUBLIC_URL=https://api.domainmu.com
```

Tautan yang dihasilkan: `{APP_PUBLIC_URL}/v1/auth/verify-email?token=...`

### 3. Webhook Midtrans

Daftarkan di dashboard Midtrans (mode Sandbox) → Settings → Configuration:

```
https://api.domainmu.com/v1/payments/webhook
```

Tanpa ini pembayaran tidak akan pernah mengaktifkan PRO.

### 4. Variabel lingkungan wajib

Lihat `backend/.env.example`. Yang tidak boleh kosong saat produksi:

| Variabel | Keterangan |
|---|---|
| `DATABASE_URL` | `postgresql+asyncpg://user:pass@host:5432/db` |
| `JWT_SECRET_KEY` | minimal 32 karakter acak |
| `ENVIRONMENT` | `sandbox` (kode menolak pembayaran selain sandbox) |
| `MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_KEY` | dari dashboard Sandbox |
| `EMAIL_MODE` | `smtp` untuk kirim email sungguhan |
| `SMTP_*`, `APP_PUBLIC_URL` | lihat atas |
| `SCAN_STORAGE_DIR` | path volume permanen |
| `ADMIN_TOKEN` | buka console admin; kosong = console nonaktif |
| `DEPLOYMENT` | `true` untuk mengaktifkan peringatan produksi |
| `TRUSTED_PROXY_IPS` | IP proxy platform, agar IP klien asli terbaca |

Buat `ADMIN_TOKEN`:

```bash
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

## Opsi A — Railway

1. Buat project baru → **Deploy from GitHub repo**.
2. Set **Root Directory** ke `backend`. Dockerfile sudah ada dan otomatis
   menjalankan `alembic upgrade head` sebelum uvicorn.
3. Tambah **PostgreSQL** dari marketplace; Railway mengisi `DATABASE_URL`
   otomatis (ubah skemanya jadi `postgresql+asyncpg://` bila perlu).
4. Tambah **Volume**, mount ke `/data`, lalu set `SCAN_STORAGE_DIR=/data/scans`.
5. Isi variabel dari tabel di atas.
6. Setelah domain dibuat, isi `APP_PUBLIC_URL` dan daftarkan webhook Midtrans.

Perkiraan biaya: ~$5/bulan (Hobby).

## Opsi B — VPS

```bash
# di VPS (Ubuntu 24.04)
apt update && apt install -y docker.io docker-compose-plugin git
git clone <repo> /opt/sawit-care && cd /opt/sawit-care/backend
cp .env.example .env && nano .env      # isi semua variabel
mkdir -p /data/scans

docker build -t sawitcare-api .
docker run -d --name sawitcare --restart unless-stopped \
  -p 127.0.0.1:8000:8000 --env-file .env \
  -v /data/scans:/data/scans sawitcare-api
```

Pasang Caddy di depan untuk HTTPS otomatis:

```
api.domainmu.com {
    reverse_proxy 127.0.0.1:8000
}
```

Perkiraan biaya: ~$6/bulan. Kelebihan: disk permanen tanpa batas volume,
kontrol penuh, tidak ada cold start.

## Aplikasi Android — wajib build sendiri

Expo Go **tidak bisa** dipakai: modul TFLite tidak ada di sana, sehingga
klasifikasi on-device dan peta tidak berfungsi.

```bash
npx eas-cli@latest login
npx eas-cli@latest build --platform android --profile preview
```

Profil `preview` menghasilkan APK yang bisa langsung dibagikan ke penguji.
`production` menghasilkan AAB untuk Play Store.

Sebelum build, pastikan:

* `app.json` → `android.config.googleMaps.apiKey` terisi (peta)
* `app.json` → `versionCode` dinaikkan setiap rilis
* `EXPO_PUBLIC_API_URL` menunjuk ke backend HTTPS produksi

## Setelah deploy — urutan pemeriksaan

```bash
curl https://api.domainmu.com/v1/health
curl https://api.domainmu.com/v1/payments/plans
curl -o /dev/null -w '%{http_code}\n' https://api.domainmu.com/v1/admin   # 200
```

Lalu:

1. Daftar akun dengan email asli → pastikan email konfirmasi masuk dan
   tautannya membuka halaman "Email berhasil dikonfirmasi".
2. Login, lakukan satu scan, cek foto muncul di Riwayat.
3. Redeploy backend, lalu buka foto itu lagi. **Kalau foto hilang, volume belum
   benar** — ini pemeriksaan paling penting.
4. Buka `/v1/admin` di browser, masukkan token, beri PRO ke akun uji.
5. Lakukan satu pembayaran sandbox Midtrans sampai selesai, pastikan status
   berubah jadi PRO tanpa perlu grant manual.

## Console admin

Buka `https://api.domainmu.com/v1/admin`, masukkan `ADMIN_TOKEN`.

Isinya:

* **Daftar pengguna** — email, nama, paket, PRO sampai kapan, jumlah scan
* **Beri PRO** — pilih durasi (30/90/365 hari). Grant bertumpuk, tidak menimpa.
  Tercatat sebagai payment `manual_grant` dengan nominal 0 agar jejaknya jelas.
* **Cabut PRO** — langsung mencabut seluruh periode aktif.
* **Scan terbaru** — status, kelas, **prediksi tertinggi walau di bawah ambang**,
  dan keyakinan. Kolom prediksi mentah inilah yang dipakai untuk mengukur
  kualitas model dan menyetel ambang 60%.

Token tidak disimpan di halaman; hanya di `sessionStorage` browser.
Kalau `ADMIN_TOKEN` kosong, seluruh console mengembalikan 404.
