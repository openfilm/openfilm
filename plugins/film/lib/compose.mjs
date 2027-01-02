// @ts-check
/**
 * A film composed by ffmpeg where it is what an editor composes, its pages drawn by the browser only when they change.
 *
 * A browser draws every frame of a film and each is taken as a picture: right for pages, which only a browser draws,
 * and many times slower than it need be for footage and stills, which an editor composes on the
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
import { pageRead } from './page-read.mjs';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { macHeic } from 'openfilm/kernel/media-kind';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, freemem, tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { extname, join } from 'node:path';
import { clipFade, clipSpan, fadeGain, FINISH, fittedFade, kindOf, lutsOf, readFilmFile, srcHref } from './film-doc.mjs';
import { prepareWindowsFilters, rejectWindowsFilter, windowsTurnFilter } from './windows-filters.mjs';
import { neutralDisplay, nv12Fit, residentDelivery } from './windows-resident.mjs';
/** @typedef {import('./windows-filters.mjs').WindowsFilterMode} WindowsFilterMode */
/** @typedef {import('./windows-filters.mjs').Turn} Turn */
import { watchPagePlanning } from './host.mjs';
import { amdDecoder, footageFrames, footageTick, framesIn, num } from './direct.mjs';
import { learnedLook, lookChain, lookFilter, lookKind, looksDir } from './browser-color.mjs';
import { acquireNvencSlot, FRAMES_709, hardwareDecoding } from 'openfilm/kernel/encoders';
import { preparePreviewMatrix, readyPreviewMatrix } from 'openfilm/kernel/seekable';
import { ffmpegRate, footageClock } from './rate.mjs';
import { encoderWait, encodeGraph, graphFailure, decodeFailure } from './encoder-wait.mjs';
import { removeLetGo } from './render-resume.mjs';
import { COMMAND_ROOM, ffmpeg, fileOf, filterScriptOption, hash, kill, outDir } from './shared.mjs';

/** Only an early scheduling hint. Probe one MP4 already requested by the
 * stage. The real layer, fit and browser checks still run in composeFilm.
 * @param {string} file @param {AbortSignal} [signal] */
export async function warmMain10(file, signal) {
  const deadline = AbortSignal.timeout(1200);
  const stream = await probed(file, false, signal ? AbortSignal.any([signal, deadline]) : deadline);
  if (!stream || signal?.aborted) return;
  // An MP4 can store a portrait clip in landscape order. Check both
  // display rasters here. The actual layer still has to match the browser.
  const turn = p010Turn(stream, { w: stream.width, h: stream.height })
    ?? p010Turn(stream, { w: stream.height, h: stream.width });
  if (!turn) return;
  if ((await hardwareDecoding())[1] === 'cuda' && !signal?.aborted) {
    await prepareWindowsFilters(signal, turn === 'clock' || turn === 'cclock' ? ['clock', 'cclock'] : ['upright', 'reversal']);
  }
}

/**
 * @typedef {{ fps: number, num: number, den: number }} Rate a frame rate as rate.mjs has it
 * @typedef {import('./browser-color.mjs').Kind} Kind
 * @typedef {{ kind: 'pct' | 'px', v: number }} Offset one of object-position's two
 * @typedef {{ id: string, kind: 'video' | 'still' | 'page', track: number, order: number, at: number, clockAt?: number, end: number,
 *   file: string | null, from: number, speed: number, box: { x: number, y: number, w: number, h: number }, own: { w: number, h: number },
 *   fit: string, position: [Offset, Offset] | null, filter: string | null, why: string[], look: { kind: Kind, cube: string } | null,
 *   cudaSource?: boolean, cudaResident?: boolean,
 *   packetClock?: import('./rate.mjs').PacketClock, regularAVC?: boolean, p010Turn?: Turn, nv12?: boolean, pixelSizeVerified?: boolean, repeatsCaptureFrames?: boolean, shown?: { kind: Kind, cube: string } | null, played?: { kind: Kind, cube: string } | null, motion?: Motion | null }} Layer
 *   a picture clip that is drawn; one that is composed here has a `look` (and no `why`). Footage a render's browser is
 *   given as a copy it shows as it is (seekable.mjs asIsCopies) has that copy's look too (`shown`): checked in the look
 *   of the file as the film's page plays it, it is composed in the copy's (composeFilm), that one kept as `played`
 * @typedef {{ runs: number[][], fade: [number, number] | null, length: number, duration: number }} Motion
 *   how a picture that moves is drawn (pageMotion): `runs`, each `[from, to, x, y, w, h, o]`, the film's frames
 *   [from, to) it is drawn in that box (CSS px; the layer's `box` is the one with no transform of its own) with that
 *   opacity; its fades (`fade`, SPEC §1) over its `length` on the film, whose `duration` its frames' seconds keep inside
 * @typedef {{ stage: { w: number, h: number }, ground: string, layers: Layer[], cudaFit?: WindowsFilterMode, fullChroma?: boolean, hasOverlays?: boolean, residentNVENC?: boolean }} Film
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
const pageLayers = async (/** @type {{ MOVES: string[], MOVED: string[], checkPaint: boolean, FINISH: string[] }} */ { MOVES, MOVED, checkPaint, FINISH }) => {
  const E = /** @type {any} */ (window).__filmEditor;
  /* A still's cube or SVG filter must be known before choosing direct composition. */
  await Promise.all(E.stage.clips().map((/** @type {any} */ c) => c.gradePending));
  const spans = new Map(/** @type {any} */ (window).__filmSpans().map((/** @type {any} */ s) => [s.id, s]));
  const flat = (/** @type {string} */ v) => !v || v === 'none' || v === 'normal' || v === 'auto';
  const body = getComputedStyle(document.body);
  /* the keyframes that move a number of their own (a finish's, an effect's, a color's): what an animation says it moves
     (getKeyframes) leaves those out */
  const numbers = new Set();
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of rules) if (rule instanceof CSSKeyframesRule) { if (/--[\w-]+\s*:/.test(rule.cssText)) numbers.add(rule.name); else numbers.delete(rule.name); }
  }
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
      [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius]
        .some((v) => parseFloat(v) !== 0) && 'radius',
      [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth].some((v) => parseFloat(v) !== 0) && 'border',
      [css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft].some((v) => parseFloat(v) !== 0) && 'padding',
      // Calibration can reuse an earlier cut of this file with the same box but different paint.
      checkPaint && css.backgroundImage !== 'none' && 'background-image',
      checkPaint && css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) > 0 && 'outline',
      !['rgba(0, 0, 0, 0)', 'transparent'].includes(css.backgroundColor) && 'background',
      c.fade && 'fade', c.anim && 'moving picture', (c.pictureLut || c.color) && 'grade',
      /* a finish a rule of the film or its keyframes give it; one of its own is among its style's effects */
      FINISH.some((name) => Number(css.getPropertyValue(`--of-${name}`))) && 'finish',
      /--(of|fx)-/.test(String(c.row?.style ?? '').replace(/(?:^|;)\s*--of-(?:lut|shot-file|match-file)\s*:[^;]*/g, '')) && 'effect',
    ].filter(Boolean);
    const span = spans.get(c.id);
    /* a picture that only moves (MOVES): its own animations' active stretches on its time, in ms (null: no end), each
       moving nothing but its place, its size and its opacity; null when one moves anything else (its filter, an
       effect's custom property, what places it) or is not on the film's clock */
    /** @type {[number, number | null][] | null} */
    let moves = null;
    if ((c.kind === 'video' || c.kind === 'still') && why.every((w) => MOVES.includes(/** @type {string} */ (w)))) {
      const own = el.getAnimations().filter((a) => !(/** @type {KeyframeEffect} */ (a.effect)?.pseudoElement));
      if (own.every((a) => a.effect instanceof KeyframeEffect && (!a.timeline || a.timeline === document.timeline) && !numbers.has(/** @type {CSSAnimation} */ (a).animationName)
        && a.effect.getKeyframes().every((k) => Object.keys(k).every((p) => MOVED.includes(p))))) {
        moves = own.map((a) => {
          const t = /** @type {KeyframeEffect} */ (a.effect).getComputedTiming();
          const delay = Number(t.delay ?? 0), active = Number(t.activeDuration ?? 0);
          return /** @type {[number, number | null]} */ ([delay, Number.isFinite(active) ? delay + active : null]);
        });
      }
    }
    layers.push({ id: c.id, kind: c.kind, track: c.track, order, src: c.src, at: span?.pictureAt ?? span?.at, clockAt: span?.at, end: span?.pictureEnd ?? span?.end, native: span?.native ?? null, w: span?.w ?? 0, h: span?.h ?? 0,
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

/**
 * Whether the decoded file (including a graded copy) has the same upright, square pixels as the browser's natural
 * picture. Rotated, aspect-corrected and unknown rasters stay on the ordinary graph even if their sizes look alike.
 * @param {Record<string, any> | null} stream @param {{ w: number, h: number }} own
 */
export function uprightRaster(stream, own) {
  if (stream?.sample_aspect_ratio !== '1:1' || !Number.isInteger(stream.width) || !Number.isInteger(stream.height)
    || own.w <= 0 || own.h <= 0 || stream.width !== own.w || stream.height !== own.h) return false;
  const rotated = Object.entries(stream.tags ?? {}).some(([key, value]) =>
    key.toLowerCase() === 'rotate' && (String(value).trim() === '' || Number(value) !== 0));
  return !rotated && !(stream.side_data_list ?? []).some((/** @type {Record<string, any>} */ side) => side.side_data_type === 'Display Matrix');
}

/** UHD AVC and HEVC that can stay in an 8-bit decoder surface until the timeline
 * has selected its pictures. Some cameras omit SAR. Require the browser's own
 * natural dimensions to agree even then, and exclude all display matrices.
 * @param {Record<string, any> | null | undefined} stream @param {{ w: number, h: number }} own */
export function nv12Footage(stream, own) {
  return !!stream && (stream.codec_name === 'hevc' || stream.codec_name === 'h264')
    && stream.pix_fmt === 'yuv420p' && stream.field_order === 'progressive'
    && own.w * own.h >= 3840 * 2160 && own.w % 2 === 0 && own.h % 2 === 0
    && uprightRaster({ ...stream, sample_aspect_ratio: stream.sample_aspect_ratio ?? '1:1' }, own);
}

/** UHD footage already has its own calibrated surface path.
 * @param {Layer} layer @param {string} encoder @param {NodeJS.Platform} [platform] */
export function amfCamera(layer, encoder, platform = process.platform) {
  return platform === 'win32' && encoder === 'h264_amf' && layer.kind === 'video' &&
    !!layer.regularAVC && !!layer.pixelSizeVerified && !layer.nv12 && !layer.motion &&
    layer.look?.kind.codec === 'h264' && layer.own.w % 2 === 0 && layer.own.h % 2 === 0;
}

/** Replace autorotation only for square, unmirrored UHD Main10 rasters.
 * The matrix and decoded size must agree with the browser's display axes.
 * @param {Record<string, any> | null} stream @param {{ w: number, h: number }} own
 * @returns {Turn | undefined}
 */
export function p010Turn(stream, own) {
  if (stream?.codec_name !== 'hevc' || stream.pix_fmt !== 'yuv420p10le'
    || ![stream.width, stream.height].every(n => Number.isInteger(n) && n > 0 && n % 2 === 0)
    || own.w * own.h < 3840 * 2160 || Object.keys(stream.tags ?? {}).some(k => k.toLowerCase() === 'rotate')
    || (stream.field_order && !['progressive', 'unknown'].includes(stream.field_order))
    || (stream.side_data_list != null && !Array.isArray(stream.side_data_list))
    || (stream.sample_aspect_ratio && !['1:1', 'N/A'].includes(stream.sample_aspect_ratio))) return;
  const aligned = stream.width === own.w && stream.height === own.h;
  const matrices = (stream.side_data_list ?? []).filter((/** @type {any} */ s) => s?.side_data_type === 'Display Matrix');
  if (!matrices.length) return aligned ? 'upright' : undefined;
  if (matrices.length !== 1) return;
  const { displaymatrix, rotation } = matrices[0];
  const values = String(displaymatrix).trim().split(/\r?\n/).flatMap(line => line.split(':')[1]?.trim().split(/\s+/).map(Number) ?? []);
  const [a,b,c,d,e,f,x,y,w] = values;
  if (values.length !== 9 || !values.every(Number.isSafeInteger) || c !== 0 || f !== 0 || w !== 1073741824) return;
  if (aligned && b === 0 && d === 0 && a === e) {
    if (a === 65536 && rotation === 0 && !x && !y) return 'upright';
    if (a === -65536 && (rotation === 180 || rotation === -180)
      && ((!x && !y) || (x === own.w * 65536 && y === own.h * 65536))) return 'reversal';
  }
  if (stream.width !== own.h || stream.height !== own.w || a !== 0 || e !== 0 || b !== -d) return;
  if (b === 65536 && rotation === -90) return 'clock';
  if (b === -65536 && rotation === 90) return 'cclock';
}

/** Test the fit before crop in display coordinates, after orientation.
 * @param {Layer} layer @param {{w:number,h:number}} box */
const halfSize = (layer, box) => layer.own.w === 2 * box.w && layer.own.h === 2 * box.h && !(box.w % 2 || box.h % 2);

/** A progressive HD recording whose VFR exposures are sparse enough to color before repeating them at 24 fps.
 * @param {Record<string, any> | null} stream
 */
export function sparseRecording(stream) {
  if (!stream || stream.width !== 1920 || stream.height !== 1080 || stream.field_order !== 'progressive'
    || stream.codec_name !== 'h264' || stream.pix_fmt !== 'yuv420p' || stream.color_range !== 'tv'
    || stream.color_space !== 'bt709' || stream.color_primaries !== 'bt709' || stream.color_transfer !== 'bt709') return false;
  const frequency = (/** @type {string} */ ratio) => {
    const [frames, seconds] = String(ratio).split('/').map(Number);
    return frames > 0 && seconds > 0 ? frames / seconds : NaN;
  };
  const average = frequency(stream.avg_frame_rate), nominal = frequency(stream.r_frame_rate);
  return average <= 12 && nominal > average && nominal <= 30;
}

/** What ffprobe says of a file's picture. Stills may carry their color profile on the decoded frame.
 * Null means a confirmed absence of video, undefined means the file could not be inspected.
 * @param {string} file @param {boolean} still @param {AbortSignal} [signal] @returns {Promise<Record<string, any> | null | undefined>} */
function probed(file, still, signal) {
  const fields = 'stream=codec_name,pix_fmt,width,height,sample_aspect_ratio,field_order,time_base,start_time,avg_frame_rate,r_frame_rate,color_space,color_transfer,color_primaries,color_range:stream_side_data=side_data_type,rotation,displaymatrix:stream_tags=rotate:format=format_name,start_time';
  return new Promise((done) => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', ...(still ? ['-read_intervals', '%+#1'] : []),
      '-show_entries', fields + (still ? ':frame=:frame_side_data=side_data_type' : ''), '-of', 'json', file],
    { windowsHide: true, timeout: 20_000, signal }, (error, stdout) => {
      if (error) { done(undefined); return; }
      try {
        const { streams, frames, format } = parseFfprobeJson(String(stdout));
        if (!Array.isArray(streams)) { done(undefined); return; }
        if (!streams.length) { done(null); return; }
        const stream = streams[0];
        stream.container = format?.format_name;
        stream.containerStart = format?.start_time;
        if (still) {
          const frame = frames?.[0];
          if (!frame) { done(undefined); return; }
          stream.embeddedProfile = [...(stream.side_data_list ?? []), ...(frame.side_data_list ?? [])]
            .some((/** @type {{side_data_type?: string}} */ side) => side.side_data_type === 'ICC profile');
        }
        done(stream);
      } catch { done(undefined); }
    });
  });
}

