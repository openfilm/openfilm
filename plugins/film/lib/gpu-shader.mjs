// RGB values from texture_external already include the browser's conversion to sRGB.
// Keep the 56-float layer layout shared with metalParams and metal-render.swift.
const common = /* wgsl */ `
struct Layer {
  box: vec4f,
  uv: vec4f,
  style: vec4f,
  clip: vec4f,
  ab: vec4f,
  cd: vec4f,
  ellipse: vec4f,
  mask: vec4f,
  fx: array<vec4f, 6>,
}
struct Params {
  info: vec4u,
  layers: array<Layer, 3>,
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var video0: texture_external;
@group(0) @binding(2) var video1: texture_external;
@group(0) @binding(3) var video2: texture_external;
@group(0) @binding(4) var linearSampler: sampler;
@group(0) @binding(5) var overlay: texture_2d<f32>;
@group(0) @binding(6) var<storage, read_write> packed: array<u32>;

fn grade(c: vec3f, f: vec4f) -> vec3f {
  let a = f.y;
  if (f.x == 1.0) { return (c - 0.5) * a + 0.5; }
  if (f.x == 2.0) { return c * a; }
  let gray = vec3f(dot(c, vec3f(.213, .715, .072)));
  if (f.x == 3.0) { return mix(gray, c, a); }
  if (f.x == 4.0) {
    let sepia = vec3f(dot(c, vec3f(.393, .769, .189)), dot(c, vec3f(.349, .686, .168)),
                      dot(c, vec3f(.272, .534, .131)));
    return mix(c, sepia, a);
  }
  let perp = vec3f(dot(c, vec3f(-.213, -.715, .928)), dot(c, vec3f(.143, .140, -.283)),
                   dot(c, vec3f(-.787, .715, .072)));
  return mix(gray, c, f.z) + perp * f.w;
}

fn sampleGraded(video: texture_external, st: vec2f, l: Layer) -> vec3f {
  var rgb = saturate(textureSampleBaseClampToEdge(video, linearSampler, st).rgb);
  for (var i = 0u; i < 6u; i++) {
    let f = l.fx[i];
    if (f.x == 0.0) { break; }
    rgb = saturate(grade(rgb, f));
  }
  return rgb;
}

fn withOverlay(pixel: vec2u, c: vec3f) -> vec3f {
  if (params.info.w > 0u) {
    let ink = textureLoad(overlay, pixel, 0);
    return saturate(c * (1.0 - ink.a) + ink.rgb);
  }
  return saturate(c);
}
`;

const composite = /* wgsl */ `
fn edge(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let d = normalize(b - a);
  return dot(p - a, vec2f(-d.y, d.x));
}

fn draw(base: vec3f, pos: vec2f, l: Layer, video: texture_external) -> vec3f {
  let size = l.box.zw;
  let origin = l.box.xy + size * (0.5 - l.style.x * 0.5);
  // Snap half pixels away from zero as the Metal geometry does.
  let p = (pos - sign(origin) * floor(abs(origin) + 0.5)) / l.style.x;
  if (any(p < vec2f(0)) || any(p >= size)) { return base; }
  var alpha = l.style.y;
  if (l.mask.z == 1.0) {
    if (any(p < floor(l.clip.xy)) || any(p >= ceil(l.clip.zw))) { return base; }
  } else if (l.mask.z == 2.0) {
    alpha *= saturate((l.clip.z - distance(p, l.clip.xy)) * l.style.x + 0.5);
  } else if (l.mask.z == 3.0) {
    let d = min(min(edge(p, l.ab.xy, l.ab.zw), edge(p, l.ab.zw, l.cd.xy)),
                min(edge(p, l.cd.xy, l.cd.zw), edge(p, l.cd.zw, l.ab.xy)));
    alpha *= saturate(d * l.style.x + 0.5);
  }
  if (l.ellipse.z > 0.0) {
    let r = length((p - l.ellipse.xy) / l.ellipse.zw);
    alpha *= saturate((l.mask.y - r) / (l.mask.y - l.mask.x));
  }
  if (alpha <= 0.0) { return base; }
  var st: vec2f;
  if (l.uv.z < 0.0) {
    let local = pos - l.uv.xy;
    if (any(local < vec2f(0)) || any(local >= -l.uv.zw)) { return base; }
    st = local / -l.uv.zw;
  } else {
    st = l.uv.xy + (p / size) * l.uv.zw;
  }
  var rgb = sampleGraded(video, st, l);
  if (l.style.z == 1.0) { rgb = 1.0 - (1.0 - base) * (1.0 - rgb); }
  return mix(base, rgb, alpha);
}

fn color(pixel: vec2u) -> vec3f {
  let p = vec2f(pixel) + 0.5;
  var c = vec3f(0);
  if (params.info.z > 0u) { c = draw(c, p, params.layers[0], video0); }
  if (params.info.z > 1u) { c = draw(c, p, params.layers[1], video1); }
  if (params.info.z > 2u) { c = draw(c, p, params.layers[2], video2); }
  return withOverlay(pixel, c);
}

`;

