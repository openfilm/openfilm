// @ts-check
// The planner of the native compositors, and the Mac's. Plan with the actual film DOM, then stream the original
// footage through VideoToolbox and Metal to the requested delivery encoder. Any other computer's is in draw-encode.mjs.
import { spawn } from 'node:child_process';
import { composes } from 'openfilm/kernel/compose';
import { metalExecutable } from 'openfilm/kernel/macos-metal';
import { encodeDrawn } from './draw-encode.mjs';
import { drawListFault } from './draw-list.mjs';
import { srcHref } from './film-doc.mjs';
import { fileOf, kill } from './shared.mjs';
import { framesIn } from './direct.mjs';
import { encoderWait } from './encoder-wait.mjs';
import { metalDeliverySettings, tryMetalDelivery } from './metal-delivery.mjs';
import { pageStream } from './metal-live.mjs';
import { metalBehind, metalLook } from './metal-look.mjs';
import { ffmpegRate } from './rate.mjs';

const number = /^(-?(?:\d*\.)?\d+)(px|%)$/;
/** @param {string} value @param {number} size */
function length(value, size) {
  const m = number.exec(value);
  if (!m) throw new Error('unsupported length');
  return Number(m[1]) * (m[2] === '%' ? size / 100 : 1);
}

// Keep the CSS primitives separate. The order of clipping, brightness and
// saturation affects highlights, even for a chain with no spatial effects.
const effects = ['contrast', 'brightness', 'saturate', 'sepia', 'hue-rotate'];
/** @param {string} css */
function filters(css) {
  const values = [];
  for (const op of css === 'none' ? [] : css.split(' ')) {
    const m = /^([a-z-]+)\((-?(?:\d*\.)?\d+)(deg)?\)$/.exec(op);
    const id = m && effects.indexOf(m[1]) + 1;
    if (!id || (id === 5) !== !!m[3] || values.length >= 24) throw new Error('unsupported filter');
    const v = Number(m[2]), a = v * Math.PI / 180;
    values.push(id, v, id === 5 ? Math.cos(a) : 0, id === 5 ? Math.sin(a) : 0);
  }
  return values.concat(Array(24 - values.length).fill(0));
}

// Fixed-size float4 blocks match Layer in metal-render.swift. Accept only
// computed CSS shapes with a defined coverage function in that shader.
/** @param {import('./metal-layers.mjs').PlainLayer} layer @param {number} [raster] */
export function metalParams({ box, position, scale, opacity, blend, filter, clip, mask }, raster = 1) {
  const [, , w, h] = box;
  if (box.length !== 4 || position.length !== 2 || !(w > 0 && h > 0 && scale > 0) ||
      !['normal', 'screen'].includes(blend)) throw new Error('unsupported placement');
  const bounds = [0, 0, 0, 0], quad = [0, 0, 0, 0, 0, 0, 0, 0], ellipse = [0, 0, 0, 0];
  let shape = 0, inner = 0, outer = 1;
  if (clip !== 'none') {
    clip = clip.replace(/calc\(0% \+ ([\d.]+px)\)/g, '$1');
    const inset = /^inset\(([^()]+)\)$/.exec(clip);
    const circle = /^circle\(([\d.]+px) at (\S+) (\S+)\)$/.exec(clip);
    const polygon = /^polygon\(([^()]+)\)$/.exec(clip);
    if (inset) {
      const sides = inset[1].split(' ');
      if (sides.length > 4) throw new Error('unsupported inset');
      const [top, right = top, bottom = top, left = right] = sides;
      bounds.splice(0, 4, length(left, w), length(top, h), w - length(right, w), h - length(bottom, h));
      if (bounds[2] <= bounds[0] || bounds[3] <= bounds[1] || scale !== 1) throw new Error('unsupported inset');
      shape = 1;
    } else if (circle) {
      bounds.splice(0, 3, length(circle[2], w), length(circle[3], h), length(circle[1], w));
      shape = 2;
    } else if (polygon) {
      const points = polygon[1].split(/,\s*/).map(p => {
        const pair = p.split(' ');
        if (pair.length !== 2) throw new Error('unsupported polygon');
        return [length(pair[0], w), length(pair[1], h)];
      });
      if (points.length !== 4 || !points.every(([x, y], i) => {
        const [a, b] = points[(i + 1) % 4], [c, d] = points[(i + 2) % 4];
        return (a - x) * (d - y) > (b - y) * (c - x);
      })) throw new Error('unsupported polygon');
      quad.splice(0, 8, ...points.flat());
      shape = 3;
    } else throw new Error('unsupported clip');
  }
  if (mask !== 'none') {
    const gradient = /^radial-gradient\((?:ellipse )?(\S+) (\S+) at (\S+) ([^,]+), rgb\(0, 0, 0\) ([\d.]+)%, rgba\(0, 0, 0, 0\) ([\d.]+)%\)$/.exec(mask);
    if (!gradient) throw new Error('unsupported mask');
    ellipse.splice(0, 4, length(gradient[3], w), length(gradient[4], h), length(gradient[1], w), length(gradient[2], h));
    inner = Number(gradient[5]) / 100;
    outer = Number(gradient[6]) / 100;
    if (!(outer > inner && ellipse[2] > 0 && ellipse[3] > 0)) throw new Error('invalid mask');
  }
  // Round inset edges in delivery pixels. Position, opacity, scale and filter
  // coefficients are dimensionless and do not follow the raster.
  const pixels = (/** @type {number} */ n) => n * raster;
  const rect = bounds.map(pixels);
  if (shape === 1) {
    rect[0] = Math.floor(rect[0] + 1e-6);
    rect[1] = Math.floor(rect[1] + 1e-6);
    rect[2] = Math.ceil(rect[2] - 1e-6);
    rect[3] = Math.ceil(rect[3] - 1e-6);
  }
  const values = [...box.map(pixels), ...position, 0, 0, scale, opacity, Number(blend === 'screen'), 0,
    ...rect, ...quad.map(pixels), ...ellipse.map(pixels), inner, outer, shape, 0, ...filters(filter)];
  if (values.length !== 56 || !values.every(Number.isFinite)) throw new Error('invalid layer');
  return values;
}

