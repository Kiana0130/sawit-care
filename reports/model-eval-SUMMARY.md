# Ringkasan Evaluasi Model 2

**Terakhir diperbarui:** 14 Desember 2026 — setelah penggantian Model 2
**Harness:** `tools/evaluate_models.py`, `tools/diagnose_crop_sensitivity.py`

## Status sekarang

| | Model lama (v3) | **Model baru (finetuned fp32)** |
|---|---|---|
| File | `sawitcare_mobilenetv3small_v3_float16` | `sawitcare_mobilenetv3_finetuned_fp32` |
| Ukuran | 1,87 MB | 3,59 MB |
| Input | 1×224×224×3 float32 RGB 0–255 | **sama** |
| Output | 1×7 softmax | **sama** |
| Arsitektur | MobileNetV3 (HARD_SWISH, DEPTHWISE_CONV_2D) | **keluarga sama** |
| Macro F1 | 0,885 | **0,850** |
| Akurasi | 88,0 % | **84,3 %** |
| Cakupan @75 % | 78,3 % | **72,3 %** |
| NFR-16 (≥ 0,80) | LULUS | **LULUS** |

Kontrak input/output identik, jadi aplikasi tidak perlu diubah selain nama versi.
Urutan 7 kelas sudah diverifikasi cocok (6/7 pada sampel pertama per kelas).

## Trade-off yang harus diputuskan

Model baru **bukan** peningkatan menyeluruh. Ia menukar akurasi keseluruhan dengan
ketahanan terhadap crop.

### Akurasi keseluruhan (test set 166 foto) — model baru lebih rendah

| Kelas | F1 lama | F1 baru | Selisih |
|---|---|---|---|
| Fusarium_Wilt | 0,852 | 0,765 | **−0,088** |
| Leaf_Spot | 1,000 | 1,000 | 0 |
| Magnesium_Deficiency | 0,800 | 0,723 | **−0,077** |
| Manganese_Deficiency | 0,941 | 0,941 | 0 |
| Potassium_Deficiency | 0,735 | 0,711 | −0,024 |
| Rachis_Blight | 0,889 | 0,833 | **−0,056** |
| SEHAT | 0,980 | 0,980 | 0 |

Lima dari tujuh kelas tidak membaik; empat di antaranya justru turun.

### Ketahanan crop (24 foto SEHAT) — model baru lebih baik

| Area disisakan | Lama | Baru | Selisih |
|---|---|---|---|
| 100 % | 100 % | 100 % | 0 |
| 75 % | 100 % | 100 % | 0 |
| 50 % | 100 % | 100 % | 0 |
| 35 % | 75,0 % | **83,3 %** | +8,3 |
| 25 % | 41,7 % | **58,3 %** | **+16,6** |

Ini kelemahan yang Anda laporkan sejak awal ("daun sehat dideteksi sakit" pada
foto yang di-crop kecil). Model baru memperbaikinya, tapi belum menyelesaikannya:
pada crop 25 % masih 58,3 %, bukan ≥ 90 %.

### Efek samping pada produk

Cakupan @75 % turun dari 78,3 % ke 72,3 %. Artinya **lebih banyak scan berakhir
"Belum Dapat Ditentukan"** — sekitar 6 dari 100 scan tambahan tidak lagi mendapat
vonis. Pengguna melihat lebih banyak hasil kosong.

## Rekomendasi

Kondisi sekarang: model baru sudah terpasang (`assets/models-model2.tflite`),
`MODEL2_VERSION = 'sawitcare_mobilenetv3_finetuned_fp32'`.

Pilih salah satu:

1. **Pertahankan model baru** kalau prioritasnya foto jarak dekat. Terima F1 0,850
   dan lebih banyak hasil "belum ditentukan".
2. **Kembalikan model lama** kalau prioritasnya akurasi keseluruhan dan cakupan.
   Backup ada di `~/.hermes/cache/scratch/models-model2.OLD.tflite`.
3. **Latih ulang dengan augmentasi crop/zoom** — cara mendapatkan keduanya:
   F1 tetap ≥ 0,88 sambil menaikkan akurasi crop 25 % ke ≥ 90 %. Ini yang
   sebenarnya dibutuhkan; model sekarang hanya menukar satu kelemahan dengan yang lain.

## Catatan metodologi

- Test set: `test/` dari `penyakit daun pada kelapa sawit.v7i.yolov8` — 166 foto,
  7 kelas, **tidak ada file yang muncul di train atau valid** (diverifikasi).
- Kelas dibaca dari `labels/*.txt`, bukan nama file.
- Preprocessing harness meniru aplikasi: resize 224×224 (tanpa jaga rasio),
  JPEG round-trip, RGB 0–255 float32.
- Ambang produksi 75 % (SRS 1.3.2), diterapkan server.
- Model 1 (validasi daun): recall 99,4 % (165/166), tidak berubah.

## Cara mengulang

```bash
cd backend
# Evaluasi penuh (7 kelas, macro F1, cakupan@75)
.venv/bin/python ../tools/evaluate_models.py --yolo --data /tmp/yolo/test

# Ketahanan crop per kelas
.venv/bin/python ../tools/diagnose_crop_sensitivity.py --data /tmp/yolo-test/SEHAT
```

## Koreksi historis (tetap berlaku)

Evaluasi awal memakai dataset yang salah (`Image Dataset of Oil Palm Leaf Diseases`,
1.583 foto biner, crop makro ekstrem) dan menghasilkan macro F1 0,357. Angka itu
mengukur *domain shift*, bukan kemampuan model, dan **tidak berlaku** sebagai
ukuran kualitas. Folder buktinya ada di `reports/domain-shift-macro-crops/`.
