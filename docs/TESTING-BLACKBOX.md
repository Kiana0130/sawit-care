# Skenario Pengujian Black Box — Sawit Care

**Untuk:** penguji manual (Anda)
**Cara pakai:** jalankan tiap skenario di APK, lalu isi kolom **Hasil** dan **Kesimpulan**
(`Sesuai` / `Tidak sesuai`) beserta catatan bila gagal.

**Lingkungan yang disarankan**

| Item | Nilai |
|---|---|
| Perangkat | Android, APK dari EAS profile `preview` |
| Backend | `https://sawitcare-api.duckdns.org` |
| Pembayaran | Midtrans **sandbox** (kartu/VA simulasi, bukan uang nyata) |
| Akun uji | minimal 3: gratis baru, gratis sudah 5 scan, PRO aktif |
| Tanggal uji | ............................. |

**Singkatan kolom:** `ID` = nomor kasus, `Langkah` = aksi penguji, `Diharapkan` = hasil yang benar.

---

## A. Autentikasi dan Akun (FR-01 … FR-06, FR-32)

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-A01 | Registrasi valid | Daftar dengan nama, email baru, password 12+ karakter | Akun dibuat, muncul pesan cek email verifikasi | | |
| BB-A02 | Password terlalu pendek | Daftar dengan password 8 karakter | Ditolak, pesan panjang password 12–128 karakter | | |
| BB-A03 | Email sudah terpakai | Daftar dengan email yang sudah terdaftar | Ditolak, pesan email sudah digunakan | | |
| BB-A04 | Login sebelum verifikasi | Login dengan akun yang belum klik link verifikasi | Ditolak, pesan akun belum diverifikasi | | |
| BB-A05 | Login benar | Login email + password benar | Masuk ke Home | | |
| BB-A06 | Login password salah | Login dengan password salah | Ditolak, pesan kredensial salah; tidak menyebut email terdaftar atau tidak | | |
| BB-A07 | Logout | Tekan Logout di Profil | Kembali ke halaman login; membuka app lagi tetap di login | | |
| BB-A08 | Ubah profil valid | Ubah nama menjadi 2–100 karakter | Tersimpan, nama di Home/Profil berubah tanpa logout | | |
| BB-A09 | Ubah profil tidak valid | Kosongkan nama atau isi 1 karakter | Ditolak, pesan di bawah kolom nama (bukan di bawah layar) | | |
| BB-A10 | Ubah password | Isi password lama, baru 12+ karakter, konfirmasi sama | Berhasil, otomatis logout, diminta login ulang | | |
| BB-A11 | Konfirmasi password beda | Password baru dan konfirmasi tidak sama | Ditolak, pesan konfirmasi tidak cocok | | |
| BB-A12 | Kolom konfirmasi terlihat | Fokus ke kolom konfirmasi password | Kolom tetap terlihat di atas keyboard (layar ikut bergeser) | | |
| BB-A12b | **Form ubah password terlihat** | Profil → Password → Ubah | Layar **otomatis scroll** ke form; form tidak tersembunyi di bawah | | |
| BB-A13 | Hapus akun | Profil → Hapus akun → isi password + ketik `HAPUS` | Akun, scan, pohon, dan riwayat pembayaran terhapus; kembali ke login | | |
| BB-A14 | Satu perangkat (FR-32) | Login akun yang sama di HP kedua | HP pertama kehilangan sesi (diminta login ulang) | | |
| BB-A15 | Login Google | Tekan tombol Google, pilih akun | Masuk ke Home tanpa membuat password | | |
| BB-A16 | Sesi kedaluwarsa | Biarkan app terbuka > 15 menit lalu lakukan aksi | Token diperbarui otomatis, aksi tetap berhasil (tidak logout paksa) | | |

