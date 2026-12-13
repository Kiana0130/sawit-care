# Panduan Deploy — Supabase + VPS + EAS Build

Panduan lengkap dari nol: daftar Supabase, sewa VPS, sampai APK terpasang di HP
penguji.

## Arsitektur

| Bagian | Tempat | Biaya |
|---|---|---|
| Database PostgreSQL | Supabase (region Singapore) | gratis |
| Backend API + HTTPS | VPSIndonesia paket **Mikro** (1 vCPU, 1 GB RAM, 20 GB NVMe) | Rp25.000/bln |
| Aplikasi Android | EAS Build (APK internal) | gratis |

Foto scan disimpan di **disk VPS**, bukan di Supabase. Jadi backup foto = urusan
Anda, dan itu dibahas di bagian 7.

---

## Baca dulu: 4 hal yang akan menggigit

**1. RAM 1 GB cukup untuk runtime, tapi tidak untuk build.** Hasil ukur di mesin
pengembangan: backend diam di **27 MB**, dan setelah merender laporan PDF 40
halaman tetap **27 MB** (reportlab hemat memori). Yang berat adalah **build Docker
pertama** — `pip install` numpy, reportlab, dan Pillow bisa memakan 400–600 MB
sekaligus. Tanpa swap, build bisa gagal dengan `Killed`. Bagian 2.3 memasang swap
2 GB khusus untuk ini.

**2. Supabase gratis mem-pause project setelah 1 minggu aktivitas rendah.** Kalau
aplikasi tidak dipakai, database berhenti dan API error. Menurut dokumentasi
Supabase, beberapa request database per hari sudah cukup mencegahnya. Bagian 7.2
memasang ping otomatis supaya Anda tidak perlu ingat. Project yang ter-pause
masih bisa dihidupkan lagi dalam 1 tahun, datanya utuh.

**3. Supabase gratis tidak punya backup otomatis.** Fitur *Automatic backups*
dan *Point in time recovery* hanya ada di paket berbayar ($25/bln). Kalau data
hilang, hilang. Bagian 7.1 memasang backup harian sendiri.

Batas paket gratis yang perlu Anda tahu: **database 500 MB** (cukup besar karena
foto disimpan di VPS, database hanya menyimpan metadata) dan **egress 5 GB/bulan**
(juga aman — aplikasi memanggil JSON kecil, bukan mengunduh foto dari server).

**4. VPS IPv4 tidak bisa konek langsung ke Supabase.** Koneksi langsung
(`db.[ref].supabase.co:5432`) hanya IPv6 di paket gratis. VPS Indonesia umumnya
IPv4 saja. Karena itu wajib memakai **Session Pooler** — bukan koneksi langsung.
Ini penyebab error `Network is unreachable` yang paling sering terjadi.

---

## Bagian 1 — Supabase

### 1.1 Daftar dan buat project

1. Buka https://supabase.com → **Start your project** → daftar dengan GitHub
   atau email.
2. **New project**:
   - **Name**: `sawit-care`
   - **Database Password**: klik **Generate a password**, lalu **simpan di
     password manager**. Password ini **tidak bisa dilihat lagi** setelah dibuat.
   - **Region**: **Southeast Asia (Singapore)** — terdekat ke Indonesia, latency
     paling rendah.
   - **Plan**: Free.
3. Tunggu 1–2 menit sampai provisioning selesai.

### 1.2 Ambil connection string yang benar

Ini langkah paling sering salah.

1. Di dashboard project, klik tombol **Connect** di bagian atas.
2. Pilih tab **Session pooler** (bukan *Direct connection*, bukan *Transaction
   pooler*).

Kenapa Session pooler:

| Mode | Port | IPv4? | Prepared statement? | Untuk siapa |
|---|---|---|---|---|
| Direct connection | 5432 | **tidak** (IPv6 saja) | ya | VPS dengan IPv6 |
| **Session pooler** | **5432** | **ya** | **ya** | **VPS IPv4 ← pilih ini** |
| Transaction pooler | 6543 | ya | tidak | serverless / edge function |