/** The photos a compositor reads: a HEIC on a Mac alone, as the PNG its page shows. */
export const PHOTO = /\.(?:png|jpe?g|webp|gif|hei[cf])$/i;
/** Whether the compositor can draw it. @param {import('./metal-layers.mjs').MetalLayer} layer @param {number} raster
 * @param {{ w: number, h: number }} size The delivery's. */
export function drawable(layer, raster, { w, h }) {
  try {
    if (layer.look) metalLook(layer.look, raster, [w, h]); else metalParams(layer, raster);
    if (layer.behind) metalBehind(layer.behind, layer.look ?? layer, raster, [w, h]);
    return true;
  } catch { return false; }
}

/** @typedef {({ movie: number, params: number[], fit?: 'contain'|'fill' } | { movie: number, look?: number, size: [number, number] }
 *   | { still: number, look?: number } | {}) & { grade?: number, matrix?: number, behind?: Laid }} Drawn No look: only what is behind it shows. A page of
 *   one color is nothing else.
 * @typedef {Omit<NonNullable<ReturnType<typeof metalBehind>>, 'look'> & { look: number }} Laid */

/** Whether plain footage hides all there is under it. @param {import('./metal-layers.mjs').MetalLayer | undefined} layer @param {[number, number]} stage */
const covers = (layer, [w, h]) => !!layer && !layer.look && !layer.behind && layer.opacity === 1 && layer.blend === 'normal' && layer.clip === 'none' && layer.mask === 'none'
  && layer.fit !== 'contain' && layer.scale >= 1 && layer.box[0] <= 0 && layer.box[1] <= 0 && layer.box[0] + layer.box[2] >= w && layer.box[1] + layer.box[3] >= h;

/** What a clip's picture goes through, by its file and the tables it says. @param {string} file @param {string[]} [luts] */
export const colorKey = (file, luts = []) => [file, ...luts].join('\0');

// Join contiguous reads across edits of the same source, even if the picture
// moves between tracks. Never hold a decoder open across a gap in the timeline.
// The Mac's reader steps over what fast footage leaves out: half a second at most, as opening it anew costs no more.
/** @param {import('./metal-layers.mjs').MetalLayer[][]} layers @param {string} root @param {string} entry
 * @param {Set<string>} plain @param {number} fps @param {number} [scale]
 * @param {{ size: {w:number,h:number}, heic?: Map<string, string>, colors?: import('./metal-timeline.mjs').Colors, inks?: Map<string, string>,
 *   late?: Map<string, number>, ground?: import('./metal-layers.mjs').Ground }} [looks] The delivery's size, for a
 *   compositor that draws looks, the picture read for each HEIC, how each clip's numbers become colors, the color of each
 *   flat page, by its clip, when a movie's first picture comes, and what the stage is under them all. */