/**
 * The film's pictures as its page has them, each one composed here or said why not (`why`); null when the film is
 * drawn in the browser whole (a camera in 3D, a picture behind the stage, a page that is not a film's).
 * @param {{ page: import('playwright-core').Page }} film the film's page, ready
 * @param {{ root: string, entry: string, browser: import('playwright-core').Browser, renderer?: string, timeline?: string,
 *   scale?: number, allowCudaScale?: boolean, residentNVENC?: boolean, nativeHlg?: boolean, onFilters?: (turns: Turn[], scaling: boolean) => void,
 *   graded?: (file: string, luts: string[], time: number[] | null) => { file: string, from: number } | null,
 *   cameraCopies?: Map<string, string>, asIs?: (file: string) => Promise<{ primaries: string, matrix: string } | null>, rate?: Rate, duration?: number,
 *   f0?: number, f1?: number, grid?: number, signal?: AbortSignal, onLayer?: (index: number, total: number) => void,
 *   onFallback?: (from: number, to: number, reason: string) => void }} how
 *   `timeline`: the film.html the page was served (a host's edit, as render's `timeline`), else the one on disk;
 *   `asIs`: the colors a render's browser is given a file in, as a copy it shows as it is that says them with sRGB's
 *   transfer, or null when it is given the file (seekable.mjs playedAsIs); `rate`, `duration`: the export's, at whose
 *   frames a picture that moves is read (without them it is drawn in the browser). If given, [f0, f1) is the export.
 * @returns {Promise<(Film & { hasOverlays: boolean }) | null>}
 */