3. Salin string-nya. Bentuknya seperti ini:

```
postgresql://postgres.abcdefghijklmno:[YOUR-PASSWORD]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres
```

Perhatikan: host-nya `...pooler.supabase.com` (bukan `db.xxx.supabase.co`), dan
username-nya `postgres.abcdefghijklmno` (ada titik + kode project), bukan
`postgres` saja. **Jangan mengetik ulang dari ingatan** — salin apa adanya.

### 1.3 Ubah jadi DATABASE_URL untuk aplikasi

Aplikasi memakai driver `asyncpg`, jadi skemanya harus `postgresql+asyncpg://`.
Ganti juga `[YOUR-PASSWORD]` dengan password asli.

Kalau password Anda mengandung karakter `@ # ? & / : %` atau spasi, **wajib**
di-encode dulu. Jalankan di laptop:

```bash
python3 -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1], safe=''))" 'PASSWORD-ANDA'
```

Hasilnya tempel sebagai password. Contoh hasil akhir:

```
DATABASE_URL=postgresql+asyncpg://postgres.abcdefghijklmno:P%40ssw0rd%23ku@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres
```

> Kalau nanti muncul error `prepared statement "__asyncpg_stmt_1__" already
> exists`, berarti Anda memakai Transaction pooler (6543). Set
> `DB_STATEMENT_CACHE_SIZE=0`. Tapi untuk panduan ini, pakai Session pooler
> (5432) dan biarkan nilainya `100`.

### 1.4 Jalankan migrasi database

Migrasi membuat semua tabel. Jalankan **dari laptop Anda**, bukan dari VPS —
lebih mudah kalau ada error.

```bash
cd ~/sawit-care/backend
. .venv/bin/activate

export DATABASE_URL='postgresql+asyncpg://postgres.abcdefghijklmno:PASSWORD@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres'
export DB_SSL=require
export DB_STATEMENT_CACHE_SIZE=100

alembic upgrade head
```

Output akhir yang benar: baris-baris `INFO [alembic.runtime.migration] Running
upgrade ...` tanpa error.

### 1.5 Verifikasi tabel sudah ada

Di dashboard Supabase → **Table Editor**. Harus terlihat tabel:

```
users, refresh_tokens, user_devices, scans, condition_classes,
daily_scan_usage, trees, progress_records, payments, subscription_plans,
subscriptions, alembic_version
```

Kalau `alembic_version` ada tapi tabel lain kosong, migrasi gagal di tengah —
ulangi 1.4 dan baca pesan errornya.

> **Paket harga dan 7 kelas kondisi belum terisi di tahap ini.** Keduanya diisi
> otomatis saat container backend pertama kali dinyalakan (bagian 2.7), karena
> Dockerfile menjalankan `python -m app.seed_plans` dan
> `python -m app.seed_conditions` setelah migrasi. Kalau Anda ingin mengisinya
> sekarang juga, jalankan dari laptop:
>
> ```bash
> python -m app.seed_plans && python -m app.seed_conditions
> ```
>
> Keduanya idempoten — aman dijalankan berulang.

---

## Bagian 2 — VPS

### 2.1 Sewa VPS

1. Buka https://vpsindonesia.co.id → pilih paket **Mikro** (Rp25.000/bln,
   1 vCPU, 1 GB RAM, 20 GB NVMe).
2. **OS**: **Ubuntu 24.04 LTS** (jangan pilih yang lain — panduan ini untuk
   Ubuntu).
3. Selesaikan pembayaran, lalu catat:
   - **IP address** VPS
   - **password root** (biasanya dikirim via email)

### 2.2 Login SSH

Dari laptop:

```bash
ssh root@IP_VPS_ANDA
```

Ketikan `yes` kalau ditanya soal fingerprint, lalu masukkan password root
(karakter tidak akan terlihat saat diketik — itu normal).

### 2.3 Pasang swap 2 GB (wajib untuk RAM 1 GB)

Jalankan di VPS:

```bash
fallocate -l 2G /swapfile
chmod 600 /swapfile
mkswap /swapfile
swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

Verifikasi:

```bash
free -h
```

Harus ada baris `Swap: 2.0Gi`. Tanpa ini, build Docker atau pembuatan PDF bisa
membuat server hang.

### 2.4 Pasang Docker

```bash
apt update && apt upgrade -y
apt install -y docker.io docker-compose-v2 git rsync
systemctl enable --now docker
docker --version
```

### 2.5 Ambil kode aplikasi

```bash
mkdir -p /opt && cd /opt
git clone https://github.com/USERNAME/sawit-care.git
cd sawit-care/backend
```

Kalau repo masih privat, buat **Personal Access Token** di GitHub → Settings →
Developer settings → Tokens, lalu clone dengan:

```bash
git clone https://USERNAME:TOKEN@github.com/USERNAME/sawit-care.git
```

### 2.6 Siapkan folder foto dan file konfigurasi

```bash
mkdir -p /srv/sawitcare/scans
cp .env.example .env
nano .env
```

Isi yang **wajib** diubah (sisanya boleh dibiarkan):

```ini
ENVIRONMENT=sandbox
DATABASE_URL=postgresql+asyncpg://postgres.abcdefghijklmno:PASSWORD@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres
DB_SSL=require
DB_STATEMENT_CACHE_SIZE=100
DB_POOL_SIZE=5
DB_MAX_OVERFLOW=5

JWT_SECRET_KEY=<hasil perintah di bawah>
# CORS hanya berlaku untuk browser; aplikasi Android mengabaikannya dan console
# admin disajikan dari origin yang sama. Biarkan nilai default, atau isi domain
# Anda. Jangan pakai "*" karena digabung dengan allow_credentials.
CORS_ORIGINS=https://api.domainmu.com

MIDTRANS_SERVER_KEY=<dari dashboard Midtrans Sandbox>
MIDTRANS_SIGNATURE_KEY=<dari dashboard Midtrans Sandbox>

EMAIL_MODE=smtp
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USERNAME=emailanda@gmail.com
SMTP_PASSWORD=<App Password Gmail, 16 huruf>
SMTP_FROM=Sawit Care <emailanda@gmail.com>
SMTP_STARTTLS=true

APP_PUBLIC_URL=https://api.domainmu.com
SCAN_STORAGE_DIR=/app/uploads/scans
ADMIN_TOKEN=<hasil perintah di bawah>

API_DOMAIN=api.domainmu.com
ACME_EMAIL=emailanda@gmail.com
SCANS_DIR=/srv/sawitcare/scans
```

Buat dua nilai acak:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(48))"   # JWT_SECRET_KEY
python3 -c "import secrets; print(secrets.token_urlsafe(32))"   # ADMIN_TOKEN
```

Simpan `ADMIN_TOKEN` — itu kunci console admin Anda.

Kunci file supaya tidak terbaca orang lain:

```bash
chmod 600 .env
```

**Catatan Gmail**: `SMTP_PASSWORD` bukan password Gmail biasa. Aktifkan 2FA di
akun Google, lalu buat **App Password** di
https://myaccount.google.com/apppasswords (16 huruf, tanpa spasi).

> **Jangan pakai Gmail pribadi untuk produksi.** Kuota pengiriman Gmail sangat
> kecil dan bisa habis dalam sehari (error `550 5.4.5 Daily user sending limit
> exceeded`). Begitu kuota habis, pendaftaran baru tetap membuat akun tetapi
> email konfirmasi tidak terkirim, sehingga pengguna tidak bisa login. Lihat
> bagian 8.1 untuk memakai penyedia email transaksional.

### 2.7 Nyalakan backend

```bash
cd /opt/sawit-care/backend
docker compose -f docker-compose.supabase.yml up -d --build
```

Build pertama makan 3–6 menit (mengunduh numpy, reportlab, dll). Pantau:

```bash
docker compose -f docker-compose.supabase.yml logs -f api
```

Tunggu sampai muncul `Application startup complete` dan `Uvicorn running on
http://0.0.0.0:8000`. Tekan `Ctrl+C` untuk keluar dari log (container tetap
jalan).

