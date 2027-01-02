// @ts-check
/**
 * Live grading in the page. A video clip graded by `--of-lut` (SPEC.md) plays a graded copy the host makes at the
 * file's own bit depth (seekable.mjs); until that copy is there, and while an editor shows a grade not written yet,
 * the clip is drawn through its grade here instead: each frame of the video as the browser decodes it (8 bits) through
 * the grade's 3D LUT, onto a canvas in the video's place with the video's CSS (followVideo). The two differ only in
 * the steps of a deep shadow's gradient (internal measurement: a peak of 1.7 codes here, 0.9 in the copy); the copy
 * takes over as soon as it is made. An export draws a video here only when its color moves (color-motion.mjs): a render
 * waits for every other copy first. A color that moves is a table at each of a few moments; a moment between two of them
 * is so much of one and so much of the other, mixed on the chip.
 *
 * A still whose grade the page's own filter cannot draw (hues moved apart, a LUT's cube: color/page-grade.mjs) is drawn
 * here too, in a preview and an export alike (drawPictureLut).
 *
 * A grade some layers of which work in a part of the picture alone (SPEC.md `--of-place`) comes as a table for each part
 * of it (color/placed.mjs), one over another in one texture, and each such layer's place as a picture (layer-mask.mjs):
 * a point goes through them one after another, as much through a layer as its place has there, preview and export alike.
 *
 * One WebGL2 context draws for every clip, then each clip's canvas takes a copy of the picture: a page keeps only 16
 * contexts at once, and the film's own pages need theirs.
 */
import { followVideo } from './video-effects.mjs';
import { decodedPicture } from './vision-preview.mjs';
import { samplePictureLut } from './color/page-grade.mjs';

/** @typedef {{ place: number | null, lo: number[], hi: number[] }} Stage */
/** @typedef {{ key: string, masks: Map<number, HTMLCanvasElement>, finish: { filter: string, mask: HTMLCanvasElement }[] }} Places the places of a grade's layers as they are now, drawn, by the layers' numbers; `finish`: the filters drawn in some of them after; `key`: what all of it is */
/** @typedef {{ size: number, data: Float32Array, key: string, domain?: 'cct', range?: readonly number[], over?: { data: Float32Array, key: string, stages?: Stage[] } | null, k?: number, moving?: string, stages?: Stage[], view?: boolean, places?: Places }} Lut a 3D LUT: size³ RGB triples, red fastest (`.cube` order), named by `key`; `over`, another of its size, `k` (0–1) of it mixed in; `moving`, which color that moves it is a moment of; `stages`: it is a table for each part of a grade (color/placed.mjs), `view`: that shows what a layer works on */

/** A picture drawn live is at most this many pixels on its long side: enough for any preview, and it keeps 4K at full speed. */
export const LIVE_SIDE = 1920;
/** LUTs kept on the chip at once, the last used first. */
const KEPT = 12;

