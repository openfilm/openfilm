// @ts-check
// The export clock is global. Only a bounded window of animation samples,
// overlay pixels and source readers exists at once, independent of film length.
import { readFile, stat } from 'node:fs/promises';
import { metalSource } from 'openfilm/kernel/seekable';
import { fileOf } from 'openfilm/kernel/media-links';
import { kindOf, readFilmFile, srcHref } from './film-doc.mjs';
import { metalLayers, metalWindows } from './metal-layers.mjs';
import { metalPlan } from './metal.mjs';
import { EMPTY_PAGE_FRAME } from './metal-pages.mjs';
import { CHUNK_SECONDS, chunkFrames } from './render-resume.mjs';
import { watchPagePlanning } from './host.mjs';

/** @typedef {import('./metal-layers.mjs').MetalWindow & { file?:string }} Clip
 * @typedef {{a:number,b:number,mode:'browser'|'metal'|'motion', files:Set<string>, pages:boolean}} Window
 * @typedef {{probe: import('./shared.mjs').OpenFilm, size: {w:number,h:number}, scale:number,
 * first:number, last:number, fps:number, end:number, plain:Set<string>, signal?:AbortSignal,
 * windowsIndex?:ReturnType<typeof import('./windows-pictures.mjs').createWindowsIndex>}} Context */

/** A page-only film has no footage to calibrate or compare. Its markup can
 * include captions. Keep authored scripts and canvases on the real stage.
 * @param {string|undefined} text */
export function pageFilm(text) {
  if (!text || !/<iframe\b/i.test(text)) return false;
  try {
    const { doc, problems } = readFilmFile(text);
    return !!doc && !problems.length && doc.tracks.every(t => t.clips.every(c => ['page','sound'].includes(kindOf(c) ?? '')));
  } catch { return false; }
}

/** A hint for batching, never permission to hold a frame. The transparent
 * tab decides from the actual DOM and the script it ran.
 * @param {string} path @param {AbortSignal} [signal] @param {boolean} [cssClock] @param {boolean} [surface] */
export async function pageBehavior(path, signal, cssClock = false, surface = false) {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > 128 * 1024) return 'moving';
    const text = await readFile(path, { encoding: 'utf8', signal });
    // The isolated tab cannot draw these. Avoid opening it and then paying
    // for a second seek on the regular stage for every second of a long page.
    if (/<(?:video|audio|iframe|object|embed)\b/i.test(text)) return 'browser';
    if (/<script\b[^>]*\bsrc\s*=/i.test(text)) return surface ? 'moving' : 'browser';
    // Only a single, unambiguous script pair qualifies for the static hint.
    // Count tags separately so a nonstandard closing tag cannot hide another script.
    const tags = [...text.matchAll(/<\/?script\b[^>]*>/gi)];
    const [open, close] = tags;
    if (tags.length !== 2 || open[0].startsWith('</') || close[0].toLowerCase() !== '</script>') return 'moving';
    const body = text.slice(open.index + open[0].length, close.index);
    if (!EMPTY_PAGE_FRAME.test(body) || /\bon[a-z]+\s*=|<meta\b[^>]*http-equiv|<(?:canvas|svg|img|link)\b/i.test(text)) return 'moving';
    if (cssClock && /@keyframes|\banimation[-\w]*\s*:/i.test(text)) {
      return /\b(?:url|image-set|paint)\s*\(|@import|\btransition[-\w]*\s*:/i.test(text) ? 'moving' : 'css';
    }
    return /@keyframes|\banimation\s*:/i.test(text) ? 'moving' : 'static';
  } catch { signal?.throwIfAborted(); return 'browser'; }
}

/** Sweep exact active intervals once. Coalesce cuts that use the same renderer.
 * Keep a short overlay between long video stretches local to that effect.
 * @param {Clip[]} clips @param {number} first @param {number} last @param {number} fps
 * @param {number} [gpuLimit] Frame budget of one Windows compositor page. */
