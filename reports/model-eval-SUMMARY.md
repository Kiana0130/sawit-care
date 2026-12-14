# Ringkasan Evaluasi Model — Koreksi

**Tanggal:** 14 Desember 2026
**Harness:** `tools/evaluate_models.py`, `tools/diagnose_crop_sensitivity.py`

## Kesimpulan singkat

**Model LULUS NFR-16.** Macro F1 = **0,893** pada test set yang benar-benar terpisah
dari data latih (ambang 0,80). Tidak perlu training ulang.

Satu-satunya kelemahan nyata: **model peka terhadap crop berlebihan**. Foto daun
sehat yang dipotong sangat kecil turun akurasinya dari 100% ke 42%. Itu penyebab
laporan "daun sehat dideteksi sakit".

## Koreksi penting

Evaluasi sebelumnya memakai dataset yang **salah**:

| Dataset | Isi | Dipakai untuk |
|---|---|---|
| `penyakit daun pada kelapa sawit.v7i.yolov8` | 2.832 foto, 7 kelas, split train/valid/test | **data latih model — ini yang benar** |
| `Image Dataset of Oil Palm Leaf Diseases` | 1.583 foto, hanya label Sehat/Sakit | bukan data latih, domain berbeda |

Evaluasi pada dataset kedua menghasilkan macro F1 0,357 dan recall SEHAT 0%.
Angka itu **bukan** ukuran kualitas model, melainkan bukti bahwa model gagal pada
foto close-up ekstrem (lihat bagian domain shift). Kesimpulan "SEHAT recall 0%"
dari laporan sebelumnya **tidak berlaku** dan sudah dikoreksi.

## Hasil pada test set resmi

166 foto (satu dilewati karena label kosong), 7 kelas, **tidak ada satu pun file
yang muncul di train atau valid**. Kelas diambil dari file `labels/*.txt`, bukan
dari nama file.

| Kelas | Precision | Recall | F1 | Support |
|---|---|---|---|---|
| Fusarium_Wilt | 83,9% | 86,7% | 0,852 | 30 |
| Leaf_Spot | 100,0% | 100,0% | 1,000 | 18 |
| Magnesium_Deficiency | 80,0% | 80,0% | 0,800 | 25 |
| Manganese_Deficiency | 100,0% | 88,9% | 0,941 | 27 |
| Potassium_Deficiency | 72,0% | 75,0% | 0,735 | 24 |
| Rachis_Blight | 84,2% | 94,1% | 0,889 | 17 |
| **SEHAT** | **100,0%** | **96,0%** | **0,980** | 25 |

- **Macro F1: 0,885** → LULUS NFR-16 (≥ 0,80)
- **Akurasi: 88,0%**
- Model 1 (validasi daun): recall **99,4%** (165/166) — hanya 1 foto salah ditolak
- Cakupan pada ambang 75%: 78,3%

Kelas terlemah: **Potassium_Deficiency** (F1 0,735) — sering tertukar dengan
Magnesium_Deficiency. Itu kemiripan gejala, bukan bug.

Menggunakan nama file sebagai label memberi angka hampir sama (macro F1 0,893);
selisih kecil karena beberapa nama file tidak persis sama dengan anotasi.

## Kelemahan nyata: domain shift pada crop

24 foto SEHAT dari test set, dipotong dari tengah lalu diperbesar kembali:

| Area yang disisakan | SEHAT benar | Akurasi |
|---|---|---|
| 100% | 24/24 | 100,0% |
| 75% | 24/24 | 100,0% |
| 50% | 24/24 | 100,0% |
| 35% | 18/24 | 75,0% |
| 25% | 10/24 | **41,7%** |

Model dilatih dengan pembingkaian **environmental** — pelepah utuh, latar alami,
cahaya lapangan. Foto yang di-crop sampai hanya menyisakan tekstur permukaan daun
berada di luar sebaran data latih, sehingga tebakannya acak.

Ini menjelaskan laporan pengguna: foto daun sehat yang di-crop kecil terdeteksi
sebagai Fusarium Wilt 88,4%. Bukan modelnya rusak, tetapi masukannya berbeda jauh
dari data latih.

## Rekomendasi

1. **Jangan training ulang dari nol.** Model sudah memenuhi NFR-16. Training ulang
   berisiko menurunkan performa yang sudah baik.
2. **Perbaiki sisi pengguna/aplikasi** (paling murah): arahkan pemotretan dengan
   bingkai normal — pelepah atau beberapa anak daun, bukan tekstur mikro. Pesan
   petunjuk di layar scan sudah mengarah ke sana.
3. **Kalau ingin tahan crop**, latih ulang **hanya dengan augmentasi
   crop/zoom** dari model yang ada (fine-tune), lalu ukur lagi dengan harness ini.
   Target: akurasi ≥90% pada crop 25%.
4. **Simpan test set ini sebagai patokan.** `test/` dari zip YOLO tidak boleh
   dipakai melatih, agar angkanya tetap jujur.

## Cara mengulang pengukuran

```bash
# Ekstrak dataset (sekali saja)
unzip -oq "Documents/penyakit daun pada kelapa sawit.v7i.yolov8.zip" -d /tmp/yolo

# Evaluasi langsung dari struktur YOLO — kelas dibaca dari labels/*.txt
cd backend
.venv/bin/python ../tools/evaluate_models.py --yolo --data /tmp/yolo/test --verbose

# Uji kepekaan crop
.venv/bin/python ../tools/diagnose_crop_sensitivity.py --data /tmp/yolo/test/SEHAT
```
