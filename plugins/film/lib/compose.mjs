// @ts-check
/**
 * A film composed by ffmpeg where it is what an editor composes, its pages drawn by the browser only when they change.
 *
 * A browser draws every frame of a film and each is taken as a picture: right for pages, which only a browser draws,
 * and many times slower than it need be for footage and stills, which an editor (CapCut, Premiere) composes on the
 * graphics chip. A film of phone clips under a title and subtitles is mostly footage: drawn in a browser at 4K it came
 * to 3 to 6 frames a second; composed here it is about 60 with the chip's encoder. So each frame's pictures are looked
 * at, the top one down. Footage and stills are composed here when their clip is what an editor does with one: placed
 * in a box, fitted (cover, contain, fill) at a position, colored by CSS filters that change each pixel by its color
 * alone, moved, sized and faded by its animations, transform and fades while it stays upright (movedPiece), nothing
 * else (no rounded corner, no mask, no blend, no turn, no 3D, no animation of its filter). Their colors are the ones
 * the browser shows them in, learned from it (browser-color.mjs): an iPhone's HDR, a filter, as the page shows them.
 * Pages and captions over them are drawn by the film's page with every composed clip off, on nothing: a picture with
 * alpha, laid over. A page whose document has not changed since the last frame (its markup, its styles, nothing that
 * moves by itself in it) is the same picture, so a title that stands for four seconds is drawn once, not 240 times.
 *
 * What goes this way is decided before anything is drawn (`composeRuns`): a frame where anything else is on (a page
 * under footage, a clip with an effect) is drawn in the browser, and so is a stretch whose pages change so often that
 * drawing them alone costs more than drawing the frames. Then by the picture (`composeChecked`): for each way a clip is
 * composed, a frame is drawn both ways and compared, so a look the rules did not think of keeps its clips in the
 * browser. The parts composed here join the parts a browser draws, encoded the same way (render.mjs).
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clipFade, clipSpan, fadeGain, fittedFade, lutsOf, readFilmFile, srcHref } from './film-doc.mjs';
import { footageFrames, num } from './direct.mjs';
import { learnedLook, lookChain, lookFilter, lookKind, looksDir } from './browser-color.mjs';
import { acquireNvencSlot, hardwareDecoding } from 'openfilm/kernel/encoders';
import { ffmpegRate } from './rate.mjs';
import { removeLetGo } from './render-resume.mjs';
import { COMMAND_ROOM, ffmpeg, fileOf, filterScriptOption, hash, kill, outDir } from './shared.mjs';

/**
 * @typedef {{ fps: number, num: number, den: number }} Rate a frame rate as rate.mjs has it
 * @typedef {import('./browser-color.mjs').Kind} Kind
 * @typedef {{ kind: 'pct' | 'px', v: number }} Offset one of object-position's two
 * @typedef {{ id: string, kind: 'video' | 'still' | 'page', track: number, order: number, at: number, end: number,
 *   file: string | null, from: number, speed: number, box: { x: number, y: number, w: number, h: number }, own: { w: number, h: number },
 *   fit: string, position: [Offset, Offset] | null, filter: string | null, why: string[], look: { kind: Kind, cube: string } | null,
 *   shown?: { kind: Kind, cube: string } | null, played?: { kind: Kind, cube: string } | null, motion?: Motion | null }} Layer
 *   a picture clip that is drawn; one that is composed here has a `look` (and no `why`). Footage a render's browser is
 *   given as a copy it shows as it is (seekable.mjs asIsCopies) has that copy's look too (`shown`): checked in the look
 *   of the file as the film's page plays it, it is composed in the copy's (composeFilm), that one kept as `played`
 * @typedef {{ runs: number[][], fade: [number, number] | null, length: number, duration: number }} Motion
 *   how a picture that moves is drawn (pageMotion): `runs`, each `[from, to, x, y, w, h, o]`, the film's frames
 *   [from, to) it is drawn in that box (CSS px; the layer's `box` is the one with no transform of its own) with that
 *   opacity; its fades (`fade`, SPEC §1) over its `length` on the film, whose `duration` its frames' seconds keep inside
 * @typedef {{ stage: { w: number, h: number }, ground: string, layers: Layer[] }} Film
 * @typedef {{ layer: Layer, first: number, frames: number, want: number, frame: number }} Piece frames [first, first + frames) of a plan of one clip, the film's frame `frame` its first
 * @typedef {{ state: number, runs: [number, number][], at: number }} Picture the pages' picture over frames [from, to) of a plan, drawn at the film's frame `at`
 * @typedef {{ frames: number, pieces: Piece[], pictures: Picture[] }} Plan
 */

/** What the drawing of a frame costs, by its size in megapixels: a browser's (seek and take a picture), a picture of
    the pages (the same, and alpha), and a frame composed here. Measured at 2160 × 3840 on an M5: 280, 300, 15 ms. */
const COST = { browser: 34, picture: 36, composed: 2 };
/** A stretch is composed when that costs less than this share of drawing it. */
const WORTH = 0.8;
/** Changing how a way is composed or checked forgets the ways found alike before (3: pictures that move). */
const CHECKS = 3;

/**
 * What keeps a picture from being composed that a moving picture's frames can still be composed through, each read at
 * its own moment (pageMotion): its opacity and fades, and its place and size as its animation or transform changes
 * them, upright, unflipped and flat. And what an animation of such a picture may move.
 */
const MOVES = ['opacity', 'animation', 'transform', 'rotate', 'scale', 'translate', 'fade'];
const MOVED = ['offset', 'computedOffset', 'easing', 'composite', 'opacity', 'transform', 'translate', 'scale', 'rotate'];

/** The film's page's clips as its CSS leaves them, in the page: each one's box, fit, filter and what else it does. */
const pageLayers = (/** @type {{ MOVES: string[], MOVED: string[] }} */ { MOVES, MOVED }) => {
  const E = /** @type {any} */ (window).__filmEditor;
  const spans = new Map(/** @type {any} */ (window).__filmSpans().map((/** @type {any} */ s) => [s.id, s]));
  const flat = (/** @type {string} */ v) => !v || v === 'none' || v === 'normal' || v === 'auto';
  const body = getComputedStyle(document.body);
  /** @type {any[]} */
  const layers = [];
  E.stage.clips().forEach((/** @type {any} */ c, /** @type {number} */ order) => {
    if (c.kind === 'sound' || !c.el || c.hidden || c.disabled || c.missing) return;
    const el = /** @type {HTMLElement} */ (c.el);
    /* a clip not on draws no filter (the host's rule, host.mjs): it is read as it is when on */
    const was = el.style.visibility;
    el.style.visibility = 'visible';
    const css = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const moved = /^matrix\(1, 0, 0, 1, (-?[\d.e+-]+), (-?[\d.e+-]+)\)$/.test(css.transform);
    const why = [
      css.opacity !== '1' && 'opacity', !flat(css.mixBlendMode) && 'blend', !flat(css.clipPath) && 'clip-path', !flat(css.maskImage) && 'mask',
      !flat(css.animationName) && 'animation', !(css.transform === 'none' || moved) && 'transform', !flat(css.rotate) && 'rotate', !flat(css.scale) && 'scale',
      !flat(css.translate) && 'translate', !flat(css.boxShadow) && 'shadow', !flat(css.backdropFilter) && 'backdrop-filter',
      /* a part of the picture shown (a crop, as the edit's zoom writes it): not a box ffmpeg fits the whole picture to */
      !flat(css.getPropertyValue('object-view-box')) && 'object-view-box',
      [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius, css.borderTopWidth, css.borderRightWidth,
        css.borderBottomWidth, css.borderLeftWidth, css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft].some((v) => parseFloat(v) !== 0) && 'border',
      !['rgba(0, 0, 0, 0)', 'transparent'].includes(css.backgroundColor) && 'background',
      c.fade && 'fade', c.anim && 'moving picture',
      /--(of|fx)-/.test(String(c.row?.style ?? '').replace(/--of-lut\s*:[^;]*;?/g, '')) && 'effect',
    ].filter(Boolean);
    const span = spans.get(c.id);
    /* a picture that only moves (MOVES): its own animations' active stretches on its time, in ms (null: no end), each
       moving nothing but its place, its size and its opacity; null when one moves anything else (its filter, an
       effect's custom property, what places it) or is not on the film's clock */
    /** @type {[number, number | null][] | null} */
    let moves = null;
    if ((c.kind === 'video' || c.kind === 'still') && why.every((w) => MOVES.includes(/** @type {string} */ (w)))) {
      const own = el.getAnimations().filter((a) => !(/** @type {KeyframeEffect} */ (a.effect)?.pseudoElement));
      if (own.every((a) => a.effect instanceof KeyframeEffect && (!a.timeline || a.timeline === document.timeline)
        && a.effect.getKeyframes().every((k) => Object.keys(k).every((p) => MOVED.includes(p))))) {
        moves = own.map((a) => {
          const t = /** @type {KeyframeEffect} */ (a.effect).getComputedTiming();
          const delay = Number(t.delay ?? 0), active = Number(t.activeDuration ?? 0);
          return /** @type {[number, number | null]} */ ([delay, Number.isFinite(active) ? delay + active : null]);
        });
      }
    }
    layers.push({ id: c.id, kind: c.kind, track: c.track, order, src: c.src, at: span?.at, end: span?.end, native: span?.native ?? null, w: span?.w ?? 0, h: span?.h ?? 0,
      rect: [r.x, r.y, r.width, r.height], fit: css.objectFit, position: css.objectPosition, filter: css.filter, why, moves });
    el.style.visibility = was;
  });
  return { ground: body.backgroundColor, picture: body.backgroundImage, depth: body.perspective, layers };
};

