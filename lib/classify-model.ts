import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { loadTensorflowModel, type TensorflowModel } from 'react-native-fast-tflite';
import { decode } from 'jpeg-js';
import { Platform } from 'react-native';

// Model 2 (condition classification). Input 1x224x224x3 float32, RGB 0-255; output 1x7 softmax.
// Class order from backend/app/services/experimental_tflite.py (provided model metadata).
export const CONDITION_CLASSES = [
  'Fusarium_Wilt',
  'Leaf_Spot',
  'Magnesium_Deficiency',
  'Manganese_Deficiency',
  'Potassium_Deficiency',
  'Rachis_Blight',
  'SEHAT',
] as const;

export type ConditionClass = (typeof CONDITION_CLASSES)[number];
export type ClassificationScores = Record<ConditionClass, number>;

/** Stored with every scan (SDD 3.3.3 scans.model2_version). */
export const MODEL2_VERSION = 'sawitcare_mobilenetv3small_v3_float16';

const INPUT_SIDE = 224;
const OUTPUT_COUNT = CONDITION_CLASSES.length;

let modelPromise: Promise<TensorflowModel> | undefined;

function loadModel(): Promise<TensorflowModel> {
  modelPromise ??= loadTensorflowModel(require('../assets/models-model2.tflite'), []);
  return modelPromise;
}

async function readRgbInput(uri: string): Promise<Float32Array> {
  const context = ImageManipulator.manipulate(uri);
  context.resize({ width: INPUT_SIDE, height: INPUT_SIDE });
  const rendered = await context.renderAsync();
  let output: string | undefined;
  try {
    const result = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 1 });
    output = result.uri;
    const bytes = Platform.OS === 'web'
      ? new Uint8Array(await (await fetch(output)).arrayBuffer())
      : await new File(output).bytes();
    const { width, height, data } = decode(bytes, { useTArray: true, maxResolutionInMP: 1, maxMemoryUsageInMB: 32, tolerantDecoding: false });
    if (width !== INPUT_SIDE || height !== INPUT_SIDE) throw new Error('Preprocessing produced an unexpected size');
    const rgb = new Float32Array(INPUT_SIDE * INPUT_SIDE * 3);
    for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
      rgb[j] = data[i];
      rgb[j + 1] = data[i + 1];
      rgb[j + 2] = data[i + 2];
    }
    return rgb;
  } finally {
    try { rendered.release(); } catch { /* cleanup must not hide the result */ }
    try { context.release(); } catch { /* cleanup must not hide the result */ }
    if (output && output !== uri) {
      try {
        if (Platform.OS === 'web') { if (output.startsWith('blob:')) URL.revokeObjectURL(output); }
        else { const file = new File(output); if (file.exists) file.delete(); }
      } catch { /* best-effort cleanup */ }
    }
  }
}

/** Run Model 2 on a prepared scan image. Returns one score per condition class. */
export async function classifyCondition(uri: string): Promise<ClassificationScores> {
  const [model, input] = await Promise.all([loadModel(), readRgbInput(uri)]);
  const [output] = await model.run([input.buffer as ArrayBuffer]);
  const scores = new Float32Array(output);
  if (scores.length !== OUTPUT_COUNT) throw new Error('Incompatible model output');
  let sum = 0;
  for (const value of scores) {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error('Invalid model output');
    sum += value;
  }
  if (Math.abs(sum - 1) > 1e-3) throw new Error('Invalid model output');
  return Object.fromEntries(CONDITION_CLASSES.map((name, index) => [name, scores[index]])) as ClassificationScores;
}

/** Highest class and its confidence in percent. Caller applies the 75% threshold (SRS 3.1.2). */
export function topCondition(scores: ClassificationScores): { condition: ConditionClass; confidence: number } {
  let condition: ConditionClass = CONDITION_CLASSES[0];
  for (const name of CONDITION_CLASSES) if (scores[name] > scores[condition]) condition = name;
  return { condition, confidence: Math.round(scores[condition] * 10000) / 100 };
}
