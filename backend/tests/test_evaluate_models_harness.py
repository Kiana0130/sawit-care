"""The metric functions behind NFR-16 must be correct before any number is trusted.

A wrong macro F1 would either hide a failing model or trigger a needless retrain,
so these pin the arithmetic against hand-computed values.
"""
import importlib.util
from pathlib import Path

import pytest

HARNESS = Path(__file__).resolve().parents[2] / "tools" / "evaluate_models.py"


def load_harness():
    import sys

    spec = importlib.util.spec_from_file_location("evaluate_models", HARNESS)
    assert spec is not None and spec.loader is not None, f"tidak dapat memuat {HARNESS}"
    module = importlib.util.module_from_spec(spec)
    # dataclasses resolves annotations through sys.modules; without this the
    # @dataclass decorator fails with "'NoneType' object has no attribute '__dict__'".
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def harness():
    return load_harness()


def test_confusion_matrix_places_counts_on_truth_rows(harness):
    labels = ["A", "B", "C"]
    matrix = harness.confusion_matrix(
        truth=["A", "A", "B", "C", "C"],
        predicted=["A", "B", "B", "C", "A"],
        labels=labels,
    )
    # Row 0 (truth A): one A, one B.
    assert matrix[0].tolist() == [1, 1, 0]
    assert matrix[1].tolist() == [0, 1, 0]
    assert matrix[2].tolist() == [1, 0, 1]
    assert matrix.sum() == 5


def test_per_class_scores_match_hand_calculation(harness):
    """Two A (one right), one B (right), one C guessed as A."""
    labels = ["A", "B", "C"]
    matrix = harness.confusion_matrix(
        truth=["A", "A", "B", "C"],
        predicted=["A", "C", "B", "A"],
        labels=labels,
    )
    scores = {item["class"]: item for item in harness.per_class_scores(matrix, labels)}

    # A: predicted twice (1 TP + 1 from C), actual twice (1 TP + 1 lost to C).
    assert scores["A"]["precision"] == pytest.approx(0.5)
    assert scores["A"]["recall"] == pytest.approx(0.5)
    assert scores["A"]["f1"] == pytest.approx(0.5)
    assert scores["A"]["support"] == 2

    # B: one prediction, one actual, both correct.
    assert scores["B"]["precision"] == 1.0
    assert scores["B"]["recall"] == 1.0
    assert scores["B"]["f1"] == 1.0

    # C: never predicted, one actual -> precision 0/0 -> 0, recall 0, F1 0.
    assert scores["C"]["precision"] == 0.0
    assert scores["C"]["recall"] == 0.0
    assert scores["C"]["f1"] == 0.0


def test_macro_f1_averages_only_present_classes(harness):
    """An untested class must not be averaged in as 0.0, which would understate."""
    scores = [
        {"class": "A", "precision": 1.0, "recall": 1.0, "f1": 1.0, "support": 4},
        {"class": "B", "precision": 0.5, "recall": 0.5, "f1": 0.5, "support": 2},
        {"class": "C", "precision": 0.0, "recall": 0.0, "f1": 0.0, "support": 0},
    ]
    assert harness.macro_f1(scores) == pytest.approx(0.75)


def test_macro_f1_is_zero_without_samples(harness):
    assert harness.macro_f1([]) == 0.0
    assert harness.macro_f1([{"class": "A", "precision": 0.0, "recall": 0.0, "f1": 0.0, "support": 0}]) == 0.0


def test_nfr16_threshold_is_inclusive(harness):
    """Exactly 0.80 must pass: the requirement is '>= 0.80'."""
    assert 0.80 >= harness.NFR16_MACRO_F1
    assert harness.NFR16_MACRO_F1 == 0.80


def test_class_order_matches_the_app(harness):
    """Model 2 output indices are positional; a reordered list would mislabel every result."""
    app_source = (HARNESS.parents[1] / "lib" / "classify-model.ts").read_text()
    for index, name in enumerate(harness.CLASSES):
        assert f"'{name}'" in app_source, name
    # The app declares them in this exact order; assert the sequence, not just membership.
    ordered = [
        line.strip().strip("',")
        for line in app_source.splitlines()
        if line.strip().startswith("'") and line.strip().endswith("',")
    ]
    assert ordered[:len(harness.CLASSES)] == harness.CLASSES


def test_preprocessing_matches_the_app_dimensions(harness, tmp_path):
    """The app stretches to exactly 224x224 without preserving aspect ratio."""
    from PIL import Image

    path = tmp_path / "wide.png"
    Image.new("RGB", (640, 200), (90, 120, 60)).save(path)
    pixels = harness.load_pixels(path)
    assert pixels.shape == (1, 224, 224, 3)
    assert pixels.dtype.name == "float32"
    # The app feeds raw 0-255 values; the model rescales internally.
    assert pixels.max() <= 255.0 and pixels.min() >= 0.0


def test_yolo_labels_are_read_by_class_id_not_filename(harness, tmp_path):
    """Roboflow filenames are sanitised and can disagree with the annotation,
    so the class must come from labels/*.txt."""
    from PIL import Image

    split = tmp_path / "test"
    (split / "images").mkdir(parents=True)
    (split / "labels").mkdir(parents=True)
    # The filename says "Sehat" but the label says class 1 (Leaf_Spot).
    Image.new("RGB", (64, 64), (60, 90, 50)).save(split / "images" / "Sehat-1-_jpg.rf.abc.jpg")
    (split / "labels" / "Sehat-1-_jpg.rf.abc.txt").write_text("1 0.5 0.5 0.4 0.4\n")

    dataset = harness.discover_yolo(split)
    assert list(dataset.positives) == ["Leaf_Spot"]
    assert len(dataset.positives["Leaf_Spot"]) == 1
    assert dataset.binary is False


def test_yolo_skips_empty_and_multi_class_labels(harness, tmp_path):
    """An image with no annotation, or two diseases, cannot be a single-label truth."""
    from PIL import Image

    split = tmp_path / "test"
    (split / "images").mkdir(parents=True)
    (split / "labels").mkdir(parents=True)
    for name in ("a", "b", "c"):
        Image.new("RGB", (64, 64), (60, 90, 50)).save(split / "images" / f"{name}.jpg")
    (split / "labels" / "a.txt").write_text("")                 # empty
    (split / "labels" / "b.txt").write_text("0 0.5 0.5 0.2 0.2\n3 0.1 0.1 0.1 0.1\n")  # two classes
    (split / "labels" / "c.txt").write_text("6 0.5 0.5 0.4 0.4\n")                     # SEHAT

    dataset = harness.discover_yolo(split)
    assert list(dataset.positives) == ["SEHAT"]
    assert len(dataset.positives["SEHAT"]) == 1


def test_yolo_polygon_labels_are_supported(harness, tmp_path):
    """Roboflow segmentation exports list many points per line."""
    from PIL import Image

    split = tmp_path / "test"
    (split / "images").mkdir(parents=True)
    (split / "labels").mkdir(parents=True)
    Image.new("RGB", (64, 64), (60, 90, 50)).save(split / "images" / "poly.jpg")
    (split / "labels" / "poly.txt").write_text("5 0.9 0.08 0.55 0.3 0.003 0.99\n")

    dataset = harness.discover_yolo(split)
    assert list(dataset.positives) == ["Rachis_Blight"]
