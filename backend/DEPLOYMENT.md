# Sawit Care API deployment guide

## Local development

```bash
cp .env.example .env
# Ubah password/database URL jika diperlukan
docker compose -f docker-compose.yml up -d
.venv/bin/alembic upgrade head
.venv/bin/uvicorn app.main:app --reload
```

## Container deployment

1. Buat `.env` privat di server dari `.env.example` dan batasi izinnya. Compose deployment mewajibkan `POSTGRES_PASSWORD`, `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`, `DATABASE_URL`, `ENVIRONMENT`, dan `JWT_SECRET_KEY`; nilai kosong menghentikan rendering Compose. Pilih password acak yang kuat dan unik; Compose hanya memeriksa keberadaan, bukan kekuatan atau kecocokannya.
2. Isi `DATABASE_URL` dengan hostname `postgres` dan user, database, serta password yang cocok dengan konfigurasi PostgreSQL; URL-encode karakter khusus pada user/password. Jangan mengandalkan contoh kredensial development. PostgreSQL hanya memakai `POSTGRES_PASSWORD` saat inisialisasi volume baru: mengganti environment tidak merotasi password pada volume yang sudah ada. Rotasi secara terkoordinasi melalui prosedur database, backup dan pembaruan URL.
3. Set `ENVIRONMENT=production` untuk deployment non-sandbox atau `ENVIRONMENT=sandbox` hanya untuk uji pembayaran sandbox yang terisolasi (`staging` juga diperbolehkan). Compose deployment memaksa `DEPLOYMENT=true`; API menolak environment development atau yang tidak dikenal. Untuk keduanya gunakan `JWT_SECRET_KEY` unik acak (misalnya hasil `python -c 'import secrets; print(secrets.token_urlsafe(48))'`, simpan secara privat, bukan di log atau command history). Minimal 32 byte non-padding; panjang tidak membuktikan entropi. Jangan gunakan key contoh. Rotasi key membatalkan access token yang sudah diterbitkan. `JWT_ALGORITHM` hanya mendukung HS256/HS384/HS512.
4. Atur `CORS_ORIGINS` hanya ke origin yang diperlukan. Port API deployment hanya terikat ke loopback; pasang reverse proxy/TLS pada host. PostgreSQL dan MinIO tidak dipublikasikan ke host; akses administrasi perlu jalur privat yang disengaja. Compose development memakai kredensial yang diketahui dan semua port loopback; jangan gunakan untuk deployment publik. Akses perangkat fisik/LAN memerlukan konfigurasi jaringan yang disengaja dan proteksi tambahan.
5. Jalankan:

```bash
docker compose -f docker-compose.deploy.yml up -d --build
```

Container API akan menjalankan `alembic upgrade head` sebelum Uvicorn dimulai. Untuk production publik, letakkan reverse proxy/TLS di depan service API dan jangan mengekspos PostgreSQL/MinIO ke internet secara langsung.

Contoh konfigurasi host nginx dan batas kepercayaannya tersedia di [infra/README.md](infra/README.md); contoh tersebut tidak dipasang atau diaktifkan oleh Compose.

### Batas upload dan perlindungan DoS

Untuk POST `/v1/scans` (termasuk trailing slash), middleware membatasi body 11 MiB sebelum multipart dan autentikasi, menulis ke temporary file, menolak slot kesembilan per proses dengan 503 `UPLOAD_BUSY` dan `Retry-After: 1`, serta membatasi total waktu penerimaan body 30 detik (408 `UPLOAD_TIMEOUT`), bukan timeout yang direset per chunk. Slot tetap dipakai sampai downstream selesai karena file replay masih terbuka. Batas ini per proses, bukan global: kapasitas disk sementara dapat mencapai 88 MiB per proses untuk body middleware saja, ditambah multipart parser dan resource lain; kalikan dengan jumlah worker/replika. Body yang sudah diterima server ASGI dapat menggunakan memori sebelum middleware melihatnya. Monitor dan batasi disk temporary, file descriptor, worker dan sumber daya container; sesuaikan jumlah worker dengan kapasitas. Koneksi lambat atau upload sah saat sibuk dapat ditolak; klien perlu retry terbatas dengan backoff.

Ini bukan proteksi DoS umum dan tidak menjamin fairness. Reverse proxy wajib membatasi ukuran body (minimal mendukung 11 MiB untuk scan), koneksi dan laju request per klien serta global, batas header, timeout header/body termasuk deadline total atau minimum throughput, dan sumber daya buffering/disk. Lindungi semua route, batasi akses langsung ke API dan uji konfigurasi proxy saat deployment; proxy yang mem-buffer seluruh body sebelum meneruskan request membutuhkan batas dan timeout sendiri. Batasi pula resource upstream, observasi 408/413/503 dan siapkan mitigasi abuse di edge. Middleware tidak melakukan autentikasi awal dan tidak menggantikan proteksi tersebut.

## Maintenance opt-in

Compose menyertakan service `photo-cleanup` dengan profile `maintenance`, tidak aktif secara default. Setelah migration `0008_photo_cleanup_jobs` selesai dan backup diverifikasi, operator dapat membangun dan mengaktifkannya secara terpisah:

```bash
docker compose -f docker-compose.deploy.yml --profile maintenance up -d --build photo-cleanup
```

Sebelum mengaktifkan worker, verifikasi volume yang benar dan buat file reguler `.sawit-storage-id` pada root volume, berisi identitas unik diikuti satu newline; set `SCAN_STORAGE_ID` ke identitas yang sama dalam konfigurasi worker. Worker menolak berjalan jika identitas tidak ada atau tidak cocok. Jangan menyalin marker ke volume lain; marker tidak membuktikan database dan volume cocok, sehingga verifikasi dan backup operator tetap wajib. Pemeriksaan ini berlaku untuk worker terjadwal, bukan cleanup langsung oleh API.

Service ini memakai konfigurasi database dan volume upload yang sama seperti API, memproses paling banyak 100 job, kemudian menunggu lima menit setelah setiap run; tidak membuat scheduler di host. Jalankan satu replika; perubahan volume atau `SCAN_STORAGE_DIR` API harus diterapkan identik pada worker dan path absolut job lama harus tetap valid. Pastikan volume benar-benar berisi upload yang sama sebelum mengaktifkan worker: direktori user yang tidak ada dianggap sukses dan job dihapus. Worker tidak menjalankan migration. Pantau log, jumlah job dan attempts di `photo_cleanup_jobs`: kegagalan individual menyebabkan exit nonzero setelah retry disimpan, tetapi shell Compose tetap berjalan dan mencoba lagi; log dan metrik memerlukan alerting eksternal. Tabel tidak menyimpan waktu enqueue sehingga umur job tidak tersedia. Pantau juga container berhenti/restart dan job yang tertinggal. Hentikan dengan `docker compose -f docker-compose.deploy.yml --profile maintenance stop photo-cleanup`. Lihat [runbook operator](PHOTO-CLEANUP-OPERATIONS.md) untuk keterbatasan, privasi log dan query agregat read-only.

Rekonsiliasi pembayaran **tidak** dijadwalkan otomatis: meski tiap run dibatasi dan memakai PostgreSQL advisory lock, status provider dapat stale dan perubahan entitlement tetap berisiko. Jalankan manual hanya di sandbox setelah menilai risiko; perintah, batasan lock, dan langkah review dijelaskan di [PAYMENTS-BLOCKERS.md](PAYMENTS-BLOCKERS.md). Tidak ada alerting yang terpasang oleh Compose ini.

## Pemeriksaan kesiapan operasional

- Gunakan `ENVIRONMENT=production` dan `JWT_SECRET_KEY` yang kuat dan unik; atur URL database, password, dan CORS sebelum deployment. Jangan menaruh secret dalam repository atau log.
- `GET /v1/health` hanya menunjukkan proses API merespons; endpoint ini **tidak** memeriksa database, migration, dependensi Pillow, atau penyimpanan upload. Respons sehat bukan bukti sistem siap menerima scan.
- Pastikan migration berhasil (`alembic current` sesuai `alembic heads`), database dapat diakses, dan direktori `SCAN_STORAGE_DIR` dapat ditulis. Compose deployment memakai volume persisten `sawitcare-uploads`; backup dan uji pemulihan database **dan** volume upload bersama-sama. MinIO belum dipakai untuk foto scan.
- Pillow dan `python-multipart` diperlukan untuk menerima scan. Instal `requirements.txt` pada environment API atau rebuild image. Jika respons scan `503 IMAGE_VALIDATION_UNAVAILABLE`, periksa log API dan instalasi Pillow, lalu restart/redeploy; jangan anggap sebagai gambar tidak valid.
- Lakukan smoke test terautentikasi pada lingkungan uji: unggah JPEG kecil, periksa status pending, kuota, riwayat dan pengambilan foto, lalu hapus data uji. Penghapusan scan tidak mengembalikan kuota harian. Model AI belum diaktifkan.
- Suite backend menggunakan SQLite in-memory secara default: jalankan `python -m pytest` dari direktori `backend` setelah instalasi requirements. Jika menetapkan `TEST_DATABASE_URL`, gunakan database khusus yang boleh dihapus: test membuat dan menghapus tabel. Suite ini tidak membuktikan migrasi atau perilaku PostgreSQL production.

## Android client

Aplikasi Android tidak boleh menggunakan `localhost` untuk backend production. Set base URL API melalui environment/config Expo pada tahap integrasi frontend, misalnya `https://api.example.com`.


## Gap deployment dan pembayaran

Panduan ini bukan bukti deployment, pengujian perangkat, atau kesiapan produksi. API pembayaran saat ini terikat ke host Midtrans **sandbox**, bukan transaksi uang nyata. Jangan gunakan data pembayaran asli. Pengujian sandbox end-to-end dan webhook dengan kredensial nyata belum diverifikasi dalam audit dokumentasi ini; ikuti [PAYMENT-SETUP.md](PAYMENT-SETUP.md) dan [PAYMENTS-BLOCKERS.md](PAYMENTS-BLOCKERS.md). TLS, pengamanan, backup/restore, konfigurasi lingkungan, migrasi, dan smoke test perlu diverifikasi pada lingkungan tujuan. AI belum aktif. Lihat [keputusan dan gap](../docs/DECISIONS-AND-GAPS.md).