/**
 * In the film's page: a clip held at each of `times` (ms of its own time, as the host holds its animations): the box
 * it is drawn in there and its opacity, its fade apart (the host's, timeline.mjs fadeAt, worked out in Node); null
 * at a moment it is turned, flipped, skewed or in 3D. And `box`, where the host places it with none of its animations'
 * moving (pageLayers' MOVED: they move nothing else that places it, so that box stays). Everything is put back as it was.
 */
const pageMotion = (/** @type {{ id: string, times: number[] }} */ { id, times }) => {
  const c = /** @type {any} */ (window).__filmEditor.stage.clips().find((/** @type {any} */ x) => x.id === id);
  /** @type {HTMLElement | undefined} */
  const el = c?.el;
  if (!el) return null;
  const st = el.style;
  const kept = ['visibility', 'opacity', 'transform', 'translate', 'scale', 'rotate'].map((p) => [p, st.getPropertyValue(p), st.getPropertyPriority(p)]);
  const anims = el.getAnimations().filter((a) => !(/** @type {KeyframeEffect} */ (a.effect)?.pseudoElement));
  const held = anims.map((a) => /** @type {const} */ ([a, a.currentTime, a.playState]));
  /** Whether a computed style draws its box anything but upright, unflipped and flat. @param {CSSStyleDeclaration} css */
  const turned = (css) => {
    if (css.rotate !== 'none' && !/^0(deg|rad|grad|turn)?$/.test(css.rotate)) return true;
    if (css.scale !== 'none') {
      const s = css.scale.split(' ').map(Number);
      if (s.some((v) => !(v > 0)) || (s.length > 2 && s[2] !== 1)) return true;
    }
    if (css.translate !== 'none' && css.translate.split(' ').length > 2 && parseFloat(css.translate.split(' ')[2]) !== 0) return true;
    if (css.transform !== 'none') {
      const m = /^matrix\(([^)]+)\)$/.exec(css.transform);
      if (!m) return true;
      const [a, b, cc, d] = m[1].split(',').map(Number);
      if (b !== 0 || cc !== 0 || !(a > 0) || !(d > 0)) return true;
    }
    return false;
  };
  try {
    st.setProperty('visibility', 'visible');
    /* the host's fade is set over the clip's own opacity, with priority: the clip's own is put back while it is read */
    if (c.faded) {
      const own = /(?:^|;)\s*opacity\s*:\s*([^;!]+)/i.exec(String(c.css ?? ''))?.[1]?.trim();
      if (own) st.setProperty('opacity', own); else st.removeProperty('opacity');
    }
    /** @type {([number, number, number, number, number] | null)[]} */
    const at = [];
    for (const ms of times) {
      for (const a of anims) { a.pause(); a.currentTime = ms; }
      const css = getComputedStyle(el);
      if (turned(css)) { at.push(null); continue; }
      const r = el.getBoundingClientRect();
      at.push([r.x, r.y, r.width, r.height, Number(css.opacity)]);
    }
    /* the host places the clip by its own transform (timeline.mjs place), which an animation of `transform` would
       write over: that one held, its animation's translate, scale and turn taken off */
    for (const p of ['translate', 'scale', 'rotate']) st.setProperty(p, 'none', 'important');
    st.setProperty('transform', String(kept[2][1] || 'none'), 'important');
    const b = el.getBoundingClientRect();
    return { box: [b.x, b.y, b.width, b.height], at };
  } finally {
    for (const [p, v, priority] of kept) { if (v) st.setProperty(p, v, priority); else st.removeProperty(p); }
    for (const [a, t, state] of held) { try { a.currentTime = t; } catch { /* one that had no time keeps its last */ } if (state === 'running') a.play(); }
  }
};

/** object-position as CSS computes it: two offsets, each a share of the room left or pixels; null for anything else. @param {string} css @returns {[Offset, Offset] | null} */
export function positionOf(css) {
  const parts = String(css).trim().split(/\s+/);
  if (parts.length !== 2) return null;
  const one = (/** @type {string} */ p) => (/^-?[\d.]+%$/.test(p) ? { kind: /** @type {const} */ ('pct'), v: parseFloat(p) / 100 }
    : /^-?[\d.]+px$/.test(p) ? { kind: /** @type {const} */ ('px'), v: parseFloat(p) } : null);
  const x = one(parts[0]), y = one(parts[1]);
  return x && y ? [x, y] : null;
}

/** What ffprobe says of a file's picture, or null when it has none. @param {string} file @returns {Promise<Record<string, any> | null>} */
function probed(file) {
  return new Promise((done) => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=codec_name,pix_fmt,width,height,sample_aspect_ratio,field_order,color_space,color_transfer,color_primaries,color_range', '-of', 'json', file],
    { windowsHide: true, timeout: 20_000 }, (error, stdout) => {
      try { done(error ? null : JSON.parse(String(stdout)).streams?.[0] ?? null); } catch { done(null); }
    });
  });
}

/**
 * The film's pictures as its page has them, each one composed here or said why not (`why`); null when the film is
 * drawn in the browser whole (a camera in 3D, a picture behind the stage, a page that is not a film's).
 * @param {{ page: import('playwright-core').Page }} film the film's page, ready
 * @param {{ root: string, entry: string, browser: import('playwright-core').Browser, renderer?: string, timeline?: string,
 *   graded?: (file: string, luts: string[], time: number[] | null) => { file: string, from: number } | null,
 *   asIs?: (file: string) => Promise<{ primaries: string, matrix: string } | null>, rate?: Rate, duration?: number }} how
 *   `timeline`: the film.html the page was served (a host's edit, as render's `timeline`), else the one on disk;
 *   `asIs`: the colors a render's browser is given a file in, as a copy it shows as it is that says them with sRGB's
 *   transfer, or null when it is given the file (seekable.mjs playedAsIs); `rate`, `duration`: the export's, at whose
 *   frames a picture that moves is read (without them it is drawn in the browser)
 * @returns {Promise<Film | null>}
 */