## B. Pemindaian dan Klasifikasi (FR-07 … FR-11, FR-31, NFR-17)

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-B01 | Ambil foto kamera | Scan → Ambil Foto → jepret | Muncul **pratinjau crop**; kotak bisa dibesarkan sampai penuh atau dipersempit | | |
| BB-B02 | Pilih dari galeri | Scan → Galeri → pilih foto | Muncul pratinjau crop yang sama; bisa disimpan penuh | | |
| BB-B03 | Petunjuk pemotretan | Buka layar Scan | Petunjuk menyebut satu pelepah utuh, latar kebun terlihat, dan kotak crop boleh penuh | | |
| BB-B04 | Foto pelepah utuh | Foto satu pelepah dengan latar kebun terlihat | Terklasifikasi dengan confidence ≥ 75% | | |
| BB-B05 | Foto bukan daun (FR-31) | Foto meja/laptop/layar | Ditolak Model 1: "Foto bukan daun sawit"; **tidak** tersimpan, kuota **tidak** berkurang | | |
| BB-B06 | Foto gelap | Foto di tempat sangat minim cahaya | Ditolak dengan pesan terlalu gelap, kuota tidak berkurang | | |
| BB-B07 | Foto buram | Foto sambil digoyang | Ditolak dengan pesan buram/kurang detail | | |
| BB-B08 | File bukan gambar | Pilih file .pdf/.txt dari galeri | Ditolak dengan pesan file tidak valid | | |
| BB-B09 | Confidence di bawah 75% | Foto ambigu (mis. hanya tekstur daun) | Status **Belum ditentukan**, confidence tidak ditampilkan, saran tindak lanjut tidak muncul | | |
| BB-B10 | Confidence di atas 75% | Foto daun bergejala jelas | Menampilkan nama penyakit + confidence + saran tindak lanjut | | |
| BB-B11 | Confidence tepat 75% | (uji backend, lihat whitebox) | Dianggap **ditentukan** (ambang inklusif) | | |
| BB-B12 | Disklaimer hasil | Buka detail scan | Ada kalimat "hanya menggambarkan bagian daun yang difoto, bukan diagnosis seluruh pohon" | | |
| BB-B13 | Indikator proses | Tekan Analisis & Simpan | Muncul "Menganalisis foto…" lalu pindah ke detail scan | | |
| BB-B14 | Data tersimpan | Setelah scan sukses, buka Riwayat | Scan muncul dengan tanggal WITA yang benar | | |

## C. Kuota (FR-13)

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-C01 | Kuota awal | Login akun gratis baru, buka Home | "Sisa Kuota Scan Hari Ini" = 5/5 | | |
| BB-C02 | Kuota berkurang | Lakukan 1 scan sukses, kembali ke Home | Kuota = 4/5, bar bertambah | | |
| BB-C03 | Kuota habis | Scan sampai 5 kali, coba ke-6 | Ditolak: "Kuota habis… coba lagi besok pukul 00.00 WITA" | | |
| BB-C04 | Kuota tidak terpotong saat gagal | Upload foto bukan daun / file rusak | Kuota tetap sama | | |
| BB-C05 | Kuota PRO | Login akun PRO, buka Home | Kuota menampilkan ∞ (tidak dibatasi) | | |
| BB-C06 | Reset harian | Setelah pukul 00.00 WITA, buka Home | Kuota kembali 5/5 | | |
| BB-C07 | Kuota gagal diperiksa | Matikan data server sementara (mode pesawat lalu nyalakan Wi-Fi tanpa internet) | Muncul "Kuota belum dapat diperiksa… coba lagi", **tidak** memakai hitungan lokal | | |

