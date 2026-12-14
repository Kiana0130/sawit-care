# Evaluasi Model Sawit Care

Dibuat: 2026-12-14T01:59:18.047405+00:00
Model 1: `models-model1.tflite` · Model 2: `models-model2.tflite`

Foto daun berlabel: **166** · Foto bukan daun: **0**

Sebaran per kelas:

| Kelas | Jumlah |
|---|---|
| Fusarium_Wilt | 30 |
| Magnesium_Deficiency | 25 |
| Manganese_Deficiency | 27 |
| Potassium_Deficiency | 24 |
| SEHAT | 25 |
| Rachis_Blight | 17 |
| Leaf_Spot | 18 |

## Model 1 — validasi daun sawit

- Foto daun diterima: **165/166** (recall 99.4%)
- Foto daun **salah ditolak**: **1** — ini scan yang hilang sebelum sempat diklasifikasi
- Folder `bukan_daun` tidak ada, jadi specificity tidak dapat dihitung

## Model 2 — klasifikasi kondisi

| Kelas | Precision | Recall | F1 | Support |
|---|---|---|---|---|
| Fusarium_Wilt | 83.9% | 86.7% | 0.852 | 30 |
| Leaf_Spot | 100.0% | 100.0% | 1.000 | 18 |
| Magnesium_Deficiency | 80.0% | 80.0% | 0.800 | 25 |
| Manganese_Deficiency | 100.0% | 88.9% | 0.941 | 27 |
| Potassium_Deficiency | 72.0% | 75.0% | 0.735 | 24 |
| Rachis_Blight | 84.2% | 94.1% | 0.889 | 17 |
| SEHAT | 100.0% | 96.0% | 0.980 | 25 |

**Macro F1: 0.885** · Akurasi: 88.0%

NFR-16 (macro F1 >= 0.80): **LULUS**

### Confusion matrix (baris = asli, kolom = tebakan)

| asli \ tebak | Fusarium_Wilt | Leaf_Spot | Magnesium_Deficiency | Manganese_Deficiency | Potassium_Deficiency | Rachis_Blight | SEHAT |
|---|---|---|---|---|---|---|---|
| **Fusarium_Wilt** | 26 | 0 | 2 | 0 | 1 | 1 | 0 |
| **Leaf_Spot** | 0 | 18 | 0 | 0 | 0 | 0 | 0 |
| **Magnesium_Deficiency** | 3 | 0 | 20 | 0 | 2 | 0 | 0 |
| **Manganese_Deficiency** | 0 | 0 | 0 | 24 | 2 | 1 | 0 |
| **Potassium_Deficiency** | 2 | 0 | 3 | 0 | 18 | 1 | 0 |
| **Rachis_Blight** | 0 | 0 | 0 | 0 | 1 | 16 | 0 |
| **SEHAT** | 0 | 0 | 0 | 0 | 1 | 0 | 24 |

## Tampilan produksi (ambang 75%)

Hanya prediksi >= ambang 75% yang disimpan server; sisanya 'belum dapat ditentukan'.

- Scan yang mendapat hasil: **130/166** (coverage 78.3%)
- Sisanya tampil sebagai "Belum Dapat Ditentukan"
- Macro F1 pada yang tercakup: **0.945**

## Kesimpulan

- Model 1 menolak 1 foto daun asli (0.6%). Foto-foto ini tidak pernah sampai ke klasifikasi.
- Hanya 78.3% scan yang mencapai ambang 75%; sisanya tampil "Belum Dapat Ditentukan". Menurunkan ambang akan menaikkan cakupan tetapi memperbesar risiko salah diagnosis.