### 2.8 Cek backend hidup

Masih di VPS:

```bash
curl -s http://127.0.0.1:8000/v1/health
```

Harus keluar:

```json
{"status":"ok","service":"sawit-care-api","environment":"sandbox","admin_console":true,"warnings":[]}
```

Kalau `warnings` **tidak** kosong, artinya ada konfigurasi kurang:

| Warning | Arti dan solusi |
|---|---|
| `scan_storage_dir_not_set` | `SCAN_STORAGE_DIR` kosong → isi `/app/uploads/scans` |
| `missing_midtrans_server_key` | Kunci Midtrans belum diisi |
| `missing_smtp_host` | `SMTP_HOST` kosong padahal `EMAIL_MODE=smtp` |

---

## Bagian 3 — Domain dan HTTPS

HTTPS wajib: Midtrans menolak webhook dari HTTP, dan aplikasi Android menolak
koneksi tidak terenkripsi.

### 3.1 Arahkan domain ke VPS

Di pengelola domain (Niagahoster, Cloudflare, dll) tambahkan record:

| Type | Name | Value | TTL |
|---|---|---|---|
| A | `api` | `IP_VPS_ANDA` | 300 |

Artinya `api.domainmu.com` → IP VPS.

Cek propagasi dari laptop (bisa perlu 5–30 menit):

```bash
nslookup api.domainmu.com
```

Harus menampilkan IP VPS Anda.

### 3.2 Nyalakan HTTPS

Caddy sudah ada di compose dan menerbitkan sertifikat Let's Encrypt otomatis.
Begitu DNS mengarah ke VPS, Caddy akan mengambil sertifikat sendiri.

```bash
cd /opt/sawit-care/backend
docker compose -f docker-compose.supabase.yml restart caddy
docker compose -f docker-compose.supabase.yml logs --tail 30 caddy
```

Cari baris `certificate obtained successfully`.

Uji dari laptop:

```bash
curl -s https://api.domainmu.com/v1/health
```

Kalau muncul JSON yang sama seperti 2.8, HTTPS sudah beres.

**Kalau gagal**: pastikan port 80 dan 443 terbuka di firewall VPS, dan DNS sudah
benar. Let's Encrypt membatasi percobaan gagal (rate limit), jadi perbaiki DNS
dulu sebelum mengulang berkali-kali.

---

## Bagian 4 — Midtrans

### 4.1 Daftarkan URL webhook

1. Buka https://dashboard.sandbox.midtrans.com → **Settings** →
   **Configuration**.
2. **Payment Notification URL**:
   ```
   https://api.domainmu.com/v1/payments/webhook
   ```
3. Isi juga **Finish Redirect URL** (bebas, misal `https://api.domainmu.com/v1/health`).
4. **Save**.

### 4.2 Uji pembayaran

Lewat aplikasi Android (setelah bagian 5): beli paket 1 bulan → pilih
**Simulator** di halaman Midtrans → selesaikan pembayaran → status harus berubah
jadi PRO dalam beberapa detik.

Kalau tetap FREE, cek:

```bash
docker compose -f docker-compose.supabase.yml logs --tail 50 api | grep -i webhook
```

---

## Bagian 5 — EAS Build (APK Android)

Expo Go **tidak bisa dipakai**. Modul TFLite (model deteksi penyakit) dan peta
tidak ada di Expo Go, jadi aplikasi harus di-build sendiri.

### 5.1 Pasang EAS CLI

Di laptop:

```bash
npm install -g eas-cli
eas login
```

Buat akun gratis di https://expo.dev kalau belum punya.

### 5.2 Arahkan aplikasi ke backend produksi

Edit `.env` di **root** project (bukan `backend/.env`):

```ini
EXPO_PUBLIC_API_URL=https://api.domainmu.com
```

Ini menentukan alamat backend yang dipakai aplikasi. Kalau masih IP lokal
(`http://192.168...`), APK akan gagal terhubung.

### 5.3 Pastikan API key peta terisi