const vertex = `#version 300 es
in vec2 point; out vec2 uv;
void main() { gl_Position = vec4(point, 0., 1.); uv = vec2((point.x + 1.) * .5, (1. - point.y) * .5); }`;
/* the LUT's grid is sampled at the centres of its first and last cells, as a grader's tools look one up */
const fragment = `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 uv; out vec4 color;
uniform sampler2D picture; uniform sampler3D lut; uniform sampler3D over; uniform float size; uniform float k;
uniform float cctMode; uniform vec2 cctRange;
vec3 cctToSrgb(vec3 y) {
  vec3 lo = max((y - 0.0729055341958355) / 10.5402377416545, vec3(0.));
  vec3 hi = max(exp2(y * 17.52 - 9.72), vec3(0.));
  vec3 outLin = mix(lo, hi, step(vec3(0.155251141552511), y));
  vec3 srgb = mix(outLin * 12.92, 1.055 * pow(max(outLin, vec3(1e-8)), vec3(1. / 2.4)) - 0.055, step(vec3(0.0031308), outLin));
  return clamp(srgb, 0., 1.);
}
void main() {
  vec4 p = texture(picture, uv);
  if (cctMode > 0.5) {
    /* a still's picture: sRGB→ACEScct before lookup into an ACEScct-grid LUT, ACEScct→sRGB after (pageLut) */
    vec3 c = clamp(p.rgb, 0., 1.);
    vec3 lin = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
    vec3 cct = mix(lin * 10.5402377416545 + 0.0729055341958355, (log2(max(lin, vec3(1e-8))) + 9.72) / 17.52, step(vec3(0.0078125), lin));
    vec3 u = clamp((cct - cctRange.x) / (cctRange.y - cctRange.x), 0., 1.);
    vec3 at = u * ((size - 1.) / size) + .5 / size;
    vec3 seen = cctToSrgb(texture(lut, at).rgb);
    if (k > 0.) seen = mix(seen, cctToSrgb(texture(over, at).rgb), k);
    color = vec4(seen, p.a);
    return;
  }
  vec3 at = clamp(p.rgb, 0., 1.) * ((size - 1.) / size) + .5 / size;
  vec3 seen = texture(lut, at).rgb;
  if (k > 0.) seen = mix(seen, texture(over, at).rgb, k);
  color = vec4(clamp(seen, 0., 1.), p.a);
}`;

/** The most parts a grade has: nine layers with a place, one that has none between each two, what comes before and after. */
const STAGES = 19;
/* the same for a grade in parts: as many tables along the texture's depth and one more, the grade without the layers that
   have a place, from which the picture differs by what they add to it */
const staged = `#version 300 es
precision highp float; precision highp sampler3D; precision highp sampler2DArray;
in vec2 uv; out vec4 color;
uniform sampler2D picture; uniform sampler3D lut; uniform sampler3D over; uniform sampler2DArray masks;
uniform float size; uniform float k; uniform int parts; uniform bool view;
uniform vec3 lo[${STAGES}]; uniform vec3 hi[${STAGES}]; uniform vec3 lo2[${STAGES}]; uniform vec3 hi2[${STAGES}]; uniform int place[${STAGES}];
float much[${STAGES}];
vec3 look(sampler3D t, vec3 c, vec3 a, vec3 b, int i) {
  vec3 at = clamp((c - a) / (b - a), 0., 1.) * (size - 1.) + .5;
  float depth = size * float(view ? parts : parts + 1);
  return texture(t, vec3(at.xy / size, (at.z + size * float(i)) / depth)).rgb;
}
vec3 part(vec3 c, int i) {
  vec3 seen = look(lut, c, lo[i], hi[i], i);
  return k > 0. ? mix(seen, look(over, c, lo2[i], hi2[i], i), k) : seen;
}
vec3 whole(vec3 c) {
  vec3 seen = look(lut, c, vec3(0.), vec3(1.), parts);
  return k > 0. ? mix(seen, look(over, c, vec3(0.), vec3(1.), parts), k) : seen;
}
vec3 through(vec3 c, bool placed) {
  for (int i = 0; i < parts; i++) {
    float m = place[i] < 0 ? 1. : placed ? much[i] : 0.;
    if (m > 0.) c = mix(c, part(c, i), m);
  }
  return c;
}
void main() {
  vec4 p = texture(picture, uv);
  vec3 c = clamp(p.rgb, 0., 1.);
  float any = 0.;
  for (int i = 0; i < parts; i++) { much[i] = place[i] < 0 ? 0. : texture(masks, vec3(uv, float(place[i]))).a; any = max(any, much[i]); }
  if (view) {
    float m = place[parts - 1] < 0 ? 1. : much[parts - 1];
    for (int i = 0; i < parts - 1; i++) c = mix(c, part(c, i), place[i] < 0 ? 1. : much[i]);
    color = vec4(clamp(part(c, parts - 1) * m, 0., 1.), p.a);
    return;
  }
  vec3 seen = whole(c);
  if (any > 0.) seen += through(c, true) - through(c, false);
  color = vec4(clamp(seen, 0., 1.), p.a);
}`;

