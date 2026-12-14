# Evaluasi Model Sawit Care

Dibuat: 2026-12-13T18:03:17.404068+00:00
Model 1: `models-model1.tflite` · Model 2: `models-model2.tflite`

Foto daun berlabel: **1583** · Foto bukan daun: **0**

Sebaran per kelas:

| Kelas | Jumlah |
|---|---|
| SAKIT | 899 |
| SEHAT | 684 |

## Model 1 — validasi daun sawit

- Foto daun diterima: **1414/1583** (recall 89.3%)
- Foto daun **salah ditolak**: **169** — ini scan yang hilang sebelum sempat diklasifikasi
- Folder `bukan_daun` tidak ada, jadi specificity tidak dapat dihitung

## Model 2 — klasifikasi kondisi

> **Dataset ini hanya berlabel Sehat/Sakit**, jadi angka di bawah adalah
> evaluasi biner (sehat vs sakit), bukan macro F1 7 kelas seperti NFR-16.

| Kelas | Precision | Recall | F1 | Support |
|---|---|---|---|---|
| SEHAT | 0.0% | 0.0% | 0.000 | 684 |
| SAKIT | 56.2% | 97.7% | 0.714 | 899 |

**Macro F1 (biner): 0.357** · Akurasi: 55.5%

Confusion matrix biner (baris = asli, kolom = tebakan):

| asli \ tebak | SEHAT | SAKIT |
|---|---|---|
| **SEHAT** | 0 | 684 |
| **SAKIT** | 21 | 878 |

Kelas yang dipilih model saat foto sebenarnya **sakit**:

| Kelas tertebak | Jumlah |
|---|---|
| Manganese_Deficiency | 564 |
| Rachis_Blight | 131 |
| Magnesium_Deficiency | 87 |
| Potassium_Deficiency | 59 |
| Fusarium_Wilt | 31 |
| SEHAT | 21 |
| Leaf_Spot | 6 |

## Tampilan produksi (ambang 75%)

Hanya prediksi >= ambang 75% yang disimpan server; sisanya 'belum dapat ditentukan'.

- Scan yang mendapat hasil: **738/1583** (coverage 46.6%)
- Sisanya tampil sebagai "Belum Dapat Ditentukan"
- Macro F1 biner pada yang tercakup: **0.389**

## Kesimpulan

- **Kelas SEHAT tidak pernah ditebak sama sekali.** Dari 684 foto sehat, tidak satu pun dikenali sebagai sehat. Inilah sebabnya daun sehat tampil sebagai penyakit.
- Macro F1 biner 0.357 di bawah ambang NFR-16 (0.80).
- Model 1 menolak 169 foto daun asli (10.7%). Foto-foto ini tidak pernah sampai ke klasifikasi.
- Hanya 46.6% scan yang mencapai ambang 75%; sisanya tampil "Belum Dapat Ditentukan". Menurunkan ambang akan menaikkan cakupan tetapi memperbesar risiko salah diagnosis.