## D. Riwayat Scan (FR-12)

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-D01 | Daftar riwayat | Buka tab Riwayat | Scan tampil: tanggal, kondisi, confidence | | |
| BB-D02 | Filter Sehat/Sakit | Tekan chip Sehat lalu Sakit | Daftar tersaring sesuai status | | |
| BB-D03 | Filter Belum ditentukan | Tekan chip Belum ditentukan | Hanya scan pending yang tampil | | |
| BB-D04 | Urutkan | Tekan Terbaru lalu Terlama | Urutan berubah, tanggal paling baru/awal di atas | | |
| BB-D05 | Rentang tanggal | Pilih tanggal mulai & akhir, Terapkan | Hanya scan dalam rentang itu (kedua tanggal termasuk) | | |
| BB-D06 | **Kalender 7 kolom** | Buka pemilih tanggal | Kalender tampil **7 kolom penuh** (Min–Sab), bukan satu kolom | | |
| BB-D07 | Rentang terbalik | Tanggal mulai > tanggal akhir | Ditolak: "Pilih rentang tanggal yang valid" | | |
| BB-D08 | Halaman berikutnya | Tekan Berikutnya | Halaman 2 tampil, data tidak berulang | | |
| BB-D09 | Batas 7 hari (gratis) | Login akun gratis, lihat riwayat | Hanya 7 hari terakhir; ada keterangan pembatasan | | |
| BB-D10 | Riwayat lama PRO | Login akun PRO | Seluruh riwayat tampil | | |
| BB-D11 | Hapus riwayat | Tekan ikon hapus → konfirmasi | Scan hilang dari daftar dan dari server | | |
| BB-D12 | Buka detail | Ketuk salah satu scan | Detail tampil: foto, kategori, confidence, tanggal WITA | | |

## E. Pohon dan Peta (FR-20 … FR-22)

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-E01 | Gate PRO | Login akun gratis, buka tab Peta | "Pengelolaan pohon tersedia untuk paket PRO" + tautan paket | | |
| BB-E02 | Peta tampil | Login PRO, buka tab Peta | Peta OpenStreetMap tampil dengan penanda pohon | | |
| BB-E03 | **Zoom peta** | Cubit (pinch) pada peta | Peta **memperbesar/memperkecil** mengikuti cubitan | | |
| BB-E04 | Tombol zoom | Tekan tombol + / − di peta | Level zoom berubah | | |
| BB-E05 | Klik penanda | Ketuk penanda pohon | Kartu "Pohon dipilih" muncul dengan nama & koordinat | | |
| BB-E06 | Tandai pohon baru | Detail scan → Tandai lokasi pohon → isi nama → simpan | Pohon tersimpan dengan koordinat GPS | | |
| BB-E07 | **Nama pohon tidak tertutup** | Fokus ke kolom Nama pohon | Kolom naik ke atas keyboard, tetap terlihat saat mengetik | | |
| BB-E08 | Nama pohon kosong | Simpan tanpa nama | Ditolak, pesan tepat di bawah kolom (bukan di bawah layar) | | |
| BB-E09 | Ubah lokasi | Edit pohon → ubah koordinat → Simpan | Koordinat berubah dan tampil di daftar | | |
| BB-E10 | Lokasi saya | Tekan "Tampilkan lokasi saya (opsional)" | Titik biru muncul + info ketidakpastian GPS (meter) | | |
| BB-E11 | Hapus pohon | Hapus pohon → konfirmasi | Pohon hilang dari peta dan daftar | | |
| BB-E12 | Izin GPS ditolak | Tolak izin lokasi | Pesan jelas bahwa izin lokasi diperlukan; app tidak crash | | |
| BB-E13 | **Tambah pohon setelah gagal** | Tandai lokasi dengan nama yang sudah ada (gagal) → ganti nama lain → tekan lagi | Penandaan **berhasil** dengan nama baru; tidak mengulang error nama lama | | |
| BB-E14 | Nama pohon sama (huruf besar/kecil) | Buat "POHON 1" lalu "pohon 1" | Ditolak dengan pesan nama sudah dipakai | | |
| BB-E15 | Simpan ulang tanpa ubah | Tekan simpan dua kali pada pohon yang sama | Tidak membuat pohon kedua; data tetap satu | | |
| BB-E16 | **Tombol tidak tertutup navigasi HP** | Buka detail scan, scroll ke bawah | Tombol "Tandai lokasi pohon" **bisa ditekan**, tidak tertutup tombol sistem | | |