/** @typedef {{ at: WebGLProgram, uniform: (name: string) => WebGLUniformLocation | null }} Drawing */
/** @type {{ gl: WebGL2RenderingContext, canvas: HTMLCanvasElement, plain: Drawing, staged: Drawing | null | undefined, masks: { texture: WebGLTexture, w: number, h: number, n: number, on: (HTMLCanvasElement | null)[], key: string } | null, program: (fragment: string) => Drawing | null } | null | undefined} */
let chip;
/** @type {Map<string, { texture: WebGLTexture | null, data: Float32Array }>} the LUTs on the chip, by key, the last used last, each with the
    data it holds */
const textures = new Map();
/** @type {Map<object, HTMLCanvasElement>} each clip's canvas */
const canvases = new Map();
/** @type {HTMLStyleElement | undefined} */
let style;

/** The shared context, made the first time; null where WebGL2 is not (the clip then shows its video as it is). */
function context() {
  if (chip !== undefined) return chip;
  const canvas = document.createElement('canvas');
  /* on the stronger graphics chip where a computer has two: every graded video's frames go through here */
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false, powerPreference: 'high-performance' });
  if (!gl) return (chip = null);
  canvas.addEventListener('webglcontextlost', () => {
    if (chip?.gl === gl) { chip = undefined; sources.clear(); textures.clear(); stills.clear(); }
  }, { once: true });
  const shader = (/** @type {number} */ type, /** @type {string} */ text) => {
    const s = /** @type {WebGLShader} */ (gl.createShader(type));
    gl.shaderSource(s, text);
    gl.compileShader(s);
    return s;
  };
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const program = (/** @type {string} */ text) => {
    const at = /** @type {WebGLProgram} */ (gl.createProgram());
    gl.attachShader(at, shader(gl.VERTEX_SHADER, vertex));
    gl.attachShader(at, shader(gl.FRAGMENT_SHADER, text));
    gl.bindAttribLocation(at, 0, 'point');
    gl.linkProgram(at);
    if (!gl.getProgramParameter(at, gl.LINK_STATUS)) { if (!gl.isContextLost()) console.warn(`a grade cannot be drawn here: ${gl.getProgramInfoLog(at)}`); return null; }
    gl.useProgram(at);
    ['picture', 'lut', 'over', 'masks'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(at, name), i));
    /** @type {Map<string, WebGLUniformLocation | null>} */
    const known = new Map();
    return { at, uniform: (/** @type {string} */ name) => { if (!known.has(name)) known.set(name, gl.getUniformLocation(at, name)); return known.get(name) ?? null; } };
  };
  const plain = program(fragment);
  if (!plain) return (chip = null);
  return (chip = { gl, canvas, plain, staged: undefined, masks: null, program });
}

/** The LUT a picture is drawn through next, both of them where it is between two; false where it cannot be. @param {NonNullable<typeof chip>} at @param {Lut} lut */
function useLut(at, lut) {
  const { gl } = at, k = lut.over ? lut.k ?? 0 : 0;
  const parts = lut.stages ?? null;
  if (parts && at.staged === undefined) at.staged = at.program(staged);
  if (parts && !at.staged) return false;
  const { at: program, uniform } = parts ? /** @type {Drawing} */ (at.staged) : at.plain;
  gl.useProgram(program);
  bindLut(gl, lut, gl.TEXTURE1);
  if (lut.over && k > 0) bindLut(gl, { ...lut.over, size: lut.size }, gl.TEXTURE2);
  gl.uniform1f(uniform('size'), lut.size);
  const range = lut.domain === 'cct' && lut.range;
  const cm = uniform('cctMode');
  if (cm) {
    gl.uniform1f(cm, range ? 1 : 0);
    if (range) gl.uniform2f(uniform('cctRange'), range[0], range[1]);
  }
  gl.uniform1f(uniform('k'), k);
  if (!parts) return true;
  /* a place not known yet has none of the picture */
  const numbers = [...new Set(parts.flatMap((p) => p.place ?? []))], masks = numbers.map((n) => lut.places?.masks.get(n) ?? null);
  bindMasks(at, masks, lut.places?.key ?? '');
  gl.uniform1i(uniform('parts'), parts.length);
  gl.uniform1i(uniform('view'), lut.view ? 1 : 0);
  gl.uniform1iv(uniform('place'), parts.map((p) => (p.place == null ? -1 : numbers.indexOf(p.place))));
  gl.uniform3fv(uniform('lo'), parts.flatMap((p) => p.lo));
  gl.uniform3fv(uniform('hi'), parts.flatMap((p) => p.hi));
  const next = (k > 0 && lut.over?.stages) || parts;
  gl.uniform3fv(uniform('lo2'), next.flatMap((p) => p.lo));
  gl.uniform3fv(uniform('hi2'), next.flatMap((p) => p.hi));
  return true;
}

