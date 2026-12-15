#!/usr/bin/env python3
"""Measure Model 1 and Model 2 accuracy against a labelled photo set.

Why this exists: NFR-16 requires macro F1 >= 0.80, and that has never been
measured. Without numbers, "retrain the model" is a guess. This harness produces
the numbers.

Usage
-----
    python tools/evaluate_models.py --data dataset/
    python tools/evaluate_models.py --data dataset/ --out reports/eval-2026-12-14

Expected layout (folder name = ground-truth class):

    dataset/
      SEHAT/*.jpg
      Leaf_Spot/*.jpg
      Fusarium_Wilt/*.jpg
      Magnesium_Deficiency/*.jpg
      Manganese_Deficiency/*.jpg
      Potassium_Deficiency/*.jpg
      Rachis_Blight/*.jpg
      bukan_daun/*.jpg      <- optional: photos that are NOT palm leaves

`bukan_daun` measures Model 1's gate: those photos must be rejected. Without it
only the gate's recall can be reported, not its false-positive rate.

Preprocessing deliberately mirrors the app (lib/classify-model.ts): resize to
exactly 224x224 with no aspect preservation, JPEG round-trip, RGB float32 in
0-255. The model rescales internally (first op is a multiply by 1/127.5).
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image

try:
    import ai_edge_litert.interpreter as tflite
except ImportError:  # pragma: no cover - depends on the environment
    print("Butuh ai_edge_litert. Jalankan dengan venv backend: .venv/bin/python", file=sys.stderr)
    raise

REPO = Path(__file__).resolve().parents[1]
MODEL1 = REPO / "assets" / "models-model1.tflite"
MODEL2 = REPO / "assets" / "models-model2.tflite"

# Must match CONDITION_CLASSES in lib/classify-model.ts, in the same order.
CLASSES = [
    "Fusarium_Wilt",
    "Leaf_Spot",
    "Magnesium_Deficiency",
    "Manganese_Deficiency",
    "Potassium_Deficiency",
    "Rachis_Blight",
    "SEHAT",
]
NEGATIVE_DIR = "bukan_daun"
INPUT_SIDE = 224
PALM_LEAF_THRESHOLD = 0.7   # lib/classify-model.ts
CONFIDENCE_THRESHOLD = 60.0  # backend/app/api/scans.py CONFIDENCE_THRESHOLD
NFR16_MACRO_F1 = 0.80
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}
# Dataset folder names that only separate healthy from sick. Used when the
# dataset has no per-disease labels, which is the case for the available
# "Image Dataset of Oil Palm Leaf Diseases" (Sehat / Sakit).
BINARY_FOLDERS = {"sehat": "SEHAT", "sakit": "SAKIT"}


# --------------------------------------------------------------------------- #
# Metrics (pure functions, unit-tested separately)
# --------------------------------------------------------------------------- #
def confusion_matrix(truth: list[str], predicted: list[str], labels: list[str]) -> np.ndarray:
    """Rows = ground truth, columns = prediction, in `labels` order."""
    index = {label: i for i, label in enumerate(labels)}
    matrix = np.zeros((len(labels), len(labels)), dtype=int)
    for actual, guess in zip(truth, predicted):
        matrix[index[actual], index[guess]] += 1
    return matrix


def per_class_scores(matrix: np.ndarray, labels: list[str]) -> list[dict]:
    """Precision, recall and F1 per class, plus the support."""
    scores = []
    for i, label in enumerate(labels):
        true_positive = int(matrix[i, i])
        predicted_total = int(matrix[:, i].sum())
        actual_total = int(matrix[i, :].sum())
        # A class that is never predicted and never present must not divide by zero.
        precision = true_positive / predicted_total if predicted_total else 0.0
        recall = true_positive / actual_total if actual_total else 0.0
        f1 = 2 * precision * recall / (precision + recall) if (precision + recall) else 0.0
        scores.append({
            "class": label,
            "precision": precision,
            "recall": recall,
            "f1": f1,
            "support": actual_total,
        })
    return scores


def macro_f1(scores: list[dict]) -> float:
    """Mean F1 over classes that actually appear in the set.

    Classes with no samples are excluded: averaging in a 0.0 for an untested
    class would understate the result and is not what NFR-16 means.
    """
    present = [item["f1"] for item in scores if item["support"] > 0]
    return float(np.mean(present)) if present else 0.0


# --------------------------------------------------------------------------- #
# Model execution
# --------------------------------------------------------------------------- #
@dataclass
class Model:
    interpreter: "tflite.Interpreter"
    input_index: int
    output_index: int

    @classmethod
    def load(cls, path: Path) -> "Model":
        interpreter = tflite.Interpreter(model_path=str(path))
        interpreter.allocate_tensors()
        return cls(
            interpreter=interpreter,
            input_index=interpreter.get_input_details()[0]["index"],
            output_index=interpreter.get_output_details()[0]["index"],
        )

    def run(self, pixels: np.ndarray) -> np.ndarray:
        self.interpreter.set_tensor(self.input_index, pixels)
        self.interpreter.invoke()
        return np.asarray(self.interpreter.get_tensor(self.output_index))[0]


def load_pixels(path: Path) -> np.ndarray:
    """Same pipeline as the app: stretch to 224x224, JPEG round-trip, 0-255 RGB."""
    with Image.open(path) as opened:
        image = opened.convert("RGB").resize((INPUT_SIDE, INPUT_SIDE))
    buffer = BytesIO()
    image.save(buffer, format="JPEG", quality=100)
    buffer.seek(0)
    with Image.open(buffer) as decoded:
        final = decoded.convert("RGB")
    return np.asarray(final, dtype=np.float32)[None, ...]


# --------------------------------------------------------------------------- #
# Dataset discovery
# --------------------------------------------------------------------------- #
@dataclass
class Dataset:
    # class name -> list of files
    positives: dict[str, list[Path]] = field(default_factory=dict)
    negatives: list[Path] = field(default_factory=list)
    # True when folders only separate healthy from sick (no per-disease labels).
    binary: bool = False

    @property
    def total(self) -> int:
        return sum(len(files) for files in self.positives.values()) + len(self.negatives)


def discover(root: Path) -> Dataset:
    if not root.is_dir():
        raise SystemExit(f"Folder data tidak ditemukan: {root}")
    dataset = Dataset()
    unknown: list[str] = []
    folders: list[tuple[str, list[Path]]] = []
    for entry in sorted(root.iterdir()):
        if not entry.is_dir():
            continue
        # Recursive: datasets are often nested one level deeper (e.g. per-carton
        # subfolders), and the label comes from the top-level folder name.
        files = sorted(p for p in entry.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES)
        if not files:
            continue
        if entry.name == NEGATIVE_DIR:
            dataset.negatives = files
        elif entry.name in CLASSES:
            folders.append((entry.name, files))
        elif entry.name.lower() in BINARY_FOLDERS:
            folders.append((BINARY_FOLDERS[entry.name.lower()], files))
        else:
            unknown.append(entry.name)
    if unknown:
        raise SystemExit(
            "Nama folder tidak dikenal: " + ", ".join(unknown)
            + "\nGunakan salah satu dari: " + ", ".join(CLASSES)
            + f", {NEGATIVE_DIR}, atau Sehat/Sakit untuk evaluasi biner"
        )
    if not folders and not dataset.negatives:
        raise SystemExit(f"Tidak ada gambar di {root}. Buat subfolder per kelas.")
    for name, files in folders:
        dataset.positives[name] = files
    # Binary when every folder is SEHAT/SAKIT; otherwise per-class.
    dataset.binary = bool(folders) and set(dataset.positives) <= {"SEHAT", "SAKIT"}
    return dataset


def binary_label(condition: str) -> str:
    """Collapse a 7-class prediction into the healthy/sick split."""
    return "SEHAT" if condition == "SEHAT" else "SAKIT"


def discover_yolo(split_dir: Path) -> Dataset:
    """Read a YOLO export (images/ + labels/) using the label files as truth.

    The class id in `labels/<name>.txt` is authoritative; filenames in Roboflow
    exports are sanitised and can disagree with the real annotation. Polygon
    (segmentation) labels are supported: only the leading class id is read.
    """
    images_dir = split_dir / "images"
    labels_dir = split_dir / "labels"
    if not images_dir.is_dir():
        raise SystemExit(f"Folder images tidak ditemukan di {split_dir}")
    if not labels_dir.is_dir():
        raise SystemExit(f"Folder labels tidak ditemukan di {split_dir}")

    dataset = Dataset()
    missing = 0
    for image_path in sorted(p for p in images_dir.iterdir() if p.suffix.lower() in IMAGE_SUFFIXES):
        label_path = labels_dir / f"{image_path.stem}.txt"
        if not label_path.exists():
            missing += 1
            continue
        ids = set()
        for line in label_path.read_text().splitlines():
            parts = line.split()
            if parts:
                ids.add(int(parts[0]))
        if not ids:
            missing += 1
            continue
        if len(ids) > 1:
            # One image, several disease classes: ambiguous for a single-label
            # classifier, so it is skipped rather than silently mislabelled.
            missing += 1
            continue
        class_id = ids.pop()
        if class_id >= len(CLASSES):
            raise SystemExit(f"Class id {class_id} di luar 7 kelas ({label_path.name})")
        dataset.positives.setdefault(CLASSES[class_id], []).append(image_path)

    if missing:
        print(f"  ({missing} gambar dilewati: label kosong, hilang, atau multi-kelas)")
    if not dataset.positives:
        raise SystemExit(f"Tidak ada gambar berlabel di {split_dir}")
    dataset.binary = False
    return dataset


# --------------------------------------------------------------------------- #
# Evaluation
# --------------------------------------------------------------------------- #
def evaluate(dataset: Dataset, model1: Model, model2: Model, verbose: bool = False) -> dict:
    rows = []
    for actual, files in dataset.positives.items():
        for path in files:
            pixels = load_pixels(path)
            palm_score = float(model1.run(pixels)[0])
            scores = model2.run(pixels)
            order = scores.argsort()[::-1]
            top = CLASSES[int(order[0])]
            confidence = float(scores[order[0]] * 100)
            rows.append({
                "file": str(path),
                "actual": actual,
                "palm_leaf_score": palm_score,
                "gate_passed": palm_score >= PALM_LEAF_THRESHOLD,
                "predicted": top,
                "confidence": confidence,
                # What the app would store: below the threshold nothing is claimed.
                "reported": top if confidence >= CONFIDENCE_THRESHOLD else None,
                "runner_up": CLASSES[int(order[1])],
                "runner_up_confidence": float(scores[order[1]] * 100),
            })
            if verbose:
                mark = "OK " if top == actual else "SALAH"
                print(f"  {mark} {path.name[:40]:<40} asli={actual:<22} tebak={top:<22} {confidence:5.1f}%")

    negatives = []
    for path in dataset.negatives:
        pixels = load_pixels(path)
        palm_score = float(model1.run(pixels)[0])
        negatives.append({
            "file": str(path),
            "palm_leaf_score": palm_score,
            "gate_passed": palm_score >= PALM_LEAF_THRESHOLD,
        })
        if verbose:
            mark = "OK " if not (palm_score >= PALM_LEAF_THRESHOLD) else "LOLOS"
            print(f"  {mark} {path.name[:40]:<40} bukan_daun           skor={palm_score:.4f}")

    truth = [str(row["actual"]) for row in rows]
    guessed = [str(row["predicted"]) for row in rows]
    if dataset.binary:
        # The dataset only separates healthy from sick, so a 7-class confusion
        # matrix would KeyError on the "SAKIT" label. Leave it empty and rely on
        # the binary view below.
        matrix = np.zeros((len(CLASSES), len(CLASSES)), dtype=int)
        scores = per_class_scores(matrix, CLASSES)
    else:
        matrix = confusion_matrix(truth, guessed, CLASSES)
        scores = per_class_scores(matrix, CLASSES)

    # Binary view: healthy vs sick. This is the only split the available dataset
    # supports, and it directly answers "is a healthy leaf reported as sick".
    binary_truth = [binary_label(str(item)) for item in truth]
    binary_guess = [binary_label(str(item)) for item in guessed]
    binary_labels = ["SEHAT", "SAKIT"]
    binary_matrix = confusion_matrix(binary_truth, binary_guess, binary_labels)
    binary_scores = per_class_scores(binary_matrix, binary_labels)

    # Production view: the server only stores a verdict at or above the threshold.
    reported_truth, reported_guess = [], []
    for row in rows:
        reported = row["reported"]
        if reported is not None:
            reported_truth.append(row["actual"])
            reported_guess.append(str(reported))
    reported_scores = (
        per_class_scores(confusion_matrix(reported_truth, reported_guess, CLASSES), CLASSES)
        if not dataset.binary else per_class_scores(np.zeros((len(CLASSES), len(CLASSES)), dtype=int), CLASSES)
    )
    reported_binary_scores = per_class_scores(
        confusion_matrix(
            [binary_label(item) for item in reported_truth],
            [binary_label(item) for item in reported_guess],
            binary_labels,
        ),
        binary_labels,
    )

    # Which disease the model picks when the truth is "sick" — useful even
    # without per-disease labels, because it shows whether one class dominates.
    sick_predictions = Counter(
        row["predicted"] for row in rows if row["actual"] == "SAKIT"
    )

    gate_passed = sum(1 for row in rows if row["gate_passed"])
    negatives_rejected = sum(1 for item in negatives if not item["gate_passed"])
    overall_macro = macro_f1(scores)

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "models": {
            "model1": MODEL1.name,
            "model2": MODEL2.name,
            "model1_sha_bytes": MODEL1.stat().st_size,
            "model2_sha_bytes": MODEL2.stat().st_size,
        },
        "thresholds": {
            "palm_leaf": PALM_LEAF_THRESHOLD,
            "confidence": CONFIDENCE_THRESHOLD,
            "nfr16_macro_f1": NFR16_MACRO_F1,
        },
        "counts": {
            "labelled_leaf_photos": len(rows),
            "negative_photos": len(negatives),
            # Counted from the ground truth, so it stays correct in binary mode
            # where the 7-class matrix is intentionally empty.
            "per_class": dict(Counter(truth)),
        },
        "binary_mode": bool(dataset.binary),
        "gate": {
            "leaf_accepted": gate_passed,
            "leaf_rejected_wrongly": len(rows) - gate_passed,
            "recall": gate_passed / len(rows) if rows else 0.0,
            "negatives_rejected": negatives_rejected,
            "negatives_total": len(negatives),
            "specificity": negatives_rejected / len(negatives) if negatives else None,
        },
        "classification": {
            "macro_f1": overall_macro,
            "accuracy": float(np.trace(matrix) / matrix.sum()) if matrix.sum() else 0.0,
            "per_class": scores,
            "confusion_matrix": matrix.tolist(),
            "labels": CLASSES,
            "nfr16_pass": overall_macro >= NFR16_MACRO_F1,
        },
        "binary": {
            "labels": binary_labels,
            "macro_f1": macro_f1(binary_scores),
            "accuracy": float(np.trace(binary_matrix) / binary_matrix.sum()) if binary_matrix.sum() else 0.0,
            "per_class": binary_scores,
            "confusion_matrix": binary_matrix.tolist(),
            "sick_prediction_breakdown": dict(sick_predictions.most_common()),
            "nfr16_pass": macro_f1(binary_scores) >= NFR16_MACRO_F1,
        },
        "production_view": {
            "note": f"Hanya prediksi >= ambang {CONFIDENCE_THRESHOLD:.0f}% yang disimpan server; sisanya 'belum dapat ditentukan'.",
            "covered": len(reported_truth),
            "coverage": len(reported_truth) / len(rows) if rows else 0.0,
            "macro_f1": macro_f1(reported_scores),
            "per_class": reported_scores,
            "binary_macro_f1": macro_f1(reported_binary_scores),
            "binary_per_class": reported_binary_scores,
        },
        "rows": rows,
        "negatives": negatives,
    }


# --------------------------------------------------------------------------- #
# Reporting
# --------------------------------------------------------------------------- #
def render_markdown(result: dict) -> str:
    lines: list[str] = []
    add = lines.append
    add("# Evaluasi Model Sawit Care")
    add("")
    add(f"Dibuat: {result['generated_at']}")
    add(f"Model 1: `{result['models']['model1']}` · Model 2: `{result['models']['model2']}`")
    add("")

    counts = result["counts"]
    add(f"Foto daun berlabel: **{counts['labelled_leaf_photos']}** · "
        f"Foto bukan daun: **{counts['negative_photos']}**")
    add("")
    add("Sebaran per kelas:")
    add("")
    add("| Kelas | Jumlah |")
    add("|---|---|")
    for label, count in counts["per_class"].items():
        add(f"| {label} | {count} |")
    add("")

    gate = result["gate"]
    add("## Model 1 — validasi daun sawit")
    add("")
    add(f"- Foto daun diterima: **{gate['leaf_accepted']}/{counts['labelled_leaf_photos']}** "
        f"(recall {gate['recall']*100:.1f}%)")
    add(f"- Foto daun **salah ditolak**: **{gate['leaf_rejected_wrongly']}** "
        "— ini scan yang hilang sebelum sempat diklasifikasi")
    if gate["specificity"] is not None:
        add(f"- Foto bukan daun ditolak: **{gate['negatives_rejected']}/{gate['negatives_total']}** "
            f"(specificity {gate['specificity']*100:.1f}%)")
    else:
        add("- Folder `bukan_daun` tidak ada, jadi specificity tidak dapat dihitung")
    add("")

    cls = result["classification"]
    add("## Model 2 — klasifikasi kondisi")
    add("")

    if result["binary_mode"]:
        binary = result["binary"]
        add("> **Dataset ini hanya berlabel Sehat/Sakit**, jadi angka di bawah adalah")
        add("> evaluasi biner (sehat vs sakit), bukan macro F1 7 kelas seperti NFR-16.")
        add("")
        add("| Kelas | Precision | Recall | F1 | Support |")
        add("|---|---|---|---|---|")
        for item in binary["per_class"]:
            add(f"| {item['class']} | {item['precision']*100:.1f}% | {item['recall']*100:.1f}% | "
                f"{item['f1']:.3f} | {item['support']} |")
        add("")
        add(f"**Macro F1 (biner): {binary['macro_f1']:.3f}** · Akurasi: {binary['accuracy']*100:.1f}%")
        add("")
        add("Confusion matrix biner (baris = asli, kolom = tebakan):")
        add("")
        add("| asli \\ tebak | SEHAT | SAKIT |")
        add("|---|---|---|")
        for i, label in enumerate(binary["labels"]):
            add(f"| **{label}** | " + " | ".join(str(v) for v in binary["confusion_matrix"][i]) + " |")
        add("")
        if binary["sick_prediction_breakdown"]:
            add("Kelas yang dipilih model saat foto sebenarnya **sakit**:")
            add("")
            add("| Kelas tertebak | Jumlah |")
            add("|---|---|")
            for name, count in binary["sick_prediction_breakdown"].items():
                add(f"| {name} | {count} |")
            add("")
    else:
        add("| Kelas | Precision | Recall | F1 | Support |")
        add("|---|---|---|---|---|")
        for item in cls["per_class"]:
            add(f"| {item['class']} | {item['precision']*100:.1f}% | {item['recall']*100:.1f}% | "
                f"{item['f1']:.3f} | {item['support']} |")
        add("")
        add(f"**Macro F1: {cls['macro_f1']:.3f}** · Akurasi: {cls['accuracy']*100:.1f}%")
        add("")
        verdict = "LULUS" if cls["nfr16_pass"] else "BELUM LULUS"
        add(f"NFR-16 (macro F1 >= {result['thresholds']['nfr16_macro_f1']:.2f}): **{verdict}**")
        add("")
        labels = cls["labels"]
        add("### Confusion matrix (baris = asli, kolom = tebakan)")
        add("")
        add("| asli \\ tebak | " + " | ".join(labels) + " |")
        add("|---" * (len(labels) + 1) + "|")
        for i, label in enumerate(labels):
            add(f"| **{label}** | " + " | ".join(str(v) for v in cls["confusion_matrix"][i]) + " |")
        add("")

    prod = result["production_view"]
    add(f"## Tampilan produksi (ambang {CONFIDENCE_THRESHOLD:.0f}%)")
    add("")
    add(prod["note"])
    add("")
    add(f"- Scan yang mendapat hasil: **{prod['covered']}/{counts['labelled_leaf_photos']}** "
        f"(coverage {prod['coverage']*100:.1f}%)")
    add(f"- Sisanya tampil sebagai \"Belum Dapat Ditentukan\"")
    if result["binary_mode"]:
        add(f"- Macro F1 biner pada yang tercakup: **{prod['binary_macro_f1']:.3f}**")
    else:
        add(f"- Macro F1 pada yang tercakup: **{prod['macro_f1']:.3f}**")
    add("")

    # Data-driven conclusions, so the report says what the numbers mean instead of
    # leaving the reader to infer it.
    add("## Kesimpulan")
    add("")
    conclusions: list[str] = []
    if result["binary_mode"]:
        healthy = next(item for item in result["binary"]["per_class"] if item["class"] == "SEHAT")
        if healthy["recall"] == 0.0:
            conclusions.append(
                "**Kelas SEHAT tidak pernah ditebak sama sekali.** "
                f"Dari {healthy['support']} foto sehat, tidak satu pun dikenali sebagai sehat. "
                "Inilah sebabnya daun sehat tampil sebagai penyakit."
            )
        elif healthy["recall"] < 0.5:
            conclusions.append(
                f"Recall SEHAT hanya {healthy['recall']*100:.1f}% — sebagian besar daun sehat "
                "tetap dilaporkan sebagai penyakit."
            )
        if not result["binary"]["nfr16_pass"]:
            conclusions.append(
                f"Macro F1 biner {result['binary']['macro_f1']:.3f} di bawah ambang NFR-16 "
                f"({result['thresholds']['nfr16_macro_f1']:.2f})."
            )
    elif not result["classification"]["nfr16_pass"]:
        conclusions.append(
            f"Macro F1 {result['classification']['macro_f1']:.3f} di bawah ambang NFR-16 "
            f"({result['thresholds']['nfr16_macro_f1']:.2f})."
        )
    if gate["leaf_rejected_wrongly"]:
        share = gate["leaf_rejected_wrongly"] / counts["labelled_leaf_photos"] * 100
        conclusions.append(
            f"Model 1 menolak {gate['leaf_rejected_wrongly']} foto daun asli ({share:.1f}%). "
            "Foto-foto ini tidak pernah sampai ke klasifikasi."
        )
    if prod["coverage"] < 0.8:
        conclusions.append(
            f"Hanya {prod['coverage']*100:.1f}% scan yang mencapai ambang {CONFIDENCE_THRESHOLD:.0f}%; sisanya tampil "
            "\"Belum Dapat Ditentukan\". Menurunkan ambang akan menaikkan cakupan tetapi "
            "memperbesar risiko salah diagnosis."
        )
    if not conclusions:
        conclusions.append("Tidak ada masalah yang terdeteksi pada set data ini.")
    for item in conclusions:
        add(f"- {item}")
    add("")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="Evaluasi Model 1 & 2 pada set foto berlabel.")
    parser.add_argument("--data", required=True, type=Path, help="folder dataset (satu subfolder per kelas)")
    parser.add_argument("--yolo", action="store_true",
                        help="--data adalah folder split YOLO (images/ + labels/); label .txt jadi acuan")
    parser.add_argument("--out", type=Path, help="folder keluaran laporan (default: reports/model-eval-<tanggal>)")
    parser.add_argument("--verbose", action="store_true", help="tampilkan setiap foto beserta tebakannya")
    args = parser.parse_args()

    for model in (MODEL1, MODEL2):
        if not model.exists():
            raise SystemExit(f"Model tidak ditemukan: {model}")

    dataset = discover_yolo(args.data) if args.yolo else discover(args.data)
    print(f"Dataset: {dataset.total} gambar "
          f"({sum(len(f) for f in dataset.positives.values())} daun, {len(dataset.negatives)} bukan daun)")
    for label, files in dataset.positives.items():
        print(f"  {label:<24} {len(files)}")

    print("\nMenjalankan model...")
    result = evaluate(
        dataset,
        Model.load(MODEL1),
        Model.load(MODEL2),
        verbose=args.verbose,
    )

    out_dir = args.out or (REPO / "reports" / f"model-eval-{datetime.now().strftime('%Y-%m-%d')}")
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "hasil.json").write_text(json.dumps(result, indent=2, ensure_ascii=False))
    (out_dir / "laporan.md").write_text(render_markdown(result))

    cls = result["classification"]
    gate = result["gate"]
    print()
    print(f"Model 1 recall        : {gate['recall']*100:.1f}% "
          f"({gate['leaf_accepted']}/{result['counts']['labelled_leaf_photos']})")
    if gate["specificity"] is not None:
        print(f"Model 1 specificity   : {gate['specificity']*100:.1f}%")
    if result["binary_mode"]:
        binary = result["binary"]
        print(f"Macro F1 (biner)      : {binary['macro_f1']:.3f}")
        print(f"Akurasi (biner)       : {binary['accuracy']*100:.1f}%")
        print(f"NFR-16 (biner)        : {'LULUS' if binary['nfr16_pass'] else 'BELUM LULUS'} "
              f"(butuh >= {NFR16_MACRO_F1:.2f})")
    else:
        print(f"Model 2 macro F1      : {cls['macro_f1']:.3f}")
        print(f"Model 2 akurasi       : {cls['accuracy']*100:.1f}%")
        print(f"NFR-16                : {'LULUS' if cls['nfr16_pass'] else 'BELUM LULUS'} "
              f"(butuh >= {NFR16_MACRO_F1:.2f})")
    print(f"Coverage @{CONFIDENCE_THRESHOLD:.0f}%         : {result['production_view']['coverage']*100:.1f}%")
    print()
    print(f"Laporan: {out_dir / 'laporan.md'}")
    print(f"Data   : {out_dir / 'hasil.json'}")
    passed = result["binary"]["nfr16_pass"] if result["binary_mode"] else cls["nfr16_pass"]
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