export function metalPlan(layers, root, entry, plain, fps, scale = 1, looks) {
  /** @type {{file: string, times: number[]}[]} */
  const movies = [];
  /** @type {{file: string, size: [number, number]}[]} */
  const stills = [];
  /** @type {string[][]} */
  const grades = [];
  // A clip that stands still is one look for all its frames.
  /** @type {Map<string, number>} */
  const drawn = new Map();
  /** @type {number[][]} */
  const table = [];
  /** @type {Map<string, string>} */
  const sources = new Map();
  /** @param {number[]} values */
  const look = (values) => {
    const key = values.join(), index = drawn.get(key) ?? table.push(values) - 1;
    drawn.set(key, index);
    return index;
  };
  /** A color over the whole stage. @param {string} color @param {[number, number]} stage @param {{ opacity: number, blend: string }} [how] */
  const filled = (color, stage, how = { opacity: 1, blend: 'normal' }) => {
    const ink = looks && metalBehind({ w: 1, h: 1, plain: true, clear: null, color, stage, filter: 'none' }, how, scale, [looks.size.w, looks.size.h]);
    return ink ? [{ behind: { ...ink, look: look(ink.look) } }] : [];
  };
  /** @param {string} src */
  const source = (src) => {
    const file = sources.get(src) ?? fileOf(root, entry, srcHref(src));
    sources.set(src, file);
    return file;
  };
  // Before a movie's first picture a Mac's browser shows none.
  const late = looks?.late?.size ? looks.late : null;
  /** @param {import('./metal-layers.mjs').MetalLayer} layer */
  const begun = (layer) => !late || !!layer.look?.still || layer.time >= (late.get(source(layer.src)) ?? 0);
  /** @type {number[]} */
  let previous = [];
  // Only identical objects shared by one sample qualify. A different crop, mask or frame has its own object.
  /** @type {WeakMap<import('./metal-layers.mjs').MetalLayer, Drawn>} */
  const photos = new WeakMap();
  const frames = layers.map(all => {
    const frame = all.filter(begun);
    if (frame.length > (looks ? 16 : 3)) throw new Error('too many layers');
    /** @type {number[]} */
    const reading = [];
    /** @type {Drawn[]} */
    const current = looks?.ground && !covers(frame[0], looks.ground.stage) ? filled(looks.ground.color, looks.ground.stage) : [];
    for (let layer of frame) {
      if (layer.look && 'flat' in layer) {
        const color = looks?.inks?.get(layer.id);
        if (!color) throw new Error('unsupported page');
        current.push(...filled(color, layer.look.box, layer.look));
        continue;
      }
      const photo = photos.get(layer);
      if (photo) { current.push(photo); continue; }
      const file = source(layer.src);
      const back = layer.behind && looks ? metalBehind(layer.behind, layer.look ?? layer, scale, [looks.size.w, looks.size.h]) : null;
      if (back?.together) {
        // The two of them have the clip's opacity and blend: itself it lies whole on what is behind it.
        if (!layer.look && back.ink && back.ink[3] < 1) throw new Error('unsupported fill');
        const alone = { opacity: 1, blend: 'normal' };
        layer = layer.look ? { ...layer, look: { ...layer.look, ...alone } } : { ...layer, ...alone };
      }
      const values = layer.look && looks ? metalLook(layer.look, scale, [looks.size.w, looks.size.h]) : null;
      if (layer.look && !values && !back) continue; // nothing of it to be seen
      const shows = { ...(values ? { look: look(values) } : {}), ...(back ? { behind: { ...back, look: look(back.look) } } : {}) };
      if (layer.look?.still) {
        if (!PHOTO.test(file)) throw new Error('unsupported photo');
        const shown = looks?.heic?.get(file) ?? file;
        const still = stills.findIndex(s => s.file === shown);
        const picture = { still: still < 0 ? stills.push({ file: shown, size: layer.look.natural }) - 1 : still, ...shows };
        photos.set(layer, picture);
        current.push(picture);
        continue;
      }
      const t = layer.time, colors = looks?.colors?.get(colorKey(file, layer.luts));
      if ((!colors && (layer.luts || colors === null || !plain.has(file))) || !/\.(?:mp4|mov|m4v)$/i.test(file) || !Number.isSafeInteger(t) || t < 0)
        throw new Error('unsupported footage');
      const tables = colors?.tables, known = tables ? grades.findIndex(g => g.join('\0') === tables.join('\0')) : -1;
      const color = { ...(colors?.matrix ? { matrix: colors.matrix } : {}), ...(tables ? { grade: known < 0 ? grades.push(tables) - 1 : known } : {}) };
      const last = previous.findIndex(m => {
        const times = movies[m].times;
        const gap = t - times[times.length - 1];
        return movies[m].file === file && gap >= 0 && gap <= Math.max(Math.ceil(2e6 / fps), looks ? 5e5 : 0);
      });
      const movie = last < 0 ? movies.push({ file, times: [] }) - 1 : previous.splice(last, 1)[0];
      movies[movie].times.push(t);
      reading.push(movie);
      if (layer.look) current.push({ movie, size: layer.look.natural, ...shows, ...color });
      else current.push({ movie, params: metalParams(layer, scale), ...(layer.fit ? { fit: layer.fit } : {}), ...shows, ...color });
    }
    previous = reading;
    return current;
  });
  if (movies.length > 128 || stills.length > 256 || grades.length > 64) return null;
  return { movies, frames, ...(looks && scale !== 1 ? { raster: scale } : {}), ...(table.length ? { looks: table } : {}), ...(stills.length ? { stills } : {}),
    ...(grades.length ? { grades } : {}) };
}