## F. Progress Tracking (FR-23, FR-24)

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-F01 | Timeline 1 foto | Buka "Lihat progress pohon" pada pohon ber-1 scan | "Belum ada progress. Foto ulang pohon untuk memantau…" | | |
| BB-F02 | Foto ulang | Timeline → Foto ulang pohon → scan | Scan baru masuk timeline, urut kronologis | | |
| BB-F03 | Label perubahan | Setelah 2 scan dengan status berbeda | Muncul badge Membaik / Tetap / Memburuk | | |
| BB-F04 | Urutan | Tekan Terbaru dahulu | Urutan berbalik, data tetap benar | | |
| BB-F05 | **Navigasi tidak looping** | Detail scan → Lihat progress pohon → Lihat detail scan → Lihat progress pohon | **Kembali ke layar yang sama**, tidak menumpuk. Tekan Back sekali → keluar ke layar sebelumnya, **bukan** menyusuri rantai panjang | | |
| BB-F06 | Muat lebih banyak | Timeline dengan > 20 foto → Muat lebih banyak | Foto tambahan ditambahkan di bawah, tanpa duplikat | | |
| BB-F07 | Perbandingan foto | Layar foto ulang | Foto sebelumnya (acuan) dan foto baru tampil berdampingan | | |

## G. Dashboard (FR-25)

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-G01 | Ringkasan tampil | Buka Home dengan koneksi | Total Scan, Belum ditentukan, dan grafik terisi (bukan strip "—") | | |
| BB-G02 | **Tidak loading terus** | Buka Home, tunggu 5 detik | Loading selesai; kuota & ringkasan terisi. **Tidak** berputar terus | | |
| BB-G03 | Angka benar | Bandingkan Total Scan dengan jumlah di Riwayat | Sama | | |
| BB-G04 | Akun baru | Login akun tanpa scan | Total Scan 0, pesan "Belum ada scan pada periode ini" | | |
| BB-G05 | Kartu upgrade | Login akun gratis, buka Home | Kartu hijau "Buka semua fitur dengan PRO" terlihat jelas | | |
| BB-G06 | Badge bisa diklik | Ketuk badge "Paket Gratis · Upgrade" | Masuk ke halaman paket PRO | | |
| BB-G07 | Kartu upgrade bisa diklik | Ketuk kartu hijau PRO | Masuk ke halaman paket PRO | | |
| BB-G08 | Badge PRO | Login akun PRO | Badge "Paket PRO"; kartu upgrade **tidak** muncul | | |

## H. Laporan PDF (FR-26)

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-H01 | Gate PRO | Akun gratis → Riwayat → Ekspor Laporan PDF | Ditolak / diarahkan ke paket PRO | | |
| BB-H02 | Ekspor sukses | Akun PRO dengan data → pilih rentang → ekspor | PDF terunduh/terbuka berisi scan dalam rentang | | |
| BB-H03 | Rentang kosong | Pilih rentang tanpa scan | Pesan "laporan kosong", bukan file rusak | | |
| BB-H04 | Rentang terbalik | Tanggal mulai > akhir | Ditolak sebelum mengirim permintaan | | |
| BB-H05 | Tanggal di kalender | Buka pemilih tanggal di laporan | Kalender 7 kolom, tanggal bisa diklik | | |