/** Places as drawn, one over another in one texture, all at the size of the largest. @param {NonNullable<typeof chip>} at @param {(HTMLCanvasElement | null)[]} list @param {string} key */
function bindMasks(at, list, key) {
  const { gl } = at, w = Math.max(1, ...list.map((c) => c?.width ?? 0)), h = Math.max(1, ...list.map((c) => c?.height ?? 0)), n = Math.max(1, list.length);
  gl.activeTexture(gl.TEXTURE3);
  if (!at.masks || at.masks.w !== w || at.masks.h !== h || at.masks.n !== n) {
    if (at.masks) gl.deleteTexture(at.masks.texture);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, w, h, n);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, name, value);
    at.masks = { texture, w, h, n, on: [], key: '' };
  } else gl.bindTexture(gl.TEXTURE_2D_ARRAY, at.masks.texture);
  if (at.masks.key === key && key && at.masks.on.every((c, i) => c === list[i]) && at.masks.on.length === list.length) return;
  list.forEach((canvas, i) => {
    let from = canvas;
    if (!from || from.width !== w || from.height !== h) {
      levelled ??= document.createElement('canvas');
      levelled.width = w; levelled.height = h;
      if (canvas) /** @type {CanvasRenderingContext2D} */ (levelled.getContext('2d')).drawImage(canvas, 0, 0, w, h);
      from = levelled;
    }
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, from);
  });
  at.masks.on = [...list];
  at.masks.key = key;
}
/** @type {HTMLCanvasElement | undefined} where one of another size is brought to the others' */
let levelled;

/** @type {HTMLCanvasElement[]} */
const benches = [];
/**
 * What was drawn, with the finish of each layer that has a place drawn in it: the picture through its filter, laid over
 * as much of itself as the place has. The same canvas when there is none.
 * @param {HTMLCanvasElement} canvas @param {Lut} lut @returns {HTMLCanvasElement}
 */
function finished(canvas, lut) {
  if (!lut.places?.finish.length || lut.view) return canvas;
  const { width: w, height: h } = canvas;
  const [own, bench] = [0, 1].map((i) => { const c = (benches[i] ??= document.createElement('canvas')); if (c.width !== w) c.width = w; if (c.height !== h) c.height = h; return c; });
  const g = /** @type {CanvasRenderingContext2D} */ (own.getContext('2d')), b = /** @type {CanvasRenderingContext2D} */ (bench.getContext('2d'));
  g.globalCompositeOperation = 'copy';
  g.drawImage(canvas, 0, 0);
  g.globalCompositeOperation = 'source-over';
  for (const { filter, mask } of lut.places.finish) {
    b.globalCompositeOperation = 'copy';
    b.filter = filter;
    b.drawImage(own, 0, 0);
    b.filter = 'none';
    b.globalCompositeOperation = 'destination-in';
    b.drawImage(mask, 0, 0, w, h);
    g.drawImage(bench, 0, 0);
  }
  return own;
}

