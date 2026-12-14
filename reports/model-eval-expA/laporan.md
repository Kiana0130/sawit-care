# Evaluasi Model Sawit Care

Dibuat: 2026-12-14T19:17:54.546594+00:00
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
| Fusarium_Wilt | 81.2% | 86.7% | 0.839 | 30 |
| Leaf_Spot | 100.0% | 100.0% | 1.000 | 18 |
| Magnesium_Deficiency | 79.2% | 76.0% | 0.776 | 25 |
| Manganese_Deficiency | 100.0% | 88.9% | 0.941 | 27 |
| Potassium_Deficiency | 75.0% | 75.0% | 0.750 | 24 |
| Rachis_Blight | 80.0% | 94.1% | 0.865 | 17 |
| SEHAT | 100.0% | 96.0% | 0.980 | 25 |

**Macro F1: 0.879** · Akurasi: 87.3%

NFR-16 (macro F1 >= 0.80): **LULUS**

### Confusion matrix (baris = asli, kolom = tebakan)

| asli \ tebak | Fusarium_Wilt | Leaf_Spot | Magnesium_Deficiency | Manganese_Deficiency | Potassium_Deficiency | Rachis_Blight | SEHAT |
|---|---|---|---|---|---|---|---|
| **Fusarium_Wilt** | 26 | 0 | 2 | 0 | 0 | 2 | 0 |
| **Leaf_Spot** | 0 | 18 | 0 | 0 | 0 | 0 | 0 |
| **Magnesium_Deficiency** | 4 | 0 | 19 | 0 | 2 | 0 | 0 |
| **Manganese_Deficiency** | 0 | 0 | 0 | 24 | 2 | 1 | 0 |
| **Potassium_Deficiency** | 2 | 0 | 3 | 0 | 18 | 1 | 0 |
| **Rachis_Blight** | 0 | 0 | 0 | 0 | 1 | 16 | 0 |
| **SEHAT** | 0 | 0 | 0 | 0 | 1 | 0 | 24 |

## Tampilan produksi (ambang 75%)

Hanya prediksi >= ambang 75% yang disimpan server; sisanya 'belum dapat ditentukan'.

- Scan yang mendapat hasil: **128/166** (coverage 77.1%)
- Sisanya tampil sebagai "Belum Dapat Ditentukan"
- Macro F1 pada yang tercakup: **0.944**

## Kesimpulan

- Model 1 menolak 1 foto daun asli (0.6%). Foto-foto ini tidak pernah sampai ke klasifikasi.
- Hanya 77.1% scan yang mencapai ambang 75%; sisanya tampil "Belum Dapat Ditentukan". Menurunkan ambang akan menaikkan cakupan tetapi memperbesar risiko salah diagnosis.
