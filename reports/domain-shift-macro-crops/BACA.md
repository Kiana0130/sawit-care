# PENTING: ini bukan ukuran kualitas model

Laporan di folder ini dihasilkan dari dataset **`Image Dataset of Oil Palm Leaf
Diseases`** (684 sehat + 899 sakit), yang **bukan** data latih model.

Semua fotonya berupa crop makro ekstrem (hanya tekstur permukaan daun), sedangkan
model dilatih dengan pembingkaian environmental. Karena itu angka rendah di sini
mengukur **domain shift**, bukan kemampuan model.

Angka yang berlaku untuk NFR-16 ada di `../model-eval-SUMMARY.md`
(macro F1 0,885 pada test set resmi).

Folder ini disimpan sebagai bukti bahwa model gagal pada foto close-up ekstrem —
lihat juga `tools/diagnose_crop_sensitivity.py`.