/**
 * `lut` on the chip, bound to `unit`; made once a key, and again when the key comes with other data: a grade's
 * files written again keep their key (its files' names) and are baked anew, and the texture of the grade before must
 * not stand for them (#645: a slider dragged showed the grade before the drag until its copy was made).
 * @param {WebGL2RenderingContext} gl @param {Lut} lut @param {number} unit
 */
function bindLut(gl, lut, unit) {
  const kept = textures.get(lut.key);
  const texture = kept ? kept.texture : gl.createTexture();
  if (!kept) {
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_3D, texture);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, lut.size, lut.size, lut.data.length / 3 / lut.size ** 2, 0, gl.RGB, gl.FLOAT, lut.data);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
    if (textures.size >= KEPT) {
      const [oldest, old] = textures.entries().next().value ?? [];
      if (oldest !== undefined) { gl.deleteTexture(old?.texture ?? null); textures.delete(oldest); }
    }
  } else {
    textures.delete(lut.key);
    if (kept.data !== lut.data) {
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_3D, texture);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, lut.size, lut.size, lut.data.length / 3 / lut.size ** 2, 0, gl.RGB, gl.FLOAT, lut.data);
    }
  }
  textures.set(lut.key, { texture, data: lut.data });
  gl.activeTexture(unit);
  gl.bindTexture(gl.TEXTURE_3D, texture);
}

/** A picture's own size: a video's frame, a still's pixels. @param {HTMLVideoElement | HTMLImageElement} el */
const sizeOf = (el) => (el instanceof HTMLImageElement ? { w: el.naturalWidth, h: el.naturalHeight } : { w: el.videoWidth, h: el.videoHeight });

// One resident picture per active layer. LRU eviction limits both small
// proxies and full-size camera surfaces; one larger picture can stand alone.
/** @type {Map<HTMLVideoElement, {texture:WebGLTexture, source:ReturnType<typeof decodedPicture>, w:number, h:number}>} */
const sources = new Map();
/** @param {WebGL2RenderingContext} gl @param {HTMLVideoElement} v @param {ReturnType<typeof decodedPicture>} source */
function bindPicture(gl, v, source) {
  const w = v.videoWidth, h = v.videoHeight;
  let slot = sources.get(v);
  sources.delete(v);
  let pixels = w * h;
  for (const entry of sources.values()) pixels += entry.w * entry.h;
  for (const [video, entry] of sources) {
    if (sources.size < 4 && pixels * 4 <= 64 * 1024 ** 2) break;
    pixels -= entry.w * entry.h;
    gl.deleteTexture(entry.texture);
    sources.delete(video);
  }
  gl.activeTexture(gl.TEXTURE0);
  if (!slot) {
    const texture = gl.createTexture();
    if (!texture) return false;
    slot = { texture, source: null, w: 0, h: 0 };
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [k, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, value);
  } else gl.bindTexture(gl.TEXTURE_2D, slot.texture);
  sources.set(v, slot);
  if (!source || slot.source !== source || slot.w !== w || slot.h !== h) {
    slot.source = null;
    if (slot.w === w && slot.h === h) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, v);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v);
    slot.source = source;
    slot.w = w;
    slot.h = h;
  }
  return true;
}
/** @param {HTMLVideoElement} video */
function stamp(video) {
  if (video.seeking || !video.currentSrc || !globalThis.VideoFrame) return null;
  let time;
  try {
    const frame = new VideoFrame(video);
    time = frame.timestamp;
    frame.close();
  } catch { return null; }
  return decodedPicture(video, time);
}

/** Where the picture is split between the video as it is (left) and graded (right), 0–1 across; null: graded whole. */
let split = /** @type {number | null} */ (null);
/** Split each graded video's picture at `x` (0–1 across), or not (null). @param {number | null} x */
export function setVideoSplit(x) { split = x; }

/** Draw into the one shared WebGL canvas. Its caller must take a snapshot
 * before yielding, since a second layer can draw here on this tick.
 * @param {HTMLVideoElement} v @param {Lut} lut @param {number} side @param {ReturnType<typeof stamp>} source
 */