export async function composeLayers(film, { root, entry, browser, renderer = '', timeline, graded, asIs, cameraCopies, rate, duration, f0, f1, grid, signal, onLayer, scale = 1, allowCudaScale = false, residentNVENC = false, nativeHlg = false, onFilters, onFallback }) {
  signal?.throwIfAborted();
  const doc = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(entry)), 'utf8')).doc;
  const facts = doc && await film.page.evaluate(pageLayers, { MOVES, MOVED, checkPaint: process.platform === 'darwin', FINISH: Object.keys(FINISH) }).catch(() => null);
  if (!doc || !facts) return null;
  if (facts.depth !== 'none' || facts.picture !== 'none') {
    if (duration != null) onFallback?.(0, duration, facts.depth !== 'none' ? 'stage-perspective' : 'stage-background');
    return null;
  }
  const rgb = /^rgba?\((\d+), (\d+), (\d+)(?:, 1)?\)$/.exec(facts.ground);
  const ground = rgb ? `0x${rgb.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : facts.ground === 'rgba(0, 0, 0, 0)' ? '0x000000' : null;
  if (!ground) return null;
  /** @type {Map<string, any>} */
  const rows = new Map(doc.tracks.flatMap((t) => t.clips.map((c) => [c.id, c])));
  if (facts.layers.some((f) => !rows.has(f.id) || !(f.end > f.at))) return null;
  // Match onAt and composePlan exactly, including a clip that begins on the last frame or crosses either edge.
  const range = rate && duration != null && f0 != null && f1 != null && f1 > f0
    ? [secondOf(f0, rate.fps, duration), secondOf(f1 - 1, rate.fps, duration)] : null;
  // pagesAlone flattens all captions and pages into one picture above the footage.
  // Keep any cut in front of a visible caption track on the original stage.
  const lastCaption = doc.tracks.findLastIndex(track => track.captions && !track.hidden);
  /** @type {Map<string, string>} One synchronous snapshot, including repeated cuts of the same network file. */
  const resolved = new Map();
  const prepared = facts.layers.map((f) => {
    if (range && (f.end <= range[0] || f.at > range[1])) return null;
    const row = rows.get(f.id);
    /** @type {Layer} */
    const layer = { id: f.id, kind: f.kind, track: f.track, order: f.order, at: f.at, clockAt: f.clockAt, end: f.end, file: null, from: 0, speed: 1,
      box: { x: f.rect[0], y: f.rect[1], w: f.rect[2], h: f.rect[3] }, own: { w: f.w, h: f.h }, fit: f.fit, position: positionOf(f.position),
      filter: lookFilter(f.filter), why: [...f.why], look: null };
    if (f.kind === 'page') return { f, row, layer };
    if (f.track < lastCaption) layer.why.push('a caption behind the footage');
    try {
      const href = srcHref(row.src);
      layer.file = resolved.get(href) ?? fileOf(root, entry, href);
      resolved.set(href, layer.file);
    } catch { layer.why.push('a file out of the folder'); }
    if (layer.file && (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(row.src) || !existsSync(layer.file))) { layer.why.push('a file not here'); layer.file = null; }
    const cameraCopy = f.kind === 'video' && layer.file && !lutsOf(row).length && cameraCopies?.get(layer.file);
    if (cameraCopy) layer.file = cameraCopy;
    if (f.kind === 'still' && layer.file && macHeic(layer.file)) layer.why.push('a native HEIC picture');
    if (f.kind === 'video' && row.reverse) layer.why.push('reverse playback');
    if (f.kind === 'video' && row.speedCurve) layer.why.push('a speed curve');
    if (layer.filter == null) layer.why.push('a filter that reads other pixels');
    if (!['cover', 'contain', 'fill'].includes(layer.fit)) layer.why.push(`object-fit: ${layer.fit}`);
    if (!layer.position) layer.why.push('object-position');
    if (!(layer.own.w > 0 && layer.own.h > 0)) layer.why.push('no size');
    const eligible = layer.why.every((w) => MOVES.includes(w));
    // Even a video with effects may be audio-only. Stills need a decoded frame for their color profile.
    const key = layer.file && (f.kind === 'video' ? layer.file : eligible ? `still:${layer.file}` : null);
    return { f, row, layer, cameraCopy, eligible, key };
  });
  /** @type {Map<string, Record<string, any> | null | undefined>} */
  const streams = new Map();
  const pending = prepared.entries();
  const probe = async () => {
    for (const [index, item] of pending) {
      signal?.throwIfAborted();
      onLayer?.(index, prepared.length);
      if (!item?.key || !item.layer.file || streams.has(item.key)) continue;
      streams.set(item.key, undefined); // Reserve this source before another worker can claim it.
      const file = item.layer.file;
      let stream = await probed(file, item.layer.kind === 'still', signal);
      // A remuxed SD recording must not teach the color cache how an unmodified source
      // with incomplete tags is displayed (a longer file or a failed remux, for example).
      if (process.platform === 'win32' && item.layer.kind === 'video' && stream?.codec_name === 'h264' && stream.color_space === 'bt709'
          && !stream.color_transfer && !stream.color_primaries && stream.height < 720 && stream.color_range === 'tv') {
        await preparePreviewMatrix(file, root);
        if (readyPreviewMatrix(file, root)) stream = { ...stream, color_primaries: 'bt709', color_transfer: 'bt709' };
      }
      streams.set(item.key, stream);
    }
  };
  // Share reads across cuts, but work with the single browser page in its original layer order.
  await Promise.all(Array.from({ length: Math.min(3, prepared.length) }, probe));
  signal?.throwIfAborted();
  /** @type {Layer[]} */
  const layers = [];
  // An effect or a page behind footage can rule out every complete grid before
  // calibration or pageStates. Do not let an audio-only MP4 block a picture.
  let possible = true;
  if (grid && rate && duration != null && f0 != null && f1 != null) {
    /** @type {{at: number, end: number}[]} */
    const blockers = [];
    /** @type {Layer[]} */
    const candidates = [];
    for (const item of prepared) {
      if (!item || (item.layer.kind === 'video' && !(item.key && streams.get(item.key)))) continue;
      if (item.layer.kind !== 'page' && !item.eligible) blockers.push(item.layer);
      else if (process.platform === 'win32') candidates.push(item.layer);
    }
    for (const span of backdropConflicts(candidates)) blockers.push(span);
    possible = hasCompositionWindow(blockers, f0, f1, rate.fps, duration, grid);
  }
  /** @type {Map<string, { layer: Layer, file: string, kind: Kind }[]>} */
  const looks = new Map();
  /** @type {Set<Turn>} */
  const orientations = new Set();
  let scaling = false;
  for (const item of prepared) {
    if (!item) continue;
    signal?.throwIfAborted();
    const { f, row, layer, key, cameraCopy, eligible } = item;
    let stream = key ? streams.get(key) ?? null : null;
    if (f.kind === 'video' && layer.file && !stream) {
      // If a prepared camera copy disappeared or became unreadable, its original still has a picture.
      if (cameraCopy) return null;
      if (streams.get(layer.file) === null) continue; // A song kept as an .mp4 draws nothing.
      layer.why.push('a video not read');
      layers.push(layer);
      continue;
    }
    layers.push(layer);
    if (!possible || !eligible || !layer.file) continue;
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
        if (!streams.has(copy.file)) streams.set(copy.file, await probed(copy.file, false, signal));
        stream = streams.get(copy.file) ?? null;
        signal?.throwIfAborted();
      }
      if (stream?.sample_aspect_ratio && !['1:1', '0:1', 'N/A'].includes(stream.sample_aspect_ratio)) { layer.why.push('pixels not square'); continue; }
      if (stream?.field_order && !['progressive', 'unknown'].includes(stream.field_order)) { layer.why.push('fields'); continue; }
      const packetClock = footageClock(stream);
      if (packetClock) layer.packetClock = packetClock;
      if (process.platform === 'win32' && stream?.codec_name === 'h264' && stream.field_order === 'progressive'
          && stream.pix_fmt === 'yuv420p' && Number(stream.start_time) === 0 && Number(stream.containerStart) === 0
          && stream.avg_frame_rate === stream.r_frame_rate && Number.parseFloat(stream.avg_frame_rate) > 0) layer.regularAVC = true;
      layer.pixelSizeVerified = uprightRaster(stream, layer.own);
      if (process.platform === 'win32') {
        const turn = p010Turn(stream, layer.own);
        if (turn) {
          const box = allowCudaScale && !layer.motion ? placed(layer, scale) : null;
          const half = !!box && halfSize(layer, box);
          const native = box && layer.own.w === box.w && layer.own.h === box.h;
          const source = residentNVENC && (half || native) && layer.own.w * layer.own.h <= 4096 * 2160 && !cameraCopy && !luts.length &&
            stream?.field_order === 'progressive' && stream.color_range === 'tv' &&
            stream.color_space === 'bt709' && stream.color_primaries === 'bt709' && stream.color_transfer === 'bt709';
          if (nativeHlg || turn !== 'upright' || half || source) {
            layer.p010Turn = turn;
            // Require declared SDR color, not a guess from the resolution.
            // A preview, grade or camera copy needs its own color path.
            if (source) layer.cudaSource = true;
            orientations.add(turn);
            scaling ||= half || (allowCudaScale && !!layer.motion);
          }
        }
        layer.nv12 = nv12Footage(stream, layer.own);
      }
      layer.repeatsCaptureFrames = sparseRecording(stream);
    } else {
      /* a still with an alpha shows what is under it through its clear parts: drawn by the browser */
      if (!stream) { layer.why.push('a still not read'); continue; }
      /* The learned image grid has no embedded profile. Let the browser manage this picture's colors. */
      if (stream.embeddedProfile) { layer.why.push('a still with an embedded color profile'); continue; }
      if (/^(rgba|bgra|argb|abgr|ya|gbrap|yuva|pal8)/.test(String(stream.pix_fmt))) { layer.why.push('a still with alpha'); continue; }
    }
    const kind = f.kind === 'video' ? lookKind(stream) : lookKind(stream, 'image');
    if (!kind) { layer.why.push('a kind of picture not learned'); continue; }
    // A native HLG plan consumes the camera signals and CSS coefficients
    // directly. It has no display transform and cannot run a 709 graph.
    if (nativeHlg) {
      layer.look = { kind, cube: '' };
      continue;
    }
    const id = JSON.stringify([kind, layer.filter]);
    if (!looks.has(id)) looks.set(id, []);
    looks.get(id)?.push({ layer, file: layer.file, kind });
  }
  // One calibration covers just the actual graph variants. Its kernel
  // compilation overlaps the independent browser color charts below.
  if (!nativeHlg && orientations.size) onFilters?.([...orientations], scaling);
  // Motion sampling above owns one film page. Each color chart has its own
  // page, so a second distinct chart can be learned without seeking that film.
  const charts = looks.values();
  let failed = false;
  const calibrate = async () => {
    for (const group of charts) {
      if (failed) return;
      signal?.throwIfAborted();
      const { kind } = group[0];
      const filter = /** @type {string} */ (group[0].layer.filter);
      const cube = await learnedLook(browser, kind, filter, { renderer });
      for (const { layer, file } of group) {
        signal?.throwIfAborted();
        if (!cube) { layer.why.push('colors not learned'); continue; }
        // A playback copy may say different primaries and matrix. Preserve
        // its own check even when its source shares a chart with another clip.
        const copy = layer.kind === 'video' ? await asIs?.(file) : null;
        if (copy) {
          const shownKind = { ...kind, primaries: copy.primaries, matrix: copy.matrix, transfer: 'iec61966-2-1' };
          const shownCube = await learnedLook(browser, shownKind, filter, { renderer });
          if (!shownCube) { layer.why.push('colors not learned'); continue; }
          layer.shown = { kind: shownKind, cube: shownCube };
        }
        layer.look = { kind, cube };
      }
    }
  };
  const lanes = process.platform === 'win32' && availableParallelism() >= 8 && freemem() >= 4 * 2 ** 30 ? 2 : 1;
  const learning = Array.from({ length: Math.min(looks.size, lanes) }, calibrate);
  try { await Promise.all(learning); }
  catch (error) { failed = true; await Promise.allSettled(learning); throw error; }
  const hasOverlays = doc.tracks.some((track) => track.captions || track.clips.some((clip) => kindOf(clip) === 'page'));
  return { stage: doc.stage, ground, layers, hasOverlays };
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
  const local = (/** @type {number} */ g) => Math.max(0, secondOf(g, fps, duration) - (l.clockAt ?? l.at)) * 1000;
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
  const length = l.end - (l.clockAt ?? l.at);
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
  const gain = m.fade ? fadeGain(Math.max(0, secondOf(g, fps, m.duration) - (l.clockAt ?? l.at)), m.length, m.fade) : 1;
  return { x: r[2], y: r[3], w: r[4], h: r[5], o: Math.max(0, Math.min(1, r[6] * gain)) };
}

/** The clips on at t, the top one first (the first track's; within a track, the later clip, painted over the earlier). @param {Film} film @param {number} t */
const onAt = (film, t) => film.layers.filter((l) => t >= l.at && t < l.end).sort((a, b) => a.track - b.track || b.order - a.order);

// Each graph input gets its own decoder and filter branch, even when the same file is cut many times.
export const COMPOSE_INPUTS = 12;

/** @param {Plan} plan */
export const composeInputs = (plan) => plan.pieces.length + plan.pictures.length;

/**
 * Whether frame t is composed here: every picture on is composed, or is a page (or captions) over all of them.
 * @param {Film} film @param {number} t
 */
export function composable(film, t) {
  const on = onAt(film, t);
  let footage = 0;
  for (const l of on) {
    if (l.kind === 'page') { if (footage) return false; continue; }
    // Leave one input for the composited pages and captions, including a caption without a page clip.
    footage++;
    if (!l.look || footage >= COMPOSE_INPUTS) return false;
  }
  return true;
}

/** The film's second a frame is asked at, as render asks it. @param {number} f @param {number} fps @param {number} duration */
const secondOf = (f, fps, duration) => Math.min(Math.max(0, f / fps), duration - 1e-4);

/** Pages and captions are drawn together above the footage. The part of a
 * backdrop that overlaps a clip in front is therefore never composable, even
 * when the page is still. Keep the same layer order as onAt, including ties.
 * @param {Layer[]} layers */
export function backdropConflicts(layers) {
  const pages = layers.filter(l => l.kind === 'page');
  /** @type {{at: number, end: number}[]} */
  const blocked = [];
  if (!pages.length) return blocked;
  // Try long backdrops first. Bound work for projects with many page cuts.
  // Missing a conflict here only leaves more work to the ordinary planner.
  pages.sort((a, b) => (b.end - b.at) - (a.end - a.at));
  let remaining = 16 * layers.length;
  for (const l of layers) {
    if (l.kind === 'page') continue;
    for (const page of pages) {
      if (remaining-- <= 0) return blocked;
      if (!(page.track > l.track || (page.track === l.track && page.order < l.order))) continue;
      const at = Math.max(l.at, page.at), end = Math.min(l.end, page.end);
      if (end <= at) continue;
      blocked.push({ at, end });
      if (at === l.at && end === l.end) break;
    }
  }
  return blocked;
}

/** Does any full grid interval avoid all known blockers? Sample on the same clock as composeRuns.
 * @param {{at: number, end: number}[]} blockers @param {number} f0 @param {number} f1
 * @param {number} fps @param {number} duration @param {number} grid
 */
export function hasCompositionWindow(blockers, f0, f1, fps, duration, grid) {
  if (grid <= 0 || f1 - f0 < grid) return false;
  let start = f0;
  for (const { at, end } of [...blockers].sort((a, b) => a.at - b.at)) {
    let first = Math.max(start, Math.floor(at * fps));
    if (secondOf(first, fps, duration) < at) first++;
    // A brief effect entirely between two sampled frames does not block either frame.
    if (first >= f1 || secondOf(first, fps, duration) < at || secondOf(first, fps, duration) >= end) continue;
    if (first >= start + grid) return true;
    do { start += grid; } while (start + grid <= f1 && secondOf(start, fps, duration) < end);
    if (start + grid > f1) return false;
  }
  return true;
}

/**
 * A layer on both the last frame of the first possible run and the first frame of the
 * last possible run leaves less than a full run on either side. Use the planner's
 * sampled times, including its half-open cut and the clamp at the film's end.
 * @param {{ at: number, end: number }} layer @param {number} f0 @param {number} f1
 * @param {number} fps @param {number} duration @param {number} least
 */
export function blocksEveryRun(layer, f0, f1, fps, duration, least) {
  return f1 - f0 >= 2 * least && layer.at <= secondOf(f0 + least - 1, fps, duration)
    && layer.end > secondOf(f1 - least, fps, duration);
}

// Only fixed categories belong in a service log. CSS values can include source URLs.
const PAINT_REASONS = ['object-view-box', 'background-image', 'outline', 'clip-path', 'mask', 'blend', 'shadow', 'backdrop-filter',
  'radius', 'border', 'padding', 'background', 'effect', 'rotate', 'scale', 'transform', 'animation', 'opacity', 'fade', 'object-position'];
/** @param {string[]} reasons */
function paintReason(reasons) {
  if (reasons.includes('a grade without its copy')) return 'missing-grade-copy';
  if (reasons.includes('a still with alpha')) return 'transparent-still';
  if (reasons.includes('a file out of the folder') || reasons.includes('a file not here')) return 'external-source';
  if (reasons.some(r => r.startsWith('object-fit:'))) return 'object-fit';
  return PAINT_REASONS.find(reason => reasons.includes(reason));
}

/** In the pages' page: each moment's pages and captions, as a number that is the same when their pictures are; null when something in them moves by itself. */
const pagesAt = async (/** @type {{ times: number[], limit: number, prior?: number[] }[]} */ groups) => {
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
  // A clear bit proves a picture has never occurred, so it cannot already be
  // paid for by a previous run. Collisions only keep us looking for longer.
  // Playwright passes a fresh copy per batch. Keep the full digest for actual reuse.
  const prior = groups[0]?.prior;
  for (const { times, limit } of groups) {
    let required = 0;
    for (let i = 0; i < times.length; i++) {
      // Count moving frames and provably new pictures, never a repeated title.
      // Once this grid must be drawn whole, its remaining picture identities cannot affect a plan.
      // Still visit the last time so the next grid starts from the same requested clock.
      if (limit && required >= limit && i + 1 < times.length) { out.push(null); continue; }
      const t = times[i];
      W.__filmPlanningTime = t;
      W.filmHost?.time?.(t, 0);
      await W.film.frame(t, { sample: 0, samples: 1 });
      W.filmHost?.settle?.(t);
      let moving = false;
      const parts = [];
      for (const c of W.__filmEditor.stage.clips()) {
        if (c.kind !== 'page' || !c.el || c.el.style.visibility !== 'visible') continue;
        /** @type {Document | undefined} */
        const d = c.win?.document;
        if (!d) { moving = true; break; }
        if (d.querySelector('canvas, video, iframe, object, embed, animate, animateTransform, animateMotion, set')) moving = true;
        else if (d.getAnimations?.().some((a) => a.effect?.getComputedTiming().progress != null)) moving = true;
        if (moving) break;
        parts.push(c.id, c.el.getAttribute('style') ?? '', d.documentElement.outerHTML);
        /* the clip's own animation (Cut's In, Out or Loop, keyframes of its own) moves its frame, which neither its
           markup nor its style attribute shows: the clock it is held at is part of the picture, so a way in or out is
           drawn frame by frame and only the pose it rests in is shared (a sticker coming in was drawn once, at its
           first frame, and stood there unmoved, or not there at all, for as long as it was on) */
        for (const animation of c.el.getAnimations()) {
          const timing = animation.effect?.getComputedTiming();
          if (!timing || animation.playState !== 'paused') { moving = true; break; }
          parts.push(`${timing.currentIteration}:${timing.progress}`);
        }
        if (moving) break;
      }
      if (!moving) for (const el of document.querySelectorAll('[data-film-captions]')) {
        parts.push(el.outerHTML);
        // The same cue markup can be fading in or out. Include the held animation
        // clock so the finished pose can still be shared for the rest of the cue.
        for (const animation of el.getAnimations({ subtree: true })) {
          const timing = animation.effect?.getComputedTiming();
          if (!timing || animation.playState !== 'paused') { moving = true; break; }
          parts.push(`${timing.currentIteration}:${timing.progress}`);
        }
      }
      if (moving) {
        out.push(null);
        required++;
        continue;
      }
      const key = parts.length ? digest(parts.join('\u0001')) : 0;
      out.push(key);
      if (prior && key) {
        const word = (key >>> 5) % prior.length, bit = 1 << (key & 31);
        if (!(prior[word] & bit)) { prior[word] |= bit; required++; }
      }
    }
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

/** @param {number} pictures @param {number} frames @param {number} mp @param {number} workers */
const worthPictures = (pictures, frames, mp, workers) => pictures * COST.picture * mp + frames * COST.composed * mp
  < WORTH * (frames * COST.browser * mp) / Math.max(1, workers);

/**
 * The pictures of the film's pages over frames [f0, f1): for each frame, which picture it is (the same number, the
 * same picture; 0 none, nothing on but composed clips). Read from `pages` (a page of the film with every composed clip
 * off, see pagesAlone), where each frame's pages are drawn into their documents and those read, never painted: a
 * few milliseconds a frame. A frame whose pages move by themselves (a canvas, a video, an animation running) is a
 * picture of its own.
 * @param {{ page: import('playwright-core').Page }} pages @param {number} f0 @param {number} f1 @param {number} fps @param {number} duration
 * @param {{ film: Film, grid: number, pixels: number, workers: number, overFootage?: boolean }} [plan] Stop checking an aligned grid when its moving pictures alone rule out composition.
 * @returns {Promise<Int32Array>}
 */
export async function pageStates(pages, f0, f1, fps, duration, plan) {
  const states = new Int32Array(f1 - f0);
  /** @type {Map<number, number>} */
  const seen = new Map([[0, 0]]);
  let next = 1;
  // With footage at the edges, composeRuns can extend a caption-only grid. Explicit page layers use exact grid edges.
  const optimize = plan && plan.grid > 0 && plan.film.layers.some((l) => l.kind === 'page');
  // Explicit pages keep composeRuns on the grid even over footage. A refused video can only
  // disqualify more grids. Every skipped time still gets a unique state for composeChecked.
  const footage = optimize && !plan.overFootage ? plan.film.layers.filter((l) => l.kind !== 'page').sort((a, b) => a.at - b.at) : [];
  let clip = 0, lastEnd = -Infinity;
  const grid = optimize ? plan.grid : 240;
  // A bounded summary across batches, independent of the film's duration.
  const prior = optimize ? new Array(512).fill(0) : undefined;
  /** @type {Map<number, number>} */ const limits = new Map();
  for (let a = f0; a < f1;) {
    const groups = [];
    let b = a;
    do {
      const end = Math.min(f1, b + grid);
      const times = [];
      for (let f = b; f < end; f++) times.push(secondOf(f, fps, duration));
      let limit = 0;
      if (optimize) {
        while (clip < footage.length && footage[clip].at <= times[times.length - 1]) lastEnd = Math.max(lastEnd, footage[clip++].end);
        if (lastEnd <= times[0]) {
          if (!limits.has(times.length)) {
            let distinct = 1;
            while (distinct <= times.length && worthPictures(distinct, times.length, plan.pixels / 1e6, plan.workers)) distinct++;
            limits.set(times.length, distinct);
          }
          limit = limits.get(times.length) ?? 0;
        }
      }
      groups.push({ times, limit, prior: b === a ? prior : undefined });
      b = end;
    } while (b < f1 && b - a + grid <= 240);
    const reading = pages.page.evaluate(pagesAt, groups);
    const got = process.platform === 'darwin' ? await watchPagePlanning(pages.page, reading) : await reading;
    got.forEach((d, i) => {
      if (d == null) { states[a - f0 + i] = next++; return; }
      if (!seen.has(d)) {
        seen.set(d, next++);
        if (prior) prior[(d >>> 5) % prior.length] |= 1 << (d & 31);
      }
      states[a - f0 + i] = /** @type {number} */ (seen.get(d));
    });
    a = b;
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

/** @typedef {{ x: number, y: number, w: number, h: number, of: { w: number, h: number } }} Painted */
/** @type {Map<string, Painted | null>} what each picture of the pages paints (paintedBox), by its file */
const painted = new Map();

/**
 * The box a picture of the pages paints in (every pixel not wholly clear) and the picture's own size, read once by
 * ffmpeg's bbox; composeGraph lays the picture over only there. A caption's picture at 2160×2880 is a band a seventh
 * of the frame high: laid over whole, eight of them took a 4K part 9% more of the processor and a quarter more memory
 * (#646). Null when it cannot be read (no alpha, nothing painted): laid over whole.
 * @param {string} file @param {AbortSignal} [signal] @returns {Promise<Painted | null>}
 */
export function paintedBox(file, signal) {
  return new Promise((done) => {
    execFile('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'info', '-i', file, '-vf', 'alphaextract,bbox=min_val=1', '-f', 'null', '-'],
      { windowsHide: true, timeout: 20_000, signal }, (error, _out, err) => {
        const box = !error && /x1:(\d+) x2:\d+ y1:(\d+) y2:\d+ w:(\d+) h:(\d+)/.exec(String(err));
        const of = !error && /Stream #0:0.*?Video: .*?, (\d+)x(\d+)/.exec(String(err));
        const found = box && of ? { x: Number(box[1]), y: Number(box[2]), w: Number(box[3]), h: Number(box[4]), of: { w: Number(of[1]), h: Number(of[2]) } } : null;
        painted.set(file, found);
        done(found);
      });
  });
}

/**
 * Frames [f0, f1) as runs, each composed here or drawn: where every frame can be composed and doing so costs less
 * (`states`: pageStates' over [f0, f1)). A run normally begins and ends `grid` frames (or a multiple) from f0, as render's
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
    const yes = worthPictures(pictures.size, b - a, mp, workers);
    if (yes) for (const p of pictures) drawn.add(p);
    return yes;
  };
  // Caption-only overlays on verified SDR footage can keep exact cut boundaries.
  // Sacrificing these edge frames to the browser can prepare a second copy of the same video.
  const sdr = (/** @type {Layer['look'] | undefined} */ look) => !look || (look.kind.codec === 'h264'
    && look.kind.depth === 8 && look.kind.range === 'tv' && look.kind.matrix === 'bt709'
    && look.kind.primaries === 'bt709' && (look.kind.transfer === 'bt709' || look.kind.transfer === 'iec61966-2-1'));
  const videoCuts = process.platform === 'darwin' && film.hasOverlays && film.layers.some((l) => l.look)
    && film.layers.every((l) => l.kind === 'video' && !l.motion && sdr(l.look) && sdr(l.played));
  // Composability depends on the active layers. Their membership and stacking order stay fixed between two cuts.
  const cuts = [];
  const firstSecond = secondOf(f0, fps, duration);
  const lastSecond = secondOf(f1 - 1, fps, duration);
  const reuseBetweenCuts = process.platform === 'darwin' || process.platform === 'win32';
  if (reuseBetweenCuts) {
    for (const layer of film.layers) {
      if (layer.at > firstSecond && layer.at <= lastSecond) cuts.push(layer.at);
      if (layer.end > firstSecond && layer.end <= lastSecond) cuts.push(layer.end);
    }
    cuts.sort((a, b) => a - b);
  }
  let next = 0;
  let allowed = false;
  let at = f0;
  for (let f = f0; f <= f1; f++) {
    if (f < f1) {
      const t = secondOf(f, fps, duration);
      if (!reuseBetweenCuts || f === f0 || (next < cuts.length && cuts[next] <= t)) {
        allowed = composable(film, t);
        while (next < cuts.length && cuts[next] <= t) next++;
      }
      if (allowed) continue;
    }
    const a = f0 + Math.ceil((at - f0) / grid) * grid;
    const b = f === f1 ? f1 : f0 + Math.floor((f - f0) / grid) * grid;
    if (b - a >= least) {
      /* each grid's worth on its own: a stretch whose pages change on every frame is drawn, the rest composed */
      put(runs.at(-1)?.b ?? f0, videoCuts ? at : a, false);
      for (let s = a; s < b; s += grid) {
        const start = videoCuts && s === a ? at : s;
        const stop = videoCuts && s + grid >= b ? f : Math.min(b, s + grid);
        put(start, stop, worth(start, stop));
      }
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
      pieces.set(l, { layer: l, first: f - a, frames: 1, want: l.from + Math.max(0, t - (l.clockAt ?? l.at)) * l.speed, frame: f });
    }
    const state = states[f - f0];
    if (lit && lit.state !== state) close(f);
    if (state && !lit) lit = { state, first: f - a };
  }
  close(b);
  return { frames: b - a, pieces: [...pieces.values()], pictures: [...pictures.values()] };
}

/**
 * Subdivide a composable interval until each ffmpeg can open all its inputs within budget. Replan from the
 * absolute film frame at every split, including a clip or an overlay spanning that boundary.
 * @param {Film} film @param {Int32Array} states @param {number} f0 @param {number} a @param {number} b
 * @param {number} fps @param {number} duration
 * @param {{ rate: Rate, scale: number }} [delivery] Combine continuous footage before budgeting decoder inputs.
 * @returns {{ a: number, b: number, plan: Plan }[]}
 */
export function composeParts(film, states, f0, a, b, fps, duration, delivery) {
  const parts = inputBoundedParts(a, b, (from, to) => {
    const plan = composePlan(film, states, f0, from, to, fps, duration);
    return delivery ? continuousFootage(plan, delivery.rate, delivery.scale) : plan;
  }, composeInputs);
  if (!film.residentNVENC) return parts;
  // A straight cut can separate a graded span from a calibrated device
  // span. Keep short montages, gaps, transitions and overlays together.
  return parts.flatMap(part => {
    const { pieces, pictures } = part.plan;
    if (pictures.length || pieces.length < 2 || pieces.length > 4 || !pieces.some(p => p.layer.cudaResident)) return [part];
    let end = 0;
    for (const p of pieces) {
      // The first second can already be a separate progress chunk. Keep
      // a one-second lead-in when the device span itself is long enough.
      if (p.first !== end || p.frames < (p.layer.cudaResident ? 2 : 1) * fps) return [part];
      end += p.frames;
    }
    if (end !== part.plan.frames) return [part];
    return pieces.map(p => ({ a: part.a + p.first, b: part.a + p.first + p.frames,
      plan: { frames: p.frames, pieces: [{ ...p, first: 0 }], pictures: [] } }));
  });
}

/**
 * @template T
 * @param {number} a @param {number} b @param {(a: number, b: number) => T} planFor @param {(plan: T) => number} inputsOf
 * @returns {{ a: number, b: number, plan: T }[]}
 */
export function inputBoundedParts(a, b, planFor, inputsOf) {
  const plan = planFor(a, b);
  if (inputsOf(plan) <= COMPOSE_INPUTS) return [{ a, b, plan }];
  // A straight frame has at most one video and one overlay. composable() checks the layered path before planning.
  if (b - a <= 1) throw new Error('too many simultaneous composition inputs');
  const mid = a + Math.floor((b - a) / 2);
  return [...inputBoundedParts(a, mid, planFor, inputsOf), ...inputBoundedParts(mid, b, planFor, inputsOf)];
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
 * picture laid in its box on whole pixels before the transform. The browser snaps the transformed origin of a video
 * surface, but samples a photo at the fractional position set by its animation. A margin of 2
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
  /** @param {number} v */
  const origin = v => l.kind === 'still' ? v * scale : snapped(v * scale);
  const lands = at.map((m) => {
    const sx = m.w / l.box.w, sy = m.h / l.box.h, ox = origin(m.x), oy = origin(m.y);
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
 * Opaque cuts back to the same footage can share one scale and calibrated look. Return the frames visible from
 * each cut. A decimal clip end may run one frame into the next; only a later clip above it on the same track hides
 * that frame. Any gap, other overlap, motion, page or different layout needs the ordinary layer compositor.
 * @param {Plan} plan @param {{ w: number, h: number }} size @param {number} scale @param {boolean} nv12
 */
function fullStageCuts(plan, size, scale, nv12) {
  const cuts = plan.pieces;
  if (plan.pictures.length || cuts.length < 2 || cuts[0].first !== 0) return null;
  const first = cuts[0].layer;
  const look = first.look;
  if (!first.file || !look || (!nv12 && look.kind.codec !== 'h264') || look.kind.depth !== 8
    || look.kind.range !== 'tv' || look.kind.matrix !== 'bt709' || look.kind.primaries !== 'bt709'
    || !['bt709', 'iec61966-2-1'].includes(look.kind.transfer ?? '')) return null;
  const box = placed(first, scale);
  if (box.x !== 0 || box.y !== 0 || box.cw < size.w || box.ch < size.h) return null;
  // Windows shares the downscale and calibrated look after device frame selection.
  // The existing software window only shares an enlargement.
  if (nv12) {
    if (box.w >= first.own.w || box.h >= first.own.h || box.w !== size.w || box.h !== size.h) return null;
  } else if (box.w < first.own.w || box.h < first.own.h || (box.w === first.own.w && box.h === first.own.h)) return null;
  const lengths = [];
  for (const [i, cut] of cuts.entries()) {
    const layer = cut.layer;
    if (layer.kind !== 'video' || layer.motion || !(nv12 ? layer.nv12 : layer.pixelSizeVerified)
        || layer.file !== first.file || layer.look?.cube !== look.cube) return null;
    const landed = placed(layer, scale);
    if (landed.x !== 0 || landed.y !== 0 || landed.w !== box.w || landed.h !== box.h
      || landed.cx !== box.cx || landed.cy !== box.cy || landed.cw !== box.cw || landed.ch !== box.ch) return null;
    const next = cuts[i + 1];
    const visible = (next?.first ?? plan.frames) - cut.first;
    if (visible < 1 || visible > cut.frames) return null;
    if (visible < cut.frames && (visible + 1 !== cut.frames || !next
      || layer.track !== next.layer.track || layer.order >= next.layer.order)) return null;
    lengths.push(visible);
  }
  return { file: first.file, look, box, lengths };
}

/**
 * ffmpeg's inputs and filters for a plan, output `size` (the stage at `scale`): the stage's ground, each piece from the
 * bottom up (its frames on the film's clock, fitted to its box, through its look) laid where it is on the frames it is
 * on, then each picture of the pages over the frames it is on at (`pictures`: its file, a PNG with alpha, by its
 * state). `[film]` is 8-bit RGB. Run in looksDir(), where the looks are read by name.
 * @param {Plan} plan @param {Film} film
 * `roomy`: the memory free now holds what the graph's own threads take (a Mac's render tells: render.mjs).
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, decoding?: string[], pictures?: Map<number, string>, joinCuts?: boolean, surfaces?: boolean, cudaFit?: WindowsFilterMode, roomy?: boolean }} how
 * @returns {{ inputs: string[], graph: string, count: number, surfaceFrames?: number, cudaTurns?: number, cudaScales?: number }}
 */
export function composeGraph(plan, film, { size, scale, rate, decoding = [], pictures = new Map(), joinCuts = false, surfaces = false, cudaFit = null, roomy = false }) {
  const R = ffmpegRate(rate);
  // Dense graphs multiply decoder and scale-filter thread pools. Keep the ordinary one-clip path automatic, and every
  // graph with room for its pools: ten seconds cut from nine clips took a Mac 11.0 s held to these threads and 5.8 s
  // without (7.6 s with the decoders held, 12.1 s with the filters), the same pictures in 750 MB instead of 400.
  const count = composeInputs(plan);
  if (count > COMPOSE_INPUTS) throw new Error(`composition needs ${count} inputs, the limit is ${COMPOSE_INPUTS}`);
  const phone = decoding.length > 0 && plan.pieces.some(p => p.layer.p010Turn);
  const device = decoding[1] === 'cuda' ? 'cuda' : decoding[1] === 'd3d11va' ? 'd3d11' : null;
  const nv12 = surfaces && device && plan.pieces.some(p => p.layer.nv12);
  const dense = !roomy && (count >= COMPOSE_INPUTS / 2 || phone);
  // Fitting a UHD picture and interpolating its LUT still need CPU threads.
  // Leave room for audio, Chromium and other graphs.
  const threads = phone ? Math.min(6, Math.max(2, Math.floor(availableParallelism() / 2)))
    : nv12 ? Math.min(8, Math.max(2, Math.floor(availableParallelism() / 3))) : 2;
  const inputs = dense ? ['-filter_complex_threads', String(threads)] : [];
  const decoder = dense ? ['-threads:v', '1'] : [];
  // A PiP on a higher track does not change the visibility of cuts *within*
  // the bottom track. Fit the opaque camera once and overlay each PiP on it.
  const bottom = nv12 ? Math.max(...plan.pieces.map(p => p.layer.track)) : null;
  const cuts = bottom == null ? plan.pieces : plan.pieces.filter(p => p.layer.track === bottom);
  const joined = joinCuts || nv12 ? fullStageCuts({ ...plan, pieces: cuts }, size, scale, !!nv12) : null;
  const chains = [];
  let input = 0, under = 0, surfaceFrames = 0, cudaTurns = 0, cudaScales = 0;
  if (joined) {
    const { box, look, file, lengths } = joined;
    for (const [i, cut] of cuts.entries()) {
      const frames = footageFrames(file, { want: cut.want, speed: cut.layer.speed, frames: lengths[i], packetClock: cut.layer.packetClock }, rate, decoding);
      inputs.push(...decoder, ...(nv12 ? ['-hwaccel_output_format', device] : []), ...frames.input);
      chains.push(`${frames.chain(i)}${nv12 ? ',hwdownload,format=nv12' : ''}[p${i}]`);
    }
    const clips = lengths.map((_, i) => `[p${i}]`).join('');
    const fit = `scale=${box.w}:${box.h}:flags=bilinear,crop=${box.cw}:${box.ch}:${box.cx}:${box.cy}`;
    const camera = `${clips}concat=n=${lengths.length}:v=1:a=0,settb=AVTB,setpts=N/((${R})*TB),${fit},`
      + `${lookChain(look.kind, look.cube)},format=gbrp,crop=${size.w}:${size.h}:0:0,setsar=1`;
    input = under = lengths.length;
    if (nv12) surfaceFrames = plan.frames;
    if (input === count) {
      chains.push(camera + '[film]');
      return { inputs, graph: chains.join(';'), count, ...(surfaceFrames ? { surfaceFrames } : {}) };
    }
    // concat rounds to microseconds. An overlay on the rational film clock
    // can otherwise lag by one picture when its PTS falls after that rounding.
    chains.push(`${camera},settb=expr=${rate.den}/${rate.num},setpts=N[b${under}]`);
  } else {
    chains.push(`color=c=${film.ground}:s=${size.w}x${size.h}:r=${R}:d=${num(plan.frames / rate.fps + 1)},format=gbrp,trim=end_frame=${plan.frames}[b0]`);
  }
  const at = (/** @type {number} */ first) => `setpts=PTS+${first}/((${R})*TB)`;
  /* the bottom first: the last track, and in a track the earlier clip */
  const pieces = [...plan.pieces].sort((p, q) => q.layer.track - p.layer.track || p.layer.order - q.layer.order);
  for (const p of pieces) {
    const l = p.layer;
    if (joined && l.track === bottom) continue;
    const look = /** @type {{ kind: Kind, cube: string }} */ (l.look);
    /* a picture that moves: moved, cropped and faded frame by frame (movedPiece); none of it on the stage, left out */
    const moved = l.motion ? movedPiece(p, scale, size, rate.fps, under) : null;
    if (l.motion && !moved) continue;
    const at0 = moved?.size ?? placed(l, scale);
    if (at0.cw <= 0 || at0.ch <= 0) continue;
    const crop = `crop=${at0.cw}:${at0.ch}:${at0.cx}:${at0.cy}`;
    const fit = `scale=${at0.w}:${at0.h}:flags=bilinear,${crop}`;
    const once = moved?.once ?? 'format=gbrp', each = moved?.each ? `${moved.each},` : '';
    if (l.kind === 'video') {
      const frames = footageFrames(/** @type {string} */ (l.file), { want: p.want, speed: l.speed, frames: p.frames, packetClock: l.packetClock }, rate, decoding);
      // Keep the seek lead and frames skipped by a speed-up on the device. Only the selected
      // pictures leave CUDA or D3D11. Keep the same crop, color conversion and
      // browser LUT for every adapter, including the CPU retry.
      const turn = surfaces && device && l.p010Turn;
      const selected = nv12 && l.nv12;
      if (turn || selected) surfaceFrames += p.frames;
      inputs.push(...decoder, ...(turn ? ['-noautorotate', '-hwaccel_output_format', device]
        : selected ? ['-hwaccel_output_format', device] : []), ...frames.input);
      const half = l.p010Turn && halfSize(l, at0);
      const full = half && (cudaFit === 'scale444' || film.fullChroma);
      // If a CUDA fit fails after its browser comparison, the CPU and
      // D3D11 retries must preserve the same chroma samples before crop.
      const chroma = full ? ',format=yuv444p16le' : '';
      let fitted = selected ? `hwdownload,format=nv12,${fit}`
        : full ? `scale=${at0.w}:${at0.h}:flags=bilinear${chroma},${crop}` : fit;
      if (turn) {
        // Only the tested 2:1 reduction, in display coordinates. Other ratios
        // still benefit from an exact on-device rotation before the CPU fit.
        const mode = device !== 'cuda' || !cudaFit ? null : half ? cudaFit : 'turn';
        fitted = `${windowsTurnFilter(turn, at0.w, at0.h, mode)}${mode === 'scale444' ? '' : chroma},${crop}`;
        if (mode && turn !== 'upright') cudaTurns += p.frames;
        if (mode === 'scale' || mode === 'scale444') cudaScales += p.frames;
      }
      const spatial = `${fitted},${lookChain(look.kind, look.cube)},${once}`;
      // A long low-rate camera layer pays for the same UHD fit and LUT on each held frame.
      // Keep short cuts, per-frame motion and other delivery clocks on the normal input chain.
      const beforeRepeat = process.platform === 'darwin' && size.w === 3840 && size.h === 2160 && rate.fps === 24
        && l.repeatsCaptureFrames && !l.motion && l.speed === 1 && p.frames >= 4 * rate.fps;
      const camera = beforeRepeat ? frames.chain(input++, spatial) : `${frames.chain(input++)},${spatial}`;
      chains.push(`${camera},${each}${at(p.first)}[p${under}]`);
    } else {
      /* a still is fitted and colored once, then held for its frames */
      inputs.push(...decoder, '-i', /** @type {string} */ (l.file));
      chains.push(`[${input++}:v:0]${fit},${lookChain(look.kind, look.cube)},${once},loop=loop=${p.frames - 1}:size=1:start=0,settb=AVTB,setpts=N/((${R})*TB),${each}${at(p.first)}[p${under}]`);
    }
    // The first opaque video can supply the stage for all later layers. Its fitted pixels already fill every frame,
    // and a frame is one blend over the whole stage lighter: a 2160×2880 part took 11% less of the processor (#646).
    const base = under === 0 && l.kind === 'video' && !l.motion && look.kind.codec === 'h264' && look.kind.depth === 8
      && p.first === 0 && p.frames === plan.frames && at0.x === 0 && at0.y === 0 && at0.cw === size.w && at0.ch === size.h;
    if (base) {
      // The existing ground still supplies every missing frame when the source ends before the requested cut.
      chains.push(`[p0]setsar=1[camera];[camera][b0]concat=n=2:v=1:a=0,trim=end_frame=${plan.frames},settb=expr=${rate.den}/${rate.num},setpts=N[b1]`);
    } else {
      chains.push(`[b${under}][p${under}]overlay=x=${moved?.x ?? at0.x}:y=${moved?.y ?? at0.y}:format=gbrp:eof_action=pass:repeatlast=0[b${under + 1}]`);
    }
    under++;
  }
  for (const pic of plan.pictures) {
    const file = pictures.get(pic.state);
    if (!file) throw new Error(`no picture of the pages for state ${pic.state}`);
    inputs.push(...decoder, '-i', file);
    const on = pic.runs.map(([from, to]) => `between(n,${from},${to - 1})`).join('+');
    /* laid over only where it paints (paintedBox), when it was drawn at the film's size */
    const box = painted.get(file);
    const only = box && box.of.w === size.w && box.of.h === size.h ? box : null;
    chains.push(`[${input++}:v:0]${only ? `crop=${only.w}:${only.h}:${only.x}:${only.y}` : `scale=${size.w}:${size.h}`},format=gbrap[q${under}]`);
    chains.push(`[b${under}][q${under}]overlay=${only ? `x=${only.x}:y=${only.y}:` : ''}format=gbrp:eof_action=repeat:enable='${on}'[b${under + 1}]`);
    under++;
  }
  chains.push(`[b${under}]null[film]`);
  return { inputs, graph: chains.join(';'), count: input, ...(surfaceFrames ? { surfaceFrames } : {}),
    ...(cudaTurns || cudaScales ? { cudaTurns, cudaScales } : {}) };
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

/**
 * A razor cut with no change in source time or appearance needs only one decoder. On Windows,
 * opening a D3D device per short piece can cost more than decoding the clip. Keep the original
 * encoder windows and validated cuts. An overlap could change stacking, so leave it alone.
 * @param {Plan} plan @param {Rate} rate @param {number} scale
 * @returns {Plan}
 */
export function continuousFootage(plan, rate, scale) {
  if (plan.pictures.length || plan.pieces.length < 2) return plan;
  /** @type {Piece[]} */
  const pieces = [];
  for (const piece of plan.pieces) {
    const l = piece.layer;
    if (l.kind !== 'video' || !l.file || !l.regularAVC || l.motion || l.packetClock || l.speed !== 1 || l.look?.kind.codec !== 'h264') return plan;
    const prev = pieces.at(-1);
    if (prev) {
      const end = prev.first + prev.frames;
      if (end > piece.first) return plan;
      // footageFrames anchors each seek on a whole microsecond. Joining across a fractional
      // tick could move a boundary frame even when the authored times look continuous.
      const elapsed = prev.frames * rate.den * 1e6 / rate.num;
      if (end === piece.first && Number.isInteger(elapsed) && footageTick(piece.want) - footageTick(prev.want) === elapsed
          && l.file === prev.layer.file && l.track === prev.layer.track && l.look.cube === prev.layer.look?.cube
          && JSON.stringify(placed(l, scale)) === JSON.stringify(placed(prev.layer, scale))) {
        prev.frames += piece.frames;
        continue;
      }
    }
    pieces.push({ ...piece });
  }
  return pieces.length === plan.pieces.length ? plan : { ...plan, pieces };
}

/** No crop, letterbox, effects, playback copy or unvalidated color conversion.
 * @param {Layer} l @param {{w:number,h:number}} size @param {number} scale */
function residentFit(l, size, scale) {
  if (!l.file || !l.cudaSource || !l.p010Turn || l.motion || l.filter !== '' || l.shown || l.played ||
      l.why.length || l.kind !== 'video' || !l.look) return false;
  if (l.own.w * l.own.h < 3840 * 2160 || l.own.w * l.own.h > 4096 * 2160) return false;
  const k = l.look.kind;
  if (k.codec !== 'hevc' || k.depth !== 10 || k.matrix !== 'bt709' || k.primaries !== 'bt709' ||
      k.transfer !== 'bt709' || k.range !== 'tv') return false;
  const box = placed(l, scale);
  const native = l.own.w === box.w && l.own.h === box.h;
  return (native || halfSize(l, box)) && box.x === 0 && box.y === 0 && box.cx === 0 && box.cy === 0 &&
    box.cw === size.w && box.ch === size.h && box.w === size.w && box.h === size.h;
}

/** Keep selected frames in CUDA through NVENC. Only the single comparison
 * picture is downloaded. The ordinary graph remains available for retries.
 * @param {Plan} plan @param {{w:number,h:number}} size @param {number} scale
 * @param {Rate} rate @param {string[]} decoding @param {boolean} [compare] */
export function residentGraph(plan, size, scale, rate, decoding, compare = false) {
  if (decoding[1] !== 'cuda' || plan.pictures.length || plan.pieces.length !== 1) return null;
  const p = plan.pieces[0], l = p.layer;
  if (p.first || p.frames !== plan.frames || !l.file || !l.p010Turn || !residentFit(l, size, scale) ||
      !(compare ? plan.frames === 1 : l.cudaResident)) return null;
  const frames = footageFrames(l.file, { want: p.want, speed: l.speed, frames: p.frames, packetClock: l.packetClock }, rate, decoding);
  // The device turn consumes the source display matrix. With a single
  // input FFmpeg can propagate that matrix through -map_metadata -1 and
  // make players rotate the upright output a second time.
  const clear = l.p010Turn === 'upright' ? [] : ['-display_rotation:v:0', '0'];
  const inputs = ['-filter_complex_threads', '2', '-threads:v', '1', '-noautorotate', ...clear, '-hwaccel_output_format', 'cuda', ...frames.input];
  const native = l.own.w === size.w && l.own.h === size.h;
  const graph = frames.chain(0) + ',' + nv12Fit(l.p010Turn, size, native) + (compare ? ',hwdownload,format=nv12' : '') + '[film]';
  return { inputs, graph, count: 1, surfaceFrames: p.frames, cudaScales: native ? 0 : p.frames, cudaTurns: l.p010Turn === 'upright' ? 0 : p.frames };
}

/**
 * A plan's frames encoded into `file` with `format` (render's: the same options as the parts a browser draws), its
 * footage decoded on the graphics chip where it decodes here, and again on the processor when that fails. A file
 * that does not come to the plan's frames exactly is an error, as any other: the part is then drawn in the browser.
 * @param {Plan} plan @param {Film} film @param {string} file
 * `onFrames`: told how many of the plan's frames are written, as they are (a try on the processor after the chip's
 * failed counts from 0 again).
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, format: { video: string[], pix: string }, pictures: Map<number, string>, repeat?: import('./repeat-media.mjs').RepeatMedia | null, signal?: AbortSignal, encoderTimeoutMs?: number, onFrames?: (n: number) => void, onSurfaces?: (n: number, device: string, turns: number, scales: number, resident: number) => void, alternate?: string[], onAlternateFailure?: () => void, roomy?: boolean }} how
 */
export async function compose(plan, film, file, { size, scale, rate, format, pictures, repeat, signal, onFrames, onSurfaces, encoderTimeoutMs, alternate, onAlternateFailure, roomy }) {
  const chip = await hardwareDecoding();
  /** @type {unknown} */
  let failure = null;
  /** @type {{ decoding: string[], surfaces: boolean, surfacePlan?: Plan, cudaFit?: WindowsFilterMode, resident?: NonNullable<ReturnType<typeof residentGraph>> }[]} */
  const attempts = chip.length ? [{ decoding: chip, surfaces: false }, { decoding: [], surfaces: false }] : [{ decoding: [], surfaces: false }];
  if (deviceSurfaces(plan, chip)) {
    attempts.unshift({ decoding: chip, surfaces: true });
    if (chip[1] === 'cuda' && film.cudaFit && plan.pieces.some(p => p.layer.p010Turn)) {
      attempts.unshift({ decoding: chip, surfaces: true, cudaFit: film.cudaFit });
    }
    // Only try a validated second adapter with explicit surfaces. A failure
    // must retry this entire chunk on the original, calibrated path.
    if (chip[1] === 'cuda' && alternate?.[1] === 'd3d11va' && plan.pieces.some(p => p.layer.p010Turn)) {
      attempts.unshift({ decoding: alternate, surfaces: true });
    }
  }
  if (process.platform === 'win32' && film.residentNVENC && residentDelivery(format, size)) {
    const resident = residentGraph(plan, size, scale, rate, chip);
    if (resident) attempts.unshift({ decoding: chip, surfaces: true, resident });
  }
  // A single upright AVC shot with a calibrated look still needs the CPU
  // colour transform. Decode beside AMF and keep the seek lead on that adapter.
  if (chip[1] === 'cuda' && plan.pieces.length === 1 && amfCamera(plan.pieces[0].layer, format.video[1])) {
    const piece = plan.pieces[0];
    const surfacePlan = { ...plan, pieces: [{ ...piece, layer: { ...piece.layer, nv12: true } }] };
    attempts.unshift({ decoding: [...amdDecoder], surfaces: true, surfacePlan });
  }
  let stalledFit = false;
  for (const { decoding, surfaces, surfacePlan, cudaFit, resident } of attempts) {
    if (stalledFit && surfaces && !cudaFit) continue;
    const { inputs, graph, surfaceFrames, cudaTurns, cudaScales } = resident ??
      composeGraph(surfacePlan ?? plan, film, { size, scale, rate, decoding, pictures, surfaces, cudaFit, roomy });
    const pix = resident ? 'setsar=1,' + FRAMES_709 : format.pix;
    if (cudaFit && !cudaTurns && !cudaScales) continue; // The ordinary surface graph follows.
    let cached = null;
    if (repeat) {
      /** @type {string[]} */
      const media = [];
      /** @type {string[]} */
      const generated = [];
      const overlays = new Set(pictures.values());
      const args = inputs.map((v, i) => {
        if (inputs[i - 1] !== '-i') return v;
        return overlays.has(v) ? ['overlay', generated.push(v) - 1] : ['media', media.push(v) - 1];
      });
      const cubes = [...new Set(plan.pieces.map(p => p.layer.look?.cube).filter(Boolean))];
      for (const cube of cubes) if (cube) generated.push(join(looksDir(), cube));
      cached = await repeat.entry(['picture', args, graph, pix, format.video, ffmpegRate(rate), plan.frames, extname(file)], media, generated);
      if (await cached?.restore(file)) { signal?.throwIfAborted(); onFrames?.(plan.frames); return true; }
    }
    const filter = await graphOption(`${graph};[film]${pix}[out]`, inputs);
    /* an NVENC encoder waits for one of the process's sessions (acquireNvencSlot), held while its ffmpeg runs */
    const release = await acquireNvencSlot(format.video, signal).catch((e) => { filter.done(); throw e; });
    try {
      await encodeGraph([...inputs, ...filter.args, '-map', '[out]', '-r', ffmpegRate(rate),
        ...format.video, '-map_metadata', '-1', '-map_chapters', '-1', file],
        { cwd: looksDir(), signal, timeoutMs: encoderTimeoutMs, onFrames }).finally(release);
      const frames = await framesIn(file, signal);
      if (frames !== plan.frames) throw new Error(`ffmpeg: ${frames} frames composed, ${plan.frames} wanted`);
      await cached?.save(file);
      // Explicit surfaces or a device-only fit, never an implicit decoder or cache hit.
      if (surfaceFrames) onSurfaces?.(surfaceFrames, decoding[1], cudaTurns ?? 0, cudaScales ?? 0, resident ? surfaceFrames : 0);
      return false;
    } catch (e) {
      if (signal?.aborted) throw new Error('cancelled');
      if (decoding === alternate) onAlternateFailure?.();
      failure = graphFailure(failure, e, format.video);
      if (resident) {
        // An NV12 conversion failure need not disable the tested 4:4:4 path.
        film.residentNVENC = false;
        continue;
      }
      if ((cudaTurns || cudaScales) && /** @type {NodeJS.ErrnoException} */ (e)?.code === 'ENCODER_STALLED') stalledFit = true;
      if ((cudaTurns || cudaScales) && /(?:scale_cuda|transpose_cuda|Parsed_hwdownload)/i.test(String(e))) {
        rejectWindowsFilter(cudaScales ? 'scale' : 'turn');
        film.cudaFit = null;
      }
    } finally {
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

/** Use the same path when checking a picture and when rendering it.
 * @param {Plan} plan @param {string[]} decoding */
function deviceSurfaces(plan, decoding) {
  return ['cuda', 'd3d11va'].includes(decoding[1]) && plan.pieces.some(p => p.layer.p010Turn || p.layer.nv12);
}

/**
 * How far a plan of one frame composed here is from the picture the browser drew (`drawn`, a PNG at `size`), within
 * `region` (output pixels; the whole frame without one): their difference in brightness averaged over blocks of 8 × 8
 * pixels (`most`, the furthest block apart; `mean`, all of it) and in color over all of it, in levels of 255. Null
 * when it could not be told.
 * @param {Plan} plan @param {Film} film @param {Buffer} drawn
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, pictures: Map<number, string>, decoding?: string[], surfaces?: boolean, cudaFit?: WindowsFilterMode, comparison?: ReturnType<typeof residentGraph>, signal?: AbortSignal }} how
 * @param {{ x: number, y: number, w: number, h: number }} [region]
 * @returns {Promise<{ most: number, mean: number, color: number } | null>}
 */
export async function composedApart(plan, film, drawn, how, region) {
  const { inputs, graph, count } = how.comparison ?? composeGraph(plan, film, how);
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
      '-map', '[out]', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', 'pipe:1'], { cwd: looksDir(), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
        ...(how.comparison ? { signal: how.signal, timeout: 10_000, killSignal: /** @type {const} */ ('SIGKILL') } : {}) });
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
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, duration: number, picture: (f: number, state: number) => Promise<string>, known?: string, read?: <T>(p: Promise<T>) => Promise<T>, signal?: AbortSignal }} how
 * @returns {Promise<{ checked: number, known: number, refused: string[] }>}
 */
export async function composeChecked(drawn, film, states, f0, f1, { size, scale, rate, duration, picture, known, read = p => p, signal }) {
  const fps = rate.fps;
  const decoding = film.layers.some(l => (l.p010Turn || l.nv12) && l.look) ? await hardwareDecoding() : [];
  /** @type {Map<string, Layer[]>} */
  const ways = new Map();
  const direct = new Set(), neutral = new Map();
  for (const l of film.layers) {
    delete l.cudaResident;
    if (!l.look) continue;
    /* files of one kind through one look, fitted alike, compose alike: one is checked for all (a film of fifteen
       phone clips in two places checks two, not fifteen); pictures that move, alike if they move alike */
    const p = placed(l, scale);
    // A prior generic check of this codec cannot authorize a different
    // file or edit to skip color conversion. Keep the revision out of the
    // persisted record itself: keyOf below hashes this entire tuple.
    let revision;
    const native = l.own.w === size.w && l.own.h === size.h;
    if (film.residentNVENC && decoding[1] === 'cuda' && l.file && l.p010Turn &&
        (native ? l.p010Turn === 'upright' || film.cudaFit : film.cudaFit === 'scale444') &&
        residentFit(l, size, scale)) {
      try {
        const cube = l.look.cube;
        if (!neutral.has(cube)) neutral.set(cube, neutralDisplay(readFileSync(join(looksDir(), cube), 'utf8')));
        if (neutral.get(cube)) {
          const s = statSync(l.file);
          revision = [nv12Fit(l.p010Turn, size, native), l.file, s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, l.at, l.clockAt ?? l.at, l.end, l.from, l.speed, fps, f0, f1];
        }
      } catch { /* the normal 4:4:4 path still checks the actual film */ }
    }
    const way = JSON.stringify([l.kind, l.look.kind, l.look.cube, l.fit, l.own, p.w, p.h, p.cx, p.cy, p.cw, p.ch, motionKey(l),
      ...(l.p010Turn ? ['p010', l.p010Turn, decoding, film.cudaFit ?? null, !!film.fullChroma] : l.nv12 ? ['nv12', decoding] : []),
      ...(revision ?? [])]);
    if (revision) direct.add(way);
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
    const deviceKey = direct.has(way) ? keyOf('resident:' + way) : null;
    if (known && alike[keyOf(way)]) {
      if (deviceKey && alike[deviceKey] === alike[keyOf(way)]) for (const l of layers) l.cudaResident = true;
      skipped++;
      continue;
    }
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
      const overlays = async () => {
        for (const pic of plan.pictures) pictures.set(pic.state, await picture(pic.at, pic.state));
      };
      const capture = async () => {
        if (!warm) { await read(drawn.seek(secondOf(Math.max(0, f - 1), fps, duration))); await read(drawn.capture({ format: 'png' })); warm = true; }
        await read(drawn.seek(secondOf(f, fps, duration)));
        return read(drawn.capture({ format: 'png' }));
      };
      // Independent browser contexts. Never advance the same tab twice concurrently.
      const shot = process.platform === 'win32' ? (await Promise.all([capture(), overlays()]))[0] : await overlays().then(capture);
      /* within the clip's own box (where it lands, when it moves): what another clip on at that frame does is that
         clip's to answer for */
      const region = landed(l, f, scale, size, fps);
      const device = deviceSurfaces(plan, decoding);
      far = device ? await composedApart(plan, film, shot, { size, scale, rate, pictures, decoding, surfaces: true, cudaFit: film.cudaFit }, region)
        : await composedApart(plan, film, shot, { size, scale, rate, pictures }, region);
      if ((film.cudaFit || film.fullChroma) && plan.pieces.some(p => p.layer.p010Turn) && !alikeComposed(far)) {
        // Recheck the original graph under its own cache key. A failed
        // comparison must never authorize the GPU transform for another film.
        film.cudaFit = null;
        film.fullChroma = false;
        return composeChecked(drawn, film, states, f0, f1, { size, scale, rate, duration, picture, known, read, signal });
      }
      if (device && !far) far = await composedApart(plan, film, shot, { size, scale, rate, pictures }, region);
      if (!alikeComposed(far)) break;
      // Both graphs must pass against the very same browser picture. Keep
      // the ordinary graph when the device path diverges appreciably, even
      // when the candidate alone would fit inside the absolute thresholds.
      if (deviceKey && far && plan.pieces[0]?.layer === l) {
        const comparison = residentGraph(plan, size, scale, rate, decoding, true);
        if (comparison) {
          signal?.throwIfAborted();
          const other = await composedApart(plan, film, shot, { size, scale, rate, pictures, comparison, signal }, region);
          signal?.throwIfAborted();
          if (other && alikeComposed(other) && other.mean <= far.mean + 0.35 && other.color <= far.color + 0.5 &&
              other.most <= far.most + 2) for (const layer of layers) layer.cudaResident = true;
        }
      }
    }
    checked++;
    if (alikeComposed(far)) {
      if (known) {
        alike[keyOf(way)] = Date.now();
        if (deviceKey && layers[0].cudaResident) alike[deviceKey] = alike[keyOf(way)];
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
  const key = [m.runs.map((r) => [r[0] - g0, r[1] - g0, ...r.slice(2).map((v) => Math.round(v * 1000) / 1000)]), m.fade, m.length];
  // Recheck just the motion whose sampling changed. Keep the camera and static picture calibrations.
  return l.kind === 'still' ? ['fractional', ...key] : key;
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
 *   calibration?: import('./host.mjs').FilmPage, pageFacts?: import('./host.mjs').MeasuredPages | null, nativeHlg?: boolean, allowCudaScale?: boolean, residentNVENC?: boolean,
 *   scale: number, size: { w: number, h: number }, rate: Rate, f0: number, f1: number, end: number, second: number, workers: number,
 *   graded: (file: string, luts: string[], time: number[] | null) => { file: string, from: number } | null,
 *   signal?: AbortSignal, progress?: (share: number) => void,
 *   onFallback?: (from: number, to: number, reason: string) => void, cameraCopies?: Map<string, string>, asIs?: (file: string) => Promise<{ primaries: string, matrix: string } | null> }} how
 */
export async function composeFilm({ browser, site, entry, root, dir, renderer, timeline, scale, size, rate, f0, f1, end, second, workers, graded, asIs, cameraCopies, onFallback, signal, progress, calibration, pageFacts, nativeHlg = false, allowCudaScale = false, residentNVENC = false }) {
  /** @template T @param {Promise<T>} pending */
  const read = pending => pageRead(pending, signal, browser);
  const { FilmPage } = await import('./host.mjs');
  /** @type {import('./host.mjs').FilmPage | null} */
  let drawn = calibration ?? await FilmPage.open(browser, site.url, entry, { scale, pageFacts });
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
    if (was) {
      for (const file of painted.keys()) if (file.startsWith(was)) painted.delete(file);
      await removeLetGo(was, { recursive: true, force: true }).catch(() => {});
    }
  };
  try {
    /** @type {Promise<WindowsFilterMode>} */
    let filters = Promise.resolve(null);
    let halfFit = false;
    const film = await composeLayers(drawn, { root, entry, browser, renderer, timeline, graded, asIs, cameraCopies, rate, duration: end, f0, f1, grid: second, signal, onFallback,
      scale, allowCudaScale, nativeHlg, residentNVENC, onFilters: (turns, scaling) => {
        halfFit = scaling;
        filters = hardwareDecoding().then(chip => chip[1] === 'cuda' ? prepareWindowsFilters(signal, turns, scaling) : null).catch(() => null);
      },
      onLayer: (i, total) => progress?.(0.3 * i / total) });
    progress?.(0.5);
    if (film && onFallback) {
      const noFootage = !film.layers.some(layer => layer.look);
      for (const layer of film.layers) {
        const reason = layer.why.includes('a filter that reads other pixels') ? 'neighbourhood-filter'
          : layer.why.includes('reverse playback') ? 'reverse-footage' : layer.why.includes('fields') ? 'interlaced-footage'
          : layer.why.includes('pixels not square') ? 'non-square-pixels'
          : noFootage && layer.kind === 'page' ? 'authored-page' : paintReason(layer.why);
        if (reason) onFallback(layer.at, layer.end, reason);
      }
    }
    if (!film || !film.layers.some((l) => l.look)) { await close(); return null; }
    if (process.platform === 'darwin' && !film.hasOverlays && film.layers.some(l =>
      !l.look && l.kind !== 'page' && blocksEveryRun(l, f0, f1, rate.fps, end, second))) {
      await close();
      return null;
    }
    /* With only footage and stills, every overlay state is zero. No second browser tab needs to
       load the footage or advance the film once per frame to discover that. */
    const alone = pages = film.hasOverlays ? await FilmPage.open(browser, site.url, entry, {
      scale, transparent: true, pageFacts, overlayFrom: timeline != null ? drawn.page : null,
    }) : null;
    if (alone) await pagesAlone(alone);
    const pagePlan = process.platform === 'darwin' || process.platform === 'win32'
      ? { film, grid: second, pixels: size.w * size.h, workers, overFootage: process.platform === 'win32' } : undefined;
    const states = alone ? await pageStates(alone, f0, f1, rate.fps, end, pagePlan) : new Int32Array(f1 - f0);
    const planRuns = () => composeRuns(film, states, f0, f1, rate.fps, end,
      { grid: second, least: second, pixels: size.w * size.h, workers });
    // A changing overlay can already cost more than drawing the complete
    // picture. On Windows the grid is fixed. Calibration can reject footage
    // but cannot make another grid cheaper or introduce a new usable layer.
    if (process.platform === 'win32' && !nativeHlg && alone && film.layers.some(l => l.kind === 'page')
        && !planRuns().some(r => r.composed)) {
      await close();
      return null;
    }
    /** @type {Map<number, Promise<string>>} */
    const made = new Map();
    let warm = false;
    const picture = (/** @type {number} */ f, /** @type {number} */ state, crop = true) => {
      if (!made.has(state)) {
        if (!alone) throw new Error('cannot capture an overlay from a film with no overlay layers');
        folder ??= mkdtempSync(join(outDir(dir, 'render'), `.pages-${process.pid}-`));
        const file = join(folder, `pages-${state}.png`);
        const taken = queue.then(async () => {
          if (closed) throw new Error('cancelled');
          /* a page's first picture comes out a little off the rest (render.mjs): one is taken and thrown away */
          if (!warm) { await read(alone.seek(secondOf(Math.max(0, f - 1), rate.fps, end))); await read(alone.capture({ format: 'png' })); warm = true; }
          await read(alone.seek(secondOf(f, rate.fps, end)));
          const shot = await read(alone.capture({ format: 'png' }));
          if (closed) throw new Error('cancelled');
          writeFileSync(file, shot);
          return file;
        });
        queue = taken.then(() => {}, () => {});
        /* Only the FFmpeg graph crops an overlay. The native compositor reads the full RGBA image. */
        made.set(state, !crop ? taken : taken.then(async (done) => {
          await paintedBox(done);
          if (closed) painted.delete(done);
          return done;
        }));
      }
      return /** @type {Promise<string>} */ (made.get(state));
    };
    /* a way checked alike before by this browser, on this machine, is not checked again */
    const known = JSON.stringify([CHECKS, browser.version(), renderer, process.platform, process.arch]);
    progress?.(0.75);
    signal?.throwIfAborted();
    if (!nativeHlg && process.platform === 'win32' && film.layers.some(l => l.look && l.p010Turn)) {
      // The probe has its own timeout and runs alongside the color charts.
      // Racing it against chart completion selects different rounding on
      // a warm machine and a cold one, even for the exact same short edit.
      film.cudaFit = await filters;
      signal?.throwIfAborted();
      // A non-CUDA adapter or a late probe can still retain all chroma
      // with the CPU reference graph. Subject it to the same picture check.
      film.fullChroma = halfFit && film.cudaFit !== 'scale';
      if (residentNVENC && allowCudaScale && film.layers.some(l => l.cudaSource)) film.residentNVENC = true;
      for (const layer of film.layers) {
        if (!layer.cudaSource && !film.fullChroma && ((layer.p010Turn === 'upright' && film.cudaFit !== 'scale') ||
            (layer.p010Turn === 'reversal' && !film.cudaFit))) delete layer.p010Turn;
      }
    }
    // The browser screenshot comparison assumes a display-referred 8-bit
    // cube. HLG is checked separately against the input profiles and exact
    // packet clocks in main10Session and cannot fall back to that graph.
    const checks = nativeHlg ? { checked: 0, known: 0, refused: [] } : await composeChecked(drawn, film, states, f0, f1, { size, scale, rate, duration: end, picture, known, read, signal });
    await drawn.close().catch(() => {});
    drawn = null;
    /* checked as the page plays each file; composed as the frames the render's browser draws show it */
    for (const l of film.layers) if (l.look && l.shown) { l.played = l.look; l.look = l.shown; }
    const runs = planRuns();
    if (!runs.some((r) => r.composed)) { await close(); return null; }
    return { film, states, runs, picture, close, checks, drawnPictures: () => made.size };
  } catch (e) {
    await close();
    throw e;
  }
}

/**
 * One bounded graph's raw GBRP frames, in order. Iteration applies pipe backpressure, including inside a frame.
 * On early return its decoder and any graph script are gone before the next graph or a browser starts.
 * @param {Plan} plan @param {Film} film
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, pictures: Map<number, string>, decoding: string[], signal?: AbortSignal, joinCuts?: boolean, roomy?: boolean }} how
 * @returns {AsyncGenerator<Buffer>}
 */
async function* rawComposed(plan, film, how) {
  const { inputs, graph } = composeGraph(plan, film, how);
  const filter = await graphOption(`${graph};[film]format=gbrp[out]`, inputs);
  try {
    how.signal?.throwIfAborted();
    // fps can fill a damaged source frame even when the encoder returns the expected count.
    const strict = process.platform === 'darwin' ? ['-xerror'] : [];
    const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', ...strict, ...inputs, ...filter.args, '-map', '[out]',
      '-frames:v', String(plan.frames), '-threads:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gbrp', 'pipe:1'], { cwd: looksDir(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let reason = '';
    proc.stderr.on('data', (buf) => { reason = (reason + buf).slice(-4000); });
    const done = new Promise((ok, fail) => {
      proc.once('error', fail);
      proc.once('close', (code) => code === 0 ? ok(undefined) : fail(new Error(`ffmpeg: ${reason.trim() || `exit ${code}`}`)));
    });
    done.catch(() => {});
    const stop = () => kill(proc);
    how.signal?.addEventListener('abort', stop, { once: true });
    const expected = how.size.w * how.size.h * 3 * plan.frames;
    let length = 0;
    try {
      for await (const bytes of proc.stdout) {
        length += bytes.length;
        if (length > expected) throw new Error('ffmpeg returned extra frame data');
        yield bytes;
      }
      await done.catch(error => { throw decodeFailure(error, inputs); });
      if (length !== expected) throw new Error('ffmpeg: not every frame composed');
    } finally {
      how.signal?.removeEventListener('abort', stop);
      stop();
      await done.catch(() => {});
    }
  } finally {
    filter.done();
  }
}

/**
 * A target-bitrate part too dense for one graph: feed its bounded subgraphs in sequence to the same encoder.
 * Only whole validated parts enter the resume store. A decoder or encoder failure returns the entire window to
 * render's browser fallback. No raw intermediate is written or held between graphs.
 * @param {{ plan: Plan }[]} parts @param {Film} film @param {string} file
 * @param {{ size: { w: number, h: number }, scale: number, rate: Rate, format: { video: string[], pix: string }, pictures: Map<number, string>, signal: AbortSignal, onFrames?: (n: number) => void, encoderTimeoutMs?: number, roomy?: boolean }} how
 */
export async function composeWindow(parts, film, file, how) {
  const { size, rate, format, signal, onFrames } = how;
  signal.throwIfAborted();
  const stop = new AbortController();
  const active = AbortSignal.any([signal, stop.signal]);
  const R = ffmpegRate(rate);
  const alive = { at: Date.now() };
  let written = 0;
  // The browser's source pixels are square. Rawvideo carries no SAR; give the delivery scale the same input.
  const enc = ffmpeg(['-f', 'rawvideo', '-pixel_format', 'gbrp', '-video_size', `${size.w}x${size.h}`, '-framerate', R,
    '-i', 'pipe:0', '-vf', `setsar=1,${format.pix}`, '-r', R, ...format.video, file], { input: true, signal: active, onFrames: (n) => {
    if (n > written) { written = n; alive.at = Date.now(); onFrames?.(n); }
  } });
  // A failing encoder must also stop a producer still seeking its first frame.
  enc.done.catch(() => stop.abort());
  async function* frames() {
    for (const { plan } of parts) {
      for await (const bytes of rawComposed(plan, film, { ...how, decoding: [], signal: active, joinCuts: process.platform === 'darwin' })) {
        alive.at = Date.now();
        yield bytes;
      }
    }
  }
  const streamed = pipeline(frames(), /** @type {import('node:stream').Writable} */ (enc.proc.stdin), { signal: active });
  const checked = Promise.all([streamed, enc.done]).then(async () => {
    if (await framesIn(file, active) !== parts.reduce((n, p) => n + p.plan.frames, 0)) throw new Error('ffmpeg: incomplete encoded window');
  });
  try {
    await encoderWait(checked, { signal, timeoutMs: how.encoderTimeoutMs, alive });
  } finally {
    stop.abort();
    await Promise.allSettled([checked, streamed, enc.done]);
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
    try {
      /** @type {Buffer[]} */
      const chunks = [];
      for await (const bytes of rawComposed(plan, film, { size, scale, rate, pictures, decoding })) chunks.push(bytes);
      return { input: ['-f', 'rawvideo', '-pix_fmt', 'gbrp', '-s', `${size.w}x${size.h}`, '-framerate', '30', '-i', 'pipe:0'], data: Buffer.concat(chunks) };
    } catch (e) {
      failure = e;
    }
  }
  throw failure;
}
