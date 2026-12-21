// SAM 2.1 Tiny, 512 px fp16 export. This module runs in a private local browser,
// never in the timeline's frame callback. Only the finished masks reach playback.
import * as ort from './vision/ort-1.31.1/ort.webgpu.bundle.min.mjs';
import { visionSession, visionModelBytes, visionBackends } from './vision-matting.mjs';

const side = 512, pixels = side * side;
const tensor = (data, shape) => new ort.Tensor('float32', data instanceof Float32Array ? data : Float32Array.from(data), shape);
function sequence(feature) {
  const data = new Float32Array(1024 * 256);
  for (let i = 0; i < 1024; i++)
    for (let j = 0; j < 256; j++) data[i * 256 + j] = feature.data[j * 1024 + i];
  return tensor(data, [1024, 1, 256]);
}

export async function createTracker(forceCPU = false) {
  // The exported graph uses half-precision operators. WebGPU availability
  // alone doesn't imply a device can run them.
  const adapter = forceCPU ? null : await navigator.gpu?.requestAdapter().catch(() => null);
  const cpu = !adapter?.features.has('shader-f16');
  const config = JSON.parse(new TextDecoder().decode(await visionModelBytes('sam2-constants.json')));
  const run = async (part, feeds) => (await visionSession('sam2-' + part + '.onnx', undefined, cpu)).run(feeds);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d');
  const rgba = ctx.createImageData(side, side);
  rgba.data.fill(255);
  const input = new Float32Array(3 * pixels);
  let anchor, recent = [], step = 0;

  // Fixed-size memory holds the anchor, six spatial memories and fifteen
  // recent object pointers. Pad missing history with the prompted frame.
  async function condition(enc) {
    const previous = (i) => recent.at(-i) ?? anchor;
    const spatial = [anchor, ...Array.from({ length: 6 }, (_, i) => previous(6 - i))];
    const pointers = [anchor, ...Array.from({ length: 15 }, (_, i) => previous(i + 1))];
    const { pointer_pos } = await run('pointer-tpos', { normalized_diffs: tensor(pointers.map(p => (step - p.step) / 15), [16]) });
    const memory = new Float32Array(7232 * 64), pos = new Float32Array(memory.length);
    spatial.forEach((entry, i) => {
      const offset = i * 65536, bias = config.memory_temporal_positional_encoding[6 - i];
      memory.set(entry.tokens, offset);
      for (let j = 0; j < 65536; j++) pos[offset + j] = entry.pos[j] + bias[j % 64];
    });
    pointers.forEach((entry, i) => {
      const start = 7 * 65536 + i * 256;
      memory.set(entry.pointer, start);
      const bias = pointer_pos.data.subarray(i * 64, (i + 1) * 64);
      for (let j = 0; j < 4; j++) pos.set(bias, start + j * 64);
    });
    return (await run('memory-attention', {
      current_vision_features: sequence(enc.feats2), current_vision_position_embeddings: sequence(enc.vision_pos_embed),
      memory: tensor(memory, [7232, 1, 64]), memory_pos: tensor(pos, [7232, 1, 64]),
    })).conditioned_feats;
  }

  return async (prompt, remember) => {
    if (prompt) { anchor = undefined; recent = []; step = 0; }
    const rgb = new Uint8Array(await (await fetch('/frame.rgb')).arrayBuffer());
    if (rgb.length !== input.length) throw new Error('Incomplete tracking frame');
    for (let c = 0; c < 3; c++) {
      const mean = config.image_mean[c], scale = config.image_std[c];
      for (let i = 0; i < pixels; i++) input[c * pixels + i] = (rgb[i * 3 + c] / 255 - mean) / scale;
    }
    const enc = await run('vision-encoder', { pixel_values: tensor(input, [1, 3, side, side]) });
    const coords = [], labels = [];
    if (prompt?.box) { coords.push(...prompt.box); labels.push(2, 3); }
    for (const [x, y, label] of prompt?.points ?? []) { coords.push(x, y); labels.push(label); }
    if (!labels.length) { coords.push(0, 0); labels.push(-1); }
    const decoded = await run('mask-decoder', {
      feats0: enc.feats0, feats1: enc.feats1, feats2_cond: prompt ? enc.feats2_no_mem : await condition(enc),
      input_points: tensor(coords.map(x => x * side), [1, 1, labels.length, 2]),
      input_labels: new ort.Tensor('int32', Int32Array.from(labels), [1, 1, labels.length]),
    });
    if (remember) {
      const mem = await run('memory-encoder', {
        feats2: enc.feats2, high_res_mask: decoded.high_res_mask,
        object_score_logits: tensor(decoded.object_score_logits.data, [1, 1]), binarize: tensor([prompt ? 1 : 0], []),
      });
      const entry = { step: step++, tokens: mem.memory_tokens.data, pos: mem.memory_pos.data, pointer: decoded.object_pointer.data };
      if (prompt) anchor = entry;
      recent.push(entry);
      if (recent.length > 15) recent.shift();
    }
    const mask = decoded.high_res_mask.data;
    for (let i = 0; i < pixels; i++) rgba.data[4 * i + 3] = mask[i] > 0 ? 255 : 0;
    ctx.putImageData(rgba, 0, 0);
    return { png: canvas.toDataURL('image/png'), backend: [...new Set(Object.values(visionBackends()))].join(' / ') };
  };
}
