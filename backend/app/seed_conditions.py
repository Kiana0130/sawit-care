"""Seed the seven condition classes from SRS 1.3.1.

Idempotent: existing rows keep their hand-edited text; only missing codes are added.
Run: python -m app.seed_conditions
"""
import asyncio

from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models.entities import ConditionClass

# Text is a first draft for review by an agronomy reviewer. Codes must match the
# model output order in app/services/experimental_tflite.py exactly.
CONDITIONS = [
    {
        "code": "SEHAT",
        "name": "Sehat",
        "category": "sehat",
        "cause": "Tidak ditemukan indikasi penyakit atau defisiensi pada bagian daun yang difoto.",
        "symptoms": "Daun berwarna hijau merata, tidak ada bercak, klorosis, atau nekrosis yang menonjol.",
        "treatment": "Lanjutkan pemeliharaan rutin: pemupukan berimbang, pengendalian gulma, dan pemantauan berkala.",
    },
    {
        "code": "Fusarium_Wilt",
        "name": "Fusarium Wilt (Busuk Pangkal Batang)",
        "category": "penyakit",
        "cause": "Infeksi jamur Fusarium oxysporum f. sp. elaeidis melalui akar atau luka pada pangkal batang.",
        "symptoms": "Daun tua menguning lalu mengering, pelepah bagian bawah rebah, dan terdapat gejala cokelat pada berkas pembuluh pangkal batang.",
        "treatment": "Sanitasi alat dan lahan, buang dan musnahkan tanaman terinfeksi, perbaiki drainase, dan konsultasikan tindakan lanjutan dengan tenaga ahli.",
    },
    {
        "code": "Leaf_Spot",
        "name": "Leaf Spot (Bercak Daun)",
        "category": "penyakit",
        "cause": "Infeksi cendawan patogen daun, sering dipicu kelembapan tinggi dan sirkulasi udara yang buruk.",
        "symptoms": "Bercak bulat sampai lonjong berwarna cokelat dengan tepi lebih gelap, kadang dikelilingi halo kuning.",
        "treatment": "Pangkas daun terinfeksi, perbaiki sirkulasi udara dan drainase, serta konsultasikan penggunaan fungisida dengan tenaga ahli.",
    },
    {
        "code": "Rachis_Blight",
        "name": "Rachis Blight (Busuk Pelepah)",
        "category": "penyakit",
        "cause": "Infeksi cendawan pada pelepah dan rachis, umumnya pada kondisi lembap dan drainase buruk.",
        "symptoms": "Pelepah melemah dan membusuk, terdapat bercak memanjang pada rachis, dan daun mudah patah.",
        "treatment": "Buang pelepah terinfeksi, perbaiki drainase, hindari pelukaan saat panen, dan konsultasikan tindakan lanjutan dengan tenaga ahli.",
    },
    {
        "code": "Magnesium_Deficiency",
        "name": "Defisiensi Magnesium",
        "category": "kekurangan_nutrisi",
        "cause": "Kekurangan unsur hara magnesium, sering pada tanah masam atau setelah pemupukan kalium berlebihan.",
        "symptoms": "Daun tua menguning di antara tulang daun (klorosis interveinal) hingga tepi daun mengering.",
        "treatment": "Lakukan uji tanah dan daun, lalu sesuaikan dosis pupuk magnesium (misalnya kiserit) sesuai anjuran tenaga ahli.",
    },
    {
        "code": "Manganese_Deficiency",
        "name": "Defisiensi Mangan",
        "category": "kekurangan_nutrisi",
        "cause": "Kekurangan unsur hara mangan, umumnya pada tanah dengan pH tinggi atau drainase buruk.",
        "symptoms": "Klorosis interveinal pada daun muda, daun tampak pucat dengan tulang daun tetap hijau.",
        "treatment": "Periksa pH dan hasil uji daun, perbaiki drainase, dan konsultasikan pemupukan mangan dengan tenaga ahli.",
    },
    {
        "code": "Potassium_Deficiency",
        "name": "Defisiensi Kalium",
        "category": "kekurangan_nutrisi",
        "cause": "Kekurangan unsur hara kalium, sering pada tanah berpasir atau tanaman dengan produksi tinggi.",
        "symptoms": "Bercak kuning atau oranye pada tepi daun tua, tepi daun mengering, dan daun tampak terbakar.",
        "treatment": "Lakukan uji tanah dan daun, lalu sesuaikan dosis pupuk kalium sesuai anjuran tenaga ahli.",
    },
]


async def seed() -> int:
    added = 0
    async with AsyncSessionLocal() as session:
        for item in CONDITIONS:
            existing = await session.scalar(select(ConditionClass).where(ConditionClass.code == item["code"]))
            if existing is None:
                session.add(ConditionClass(**item))
                added += 1
        await session.commit()
    return added


if __name__ == "__main__":
    print(f"condition_classes added: {asyncio.run(seed())}")