// A full-frame opaque shot needs only one external texture. Keep the same
// pixel centres, filter order (including intermediate clamps) and UV average.
const scale = /* wgsl */ `
fn color(pixel: vec2u) -> vec3f {
  let l = params.layers[0];
  let p = (vec2f(pixel) + 0.5) / vec2f(params.info.xy);
  let st = select(l.uv.xy + p * l.uv.zw, p, l.uv.z < 0.0);
  return withOverlay(pixel, sampleGraded(video0, st, l));
}
`;

const pack = /* wgsl */ `
// Limited-range BT.709. Average the entire 2x2 block before quantizing either chroma channel.
fn luma(c: vec3f) -> f32 {
  return dot(c, vec3f(.2126, .7152, .0722));
}
fn uv(c: vec3f) -> vec2f {
  return 128.0 + (c.br - luma(c)) * vec2f(112.0 / .9278, 112.0 / .7874);
}
fn bytes(v: vec4f) -> u32 {
  let b = vec4u(floor(v + 0.5));
  return b.x | (b.y << 8u) | (b.z << 16u) | (b.w << 24u);
}

// One invocation writes two luma words and one interleaved UV word, without row padding.
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = id.xy * vec2u(4, 2);
  if (any(p >= params.info.xy)) { return; }
  var y0 = 0u;
  var y1 = 0u;
  var left = vec3f(0);
  var right = vec3f(0);
  // Keep a single copy of the layer and texture sampling code in the driver shader.
  for (var i = 0u; i < 8u; i++) {
    let x = i & 3u;
    let c = color(p + vec2u(x, i >> 2u));
    let b = u32(16.5 + 219.0 * luma(c)) << (8u * x);
    if (i < 4u) { y0 |= b; } else { y1 |= b; }
    if (x < 2u) { left += c; } else { right += c; }
  }
  let stride = params.info.x / 4u;
  let row = p.y * stride + id.x;
  packed[row] = y0;
  packed[row + stride] = y1;
  packed[(params.info.y + id.y) * stride + id.x] = bytes(vec4f(uv(left * .25), uv(right * .25)));
}
`;

export const COMPOSITE_WGSL = common + composite + pack;
export const SCALE_WGSL = common + scale + pack;