/** @typedef {NonNullable<ReturnType<typeof metalPlan>> & {width:number, height:number,
 * draftLayer?:boolean, requireHardwareDecoder?:boolean, overlay?:string, overlays?:string[], overlayIndices?:number[],
 * live?: import('./metal-live.mjs').Live}} MetalPlan `live`: pages still to be drawn, in place of their pictures. */

/** Both versions take the same uncompressed picture. Only the size of the
 * entire film determines whether to use the bitrate version.
 * @param {{pix:string, video:string[], ceiling?: {video:string[]}}} format
 * @param {string} file @param {string} [rateFile] @param {string[]} [timing] */
export function deliveryOutputs(format, file, rateFile, timing = []) {
  return rateFile && format.ceiling
    ? ['-filter_complex', `[0:v]${format.pix},split[quality][rate]`, '-map', '[quality]', ...timing, ...format.video, file,
        '-map', '[rate]', ...timing, ...format.ceiling.video, rateFile]
    : ['-vf', format.pix, ...timing, ...format.video, file];
}

// A renderer can serve many clips. A pre-alpha helper is unsuitable for
// all isolated layers, but can still render opaque delivery movies.
let opaqueOnly = '';

/** A mixed render still needs a full scan. Only use exact alpha data when
 * every interval was produced and verified by the compositor.
 * @typedef {{frames:number, spans:{opaque:boolean,from:number,to:number}[], crop:{x:number,y:number,w:number,h:number}|null}} Coverage
 * @param {{a:number,b:number}[]} chunks @param {Map<{a:number,b:number},Coverage>} byChunk */
export function layerCoverage(chunks, byChunk) {
  /** @type {Coverage} */
  const result = { frames: 0, spans: [], crop: null };
  let left = Infinity, top = Infinity, right = 0, bottom = 0;
  for (const c of chunks) {
    const data = byChunk.get(c);
    if (!data || data.frames !== c.b - c.a || !data.spans.length) return null;
    for (const span of data.spans) {
      const last = result.spans.at(-1);
      if (last?.opaque === span.opaque) last.to = result.frames + span.to;
      else result.spans.push({ opaque: span.opaque, from: result.frames + span.from, to: result.frames + span.to });
    }
    if (data.crop) {
      const { x, y, w, h } = data.crop;
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x + w); bottom = Math.max(bottom, y + h);
    }
    result.frames += data.frames;
  }
  if (right > left && bottom > top) result.crop = { x: left, y: top, w: right - left, h: bottom - top };
  return result;
}

/** @param {MetalPlan} plan @param {string} file
 * @param {{rate: {fps:number,num:number,den:number}, format: {pix: string, video: string[], ceiling?: {bits:number, video:string[]}},
 * signal?: AbortSignal, onFrame: () => void, timeoutMs?:number, rateFile?:string, singlePart?:boolean}} options */
export async function encodeMetal(plan, file, options) {
  const fault = drawListFault(plan);
  if (fault) throw new Error('plan: ' + fault);
  if (composes() && !plan.draftLayer && !plan.live) return encodeDrawn(plan, file, options);
  const { signal, onFrame } = options;
  const exe = await encoderWait(metalExecutable(), { signal, timeoutMs: 120_000 });
  signal?.throwIfAborted();
  if (plan.draftLayer && exe === opaqueOnly) throw new Error('compositor lacks alpha support');
  const delivery = metalDeliverySettings(plan, options);
  let reported = 0;
  if (delivery) {
    if (await tryMetalDelivery(exe, plan, file, { ...options, onFrame() { reported++; onFrame(); } },
      delivery, (sample, output, test) => encodePipe(exe, sample, output, test))) return;
    signal?.throwIfAborted();
  }
  return encodePipe(exe, plan, file, options, reported);
}