Edit `app.json`, bagian:

```json
"android": {
  "config": {
    "googleMaps": {
      "apiKey": "API_KEY_GOOGLE_MAPS_ANDA"
    }
  }
}
```

Kalau kosong, peta akan crash dengan pesan `API key not found`.

### 5.4 Build APK

```bash
cd ~/sawit-care
eas build --platform android --profile preview
```

- Pertama kali akan ditanya **Generate a new Android Keystore?** → jawab **Yes**.
  EAS menyimpan keystore-nya; jangan hilang, karena APK update harus pakai
  keystore yang sama.
- Build berjalan di server Expo, makan 10–20 menit. Boleh ditinggal.
- Di akhir, EAS memberi **link download APK** dan QR code.

### 5.5 Bagikan ke penguji

Kirim link APK ke penguji. Di HP Android:

1. Buka link → download APK.
2. Buka file → **Install** → izinkan **Install unknown apps** kalau diminta.
3. Buka aplikasi → daftar akun → cek email → konfirmasi → login.

### 5.6 Rilis versi berikutnya

Setiap kali ada perubahan dan ingin build ulang, **naikkan** `versionCode` di
`app.json`:

```json
"android": { "versionCode": 2 }
```

Lalu ulangi `eas build`. Kalau lupa menaikkan, Android menolak memasang APK baru
di atas yang lama.

---

## Bagian 6 — Checklist verifikasi

Jalankan berurutan. Jangan lanjut kalau ada yang gagal.

| # | Uji | Cara | Harapan |
|---|---|---|---|
| 1 | Backend hidup | `curl https://api.domainmu.com/v1/health` | `status: ok`, `warnings: []` |
| 2 | Database tersambung | `curl https://api.domainmu.com/v1/payments/plans` | daftar 4 paket harga |
| 3 | Console admin | buka `https://api.domainmu.com/v1/admin` | halaman muncul |
| 4 | Token admin | masukkan `ADMIN_TOKEN` → Cari | daftar akun tampil |
| 5 | HTTPS valid | buka di browser | gembok hijau, tanpa peringatan |
| 6 | Daftar akun | dari APK | email konfirmasi masuk |
| 7 | Konfirmasi email | klik link di email | halaman "Email berhasil dikonfirmasi" |
| 8 | Scan | foto daun dari APK | hasil deteksi keluar |
| 9 | Foto tersimpan | Riwayat → buka scan | foto tampil |
| 10 | **Foto tahan restart** | `docker compose -f docker-compose.supabase.yml restart api` lalu buka foto lagi | **foto masih ada** |
| 11 | Beri PRO manual | console admin → Beri PRO 30 hari | akun jadi PRO |
| 12 | Pembayaran sandbox | beli paket dari APK | jadi PRO tanpa grant manual |
| 13 | Webhook | setelah bayar | `logs api \| grep webhook` ada `200` |

**Uji nomor 10 paling penting.** Kalau foto hilang setelah restart, bind mount
`/srv/sawitcare/scans` belum benar — perbaiki sebelum mengumpulkan data model.

---

## Bagian 7 — Operasional

### 7.1 Backup harian (wajib — Supabase gratis tidak punya backup)

Supabase paket gratis **tidak** menyediakan backup otomatis. Kalau data hilang,
hilang. Pasang backup sendiri di VPS.

Pasang klien Postgres:

```bash
apt install -y postgresql-client
```

Buat skrip:

```bash
mkdir -p /srv/sawitcare/backup
nano /usr/local/bin/sawitcare-backup.sh
```

Isi:

```bash
#!/bin/bash
set -euo pipefail
STAMP=$(date +%F)
DIR=/srv/sawitcare/backup
DB_URL="postgresql://postgres.abcdefghijklmno:PASSWORD@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres"

# 1. Dump database (Session pooler mendukung pg_dump karena mode session)
pg_dump "$DB_URL" --no-owner --no-acl | gzip > "$DIR/db-$STAMP.sql.gz"

# 2. Foto: salin, hapus yang sudah tidak ada di sumber
rsync -a --delete /srv/sawitcare/scans/ "$DIR/scans/"

# 3. Simpan 7 dump terakhir saja
ls -1t "$DIR"/db-*.sql.gz 2>/dev/null | tail -n +8 | xargs -r rm -f

echo "backup selesai $(date)"
```

