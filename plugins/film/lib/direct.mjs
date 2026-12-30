// @ts-check
/**
 * Footage straight to the encoder. A film's frames are drawn in a browser and taken as pictures, one at a time: right
 * for pages, and many times slower than it need be for a stretch that is nothing but footage. Such a stretch is read
 * by ffmpeg itself (decoded on the graphics chip where it can be), placed on the stage as the film's CSS places it,
 * and given to the same encoder with the same options as the frames a browser draws, so its part joins theirs as it is.
 * It also leaves out the copy a browser needs of slow-seeking footage and the JPEG each frame is taken as: the
 * footage is encoded once, from the file.
 *
 * What goes this way is decided twice. By what the film says (`layersOf`, `straightPlan`): at every frame of the part
 * one video fills the stage with nothing over it, plain (no fade, no animation, no effect of its CSS), from a file
 * whose colors ffmpeg carries over as the browser does. Then by the picture (`alike`): a frame of each such file is
 * drawn both ways and compared, block by block, so a look the rules did not think of (any CSS at all) keeps its
 * footage in the browser. Anything else is drawn as before, and so is a part ffmpeg fails at.
 */
import { encodeGraph, graphFailure } from './encoder-wait.mjs';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { readVtt, subtitleLayout } from './captions.mjs';
import { clipFade, clipOutsideRanges, clipSpan, FINISH, kindOf, lutsOf, readFilmFile, srcHref } from './film-doc.mjs';
import { resolveClips } from './film-videos.mjs';
import { withoutGradeOwnership } from './grade-delivery.mjs';
import { acquireNvencSlot, FRAMES_709, hardwareDecoding } from 'openfilm/kernel/encoders';
import { guessedColors } from 'openfilm/kernel/seekable';
import { ffmpegRate, footageClock, pictureLead, SEEK_NUDGE_SECONDS } from './rate.mjs';
import { fileOf, kill } from './shared.mjs';

/**
 * @typedef {{ fps: number, num: number, den: number }} Rate a frame rate as rate.mjs has it
 * @typedef {'none' | 'screen' | 'video'} Tone how a browser shows a file's tones (TONES)
 * @typedef {{ codec: string, pix: string, w: number, h: number, range: 'tv' | 'pc', matrix: 'bt709' | 'bt601', srgb: boolean, tone: Tone, packetClock?: import('./rate.mjs').PacketClock }} Footage a file ffmpeg carries over as the browser shows it
 *   (`srgb`: its transfer is sRGB's; `tone`: how this browser shows its tones, once a frame of it has told)
 * @typedef {{ id: string, kind: 'video' | 'page' | 'still', track: number, at: number, clockAt?: number, end: number, from: number, speed: number,
 *   file: string | null, fit: 'contain' | 'cover', own: { w: number, h: number }, footage: Footage | null }} Layer
 *   a picture clip that is drawn: where it is on the film, a video's file, and for one that is plain what the file is (`footage`)
 * @typedef {{ tracks: { track: number, cues: { start: number, end: number }[] }[], still: boolean }} Captions
 *   the film's caption tracks that are drawn, each with when its cues are on; `still`: a cue's picture is the same for
 *   as long as it is on (nothing in it moves), so it is drawn once and laid over the footage
 * @typedef {{ stage: { w: number, h: number }, ground: string | null, layers: Layer[], captions: Captions }} Layers
 * @typedef {{ file: string, source?: Footage, range: 'tv' | 'pc', matrix: 'bt709' | 'bt601', tone: Tone, fit: 'contain' | 'cover', bars: boolean, want: number, speed: number, frames: number, packetClock?: import('./rate.mjs').PacketClock }
 *   | { gap: true, frames: number }} Segment frames of one video in a row (`want`: the file's second its first frame shows), or of the bare stage
 * @typedef {{ key: string, runs: [number, number][], at: number }} Overlay a picture laid over the plan's frames (the caption cues on: `key`
 *   says which), over its frames [a, b) counted from the plan's first, and the film's frame to draw it at
 * @typedef {{ segments: Segment[], frames: number, files: string[], overlays: Overlay[] }} Plan
 */

/**
 * Avoid filling the desktop cache with one-off chunks of a long film. This inexpensive
 * prefilter only selects candidates. The full decoder arguments, graph, overlay bytes
 * and current media identities still have to match in straight() for any actual hit.
 * Keep packet clocks out of the index: each can hold a whole recording's timestamps.
 * @param {Iterable<Plan>} plans
 * @returns {Set<Plan>}
 */
export function repeatedPlans(plans) {
  /** @type {Map<string, Plan>} */
  const first = new Map();
  /** @type {Set<Plan>} */
  const repeated = new Set();
  for (const plan of plans) {
    const key = JSON.stringify(plan.segments.map((s) => 'gap' in s ? [s.frames]
      : [s.file, Math.round(s.want * 1e6), s.speed, s.frames, s.fit, s.bars, s.range, s.matrix, s.tone]));
    const earlier = first.get(key);
    if (earlier) {
      repeated.add(earlier);
      repeated.add(plan);
    } else first.set(key, plan);
  }
  return repeated;
}

/** How far before the frame it wants a file is opened: the frames before it are decoded and thrown away. */
const LEAD = 0.5;
/* What sets a frame read straight apart from the one a browser drew, in levels of 255. Measured on footage the two
   draw alike (the same size, scaled down from 4K, cropped to cover, full range): a block of 8 × 8 pixels up to 16
   apart where they scale an edge differently, the whole frame up to 1.1. And on looks only a browser draws: a corner
   rounded 38 and more in a block, a frame late over 100 where anything moves; an opacity of 0.93 and a brightness of
   1.06 from 2.4 over the frame. */
const BLOCK_APART = 24;
const FRAME_APART = 1.8;
/** The same over the frame, of its color (the two chroma planes). */
const COLOR_APART = 1.8;

/** What a file's picture is, as ffprobe reads its first video stream; null when it has none.
 * @param {string} file @param {AbortSignal} [signal] @returns {Promise<Record<string, any> | null>} */