/** @param {string} exe @param {MetalPlan} plan @param {string} file
 * @param {Parameters<typeof encodeMetal>[2]} options @param {number} [reported] */
async function encodePipe(exe, plan, file, options, reported = 0) {
  const { rate, format, signal, onFrame, timeoutMs, rateFile } = options;
  const alive = { at: Date.now() };
  /** @type {import('node:child_process').ChildProcess[]} */
  const children = [];
  /** @type {Promise<void>[]} */
  const exits = [];
  let written = 0;
  /** @type {{opaque:boolean,from:number,to:number}[]} */
  const spans = [];
  let left = plan.width, top = plan.height, right = 0, bottom = 0;
  /** @param {string} line */
  function coverage(line) {
    if (!/^\+\d+ \d+ \d+ \d+ \d+$/.test(line)) return false;
    const [min, x, y, x2, y2] = line.slice(1).split(' ').map(Number);
    if (min > 255 || x > plan.width || y > plan.height || x2 > plan.width || y2 > plan.height
      || (min && (x || y || x2 !== plan.width || y2 !== plan.height))) return false;
    const last = spans.at(-1), opaque = min === 255;
    if (last?.opaque === opaque) last.to++;
    else spans.push({ opaque, from: written, to: written + 1 });
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x2); bottom = Math.max(bottom, y2);
    return true;
  }
  /** @param {string} cmd @param {string[]} args @param {import('node:child_process').StdioOptions} stdio */
  function start(cmd, args, stdio) {
    const child = spawn(cmd, args, { stdio });
    children.push(child);
    let error = '';
    exits.push(new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve() : reject(new Error(cmd === 'ffmpeg'
        ? 'ffmpeg: ' + (error.trim() || 'encoder exited with ' + code) : error.trim() || 'compositor failed')));
    }));
    child.stderr?.setEncoding('utf8');
    let pending = '';
    child.stderr?.on('data', data => {
      const lines = (pending + data).split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        // An older helper ignores draftLayer and flattens onto black. Only
        // accept the explicit alpha acknowledgement for every isolated frame.
        if (cmd === exe && plan.draftLayer && line === '.') {
          opaqueOnly = exe;
          kill(child);
          return;
        }
        if (cmd === exe && (plan.draftLayer ? coverage(line) : line === '.')) {
          written++;
          pages?.through();
          alive.at = Date.now();
          if (written > reported) onFrame();
        } else error = (error + line + '\n').slice(-1024);
      }
    });
    return child;
  }
  const { live, ...job } = plan;
  /** @type {Awaited<ReturnType<typeof pageStream>> | null} */
  let pages = null;
  try {
    if (live) pages = await pageStream(live, { signal, timeoutMs, alive });
    const gpu = start(exe, [], ['pipe', 'pipe', 'pipe']);
    if (!gpu.stdin || !gpu.stdout) throw new Error('missing compositor pipe');
    gpu.stdin.on('error', () => {}); // a rejected plan closes stdin early
    // Give ffmpeg the other end of the helper's socket directly. Raw frames
    // never pass through JS and cannot build up in the renderer's heap.
    start('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-xerror', '-f', 'rawvideo', '-pix_fmt', 'bgra',
      '-video_size', plan.width + 'x' + plan.height, '-framerate', ffmpegRate(rate), '-i', 'pipe:0',
      ...deliveryOutputs(format, file, rateFile)], [gpu.stdout, 'ignore', 'pipe']);
    gpu.stdout.destroy();
    if (pages) {
      for (const exit of exits) exit.then(() => pages?.stop(new Error('compositor ended')), (error) => pages?.stop(error));
      gpu.stdin.write(`${JSON.stringify({ ...job, pages: pages.memory })}\n`);
      await pages.run(gpu.stdin);
    } else gpu.stdin.end(JSON.stringify(job));
    await encoderWait(Promise.all(exits), { signal, timeoutMs, alive });
    if (written !== plan.frames.length) throw new Error('incomplete picture');
    const counts = await Promise.all((rateFile ? [file, rateFile] : [file]).map(p => framesIn(p, signal)));
    if (counts.some(n => n !== written)) throw new Error('ffmpeg: incomplete encode');
    if (plan.draftLayer) return { frames: written, spans, crop: right > left && bottom > top
      ? { x: left, y: top, w: right - left, h: bottom - top } : null };
  } finally {
    for (const child of children) kill(child);
    await Promise.allSettled(exits);
    await pages?.close();
  }
}