export async function composeLayers(film, { root, entry, browser, renderer = '', timeline, graded, asIs, rate, duration }) {
  const doc = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(entry)), 'utf8')).doc;
  const facts = doc && await film.page.evaluate(pageLayers, { MOVES, MOVED }).catch(() => null);
  if (!doc || !facts || facts.depth !== 'none' || facts.picture !== 'none') return null;
  const rgb = /^rgba?\((\d+), (\d+), (\d+)(?:, 1)?\)$/.exec(facts.ground);
  const ground = rgb ? `0x${rgb.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : facts.ground === 'rgba(0, 0, 0, 0)' ? '0x000000' : null;
  if (!ground) return null;
  /** @type {Map<string, any>} */
  const rows = new Map(doc.tracks.flatMap((t) => t.clips.map((c) => [c.id, c])));
  /** @type {Map<string, Promise<Record<string, any> | null>>} */
  const streams = new Map();
  /** @type {Layer[]} */
  const layers = [];
  for (const f of facts.layers) {
    const row = rows.get(f.id);
    if (!row || !(f.end > f.at)) return null;
    /** @type {Layer} */
    const layer = { id: f.id, kind: f.kind, track: f.track, order: f.order, at: f.at, end: f.end, file: null, from: 0, speed: 1,
      box: { x: f.rect[0], y: f.rect[1], w: f.rect[2], h: f.rect[3] }, own: { w: f.w, h: f.h }, fit: f.fit, position: positionOf(f.position),
      filter: lookFilter(f.filter), why: [...f.why], look: null };
    if (f.kind === 'page') { layers.push(layer); continue; }
    try { layer.file = fileOf(root, entry, srcHref(row.src)); } catch { layer.why.push('a file out of the folder'); }
    if (layer.file && (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(row.src) || !existsSync(layer.file))) { layer.why.push('a file not here'); layer.file = null; }
    let stream = null;
    if (f.kind === 'video' && layer.file) {
      if (!streams.has(layer.file)) streams.set(layer.file, probed(layer.file));
      stream = await streams.get(layer.file);
      /* a video file with no picture (a song kept as an .mp4) draws nothing */
      if (!stream) continue;
    }
    layers.push(layer);
    if (f.kind === 'video' && row.reverse) layer.why.push('reverse playback');
    if (layer.filter == null) layer.why.push('a filter that reads other pixels');
    if (!['cover', 'contain', 'fill'].includes(layer.fit)) layer.why.push(`object-fit: ${layer.fit}`);
    if (!layer.position) layer.why.push('object-position');
    if (!(layer.own.w > 0 && layer.own.h > 0)) layer.why.push('no size');
    if (layer.why.some((w) => !MOVES.includes(w)) || !layer.file) continue;
    /* a picture that moves, read at each frame it moves in: composed when every one of them can be */
    if (layer.why.length) {
      const moving = rate && duration != null && f.moves ? await motionOf(film, layer, f.moves, row, rate, duration) : null;
      if (!moving) continue;
      layer.why = [];
      layer.box = moving.box;
      layer.motion = moving.motion;
    }
    if (f.kind === 'video') {
      const cut = clipSpan(row, f.native ?? NaN);
      layer.from = cut.from; layer.speed = cut.speed;
      const luts = lutsOf(row);
      if (luts.length) {
        let copy = null;
        try { copy = graded?.(layer.file, luts.map((lut) => fileOf(root, entry, srcHref(lut))), row.time?.length === 2 ? row.time : null) ?? null; } catch { copy = null; }
        if (!copy) { layer.why.push('a grade without its copy'); continue; }
        layer.file = copy.file;
        layer.from -= copy.from;
        stream = await probed(copy.file);
      }
      if (stream?.sample_aspect_ratio && !['1:1', '0:1', 'N/A'].includes(stream.sample_aspect_ratio)) { layer.why.push('pixels not square'); continue; }
      if (stream?.field_order && !['progressive', 'unknown'].includes(stream.field_order)) { layer.why.push('fields'); continue; }
    } else {
      /* a still with an alpha shows what is under it through its clear parts: drawn by the browser */
      stream = await probed(layer.file);
      if (!stream) { layer.why.push('a still not read'); continue; }
      if (/^(rgba|bgra|argb|abgr|ya|gbrap|yuva|pal8)/.test(String(stream.pix_fmt))) { layer.why.push('a still with alpha'); continue; }
    }
    const kind = f.kind === 'video' ? lookKind(stream) : lookKind(stream, 'image');
    if (!kind) { layer.why.push('a kind of picture not learned'); continue; }
    const cube = await learnedLook(browser, kind, /** @type {string} */ (layer.filter), { renderer });
    if (!cube) { layer.why.push('colors not learned'); continue; }
    /* footage the render's browser is given as a copy it shows as it is: that copy's colors too, its kind the file's
       but for the colors the copy says, all three (the browser shows patches that leave one unsaid by their size,
       which is not the footage's) */
    const copy = f.kind === 'video' ? await asIs?.(layer.file) : null;
    if (copy) {
      const shownKind = { ...kind, primaries: copy.primaries, matrix: copy.matrix, transfer: 'iec61966-2-1' };
      const shownCube = await learnedLook(browser, shownKind, /** @type {string} */ (layer.filter), { renderer });
      if (!shownCube) { layer.why.push('colors not learned'); continue; }
      layer.shown = { kind: shownKind, cube: shownCube };
    }
    layer.look = { kind, cube };
  }
  return { stage: doc.stage, ground, layers };
}

/** How many moments of a picture's motion are read at most: one that moves longer than that is drawn in the browser. */
const MOTION_READS = 9000;

/**
 * A picture that moves, read where the film's page draws it (pageMotion): the box it has with no transform of its own,
 * and its motion, or none (it stands in a box of its own size all along, whole: that box). Read at each frame inside
 * an animation's active stretch (`active`, ms of its own time; and the frame either side), and once in each stretch
 * between, where nothing moves. Null when a frame of it cannot be composed (turned, flipped, in 3D), or it moves for
 * longer than MOTION_READS frames.
 * @param {{ page: import('playwright-core').Page }} film @param {Layer} l @param {[number, number | null][]} active
 * @param {any} row its clip in the film @param {Rate} rate @param {number} duration
 * @returns {Promise<{ box: Layer['box'], motion: Motion | null } | null>}
 */
async function motionOf(film, l, active, row, rate, duration) {
  const fps = rate.fps, step = 1000 / fps;
  const local = (/** @type {number} */ g) => (secondOf(g, fps, duration) - l.at) * 1000;
  const moving = (/** @type {number} */ g) => active.some(([a, b]) => local(g) >= a - step && (b == null || local(g) <= b + step));
  /** @type {{ from: number, to: number, still: boolean }[]} */
  const stretches = [];
  const last = Math.ceil(Math.min(l.end, duration) * fps) + 1;
  for (let g = Math.max(0, Math.floor(l.at * fps) - 1); g <= last; g++) {
    const t = secondOf(g, fps, duration);
    if (t < l.at || t >= l.end) continue;
    const still = !moving(g);
    const s = stretches.at(-1);
    if (still && s?.still && s.to === g) { s.to = g + 1; continue; }
    stretches.push({ from: g, to: g + 1, still });
    if (stretches.length > MOTION_READS) return null;
  }
  /** @type {number[] | null} */
  let box = null;
  /** @type {number[][]} */
  const read = [];
  for (let i = 0; i < stretches.length; i += 2000) {
    const got = await film.page.evaluate(pageMotion, { id: l.id, times: stretches.slice(i, i + 2000).map((s) => local(s.from)) }).catch(() => null);
    if (!got || got.at.some((v) => !v || v.some((n) => !Number.isFinite(n)))) return null;
    if (box && got.box.some((v, k) => Math.abs(v - /** @type {number[]} */ (box)[k]) > 1e-3)) return null;
    box = got.box;
    read.push(.../** @type {number[][]} */ (got.at));
  }
  if (!box || !(box[2] > 0 && box[3] > 0) || !read.length) return null;
  /** @type {number[][]} */
  const runs = [];
  stretches.forEach((s, i) => {
    const v = read[i], before = runs.at(-1);
    if (before && before[1] === s.from && v.every((n, k) => Math.abs(n - before[2 + k]) < 1e-4)) before[1] = s.to;
    else runs.push([s.from, s.to, ...v]);
  });
  const length = l.end - l.at;
  const fade = fittedFade(clipFade(row), length);
  const B = { x: box[0], y: box[1], w: box[2], h: box[3] };
  const whole = (/** @type {number[]} */ r) => Math.abs(r[6] - 1) < 1e-4 && Math.abs(r[4] - B.w) < 1e-3 && Math.abs(r[5] - B.h) < 1e-3;
  if (!fade && runs.length === 1 && whole(runs[0])) return { box: { ...B, x: runs[0][2], y: runs[0][3] }, motion: null };
  return { box: B, motion: { runs, fade, length, duration } };
}

/**
 * A picture that moves at the film's frame g: the box it is drawn in (CSS px) and how much of it shows, its fades too.
 * @param {Layer} l @param {number} g @param {number} fps
 */
export function motionAt(l, g, fps) {
  const m = /** @type {Motion} */ (l.motion);
  let lo = 0, hi = m.runs.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (m.runs[mid][0] <= g) lo = mid; else hi = mid - 1; }
  const r = m.runs[lo];
  const gain = m.fade ? fadeGain(secondOf(g, fps, m.duration) - l.at, m.length, m.fade) : 1;
  return { x: r[2], y: r[3], w: r[4], h: r[5], o: Math.max(0, Math.min(1, r[6] * gain)) };
}

/** The clips on at t, the top one first (the first track's; within a track, the later clip, painted over the earlier). @param {Film} film @param {number} t */
const onAt = (film, t) => film.layers.filter((l) => t >= l.at && t < l.end).sort((a, b) => a.track - b.track || b.order - a.order);

/**
 * Whether frame t is composed here: every picture on is composed, or is a page (or captions) over all of them.
 * @param {Film} film @param {number} t
 */
export function composable(film, t) {
  const on = onAt(film, t);
  let under = false;
  for (const l of on) {
    if (l.kind === 'page') { if (under) return false; continue; }
    if (!l.look) return false;
    under = true;
  }
  return true;
}

/** The film's second a frame is asked at, as render asks it. @param {number} f @param {number} fps @param {number} duration */
const secondOf = (f, fps, duration) => Math.min(Math.max(0, f / fps), duration - 1e-4);

/** In the pages' page: each moment's pages and captions, as a number that is the same when their pictures are; null when something in them moves by itself. */
const pagesAt = async (/** @type {number[]} */ times) => {
  const W = /** @type {any} */ (window);
  /* cyrb53: a string as a 53-bit number */
  const digest = (/** @type {string} */ s) => {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  };
  /** @type {(number | null)[]} */
  const out = [];
  for (const t of times) {
    W.filmHost?.time?.(t, 0);
    await W.film.frame(t, { sample: 0, samples: 1 });
    W.filmHost?.settle?.(t);
    let moving = false;
    const parts = [];
    for (const c of W.__filmEditor.stage.clips()) {
      if (c.kind !== 'page' || !c.el || c.el.style.visibility !== 'visible') continue;
      parts.push(c.id, c.el.getAttribute('style') ?? '');
      /** @type {Document | undefined} */
      const d = c.win?.document;
      if (!d) { moving = true; break; }
      parts.push(d.documentElement.outerHTML);
      if (d.querySelector('canvas, video, iframe, object, embed, animate, animateTransform, animateMotion, set')) moving = true;
      else if (d.getAnimations?.().some((a) => a.effect?.getComputedTiming().progress != null)) moving = true;
      if (moving) break;
    }
    for (const el of document.querySelectorAll('[data-film-captions]')) parts.push(el.outerHTML);
    out.push(moving ? null : parts.length ? digest(parts.join('\u0001')) : 0);
  }
  return out;
};

/**
 * In a film's page as render draws it: each moment's picture as a number that is the same when the picture is, read
 * from the film's document and its clips': each one's markup, its style sheets' rules as they now are, where each
 * element is scrolled, its fields' values, what has the focus, is selected or pops over, its animations' progress (the
 * film's clock moves them: one that holds its last frame is still); null when that can't tell: a clip that is not a
 * page, or a page with something that moves by itself (a canvas, a video, a frame in it, a picture that plays, a
 * marquee, SMIL, a shadow tree its markup does not show). From the first such moment on, the rest are null and not
 * read. Read as frame() leaves the page, nothing painted (a few milliseconds a frame); `painted`, once the page has
 * drawn a frame at that moment, as a capture is: its own requestAnimationFrame loop has run at it (one moves the
 * picture where frame() does not), a frame's wait longer each. render reads every frame first, then painted those that
 * look like the frame before, holds a frame whose painted number is the frame before's, and draws each stretch it
 * holds at its end and each of its seconds to see that it stands (encode).
 */
export const pictureKeys = async (/** @type {{ times: number[], painted?: boolean }} */ { times, painted = false }) => {
  const W = /** @type {any} */ (window);
  /* cyrb53: a string as a 53-bit number */
  const digest = (/** @type {string} */ s) => {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  };
  /* a picture that plays (GIF, animated WebP, APNG, AVIF sequences) changes with no change to the markup */
  const playing = /\.(?:gif|webp|apng|avifs?)\b|image\/(?:gif|webp|apng|avif)/i;
  const progress = (/** @type {Animation[]} */ list) => list.map((a) => {
    const k = a.effect?.getComputedTiming();
    return `${k?.progress ?? '-'}:${k?.currentIteration ?? '-'}`;
  }).join(' ');
  /* a script can change a rule where the markup does not show it (insertRule, a rule's style, a sheet made in script) */
  const sheets = (/** @type {Document} */ d) => [...d.styleSheets, ...(d.adoptedStyleSheets ?? [])].map((sheet) => {
    try { return [...sheet.cssRules].map((r) => r.cssText).join(''); } catch { return ''; }
  }).join('\u0002');
  /** What a document's markup does not show of its elements: where each is scrolled, a field's value, what has the
   * focus or pops over; null for a shadow tree (its own elements unread). @param {Document} d */
  const state = (d) => {
    const out = [];
    const all = d.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const el = /** @type {any} */ (all[i]);
      if (el.shadowRoot) return null;
      if (el.scrollTop || el.scrollLeft) out.push(`${i}@${el.scrollLeft},${el.scrollTop}`);
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') out.push(`${i}=${el.value}|${el.checked}|${el.indeterminate}|${el.selectedIndex}`);
      if (el === d.activeElement && el !== d.body) out.push(`${i}*`);
      if (el.hasAttribute('popover') && el.matches(':popover-open')) out.push(`${i}^`);
    }
    const selected = d.getSelection?.();
    if (selected?.rangeCount) out.push(`${selected}|${selected.anchorOffset}|${selected.focusOffset}`);
    return out.join(' ');
  };
  /** @type {(number | null)[]} */
  const out = [];
  let unknown = false;
  for (const t of times) {
    if (unknown) { out.push(null); continue; }
    W.filmHost?.time?.(t, 0);
    await W.film.frame(t, { sample: 0, samples: 1 });
    W.filmHost?.settle?.(t);
    if (painted) await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    const parts = [document.documentElement.outerHTML, sheets(document), state(document) ?? '', progress(document.getAnimations())];
    for (const c of W.__filmEditor.stage.clips()) {
      if (!c.el || c.el.style.visibility !== 'visible') continue;
      /** @type {Document | undefined} */
      const d = c.kind === 'page' ? c.win?.document : undefined;
      /* a page still loading is drawn once it has (seek waits for it): its markup now is not its picture then */
      if (!d || d.readyState !== 'complete') { unknown = true; break; }
      const markup = d.documentElement.outerHTML, rules = sheets(d);
      if (d.querySelector('canvas, video, iframe, object, embed, marquee, animate, animateTransform, animateMotion, set') || playing.test(markup) || playing.test(rules)) { unknown = true; break; }
      const elements = state(d);
      if (elements == null) { unknown = true; break; }
      parts.push(c.id, markup, rules, elements, progress(d.getAnimations?.() ?? []));
    }
    out.push(unknown ? null : digest(parts.join('\u0001')));
  }
  return out;
};

/**
 * The pictures of the film's pages over frames [f0, f1): for each frame, which picture it is (the same number, the
 * same picture; 0 none, nothing on but composed clips). Read from `pages` (a page of the film with every composed clip
 * off, see pagesAlone), where each frame's pages are drawn into their documents and those read, never painted: a
 * few milliseconds a frame. A frame whose pages move by themselves (a canvas, a video, an animation running) is a
 * picture of its own.
 * @param {{ page: import('playwright-core').Page }} pages @param {number} f0 @param {number} f1 @param {number} fps @param {number} duration
 * @returns {Promise<Int32Array>}
 */
export async function pageStates(pages, f0, f1, fps, duration) {
  const states = new Int32Array(f1 - f0);
  /** @type {Map<number, number>} */
  const seen = new Map([[0, 0]]);
  let next = 1;
  for (let a = f0; a < f1; a += 240) {
    const times = [];
    for (let f = a; f < Math.min(f1, a + 240); f++) times.push(secondOf(f, fps, duration));
    const got = await pages.page.evaluate(pagesAt, times);
    got.forEach((d, i) => {
      if (d == null) { states[a - f0 + i] = next++; return; }
      if (!seen.has(d)) seen.set(d, next++);
      states[a - f0 + i] = /** @type {number} */ (seen.get(d));
    });
  }
  return states;
}

/**
 * A page of the film that draws its pages and captions alone, on nothing: every video and still off (a frame where one
 * is on and not composed here is drawn whole).
 * @param {{ page: import('playwright-core').Page }} page a page of the film opened to be transparent
 */
export async function pagesAlone(page) {
  await page.page.addStyleTag({ content: 'html, body { background: transparent !important; }' });
  await page.page.evaluate(() => {
    for (const c of /** @type {any} */ (window).__filmEditor.stage.clips()) if (c.kind === 'video' || c.kind === 'still') c.hidden = true;
  });
}

/**
 * Frames [f0, f1) as runs, each composed here or drawn: where every frame can be composed and doing so costs less
 * (`states`: pageStates' over [f0, f1)). A run begins and ends `grid` frames (or a multiple) from f0, as render's
 * chunks do; a stretch shorter than `least` frames is drawn with what is around it. `pixels`: a frame's, as written;
 * `workers`: the browsers that would draw it.
 * @param {Film} film @param {Int32Array} states @param {number} f0 @param {number} f1 @param {number} fps @param {number} duration
 * @param {{ grid: number, least: number, pixels: number, workers: number }} how
 * @returns {{ a: number, b: number, composed: boolean }[]}
 */
export function composeRuns(film, states, f0, f1, fps, duration, { grid, least, pixels, workers }) {
  /** @type {{ a: number, b: number, composed: boolean }[]} */
  const runs = [];
  const put = (/** @type {number} */ a, /** @type {number} */ b, /** @type {boolean} */ composed) => {
    if (b <= a) return;
    const last = runs.at(-1);
    if (last && last.composed === composed) last.b = b;
    else runs.push({ a, b, composed });
  };
  const mp = pixels / 1e6;
  /** @type {Set<number>} the pages' pictures a stretch composed before needs: drawn once, for every stretch */
  const drawn = new Set();
  /* is a stretch worth composing: the pictures of its pages not drawn yet, drawn alone, and its frames composed,
     against its frames drawn */
  const worth = (/** @type {number} */ a, /** @type {number} */ b) => {
    const pictures = new Set();
    for (let f = a; f < b; f++) if (states[f - f0] && !drawn.has(states[f - f0])) pictures.add(states[f - f0]);
    const yes = pictures.size * COST.picture * mp + (b - a) * COST.composed * mp < WORTH * ((b - a) * COST.browser * mp) / Math.max(1, workers);
    if (yes) for (const p of pictures) drawn.add(p);
    return yes;
  };
  let at = f0;
  for (let f = f0; f <= f1; f++) {
    if (f < f1 && composable(film, secondOf(f, fps, duration))) continue;
    const a = f0 + Math.ceil((at - f0) / grid) * grid;
    const b = f === f1 ? f1 : f0 + Math.floor((f - f0) / grid) * grid;
    if (b - a >= least) {
      /* each grid's worth on its own: a stretch whose pages change on every frame is drawn, the rest composed */
      put(runs.at(-1)?.b ?? f0, a, false);
      for (let s = a; s < b; s += grid) put(s, Math.min(b, s + grid), worth(s, Math.min(b, s + grid)));
    }
    at = f + 1;
  }
  put(runs.at(-1)?.b ?? f0, f1, false);
  return runs;
}

/**
 * Frames [a, b) of the film as a plan: the pieces of each composed clip on in them, and the pages' pictures over them.
 * @param {Film} film @param {Int32Array} states pageStates' from frame `f0` @param {number} f0 @param {number} a @param {number} b
 * @param {number} fps @param {number} duration
 * @returns {Plan}
 */
export function composePlan(film, states, f0, a, b, fps, duration) {
  /** @type {Map<Layer, Piece>} */
  const pieces = new Map();
  /** @type {Map<number, Picture>} */
  const pictures = new Map();
  /** @type {{ state: number, first: number } | null} */
  let lit = null;
  const close = (/** @type {number} */ f) => {
    if (!lit) return;
    const p = pictures.get(lit.state) ?? { state: lit.state, runs: [], at: lit.first + a };
    p.runs.push([lit.first, f - a]);
    pictures.set(lit.state, p);
    lit = null;
  };
  for (let f = a; f < b; f++) {
    const t = secondOf(f, fps, duration);
    for (const l of onAt(film, t)) {
      if (l.kind === 'page') continue;
      const piece = pieces.get(l);
      if (piece && piece.first + piece.frames === f - a) { piece.frames++; continue; }
      if (piece) throw new Error(`clip "${l.id}" comes on twice in a part`);
      pieces.set(l, { layer: l, first: f - a, frames: 1, want: l.from + (t - l.at) * l.speed, frame: f });
    }
    const state = states[f - f0];
    if (lit && lit.state !== state) close(f);
    if (state && !lit) lit = { state, first: f - a };
  }
  close(b);
  return { frames: b - a, pieces: [...pieces.values()], pictures: [...pictures.values()] };
}

/**
 * Where a clip's picture lands in output pixels: scaled to `w` × `h`, cropped to its box (`cw` × `ch` from `cx`,
 * `cy` of the scaled picture), laid at `x`, `y` of the stage. As CSS fits a picture in its box: cover fills it,
 * contain fits inside it, fill stretches to it; object-position sets where in the room left it sits.
 * @param {Layer} l @param {number} scale
 */
export function placed(l, scale) {
  const bw = l.box.w * scale, bh = l.box.h * scale;
  const k = l.fit === 'cover' ? Math.max(bw / l.own.w, bh / l.own.h) : Math.min(bw / l.own.w, bh / l.own.h);
  const w = l.fit === 'fill' ? Math.round(bw) : Math.max(1, Math.round(l.own.w * k));
  const h = l.fit === 'fill' ? Math.round(bh) : Math.max(1, Math.round(l.own.h * k));
  const [px, py] = /** @type {[Offset, Offset]} */ (l.position);
  const off = (/** @type {Offset} */ o, /** @type {number} */ room) => (o.kind === 'pct' ? room * o.v : o.v * scale);
  /* the picture's corner from the box's: negative where it overflows */
  const ox = Math.round(off(px, bw - w)), oy = Math.round(off(py, bh - h));
  const x0 = Math.round(l.box.x * scale), y0 = Math.round(l.box.y * scale);
  /* the part inside the box */
  const cx = Math.max(0, -ox), cy = Math.max(0, -oy);
  const cw = Math.min(w - cx, Math.round(bw) - Math.max(0, ox)), ch = Math.min(h - cy, Math.round(bh) - Math.max(0, oy));
  return { w, h, cx, cy, cw, ch, x: x0 + Math.max(0, ox), y: y0 + Math.max(0, oy) };
}

/** A number as ffmpeg's expressions read it: to the millionth, never in exponent form, a negative one in brackets. @param {number} v */
const exprNumber = (v) => {
  const t = (Math.round(v * 1e6) / 1e6).toFixed(6).replace(/\.?0+$/, '');
  return t === '-0' ? '0' : t.startsWith('-') ? `(${t})` : t;
};

/**
 * `values` (one a frame) as an ffmpeg expression of the frame's number `in`, `first` at the first of them (ffmpeg's
 * perspective counts its frames from 1): straight lines through them, none off by more than `tol`, the one for a frame
 * chosen by a tree of ifs (a frame's look-up is a few comparisons).
 * @param {number[]} values @param {number} tol @param {number} [first]
 */
export function linesOf(values, tol, first = 0) {
  /** @type {[number, number, number][]} each line: its first frame, its value there, its slope */
  const lines = [];
  for (let s = 0; s < values.length;) {
    let e = s, slope = 0;
    for (let n = s + 1; n < values.length; n++) {
      const k = (values[n] - values[s]) / (n - s);
      let fits = true;
      for (let i = s + 1; i < n && fits; i++) fits = Math.abs(values[s] + k * (i - s) - values[i]) <= tol;
      if (!fits) break;
      e = n; slope = k;
    }
    lines.push([s, values[s], slope]);
    s = e + 1;
  }
  const line = (/** @type {[number, number, number]} */ [s, v, k]) => (Math.abs(k) < 1e-9 ? exprNumber(v) : `${exprNumber(v - k * (s + first))}+${exprNumber(k)}*in`);
  /** @type {(lo: number, hi: number) => string} */
  const tree = (lo, hi) => {
    if (lo === hi) return line(lines[lo]);
    const mid = (lo + hi) >> 1;
    return `if(lt(in,${lines[mid + 1][0] + first}),${tree(lo, mid)},${tree(mid + 1, hi)})`;
  };
  return tree(0, lines.length - 1);
}

/**
 * How much of a picture shows, frame by frame (`o`, from 0): its alpha scaled by colorchannelmixer, told each new
 * amount as the frame it is for comes (sendcmd, at the frames' times: frame k at k / fps, as a piece's frames are
 * before they are laid on the film's clock). '' when all of it shows throughout.
 * @param {number[]} o @param {number} fps @param {number} tag the piece's, naming its mixer
 */
function opacityOf(o, fps, tag) {
  const q = o.map((v) => Math.round(v * 1e4) / 1e4);
  if (q.every((v) => v === 1)) return '';
  const name = `colorchannelmixer@o${tag}`;
  /** @type {string[]} */
  const told = [];
  q.forEach((v, k) => { if (k && v !== q[k - 1]) told.push(`${((k - 0.5) / fps).toFixed(6)} ${name} aa ${v}`); });
  return `${told.length ? `sendcmd=c='${told.join(';')}',` : ''}${name}=aa=${q[0]}`;
}

/** A place on whole pixels as the browser's compositor snaps one: the nearest, a half away from 0. @param {number} v */
const snapped = (v) => Math.sign(v) * Math.round(Math.abs(v));

/**
 * Where a clip's picture is laid in its element, in output px from the element's corner: fitted as CSS fits it
 * (placed's), its edges on whole pixels as layout snaps a replaced element's picture.
 * @param {Layer} l @param {number} scale
 */
function laidPicture(l, scale) {
  const bw = l.box.w * scale, bh = l.box.h * scale;
  const k = l.fit === 'cover' ? Math.max(bw / l.own.w, bh / l.own.h) : Math.min(bw / l.own.w, bh / l.own.h);
  const w = l.fit === 'fill' ? bw : l.own.w * k, h = l.fit === 'fill' ? bh : l.own.h * k;
  const [px, py] = /** @type {[Offset, Offset]} */ (l.position);
  const off = (/** @type {Offset} */ o, /** @type {number} */ room) => (o.kind === 'pct' ? room * o.v : o.v * scale);
  const x = off(px, bw - w), y = off(py, bh - h);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(x + w) - Math.round(x), h: Math.round(y + h) - Math.round(y) };
}

/**
 * A piece of a picture that moves (its motion: motionAt): how it is fitted (`size`, as placed's), what is done to its
 * frames once colored (`once`, before a still is held) and to each (`each`: moved, cropped to where it goes, its
 * opacity), and where that lands (`x`, `y`, output px). Null when none of it is on the stage.
 *
 * Its box's picture is moved as the browser draws it, each frame mapped from where its box is with no transform to
 * where its motion puts it (straight, upright: each axis a scale and a shift) by ffmpeg's perspective, which resamples
 * each output pixel's center from the picture's own, as a graphics chip draws a quad: from its file's own pixels, its
 * element's corner on a whole pixel each frame and its picture laid in it on whole pixels, as the browser draws a
 * layer held still by its clock (measured: its edges land within a 20th of a pixel of the browser's). A margin of 2
 * clear pixels around it keeps perspective from drawing its edge pixels on past it. Its frames' corners are
 * expressions of the frame (linesOf, a 512th of a pixel at most off), one value throughout when it does not move.
 * @param {Piece} p @param {number} scale @param {{ w: number, h: number }} size @param {number} fps @param {number} tag
 */
export function movedPiece(p, scale, size, fps, tag) {
  const l = p.layer;
  const at = Array.from({ length: p.frames }, (_, k) => motionAt(l, p.frame + k, fps));
  /* a picture drawn a hundredth of a pixel across or less shows nothing */
  const o = at.map((m) => (m.w * scale >= 0.01 && m.h * scale >= 0.01 ? m.o : 0));
  const opacity = opacityOf(o, fps, tag);
  /* one whose place and size never change (it fades, its opacity moves) is fitted as one that does not move: decided
     by its whole motion, so a frame of it is composed alike checked alone (composeChecked) or among the rest */
  const m0 = /** @type {Motion} */ (l.motion);
  const still = m0.runs.every((r) => Math.abs(r[2] - l.box.x) < 1e-3 && Math.abs(r[3] - l.box.y) < 1e-3 && Math.abs(r[4] - l.box.w) < 1e-3 && Math.abs(r[5] - l.box.h) < 1e-3);
  if (still) {
    const p0 = placed(l, scale);
    return { size: p0, once: opacity ? 'format=gbrap' : 'format=gbrp', each: opacity, x: p0.x, y: p0.y };
  }
  const shown = at.filter((_, k) => o[k] > 0);
  if (!shown.length) return null;
  const fitted = placed(l, scale);
  /* resampled from its file's own pixels, as the graphics chip samples a video frame where it is drawn and the
     browser rasters a held layer's picture at the scale it is drawn; a still far larger than it is ever shown first
     brought to twice that (as a picture's smaller copy is sampled when it is shown smaller still) */
  const own = Math.min(l.own.w / fitted.w, l.own.h / fitted.h);
  const k = l.kind === 'video' ? own : Math.max(1 / 64, Math.min(own, 2 * Math.max(...shown.map((m) => Math.max(m.w / l.box.w, m.h / l.box.h)))));
  const pk = placed(l, scale * k);
  if (pk.cw <= 0 || pk.ch <= 0) return null;
  /* the picture in its element at rest (output px from the element's corner), on whole pixels as layout lays it */
  const L = laidPicture(l, scale);
  /* each frame: its element's corner on a whole output pixel (the browser's compositor snaps the place of a layer
     that is not moving on its own clock, keeping its size) and its scale; where the cropped picture's edges land */
  const lands = at.map((m) => {
    const sx = m.w / l.box.w, sy = m.h / l.box.h, ox = snapped(m.x * scale), oy = snapped(m.y * scale);
    const ex = (/** @type {number} */ u) => ox + sx * (L.x + u * L.w / pk.w), ey = (/** @type {number} */ v) => oy + sy * (L.y + v * L.h / pk.h);
    return { ox, oy, sx, sy, x0: ex(pk.cx), x1: ex(pk.cx + pk.cw), y0: ey(pk.cy), y1: ey(pk.cy + pk.ch) };
  });
  const seen = lands.filter((_, i) => o[i] > 0);
  const left = Math.max(0, Math.floor(Math.min(...seen.map((d) => d.x0))) - 1), right = Math.min(size.w, Math.ceil(Math.max(...seen.map((d) => d.x1))) + 1);
  const top = Math.max(0, Math.floor(Math.min(...seen.map((d) => d.y0))) - 1), bottom = Math.min(size.h, Math.ceil(Math.max(...seen.map((d) => d.y1))) + 1);
  if (right <= left || bottom <= top) return null;
  const M = 2;
  const W = Math.max(right - left, pk.cw + 2 * M), H = Math.max(bottom - top, pk.ch + 2 * M);
  /* the picture's pixel (centers at whole numbers, the margin before it) each output pixel's center comes from: a
     line of the output's x (and y), its ends the corners perspective is told; a frame that shows nothing keeps the
     last one that does (or the first) */
  const firstShown = o.findIndex((v) => v > 0);
  /** @type {number[][]} */
  const ends = [];
  let last = lands[firstShown];
  for (let i = 0; i < lands.length; i++) {
    const d = o[i] > 0 ? (last = lands[i]) : last;
    const ax = pk.w / (d.sx * L.w), ay = pk.h / (d.sy * L.h);
    const bx = ((left + 0.5 - d.ox) / d.sx - L.x) * pk.w / L.w - pk.cx + M - 0.5, by = ((top + 0.5 - d.oy) / d.sy - L.y) * pk.h / L.h - pk.cy + M - 0.5;
    ends.push([bx, bx + ax * W, by, by + ay * H]);
  }
  const fixed = ends.every((e) => e.every((v, j) => Math.abs(v - ends[0][j]) < 1e-6));
  const TOL = 1 / 512;
  const [X0, X1, Y0, Y2] = [0, 1, 2, 3].map((j) => (fixed ? exprNumber(ends[0][j]) : linesOf(ends.map((e) => e[j]), TOL, 1)));
  const move = `perspective=x0='${X0}':y0='${Y0}':x1='${X1}':y1='${Y0}':x2='${X0}':y2='${Y2}':x3='${X1}':y3='${Y2}':interpolation=linear:sense=source:eval=${fixed ? 'init' : 'frame'}`;
  return {
    size: pk, once: `format=gbrap,pad=${W}:${H}:${M}:${M}:color=black@0`,
    each: `${move},crop=${right - left}:${bottom - top}:0:0${opacity ? `,${opacity}` : ''}`, x: left, y: top,
  };
}

/**
 * ffmpeg's inputs and filters for a plan, output `size` (the stage at `scale`): the stage's ground, each piece from the
 * bottom up (its frames on the film's clock, fitted to its box, through its look) laid where it is on the frames it is
 * on, then each picture of the pages over the frames it is on at (`pictures`: its file, a PNG with alpha, by its
 * state). `[film]` is 8-bit RGB. Run in looksDir(), where the looks are read by name.
 * @param {Plan} plan @param {Film} film
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, decoding?: string[], pictures?: Map<number, string> }} how
 * @returns {{ inputs: string[], graph: string, count: number }}
 */
export function composeGraph(plan, film, { size, scale, rate, decoding = [], pictures = new Map() }) {
  const R = ffmpegRate(rate);
  const inputs = [];
  const chains = [`color=c=${film.ground}:s=${size.w}x${size.h}:r=${R}:d=${num(plan.frames / rate.fps + 1)},format=gbrp,trim=end_frame=${plan.frames}[b0]`];
  let input = 0, under = 0;
  const at = (/** @type {number} */ first) => `setpts=PTS+${first}/((${R})*TB)`;
  /* the bottom first: the last track, and in a track the earlier clip */
  const pieces = [...plan.pieces].sort((p, q) => q.layer.track - p.layer.track || p.layer.order - q.layer.order);
  for (const p of pieces) {
    const l = p.layer;
    const look = /** @type {{ kind: Kind, cube: string }} */ (l.look);
    /* a picture that moves: moved, cropped and faded frame by frame (movedPiece); none of it on the stage, left out */
    const moved = l.motion ? movedPiece(p, scale, size, rate.fps, under) : null;
    if (l.motion && !moved) continue;
    const at0 = moved?.size ?? placed(l, scale);
    if (at0.cw <= 0 || at0.ch <= 0) continue;
    const fit = `scale=${at0.w}:${at0.h}:flags=bilinear,crop=${at0.cw}:${at0.ch}:${at0.cx}:${at0.cy}`;
    const once = moved?.once ?? 'format=gbrp', each = moved?.each ? `${moved.each},` : '';
    if (l.kind === 'video') {
      const frames = footageFrames(/** @type {string} */ (l.file), { want: p.want, speed: l.speed, frames: p.frames }, rate, decoding);
      inputs.push(...frames.input);
      chains.push(`${frames.chain(input++)},${fit},${lookChain(look.kind, look.cube)},${once},${each}${at(p.first)}[p${under}]`);
    } else {
      /* a still is fitted and colored once, then held for its frames */
      inputs.push('-i', /** @type {string} */ (l.file));
      chains.push(`[${input++}:v:0]${fit},${lookChain(look.kind, look.cube)},${once},loop=loop=${p.frames - 1}:size=1:start=0,settb=AVTB,setpts=N/((${R})*TB),${each}${at(p.first)}[p${under}]`);
    }
    chains.push(`[b${under}][p${under}]overlay=x=${moved?.x ?? at0.x}:y=${moved?.y ?? at0.y}:format=gbrp:eof_action=pass:repeatlast=0[b${under + 1}]`);
    under++;
  }
  for (const pic of plan.pictures) {
    const file = pictures.get(pic.state);
    if (!file) throw new Error(`no picture of the pages for state ${pic.state}`);
    inputs.push('-i', file);
    const on = pic.runs.map(([from, to]) => `between(n,${from},${to - 1})`).join('+');
    chains.push(`[${input++}:v:0]scale=${size.w}:${size.h},format=gbrap[q${under}]`);
    chains.push(`[b${under}][q${under}]overlay=format=gbrp:eof_action=repeat:enable='${on}'[b${under + 1}]`);
    under++;
  }
  chains.push(`[b${under}]null[film]`);
  return { inputs, graph: chains.join(';'), count: input };
}

let scripts = 0;
/**
 * A filter graph as ffmpeg's options: in a file of its own when a command line would not hold it with its inputs
 * (32,767 characters on Windows, COMMAND_ROOM: a picture that moves for long has long expressions); `done` removes it.
 * @param {string} graph @param {string[]} inputs
 */
async function graphOption(graph, inputs) {
  if (graph.length + inputs.reduce((n, a) => n + a.length + 3, 0) <= COMMAND_ROOM) return { args: ['-filter_complex', graph], done: () => {} };
  const file = join(tmpdir(), `openfilm-compose-${process.pid}-${++scripts}.filter`);
  writeFileSync(file, graph);
  return { args: [await filterScriptOption(), file], done: () => rmSync(file, { force: true }) };
}

/** How many pictures a file holds. @param {string} file @returns {Promise<number>} */
function framesIn(file) {
  return new Promise((done) => {
    execFile('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file],
      { windowsHide: true }, (error, stdout) => done(error ? -1 : parseInt(String(stdout), 10)));
  });
}

/**
 * A plan's frames encoded into `file` with `format` (render's: the same options as the parts a browser draws), its
 * footage decoded on the graphics chip where it decodes here, and again on the processor when that fails. A file
 * that does not come to the plan's frames exactly is an error, as any other: the part is then drawn in the browser.
 * @param {Plan} plan @param {Film} film @param {string} file
 * `onFrames`: told how many of the plan's frames are written, as they are (a try on the processor after the chip's
 * failed counts from 0 again).
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, format: { video: string[], pix: string }, pictures: Map<number, string>, signal?: AbortSignal, onFrames?: (n: number) => void }} how
 */
export async function compose(plan, film, file, { size, scale, rate, format, pictures, signal, onFrames }) {
  const chip = await hardwareDecoding();
  /** @type {unknown} */
  let failure = null;
  for (const decoding of chip.length ? [chip, []] : [[]]) {
    const { inputs, graph } = composeGraph(plan, film, { size, scale, rate, decoding, pictures });
    const filter = await graphOption(`${graph};[film]${format.pix}[out]`, inputs);
    /* an NVENC encoder waits for one of the process's sessions (acquireNvencSlot), held while its ffmpeg runs */
    const release = await acquireNvencSlot(format.video, signal).catch((e) => { filter.done(); throw e; });
    const run = ffmpeg([...inputs, ...filter.args, '-map', '[out]', '-r', ffmpegRate(rate), ...format.video, file], { what: 'ffmpeg', cwd: looksDir(), onFrames });
    /* the whole tree on Windows (an ffmpeg shim runs the real one as its child, which would hold the chunk's file) */
    const stop = () => kill(run.proc);
    signal?.addEventListener('abort', stop, { once: true });
    try {
      await run.done.finally(release);
      const frames = await framesIn(file);
      if (frames !== plan.frames) throw new Error(`ffmpeg: ${frames} frames composed, ${plan.frames} wanted`);
      return;
    } catch (e) {
      if (signal?.aborted) throw new Error('cancelled');
      failure = e;
    } finally {
      signal?.removeEventListener('abort', stop);
      filter.done();
    }
  }
  throw failure;
}

/* What sets a frame composed here apart from the one a browser drew, in levels of 255 (direct.mjs's, which measured
   them): a block of 8 × 8 pixels, the whole frame, its color. */
const BLOCK_APART = 24;
const FRAME_APART = 1.8;
const COLOR_APART = 1.8;

/**
 * How far a plan of one frame composed here is from the picture the browser drew (`drawn`, a PNG at `size`), within
 * `region` (output pixels; the whole frame without one): their difference in brightness averaged over blocks of 8 × 8
 * pixels (`most`, the furthest block apart; `mean`, all of it) and in color over all of it, in levels of 255. Null
 * when it could not be told.
 * @param {Plan} plan @param {Film} film @param {Buffer} drawn
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, pictures: Map<number, string> }} how
 * @param {{ x: number, y: number, w: number, h: number }} [region]
 * @returns {Promise<{ most: number, mean: number, color: number } | null>}
 */
export async function composedApart(plan, film, drawn, how, region) {
  const { inputs, graph, count } = composeGraph(plan, film, how);
  /* even, inside the frame: 4:2:0's color is a pixel of two by two */
  const even = (/** @type {number} */ n) => Math.max(0, Math.floor(n / 2) * 2);
  const x = even(region?.x ?? 0), y = even(region?.y ?? 0);
  const W = even(Math.min(how.size.w, (region?.x ?? 0) + (region?.w ?? how.size.w)) - x), H = even(Math.min(how.size.h, (region?.y ?? 0) + (region?.h ?? how.size.h)) - y);
  if (W < 16 || H < 16) return null;
  const crop = `crop=${W}:${H}:${x}:${y}`;
  const w = Math.ceil(W / 16) * 2, h = Math.ceil(H / 16) * 2;
  const reading = [...inputs, '-f', 'image2pipe', '-c:v', 'png', '-i', 'pipe:0'];
  const filter = await graphOption(`${graph};[film]${crop},scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[made];[${count}:v]scale=${how.size.w}:${how.size.h},${crop},scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[drawn];`
    + `[made][drawn]blend=all_mode=difference,scale=${w}:${h}:flags=area[out]`, reading);
  return new Promise((/** @type {(far: { most: number, mean: number, color: number } | null) => void} */ resolve) => {
    const done = (/** @type {{ most: number, mean: number, color: number } | null} */ far) => { filter.done(); resolve(far); };
    const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', ...reading, ...filter.args,
      '-map', '[out]', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', 'pipe:1'], { cwd: looksDir(), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    /** @type {Buffer[]} */
    const out = [];
    proc.stdout.on('data', (d) => out.push(d));
    proc.on('error', () => done(null));
    proc.on('close', (code) => {
      const blocks = Buffer.concat(out);
      if (code !== 0 || blocks.length !== w * h * 1.5) return done(null);
      let sum = 0, most = 0, color = 0;
      for (let i = 0; i < w * h; i++) { const v = blocks[i]; sum += v; if (v > most) most = v; }
      for (let i = w * h; i < blocks.length; i++) color += blocks[i];
      done({ most, mean: sum / (w * h), color: color / (blocks.length - w * h) });
    });
    proc.stdin.on('error', () => {});
    proc.stdin.end(drawn);
  });
}

/** Whether a composed frame is the browser's picture. @param {{ most: number, mean: number, color: number } | null} far */
export const alikeComposed = (far) => !!far && far.most < BLOCK_APART && far.mean < FRAME_APART && far.color < COLOR_APART;

/**
 * The ways clips are composed, told by the picture: for each (files of a kind, through a look, fitted alike), a frame
 * where it is on and composed is drawn by the film's page (`drawn`, at the export's scale) and composed here; one that
 * is not the same picture keeps its clips in the browser (their look taken off, `why` said). `picture(f)`: the pages'
 * picture at frame f, a PNG with alpha at the export's size.
 * @param {{ seek: (t: number) => Promise<unknown>, capture: (how: { format: 'png' }) => Promise<Buffer> }} drawn
 * @param {Film} film @param {Int32Array} states @param {number} f0 @param {number} f1
 * A way found alike is remembered (`known`, by the browser it was found with): it is not checked again.
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, duration: number, picture: (f: number, state: number) => Promise<string>, known?: string }} how
 * @returns {Promise<{ checked: number, known: number, refused: string[] }>}
 */
export async function composeChecked(drawn, film, states, f0, f1, { size, scale, rate, duration, picture, known }) {
  const fps = rate.fps;
  /** @type {Map<string, Layer[]>} */
  const ways = new Map();
  for (const l of film.layers) {
    if (!l.look) continue;
    /* files of one kind through one look, fitted alike, compose alike: one is checked for all (a film of fifteen
       phone clips in two places checks two, not fifteen); pictures that move, alike if they move alike */
    const p = placed(l, scale);
    const way = JSON.stringify([l.kind, l.look.kind, l.look.cube, l.fit, l.own, p.w, p.h, p.cx, p.cy, p.cw, p.ch, motionKey(l)]);
    ways.set(way, [...(ways.get(way) ?? []), l]);
  }
  /** @type {string[]} */
  const refused = [];
  let checked = 0, skipped = 0, warm = false;
  /* the ways found alike before, by this browser on this machine (composeFilm's `known`) */
  const book = join(looksDir(), 'alike.json');
  /** @type {Record<string, number>} */
  let alike = {};
  try { alike = known ? JSON.parse(readFileSync(book, 'utf8')) : {}; } catch { alike = {}; }
  const keyOf = (/** @type {string} */ way) => hash(Buffer.from(`${known}\0${scale}\0${way}`));
  for (const [way, layers] of ways.entries()) {
    if (known && alike[keyOf(way)]) { skipped++; continue; }
    /* a frame a quarter into one of its clips, where everything on is composed; for a picture that moves, the frames
       it is furthest from its box and most see-through, and its middle (motionMoments) */
    /** @type {{ f: number, l: Layer }[]} */
    let moments = [];
    for (const l of layers) {
      if (l.motion) moments = motionMoments(film, l, f0, f1, { scale, size, fps, duration }).map((f) => ({ f, l }));
      else {
        for (const share of [0.25, 0.5, 0.75]) {
          const g = Math.round((l.at + (l.end - l.at) * share) * fps);
          if (g >= f0 && g < f1 && composable(film, secondOf(g, fps, duration))) { moments = [{ f: g, l }]; break; }
        }
      }
      if (moments.length) break;
    }
    if (!moments.length) continue;
    /** @type {{ most: number, mean: number, color: number } | null} */
    let far = null;
    for (const { f, l } of moments) {
      const plan = composePlan(film, states, f0, f, f + 1, fps, duration);
      /** @type {Map<number, string>} */
      const pictures = new Map();
      for (const pic of plan.pictures) pictures.set(pic.state, await picture(pic.at, pic.state));
      if (!warm) { await drawn.seek(secondOf(Math.max(0, f - 1), fps, duration)); await drawn.capture({ format: 'png' }); warm = true; }
      await drawn.seek(secondOf(f, fps, duration));
      const shot = await drawn.capture({ format: 'png' });
      /* within the clip's own box (where it lands, when it moves): what another clip on at that frame does is that
         clip's to answer for */
      far = await composedApart(plan, film, shot, { size, scale, rate, pictures }, landed(l, f, scale, size, fps));
      if (!alikeComposed(far)) break;
    }
    checked++;
    if (alikeComposed(far)) {
      if (known) {
        alike[keyOf(way)] = Date.now();
        try { writeFileSync(`${book}.${process.pid}`, JSON.stringify(alike)); renameSync(`${book}.${process.pid}`, book); } catch { /* checked again next time */ }
      }
      continue;
    }
    for (const l of layers) { l.look = null; l.why.push(`not the browser's picture (${far ? `${far.mean.toFixed(2)} apart, a block ${far.most}` : 'could not compare'})`); }
    refused.push(...layers.map((l) => l.id));
  }
  return { checked, known: skipped, refused };
}