## I. Langganan dan Pembayaran (FR-16, FR-17)

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-I01 | Daftar paket | Buka halaman PRO | 4 paket: 1 bln Rp25.000, 3 bln Rp65.000, 6 bln Rp120.000, 1 thn Rp220.000 | | |
| BB-I02 | Pilih paket lain | Pilih paket 3 bulan | Sorotan pindah ke kartu 3 bulan, harga tombol ikut berubah | | |
| BB-I03 | Bayar sukses (VA) | Bayar → pilih Virtual Account → bayar di simulator Midtrans → kembali | Status jadi **Pembayaran berhasil**, badge PRO aktif **tanpa** logout | | |
| BB-I04 | Kembali ke aplikasi | Setelah halaman Midtrans selesai, tekan tombol kembali | Kembali ke app otomatis (bukan tertahan di browser) | | |
| BB-I05 | Status tidak otomatis | Tutup halaman bayar sebelum membayar | Ada tombol "Periksa status"; status tetap Menunggu pembayaran | | |
| BB-I06 | Batalkan transaksi | Kartu transaksi pending → Batalkan transaksi | Status jadi Dibatalkan, **tanpa** error "belum dapat diverifikasi" | | |
| BB-I07 | Bayar paket lain setelah batal | Setelah membatalkan, pilih paket berbeda → Bayar | Pembayaran baru **berhasil dibuat** (tidak terblokir transaksi lama) | | |
| BB-I08 | Transaksi macet | Ada transaksi `checkout_uncertain` | Tombol bayar nonaktif dengan pesan jelas + tombol "Batalkan transaksi yang macet" | | |
| BB-I09 | Riwayat pembelian | Buka bagian riwayat pembelian | Semua transaksi tampil dengan status, tanggal, jumlah, ID | | |
| BB-I10 | PRO langsung sinkron (FR-17) | Minta operator memberi PRO, lalu buka Home | Badge berubah jadi PRO **tanpa** logout/login | | |
| BB-I11 | Perpanjangan | Akun PRO beli paket lagi | Masa aktif ditambahkan dari tanggal berakhir, bukan dari hari ini | | |
| BB-I12 | Sandbox saja | Buka halaman bayar | Host tetap `app.sandbox.midtrans.com` | | |

## J. Mode Offline dan Sinkronisasi (FR-14, FR-18, FR-27 … FR-30)

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-J01 | Banner offline | Matikan Wi-Fi + data, buka app | Banner "Anda sedang offline" muncul | | |
| BB-J02 | Riwayat dari cache | Offline → buka Riwayat | Data terakhir tampil + keterangan waktu cache | | |
| BB-J03 | Scan offline | Offline → lakukan scan | Tersimpan di perangkat, pesan "akan disinkronkan otomatis" | | |
| BB-J04 | Status belum tersinkron | Setelah scan offline, buka Riwayat | Kartu kuning "1 pemeriksaan belum tersinkron" + status Data/Foto | | |
| BB-J05 | Sinkron otomatis | Nyalakan internet, buka Riwayat | Item tersinkron, kartu kuning hilang, scan muncul di server | | |
| BB-J06 | Retry manual | Saat offline, tekan "Coba Lagi" | Gagal dengan pesan jelas, item **tidak** hilang | | |
| BB-J07 | PRO offline (FR-18) | Login PRO, matikan internet, buka fitur PRO | Fitur PRO tetap bisa dibuka selama < 7 hari sejak verifikasi | | |
| BB-J08 | PRO offline kedaluwarsa | Ubah tanggal HP mundur/maju jauh, offline | Akses PRO offline **dinonaktifkan**, diminta verifikasi ulang | | |
| BB-J09 | Kuota offline | Offline, scan 5 kali, coba ke-6 | Ditolak berdasarkan catatan lokal | | |
| BB-J10 | Isolasi antar akun | Offline → logout → login akun lain | Riwayat akun pertama **tidak** terlihat di akun kedua | | |
| BB-J11 | Tidak terkunci permanen | Putuskan internet 1 kali, lalu sambungkan lagi | Aplikasi pulih normal; **tidak** terjebak mode offline sampai logout | | |

## K. Pengaturan Foto (FR-19)

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-K01 | Buka pengaturan | Profil → Foto di perangkat | Judul "Foto di Perangkat" + blok penjelasan "Kapan ini berguna?" | | |
| BB-K02 | Pilih kebijakan | Pilih "Hapus otomatis setelah unggah" → Simpan | Tersimpan, muncul konfirmasi | | |
| BB-K03 | Foto terhapus | Scan dengan kebijakan hapus otomatis | Foto lokal terhapus **setelah** server konfirmasi; foto di server tetap ada | | |
| BB-K04 | Simpan selalu | Pilih "Selalu simpan" → scan | Foto tetap ada di perangkat | | |
| BB-K05 | Batal | Ubah pilihan lalu tekan Batal | Perubahan tidak tersimpan | | |