Ganti `DB_URL` dengan connection string Session pooler Anda (sama seperti di
`DATABASE_URL`, tapi **tanpa** `+asyncpg` — `pg_dump` butuh skema `postgresql://`
biasa).

Jalankan dan uji:

```bash
chmod +x /usr/local/bin/sawitcare-backup.sh
/usr/local/bin/sawitcare-backup.sh
ls -lh /srv/sawitcare/backup/
```

Harus muncul `db-2026-12-13.sql.gz` berukuran wajar (ratusan KB untuk data
kosong, lebih besar kalau sudah banyak scan).

**Uji restore** ke database lokal di laptop untuk memastikan dump-nya benar:

```bash
gunzip -c db-2026-12-13.sql.gz | psql -d sawitcare_restore
```

Jadwalkan harian jam 2 pagi:

```bash
crontab -e
```

```
0 2 * * * /usr/local/bin/sawitcare-backup.sh >> /var/log/sawitcare-backup.log 2>&1
```

### 7.2 Cegah Supabase pause (7 hari tanpa aktivitas)

Tambahkan ping harian supaya database tetap dianggap aktif:

```
0 */6 * * * curl -s https://api.domainmu.com/v1/payments/plans > /dev/null
```

Ini memanggil database setiap 6 jam, cukup untuk mencegah pause.

### 7.3 Update aplikasi setelah ada perubahan kode

```bash
cd /opt/sawit-care
git pull
cd backend
docker compose -f docker-compose.supabase.yml up -d --build
```

Migrasi database jalan otomatis saat container start (`alembic upgrade head` di
dalam Dockerfile).

### 7.4 Lihat log dan status

```bash
cd /opt/sawit-care/backend
docker compose -f docker-compose.supabase.yml ps            # status container
docker compose -f docker-compose.supabase.yml logs --tail 100 api
docker stats --no-stream                                    # pemakaian RAM
df -h /srv/sawitcare/scans                                  # sisa disk foto
```

Kalau RAM penuh, cek `docker stats`. Backend normal di kisaran **30–80 MB** (terukur
27 MB saat diam, 27 MB setelah render PDF 40 halaman). Kalau terus di atas 300 MB,
ada kebocoran memori atau permintaan berukuran sangat besar. Ingat bahwa `docker
stats` juga menampilkan pemakaian `caddy` (~30 MB) — keduanya dibatasi `mem_limit`
di compose.

### 7.5 Console admin

Buka `https://api.domainmu.com/v1/admin`, masukkan `ADMIN_TOKEN`.

- **Daftar pengguna** — email, paket, PRO sampai kapan, jumlah scan
- **Beri PRO** — durasi bebas; grant bertumpuk (30 + 30 = 60 hari)
- **Cabut PRO** — langsung mencabut semua periode aktif
- **Scan terbaru** — termasuk prediksi tertinggi walau di bawah ambang 75%,
  berguna untuk menilai kualitas model

---

## Bagian 8 — Email transaksional dan Google Sign-In

### 8.1 Ganti Gmail ke Brevo (perbaiki error kuota)

Gmail pribadi punya kuota harian kecil. Error
`550 5.4.5 Daily user sending limit exceeded` berarti kuota itu habis. Solusinya
memakai penyedia email transaksional. **Brevo** dipilih karena memakai SMTP
relay, jadi **tidak ada kode yang perlu diubah** — hanya nilai `.env`.

1. Daftar di https://www.brevo.com (gratis, 300 email/hari).
2. **Senders, Domains & Dedicated IPs** → **Senders** → **Add a sender**.
   Masukkan email Anda, lalu klik tautan verifikasi yang dikirim Brevo.