function paint(v, lut, side, source) {
  const at = context();
  if (!at || at.gl.isContextLost() || v.readyState < 2 || !v.videoWidth) return null;
  const { gl, canvas } = at;
  const fit = Math.min(1, Math.min(side, gl.getParameter(gl.MAX_TEXTURE_SIZE)) / Math.max(v.videoWidth, v.videoHeight));
  const w = Math.max(1, Math.round(v.videoWidth * fit)), h = Math.max(1, Math.round(v.videoHeight * fit));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  gl.viewport(0, 0, w, h);
  if (!bindPicture(gl, v, source) || !useLut(at, lut)) return null;
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return canvas;
}

/** @type {HTMLCanvasElement | undefined} where a still is laid out at the size it is drawn at, turned as its file says */
let laid;
/** @type {Map<HTMLImageElement, { texture: WebGLTexture, source: ReturnType<typeof decodedPicture>, w: number, h: number }>} stills kept on the chip as laid out, while their color
    moves: each is drawn again for every picture, and laying it out is most of the work */
const stills = new Map();
const STILLS_KEPT = 3;
/** A still through `lut`, `side` pixels on its long side at most, in the shared canvas (see paint). @param {HTMLImageElement} img @param {Lut} lut @param {number} side */
function paintStillCpu(img, lut, side) {
  const fit = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
  laid ??= document.createElement('canvas');
  const w = laid.width = Math.max(1, Math.round(img.naturalWidth * fit));
  const h = laid.height = Math.max(1, Math.round(img.naturalHeight * fit));
  const ctx = /** @type {CanvasRenderingContext2D} */ (laid.getContext('2d', { willReadFrequently: true }));
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const image = ctx.getImageData(0, 0, w, h), px = image.data, a = [0, 0, 0], b = [0, 0, 0];
  const over = lut.over && { size: lut.size, data: lut.over.data, range: lut.range }, k = over ? lut.k ?? 0 : 0;
  for (let i = 0; i < px.length; i += 4) {
    samplePictureLut(lut, px[i] / 255, px[i + 1] / 255, px[i + 2] / 255, a);
    if (over && k) samplePictureLut(over, px[i] / 255, px[i + 1] / 255, px[i + 2] / 255, b);
    for (let c = 0; c < 3; c++) px[i + c] = (a[c] + k * (b[c] - a[c])) * 255;
  }
  ctx.putImageData(image, 0, 0);
  return laid;
}

/** A still through `lut`, `side` pixels on its long side at most, in the shared canvas (see paint). @param {HTMLImageElement} img @param {Lut} lut @param {number} side */
function paintStill(img, lut, side, source = decodedPicture(img, 0)) {
  const at = context();
  if (!at || at.gl.isContextLost()) return paintStillCpu(img, lut, side);
  const { gl, canvas } = at;
  const own = sizeOf(img);
  const fit = Math.min(1, Math.min(side, gl.getParameter(gl.MAX_TEXTURE_SIZE)) / Math.max(own.w, own.h));
  const w = Math.max(1, Math.round(own.w * fit)), h = Math.max(1, Math.round(own.h * fit));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  gl.viewport(0, 0, w, h);
  const kept = stills.get(img), again = source && kept?.source === source && kept.w === w && kept.h === h;
  if (kept && !again) dropStill(img);
  const texture = again ? kept.texture : gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  if (!again) {
    laid ??= document.createElement('canvas');
    laid.width = w; laid.height = h;
    const g = /** @type {CanvasRenderingContext2D} */ (laid.getContext('2d'));
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, w, h);
    for (const [k, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, value);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, laid);
    laid.width = laid.height = 0;
  }
  if (!useLut(at, lut)) return null;
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  if ((lut.over || lut.stages) && texture) {
    stills.delete(img);
    stills.set(img, { texture, source, w, h });
    for (const old of stills.keys()) if (stills.size > STILLS_KEPT) dropStill(old);
  } else if (!again) gl.deleteTexture(texture);
  return canvas;
}
/** A still no longer kept on the chip. @param {HTMLImageElement} img */
function dropStill(img) {
  const kept = stills.get(img);
  if (!kept) return;
  chip?.gl.deleteTexture(kept.texture);
  stills.delete(img);
}