export function metalChunks(clips, first, last, fps, gpuLimit = 0) {
  /** @type {Map<number, {add:Clip[],remove:Clip[]}>} */
  const events = new Map();
  const at = (/** @type {number} */ f) => {
    const event = events.get(f) ?? { add: [], remove: [] };
    events.set(f, event);
    return event;
  };
  at(first); at(last);
  for (const c of clips) {
    if (c.kind === 'sound' || c.b <= first || c.a >= last) continue;
    // A caption change adds a cut but does not by itself restart the encoder. The 40-cut limit
    // below bounds the number of unique overlays, including a dense run of highlighted words.
    for (const change of c.changes ?? []) if (first < change && change < last) at(change);
    at(Math.max(first, c.a)).add.push(c);
    at(Math.min(last, c.b)).remove.push(c);
  }
  const ticks = [...events.keys()].sort((a,b) => a-b);
  /** @type {Set<Clip>} */
  const active = new Set();
  /** @type {Window[]} */
  const chunks = [];
  const second = Math.max(1, Math.round(fps));
  /** @type {{start:number,end:number,mode:Window['mode'],files:string[],pages:boolean}[]} */
  const intervals = [];
  let browserFrames = 0;
  for (let i = 0; i + 1 < ticks.length; i++) {
    const start = ticks[i], end = ticks[i+1];
    const event = at(start);
    for (const c of event.remove) active.delete(c);
    for (const c of event.add) active.add(c);
    const layers = [...active], video = layers.filter(c => c.kind === 'video'), pages = layers.filter(c => c.kind === 'page' || c.kind === 'captions');
    const behind = pages.some(p => video.some(v => p.track >= v.track));
    const moving = pages.some(p => p.moving);
    const browser = !layers.length || video.length > 3 || behind || layers.some(c => c.blocked) || (!video.length && moving);
    const mode = browser ? 'browser' : moving ? 'motion' : 'metal';
    if (browser) browserFrames += end - start;
    intervals.push({ start, end, mode, files: video.flatMap(c => c.file ? [c.file] : []), pages: !!pages.length });
  }
  // A single native cut can sit inside thousands of browser shots. Size the browser jobs as in a regular
  // render to avoid restarting both encoders and capturing two warm-up frames every two seconds. Keep
  // short effects parallel even in a long film made mostly of footage.
  const browserMax = Math.min(600, chunkFrames(browserFrames, fps, 2));
  let cuts = 0;
  for (const { start, end, mode, files, pages } of intervals) {
    // Dynamic pages need a PNG per changed frame. A fixed drawing costs the
    // same whether it covers one or hundreds of frames.
    // A WebGPU job pays for a decoder and an encoder at each cut. Batch
    // two seconds of verified CSS, bounded by the transparent PNG budget.
    const motionLimit = gpuLimit ? Math.min(2 * second, 64) : Math.min(second, 32);
    const max = Math.min(gpuLimit || Infinity, mode === 'browser' ? browserMax
      : mode === 'motion' ? motionLimit : Math.min(600, CHUNK_SECONDS * second));
    for (let a = start; a < end;) {
      let c = chunks.at(-1);
      if (!c || c.mode !== mode || a - c.a >= max || cuts >= 40) {
        c = { a, b: a, mode, files: new Set(), pages: false };
        chunks.push(c);
        cuts = 0;
      }
      c.b = Math.min(end, c.a + max);
      for (const file of files) c.files.add(file);
      c.pages ||= pages;
      cuts++;
      a = c.b;
    }
  }
  return chunks;
}

/** No source decode, frame rendering or per-frame page scan during planning.
 * @param {Context} context @param {boolean} [whole] Require a native plan for every frame.
 * @param {boolean} [cuda] A resident movie has no NV12 readback budget. */