// Serialized into an isolated page. The caller owns the VideoFrames, in back-to-front layer order.
export async function createCompositor(width, height, overlays, shader, scaleShader = '', expectMasks = false, batchSize = 1) {
  if (!Number.isInteger(width) || width < 4 || width % 4 || !Number.isInteger(height) || height < 2 || height % 2) {
    throw new Error('NV12 requires a multiple of four pixels per row and even height');
  }
  let adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  if (!adapter || adapter.info?.isFallbackAdapter) adapter = await navigator.gpu?.requestAdapter();
  if (!adapter || adapter.info?.isFallbackAdapter) throw new Error('No hardware WebGPU adapter');
  const device = await adapter.requestDevice();
  let failure;
  device.lost.then(info => { failure = new Error(info.message || 'WebGPU device lost'); });
  device.addEventListener('uncapturederror', event => { failure = new Error(event.error.message); });
  const check = async () => {
    const error = await device.popErrorScope();
    if (error) throw new Error(error.message);
    if (failure) throw failure;
  };
  const compile = async code => {
    device.pushErrorScope('validation');
    try {
      const pipeline = await device.createComputePipelineAsync({
        layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' },
      });
      return { pipeline, layout: pipeline.getBindGroupLayout(0) };
    } finally { await check(); }
  };
  // Compile the smaller kernel while planning. A rejected specialization
  // or any complex shot can always use the full compositor on this device.
  const scaled = scaleShader && await compile(scaleShader).catch(() => null);
  // Compiling the mask pipeline on its first frame stalls all readers. When
  // the edit already mentions masks, overlap compilation with timeline planning.
  let full = scaled && !expectMasks ? null : await compile(shader);
  device.pushErrorScope('validation');
  const data = new ArrayBuffer(16 + 3 * 56 * 4);
  const info = new Uint32Array(data, 0, 4), values = new Float32Array(data, 16);
  const uniform = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bytes = width * height * 3 / 2;
  const output = device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  // Submit and release external textures one frame at a time, but map
  // adjacent NV12 frames together. No padding between frames or planes.
  const buffers = Array.from({ length: 2 }, () =>
    device.createBuffer({ size: batchSize * bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
  let turn = 0, used = 0;
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const blank = new VideoFrame(new Uint8Array(16), { codedWidth: 2, codedHeight: 2, format: 'RGBA', timestamp: 0 });
  // Retain recurring page overlays across cuts. The cache key is the PNG,
  // never a window-local index. Allocate slots lazily and overwrite the LRU.
  const capacity = Math.max(1, Math.min(4, Math.floor(64 * 1024 ** 2 / (width * height * 4))));
  function makeOverlay(real) {
    const texture = device.createTexture({ size: real ? [width, height] : [1, 1], format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    return { texture, view: texture.createView() };
  }
  const empty = makeOverlay(false);
  const ink = new Map();
  async function overlayFor(index) {
    if (index < 0) return empty.view;
    const key = overlays[index];
    let slot = ink.get(key);
    if (slot) ink.delete(key);
    else {
      const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(key)], { type: 'image/png' }),
        { premultiplyAlpha: 'premultiply' });
      try {
        if (image.width !== width || image.height !== height) throw new Error('Unexpected GPU overlay size');
        if (ink.size >= capacity) {
          const oldest = ink.keys().next().value;
          slot = ink.get(oldest);
          ink.delete(oldest);
        } else slot = makeOverlay(true);
        device.queue.copyExternalImageToTexture({ source: image }, { texture: slot.texture, premultipliedAlpha: true }, [width, height]);
      } finally { image.close(); }
    }
    ink.set(key, slot);
    return slot.view;
  }
  // A VideoFrame-backed external texture stays valid until the reader closes
  // that frame. The map never owns the frame or extends the decoder queue.
  const imported = new WeakMap();
  function external(source) {
    let texture = imported.get(source);
    if (!texture) {
      texture = device.importExternalTexture({ source });
      imported.set(source, texture);
    }
    return texture;
  }
  let lastGroup, previous = [];
  await check();
  return async function draw(layers, videoFrames, overlayIndex, pipelineRead = false, asBlob = false, flush = true) {
    if (failure) throw failure;
    if (layers.length > 3 || layers.length !== videoFrames.length || layers.some(l => l.params.length !== 56)
      || !Number.isInteger(overlayIndex) || overlayIndex < -1 || overlayIndex >= overlays.length) throw new Error('Invalid GPU layer plan');
    const p = layers[0]?.params;
    // A cover crop is wholly inside the texture. Contain uses negative
    // extents and only fills the output if it has no letterbox or offset.
    const simple = scaled && layers.length === 1 &&
      p[0] === 0 && p[1] === 0 && p[2] === width && p[3] === height &&
      ((p[6] > 0 && p[7] > 0) || (p[4] === 0 && p[5] === 0 && p[6] === -width && p[7] === -height)) &&
      p[8] === 1 && p[9] === 1 && p[10] === 0 && p[26] === 0 && p[30] === 0;
    if (!simple && !full) full = await compile(shader);
    const { pipeline, layout } = simple ? scaled : full;
    if (!used) device.pushErrorScope('validation');
    const overlay = overlayIndex < 0 ? empty.view : await overlayFor(overlayIndex);
    let changed = info[0] !== width || info[2] !== layers.length || info[3] !== Number(overlayIndex >= 0);
    info.set([width, height, layers.length, Number(overlayIndex >= 0)]);
    for (let i = 0; i < layers.length; i++) {
      const params = layers[i].params, offset = i * 56;
      for (let j = 0; j < 56 && !changed; j++) changed = !Object.is(values[offset + j], Math.fround(params[j]));
      if (changed) values.set(params, offset);
    }
    if (changed) device.queue.writeBuffer(uniform, 0, data, 0, 16 + layers.length * 56 * 4);
    const one = external(videoFrames[0] ?? blank);
    const two = videoFrames[1] ? external(videoFrames[1]) : one;
    const three = videoFrames[2] ? external(videoFrames[2]) : one;
    if (previous[0] !== layout || previous[1] !== one || previous[2] !== two || previous[3] !== three || previous[4] !== overlay) {
      const resources = [{ buffer: uniform }, one, two, three, sampler, overlay, { buffer: output }];
      const bindings = simple ? [0, 1, 4, 5, 6] : [0, 1, 2, 3, 4, 5, 6];
      lastGroup = device.createBindGroup({ layout, entries: bindings.map(binding => ({ binding, resource: resources[binding] })) });
      previous = [layout, one, two, three, overlay];
    }
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, lastGroup);
    pass.dispatchWorkgroups(Math.ceil(width / 32), Math.ceil(height / 16));
    pass.end();
    const readback = buffers[turn % buffers.length];
    encoder.copyBufferToBuffer(output, 0, readback, used, bytes);
    device.queue.submit([encoder.finish()]);
    used += bytes;
    if (!flush && used < batchSize * bytes) return { pixels: null, scaled: !!simple };
    const length = used;
    used = 0;
    turn++;
    const pixels = Promise.all([readback.mapAsync(GPUMapMode.READ, 0, length), check()]).then(() => {
      try {
        const range = readback.getMappedRange(0, length);
        // Blob snapshots the bytes before unmap detaches the range. Skip the intermediate copy for POSTs.
        return pipelineRead && asBlob ? new Blob([range]) : new Uint8Array(range.slice(0));
      } finally { readback.unmap(); }
    });
    pixels.catch(() => {});
    return pipelineRead ? { pixels, scaled: !!simple } : pixels;
  };
}
