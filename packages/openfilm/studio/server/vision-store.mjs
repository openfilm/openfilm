// @ts-check
/** Film effects share the editor's verified, on-demand cache. Preloading a model changes no project or provider. */
import { visionCacheDir, visionModel, visionModelStatus, removeVisionFiles } from '../../src/vision-assets.mjs';
import { VISION_MODELS } from '../../src/vision-models.mjs';
import { HttpError } from './http.mjs';

export const visionStoreDir = () => visionCacheDir();

/** @type {{id: string, kind: 'cutout' | 'face' | 'tracking' | 'erase', name: string, by: string, site: string, files: string[]}[]} */
const effects = [
  { id: 'selfie-segmenter', kind: 'cutout', name: 'Selfie Segmenter', by: 'Google MediaPipe',
    site: 'ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter', files: ['person.tflite'] },
  { id: 'face-landmarker', kind: 'face', name: 'Face Landmarker', by: 'Google MediaPipe',
    site: 'ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker', files: ['face.task'] },
  { id: 'modnet', kind: 'cutout', name: 'MODNet', by: 'Zhanghan Ke',
    site: 'github.com/ZHKKKe/MODNet', files: ['portrait.onnx'] },
  { id: 'birefnet-video', kind: 'cutout', name: 'BiRefNet Lite 512', by: 'Peng Zheng',
    site: 'github.com/ZhengPeng7/BiRefNet', files: ['subject.onnx'] },
  { id: 'vitmatte', kind: 'cutout', name: 'ViTMatte Small', by: 'HUST Vision Lab',
    site: 'github.com/hustvl/ViTMatte', files: ['refine.onnx'] },
  { id: 'selfie-multiclass', kind: 'face', name: 'Selfie Multiclass', by: 'Google MediaPipe',
    site: 'ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter', files: ['face-regions.tflite'] },
  { id: 'sam2-tiny', kind: 'tracking', name: 'SAM 2.1 Tiny', by: 'Meta',
    site: 'github.com/facebookresearch/sam2', files: Object.keys(VISION_MODELS).filter((file) => file.startsWith('sam2-')) },
  { id: 'lama', kind: 'erase', name: 'LaMa', by: 'Roman Suvorov et al.',
    site: 'github.com/advimman/lama', files: ['lama.onnx'] },
];

function filesOf(/** @type {string} */ id) {
  const effect = effects.find((item) => item.id === id);
  if (!effect) throw new HttpError(404, 'no such model');
  return effect.files;
}

/** SAM's preview may already have cached a subset. Count those bytes toward progress and omit them from space needed. */
export function visionStoreModels() {
  /** @type {Record<string, { bytes: number, license: string, ready: boolean, downloading?: boolean, received?: number, error?: string }>} */
  const status = visionModelStatus();
  return effects.map(({ files, ...model }) => {
    const parts = files.map((file) => status[file]);
    const bytes = parts.reduce((sum, part) => sum + part.bytes, 0);
    const here = parts.reduce((sum, part) => sum + (part.ready ? part.bytes : part.received ?? 0), 0);
    const installing = parts.some((part) => part.downloading);
    const error = parts.find((part) => part.error)?.error;
    return {
      ...model, vision: true, memoryMb: null, license: parts[0].license, bytes, requiredDiskBytes: bytes - here,
      installed: parts.every((part) => part.ready), on: false, builtIn: false,
      ...(installing ? { installing: { bytes: here } } : {}),
      ...(!installing && error ? { failed: true, error } : {}),
    };
  });
}

/** The same transfer can also be requested by a preview. visionModel deduplicates per file and records errors for GET. */
export function installVisionModel(/** @type {string} */ id) {
  void Promise.allSettled(filesOf(id).map(visionModel));
}

export function removeVisionModel(/** @type {string} */ id) {
  if (!removeVisionFiles(filesOf(id))) throw new HttpError(409, 'the model is still downloading');
}