/** What a picture's motion is, as two pictures that move alike share it: its runs from its first frame, its fades. @param {Layer} l */
function motionKey(l) {
  const m = l.motion;
  if (!m) return null;
  const g0 = m.runs[0][0];
  return [m.runs.map((r) => [r[0] - g0, r[1] - g0, ...r.slice(2).map((v) => Math.round(v * 1000) / 1000)]), m.fade, m.length];
}

/**
 * Where a picture is drawn at the film's frame f, in output px inside the stage: its box's part, or where its motion
 * puts it (movedPiece's, for that frame alone).
 * @param {Layer} l @param {number} f @param {number} scale @param {{ w: number, h: number }} size @param {number} fps
 */
function landed(l, f, scale, size, fps) {
  if (l.motion) {
    const moved = movedPiece({ layer: l, first: 0, frames: 1, want: 0, frame: f }, scale, size, fps, 0);
    const crop = moved && /crop=(\d+):(\d+):0:0/.exec(moved.each);
    if (moved && crop) return { x: moved.x, y: moved.y, w: Number(crop[1]), h: Number(crop[2]) };
    if (moved) return { x: moved.x, y: moved.y, w: moved.size.cw, h: moved.size.ch };
  }
  const p = placed(l, scale);
  return { x: p.x, y: p.y, w: p.cw, h: p.ch };
}