export async function planMetal(context, whole = false, cuda = false) {
  const { probe, plain, first, last, fps, end, signal } = context;
  const { film, site, root, entry } = probe;
  const captions = whole || (process.platform === 'darwin' && process.arch === 'arm64');
  const windows = await watchPagePlanning(film.page, metalWindows(film.page, first, last, fps, end, captions));
  signal?.throwIfAborted();
  if (!windows || site.usedExternal() || film.problems.length || film.externalRequests.size) return null;
  /** @type {Clip[]} */
  const clips = windows.map(c => ({ ...c }));
  // Windows cannot mix native and browser windows yet. A blocked layer (e.g.
  // a held JPEG) already rules it out before we reopen any network footage.
  if (whole && clips.some(c => c.kind !== 'sound' && (c.blocked || c.moving || !['video', 'page', 'captions'].includes(c.kind)))) return null;
  /** @type {Map<string,Clip[]>} */
  const sources = new Map();
  /** @type {Map<string, string>} */
  const resolved = new Map();
  for (const c of clips) {
    if (c.kind === 'sound' || c.kind === 'captions') continue;
    if (c.kind !== 'video' && c.kind !== 'page') { c.blocked = true; continue; }
    const href = srcHref(c.src);
    const file = resolved.get(href) ?? fileOf(root, entry, href);
    resolved.set(href, file);
    if (c.kind === 'video') {
      if (!plain.has(file)) return null;
      c.file = file;
    }
    const list = sources.get(file) ?? [];
    list.push(c);
    sources.set(file, list);
  }
  const iterator = sources.entries();
  let cuda709 = !!(whole && context.windowsIndex && clips.some(c => c.kind === 'video'));
  const hasCaptions = windows.some(c => c.kind === 'captions');
  /** @type {Set<string>} Only prime pages whose entire source has a single empty frame script. */
  const cssPaths = new Set();
  const check = async () => {
    for (const [file, list] of iterator) {
      signal?.throwIfAborted();
      if (list[0].kind === 'video') {
        if (!await metalSource(file, signal)) for (const c of list) c.blocked = true;
        else if (whole && context.windowsIndex) {
          // ffprobe metadata alone cannot guarantee seekable AVC packets.
          // Reject unsupported indexes while FFmpeg can still take the edit.
          try { if (!(await context.windowsIndex.get(file, signal)).limited709) cuda709 = false; }
          catch { signal?.throwIfAborted(); for (const c of list) c.blocked = true; }
        }
      } else {
        const behavior = await pageBehavior(file, signal, true);
        for (const c of list) {
          // Authored scripts can edit a sibling caption layer. Keep those intervals on the stage.
          if (behavior === 'browser' || ((whole || hasCaptions) && behavior === 'moving')) c.blocked = true;
          if (behavior === 'moving' || behavior === 'css') c.moving = true;
          if (behavior === 'css') cssPaths.add(new URL(srcHref(c.src), site.url + '/' + entry).pathname);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, sources.size) }, check));
  // Chromium can retain Blob references after the HTTP write has drained.
  // Bound cumulative NV12 traffic per page, including across short cuts.
  // Keep existing PNG limits for HTML and captions. For continuous footage
  // amortize decoder preroll and context creation across the full edit window.
  const resident = cuda && cuda709 && clips.every(c => c.kind === 'video' || c.kind === 'sound');
  const gpuLimit = resident ? 600 : whole ? Math.max(1, Math.floor(1024 ** 3 / (context.size.w * context.size.h * 1.5))) : 0;
  const chunks = metalChunks(clips, first, last, fps, gpuLimit);
  if (whole && chunks.some(c => c.mode === 'browser')) return null;
  const native = chunks.filter(c => c.mode !== 'browser');
  // Avoid paying for many tiny native jobs sandwiched between browser frames.
  if (!native.length || (native.length < chunks.length &&
    native.reduce((n,c) => n + c.b - c.a, 0) < Math.max(fps / 2, native.length * fps / 5))) return null;
  return { chunks, context, gpuLimit, cuda709: cuda709 && chunks.every(c => c.files.size > 0),
    expected: { first, last, windows, cssPaths: [...cssPaths] } };
}

/** @param {Context} context @param {Window} c @param {AbortSignal} signal */
export async function sampleMetal(context, c, signal) {
  const { probe, fps, end, plain, size, scale } = context;
  const { film, root, entry } = probe;
  signal.throwIfAborted();
  const layers = await watchPagePlanning(film.page, metalLayers(film.page, c.b - c.a, fps, end, c.a, c.pages));
  signal.throwIfAborted();
  if (!layers || layers.frames.length !== c.b - c.a || layers.overlay !== c.pages) return null;
  const plan = metalPlan(layers.frames, root, entry, plain, fps, scale);
  if (!plan || (!plan.movies.length && !layers.overlay)) return null;
  return { ...plan, width: size.w, height: size.h };
}
