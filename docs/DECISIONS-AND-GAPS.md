# Keputusan produk dan gap implementasi

Dokumen ini mencatat keputusan yang menyimpang dari atau memperjelas dokumen kebutuhan/desain, tanpa mengubah SRS asli. Ini bukan perubahan SRS yang disetujui secara formal dan bukan bukti pengujian perangkat atau kesiapan produksi. Dokumen arsitektur adalah rancangan historis; keadaan kode kerja dapat berubah.

## Offline — keputusan produk

- Offline **hanya baca**. Tidak ada antrean penulisan, replay mutasi, atau sinkronisasi perubahan offline. Scan baru, perubahan/penghapusan, ekspor PDF, login baru, dan pembayaran memerlukan server.
- Data PRO yang sudah ada secara lokal boleh dibaca tanpa batas umur selama data tersebut masih tersedia. Ini bukan perpanjangan PRO online dan bukan janji bahwa semua data PRO otomatis tersedia offline.

### Yang ada dan gap terhadap keputusan

`lib/offline-cache.ts` tidak memiliki TTL. Ringkasan dashboard, halaman/filter riwayat tertentu, dan daftar/marker pohon yang sebelumnya berhasil dimuat dapat dicache per pengguna; detail riwayat offline berasal dari halaman yang tersimpan. Kuota, foto, tile peta, detail lokasi pohon dan timeline tidak menjadi cache offline lengkap. Tampilan data pohon tetap tergantung plan profil yang diketahui. Cache dapat lama atau tidak lengkap; tidak boleh dianggap data terkini.

Pembatasan riwayat Free berlaku di server untuk 168 jam terakhir (inklusif pada batas), bukan tujuh tanggal kalender WITA. Data lama tetap disimpan dan kembali dapat dibaca saat PRO aktif. Lookup pemulihan atau pengiriman ulang dengan client ID yang sudah tersimpan tetapi melewati batas mengembalikan HISTORY_UPGRADE_REQUIRED, bukan 404, agar tidak disalahartikan sebagai scan yang aman dikirim ulang. Penghapusan scan milik sendiri tetap tersedia lewat API meski tersembunyi; pembersihan foto mengikuti mekanisme antrean dan retry yang ada. Cache offline yang sudah ada, salinan lokal, unduhan, atau respons yang sudah diterima tidak dapat ditarik kembali oleh server; pembatasan offline dan jaminan penghapusan cache ditunda, dan pembersihan cache best effort bukan bukti penghapusan semua salinan.

Cache native dienkripsi, kunci per akun disimpan di SecureStore, dan file berada di direktori cache yang dapat dibersihkan OS. Web tidak menyediakan cache persisten ini. Cache dapat hilang karena invalidasi, logout, penghapusan akun, kegagalan penyimpanan atau hilangnya kunci; tidak ada jaminan retensi. Penghapusan lokal dapat gagal bila storage gagal. Lihat [OFFLINE-READ-CACHE.md](OFFLINE-READ-CACHE.md).

Saat cold start tanpa server, `providers/auth-provider.tsx` tidak memulihkan pengguna dari identitas tersimpan, sehingga data lokal yang masih ada **tidak dijamin dapat dibuka** setelah restart offline. Ini adalah gap terhadap tujuan akses data lokal, bukan bukti bahwa akses offline tanpa batas sudah terpenuhi. Fallback cache pada pembacaan berlaku untuk kegagalan jaringan/timeout (`status: 0`), bukan error HTTP izin atau server. Otorisasi ulang online dan fitur tulis tetap tunduk pada server. Verifikasi perilaku pada perangkat nyata dan skenario pemutusan koneksi masih diperlukan.

### Invarian sebelum mengaktifkan pemulihan cold start

- Jalur saat ini: startup membaca penanda logout dan access token, lalu meminta profil; hanya sukses server yang mengikat profil ke fingerprint refresh token. Refresh menghapus ikatan lama sebelum menulis token baru lalu mengikatnya lagi. `status: 0` saat ini sengaja tidak memanggil `offlineIdentity.restore`; web tidak menyimpan identitas tersebut.
- Restore harus membaca penanda logout, refresh token dan identitas yang cocok sebagai satu snapshot yang terurut dengan login, logout, rotasi dan penghapusan; setelah setiap operasi async, pastikan baik generasi provider **maupun** generasi API masih sama sebelum menerbitkan user. Saat ini pembacaan restore belum terintegrasi dalam antrean mutasi token; pemeriksaan generasi provider saja tidak membuktikan isolasi terhadap perubahan sesi lewat API.
- Buktikan secara behavioral dengan API dan provider nyata dalam harness yang sama: restore tertunda versus login akun lain/logout, rotasi token yang tertunda atau parsial, logout marker/clear gagal, 401/403/5xx, dan request mutasi saat offline. Jangan menganggap tes penyimpanan atau tes provider bermock terpisah sebagai bukti end-to-end. Kegagalan seluruh persistence memang diterima sebagai logout gagal dengan peringatan dan kemungkinan sesi lama pulih setelah restart; itu bukan jaminan logout berhasil.
- Kegagalan storage atau parsing respons refresh bukan kehilangan jaringan: hanya kegagalan transport/timeout boleh memicu fallback. Perubahan klasifikasi refresh telah dites, tetapi jaminan snapshot dan race di atas belum ada. Kebenaran SecureStore, penghapusan dan enkripsi pada perangkat asli juga belum diverifikasi; tes otomatis dengan storage palsu tidak membuktikannya.

## Pembayaran dan deployment

- Backend `backend/app/api/payments.py` memakai endpoint Midtrans sandbox; klien membatasi URL checkout ke host sandbox. Penawaran dalam kode adalah Rp25.000 untuk 30 hari, sekali bayar tanpa perpanjangan otomatis. Ini bukan kebijakan harga produksi yang sudah dipastikan.
- Webhook memeriksa signature lalu merekonsiliasi status ke provider; pemeriksaan status oleh pemilik juga merekonsiliasi entitlement. Menutup browser atau menerima redirect bukan konfirmasi pembayaran. Akses terkini dilihat dari profil, bukan semata tanggal grant awal.
- Checkout ambigu dipertahankan dengan ID upaya; recovery memeriksa status tanpa membuat transaksi baru, tetapi tidak memulihkan URL checkout yang hilang dan tidak menyelesaikan semua kasus. Jangan membuat pembayaran pengganti saat status belum jelas; operator perlu memeriksa. Lihat [PAYMENTS-BLOCKERS.md](../backend/PAYMENTS-BLOCKERS.md).
- Sandbox end-to-end, webhook nyata dan perilaku perangkat/browser tidak diverifikasi dalam audit dokumentasi ini. Gunakan hanya data uji resmi dan konfigurasi terisolasi sesuai [PAYMENT-SETUP.md](../backend/PAYMENT-SETUP.md); jangan gunakan kredensial atau data pembayaran asli dalam laporan.
- Deployment memerlukan verifikasi TLS, rahasia, isolasi layanan, migrasi, backup dan restore database serta upload, dan smoke test di lingkungan tujuan. Health endpoint saja bukan pemeriksaan kesiapan. Foto scan saat ini menggunakan storage file lokal, bukan MinIO; model AI belum aktif. Lihat [DEPLOYMENT.md](../backend/DEPLOYMENT.md).

## Lingkup audit

Pernyataan di atas didasarkan pada pembacaan kode dan dokumen, bukan pembuktian menyeluruh melalui server, database, Midtrans, atau perangkat. Tidak mengklaim implementasi seluruh SRS atau kesiapan produksi.
