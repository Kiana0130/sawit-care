import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { decode } from 'jpeg-js';
import { Platform } from 'react-native';

// Model 2 (condition classification). Input 1x224x224x3 float32, RGB 0-255; output 1x7 softmax.
// Class order from the model's supplied metadata (assets/models-model2.tflite).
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

/**
 * Stored with every scan (SDD 3.3.3 scans.model2_version).
 *
 * Experiment A: MobileNetV3-family TFLite, float32. Same graph ops as before
 * (HARD_SWISH + DEPTHWISE_CONV_2D) and the same contract: 1x224x224x3 float32,
 * RGB 0-255.
 *
 * Output order comes from the training class list and must stay aligned with
 * CONDITION_CLASSES below:
 *   0 Fusarium Wilt · 1 Leaf Spot · 2 Magnesium Deficiency ·
 *   3 Manganese Deficiency · 4 Potassium Deficiency · 5 Rachis Blight · 6 SEHAT
 */
export const MODEL2_VERSION = 'sawitcare_mobilenetv3_expA_fp32';

// Model 1 (palm-leaf validation). Input 1x224x224x3 float32, RGB 0-255;
// output 1x1 float32 sigmoid = probability of PALM_LEAF (assets/models-model1-classes.json).
export const MODEL1_VERSION = 'model1_palm_leaf';

/**
 * Below this, Model 1 rejects the photo and the scan stops (SRS 1.3.1).
 * Calibrated on available samples: a real palm leaf scored 0.999, while a
 * keyboard photo scored 0.418 and a table screenshot 0.496. 0.7 keeps a safe
 * margin. NFR-16 still requires recalibration on a labelled test set.
 */
export const PALM_LEAF_THRESHOLD = 0.7;

const INPUT_SIDE = 224;
const OUTPUT_COUNT = CONDITION_CLASSES.length;

type TfliteModule = typeof import('react-native-fast-tflite');
type TfliteModel = Awaited<ReturnType<TfliteModule['loadTensorflowModel']>>;

let tflite: Promise<TfliteModule> | undefined;
let modelPromise: Promise<TfliteModel> | undefined;
let validationModelPromise: Promise<TfliteModel> | undefined;

/** Raised when the native runtime is missing, e.g. inside Expo Go. */
export class ModelUnavailableError extends Error {
  constructor() {
    super('Runtime model AI tidak tersedia pada build ini. Gunakan development build.');
    this.name = 'ModelUnavailableError';
  }
}

/**
 * Loaded lazily so Expo Go (which lacks the TFLite native module) can still open
 * the scan screen instead of crashing at import time.
 */
async function runtime(): Promise<TfliteModule> {
  tflite ??= import('react-native-fast-tflite').catch(() => {
    throw new ModelUnavailableError();
  });
  return tflite;
}

/**
 * Turn a bundled asset into a `file://` URL the native loader accepts.
 *
 * Passing `require(...)` straight to `loadTensorflowModel` breaks in release
 * builds: the library calls `Image.resolveAssetSource(id).uri`, which on Android
 * is a bare asset name like `assets_modelsmodel2` with no protocol, so its
 * internal `new URL(...)` throws `MalformedURLException: no protocol`.
 * `expo-asset` copies the bundled file to the app's cache and yields a real path.
 */
async function modelUrl(moduleId: number): Promise<string> {
  const asset = Asset.fromModule(moduleId);
  if (!asset.downloaded) await asset.downloadAsync();
  const uri = asset.localUri ?? asset.uri;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(uri)) {
    throw new Error(`Path model tidak valid (${uri}). Build ulang aplikasi.`);
  }
  return uri;
}

async function loadModel(): Promise<TfliteModel> {
  modelPromise ??= runtime().then(async module =>
    module.loadTensorflowModel({ url: await modelUrl(require('../assets/models-model2.tflite')) }, []));
  return modelPromise;
}

async function loadValidationModel(): Promise<TfliteModel> {
  validationModelPromise ??= runtime().then(async module =>
    module.loadTensorflowModel({ url: await modelUrl(require('../assets/models-model1.tflite')) }, []));
  return validationModelPromise;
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
  return runCondition(model, input);
}

function runCondition(model: TfliteModel, input: Float32Array): Promise<ClassificationScores> {
  return model.run([input.buffer as ArrayBuffer]).then(([output]) => {
    const scores = new Float32Array(output);
    if (scores.length !== OUTPUT_COUNT) throw new Error('Incompatible model output');
    let sum = 0;
    for (const value of scores) {
      if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error('Invalid model output');
      sum += value;
    }
    if (Math.abs(sum - 1) > 1e-3) throw new Error('Invalid model output');
    return Object.fromEntries(CONDITION_CLASSES.map((name, index) => [name, scores[index]])) as ClassificationScores;
  });
}

/** Probability that the photo shows an oil-palm leaf, from Model 1 (sigmoid output). */
export async function palmLeafProbability(uri: string): Promise<number> {
  const [model, input] = await Promise.all([loadValidationModel(), readRgbInput(uri)]);
  const [output] = await model.run([input.buffer as ArrayBuffer]);
  const scores = new Float32Array(output);
  if (scores.length !== 1) throw new Error('Incompatible validation model output');
  const value = scores[0];
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error('Invalid validation model output');
  return value;
}

export type ScanClassificationResult =
  | { palmLeaf: false; palmLeafScore: number }
  | { palmLeaf: true; palmLeafScore: number; scores: ClassificationScores };

/**
 * SRS 1.3.1: Model 1 runs first and gates Model 2. The image is decoded once so
 * both models receive identical pixels.
 */
export async function classifyScan(uri: string): Promise<ScanClassificationResult> {
  const [validationModel, conditionModel, input] = await Promise.all([
    loadValidationModel(), loadModel(), readRgbInput(uri),
  ]);
  const [rawValidation] = await validationModel.run([input.buffer as ArrayBuffer]);
  const validationScores = new Float32Array(rawValidation);
  if (validationScores.length !== 1) throw new Error('Incompatible validation model output');
  const palmLeafScore = validationScores[0];
  if (!Number.isFinite(palmLeafScore) || palmLeafScore < 0 || palmLeafScore > 1) {
    throw new Error('Invalid validation model output');
  }
  if (palmLeafScore < PALM_LEAF_THRESHOLD) return { palmLeaf: false, palmLeafScore };
  return { palmLeaf: true, palmLeafScore, scores: await runCondition(conditionModel, input) };
}

/** Highest class and its confidence in percent. Caller applies the confidence threshold (60%, see backend/app/api/scans.py). */
export function topCondition(scores: ClassificationScores): { condition: ConditionClass; confidence: number } {
  let condition: ConditionClass = CONDITION_CLASSES[0];
  for (const name of CONDITION_CLASSES) if (scores[name] > scores[condition]) condition = name;
  return { condition, confidence: Math.round(scores[condition] * 10000) / 100 };
}