3. **SMTP & API** → tab **SMTP** → **Generate a new SMTP key**. Simpan key-nya.
   Di halaman yang sama terlihat *SMTP server*, *Port*, dan *Login*.

   > Key SMTP **berbeda** dari API key. Memakai API key di kolom password akan
   > gagal autentikasi.

4. Ubah `.env` di VPS:

   ```ini
   SMTP_HOST=smtp-relay.brevo.com
   SMTP_PORT=587
   SMTP_USERNAME=<login SMTP dari halaman Brevo>
   SMTP_PASSWORD=<SMTP key, bukan API key>
   SMTP_FROM=Sawit Care <email-yang-diverifikasi-tadi>
   SMTP_STARTTLS=true
   ```

   `SMTP_FROM` **harus** sama dengan sender yang sudah diverifikasi, kalau tidak
   Brevo menolak.

5. Terapkan:

   ```bash
   cd /opt/sawit-care/backend
   docker compose -f docker-compose.supabase.yml up -d
   ```

6. Uji dari console admin: buat akun uji, lalu lihat log

   ```bash
   docker compose -f docker-compose.supabase.yml logs --tail 30 api | grep -i email
   ```

   Kalau berhasil, tidak ada lagi tulisan `Verification email delivery failed`.

**Akun yang telanjur terdaftar tanpa email terkirim** tidak perlu didaftarkan
ulang. Buka console admin (`/v1/admin`), cari akunnya, lalu klik
**Verifikasi email**. Tombol itu muncul hanya untuk akun yang belum terverifikasi.

Alternatif lain: **Resend** (`smtp.resend.com`, port 465, username `resend`,
password = API key). Resend mewajibkan domain terverifikasi, jadi butuh domain
sendiri. Brevo lebih mudah karena cukup verifikasi satu alamat email.

### 8.2 Google Sign-In

Login Google memakai library resmi Google (`@react-native-google-signin`), sesuai
anjuran dokumentasi Expo. Token diverifikasi di server; aplikasi tidak dipercaya
menentukan identitas.

**a. Buat project di Google Cloud Console**

1. Buka https://console.cloud.google.com → buat project baru, misal
   `Sawit Care`.
2. **APIs & Services** → **OAuth consent screen** → pilih **External** → isi nama
   aplikasi, email dukungan, dan email developer. Simpan.
3. **APIs & Services** → **Credentials** → **Create credentials** →
   **OAuth client ID**.

**b. Buat tiga client ID**

| Jenis | Untuk apa | Isian |
|---|---|---|
| **Web application** | Audience token yang diminta aplikasi | Name: `Sawit Care Web` |
| **Android** | Mengizinkan aplikasi Android meminta token | Package: `com.kiana1.sawitcare`, SHA-1: lihat bawah |
| **iOS** (kalau perlu) | Untuk build iOS | Bundle ID: `com.kiana1.sawitcare` |

Ambil SHA-1 keystore yang dipakai EAS:

```bash
cd ~/sawit-care
eas credentials --platform android
```

Pilih **Keystore: Manage everything needed to build your project** → lihat
bagian **SHA-1 Fingerprint**. Salin nilai itu ke form client ID Android.

> SHA-1 ini **wajib** cocok. Kalau tidak, Google menolak permintaan token dengan
> error `DEVELOPER_ERROR` atau `10`.

**c. Isi nilai di server dan aplikasi**

`backend/.env` di VPS:

```ini
# Boleh lebih dari satu, dipisah koma. Isi Web client ID (dan Android bila ada).
GOOGLE_CLIENT_IDS=1234567890-abc.apps.googleusercontent.com
```

`.env` di root project (laptop, sebelum build):

```ini
EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
```

Kalau `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` kosong, tombol Google **tidak muncul**
sama sekali — build tetap aman.

**d. Build ulang**

Library ini modul native, jadi wajib build baru:

```bash
cd ~/sawit-care
eas build --platform android --profile preview
```

**e. Cara kerja setelah aktif**

* Pengguna baru: akun dibuat otomatis, email dianggap sudah terverifikasi (Google
  sudah membuktikannya), jadi tidak perlu klik tautan konfirmasi.