function probed(file, signal) {
  return new Promise((done) => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=codec_name,pix_fmt,width,height,start_time,sample_aspect_ratio,field_order,color_space,color_transfer,color_primaries,color_range,time_base,avg_frame_rate,r_frame_rate:format=start_time,format_name', '-of', 'json', file],
    { windowsHide: true, timeout: 20_000, signal }, (error, stdout) => {
      try {
        const info = error ? null : parseFfprobeJson(String(stdout));
        const stream = info?.streams?.[0];
        if (stream) { stream.container = info.format?.format_name; stream.containerStart = info.format?.start_time; }
        // The straight graph pads a leading gap with the first picture. Let the timeline composite the gap instead.
        done(process.platform === 'darwin' && pictureLead(stream?.start_time, info?.format?.start_time) > 0 ? null : stream ?? null);
      } catch { done(null); }
    });
  });
}

/**
 * A file's picture when ffmpeg carries it over as the browser shows it, else null: 8-bit 4:2:0 without alpha, square
 * pixels, whole frames, its colors BT.709's or BT.601's (said, or left unsaid: a browser takes a file of 720 lines or
 * more for BT.709, a smaller one for BT.601; a Mac's, the guess of the decoder it gives the file to, which for an
 * H.264 of 854×480 is BT.709's and for an AV1 or a VP9 is BT.709's at any size: seekable.mjs guessedColors), its
 * transfer theirs or sRGB's (a screen recording). HDR, ten bits and interlaced footage are drawn in the browser, which
 * has its own way with each.
 * @param {Record<string, any> | null} s @param {string} [platform] @returns {Footage | null}
 */
export function footageOf(s, platform = process.platform) {
  if (!s || !(s.width > 0 && s.height > 0)) return null;
  if (s.pix_fmt !== 'yuv420p' && s.pix_fmt !== 'yuvj420p') return null;
  if (s.sample_aspect_ratio && !['1:1', '0:1', 'N/A'].includes(s.sample_aspect_ratio)) return null;
  if (s.field_order && !['progressive', 'unknown'].includes(s.field_order)) return null;
  const said = (/** @type {unknown} */ v) => (typeof v === 'string' && v !== 'unknown' ? v : null);
  const SD = ['smpte170m', 'bt470bg'];
  /* one that says some of its colors is read by those and its height, as before: a frame of it drawn both ways tells
     whether the browser shows it so (render's check) */
  const none = !said(s.color_space) && !said(s.color_primaries) && !said(s.color_transfer);
  const matrix = said(s.color_space) ?? (none ? guessedColors(s, platform).matrix : s.height < 720 ? 'smpte170m' : 'bt709');
  if (matrix !== 'bt709' && !SD.includes(matrix)) return null;
  if (said(s.color_primaries) && s.color_primaries !== 'bt709' && !SD.includes(s.color_primaries)) return null;
  if (said(s.color_transfer) && !['bt709', 'smpte170m', 'iec61966-2-1'].includes(s.color_transfer)) return null;
  const packetClock = footageClock(s, platform);
  return { ...(packetClock ? { packetClock } : {}), codec: String(s.codec_name), pix: s.pix_fmt, w: s.width, h: s.height, range: s.color_range === 'pc' || s.pix_fmt === 'yuvj420p' ? 'pc' : 'tv',
    matrix: matrix === 'bt709' ? 'bt709' : 'bt601', srgb: s.color_transfer === 'iec61966-2-1', tone: 'none' };
}

/** What the film's page says of its clips' elements, in the page: each track's, in order, with how its CSS leaves it. */
const pageFacts = (/** @type {{ checkBox: boolean, FINISH: string[] }} */ { checkBox, FINISH }) => {
  const spans = /** @type {any} */ (window).__filmSpans?.();
  if (!spans) return null;
  const flat = (/** @type {string} */ v) => v === 'none' || v === 'normal' || v === 'matrix(1, 0, 0, 1, 0, 0)';
  const body = getComputedStyle(document.body);
  /* a clip's filter is off while it is hidden (the host's own rule, host.mjs), so the style as computed says nothing
     of it now: its own style is read, and the film's rules that reach it. Rules that cannot be read count as one */
  const filtered = (/** @type {Element} */ el) => {
    if (/** @type {HTMLElement} */ (el).style.filter || /** @type {HTMLElement} */ (el).style.backdropFilter) return true;
    /** @type {(rules: CSSRuleList) => boolean} */
    const reaches = (rules) => [...rules].some((rule) => {
      if (rule instanceof CSSStyleRule) return Boolean(rule.style.filter && rule.style.filter !== 'none' || rule.style.backdropFilter && rule.style.backdropFilter !== 'none') && el.matches(rule.selectorText);
      return 'cssRules' in rule ? reaches(/** @type {any} */ (rule).cssRules) : false;
    });
    try { return [...document.styleSheets].some((sheet) => reaches(sheet.cssRules)); } catch { return true; }
  };
  return {
    ground: body.backgroundColor, picture: body.backgroundImage, depth: body.perspective,
    spans,
    tracks: [...document.body.querySelectorAll(':scope > section')].map((section) => [...section.children]
      .filter((el) => ['IFRAME', 'VIDEO', 'IMG', 'AUDIO'].includes(el.tagName))
      .map((el) => {
        const css = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        /* as the film's CSS leaves it when it adds nothing: the box alone, the picture whole and in the middle of it */
        // A file's color samples can both come from a different, unedited cut of the same file.
        // A crop or a border inside the box can change the picture without changing its outer rect.
        const crop = checkBox && css.getPropertyValue('object-view-box');
        const plain = (!crop || crop === 'none' || crop === 'auto')
          /* its finish, which only a frame it is drawn in shows as a filter (film-doc.mjs FINISH) */
          && FINISH.every((name) => !Number(css.getPropertyValue(`--of-${name}`)))
          && (!checkBox || (css.backgroundImage === 'none' && (css.outlineStyle === 'none' || parseFloat(css.outlineWidth) === 0)
            && [css.borderRightWidth, css.borderBottomWidth].every((v) => parseFloat(v) === 0)))
          && css.opacity === '1' && flat(css.mixBlendMode) && flat(css.clipPath) && !filtered(el) && flat(css.maskImage) && flat(css.animationName)
          && flat(css.transform) && flat(css.rotate) && flat(css.scale) && flat(css.translate) && flat(css.boxShadow) && flat(css.backdropFilter)
          && [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius, css.borderTopWidth, css.borderLeftWidth,
            css.paddingTop, css.paddingLeft, css.paddingRight, css.paddingBottom].every((v) => parseFloat(v) === 0)
          && css.objectPosition === '50% 50%' && ['rgba(0, 0, 0, 0)', 'transparent'].includes(css.backgroundColor);
        return { tag: el.tagName, rect: [r.x, r.y, r.width, r.height], fit: css.objectFit, plain };
      })),
  };
};