/**
 * The frames a picture that moves is checked at, of [f0, f1) where everything on is composed and enough of it shows
 * to compare (32 px a side, a twentieth of its light): the one furthest from its box (in size, then place), the one
 * nearest half see-through, and its middle. A long picture is looked through 600 frames of it at most.
 * @param {Film} film @param {Layer} l @param {number} f0 @param {number} f1
 * @param {{ scale: number, size: { w: number, h: number }, fps: number, duration: number }} how
 */
function motionMoments(film, l, f0, f1, { scale, size, fps, duration }) {
  const a = Math.max(f0, Math.floor(l.at * fps)), b = Math.min(f1, Math.ceil(l.end * fps) + 1);
  const step = Math.max(1, Math.floor((b - a) / 600));
  /** @type {{ f: number, off: number, o: number }[]} */
  const seen = [];
  for (let f = a; f < b; f += step) {
    const t = secondOf(f, fps, duration);
    if (t < l.at || t >= l.end || !composable(film, t)) continue;
    const m = motionAt(l, f, fps);
    const r = landed(l, f, scale, size, fps);
    if (m.o < 0.05 || r.w < 32 || r.h < 32) continue;
    const off = Math.abs(m.w / l.box.w - 1) + Math.abs(m.h / l.box.h - 1) + (Math.abs(m.x - l.box.x) + Math.abs(m.y - l.box.y)) / Math.max(l.box.w, l.box.h);
    seen.push({ f, off, o: m.o });
  }
  if (!seen.length) return [];
  const furthest = seen.reduce((x, y) => (y.off > x.off ? y : x));
  const faint = seen.reduce((x, y) => (Math.abs(y.o - 0.5) < Math.abs(x.o - 0.5) ? y : x));
  const middle = seen[seen.length >> 1];
  return [...new Set([furthest.f, faint.f, middle.f])];
}

