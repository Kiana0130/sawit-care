#!/usr/bin/env python3
"""Measure how much cropping a photo degrades Model 2.

The model was trained on environmental framing (whole fronds, natural
backgrounds). Photos cropped to a small patch are a different domain, and the
accuracy loss is measurable rather than mysterious.

Use this before concluding "the model is broken": if accuracy holds at moderate
crops and collapses only at tight crops, the problem is framing, not the model.

Usage
-----
    python tools/diagnose_crop_sensitivity.py --data dataset/SEHAT
    python tools/diagnose_crop_sensitivity.py --data test/SEHAT --zooms 1,0.75,0.5,0.35,0.25
"""
from __future__ import annotations

import argparse
import sys
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image

try:
    import ai_edge_litert.interpreter as tflite
except ImportError:  # pragma: no cover
    print("Butuh ai_edge_litert. Jalankan dengan venv backend: .venv/bin/python", file=sys.stderr)
    raise

REPO = Path(__file__).resolve().parents[1]
MODEL2 = REPO / "assets" / "models-model2.tflite"

# Must match CONDITION_CLASSES in lib/classify-model.ts.
CLASSES = [
    "Fusarium_Wilt", "Leaf_Spot", "Magnesium_Deficiency", "Manganese_Deficiency",
    "Potassium_Deficiency", "Rachis_Blight", "SEHAT",
]
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}


def pixels_of(image: Image.Image) -> np.ndarray:
    """Mirror lib/classify-model.ts: stretch to 224, JPEG round-trip, 0-255 RGB."""
    resized = image.convert("RGB").resize((224, 224))
    buffer = BytesIO()
    resized.save(buffer, format="JPEG", quality=100)
    buffer.seek(0)
    with Image.open(buffer) as decoded:
        return np.asarray(decoded.convert("RGB"), dtype=np.float32)[None, ...]


def centre_crop(image: Image.Image, keep: float) -> Image.Image:
    """Keep the centre `keep` fraction, then upscale back to the original size.

    This reproduces what a user does when they crop a photo small and save it:
    fewer pixels of content, stretched over the same canvas.
    """
    if keep >= 1.0:
        return image
    width, height = image.size
    new_w, new_h = max(1, int(width * keep)), max(1, int(height * keep))
    left, top = (width - new_w) // 2, (height - new_h) // 2
    return image.crop((left, top, left + new_w, top + new_h)).resize((width, height), Image.LANCZOS)


def main() -> int:
    parser = argparse.ArgumentParser(description="Uji seberapa tahan Model 2 terhadap crop.")
    parser.add_argument("--data", required=True, type=Path,
                        help="folder berisi foto SATU kelas (mis. test/SEHAT)")
    parser.add_argument("--label", default=None,
                        help="kelas yang diharapkan (default: nama folder)")
    parser.add_argument("--zooms", default="1,0.75,0.5,0.35,0.25",
                        help="fraksi area yang disisakan, dipisah koma")
    args = parser.parse_args()

    if not args.data.is_dir():
        raise SystemExit(f"Folder tidak ditemukan: {args.data}")
    expected = args.label or args.data.name
    if expected not in CLASSES:
        raise SystemExit(f"Label '{expected}' bukan kelas yang dikenal. Pilih: {', '.join(CLASSES)}")

    files = sorted(p for p in args.data.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES)
    if not files:
        raise SystemExit(f"Tidak ada gambar di {args.data}")
    zooms = [float(item) for item in args.zooms.split(",") if item.strip()]

    model = tflite.Interpreter(model_path=str(MODEL2))
    model.allocate_tensors()
    input_index = model.get_input_details()[0]["index"]
    output_index = model.get_output_details()[0]["index"]

    print(f"Kelas: {expected} · {len(files)} foto\n")
    print(f"{'crop':<8} {'benar':<12} {'akurasi':<10} prediksi terbanyak")
    results = []
    for keep in zooms:
        correct = 0
        guessed: dict[str, int] = {}
        for path in files:
            with Image.open(path) as opened:
                image = opened.convert("RGB")
            model.set_tensor(input_index, pixels_of(centre_crop(image, keep)))
            model.invoke()
            scores = np.asarray(model.get_tensor(output_index))[0]
            top = CLASSES[int(scores.argmax())]
            guessed[top] = guessed.get(top, 0) + 1
            if top == expected:
                correct += 1
        total = len(files)
        top_pred = max(guessed.items(), key=lambda kv: kv[1])
        accuracy = correct / total
        results.append((keep, accuracy))
        print(f"{int(keep*100):>3}%     {correct}/{total:<10} {accuracy*100:5.1f}%     "
              f"{top_pred[0]} ({top_pred[1]})")

    first, last = results[0][1], results[-1][1]
    print()
    if first - last > 0.3:
        print(f"KESIMPULAN: akurasi turun dari {first*100:.0f}% ke {last*100:.0f}% saat di-crop.")
        print("Model peka terhadap pembingkaian. Bukan model rusak — foto yang terlalu")
        print("dekat berbeda dari data latih. Perbaikan: augmentasi crop/zoom saat latihan,")
        print("atau arahkan pengguna memotret dengan bingkai normal.")
    else:
        print(f"KESIMPULAN: akurasi stabil ({first*100:.0f}% → {last*100:.0f}%). Crop bukan masalah.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
