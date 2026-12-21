import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modelWeights } from './model-weights.mjs';
import { VISION_MODELS } from '../packages/openfilm/src/vision-models.mjs';

test('package checks reject vision weights and allow licenses and inference engines', () => {
  for (const name of Object.keys(VISION_MODELS)) assert.match('models/vision/' + name, modelWeights);
  for (const file of ['node_modules/plugin/model.safetensors', 'a/Model.mlmodelc/weights.bin',
    'node_modules\\model\\f16.ONNX', 'library/models/asr/ggml-large.bin']) assert.match(file, modelWeights);
  for (const file of ['models/vision/licenses/MediaPipe-LICENSE.txt', 'vision_bundle.mjs',
    'ort-wasm-simd-threaded.jsep.wasm', 'src/vision-models.mjs']) assert.doesNotMatch(file, modelWeights);
});
