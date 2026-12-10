"""Experimental raw model scores; not a diagnosis or scan persistence."""
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image
from ai_edge_litert.interpreter import Interpreter

CLASSES = ('Fusarium_Wilt', 'Leaf_Spot', 'Magnesium_Deficiency',
           'Manganese_Deficiency', 'Potassium_Deficiency', 'Rachis_Blight', 'SEHAT')


def preprocess(data: bytes) -> np.ndarray:
    with Image.open(BytesIO(data)) as im:
        rgb = im.convert('RGB').resize((224, 224), Image.Resampling.BILINEAR)
        return np.asarray(rgb, dtype=np.float32)[None, ...]


def classify(data: bytes, model_path: Path) -> dict:
    interpreter = Interpreter(model_path=str(model_path), num_threads=1)
    interpreter.allocate_tensors()
    inputs, outputs = interpreter.get_input_details(), interpreter.get_output_details()
    if (len(inputs) != 1 or len(outputs) != 1
            or tuple(inputs[0]['shape']) != (1, 224, 224, 3)
            or tuple(outputs[0]['shape']) != (1, 7)
            or inputs[0]['dtype'] != np.float32 or outputs[0]['dtype'] != np.float32):
        raise ValueError('Incompatible model')
    interpreter.set_tensor(inputs[0]['index'], preprocess(data))
    interpreter.invoke()
    scores = interpreter.get_tensor(outputs[0]['index'])[0]
    if (not np.isfinite(scores).all() or (scores < 0).any() or (scores > 1).any()
            or not np.isclose(scores.sum(), 1, atol=1e-4)):
        raise ValueError('Invalid model output')
    return {'experimental': True, 'predicted_class': CLASSES[int(np.argmax(scores))],
            'scores': dict(zip(CLASSES, map(float, scores)))}
