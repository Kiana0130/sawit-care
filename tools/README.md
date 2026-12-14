# Harness Evaluasi Model

Mengukur Model 1 (validasi daun sawit) dan Model 2 (klasifikasi kondisi) terhadap
foto berlabel, lalu menulis laporan Markdown + JSON.

Ini prasyarat NFR-16 (macro F1 ≥ 0,80): tanpa angka, keputusan "perlu training
ulang" hanya menebak.

## Menjalankan

Gunakan venv backend karena butuh `ai_edge_litert`, `numpy`, dan `Pillow`:

```bash
cd backend
.venv/bin/python ../tools/evaluate_models.py --data /path/ke/dataset
```

Pilihan:

| Flag | Arti |
|---|---|
| `--data` | folder dataset (wajib) |
| `--yolo` | `--data` adalah folder split YOLO (`images/` + `labels/`); kelas dibaca dari label `.txt` |
| `--out` | folder laporan (default `reports/model-eval-<tanggal>`) |
| `--verbose` | tampilkan setiap foto beserta tebakannya |

Kode keluar `0` bila lulus NFR-16, `1` bila belum — berguna untuk CI.

Untuk dataset YOLO, tidak perlu menyusun folder manual:

```bash
.venv/bin/python ../tools/evaluate_models.py --yolo --data /tmp/yolo/test
```

Class id diambil dari `labels/*.txt` (format polygon maupun bounding box didukung;
hanya token pertama yang dibaca). Gambar dengan label kosong atau lebih dari satu
kelas dilewati dan dihitung di ringkasan.

## Susunan dataset

Satu subfolder per kelas, nama folder = label. Subfolder bersarang ikut dibaca
(mis. per karton).

**Mode 7 kelas** (paling lengkap, ini yang dipakai NFR-16):

```
dataset/
  SEHAT/
  Fusarium_Wilt/
  Leaf_Spot/
  Magnesium_Deficiency/
  Manganese_Deficiency/
  Potassium_Deficiency/
  Rachis_Blight/
  bukan_daun/        <- opsional, mengukur specificity Model 1
```

**Mode biner** (kalau hanya ada label sehat/sakit):

```
dataset/
  Sehat/
  Sakit/
```

Mode dideteksi otomatis dari nama folder.

## Yang dilaporkan

- **Model 1**: berapa foto daun asli yang diterima, berapa yang salah ditolak,
  dan specificity bila folder `bukan_daun` ada
- **Model 2**: precision/recall/F1 per kelas, macro F1, akurasi, confusion matrix
- **Tampilan produksi**: cakupan pada ambang 75% (berapa scan yang benar-benar
  mendapat hasil, bukan "Belum Dapat Ditentukan")
- **Kesimpulan**: kalimat otomatis dari angka, mis. bila recall kelas SEHAT nol

## Batasan yang perlu diketahui

1. **Data latih ≠ data uji.** Kalau dataset yang dievaluasi juga dipakai untuk
   melatih model, angkanya adalah akurasi data latih — terlalu optimistis. Untuk
   mengukur generalisasi, sisihkan foto yang belum pernah dilihat model.
2. **Praproses harus sama dengan aplikasi.** Harness meniru
   `lib/classify-model.ts`: resize tepat 224×224 tanpa menjaga rasio aspek,
   JPEG round-trip, RGB float32 0–255. Model menormalkan sendiri di dalam
   (op pertama = kali 1/127.5). Kalau praproses aplikasi berubah, ubah juga
   `load_pixels()`.
3. **Urutan kelas harus sama** dengan `CONDITION_CLASSES`. Output model bersifat
   posisional, jadi urutan berbeda = label tertukar semua. Ada test yang menjaga
   ini.

## Dataset yang tersedia saat ini

**Ini yang benar untuk mengukur kualitas model:**

`~/Documents/penyakit daun pada kelapa sawit.v7i.yolov8.zip` — 2.832 foto,
7 kelas, dengan split `train` / `valid` / `test` yang saling terpisah (sudah
diverifikasi tidak ada file yang sama). Urutan kelas di `data.yaml` **identik**
dengan `CONDITION_CLASSES` di aplikasi. Gunakan `test/` untuk evaluasi.

Hasil terbaru: macro F1 **0,893**, akurasi 88,6%, SEHAT 24/24 → LULUS NFR-16.
Lihat `reports/model-eval-SUMMARY.md`.

**Jangan dipakai sebagai ukuran kualitas model:**

`~/Documents/Image Dataset of Oil Palm Leaf Diseases` — 684 foto sehat dan 899
foto sakit, hanya berlabel biner, dan semuanya berupa crop makro ekstrem. Ini
domain berbeda dari data latih, jadi angka rendah di sana mengukur *domain shift*,
bukan kemampuan model. Folder `Dataset uji` di dalamnya juga bukan test set
terpisah: semua filenya ada di folder data utama.

## Uji kepekaan crop

`tools/diagnose_crop_sensitivity.py` mengukur berapa besar akurasi turun saat foto
dipotong. Berguna sebelum menyimpulkan "model rusak": kalau akurasi bertahan pada
crop sedang dan hanya jatuh pada crop ekstrem, masalahnya pembingkaian.

```bash
cd backend
.venv/bin/python ../tools/diagnose_crop_sensitivity.py --data /tmp/yolo-test/SEHAT
```

Hasil pada SEHAT: 100% (crop ≥50%), 75% (35%), 42% (25%).