/**
 * The film's pictures as its page has them: every clip that is drawn (its track not hidden, itself not disabled), from
 * the top track down, and for a video that is plain (see the head of this file) its file. A video graded by `--of-lut`
 * and otherwise plain is read from its graded copy (`graded`: the copy of a file graded by those LUTs, of the part
 * `time` plays, and the source second it starts at; seekable.mjs), which is what its page plays too. Null when the
 * page is not a film's, or says something this reading does not know: the film is drawn in the browser.
 * @param {{ page: import('playwright-core').Page }} film the film's page, ready @param {string} root the folder served @param {string} entry film.html, from it
 * @param {(file: string, luts: string[], time: number[] | null) => { file: string, from: number } | null} [graded]
 * @param {string} [timeline] the frozen edit served to this page, when rendering a queued export
 * @param {readonly [number, number][]} [renderRanges] the source windows already expanded to cover the rounded output frames
 * @param {AbortSignal} [signal]
 * @returns {Promise<Layers | null>}
 */
export async function layersOf(film, root, entry, graded, timeline, renderRanges, signal) {
  signal?.throwIfAborted();
  const text = timeline ?? readFileSync(join(root, decodeURI(entry)), 'utf8');
  const doc = readFilmFile(text).doc;
  const facts = doc && await film.page.evaluate(pageFacts, { checkBox: process.platform === 'darwin', FINISH: Object.keys(FINISH) });
  if (!doc || !facts || facts.depth !== 'none' || facts.tracks.length !== doc.tracks.length) return null;
  const stage = doc.stage;
  /* the stage behind the clips: a plain color, for what a video does not cover of it */
  const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(facts.ground);
  const ground = rgb && facts.picture === 'none' ? `0x${rgb.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : null;
  /** @type {Map<string, any>} */
  const spans = new Map(facts.spans.map((/** @type {any} */ s) => [s.id, s]));
  const resolveClip = resolveClips(root, entry);
  const present = new Set();
  /** @type {Map<string, Footage | null>} */
  const files = new Map();
  /** @type {(() => void)[]} */
  const cuts = [];
  /** @type {Layer[]} */
  const layers = [];
  for (const [ti, track] of doc.tracks.entries()) {
    const els = facts.tracks[ti];
    if (track.captions || els.length !== track.clips.length) { if (track.captions) continue; return null; }
    for (const [ci, clip] of track.clips.entries()) {
      const kind = kindOf(clip);
      const span = spans.get(clip.id);
      if (!kind || kind === 'sound' || track.hidden || clip.disabled) continue;
      if (!span || !(span.end > span.at)) return null;
      const el = els[ci];
      /** @type {Layer} */
      const layer = { id: clip.id, kind, track: ti, at: span.pictureAt ?? span.at, clockAt: span.at, end: span.pictureEnd ?? span.end, from: 0, speed: 1, file: null, fit: 'contain', own: { w: span.w ?? 0, h: span.h ?? 0 }, footage: null };
      layers.push(layer);
      // Keep the layer in the clock, but do not probe or color-match footage the timeline
      // has deliberately left unloaded. Untrimmed sources still need their native duration.
      if (kind !== 'video' || (process.platform === 'darwin' && clipOutsideRanges(clip, renderRanges))) continue;
      /* a video's file, plain or not: what a browser needs a copy of, where it draws it (render.mjs) */
      try { layer.file = resolveClip(clip.src); } catch { continue; }
      // Reversed cuts are sought by the timeline, and so is footage whose speed changes. The direct decoder reads forward, at one speed.
      if (clip.reverse || clip.speedCurve) continue;
      if (el.tag !== 'VIDEO' || !el.plain || !(layer.own.w > 0 && layer.own.h > 0)) continue;
      if (el.fit !== 'contain' && el.fit !== 'cover') continue;
      /* its box is the stage */
      if ([el.rect[0], el.rect[1], el.rect[2] - stage.w, el.rect[3] - stage.h].some((d) => Math.abs(d) > 0.5)) continue;
      /* no fade, and no effect a host makes of its custom properties (a cutout, a retouch, a place in 3D), but a grade:
         its graded copy is the picture */
      const luts = lutsOf(clip);
      if (clipFade(clip) || /--(of|fx)-/.test(withoutGradeOwnership(clip.style).replace(/--of-lut\s*:[^;]*;?/g, ''))) continue;
      if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(clip.src)) continue;
      if (!present.has(layer.file) && !existsSync(layer.file)) continue;
      present.add(layer.file);
      let copy = null;
      if (luts.length) {
        try { copy = graded?.(layer.file, luts.map(resolveClip), clip.time?.length === 2 ? clip.time : null) ?? null; } catch { copy = null; }
        if (!copy) continue;
      }
      const file = copy?.file ?? layer.file;
      if (copy) layer.file = file;
      files.set(file, null);
      cuts.push(() => {
        const footage = files.get(file);
        if (!footage) return;
        const cut = clipSpan(clip, span.native ?? NaN);
        Object.assign(layer, { footage: { ...footage }, fit: el.fit, from: cut.from - (copy?.from ?? 0), speed: cut.speed });
      });
    }
  }
  // Match compose's bounded probe concurrency. Each source is read once per scan.
  // Layers stay in paint order and own their mutable color calibration independently.
  const pending = files.keys();
  const probe = async () => {
    for (const file of pending) {
      signal?.throwIfAborted();
      files.set(file, footageOf(await probed(file, signal)));
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, files.size) }, probe));
  signal?.throwIfAborted();
  for (const apply of cuts) apply();
  /* the caption tracks: when each cue is on, and whether a cue stands still while it is (no animation in the file's
     styles, no word lit as it is said) */
  /** @type {Captions} */
  const captions = { tracks: [], still: true };
  for (const [ti, track] of doc.tracks.entries()) {
    if (!track.captions || track.hidden) continue;
    let vtt;
    try { vtt = readVtt(readFileSync(fileOf(root, entry, srcHref(track.captions.src)), 'utf8')); } catch { continue; }
    const layout = await subtitleLayout(vtt);
    if (layout?.style.fadeMs || layout?.style.karaoke) captions.still = false;
    // The library supplies the keyframes and animation declarations for these variables.
    // Studio also writes explicit "none" for captions with no motion.
    if (!layout && vtt.styles.some(css => /--(?:in|loop|out)\s*:(?!\s*none\s*(?:!important\s*)?[;}])/i.test(css))) captions.still = false;
    if (vtt.styles.some((css) => /animation|@keyframes|transition|:past|:future/i.test(css)) || vtt.cues.some((c) => /<\d+:\d\d/.test(c.text))) captions.still = false;
    captions.tracks.push({ track: ti, cues: vtt.cues.map((c) => ({ start: c.start, end: c.end })) });
  }
  return { stage, ground, layers, captions };
}

/** Whether a picture of `own` size fills a stage whole when it is fitted inside it: the same shape, to a pixel. */
const fills = (/** @type {{ w: number, h: number }} */ own, /** @type {{ w: number, h: number }} */ stage) => {
  const k = Math.min(stage.w / own.w, stage.h / own.h);
  return Math.round(own.w * k) >= stage.w && Math.round(own.h * k) >= stage.h;
};

/** @param {number} frame @param {number} fps @param {number} duration */
const secondOf = (frame, fps, duration) => Math.min(Math.max(0, frame / fps), duration - 1e-4);

/** The first frame in [a, b) at or after time, or b if none.
 * @param {number} time @param {number} a @param {number} b @param {number} fps @param {number} duration */
function firstAt(time, a, b, fps, duration) {
  while (a < b) {
    const mid = a + Math.floor((b - a) / 2);
    if (secondOf(mid, fps, duration) < time) a = mid + 1;
    else b = mid;
  }
  return a;
}

/**
 * Only a clip or cue boundary can change which layers are direct and which captions are visible.
 * Find the first sampled frame at or after each boundary with the exact playback comparison.
 * Multiplying by fps and rounding up can move a cut by one frame, especially at fractional rates.
 * The source time within a segment is still calculated separately for its actual first frame.
 * @param {Layers} film @param {number} a @param {number} b @param {number} fps @param {number} duration
 */
export function straightStarts(film, a, b, fps, duration) {
  if (b <= a) return [];
  if (b === a + 1) return [a];
  const first = secondOf(a, fps, duration), last = secondOf(b - 1, fps, duration);
  const starts = new Set([a]);
  const add = (/** @type {number} */ time) => {
    if (!(first < time && time <= last)) return;
    starts.add(firstAt(time, a, b, fps, duration));
  };
  for (const layer of film.layers) { add(layer.at); add(layer.end); }
  for (const track of film.captions.tracks) for (const cue of track.cues) { add(cue.start); add(cue.end); }
  return [...starts].sort((x, y) => x - y);
}

/**
 * Frames [a, b) of the film as footage alone, or null when a browser has to draw any of them. At each frame the
 * clips on are looked at from the top: a plain video that covers the stage is the picture (what is under it is not
 * seen), with nothing over it; one that leaves bars is the picture when it is the only clip on, over a stage of a
 * plain color; no clip on is the bare stage. Caption cues on at a frame are a picture over it (`overlays`), when
 * they stand still and their tracks are above the clips on; cues that move are drawn.
 * @param {Layers} film @param {number} a @param {number} b @param {number} fps @param {number} duration the film's, in seconds
 * @returns {Plan | null}
 */
export function straightPlan(film, a, b, fps, duration) {
  /** @type {Segment[]} */
  const segments = [];
  /** @type {Map<string, Overlay>} */
  const overlays = new Map();
  /** @type {{ key: string, first: number } | null} */
  let lit = null;
  const unlit = (/** @type {number} */ f) => {
    if (!lit) return;
    const over = overlays.get(lit.key) ?? { key: lit.key, runs: [], at: lit.first };
    over.runs.push([lit.first - a, f - a]);
    overlays.set(lit.key, over);
    lit = null;
  };
  /** @type {{ layer: Layer | null, first: number } | null} */
  let run = null;
  const close = (/** @type {number} */ f) => {
    if (!run) return;
    const frames = f - run.first;
    const layer = run.layer;
    if (!layer) segments.push({ gap: true, frames });
    else {
      const t = secondOf(run.first, fps, duration);
      const footage = /** @type {Footage} */ (layer.footage);
      segments.push({ file: /** @type {string} */ (layer.file), source: footage, range: footage.range, matrix: footage.matrix, tone: footage.tone, fit: layer.fit,
        ...(footage.packetClock ? { packetClock: footage.packetClock } : {}), bars: layer.fit === 'contain' && !fills(layer.own, film.stage), want: layer.from + Math.max(0, t - (layer.clockAt ?? layer.at)) * layer.speed, speed: layer.speed, frames });
    }
  };
  for (const f of straightStarts(film, a, b, fps, duration)) {
    /* the second the film's page is asked for, as render asks it */
    const t = secondOf(f, fps, duration);
    const on = film.layers.filter((l) => t >= l.at && t < l.end);
    /** @type {Layer | null} */
    let layer = null;
    if (on.length) {
      /* the top track's; where two of its clips touch (one's last moment is the other's first, to a rounding), the
         later one, as the page paints it over the earlier */
      const top = /** @type {Layer} */ (on.filter((l) => l.track === on[0].track).at(-1));
      if (!top.footage) return null;
      const covers = top.fit === 'cover' || fills(top.own, film.stage);
      if (!covers && (on.length > 1 || !film.ground)) return null;
      layer = top;
    } else if (!film.ground) return null;
    /* the cues on, by track and number: the same ones are the same picture */
    const cues = film.captions.tracks.map((track) => ({ track: track.track, on: track.cues.flatMap((c, i) => (c.start <= t && t < c.end ? [i] : [])) })).filter((c) => c.on.length);
    const key = cues.map((c) => `${c.track}:${c.on.join(',')}`).join(' ');
    if (key && (!film.captions.still || cues.some((c) => on.length && c.track > on[0].track))) return null;
    if (lit && lit.key !== key) unlit(f);
    if (key && !lit) lit = { key, first: f };
    if (!run || run.layer !== layer) { close(f); run = { layer, first: f }; }
  }
  close(b);
  unlit(b);
  return { segments, frames: b - a, files: [...new Set(segments.flatMap((s) => ('file' in s ? [s.file] : [])))], overlays: [...overlays.values()] };
}

/* a level of 0 to 255 as light, by a curve, and that light as sRGB writes it */
const SRGB = (/** @type {string} */ light) => `255*if(lte(${light},0.0031308),12.92*${light},1.055*pow(${light},1/2.4)-0.055)`;
/**
 * How a browser shows footage's tones, measured on ramps: as they are (`none`: a file whose transfer is sRGB's, and
 * any file decoded on the processor), or read as light and written again as the screen's sRGB, which lifts the middle
 * tones by a twentieth. `screen`: read by a gamma of 1.961, as the Mac's own video path reads BT.709 (footage decoded
 * on its chip). `video`: read by BT.709's own curve. Which one a file gets is told by a frame of it drawn both ways
 * (render's check): the frames a browser draws carry it, so the frames read straight are given the same, red, green
 * and blue each through a table of 256. A render's browser is given most footage that its page shows lifted as a copy
 * it shows as it is (seekable.mjs asIsCopies): that footage is read as it is (asShown).
 */
const TONES = /** @type {Record<Tone, string | null>} */ ({
  none: null,
  screen: SRGB('pow(val/255,1.961)'),
  video: SRGB('if(lt(val/255,0.081),val/255/4.5,pow((val/255+0.099)/1.099,1/0.45))'),
});
/** The tones a file may be shown in here, the likeliest first. @param {Footage} footage @returns {Tone[]} */
export const tonesFor = (footage) => (footage.srgb ? ['none', 'screen', 'video'] : process.platform === 'darwin' ? ['screen', 'none', 'video'] : ['none', 'video', 'screen']);

/**
 * The footage a render's browser is given as a copy it shows as it is (`asIs`, seekable.mjs playedAsIs), read straight
 * as it is: its tone was told on the file as the film's page plays it (`screen` on a Mac, settle), and the frames the
 * browser draws show it from its copy, as it is. The files it does so for, each with the tone it was told.
 * @param {Layers} film @param {(file: string) => Promise<{ primaries: string, matrix: string } | null>} asIs the colors
 *   a copy of a file shown as it is says, or null when there is none @returns {Promise<Map<string, Tone>>}
 */
export async function asShown(film, asIs) {
  /** @type {Map<string, Tone>} */
  const told = new Map();
  /** @type {Map<string, boolean>} The browser serves one color treatment per file in this render. */
  const shown = new Map();
  for (const l of film.layers) {
    if (!l.footage || l.footage.tone === 'none' || !l.file) continue;
    if (!shown.has(l.file)) shown.set(l.file, !!await asIs(l.file));
    if (!shown.get(l.file)) continue;
    told.set(l.file, l.footage.tone);
    l.footage.tone = 'none';
  }
  return told;
}

/**
 * Frames [f0, f1) of the film as runs, each read straight (`straight`) or drawn: where the film's footage is its
 * whole picture, and where it is not. A run begins and ends `grid` frames (or a multiple) from f0, as render's chunks
 * do; a stretch of footage shorter than `least` frames is drawn with what is around it.
 * @param {Layers} film @param {number} f0 @param {number} f1 @param {number} fps @param {number} duration @param {{ grid: number, least: number }} how
 * @returns {{ a: number, b: number, straight: boolean }[]}
 */
export function straightRuns(film, f0, f1, fps, duration, { grid, least }) {
  /** @type {{ a: number, b: number, straight: boolean }[]} */
  const runs = [];
  const put = (/** @type {number} */ a, /** @type {number} */ b, /** @type {boolean} */ straight) => {
    if (b <= a) return;
    const last = runs.at(-1);
    if (last && last.straight === straight) last.b = b;
    else runs.push({ a, b, straight });
  };
  let at = f0;
  const starts = straightStarts(film, f0, f1, fps, duration);
  starts.push(f1);
  for (const [i, f] of starts.entries()) {
    const plain = f < f1 && !!straightPlan(film, f, f + 1, fps, duration);
    if (plain) continue;
    /* frames [at, f) are footage alone: kept from the grid's line at or after `at` to the one at or before f */
    const a = f0 + Math.ceil((at - f0) / grid) * grid;
    const b = f === f1 ? f1 : f0 + Math.floor((f - f0) / grid) * grid;
    if (b - a >= least) { put(runs.at(-1)?.b ?? f0, a, false); put(a, b, true); }
    at = starts[i + 1] ?? f1;
  }
  put(runs.at(-1)?.b ?? f0, f1, false);
  return runs;
}

/** A number as ffmpeg's filters read it: plain decimals, never an exponent. */
export const num = (/** @type {number} */ n) => (Number.isInteger(n) ? String(n) : n.toFixed(6).replace(/0+$/, '').replace(/\.$/, ''));

/** The exact input tick used to anchor a seek. @param {number} want @param {number} [nudge] */
export const footageTick = (want, nudge = SEEK_NUDGE_SECONDS) => Math.floor((want + nudge) * 1e6 + 1e-3);

/**
 * A file's frames on the film's clock, as a browser shows them: ffmpeg's options that open `file` a little before the
 * moment `want` (its own second the first frame shows), and the start of a chain that takes input `n` to `frames` of
 * the film's frames from there at `speed`, each the file's frame on screen at that moment, numbered from 0.
 * @param {string} file @param {{ want: number, speed: number, frames: number, packetClock?: import('./rate.mjs').PacketClock }} s @param {Rate} rate @param {string[]} [decoding]
 * @returns {{ input: string[], chain: (n: number, beforeRepeat?: string) => string }}
 */
export function footageFrames(file, s, rate, decoding = []) {
  const R = ffmpegRate(rate);
  const fps = rate.fps;
  /* the moment the first frame is wanted at, and the file opened before it. The file's frames are put on a clock
     of microseconds that reads `lead` of the film's frames at that moment, so every frame decoded lands at or after
     its 0 (its start filled with the first picture); a frame of the film is the last of the file's begun by its
     tick. The ones wanted are told by their number from the clock's start: a time would be rounded to the clock */
  // At 30 fps, a 1 ms offset would show the next 30000/1001 picture early on frames 1–30.
  const clock = s.packetClock;
  const nudge = clock && 'windowsNtsc' in clock ? 1e-6 : SEEK_NUDGE_SECONDS;
  const moment = s.want + nudge;
  /* times are kept to the microsecond, as a browser keeps them: a frame's, to the nearest; the moment asked,
     rounded down. So a frame that begins a fraction of a microsecond after the moment is not on screen yet (at
     29.97 fps, footage shot at 30 has such a frame every thousand) */
  const asked = footageTick(s.want, nudge);
  let align = '';
  const sourceStep = s.speed * 1e6 / fps;
  if (clock && 'tick' in clock && sourceStep > clock.tick + 2) {
    // The source packet clock and the output timeline are independent. A half-speed clip lands exactly
    // on every other source-frame boundary; a sub-frame trim need not land on a boundary at all.
    const units = 1000000 * clock.den;
    const frame = `round(PTS*${clock.num}/${units})`;
    const exact = `(${frame}*${units}/${clock.num})`;
    const nominal = `floor((${frame}*${units}+${clock.num / 2})/${clock.num})`;
    // Matroska rounds a positive half-tick up. Keep the rate rational until the final division.
    // 15 frames at 30000/1001 are 500.5 ms; forming a decimal frame period first can produce 500 ms.
    const denominator = clock.num * clock.tick;
    const tickAt = (/** @type {string} */ index) => `(floor((${index}*${units}+${denominator / 2})/${denominator})*${clock.tick})`;
    const output = `((${exact}-${s.want * 1e6})/${sourceStep})`;
    const onGrid = `lte(abs(${output}-round(${output}))*${sourceStep},0.5)`;
    const eligible = `${onGrid}*gt(PTS,${nominal})*eq(PTS,${tickAt(frame)})*eq(PREV_INPTS,${tickAt('('+frame+'-1)')})`;
    align = `setpts='if(${eligible},${nominal},PTS)',`;
  }
  const open = Math.max(0, moment - LEAD);
  /* a lead that is whole microseconds too (every third frame at 29.97), so nothing is rounded on the way */
  const period = (1e6 * rate.den) / rate.num;
  let lead = Math.ceil(((moment - open) / s.speed) * fps) + 2;
  for (let more = 0; more < 2000; more++) if (Math.abs((lead + more) * period - Math.round((lead + more) * period)) < 1e-6) { lead += more; break; }
  return {
    input: [...decoding, '-ss', num(open), '-t', num(moment - open + (s.frames / fps) * s.speed + 1), '-copyts', '-i', file],
    chain: (n, beforeRepeat = '') => `[${n}:v:0]settb=AVTB,${align}setpts=(PTS-${asked})/${num(s.speed)}+${Math.round(lead * period)},`
      + `${beforeRepeat ? beforeRepeat + ',' : ''}fps=${R}:round=up:start_time=0,`
      + `tpad=stop_mode=clone:stop_duration=${num(s.frames / fps + 1)},trim=start_frame=${lead}:end_frame=${lead + s.frames},setpts=PTS-STARTPTS`,
  };
}

/**
 * ffmpeg's inputs and filters for a plan: each segment's file opened a little before the frame it starts at, its
 * frames put on the film's clock and one taken for each of the film's (the frame on screen at that moment, as a
 * browser shows it: the last one begun by the seek, host.mjs SEEK_INSIDE_FRAME), fitted to the stage, and the
 * segments joined; then each overlay's picture (`pictures`: its file, a PNG with alpha, by its key) laid over the
 * frames it is on at. The result is `[film]`: 8-bit 4:2:0, BT.709, `size` large; `count`: how many inputs it reads.
 * @param {Plan} plan @param {{ size: { w: number, h: number }, rate: Rate, ground: string | null, decoding?: string[], pictures?: Map<string, string> }} how
 * @returns {{ inputs: string[], graph: string, count: number }}
 */
export function straightGraph(plan, { size, rate, ground, decoding = [], pictures = new Map() }) {
  const R = ffmpegRate(rate);
  const fps = rate.fps;
  const inputs = [];
  const chains = [];
  const tagged = 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv';
  let input = 0;
  for (const [i, s] of plan.segments.entries()) {
    if ('gap' in s) {
      chains.push(`color=c=${ground ?? '0x000000'}:s=${size.w}x${size.h}:r=${R}:d=${num(s.frames / fps)},format=yuv420p,${tagged},trim=end_frame=${s.frames}[s${i}]`);
      continue;
    }
    const footage = footageFrames(s.file, s, rate, decoding);
    inputs.push(...footage.input);
    const fit = s.fit === 'cover'
      ? `scale=${size.w}:${size.h}:force_original_aspect_ratio=increase:flags=lanczos:in_color_matrix=${s.matrix}:out_color_matrix=bt709:in_range=${s.range}:out_range=tv,crop=${size.w}:${size.h}`
      : `scale=${size.w}:${size.h}:force_original_aspect_ratio=decrease:flags=lanczos:in_color_matrix=${s.matrix}:out_color_matrix=bt709:in_range=${s.range}:out_range=tv`
        + (s.bars ? `,pad=${size.w}:${size.h}:(ow-iw)/2:(oh-ih)/2:color=${ground ?? '0x000000'}` : `,scale=${size.w}:${size.h}:flags=lanczos`);
    chains.push(`${footage.chain(input++)},`
      + `${fit},${TONES[s.tone] ? `${tagged},format=gbrp,lutrgb=r='${TONES[s.tone]}':g='${TONES[s.tone]}':b='${TONES[s.tone]}',scale=out_color_matrix=bt709:out_range=tv,` : ''}format=yuv420p,setsar=1,${tagged}[s${i}]`);
  }
  const all = plan.segments.map((_, i) => `[s${i}]`).join('');
  const joined = plan.overlays.length ? 'under0' : 'film';
  chains.push(plan.segments.length > 1 ? `${all}concat=n=${plan.segments.length}:v=1:a=0,setpts=N/((${R})*TB)[${joined}]` : `${all}setpts=N/((${R})*TB)[${joined}]`);
  /* each overlay's one picture, held for the frames it is on at: its colors made the film's (BT.709, as the frames
     a browser draws are), its alpha kept, laid over in 4:2:0 as the encoder takes the film */
  for (const [i, over] of plan.overlays.entries()) {
    const file = pictures.get(over.key);
    if (!file) throw new Error(`no picture for the captions ${over.key}`);
    inputs.push('-i', file);
    const on = over.runs.map(([from, to]) => `between(n,${from},${to - 1})`).join('+');
    chains.push(`[${input++}:v]scale=${size.w}:${size.h}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuva420p[over${i}]`);
    chains.push(`[under${i}][over${i}]overlay=format=yuv420:eof_action=repeat:enable='${on}',${tagged}[${i === plan.overlays.length - 1 ? 'film' : `under${i + 1}`}]`);
  }
  return { inputs, graph: chains.join(';'), count: input };
}

// Select by vendor. The default D3D11 adapter on a hybrid PC can be NVIDIA.
export const amdDecoder = Object.freeze([
  '-hwaccel', 'd3d11va', '-init_hw_device', 'd3d11va=amd:,vendor_id=0x1002', '-hwaccel_device', 'amd',
]);

/** A plain SDR shot can stay on AMD from decode to encode, even when CUDA is
 * the system's preferred decoder. Only time and metadata filters are allowed.
 * @param {Plan} plan @param {{ w: number, h: number }} size @param {Rate} rate
 * @param {{ video: string[], pix: string }} format @param {NodeJS.Platform} [platform] */
export function amfGraph(plan, size, rate, format, platform = process.platform) {
  if (platform !== 'win32' || plan.segments.length !== 1 || plan.overlays.length ||
      format.video[0] !== '-c:v' || format.video[1] !== 'h264_amf' || format.video.includes('-pix_fmt') ||
      format.pix !== `scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,${FRAMES_709}`) return null;
  const s = plan.segments[0];
  if ('gap' in s || s.bars || s.range !== 'tv' || s.matrix !== 'bt709' || s.tone !== 'none' ||
      s.source?.codec !== 'h264' || s.source.pix !== 'yuv420p' || s.source.srgb ||
      s.source.w !== size.w || s.source.h !== size.h || size.w % 2 || size.h % 2) return null;
  const { input, chain } = footageFrames(s.file, s, rate, [...amdDecoder, '-hwaccel_output_format', 'd3d11', '-extra_hw_frames', '8']);
  return { inputs: input, graph: `${chain(0)},setsar=1,setpts=N/((${ffmpegRate(rate)})*TB),${FRAMES_709}:range=tv[out]` };
}

/** How many pictures a file holds. @param {string} file @param {AbortSignal} [signal] @returns {Promise<number>} */
export function framesIn(file, signal) {
  let closed = Promise.resolve();
  /** @type {Promise<number>} */
  const count = new Promise((done, fail) => {
    if (signal?.aborted) { fail(new Error('cancelled')); return; }
    const proc = execFile('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file],
      { windowsHide: true }, (error, stdout) => {
        signal?.removeEventListener('abort', stop);
        if (signal?.aborted) fail(new Error('cancelled'));
        else done(error ? -1 : parseInt(String(stdout), 10));
      });
    // An execFile error can precede close. On cancellation the caller must
    // not release a checkpoint directory with a live child still using it.
    if (signal && proc.pid) closed = new Promise(resolve => proc.once('close', () => resolve()));
    const stop = () => kill(proc);
    signal?.addEventListener('abort', stop, { once: true });
  });
  return count.finally(() => closed);
}

/**
 * A plan's frames encoded into `file` with `format` (render's: the same options as the parts a browser draws):
 * decoded on the graphics chip when it decodes here, and again on the processor when that fails. A file that does
 * not come to the plan's frames exactly is an error, as any other: the part is then drawn in the browser.
 * @param {Plan} plan @param {string} file
 * `onFrames`: told how many frames are written, as they are.
 * @param {{ size: { w: number, h: number }, rate: Rate, ground: string | null, format: { video: string[], pix: string }, pictures?: Map<string, string>, repeat?: import('./repeat-media.mjs').RepeatMedia | null, signal?: AbortSignal, encoderTimeoutMs?: number, onFrames?: (n: number) => void }} how
 */
export async function straight(plan, file, { size, rate, ground, format, pictures, repeat, signal, onFrames, encoderTimeoutMs }) {
  const chip = await hardwareDecoding();
  /** @type {unknown} */
  let failure = null;
  const amd = chip[1] === 'cuda' && amfGraph(plan, size, rate, format);
  const attempts = chip.length ? [chip, []] : [[]];
  for (const attempt of amd ? [amd, ...attempts] : attempts) {
    const { inputs, graph } = Array.isArray(attempt)
      ? straightGraph(plan, { size, rate, ground, decoding: attempt, pictures }) : attempt;
    let cached = null;
    if (repeat) {
      // Caption PNG paths belong to this render. Key them by content; footage retains its path and file identity.
      const overlayFiles = new Set(pictures?.values());
      /** @type {string[]} */
      const media = [];
      /** @type {string[]} */
      const generated = [];
      const args = inputs.map((arg, i) => {
        if (inputs[i - 1] !== '-i') return arg;
        return overlayFiles.has(arg) ? ['overlay', generated.push(arg) - 1] : ['media', media.push(arg) - 1];
      });
      cached = await repeat.entry(['direct-picture', args, graph, format.pix, format.video, ffmpegRate(rate), plan.frames, extname(file)], media, generated);
      if (await cached?.restore(file)) { signal?.throwIfAborted(); onFrames?.(plan.frames); return true; }
    }
    /* an NVENC encoder waits for one of the process's sessions (acquireNvencSlot), held while its ffmpeg runs */
    const release = await acquireNvencSlot(format.video, signal);
    try {
      await encodeGraph([...inputs, '-filter_complex', attempt === amd ? graph : `${graph};[film]${format.pix}[out]`, '-map', '[out]', '-r', ffmpegRate(rate),
        ...format.video, '-map_metadata', '-1', '-map_chapters', '-1', file],
        { signal, timeoutMs: encoderTimeoutMs, onFrames }).finally(release);
      const frames = await framesIn(file, signal);
      if (frames !== plan.frames) throw new Error(`ffmpeg: ${frames} frames read straight from the footage, ${plan.frames} wanted`);
      await cached?.save(file);
      return false;
    } catch (e) {
      if (signal?.aborted) throw new Error('cancelled');
      failure = graphFailure(failure, e, format.video);
    }
  }
  throw failure;
}

/**
 * How far a frame read straight from its footage is from the picture the browser drew (`drawn`: a PNG of the stage
 * at that frame), in the pixels the encoder is given (4:2:0, where the two ways of spreading a file's color over its
 * pixels come to the same): their difference in brightness averaged over blocks of 8 × 8 pixels, as the block
 * furthest apart (`most`) and the whole frame (`mean`), and in color over the whole frame (`color`), in levels of
 * 255. Null when it could not be told.
 * @param {Plan} plan one frame @param {Buffer} drawn @param {{ stage: { w: number, h: number }, rate: Rate, ground: string | null, pictures?: Map<string, string> }} how
 * @returns {Promise<{ most: number, mean: number, color: number } | null>}
 */
export function apart(plan, drawn, { stage, rate, ground, pictures }) {
  const { inputs, graph, count } = straightGraph(plan, { size: stage, rate, ground, pictures });
  /* blocks of 8 × 8 of the picture's brightness, of 4 × 4 of its color (half as many each way): an even count */
  const w = Math.ceil(stage.w / 16) * 2, h = Math.ceil(stage.h / 16) * 2;
  return new Promise((done) => {
    const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', ...inputs, '-f', 'image2pipe', '-c:v', 'png', '-i', 'pipe:0',
      '-filter_complex', `${graph};[${count}:v]scale=${stage.w}:${stage.h}:out_color_matrix=bt709:out_range=tv,format=yuv420p[drawn];`
        + `[film][drawn]blend=all_mode=difference,scale=${w}:${h}:flags=area[out]`,
      '-map', '[out]', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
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

/**
 * Whether a frame read straight from its footage is the picture the browser drew. A block far apart is something of
 * the look only the browser draws (a corner rounded, a border), or another frame of footage that moves; the whole
 * frame apart, a look over all of it (a tint, a fade); a little everywhere is how each scales and rounds.
 * @param {Plan} plan one frame @param {Buffer} drawn @param {{ stage: { w: number, h: number }, rate: Rate, ground: string | null, pictures?: Map<string, string> }} how
 */
export async function alike(plan, drawn, how) {
  const far = await apart(plan, drawn, how);
  return !!far && far.most < BLOCK_APART && far.mean < FRAME_APART && far.color < COLOR_APART;
}

/**
 * The footage that is drawn alike both ways, told by the picture: for each file a plan would read straight, a frame
 * or two of it are drawn by the film's page and read straight, in each of the tones a browser may show it in, until
 * one is the same picture (`alike`); that is the file's tone. A file no tone fits, or whose frame the page cannot
 * draw (footage this browser does not play), is drawn in the browser: its layers lose their footage.
 * @param {{ seek: (t: number) => Promise<unknown>, capture: (how: { format: 'png' }) => Promise<Buffer>, page?: import('playwright-core').Page }} page the film's page, at the stage's own size
 * @param {Layers} film @param {Rate} rate @param {number} duration the film's
 * @param {{ first: number, last: number }} [window] export frames [first, last) covered by the graded copies
 */
export async function settle(page, film, rate, duration, window) {
  const fps = rate.fps;
  const how = { stage: film.stage, rate, ground: film.ground };
  /** @type {Map<string, Layer[]>} the layers of each file as it is fitted */
  const groups = new Map();
  for (const l of film.layers) if (l.footage) {
    const key = `${l.file}\n${l.fit}`;
    const group = groups.get(key) ?? [];
    group.push(l);
    groups.set(key, group);
  }
  /* the footage alone is told here: the page draws its frames without the captions over them, which have their own
     check (render.mjs) */
  const bare = { ...film, captions: { tracks: [], still: true } };
  const uncaptioned = film.captions.tracks.length ? await page.page?.addStyleTag({ content: '[data-film-captions] { visibility: hidden !important; }' }) : null;
  /* a page's first pictures come out a little off the rest (render.mjs): one is taken and thrown away */
  let warm = false;
  for (const layers of groups.values()) {
    /* frames where the file is the film's whole picture: a quarter and three quarters into its clips, the first two */
    /** @type {{ f: number, plan: Plan }[]} */
    const frames = [];
    for (const l of layers) {
      if (frames.length === 2) break;
      // A range-limited grade can start after the clip's in-point. Sample the
      // intersection on the film clock, then let straightPlan apply the copy offset.
      const a = window && firstAt(l.at, window.first, window.last, fps, duration);
      const b = window && firstAt(l.end, window.first, window.last, fps, duration);
      if (a != null && b != null && b <= a) continue;
      for (const share of [0.25, 0.75]) {
        const f = a != null && b != null ? a + Math.floor((b - a) * share) : Math.round((l.at + (l.end - l.at) * share) * fps);
        if (frames.some(x => x.f === f)) continue;
        const plan = straightPlan(bare, f, f + 1, fps, duration);
        const s = plan?.segments[0];
        if (plan && s && 'file' in s && s.file === l.file && s.fit === l.fit) frames.push({ f, plan });
        if (frames.length === 2) break;
      }
    }
    if (!frames.length) {
      // A covered sample cannot authorize an unchecked grade elsewhere in the selection.
      if (window) for (const l of layers) l.footage = null;
      continue;
    }
    const footage = /** @type {Footage} */ (layers[0].footage);
    /** @type {Tone | null} */
    let tone = null;
    try {
      for (const [i, { f, plan }] of frames.entries()) {
        const t = secondOf(f, fps, duration);
        if (!warm) { await page.seek(t); await page.capture({ format: 'png' }); warm = true; }
        await page.seek(t);
        const drawn = await page.capture({ format: 'png' });
        const toned = (/** @type {Tone} */ as) => ({ ...plan, segments: plan.segments.map((s) => ('file' in s ? { ...s, tone: as } : s)) });
        if (i === 0) {
          for (const as of tonesFor(footage)) if (await alike(toned(as), drawn, how)) { tone = as; break; }
        } else if (tone && !await alike(toned(tone), drawn, how)) tone = null;
        if (!tone) break;
      }
    } catch { tone = null; }
    for (const l of layers) {
      if (tone) /** @type {Footage} */ (l.footage).tone = tone;
      else l.footage = null;
    }
  }
  await uncaptioned?.evaluate((el) => /** @type {Element} */ (el).remove()).catch(() => {});
}

/**
 * A film's page that draws its captions alone, on nothing: every clip of it off, so a frame of it is the cues on at
 * that moment and costs no footage sought. Its pictures are what `straightGraph` lays over the footage.
 * @param {{ page: import('playwright-core').Page }} film a page of the film opened to be transparent
 */
export async function captionsAlone(film) {
  await film.page.addStyleTag({ content: 'html, body { background: transparent !important; }' });
  await film.page.evaluate(() => { for (const c of /** @type {any} */ (window).__filmEditor?.stage.clips() ?? []) c.hidden = true; });
}