/**
 * A film's composing, decided before any frame is drawn: its layers (composeLayers), the pictures of its pages over
 * [f0, f1) (pageStates), each way a clip is composed checked against the browser's frame (composeChecked), and the
 * frames as runs (composeRuns). Null when nothing is composed. `picture(f, state)` draws the pages' picture of a
 * state at frame f, once (a PNG with alpha in the render's folder); `close()` lets go of the pages it opened and
 * removes the pictures.
 * Footage a render's browser is given as a copy it shows as it is (`asIs`, composeLayers) is checked as the page plays
 * its file, and composed in its copy's colors, which the frames the browser draws show.
 * @param {{ browser: import('playwright-core').Browser, site: { url: string }, entry: string, root: string, dir: string, renderer: string, timeline?: string,
 *   scale: number, size: { w: number, h: number }, rate: Rate, f0: number, f1: number, end: number, second: number, workers: number,
 *   graded: (file: string, luts: string[], time: number[] | null) => { file: string, from: number } | null,
 *   asIs?: (file: string) => Promise<{ primaries: string, matrix: string } | null> }} how
 */
export async function composeFilm({ browser, site, entry, root, dir, renderer, timeline, scale, size, rate, f0, f1, end, second, workers, graded, asIs }) {
  const { FilmPage } = await import('./host.mjs');
  /** @type {import('./host.mjs').FilmPage | null} */
  let drawn = await FilmPage.open(browser, site.url, entry, { scale });
  /** @type {import('./host.mjs').FilmPage | null} */
  let pages = null;
  /** @type {string | null} */
  let folder = null;
  /* the pages' pictures, one at a time (the page is at one moment); none is begun or written once closed */
  let queue = Promise.resolve();
  let closed = false;
  const close = async () => {
    closed = true;
    await drawn?.close().catch(() => {});
    await pages?.close().catch(() => {});
    await queue;
    drawn = pages = null;
    const was = folder;
    folder = null;
    /* on Windows a file just let go may be held a moment longer (ffmpeg's tree going, a scanner): tried again while
       held, and never thrown over the render's own outcome (one left is swept by a later render, render-resume.mjs) */
    if (was) await removeLetGo(was, { recursive: true, force: true }).catch(() => {});
  };
  try {
    const film = await composeLayers(drawn, { root, entry, browser, renderer, timeline, graded, asIs, rate, duration: end });
    if (!film || !film.layers.some((l) => l.look)) { await close(); return null; }
    const alone = pages = await FilmPage.open(browser, site.url, entry, { scale, transparent: true });
    await pagesAlone(alone);
    const states = await pageStates(alone, f0, f1, rate.fps, end);
    const into = folder = mkdtempSync(join(outDir(dir, 'render'), `.pages-${process.pid}-`));
    /** @type {Map<number, Promise<string>>} */
    const made = new Map();
    let warm = false;
    const picture = (/** @type {number} */ f, /** @type {number} */ state) => {
      if (!made.has(state)) {
        const file = join(into, `pages-${state}.png`);
        const drawing = queue.then(async () => {
          if (closed) throw new Error('cancelled');
          /* a page's first picture comes out a little off the rest (render.mjs): one is taken and thrown away */
          if (!warm) { await alone.seek(secondOf(Math.max(0, f - 1), rate.fps, end)); await alone.capture({ format: 'png' }); warm = true; }
          await alone.seek(secondOf(f, rate.fps, end));
          const shot = await alone.capture({ format: 'png' });
          if (closed) throw new Error('cancelled');
          writeFileSync(file, shot);
          return file;
        });
        queue = drawing.then(() => {}, () => {});
        made.set(state, drawing);
      }
      return /** @type {Promise<string>} */ (made.get(state));
    };
    /* a way checked alike before by this browser, on this machine, is not checked again */
    const known = JSON.stringify([CHECKS, browser.version(), renderer, process.platform, process.arch]);
    const checks = await composeChecked(drawn, film, states, f0, f1, { size, scale, rate, duration: end, picture, known });
    await drawn.close().catch(() => {});
    drawn = null;
    /* checked as the page plays each file; composed as the frames the render's browser draws show it */
    for (const l of film.layers) if (l.look && l.shown) { l.played = l.look; l.look = l.shown; }
    const runs = composeRuns(film, states, f0, f1, rate.fps, end, { grid: second, least: second, pixels: size.w * size.h, workers });
    if (!runs.some((r) => r.composed)) { await close(); return null; }
    return { film, states, runs, picture, close, checks, drawnPictures: () => made.size };
  } catch (e) {
    await close();
    throw e;
  }
}

