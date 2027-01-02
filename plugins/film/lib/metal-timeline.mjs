// @ts-check
// The export clock is global. Only a bounded window of animation samples,
// overlay pixels and source readers exists at once, independent of film length.
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { composes } from 'openfilm/kernel/compose';
import { heicPicture } from 'openfilm/kernel/heic-picture';
import { readable } from 'openfilm/kernel/macos-metal';
import { composeFootage, gradeTables, metalFootage, metalSource } from 'openfilm/kernel/seekable';
import { fileOf } from 'openfilm/kernel/media-links';
import { learnedLook, lookKind, looksDir } from './browser-color.mjs';
import { kindOf, readFilmFile, srcHref } from './film-doc.mjs';
import { encoderWait } from './encoder-wait.mjs';
import { metalLayers, metalWindows } from './metal-layers.mjs';
import { PHOTO, colorKey, drawable, metalPlan } from './metal.mjs';
import { EMPTY_PAGE_FRAME, needsStage } from './metal-pages.mjs';
import { CHUNK_SECONDS, chunkFrames } from './render-resume.mjs';
import { watchPagePlanning } from './host.mjs';

/** @typedef {import('./metal-layers.mjs').MetalWindow & { file?:string }} Clip
 * @typedef {{a:number,b:number,mode:'browser'|'metal'|'motion', files:Set<string>, pages:boolean}} Window
 * @typedef {{probe: import('./shared.mjs').OpenFilm, size: {w:number,h:number}, scale:number,
 * first:number, last:number, fps:number, end:number, plain:Set<string>, renderer?:string, signal?:AbortSignal, live?:boolean,
 * requireHardwareDecoder?:boolean, windowsIndex?:ReturnType<typeof import('./windows-pictures.mjs').createWindowsIndex>}} Context */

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
    if (!EMPTY_PAGE_FRAME.test(body) || /\bon[a-z]+\s*=|<meta\b[^>]*http-equiv|<(?:canvas|img|link)\b/i.test(text)) return 'moving';
    // Keep animated SVG on its original clock. The live document must still prove that every SVG node is plain geometry.
    const animated = /@keyframes|\banimation[-\w]*\s*:/i.test(text);
    const resourcesOrTransitions = /\b(?:url|image-set|paint)\s*\(|@import|\btransition[-\w]*\s*:/i;
    if (/<svg\b/i.test(text) && (animated || resourcesOrTransitions.test(text)
      || /<(?:animate\w*|set|discard|use|image|foreignObject|text)\b|\bhref\s*=/i.test(text))) return 'moving';
    if (cssClock && animated) return resourcesOrTransitions.test(text) ? 'moving' : 'css';
    return /@keyframes|\banimation\s*:/i.test(text) ? 'moving' : 'static';
  } catch { signal?.throwIfAborted(); return 'browser'; }
}