* Pengguna yang sudah punya akun password dengan email sama: akunnya **ditautkan**,
  scan dan paket PRO tidak hilang.
* Akun Google tidak punya password, jadi tidak bisa login lewat jalur password.

**Kalau gagal**, cek berurutan:

| Gejala | Penyebab |
|---|---|
| Tombol Google tidak muncul | `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` kosong saat build |
| `DEVELOPER_ERROR` / kode 10 | SHA-1 belum didaftarkan, atau package name salah |
| `401 GOOGLE_TOKEN_INVALID` | `GOOGLE_CLIENT_IDS` di server tidak cocok dengan client ID aplikasi |
| `Google tidak mengirim token identitas` | Client ID yang dipakai bukan tipe **Web** |

---

## Total biaya
| Item | Biaya |
|---|---|
| Supabase Free | Rp0 |
| Brevo (email, 300/hari) | Rp0 |
| VPS Mikro | Rp25.000/bln |
| Domain `.com` (tahunan) | ~Rp15.000/bln |
| EAS Build | Rp0 |
| **Total** | **~Rp40.000/bln** |

## Kalau ada masalah

### APK crash saat dibuka: `Failed to create an instance of class androidx.work.impl.WorkDatabase`

Ini **bukan** bug di kode aplikasi. Penyebabnya kombinasi tiga hal:

1. Template Expo SDK 58 menyalakan R8 di release build
   (`android.enableMinifyInReleaseBuilds=true`), dan AGP 9 menjalankan R8 dalam
   *full mode*.
2. `react-native-maps` 1.29 menarik `androidx.work:work-runtime:2.9.1`, yang
   membawa Room 2.5.0.
3. Aturan bawaan Room 2.5.0 (`-keep class * extends androidx.room.RoomDatabase`
   tanpa spesifikasi member) tidak menjaga konstruktor tanpa argumen. R8
   menghapusnya, sehingga WorkManager gagal membuat database-nya lewat refleksi
   saat aplikasi dibuka.

Perbaikannya ada di `app.json` lewat `expo-build-properties`, dan sudah
dipasang:

```json
["expo-build-properties", {
  "android": {
    "extraProguardRules": "-keep class * extends androidx.room.RoomDatabase { <init>(); }\n-keep class * extends androidx.work.InputMerger { <init>(); }"
  }
}]
```

Setelah mengubah ini, **APK harus di-build ulang** — bug ini hanya muncul di
build release yang diminifikasi, jadi build debug tidak akan memperlihatkannya.

Alternatif kalau masih gagal: matikan R8 sepenuhnya dengan menambahkan
`"enableMinifyInReleaseBuilds": false` pada blok `android` yang sama. APK jadi
lebih besar, tapi tidak ada risiko kelas terhapus.

Gejala khas di stack trace: nama kelas ter-obfuscate (`n70`, `gi4`) dan ada
penanda `r8-map-id-...`. Itu tanda pasti build yang diminifikasi.

| Gejala | Penyebab umum | Solusi |
|---|---|---|
| `Network is unreachable` | pakai Direct connection (IPv6) | ganti ke Session pooler (1.2) |
| `prepared statement already exists` | pakai Transaction pooler 6543 | `DB_STATEMENT_CACHE_SIZE=0` |
| `password authentication failed` | password salah / belum di-encode | encode dengan 1.3, reset password di Supabase |
| `SSL required` | `DB_SSL` kosong | isi `DB_SSL=require` |
| Backend mati setelah beberapa menit | RAM habis, swap belum dipasang | ulangi 2.3, cek `free -h` |
| APK tidak bisa konek | `EXPO_PUBLIC_API_URL` masih IP lokal | ulangi 5.2 lalu build ulang |
| Peta crash | API key Google Maps kosong | isi `app.json` (5.3) |
| Email konfirmasi tidak masuk | SMTP Gmail pakai password biasa | buat App Password (2.6) |
| Sertifikat HTTPS gagal | DNS belum mengarah ke VPS | cek `nslookup` (3.1) |