/**
 * A plan's frames as ffmpeg composes them, raw (8-bit planar RGB, `size`), as keeps-change.mjs reads a moment: its
 * input options and the bytes. Decoded on the graphics chip where it decodes here, else on the processor.
 * @param {Plan} plan @param {Film} film
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, pictures: Map<number, string> }} how
 * @returns {Promise<{ input: string[], data: Buffer }>}
 */
export async function composeFrames(plan, film, { size, scale, rate, pictures }) {
  const chip = await hardwareDecoding();
  /** @type {unknown} */
  let failure = null;
  for (const decoding of chip.length ? [chip, []] : [[]]) {
    const { inputs, graph } = composeGraph(plan, film, { size, scale, rate, decoding, pictures });
    const filter = await graphOption(`${graph};[film]format=gbrp[out]`, inputs);
    try {
      const data = await new Promise((done, fail) => {
        const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', ...inputs, ...filter.args, '-map', '[out]',
          '-frames:v', String(plan.frames), '-f', 'rawvideo', '-pix_fmt', 'gbrp', 'pipe:1'], { cwd: looksDir(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        /** @type {Buffer[]} */
        const out = [];
        let err = '';
        proc.stdout.on('data', (d) => out.push(d));
        proc.stderr.on('data', (d) => { err += d; });
        proc.on('error', fail);
        proc.on('close', (code) => (code === 0 ? done(Buffer.concat(out)) : fail(new Error(`ffmpeg: ${err.trim() || `exit ${code}`}`))));
      });
      if (/** @type {Buffer} */ (data).length !== size.w * size.h * 3 * plan.frames) throw new Error('ffmpeg: not every frame composed');
      return { input: ['-f', 'rawvideo', '-pix_fmt', 'gbrp', '-s', `${size.w}x${size.h}`, '-framerate', '30', '-i', 'pipe:0'], data: /** @type {Buffer} */ (data) };
    } catch (e) {
      failure = e;
    } finally {
      filter.done();
    }
  }
  throw failure;
}