/** @param {HTMLCanvasElement} own @param {HTMLCanvasElement} canvas @param {HTMLVideoElement | HTMLImageElement} v */
function copyTo(own, canvas, v) {
  const { width: w, height: h } = canvas;
  if (own.width !== w || own.height !== h) { own.width = w; own.height = h; }
  const draw = /** @type {CanvasRenderingContext2D} */ (own.getContext('2d'));
  draw.globalCompositeOperation = 'copy';
  draw.drawImage(canvas, 0, 0);
  if (split != null) {
    /* before and after: the frame as it is up to the line, a thin line between */
    const x = Math.round(split * w);
    draw.globalCompositeOperation = 'source-over';
    const of = sizeOf(v);
    if (x > 0) draw.drawImage(v, 0, 0, (x / w) * of.w, of.h, 0, 0, x, h);
    draw.fillStyle = 'rgba(255,255,255,0.85)';
    draw.fillRect(Math.max(0, x - Math.max(1, Math.round(w / 960))), 0, Math.max(1, Math.round(w / 480)), h);
  }
}

/** @type {WeakMap<object, {source:ReturnType<typeof stamp>, lut:Lut, split:number|null, side:number}>} */
const rendered = new WeakMap();
/** Whether two LUTs draw the same. @param {Lut} a @param {Lut} b */
const sameLut = (a, b) => a.data === b.data && (a.places?.key ?? '') === (b.places?.key ?? '') && (a.over?.data ?? null) === (b.over?.data ?? null) && (a.over ? a.k === b.k : true);

/** Clip `c`'s canvas, made the first time, its own picture hidden under it. @param {{ el: HTMLElement, id: string }} c */
function canvasOf(c) {
  let own = canvases.get(c);
  if (own) return own;
  if (!style) {
    style = document.head.appendChild(document.createElement('style'));
    style.textContent = 'video[data-film-lut-source], img[data-film-lut-source]{visibility:hidden!important}';
  }
  own = document.createElement('canvas');
  own.setAttribute('data-film-lut', c.id);
  own.style.pointerEvents = 'none';
  canvases.set(c, own);
  return own;
}

/**
 * Draw clip `c`'s video's current frame through `lut` in the video's place, at most `side` pixels on its long side (an
 * exact frame: all it has). False when it can't be drawn here.
 * @param {{ el: HTMLVideoElement, id: string, shown?: boolean }} c @param {Lut} lut
 */
export function drawVideoLut(c, lut, side = LIVE_SIDE) {
  const v = c.el;
  if (v.readyState < 2 || !v.videoWidth) return false;
  const source = stamp(v), last = rendered.get(c);
  let own = canvases.get(c);
  if (!own || !source || last?.source !== source || !sameLut(last.lut, lut) || last.split !== split || last.side !== side) {
    const canvas = paint(v, lut, side, source);
    if (!canvas) return false;
    own ??= canvasOf(c);
    copyTo(own, finished(canvas, lut), v);
    rendered.set(c, { source, lut, split, side });
  }
  if (!v.hasAttribute('data-film-lut-source')) v.setAttribute('data-film-lut-source', '');
  followVideo(c, own, { drawn: true });
  return true;
}

/**
 * Draw still clip `c`'s picture through `lut` in its place, at most `side` pixels on its long side; not `shown`, only for
 * what else is drawn from it (lutPicture). False when it can't be drawn here (it has not loaded, there is no WebGL2).
 * @param {{ el: HTMLImageElement, id: string }} c @param {Lut} lut @param {number} side
 */