## L. Antarmuka dan Regresi (perbaikan terakhir)

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-L01 | **Tab bar tidak menabrak** | Lihat bar bawah di HP dengan tombol navigasi | Label & ikon **tidak** tertutup tombol sistem | | |
| BB-L02 | Tombol Scan bulat | Amati tombol tengah | Lingkaran hijau **penuh** (tidak terpotong dua warna) | | |
| BB-L03 | Animasi tab | Ketuk tab Home → Riwayat → Peta | Ikon aktif membesar dengan pantulan halus (spring) | | |
| BB-L04 | Efek tekan Scan | Tekan dan tahan tombol Scan | Tombol mengecil lalu kembali saat dilepas | | |
| BB-L05 | Ikon Peta | Amati tab Peta | Ikon **pin lokasi**, bukan gembok | | |
| BB-L06 | Peta bisa dipakai di Expo Go | Jalankan lewat Expo Go | Peta OpenStreetMap tetap tampil (bukan "Peta belum tersedia") | | |
| BB-L07 | Keyboard login | Buka Login, fokus password | Kartu bisa di-scroll, tombol Masuk terjangkau | | |
| BB-L08 | Keyboard register | Buka Register, fokus kolom terakhir | Kolom konfirmasi terlihat, tidak tertutup keyboard | | |
| BB-L09 | Teks layar scan | Buka layar Scan | Tidak ada kalimat "percobaan"/"simulasi"/"prototipe" | | |
| BB-L10 | Teks tidak berlebihan | Buka layar Scan | Petunjuk singkat (1 blok), bukan paragraf panjang | | |
| BB-L11 | Rotasi/orientasi | Putar HP ke landscape lalu kembali | Layout tetap terbaca, tidak ada elemen terpotong | | |
| BB-L12 | Aplikasi di latar belakang | Minimalkan app 1 menit lalu buka lagi | Sesi tetap, data tidak hilang | | |

## M. Keamanan dan Batasan

| ID | Skenario | Langkah | Diharapkan | Hasil | Kesimpulan |
|---|---|---|---|---|---|
| BB-M01 | Akses tanpa login | Hapus data app, buka langsung tab Peta/Riwayat | Dialihkan ke login | | |
| BB-M02 | Foto besar (>10 MB) | Pilih foto sangat besar | Ditolak dengan pesan ukuran maksimal 10 MB | | |
| BB-M03 | Pesan error tanpa detail teknis | Picu berbagai error | Pesan Bahasa Indonesia; **tidak** ada stack trace/nama tabel/nilai token | | |
| BB-M04 | Admin console tanpa token | Buka `/v1/admin` tanpa `X-Admin-Token` | 401; dengan token salah tetap 401 | | |
| BB-M05 | Token admin kosong | Set `ADMIN_TOKEN` kosong di server | Seluruh route admin balas **404** (tidak bisa ditebak) | | |
| BB-M06 | Akses data akun lain | (uji API) minta scan milik user lain | 404, bukan data orang lain | | |
| BB-M07 | Webhook tanda tangan salah | Kirim webhook dengan signature salah | 401 INVALID_SIGNATURE, tidak ada perubahan status | | |

---

## Ringkasan hasil

| Modul | Jumlah kasus | Sesuai | Tidak sesuai |
|---|---|---|---|
| A. Autentikasi & Akun | 17 | | |
| B. Pemindaian & Klasifikasi | 14 | | |
| C. Kuota | 7 | | |
| D. Riwayat | 12 | | |
| E. Pohon & Peta | 16 | | |
| F. Progress Tracking | 7 | | |
| G. Dashboard | 8 | | |
| H. Laporan PDF | 5 | | |
| I. Langganan & Pembayaran | 12 | | |
| J. Offline & Sinkronisasi | 11 | | |
| K. Pengaturan Foto | 5 | | |
| L. Antarmuka & Regresi | 12 | | |
| M. Keamanan & Batasan | 7 | | |
| **Total** | **128** | | |

## Catatan pengujian

Isi bagian ini untuk setiap temuan:

| Tanggal | ID kasus | Kondisi | Perilaku aktual | Perkiraan penyebab |
|---|---|---|---|---|
| | | | | |