const FLAT_PAGE = /^<!doctype html>\s*<html(?: lang="[\w-]*")?>\s*<head>\s*(?:<meta charset="utf-8">\s*)?(?:<title>[^<]*<\/title>\s*)?<style>\s*html, body \{ margin: 0; height: 100%; background: (#[\da-f]{3}|#[\da-f]{6}); \}\s*<\/style>\s*<\/head>\s*<body>\s*<script>([^<]*)<\/script>\s*<\/body>\s*<\/html>\s*$/i;
/** The color of a page that is nothing else, as the one a dip to white goes through (server/transition-pages.mjs).
 * @param {string} path @param {AbortSignal} [signal] */
export async function pageInk(path, signal) {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile() || info.size > 2048) return null;
  const found = FLAT_PAGE.exec(await readFile(path, { encoding: 'utf8', signal }));
  if (!found || !EMPTY_PAGE_FRAME.test(found[2].replace(/\/\*[^*]*\*\//g, ''))) return null;
  const hex = found[1].toLowerCase();
  return hex.length === 4 ? '#' + [...hex.slice(1)].map(c => c + c).join('') : hex;
}

/** Sweep exact active intervals once. Coalesce cuts that use the same renderer.
 * Keep a short overlay between long video stretches local to that effect.
 * @param {Clip[]} clips @param {number} first @param {number} last @param {number} fps
 * @param {number} [gpuLimit] Frame budget of one Windows compositor page.
 * @param {number} [videos] How many clips of footage a frame may have.
 * @param {boolean} [live] Whether moving pages are drawn as they are composed, none of their pictures kept. */
export function metalChunks(clips, first, last, fps, gpuLimit = 0, videos = 3, live = false) {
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
  let browserFrames = 0, movingFrames = 0;
  for (let i = 0; i + 1 < ticks.length; i++) {
    const start = ticks[i], end = ticks[i+1];
    const event = at(start);
    for (const c of event.remove) active.delete(c);
    for (const c of event.add) active.add(c);
    const layers = [...active], video = layers.filter(c => c.kind === 'video'), pages = layers.filter(c => c.kind === 'page' || c.kind === 'captions');
    const pictures = layers.filter(c => c.kind === 'video' || c.kind === 'still' || c.kind === 'flat');
    const behind = pages.some(p => pictures.some(v => p.track >= v.track));
    const moving = pages.some(p => p.moving);
    const browser = !layers.length || video.length > videos || pictures.length > 16 || behind || layers.some(c => c.blocked) || (!pictures.length && moving);
    const mode = browser ? 'browser' : moving ? 'motion' : 'metal';
    if (browser) browserFrames += end - start;
    else if (moving) movingFrames += end - start;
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
    // Drawn while they are composed, they are divided among the windows as pages alone are.
    const motionLimit = live ? Math.min(600, chunkFrames(movingFrames, fps, 2)) : gpuLimit ? Math.min(2 * second, 64) : Math.min(second, 32);
    const max = Math.min(gpuLimit || Infinity, mode === 'browser' ? browserMax
      : mode === 'motion' ? motionLimit : Math.min(600, CHUNK_SECONDS * second));
    for (let a = start; a < end;) {
      let c = chunks.at(-1);
      // Then pages that move and pages that stand are one kind of work, too.
      const joins = c && (c.mode === mode || live && c.mode !== 'browser' && mode !== 'browser');
      if (!c || !joins || a - c.a >= max || cuts >= 40) {
        c = { a, b: a, mode, files: new Set(), pages: false };
        chunks.push(c);
        cuts = 0;
      } else if (mode === 'motion') c.mode = mode;
      c.b = Math.min(end, c.a + max);
      for (const file of files) c.files.add(file);
      c.pages ||= pages;
      cuts++;
      a = c.b;
    }
  }
  return chunks;
}

/** How each clip's numbers become the stage's colors (colorKey), where its file alone does not say it: null when not known.
 * @typedef {Map<string, { matrix?: number, tables?: string[] } | null>} Colors */
/** @type {Record<string, number>} */
const CODED = { bt709: 709, smpte170m: 601, bt470bg: 601, bt2020nc: 2020 };

/** No source decode, frame rendering or per-frame page scan during planning.
 * @param {Context} context @param {boolean} [whole] Require a native plan for every frame.
 * @param {boolean} [cuda] A resident movie has no NV12 readback budget. */
export async function planMetal(context, whole = false, cuda = false) {
  const { probe, plain, first, last, fps, end, signal } = context;
  const { film, site, root, entry } = probe;
  // Two compositors draw looks: the Mac's own, and the one for any graphics chip.
  const portable = composes(), compositor = portable || (process.platform === 'darwin' && process.arch === 'arm64');
  const captions = whole || compositor, looks = compositor && !whole;
  const found = await watchPagePlanning(film.page, metalWindows(film.page, first, last, fps, end, captions, looks, looks, context.live));
  signal?.throwIfAborted();
  if (!found || site.usedExternal() || film.problems.length || film.externalRequests.size) return null;
  const windows = found.map(({ tried: _, fills: __, ...window }) => window);
  // A page of one color with footage over it is a layer like any other, not one of the pages drawn over the picture.
  /** @type {Map<string, string>} */
  const inks = new Map();
  for (const c of found) if (c.fills && !inks.has(c.id)
    && found.some(v => (v.kind === 'video' || v.kind === 'still') && v.track <= c.track && v.a < c.b && v.b > c.a)) {
    const ink = await pageInk(fileOf(root, entry, srcHref(c.src)), signal);
    if (ink) inks.set(c.id, ink);
  }
  // A look the compositor does not know keeps its clip's own frames in the browser, not the whole part they are in.
  /** @type {Clip[]} */
  const clips = found.map(({ tried, fills: _, ...c }) => inks.has(c.id) ? { ...c, kind: 'flat', moving: false }
    : tried === null || tried?.some(layer => !drawable(layer, context.scale, context.size)) ? { ...c, blocked: true } : c);
  // Windows cannot mix native and browser windows yet. A blocked layer (e.g.
  // a held JPEG) already rules it out before we reopen any network footage.
  if (whole && clips.some(c => c.kind !== 'sound' && (c.blocked || c.moving || !['video', 'page', 'captions'].includes(c.kind)))) return null;
  /** @type {Map<string,Clip[]>} */
  const sources = new Map();
  /** @type {Map<string, string>} */
  const resolved = new Map();
  /** @type {Map<string, string>} The PNG the page shows for a HEIC. */
  const heic = new Map();
  /** @type {Colors} */
  const colors = new Map();
  /** @type {Set<string>} */
  const luts = new Set();
  /** @type {Map<string, number>} When the first picture comes of footage whose sound is there before it, in microseconds. */
  const late = new Map();
  for (const c of clips) {
    if (c.kind === 'sound' || c.kind === 'captions' || c.kind === 'flat') continue;
    if (looks && c.kind === 'still') {
      const file = fileOf(root, entry, srcHref(c.src));
      const phone = /\.hei[cf]$/i.test(file);
      if (!PHOTO.test(file) || (phone && process.platform !== 'darwin')) c.blocked = true;
      else if (phone) heic.set(file, '');
      continue;
    }
    if (c.kind !== 'video' && c.kind !== 'page') { c.blocked = true; continue; }
    const href = srcHref(c.src);
    const file = resolved.get(href) ?? fileOf(root, entry, href);
    resolved.set(href, file);
    if (c.kind === 'video') {
      if (!plain.has(file) && !c.luts) return null;
      c.file = file;
    }
    const list = sources.get(file) ?? [];
    list.push(c);
    sources.set(file, list);
  }
  // A headless overlay cannot isolate a scripted page from its sibling
  // captions. If it covers every frame, avoid compiling the native reader
  // and calibrating footage for a plan that has no eligible interval.
  if (looks && !context.live && windows.some(c => c.kind === 'captions')) {
    for (const [file, list] of sources) {
      if (!list.some(c => c.kind === 'page' && c.a <= first && c.b >= last)) continue;
      const behavior = await pageBehavior(file, signal, true);
      if (behavior === 'moving' || behavior === 'browser') return null;
    }
  }
  /** @type {Set<string> | null} */
  let opens = null;
  if (looks) {
    const films = [...sources].filter(([, list]) => list[0].kind === 'video').map(([file]) => file);
    // Only a Mac's own reader is asked before: any other computer's looks at each picture as it comes.
    try {
      opens = process.platform === 'darwin'
        ? await encoderWait(readable(films, signal, context.requireHardwareDecoder), { signal, timeoutMs: 120_000 }) : new Set(films);
    } catch { signal?.throwIfAborted(); return null; } // no compositor here
  }
  const iterator = sources.entries();
  let cuda709 = !!(whole && context.windowsIndex && clips.some(c => c.kind === 'video'));
  const hasCaptions = windows.some(c => c.kind === 'captions');
  /** @type {Set<string>} Only prime pages whose entire source has a single empty frame script. */
  const cssPaths = new Set();
  /** A graded clip goes through the very tables its copy would be made through.
   * @param {string} file @param {string[]} asked */
  const graded = async (file, asked) => {
    const files = asked.map(lut => fileOf(root, entry, srcHref(lut)));
    for (const lut of files) luts.add(lut);
    const tables = await gradeTables(file, files, root, signal);
    return tables && { tables };
  };
  /** Any other clip is shown as the browser shows it: as it is, by the matrix its as-is copy would say, or through what
   * the browser makes of its kind of footage.
   * @param {NonNullable<Awaited<ReturnType<typeof composeFootage>>>} read */
  const shown = async ({ stream, copy }) => {
    if (copy && copy.primaries === copy.matrix && ['bt709', 'smpte170m'].includes(copy.matrix)) return { matrix: CODED[copy.matrix] };
    const kind = lookKind(stream), height = Number(stream.height);
    // The look is learned of a large chart. H.264 of under 360 lines the browser decodes another way, and shows otherwise;
    // where a file says only some of its colors, it guesses the others by there being 720 lines or not.
    if (kind && !copy && ((kind.codec === 'h264' && height < 360) || (height < 720 && !(kind.primaries && kind.transfer)))) return null;
    // How bright it was mastered may tell the browser how to show it.
    if (!kind || stream.side_data_list?.some((/** @type {Record<string, unknown>} */ side) => /Mastering display|Content light/i.test(String(side.side_data_type)))) return null;
    // Full-range footage is handed over in video range, to the browser and here alike (metal-reader.swift): the look is that
    // one's. Its own chart is never flat, as the colors of three rows run into each other on the way.
    const learned = { ...kind, ...(kind.depth === 8 ? { range: /** @type {const} */ ('tv') } : {}), ...(copy ? { ...copy, transfer: 'iec61966-2-1' } : {}) };
    const name = CODED[learned.matrix] && await learnedLook(probe.browser, learned, '', { renderer: context.renderer });
    return name ? { matrix: CODED[learned.matrix], tables: [join(looksDir(), name)] } : null;
  };
  const color = async (/** @type {string} */ file, /** @type {Clip[]} */ list) => {
    const read = opens?.has(file) ? await (portable ? composeFootage : metalFootage)(file, signal) : null, begins = Math.round(Number(read?.stream.start_time) * 1e6);
    // Only a Mac's page keeps what is under such footage until then: any other shows its first picture from the start.
    if (begins > 0 && process.platform === 'darwin') late.set(file, begins);
    for (const c of list) {
      const key = colorKey(file, c.luts);
      if (read && !colors.has(key) && (c.luts || !read.own)) {
        const found = await (c.luts ? graded(file, c.luts) : shown(read)).catch(() => null);
        signal?.throwIfAborted();
        colors.set(key, found);
      }
      if (!read || colors.get(key) === null) c.blocked = true;
    }
  };
  const check = async () => {
    for (const [file, list] of iterator) {
      signal?.throwIfAborted();
      if (list[0].kind === 'video' && looks) await color(file, list);
      else if (list[0].kind === 'video') {
        if (!await metalSource(file, signal)) for (const c of list) c.blocked = true;
        else if (whole && context.windowsIndex) {
          // ffprobe metadata alone cannot guarantee seekable AVC packets.
          // Reject unsupported indexes while FFmpeg can still take the edit.
          try { if (!(await context.windowsIndex.get(file, signal)).limited709) cuda709 = false; }
          catch { signal?.throwIfAborted(); for (const c of list) c.blocked = true; }
        }
      } else {
        const behavior = await pageBehavior(file, signal, true, context.live);
        const stage = looks && behavior === 'moving' && needsStage(await readFile(file, { encoding: 'utf8', signal }).catch(() => ''), context.live);
        signal?.throwIfAborted();
        for (const c of list) {
          // Authored scripts can edit a sibling caption layer. Keep those intervals on the stage, but where the pages are watched.
          if (behavior === 'browser' || stage || ((whole || hasCaptions && !context.live) && behavior === 'moving')) c.blocked = true;
          if (behavior === 'moving' || behavior === 'css') c.moving = true;
          if (behavior === 'css') cssPaths.add(new URL(srcHref(c.src), site.url + '/' + entry).pathname);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, sources.size) }, check));
  await Promise.all([...heic.keys()].map(async file => { heic.set(file, await heicPicture(root, file, signal)); }));
  // Chromium can retain Blob references after the HTTP write has drained.
  // Bound cumulative NV12 traffic per page, including across short cuts.
  // Keep existing PNG limits for HTML and captions. For continuous footage
  // amortize decoder preroll and context creation across the full edit window.
  const resident = cuda && cuda709 && clips.every(c => c.kind === 'video' || c.kind === 'sound');
  const gpuLimit = resident ? 600 : whole ? Math.max(1, Math.floor(1024 ** 3 / (context.size.w * context.size.h * 1.5))) : 0;
  const chunks = metalChunks(clips, first, last, fps, gpuLimit, looks ? 9 : 3, context.live);
  if (whole && chunks.some(c => c.mode === 'browser')) return null;
  const native = chunks.filter(c => c.mode !== 'browser');
  // Avoid paying for many tiny native jobs sandwiched between browser frames.
  if (!native.length || (native.length < chunks.length &&
    native.reduce((n,c) => n + c.b - c.a, 0) < Math.max(fps / 2, native.length * fps / 5))) return null;
  return { chunks, context, looks, heic, colors, inks, late, luts, gpuLimit, cuda709: cuda709 && chunks.every(c => c.files.size > 0),
    expected: { first, last, windows, cssPaths: [...cssPaths], looks, live: context.live, flat: [...inks.keys()] } };
}

/** @param {{context: Context, looks: boolean, heic: Map<string, string>, colors: Colors, inks: Map<string, string>, late: Map<string, number>}} metal
 * @param {Window} c @param {AbortSignal} signal */
export async function sampleMetal({ context, looks, heic, colors, inks, late }, c, signal) {
  const { probe, fps, end, plain, size, scale } = context;
  const { film, root, entry } = probe;
  signal.throwIfAborted();
  const layers = await watchPagePlanning(film.page, metalLayers(film.page, c.b - c.a, fps, end, c.a, c.pages, looks, [...inks.keys()], context.live));
  signal.throwIfAborted();
  if (!layers || layers.frames.length !== c.b - c.a || layers.overlay !== c.pages) return null;
  const plan = metalPlan(layers.frames, root, entry, plain, fps, scale, looks ? { size, heic, colors, inks, late, ground: layers.ground } : undefined);
  if (!plan || (!plan.movies.length && !plan.stills && !layers.overlay)) return null;
  return { ...plan, width: size.w, height: size.h, ...(context.requireHardwareDecoder ? { requireHardwareDecoder: true } : {}) };
}