export function drawPictureLut(c, lut, side, shown = true) {
  const img = c.el;
  if (!img.complete || !img.naturalWidth) return false;
  const source = decodedPicture(img, 0), last = rendered.get(c);
  let own = canvases.get(c);
  if (!own || !source || last?.source !== source || !sameLut(last.lut, lut) || last.split !== split || last.side !== side) {
    const canvas = paintStill(img, lut, side, source);
    if (!canvas) return false;
    own ??= canvasOf(c);
    copyTo(own, finished(canvas, lut), img);
    rendered.set(c, { source, lut, split, side });
  }
  if (!shown) { own.remove(); img.removeAttribute('data-film-lut-source'); return true; }
  if (!img.hasAttribute('data-film-lut-source')) img.setAttribute('data-film-lut-source', '');
  followVideo(c, own);
  return true;
}

/** Whether clip `c` is drawn here through `lut` now, or cannot be drawn here at all. @param {object} c @param {Lut} lut */
export const lutShown = (c, lut) => { const last = rendered.get(c); return !context() || Boolean(canvases.get(c)?.isConnected && last && sameLut(last.lut, lut)); };
/** What clip `c`'s canvas was drawn from last: another object each time it is drawn. @param {object} c @returns {object | undefined} */
export const lutDrawn = (c) => rendered.get(c);
/** Clip `c`'s picture as drawn here; undefined when it is not. @param {object} c @returns {HTMLCanvasElement | undefined} */
export const lutPicture = (c) => canvases.get(c);

let revision = 0;
/** @type {WeakMap<object, {lut:Lut, split:number|null, revision:number, capture:(side:number, picture?:ReturnType<typeof stamp>) => Promise<ImageBitmap>|null}>} */
const inputs = new WeakMap();
/** @type {HTMLCanvasElement|undefined} */
let comparison;

/** Match the order used by a graded playback copy. Color comes before
 * segmentation and retouching, with no second visible grade canvas. A color that moves is one input from picture to
 * picture, each with a revision of its own: what is being made of the last one goes on.
 * Revisions are page-local and must never reach the disk analysis cache.
 * @param {{el:HTMLVideoElement|HTMLImageElement}} c @param {Lut|null|undefined} lut
 */
export function gradeForEffects(c, lut) {
  if (!lut) { inputs.delete(c); return null; }
  const last = inputs.get(c);
  if (last && sameLut(last.lut, lut) && last.split === split) return last;
  if (last && lut.moving && last.lut.moving === lut.moving && last.split === split) { last.lut = lut; last.revision = ++revision; return last; }
  const input = {
    lut, split, revision: ++revision,
    capture(/** @type {number} */ side, /** @type {ReturnType<typeof stamp> | undefined} */ picture = undefined) {
      const el = c.el, still = el instanceof HTMLImageElement;
      const drawn = still ? paintStill(el, input.lut, side, picture) : paint(el, input.lut, side, picture === undefined ? stamp(el) : picture);
      if (!drawn) return null;
      const canvas = finished(drawn, input.lut);
      /* a still may be clear in places: its colors there are kept as they are */
      const fine = still ? /** @type {const} */ ({ premultiplyAlpha: 'none' }) : {};
      if (split == null) return createImageBitmap(canvas, fine);
      comparison ??= document.createElement('canvas');
      copyTo(comparison, canvas, el);
      return createImageBitmap(comparison, fine);
    },
  };
  inputs.set(c, input);
  return input;
}

/** Clip `c` off screen: its canvas hidden. @param {object} c */
export function hideVideoLut(c) {
  const own = canvases.get(c);
  if (own) own.style.visibility = 'hidden';
}

/** Clip `c` no longer drawn here (its copy came, or its grade went): its canvas gone, its own picture shown. @param {{ el: HTMLVideoElement | HTMLImageElement }} c */
export function clearVideoLut(c) {
  const slot = sources.get(/** @type {HTMLVideoElement} */ (c.el));
  if (slot) { chip?.gl.deleteTexture(slot.texture); sources.delete(/** @type {HTMLVideoElement} */ (c.el)); }
  dropStill(/** @type {HTMLImageElement} */ (c.el));
  canvases.get(c)?.remove();
  canvases.delete(c);
  rendered.delete(c);
  c.el.removeAttribute('data-film-lut-source');
}
