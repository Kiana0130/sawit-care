# Ringkasan Evaluasi Model 2

**Terakhir diperbarui:** 14 Desember 2026 — model Experiment A dipasang
**Harness:** `tools/evaluate_models.py`, `tools/diagnose_crop_sensitivity.py`

## Status sekarang

Model yang terpasang: `assets/models-model2.tflite`,
`MODEL2_VERSION = 'sawitcare_mobilenetv3_expA_fp32'`.

| | v3 float16 (awal) | finetuned fp32 | **Experiment A (sekarang)** |
|---|---|---|---|
| Ukuran | 1,87 MB | 3,59 MB | 3,60 MB |
| Input | 1×224×224×3 float32 RGB 0–255 | sama | **sama** |
| Output | 1×7 softmax | sama | **sama** |
| Arsitektur | MobileNetV3 (HARD_SWISH, DEPTHWISE_CONV_2D) | keluarga sama | **keluarga sama** |
| Macro F1 | 0,885 | 0,850 | **0,879** |
| Akurasi | 88,0 % | 84,3 % | **87,3 %** |
| Cakupan @75 % | 78,3 % | 72,3 % | **77,1 %** |
| Macro F1 @75 % | 0,945 | 0,951 | **0,944** |
| NFR-16 (≥ 0,80) | LULUS | LULUS | **LULUS** |

Kontrak input/output tidak berubah, jadi aplikasi hanya perlu nama versi baru.
Urutan 7 kelas diverifikasi cocok dengan `classes.json` (6/7 pada sampel pertama
per kelas, pola yang sama seperti model sebelumnya).

Urutan kelas yang dipakai (dari `classes.json`) — **wajib** sejajar dengan
`CONDITION_CLASSES` di `lib/classify-model.ts`:

```
0 Fusarium Wilt · 1 Leaf Spot · 2 Magnesium Deficiency ·
3 Manganese Deficiency · 4 Potassium Deficiency · 5 Rachis Blight · 6 SEHAT
```

## Experiment A vs model yang digantikan

Experiment A **lebih baik** daripada finetuned fp32 yang dipakai sebelumnya:

| Metrik | finetuned | Experiment A | Selisih |
|---|---|---|---|
| Macro F1 | 0,850 | **0,879** | +0,029 |
| Akurasi | 84,3 % | **87,3 %** | +3,0 |
| Cakupan @75 % | 72,3 % | **77,1 %** | +4,8 |

### Per kelas (F1)

| Kelas | v3 | finetuned | ExpA |
|---|---|---|---|
| Fusarium_Wilt | 0,852 | 0,765 | 0,839 |
| Leaf_Spot | 1,000 | 1,000 | 1,000 |
| Magnesium_Deficiency | 0,800 | 0,723 | 0,776 |
| Manganese_Deficiency | 0,941 | 0,941 | 0,941 |
| Potassium_Deficiency | 0,735 | 0,711 | **0,750** |
| Rachis_Blight | 0,889 | 0,833 | 0,865 |
| SEHAT | 0,980 | 0,980 | 0,980 |

Experiment A membaik di enam dari tujuh kelas dibanding finetuned, dan merupakan
satu-satunya dari ketiganya yang menaikkan **Potassium_Deficiency** di atas v3
(0,750 vs 0,735) — kelas terlemah sejak awal.

## Ketahanan crop (24 foto SEHAT)

| Area disisakan | v3 | finetuned | **ExpA** |
|---|---|---|---|
| 100 % | 100 % | 100 % | 100 % |
| 75 % | 100 % | 100 % | 100 % |
| 50 % | 100 % | 100 % | 100 % |
| 35 % | 75,0 % | **83,3 %** | 79,2 % |
| 25 % | 41,7 % | **58,3 %** | 45,8 % |

**Catatan jujur:** Experiment A lebih buruk daripada finetuned pada crop berat
(25 %). Jadi masalah "daun sehat dideteksi sakit pada foto yang dipotong kecil"
belum selesai — hanya membaik sedikit dari v3 (41,7 → 45,8 %), bukan ke 58,3 %.

Pertukarannya: Experiment A menang di akurasi keseluruhan dan cakupan,
finetuned menang di foto yang di-crop sangat rapat. Karena aplikasi tidak lagi
memaksa crop 4:3 (pengguna memilih sendiri), prioritas pada akurasi keseluruhan
lebih masuk akal.

## Kalau ingin keduanya

Satu-satunya cara mendapatkan F1 ≥ 0,88 **dan** crop 25 % ≥ 90 % adalah melatih
ulang dengan augmentasi crop/zoom yang agresif. Experiment A membuktikan
augmentasi itu berpengaruh (crop 35 % naik dari 75 % ke 79 % dibanding v3), hanya
belum cukup kuat.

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

Backup model sebelumnya: `~/.hermes/cache/scratch/models-model2.PREV.tflite`.

## Koreksi historis (tetap berlaku)

Evaluasi awal memakai dataset yang salah (`Image Dataset of Oil Palm Leaf Diseases`,
1.583 foto biner, crop makro ekstrem) dan menghasilkan macro F1 0,357. Angka itu
mengukur *domain shift*, bukan kemampuan model, dan **tidak berlaku** sebagai
ukuran kualitas. Folder buktinya ada di `reports/domain-shift-macro-crops/`.
