// The film: film.html, played. The host serves film.html with this module (and, before it, its own start, filmStart
// in host.mjs); the file's own elements are the clips: an <iframe> a web page, a <video>, an <img> a still, an
// <audio> a sound for the mix. Where each plays and sits is what film-doc.mjs reads in the file, the same reading
// Studio plays and exports by; how each looks is the file's own CSS. Track 0, the first <section>, is on top.
import { LOOP_ATTR, MEDIA_RATE_MAX, MEDIA_RATE_MIN, MediaTrimError, registerEffects, audioRepairOf, clipEnd, clipAudio, clipMix, clipFade, clipLevels, audioSteps, joinSounds, clipOutsideRanges, clipSpan, clipSpeed, clipTag, declarations, dissolveClocks, fadeGain, filmHead, fittedFade, keyframeBlocks, kindOf, lastMediaSeek, lutsOf, mediaPlays, pictureLutsOf, parseFilm, pictureRect, readFilmFile, sourceAt, srcHref, treatAsk, treatOf, flipOf, playedAt, speedAt } from './film-doc.mjs';
import { macHeic } from './media-kind.mjs';
import { scrubWindows } from './scrub-window.mjs';
import { duckedLevels, maySpeak, meets, spokenAt } from './ducking.mjs';
import { override, restore } from './overrides.mjs';
import { CAPTION_BASE_CSS, cueCss, cueLayout, cueNodes, cuePlain, indexCues, readVtt, regionBox, subtitleLayout } from './captions.mjs';
import { followVideo, captureBeautyPortrait, clearVideoEffects, drawVideoEffects, effectsPicture, hideVideoEffects, suspendVideoEffects, retryVideoEffects, videoEffectsHeld, videoEffectsOn, videoEffectsShown, videoEffectsState, setVideoPreview, clearVideoAnalysisCache, findPeople, forgetPeople, peopleIn, peopleState } from './video-effects.mjs';
import { LIVE_SIDE, clearVideoLut, drawPictureLut, drawVideoLut, gradeForEffects, lutDrawn, lutPicture, lutShown, setVideoSplit, hideVideoLut } from './video-lut.mjs';
import { FINISHED, clearFinish, drawFinish, finishFilter, layerFinish } from './finish.mjs';
import { drawPlace } from './layer-mask.mjs';
import { placesOf } from './layer-place.mjs';
import { MASK_MOVES, clearMask, drawMask, maskFilter } from './mask-motion.mjs';
import { COLOR_MOVES, STILL_COLOR, betweenTimes, colorMotion, copyLutsOf, placedLayers, placesNow } from './color-motion.mjs';
import { movingChain, ownIn, ownNumbers } from './color/chain.mjs';
import { clearFill, drawFill, fillLook, fillNow, fillShown, fills, hideFill } from './video-fill.mjs';
import { dropKept, keepPicture } from './kept-picture.mjs';
import { clearKept, pointerClock, cuePreviews, decodesPreviews, previewStats, needsPlayerCue, rollingAvc, rollPreviews, holdPreview, indexedAvc, shortAvcCue, indexing, indexPreview, invalidateComposite, lastPicture, leavePreview, linger, lingers, outdated, parked, passed, pending, playerMisses, previewable, previewKept, previewSurface as decoderSurface, prioritizePlayback, redirectPreview, resumePlayer, seekingNative, seekPreviews, settlePreviews, showPreview, unlinger } from './hevc-preview.mjs';

/* the file as written (without what the host puts in it), read as every reader reads it. A load Studio drops while it
   reads (the film loaded again behind the picture) has the read cut: it reads again a moment later, which a page
   that is gone never does, so a dropped load says nothing */
const own = new URL(location.href);
own.searchParams.set('film-host', '0');
async function reloadChangedFilm() {
  const again = new URL(location.href);
  const n = Number(again.searchParams.get('film-again')) || 0;
  if (n < 3) {
    again.searchParams.set('film-again', String(n + 1));
    location.replace(again.href);
    await new Promise(() => {});
  }
  throw new Error('film.html changed while it was read, again and again: the page and the file hold other clips');
}
const readOwn = () => fetch(own, { cache: 'no-store' }).then((r) => {
  /* A relink can land between loading the preview and reading its source. The 409 body is the host's
     revision-stale notification page. Load that page in the frame instead of parsing it as film.html. */
  if (r.status === 409 && window.filmHost?.studioPreview && own.searchParams.has('film-rev')) return reloadChangedFilm();
  return r.text();
});
const ownText = window.filmHost?.frozenTimeline ?? await readOwn().catch(() => new Promise((done) => setTimeout(done, 500)).then(readOwn));
const read = readFilmFile(ownText);
/* what the tracks and the stage are not (the styles, the fonts): changed, the film is loaded again, not changed in
   place. The stage is the viewport's size, and the keyframes its clips move by are a value of the film's: both change
   in place (see change) */
const VIEWPORT = /<meta\b[^>]*\bname\s*=\s*["']?viewport\b[^>]*>/i;
const styleOf = (text) => {
  let out = text.replace(VIEWPORT, '');
  for (const k of keyframeBlocks(out).reverse()) out = out.slice(0, k.start) + out.slice(k.end);
  return out;
};
const head = styleOf(filmHead(ownText));
if (!read.doc) throw new Error(read.problems.length === 1 ? read.problems[0] : `film.html has ${read.problems.length} problems:\n  ${read.problems.join('\n  ')}`);
let doc = read.doc;
let dissolves = dissolveClocks(doc.tracks, doc.keyframes);
/* the film's keyframes as they are now: played inside pages too, by their elements' tweaks (overrides.mjs), and
   telling which pictures are in 3D (place) */
let filmKeyframes = doc.keyframes ?? {};
/* the effects' custom properties ease (film-doc EFFECTS); pages register them as their tweaks need (overrides.mjs) */
registerEffects(window);
/* the stage, the same object while the film is shown: an edit of its size changes it in place (see reshape) */
const stage = { ...doc.stage };
Object.assign(document.body.style, { width: stage.w + 'px', height: stage.h + 'px', margin: '0', overflow: 'hidden', position: 'relative' });
/* the clips' elements, in the order the file has them (the reading above checked that is all a track holds) */
const CLIP_TAGS = new Set(['iframe', 'of-page', 'video', 'img', 'audio']);
/* the film as it is exported, in SDR: a screen that shows HDR (a Mac's XDR display, Windows with HDR on) would show an
   iPhone's HDR footage and photos brighter than everything beside them, as no export of the film is */
document.head.append(Object.assign(document.createElement('style'), { textContent: 'video, img { dynamic-range-limit: standard; }' }));
const sections = [...document.body.children].filter((el) => el.localName === 'section');
const elements = sections.map((s) => { s.style.display = 'contents'; return [...s.children].filter((el) => CLIP_TAGS.has(el.localName)); });
/* the file written again while this page loaded (an editor's edit lands in a few writes): the page as it came and the
   file as read since hold other clips. It is loaded again, as it is now, a few times at most; still apart, they are
   said to be */
if (doc.tracks.length !== elements.length || doc.tracks.some((tr, ti) => tr.clips.length !== elements[ti].length)) {
  await reloadChangedFilm();
}
const url = (src) => new URL(srcHref(src), location.href);
const dragCopies = scrubWindows(url, (v, wait, signal) => sought(v, wait, signal));
const previewSurface = c => dragCopies.surface(c) ?? decoderSurface(c);
/* an editor's preview (`?film-missing=skip`) plays on past a clip whose file is not there: the clip keeps its time,
   but is neither loaded, drawn nor heard. Video exports have a narrower exception for timed audio below. */
const SKIP_MISSING = new URL(location.href).searchParams.get('film-missing') === 'skip';

/* A composed export lays the pages alone over the footage (compose.mjs pagesAlone). Keep the same backdrop
   for Studio and for a frame drawn whole in the browser, e.g. when a video has rounded corners. Read after
   the page draws its first frame and again on edits. A closed iframe must not be kept alive by this cache. */
const pageBlur = new WeakMap();
let blurEpoch = 0, hasFootage = false;
function blursBehind(doc) {
  if (!doc?.defaultView) return false;
  const cached = pageBlur.get(doc);
  if (cached?.epoch === blurEpoch) return cached.blurs;
  let blurs = false;
  for (const el of doc.querySelectorAll('*')) {
    const cs = doc.defaultView.getComputedStyle(el);
    const filter = cs.backdropFilter || cs.webkitBackdropFilter;
    if (filter && filter !== 'none') { blurs = true; break; }
  }
  pageBlur.set(doc, { epoch: blurEpoch, blurs });
  return blurs;
}

/* Reordering a track changes its z-index (dress), but keeps its iframe in the original section to avoid a
   reload. Only clips on the same track are stacked in DOM order. Do not isolate a page from a lower page:
   the two are drawn together by pagesAlone. */
function overFootage(c, t) {
  let footage = false;
  for (const o of clips) {
    if (o === c || !o.el || o.ti < c.ti || !activeAt(o, t)) continue;
    if (o.ti === c.ti && !(c.el.compareDocumentPosition(o.el) & Node.DOCUMENT_POSITION_PRECEDING)) continue;
    if (o.kind === 'page') return false;
    if (o.kind === 'video' || o.kind === 'still') footage = true;
  }
  return footage;
}

/* Restore the exact declaration, including an explicit auto or a value inherited from a class. Do this
   before applying edits, so an opacity newly written by the author is never mistaken for ours. */
function restoreBackdrop(c) {
  const saved = c.backdrop;
  if (!saved) return;
  c.el.style.setProperty('will-change', saved.value, saved.priority);
  c.backdrop = null;
}

function keepBlurToItsOwnPicture(c, t) {
  if (!hasFootage || !blursBehind(c.win?.document) || !overFootage(c, t)) return restoreBackdrop(c);
  if (c.backdrop) return;
  const style = c.el.style;
  const current = getComputedStyle(c.el).willChange;
  if (current.split(',').some((s) => s.trim() === 'opacity')) return;
  c.backdrop = { value: style.willChange, priority: style.getPropertyPriority('will-change') };
  /* auto is only valid on its own. Keep any existing hints while making the clip a backdrop root. */
  style.setProperty('will-change', !current || current === 'auto' ? 'opacity' : `${current}, opacity`, c.backdrop.priority);
}

const renderRanges = window.filmHost?.renderRanges;
const ready = (a) => Promise.resolve(typeof a.ready === 'function' ? a.ready() : a.ready);
/**
 * Which picture of a frame a page draws (SPEC §2 `frame(t, { sample, samples, preview })`): a person watching sees a
 * preview; an exact frame is the host's, as its `frame(t, how)` says, the film's own picture when it says nothing.
 * Every page clip is told the same, in an object of its own.
 */
const PREVIEW = Object.freeze({ sample: 0, samples: 1, preview: true });
const samplingOf = (how) => {
  const samples = Math.max(1, Math.floor(Number(how?.samples)) || 1);
  return { sample: Math.min(samples - 1, Math.max(0, Math.floor(Number(how?.sample)) || 0)), samples, preview: how?.preview === true };
};

/**
 * Each caption track as drawn: its layer over the picture (in its track's place in the stack), the CSS of its file's
 * STYLE, its cues and regions as read, and the cues on now, by the cue (their elements are kept while they stay on).
 * @type {{ ti: number, src: string, el: HTMLElement, css: HTMLStyleElement, cues: import('./captions.mjs').VttCue[], cuesAt: ReturnType<typeof indexCues>, regions: Map<string, ReturnType<typeof regionBox>>, on: Map<object, HTMLElement>, hidden: boolean, read: Promise<void> | null }[]}
 */
const captionLayers = [];
let captionBase = null;
/** The text component's fonts and motions loading (see syncCaptions). */
let captionText = null;
let captionFonts = null;

/** A gate that runs what is given to it when fewer than `most` of its runs are going. */
function gate(most) {
  let busy = 0;
  const waiting = [];
  return async (fn) => {
    if (busy >= most) await new Promise((go) => waiting.push(go));
    busy++;
    try { return await fn(); } finally { busy--; waiting.shift()?.(); }
  };
}
/* a browser opens about six connections to one server: more files asked at once only wait behind each other */
const limited = gate(6);

/**
 * Each media file's own length and picture size, read once (the clips of one recording share it); null: unreadable.
 * Asked as `?film-facts`: a host that plays a lighter copy in a file's place (a proxy) answers this with the file.
 */
const factsBySrc = new Map();
// The transparent overlay tab draws pages alone. Its parent export already
// measured the same frozen timeline's video metadata in this browser.
if (window === window.top && window.filmHost?.reuseWakeFrame && Array.isArray(window.__filmOverlayVideoFacts)) {
  for (const { src, w, h, duration } of window.__filmOverlayVideoFacts) {
    if (typeof src !== 'string' || !(w > 0 && h > 0 && duration > 0) || ![w, h, duration].every(Number.isFinite)) continue;
    factsBySrc.set('video\0' + url(src).href, Promise.resolve({ w, h, duration }));
  }
  delete window.__filmOverlayVideoFacts;
}
function factsOf(src, needPicture = false) {
  const href = url(src).href;
  const key = needPicture ? `video\0${href}` : href;
  if (!factsBySrc.has(key)) {
    factsBySrc.set(key, limited(() => new Promise((ok) => {
      /* a video element reads a sound's length too; its file is let go once read */
      const m = document.createElement('video');
      m.preload = 'metadata'; m.muted = true;
      const done = (facts) => { m.removeAttribute('src'); m.load(); ok(facts); };
      m.onloadedmetadata = async () => {
        const facts = { duration: m.duration, w: m.videoWidth, h: m.videoHeight };
        /* A playable audio stream can fire loadedmetadata even when the video codec is unsupported. */
        const missingDuration = !(Number.isFinite(facts.duration) && facts.duration > 0);
        if ((needPicture && !(facts.w && facts.h)) || missingDuration) {
          const source = await hostFacts(href);
          if (source?.w && source.h) { facts.w = source.w; facts.h = source.h; }
          if (missingDuration && source?.duration > 0) facts.duration = source.duration;
        }
        done(facts);
      };
      /* a file the browser cannot read (ProRes footage, a codec it has no decoder for): what the host says it is */
      m.onerror = () => { void hostFacts(href).then(done); };
      const facts = new URL(href);
      facts.searchParams.set('film-facts', '1');
      m.src = facts.href;
    })));
  }
  return factsBySrc.get(key);
}

/**
 * What the host says a file is, when the browser cannot read it: ffprobe's length and picture size, asked beside the
 * film (`__film/media-facts`, the file named from the film's folder, see host.mjs); null when it does not say.
 * @param {string} href
 */
function hostFacts(href) {
  const src = new URL(href);
  if (src.origin !== location.origin) return Promise.resolve(null);
  const of = fromFilm(src);
  return fetch(new URL(`__film/media-facts?of=${encodeURIComponent(of)}`, location.href))
    /* a file the host reads the picture's size of but no length of: its size is still its size, and it is the size a
       clip placed with a width but no height takes its height from (#501) */
    .then((r) => (r.ok ? r.json() : null)).then((f) => (f && (f.duration > 0 || (f.w > 0 && f.h > 0)) ? { duration: f.duration ?? 0, w: f.w ?? 0, h: f.h ?? 0 } : null)).catch(() => null);
}

/**
 * Put a clip's element where film-doc's pictureRect says its picture lands in `box`. A page is drawn at its own size
 * (`c.nw` × `c.nh`) and scaled into place; a video or still is laid out at its box's size, so the file's CSS for it
 * (object-fit, border-radius, a mask) speaks in stage px. `c.w` × `c.h` is the element's own frame either way.
 * Everything that places it is written here, on the element itself: nothing in the file's CSS moves a clip. Its
 * animation's `translate`, `rotate` and `scale` (SPEC §1) go on top: its origin is its box's middle on the stage, and
 * the placing transform is written around it, so they move it in stage px and turn and size it about that middle.
 */
function place(c, box) {
  const at = pictureRect(c.kind, { w: c.nw, h: c.nh }, stage, box);
  c.placed = at;
  const page = c.kind === 'page';
  c.w = page ? c.nw : at.w; c.h = page ? c.nh : at.h;
  const k = page ? ` scale(${at.w / c.nw}, ${at.h / c.nh})` : '';
  /* turned over about its box's middle (SPEC §1: --of-flip), its crop and its mask with it */
  const over = flipOf(c.css ?? c.row?.style);
  const flip = over ? ` scale(${over.x ? -1 : 1}, ${over.y ? -1 : 1})` : '';
  const cx = at.x + at.w / 2, cy = at.y + at.h / 2;
  Object.assign(c.el.style, {
    position: 'absolute', left: '0', top: '0', right: 'auto', bottom: 'auto', margin: '0', translate: 'none', rotate: 'none', scale: 'none',
    /* about its anchor point (SPEC §1: --fx-ax, --fx-ay from its box's middle) */
    width: c.w + 'px', height: c.h + 'px', transformOrigin: `calc(${cx}px + ${AX}) calc(${cy}px + ${AY})`,
    /* T(−origin) · placing · T(origin), the first two of which cancel: about the origin it is the placing alone (the
       anchor's offset taken off before it and put back after), its box's turn about the anchor as its animation's
       is; in 3D (SPEC §1: --fx-z, --fx-rx, --fx-ry) moved toward the viewer and turned about its X and Y axes there
       too */
    transform: `${inThreeD(c) ? `${THREE_D} ` : ''}rotate(${at.r}deg) translate(calc(-1 * ${AX}), calc(-1 * ${AY}))${flip} translate(${-at.w / 2}px, ${-at.h / 2}px)${k} translate(${cx}px, ${cy}px) translate(${AX}, ${AY})`,
  });
}
const THREE_D = 'translateZ(var(--fx-z, 0px)) rotateX(var(--fx-rx, 0deg)) rotateY(var(--fx-ry, 0deg))';
const AX = 'var(--fx-ax, 0px)', AY = 'var(--fx-ay, 0px)';
const THREE_D_PROPS = /--fx-(z|rx|ry)\b/;
/** Whether a clip is in 3D: its style, or keyframes it plays, say so (a flat one is placed flat, as it always was). */
function inThreeD(c) {
  const style = c.row?.style ?? '';
  if (THREE_D_PROPS.test(style)) return true;
  const names = /animation\s*:\s*([^;]+)/.exec(style)?.[1]?.split(',').map((e) => e.trim().split(/\s+/)[0]) ?? [];
  return names.some((n) => THREE_D_PROPS.test(filmKeyframes[n] ?? ''));
}

/**
 * The film's camera, once a picture of it is in 3D: a perspective as an animation editor's default (a 50 mm lens on
 * this stage), looking at its middle. A film all flat has none.
 */
function camera() {
  const on = clips.some(inThreeD);
  document.body.style.perspective = on ? `${Math.round(stage.w * 1.38889 * 100) / 100}px` : '';
}

/* ── animated pictures ─────────────────────────────────────────────────── */

/* the pictures that may move by themselves: a GIF or an animated PNG, WebP or AVIF */
const ANIMATED = /\.(gif|png|apng|webp|avif)$/i;
/* how many of a moving picture's frames are kept decoded */
const FRAMES_KEPT = 48;

/**
 * A moving picture's frames and their timing, or null when it is still (or this browser cannot read it). Shown as a
 * clip, it is not left to play by itself: the frame its own timing has at the clip's time is drawn, counted from the
 * clip's start and looping as many times as the file says, then holding its last frame. So the same t always draws
 * the same picture.
 */
async function animationOf(href) {
  if (typeof ImageDecoder === 'undefined' || !ANIMATED.test(new URL(href).pathname)) return null;
  try {
    const res = await fetch(href);
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!res.ok || !type || !(await ImageDecoder.isTypeSupported(type))) return null;
    const decoder = new ImageDecoder({ data: await res.arrayBuffer(), type });
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    if (!track?.animated || track.frameCount < 2) { decoder.close(); return null; }
    await decoder.completed;
    /* each frame's start, in ms; a delay under 20 ms is shown for 100 ms, as browsers show a GIF */
    const starts = [];
    let total = 0;
    for (let i = 0; i < track.frameCount; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      const ms = (image.duration ?? 0) / 1000;
      image.close();
      starts.push(total);
      total += ms >= 20 ? ms : 100;
    }
    return { decoder, starts, total, plays: track.repetitionCount + 1, kept: new Map() };
  } catch {
    return null;
  }
}

/** The frame a moving picture shows `s` seconds into its clip. */
function frameAt({ starts, total, plays }, s) {
  const ms = Math.max(0, s) * 1000;
  if (ms >= total * plays) return starts.length - 1;
  const at = ms % total;
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= at) lo = mid; else hi = mid - 1; }
  return lo;
}

/** A frame of a moving picture as a picture of its own (an object URL), decoded once and kept among the last few. */
function frameUrl(a, i) {
  let made = a.kept.get(i);
  if (!made) {
    made = a.decoder.decode({ frameIndex: i }).then(async ({ image }) => {
      const canvas = new OffscreenCanvas(image.displayWidth, image.displayHeight);
      canvas.getContext('2d').drawImage(image, 0, 0);
      image.close();
      return URL.createObjectURL(await canvas.convertToBlob({ type: 'image/png' }));
    });
    a.kept.set(i, made);
    if (a.kept.size > FRAMES_KEPT) {
      const [first, gone] = a.kept.entries().next().value;
      a.kept.delete(first);
      gone.then((u) => URL.revokeObjectURL(u), () => {});
    }
  }
  return made;
}

/**
 * Show a moving picture's frame for t on its element. `exact`: wait until the element has it decoded (an export's
 * frame); watched, the frame shows as soon as it is ready, unless a later one was asked meanwhile.
 */
async function animate(c, t, exact) {
  const i = frameAt(c.anim, t - c.at);
  c.frame = i;
  const src = await frameUrl(c.anim, i).catch(() => null);
  if (!src || c.frame !== i || c.el.src === src) return;
  c.el.src = src;
  if (exact) await c.el.decode().catch(() => {});
}

/*
 * The animations of the film's own elements, read once for everything a turn asks (a frame's clips, an edit's), by
 * the element each moves. Asked of each element in its turn (`el.getAnimations()`), every answer first brings the
 * page's styles up to date (the time set on the element before has just changed them) and then looks through every
 * animation of the page: with a few hundred moving clips that was most of a frame's time, and the film played at a
 * few frames a second. Read again after anything that may have made other ones (a clip's look changed, see forget).
 */
let animationsNow = null;
const NO_ANIMATIONS = [];
function animationsOf(el) {
  if (!animationsNow) {
    const all = animationsNow = new Map();
    for (const a of document.getAnimations?.() ?? []) {
      const target = a.effect?.target;
      /* its own, as el.getAnimations() says them: not those of its ::before or ::marker */
      if (!target || a.effect.pseudoElement) continue;
      const list = all.get(target);
      if (list) list.push(a); else all.set(target, [a]);
    }
    /* for this turn only: what runs next reads them anew */
    queueMicrotask(() => { if (animationsNow === all) animationsNow = null; });
  }
  return animationsNow.get(el) ?? NO_ANIMATIONS;
}
/** What was read of the page's animations is let go: something changed that may have made others. */
function forget() { animationsNow = null; }

/* Studio shifts the right piece's own keyframes when it splits a shot. Ordinary
   CSS (e.g. a pan on a still) and the outgoing preset continue from the start of the head. */
function animationTime(c, animation, local) {
  const offset = c.dissolve?.offset;
  if (!offset) return local * 1000;
  const name = animation.animationName;
  const shifted = name?.startsWith(c.id + '--') && !c.dissolve.copies.includes(name);
  return (shifted ? local : local + offset) * 1000;
}

/**
 * A clip's animations (SPEC §1) held at its own time, `t − at`: paused here first, so the clock that holds the rest
 * of the document's at the film's t (FILM_CLOCK's settle) leaves them be. `c.moves`: it has any. Held while the clip
 * is on (see drawClip) and once when its look is read (moving): a clip that is off shows nothing of them.
 *
 * `c.anims`: the ones held so far, kept. One that has reached its end (without a fill it is then neither running nor
 * in effect) is no longer said to be the element's, yet is its still: let go of there, a clip's way in played once,
 * and never again when the playhead went back before its end (the same t drew two pictures, SPEC §3). They are read
 * `anew` when the clip's look is (moving) and as it comes on; frame after frame, the ones it has are held.
 */
function hold(c, t, anew = false) {
  if (!c.moves) return;
  const kept = c.anims ??= new Set();
  if (anew || !kept.size) for (const a of animationsOf(c.el)) kept.add(a);
  const local = t - c.at;
  for (const a of kept) {
    /* no longer the element's: its look names another animation now, and this one was cancelled */
    if (a.playState === 'idle' || a.effect?.target !== c.el) { kept.delete(a); continue; }
    if (a.playState !== 'paused') a.pause();
    /* set only when it changes: each time set is styles to work out again */
    const at = animationTime(c, a, local);
    if (a.currentTime !== at) a.currentTime = at;
  }
  c.moves = kept.size > 0;
}
/** Whether a clip's look has it move, read again whenever its look changes, and its animations held at once. */
function moving(c) {
  c.moves = animationsOf(c.el).length > 0 || Boolean(c.anims?.size);
  if (c.moves) hold(c, shownT ?? c.at, true);
}

/**
 * A clip's own CSS on its element: only what changed, on the element as it is (rewritten whole, a playing video drops
 * the frame it shows). Its place is not in it: place() writes that.
 */
function wear(c, css) {
  if (c.css === css) return;
  restoreBackdrop(c);
  /* its own opacity may change: the fade is taken off, its base read again, and put back at once (a frame between
     showed the clip whole where its fade has it faint, as an inspector's value is dragged) */
  unfade(c);
  c.base = undefined;
  const before = new Map(declarations(c.css)), after = new Map(declarations(css));
  for (const prop of before.keys()) if (!after.has(prop)) c.el.style.removeProperty(prop);
  for (const [prop, value] of after) if (before.get(prop) !== value) c.el.style.setProperty(prop, value.replace(/\s*!important\s*$/i, ''));
  c.css = css;
  /* its own filter comes after its grade's and its finish's (filtersOn) */
  if (before.get('filter') !== after.get('filter') && (c.gradeEl || c.asLight === 'copy' || finishFilter(c) || maskFilter(c))) filtersOn(c);
  /* a look that says its own visibility wrote over the one set here: set again when next asked (show) */
  if (before.has('visibility') || after.has('visibility')) c.seen = undefined;
  forget();
  refade(c);
}

/**
 * A clip's element in sight or not; what is drawn over it or under it goes with it. `c.seen`: what was last set, which
 * every frame reads (see draw) where it would otherwise read the element's style; nothing else sets a clip's
 * visibility.
 */
function show(c, on) {
  if (!on && c.kind === 'video') dragCopies.drop(c);
  if (c.seen === on) return;
  c.seen = on;
  c.el.style.visibility = on ? 'visible' : 'hidden';
  if (!on) { c.pictured = false; hideDrawn(c); unlinger([c.el]); }
}

/** A clip's look, as the file says it (its class and its own CSS), then its place and whether it shows. */
function dress(c, row) {
  if (!c.el) return;
  restoreBackdrop(c);
  if ((c.el.getAttribute('class') ?? '') !== (row.class ?? '')) { unfade(c); c.base = undefined; c.el.setAttribute('class', row.class ?? ''); forget(); refade(c); }
  wear(c, row.style ?? '');
  /* how long it is on the film, for an animation timed from its end */
  if (c.span) {
    const length = `${Math.round((c.dissolve?.length ?? c.span.length) * 1000) / 1000}s`;
    if (c.el.style.getPropertyValue('--clip-length') !== length) { c.el.style.setProperty('--clip-length', length); forget(); }
  }
  moving(c);
  if (c.kind === 'page' && !c.el.style.border) c.el.style.border = '0';
  c.el.style.zIndex = String(doc.tracks.length - c.ti); // track 0 on top
  /* a page coming on shows once it is drawn (see draw) */
  show(c, Boolean(c.shown && !c.coming));
  place(c, row.box);
  if (c.shown && c.fadeT != null) finishAt(c, c.fadeT);
}

/**
 * A Mac's browser shows the middle tones of most footage lighter than its numbers say (seekable.mjs shownLighter; the
 * host says of which files, beside their frames' length: frameOf). What is made of a video is of its numbers: its graded
 * copy, and all that is drawn from it here (its grade while that copy is made, its effects, the blur behind it). Beside
 * the footage it was darker: at the first touch of a color the whole picture dropped, and a before and after showed more
 * than the grade. In an editor's preview it goes through the browser's own curve too, before its other filters. An
 * export is of the numbers.
 */
const LIGHTER = 'url("#of-lighter")';
/** The files shown so, by their addresses' paths. @type {Set<string>} */
const lighterFiles = new Set();
/** Clip `c`'s video shown as light as its footage, by what it plays now: `copy`, its graded copy, by a filter on the
    video; `drawn`, its own file, by one on what is drawn from it (video-effects.mjs followVideo `drawn`). */
function lighten(c) {
  const on = c.kind === 'video' && lighterFiles.has(url(c.row.src).pathname) ? (c.playsCopy ? 'copy' : 'drawn') : '';
  if ((c.asLight ?? '') === on) return;
  if (!document.getElementById('of-lighter')) {
    /* BT.709's tones as the browser reads them there (a gamma of 1.961), said as sRGB's */
    const seen = (/** @type {number} */ v) => { const l = v ** 1.961; return l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055; };
    const table = Array.from({ length: 256 }, (_, i) => Math.max(0, seen(i / 255)).toFixed(4)).join(' ');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position: absolute; width: 0; height: 0; overflow: hidden; pointer-events: none';
    svg.innerHTML = `<filter id="of-lighter" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feComponentTransfer>${['R', 'G', 'B'].map((k) => `<feFunc${k} type="table" tableValues="${table}"/>`).join('')}</feComponentTransfer></filter>`;
    document.body.append(svg);
  }
  c.asLight = on;
  c.lighter = on === 'drawn' ? LIGHTER : '';
  if (c.el) filtersOn(c);
}

/**
 * The filters on a clip's element: what shows a graded copy as light as its footage (lighten), its grade's (a page's, a
 * still's: showPictureGrade), its finish's (finish.mjs), then its own CSS's (its mask's stroke among them, as the mask
 * is now when it moves: mask-motion.mjs).
 */
function filtersOn(c) {
  const own = maskFilter(c) ?? (new Map(declarations(c.css ?? '')).get('filter') ?? '').replace(/\s*!important\s*$/i, '');
  const all = [c.asLight === 'copy' ? LIGHTER : '', c.gradeEl ? `url(#${c.gradeId})` : '', finishFilter(c), own].filter(Boolean).join(' ');
  if (all) c.el.style.setProperty('filter', all); else c.el.style.removeProperty('filter');
}
/** What clip `c`'s own element is drawn through for its colors alone: not what goes by where a pixel is (its mask, its
    finish), nor what makes a picture as light as a Mac's browser shows footage: the numbers are the film's. */
const colorsFilter = (c) => [c.gradeEl ? `url(#${c.gradeId})` : '', new Map(declarations(c.css ?? '')).get('filter') ?? ''].filter(Boolean).join(' ').replace(/\s*!important\s*$/i, '');
/* whether the film's rules or its keyframes say a finish: a clip whose own style says none may still have one */
const headFinished = FINISHED.test(head);
let keyframesFinished = FINISHED.test(JSON.stringify(filmKeyframes));
/* whether the film's keyframes move a mask */
let keyframesMask = MASK_MOVES.test(JSON.stringify(filmKeyframes));
/* whether they move a color (color-motion.mjs) */
let keyframesColor = COLOR_MOVES.test(JSON.stringify(filmKeyframes));
/** A clip's finish (SPEC §1: --of-sharpen, --of-clarity, --of-grain, --of-vignette), and its mask, as they are at `t`. */
function finishAt(c, t) {
  const may = headFinished || keyframesFinished || FINISHED.test(c.css ?? '');
  const finished = may ? drawFinish(c, stage, t) : clearFinish(c);
  /* its mask, where it is at `t` (SPEC §1: --mask-x…) */
  const masked = (keyframesMask && c.moves) || MASK_MOVES.test(c.css ?? '') ? drawMask(c, stage) : clearMask(c);
  if (finished || masked) filtersOn(c);
}

/** How much of a clip its fades leave at `t`: 1 is whole. */
const gainAt = (c, t) => (c.fade ? fadeGain(t - c.at, c.span.length, c.fade) : 1);
/**
 * A clip's fades (SPEC §1): at `t` its picture shows `fadeGain` of its own opacity (its CSS's, `c.base`, read with
 * the fade off), set on its element with priority so no rule of the film's CSS hides it. Worked out from t alone.
 */
function fadeAt(c, t) {
  c.fadeT = t;
  const k = gainAt(c, t);
  if (k >= 1) { unfade(c); return; }
  /* an animated opacity is read as it is at this moment (the clip's animation already held at t) */
  if (c.base == null || c.moves) { unfade(c); c.base = Number(fillLook(c).opacity); }
  // A blur group fades the picture and the backdrop together.
  c.el.style.setProperty('opacity', `var(--film-fill-opacity, ${c.base * k})`, 'important');
  c.faded = true;
}
/** What of a clip's look goes by the film's time, as it is at `t`: its fades, its finish and its mask, and a page's color. */
function lookAt(c, t) {
  fadeAt(c, t);
  finishAt(c, t);
  if (c.color && c.kind === 'page') pageColor(c);
}
/** The fade of a clip on screen, as at the moment it was last drawn (its look or its fades changed since). */
function refade(c) {
  if (c.shown && c.fadeT != null) fadeAt(c, c.fadeT);
}
/** The clip's own opacity back on its element, as its CSS says it. */
function unfade(c) {
  if (!c.faded) return;
  const own = new Map(declarations(c.css)).get('opacity');
  if (own) c.el.style.setProperty('opacity', own.replace(/\s*!important\s*$/i, ''));
  else c.el.style.removeProperty('opacity');
  c.faded = false;
}

/** `n` frames of the page's rendering: what was changed before is committed to the compositor. */
const frames = (n) => new Promise((done) => { const next = () => (--n > 0 ? requestAnimationFrame(next) : done()); requestAnimationFrame(next); });

const SAME_TIME = 1e-4; // s: a video's currentTime is kept to the microsecond, so a time set is read back a hair off
/** A video element whose file has no picture (its size is known from its metadata on, and is none): sound alone. */
const noPicture = (v) => v.readyState >= 1 && v.videoWidth === 0;
const PRESENT_MS = 1000; // how long a sought frame may take to be on screen before the seek is made again
const LOADED_PRESENT_MS = 120; // and a frame a file was loaded at (see glanceOnce): not sought yet, it is sooner
const SEEK_TRIES = 3;
// A child timeline and the parent steering its media run in separate realms.
const retryPausedFrame = Symbol.for('openfilm.timeline.retryPausedFrame');

/**
 * A dropped presentation callback can require two more seeks. Fit both into the decoded
 * packet containing the request, leaving room for the host nudge and microsecond rounding.
 * The actual packet end matters here even for constant-rate footage at fractional frame rates.
 */
function retryVideoTime(v, requested, retry, limits, seekNudge) {
  const win = v.ownerDocument.defaultView;
  const host = win.filmHost;
  if (!host?.pictureClock && !host?.reuseWakeFrame) return requested + retry * 0.0005;
  // Account for the effective host offset, including Windows fractional-rate clips.
  // Mac's one-microsecond nudge is already included in the rounding margin.
  const nudge = host.pictureClock ? 0 : seekNudge;
  const target = requested + nudge;
  const origin = v.__filmFrom ?? 0;
  let until = limits?.to ?? Infinity;
  try {
    const frame = new win.VideoFrame(v);
    try {
      const start = frame.timestamp / 1e6 + origin;
      const end = start + frame.duration / 1e6;
      if (start <= target + 1e-6 && target < end) {
        until = Math.min(until, end);
        // Near the end, retry inside the original nudge instead of advancing
        // into the next picture or seeking to the same rounded instant.
        if (nudge && until - target < nudge && target - start >= nudge) {
          return requested - retry * nudge / SEEK_TRIES;
        }
        return requested + retry * Math.min(0.0005, Math.max(0, until - target - 3e-6) / SEEK_TRIES);
      }
    } finally { frame.close(); }
  } catch { /* No packet timing available. */ }
  return requested + Math.min(retry * 1e-6, Math.max(0, until - target - 3e-6));
}

/** The decoded picture's start (µs) if it covers both the request and the host's seek offset, even for VFR. */
function packetAt(v, t, nudge) {
  try {
    const picture = new v.ownerDocument.defaultView.VideoFrame(v);
    try {
      const start = picture.timestamp + (v.__filmFrom ?? 0) * 1e6, duration = picture.duration;
      return duration > 0 && start <= t * 1e6 && (t + nudge) * 1e6 < start + duration - 1.5 ? start : null;
    } finally { picture.close(); }
  } catch { return null; }
}

function presentedPacket(v, presented, t, nudge) {
  const start = packetAt(v, t, nudge);
  return start != null && sameFrame(start, presented * 1e6);
}

/**
 * Put a video on the frame at `t` and wait until that frame is the one on screen. `seeked` fires when the decoder
 * has the frame, not when the compositor shows it: captured right after, the picture is still the previous one
 * (often a stretch back, after a long seek), and the same t drew different pictures. The frame callback is the
 * moment the new frame is presented. Knowing how long the video's frames last (`frame`, from the host), the frame for t
 * is told by its time: the old frame, shown again as its video turns visible, is not taken for it, even after the seek
 * is done. Not knowing, a frame presented before the seek is done is taken for the old one when it is nearer where the
 * video was. Whether the frame was seen on screen (false: every try ran out, or the file has no picture).
 */
async function showVideoAt(c, t, frame = null, packet = null, limits = null) {
  const v = c.el;
  // A paused parent can move past this child while the decoder is still seeking.
  const owner = v.ownerDocument.defaultView.filmHost?.pictureClock && v[retryPausedFrame]?.();
  const serial = draws;
  const stale = () => owner && (serial !== draws || !owner.current());
  /* a seek still under way (the start a video was woken at, see wake): its `seeked` and its frame would be taken for
     this one's, and the picture captured was the earlier time's */
  if (v.seeking) await sought(v, 10000);
  if (stale()) return false;
  /* a file with no picture (a song kept as an .mp4, placed as a video clip) presents no frame: put at t, and not
     waited for. Waited for, every frame of an export ran out every try, five seconds a frame */
  if (noPicture(v)) {
    if (Math.abs(v.currentTime - t) >= SAME_TIME) {
      v.currentTime = t;
      await sought(v, 10000);
    }
    return false;
  }
  const host = v.ownerDocument.defaultView.filmHost;
  // Keep the host setter unchanged for page videos and ordinary clips. A millisecond
  // can cross into the next NTSC packet, e.g. at 1/30 on 30000/1001 footage.
  const precise = host?.reuseWakeFrame && packet?.windowsNtsc && !c.gradedSrc && t > 0;
  const nudge = precise ? 1e-6 : host?.seekNudge;
  const exactPresentation = host?.pictureClock || precise;
  const callback = typeof v.requestVideoFrameCallback === 'function';
  // A preloaded cut or a repeated render sample can already be at the nudged time.
  // On Windows a second seek there may never present again. For trims inside a
  // picture, require both the requested and nudged times to fit its decoded packet.
  if (host?.reuseWakeFrame && callback && v.paused && !v.seeking && v.readyState >= 2 && t > 0
      && sameFrame(v.currentTime * 1e6, (t + nudge) * 1e6)
      && c.presented != null) {
    if (sameFrame(c.presented * 1e6, t * 1e6)) {
      const decoded = heldAt(v);
      if (decoded != null && sameFrame(decoded * 1e6, t * 1e6) && sameFrame(decoded * 1e6, c.presented * 1e6)) return true;
    } else if (presentedPacket(v, c.presented, t, nudge)) return true;
  }
  // The first seek can already be within SAME_TIME after loading a trimmed clip on Mac.
  // Only reuse it if the compositor has shown the decoded frame. A silent decoder still
  // needs the usual bounded retries so it cannot mask every subsequent missing picture.
  let missed = null;
  if (!precise && !v.seeking && Math.abs(v.currentTime - t) < SAME_TIME && v.readyState >= 2) {
    missed = missedFrameEdge(v, t, frame, packet);
    if (!missed) {
      if (!exactPresentation || !callback) return true;
      const decoded = heldAt(v);
      if (c.presented != null && (decoded != null ? sameFrame(c.presented * 1e6, decoded * 1e6)
        : frame && landsIn(c.presented, t, frame, null))) return true;
    }
  }
  const before = v.currentTime;
  let seekDone = false;
  /* the frame the video holds once sought (see heldAt): unknown while it seeks */
  let held = null;
  /* the frame a seek to t lands in (see landsIn); without the frame's length, the old frame is the one nearer where
     the video was than where it is sought (a frame there would look the same) */
  // Keep the first request on the ordinary path. A later attempt may only repair this draw.
  let repair = null;
  const right = (m) => {
    if (exactPresentation) {
      if (!seekDone) return false;
      // A corrected seek can submit the same old frame again before the new picture arrives.
      if (missed?.expiredAt != null && sameFrame(m * 1e6, missed.expiredAt)) return false;
      const decoded = heldAt(v);
      if (decoded != null) return sameFrame(m * 1e6, decoded * 1e6);
    }
    return frame ? landsIn(m, t, frame, held) : seekDone || Math.abs(m - t) <= Math.abs(m - before);
  };
  /* the last frame said presented, by any try: the one on screen */
  let onScreen = null;
  /* a seek made just after the file loaded can decode its frame and never present it (Chromium): the picture stays on
     the frame it had (the clip's first, where it was woken), however long it is waited for. Not presented in a
     moment, the seek is made again; the last try waits as long as a slow machine may need */
  for (let tries = 1; ; tries++) {
    const last = tries === SEEK_TRIES || !callback;
    let thisPresentation = null;
    let handle = 0;
    let timer = 0;
    let settle = (/** @type {boolean} */ _shown) => {};
    const presented = callback
      ? new Promise((done) => {
        settle = done;
        const next = () => {
          handle = v.requestVideoFrameCallback((now, meta) => {
            thisPresentation = onScreen = meta.mediaTime + (v.__filmFrom ?? 0);
            if (right(onScreen)) done(true); else next();
          });
        };
        next();
        timer = setTimeout(() => done(false), last ? 3000 : PRESENT_MS);
      })
      : null;
    held = null;
    if (exactPresentation) seekDone = false;
    // A seek to the same time may be skipped. A fixed retry step can also cross into the next picture.
    const requested = t + (missed?.by ?? 0);
    const target = tries === 1 ? requested : retryVideoTime(v, requested, tries - 1, limits, nudge);
    const destination = precise ? target + nudge - host.seekNudge : target;
    if (repair) {
      if (!repair(destination)) {
        clearTimeout(timer);
        if (handle) v.cancelVideoFrameCallback?.(handle);
        return false;
      }
    } else {
      v.currentTime = destination;
      if (owner) repair = (time) => !stale() && owner.retry(destination, time);
    }
    await sought(v, 10000);
    seekDone = true;
    held = heldAt(v);
    /* the frame it holds was presented before the seek was done, or was on screen already (a frame held a second,
       sought again inside it): nothing more comes, and it is the one */
    if (onScreen != null && (exactPresentation ? right(onScreen) : held != null && sameFrame(onScreen * 1e6, held * 1e6))) settle(true);
    let shown = presented ? await presented : true;
    clearTimeout(timer);
    if (handle) v.cancelVideoFrameCallback?.(handle);
    if (stale()) return false;
    // A long GOP can take longer to decode than the presentation timer. A callback
    // arriving before seeked cannot resolve the timed-out promise a second time.
    // Only this attempt's presentation may rescue it, never a previous try's.
    if (!shown && host?.reuseWakeFrame && !exactPresentation && !missed && v.paused
        && thisPresentation != null && held != null && sameFrame(thisPresentation * 1e6, held * 1e6)) {
      shown = presentedPacket(v, thisPresentation, requested, nudge);
    }
    if (shown || last) {
      if (!missed && shown) {
        missed = missedFrameEdge(v, t, frame, packet);
        if (missed) {
          tries--; // repeat this seek once with its measured correction
          continue;
        }
      }
      // Even mid-clip the compositor can retain the expired picture after the corrected one is reported.
      // Resubmit only after a measured packet expiry. The fallback has no limits, so it cannot recurse again.
      if (shown && missed?.expiredAt != null && limits) {
        const restored = await refreshHeldPresentation(v, t + missed.by, limits, repair);
        if (stale()) return false;
        if (restored === false) return showVideoAt(c, t, frame, packet);
      }
      // For a capture on the next compositor surface, count only this seek's confirmed decoded picture.
      if (host?.reuseWakeFrame && shown && thisPresentation != null && held != null
          && sameFrame(thisPresentation * 1e6, held * 1e6)) c.presentedAtDraw = draws;
      return shown;
    }
  }
}

/**
 * Resubmit the same decoded picture through the native video layer and return to the source clock requested by
 * its author. Only a paused Mac export may use this, after its caller has confirmed a presentation edge.
 * @param {HTMLVideoElement} v @param {number} requested @param {{from?: number, to?: number}} [limits]
 */
async function refreshHeldPresentation(v, requested, limits = {}, repair = null) {
  const win = v.ownerDocument.defaultView;
  if (!win?.filmHost?.pictureClock || !v.paused || v.seeking || v.readyState < 2) return null;
  const origin = v.__filmFrom ?? 0;
  const before = v.currentTime;
  if (!Number.isFinite(requested) || Math.abs(before - requested) > 2.1e-6) return null;
  let stamp, duration;
  try {
    const image = new win.VideoFrame(v);
    try { stamp = image.timestamp; duration = image.duration; } finally { image.close(); }
  } catch { return null; }
  if (!(duration > 0)) return null;
  const start = stamp / 1e6 + origin, end = (stamp + duration) / 1e6 + origin;
  // Never cross the physical picture or this clip's trim. Keep the host's one-microsecond seek nudge inside too.
  const lo = Math.max(start, limits.from ?? 0), hi = Math.min(end, limits.to ?? Infinity, v.duration + origin);
  if (!(requested >= lo - 1e-6 && requested < hi && hi - lo > 16e-6)) return null;
  const middle = (lo + hi) / 2;
  const alternate = Math.abs(middle - before) > (hi - lo) / 8 ? middle : lo + (hi - lo) / 4;
  const sameSource = v.currentSrc;
  const seek = (time) => new Promise((done) => {
    let timer;
    const finish = (complete) => {
      win.clearTimeout(timer);
      v.removeEventListener('seeked', landed);
      v.removeEventListener('error', failed);
      done(complete && !v.seeking && v.readyState >= 2 && v.currentSrc === sameSource);
    };
    const landed = () => finish(true);
    const failed = () => finish(false);
    timer = win.setTimeout(failed, 800);
    v.addEventListener('seeked', landed);
    v.addEventListener('error', failed);
    try {
      if (!repair) v.currentTime = time;
      else if (!repair(time)) failed();
    } catch { failed(); }
  });
  let advanced = false;
  try {
    advanced = await seek(alternate);
    if (advanced) {
      await frames(2);
      const inside = frameHeld(v);
      advanced = inside != null && sameFrame(inside, stamp);
    }
  } finally {
    if (v.currentSrc === sameSource) {
      await seek(requested);
      await frames(2);
    }
  }
  const returned = frameHeld(v);
  return advanced && !v.seeking && v.currentSrc === sameSource && Math.abs(v.currentTime - before) <= 2.1e-6
    && returned != null && sameFrame(returned, stamp);
}

/** Exact frames of video clips seen on screen, and ones never seen (a host tells a browser that shows no video by it). */
const videoSeen = { shown: 0, unshown: 0 };

/**
 * On Mac, Chromium can round the seek back by a microsecond and present the picture that ends at the requested time.
 * Correct only the reported shortfall when the decoded picture's own timestamp and duration confirm this boundary.
 * A long-held VFR picture spanning the requested time, or a moment before its end, needs no further seek.
 */
function missedFrameEdge(v, t, frameLength, packet) {
  if (!v.ownerDocument.defaultView.filmHost?.pictureClock) return null;
  const wanted = Math.round(t * 1e6);
  // Correct only an exact nominal frame request that still holds its immediately preceding physical packet.
  // Off-grid authored seeks, repeated pictures, and long VFR holds retain their original timestamps.
  if (packet && frameLength) {
    const index = Math.round((t - packet.first) / frameLength);
    const nominal = packet.first + index * frameLength;
    if (index > 0 && Math.abs(t - nominal) <= 0.5e-6) {
      const rounded = packet.first + Math.round(index * frameLength / packet.tick) * packet.tick;
      const before = packet.first + Math.round((index - 1) * frameLength / packet.tick) * packet.tick;
      const held = heldAt(v);
      if (rounded > t + 1e-6 && held != null && Math.abs(held - before) <= 1.5e-6) return { by: rounded - t, expiredAt: null };
    }
  }
  const short = wanted - Math.round(v.currentTime * 1e6);
  if (short < 1 || short > 2) return null;
  try {
    const frame = new v.ownerDocument.defaultView.VideoFrame(v);
    const expiredAt = frame.timestamp + Math.round((v.__filmFrom ?? 0) * 1e6);
    const end = frame.duration > 0 ? expiredAt + frame.duration : null;
    frame.close();
    // The frame timestamp and its duration were each rounded to a microsecond. Their sum can be one tick short.
    return end !== null && (end === wanted || end === wanted - 1) ? { by: short / 1e6, expiredAt } : null;
  } catch { return null; }
}

/** Two frame times (µs) that are one frame's: the frame callback says seconds, a frame read says whole microseconds. */
const sameFrame = (a, b) => Math.abs(a - b) < 1.5;

/** The time (µs) of the frame a video holds, null when it cannot be read (no frame yet, a file of another site). */
function frameHeld(v) {
  try {
    const frame = new (v.ownerDocument.defaultView.VideoFrame)(v);
    const at = frame.timestamp;
    frame.close();
    return at;
  } catch { return null; }
}

/**
 * The time (s, its source's, as a clip's video is sought) of the frame a video holds once sought: its decoder's frame
 * for where it is, presented or not. Null while it seeks, or when it cannot be read.
 */
function heldAt(v) {
  if (v.seeking || v.readyState < 2) return null;
  const at = frameHeld(v);
  return at == null ? null : at / 1e6 + (v.__filmFrom ?? 0);
}

/**
 * Whether a frame presented, at `m` (s, its source's), is the one a seek to `t` lands in. That frame starts at most a
 * frame before t (and the seek goes a millisecond in, see host.mjs): `frame`, how long the file's frames last on
 * average (as the host says), with a quarter frame to spare. Or it is the frame the video holds once sought (`held`,
 * see heldAt), however long before t that one began: footage whose frames do not all last alike, as a phone's screen
 * recording holds a still screen a second or more, has its frame for t far before t. Told by the average alone, that
 * frame was never taken for the one sought: every try ran out (five seconds a frame), and the export failed as one
 * whose browser shows no video.
 * @param {number} m @param {number} t @param {number} frame @param {number | null} held
 */
const landsIn = (m, t, frame, held) => (m <= t + 0.002 && t + 0.001 - m < frame * 1.25) || (held != null && sameFrame(m * 1e6, held * 1e6));

/** Whether an element is in the picture as its page is laid out now: displayed, visible, not clear through, in view. */
function inPicture(el) {
  if (typeof el.checkVisibility !== 'function' || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true })) return false;
  const box = el.getBoundingClientRect(), view = el.ownerDocument.defaultView;
  return box.width > 0 && box.height > 0 && box.right > 0 && box.bottom > 0 && box.left < view.innerWidth && box.top < view.innerHeight;
}

/** Follow the frames a page's video presents: `seen.at`, the time (µs) of the last one. Not one playing by itself. */
function followShown(v, seen) {
  if (seen.on) return;
  seen.on = true;
  const mine = ++seen.chain;
  const note = (_now, meta) => {
    if (!seen.on || seen.chain !== mine) return;
    if (!v.paused) { seen.on = false; seen.at = null; return; }
    seen.at = meta.mediaTime * 1e6;
    seen.handle = v.requestVideoFrameCallback(note);
  };
  seen.handle = v.requestVideoFrameCallback(note);
}
function unfollowShown(v, seen) {
  if (seen.on) { seen.on = false; v.cancelVideoFrameCallback?.(seen.handle); }
  seen.at = null;
}

/**
 * A video a page moved, until its new frame is on screen: decoded (`seeked`), then presented (the frame callback), each
 * with a time limit so a stalled video cannot hold the film. The frame callback comes only for a frame presented after
 * it was asked for, and Chromium often presents the sought frame a moment before it says `seeked`; a seek to where the
 * video already is presents nothing at all. Asked for once the seek was done, the callback then never came, and the
 * wait ran its whole second, every frame.
 *
 * So a video in the picture is followed from one exact frame to the next (`v.__filmShown`, kept by mediaShown), and
 * its seek done, the frame it holds is the one to see, told by its time (`steady`: it was in the picture as the last
 * frame was drawn, and nothing was drawn since): seen last already, there is nothing to wait for; else a frame
 * presented from then on counts when it is that one. Another frame is never taken for it.
 *
 * A video that was not in the picture (hidden, clear, out of view, its page off) is waited for as before, the callback
 * asked for once the seek is done: out of the picture a frame is said presented though none is drawn, and as the video
 * comes on the picture can keep the frame it had for a second or so (Chromium, see showVideoAt), so what was said
 * before proves nothing. Nor is such a video followed: the browser is left to present its frames as it did. Where the
 * frame held cannot be read, the first frame presented once the seek is done counts, as it always did.
 */
/** How long a video has to have been in the picture before the frame it was seen at is taken as shown (videoShown). */
const SHOWN_SETTLE_MS = 1000;
function videoShown(v, limit, steady) {
  return new Promise((resolve) => {
    const callback = typeof v.requestVideoFrameCallback === 'function';
    let seen = v.__filmShown;
    if (callback && !seen) {
      seen = v.__filmShown = { at: null, steady: false, on: false, chain: 0, handle: 0, since: null };
      /* another file in the element: what was seen says nothing of it */
      v.addEventListener('emptied', () => { seen.at = null; });
    }
    steady = Boolean(steady && seen?.steady);
    const timers = [];
    let over = false;
    const done = () => {
      if (over) return;
      over = true;
      for (const timer of timers) clearTimeout(timer);
      v.removeEventListener('seeked', sought);
      v.removeEventListener('loadeddata', sought);
      resolve();
    };
    function sought() {
      /* a file with no picture presents no frame: none is waited for */
      if (!callback || noPicture(v)) { done(); return; }
      /* still seeking (the file's first data came before its seek landed), or playing by itself: there is no one
         frame it ends on */
      const want = v.paused && !v.seeking && v.readyState >= 2 ? frameHeld(v) : null;
      /* seen last already, by a video that has been in the picture a while: one that has just come on can keep the
         frame it had for a second or so though its new one is said presented (see above), and the frame after the one
         it came on at, asked to hold the same picture, would be taken in that second. Until then it is waited for as
         before */
      if (steady && seen.since != null && realNow() - seen.since >= SHOWN_SETTLE_MS && want != null && seen.at != null && sameFrame(seen.at, want)) { done(); return; }
      const next = () => v.requestVideoFrameCallback((_now, meta) => {
        if (over) return;
        if (want == null || sameFrame(meta.mediaTime * 1e6, want)) done(); else next();
      });
      next();
      timers.push(setTimeout(done, 1000));
    }
    v.addEventListener('seeked', sought, { once: true });
    v.addEventListener('loadeddata', sought, { once: true });
    timers.push(setTimeout(done, limit));
  });
}

// Completing an author's seek can precede the first visible compositor surface for that video.
const previousPageVideo = new WeakMap();
function rememberPageVideo(v) {
  if (!window.filmHost?.pendingPageReveals || !v.paused || !v.videoWidth) return;
  const visible = inPicture(v), before = previousPageVideo.get(v);
  previousPageVideo.set(v, { visible, time: v.currentTime });
  if (visible && before && !before.visible && Math.abs(before.time - v.currentTime) > SAME_TIME) {
    window.filmHost.pendingPageReveals.add(v);
  }
}
window.__filmRefreshPageReveals = async () => {
  const videos = Array.from(window.filmHost?.unobservedPageReveals ?? []);
  window.filmHost?.pendingPageReveals?.clear();
  const updated = await Promise.all(videos.map(v => {
    const win = v.ownerDocument.defaultView;
    return refreshHeldPresentation(v, v.currentTime - (win.filmHost?.seekNudge ?? 0));
  }));
  return updated.some(Boolean);
};

/**
 * Every video a page moved in its frame, until its new frame is on screen (SPEC §4: a host waits for pending seeks).
 * A page's own footage is as exact as a video clip's. `steady`: the page was in the picture as the last frame was
 * drawn (see videoShown). Whether any of its videos is followed.
 */
async function mediaShown(page, steady) {
  const began = realNow();
  const videos = [...page.querySelectorAll('video')];
  /* one with no file to load (a film in the film keeps its clips' videos empty until the playhead comes near, see
     rest) has nothing coming: waited for, it held every frame of a timeline played as a clip its whole ten seconds,
     and an export of a few minutes ran for hours (a user, 2026-12-07) */
  const waited = videos.filter((v) => v.seeking || (v.readyState < 2 && v.networkState !== v.NETWORK_EMPTY && v.networkState !== v.NETWORK_NO_SOURCE));
  await Promise.all(waited.map((v) => videoShown(v, 10000, steady)));
  /* the frame is drawn: a video in the picture now is followed until the next frame, and shows the frame it was waited
     for; one out of the picture is not followed */
  let followed = false;
  for (const v of videos) {
    rememberPageVideo(v);
    const seen = v.__filmShown;
    if (!seen) continue;
    followed = true;
    seen.steady = v.paused && inPicture(v);
    if (!seen.steady) { seen.since = null; unfollowShown(v, seen); continue; }
    /* when it came into the picture, by the real clock: no later than this frame's wait began (videoShown trusts what
       it saw only a while after) */
    seen.since ??= began;
    if (waited.includes(v) && !v.seeking && v.readyState >= 2) seen.at = frameHeld(v);
    followShown(v, seen);
  }
  return followed;
}

/*
 * While the film plays, a video plays by itself instead of being sought frame by frame (a seek decodes from the last
 * key frame: on a long one each frame costs more, and playback stutters). It is kept on the film's clock by its pace,
 * never by seeking while it is near: further off than ROLL_STEER (two frames running) it plays ROLL_NUDGE faster or
 * slower until it is back within ROLL_SETTLE, and only further off than ROLL_SEEK is it sought. The host says the film
 * plays (watch's `play`); a still moment or a scrub seeks (see glance). A video about to come on is cued at its first
 * frame. Near a trimmed end the timeline requests the last frames directly, so drift cannot show removed footage.
 * When the film stops, every video stops; a frame asked of window.film (an export's) is always exact.
 */
const ROLL_SEEK = 0.5;    // s: a playing video further off the film's clock than this is sought again
const ROLL_STEER = 0.04;  // s: further off than this, two frames running, its pace is nudged
const ROLL_SETTLE = 0.01; // s: back within this, it plays at its own pace again
const ROLL_NUDGE = 0.03;  // how much faster or slower a nudged video plays
const CUE_AHEAD = 1.5;    // s: how long before its clip starts a video is sought, ready
const START_LAG = 0.08;   // s: how long play() takes to get a video going
const CUT_GUARD = 0.1;    // real s: time for the last few preview draws before continuous playback could cross an out point
function disarmTrim(c) {
  if (!c.trimTimer) return;
  clearTimeout(c.trimTimer);
  c.trimTimer=0;
}
// Keep the full guard even after fast draws. The next draw can arrive
// after the cut. Only a known final packet lets us avoid a decoder flush
// by scheduling a pause inside the last in-range picture.
function finishRolling(c, edge, want, pace) {
  const v=c.el;
  if (v.paused || v.seeking || v.readyState<2 || pace<.5 || pace>1.5 ||
      Math.abs(v.currentTime-want)>.08 || document.hidden) return false;
  const last=lastPicture(c,edge);
  if (last==null || v.currentTime>=edge) return false;
  const delay=(edge-v.currentTime)/pace*1000-9;
  if (delay<=0) return false;
  disarmTrim(c);
  c.trimTimer=setTimeout(()=>{
    c.trimTimer=0;
    if (!v.paused && !v.seeking) {
      v.pause();
      // The timer can land on a later picture than the last playback draw.
      const held = heldAt(v);
      if (held != null && held > want && held < edge) c.lastWant = held;
    }
  },delay);
  c.lastWant=want;
  return true;
}
// Some timelines use an audio-only MP4 as a music bed. Metadata on its
// muted video element reports no native raster. Audio has its own clock,
// so it must not delay the picture or flush the decoder on each drag.
function soundOnly(v) {
  return v.muted && !v.error && v.readyState >= 2 && v.videoWidth === 0 && v.videoHeight === 0;
}
/** Keep a playing video at `want` as the film plays at `rate`: its pace nudged when it drifts, sought when far off. `own`: its speed now. */
function roll(c, want, rate, own = c.span.speed ?? 1) {
  const v = c.el;
  notePlayback(c);
  const speed = own * rate;
  /* a clip × viewer rate the browser does not play (faster than 16×, slower than 1/16×): the film is followed by
     seeking, as when autoplay is refused */
  if (!mediaPlays(speed)) {
    if (!v.paused) v.pause();
    c.steer = 0; c.off = 0;
    step(c, want);
    return;
  }
  const drift = v.currentTime - want;
  const hdr = v.hasAttribute('data-film-hlg');
  if (!v.seeking && (Math.abs(drift) > ROLL_SEEK || v.ended)) { v.currentTime = want; c.steer = 0; c.off = 0; }
  else if (Math.abs(drift) > (hdr ? .025 : ROLL_STEER)) { c.off = (c.off ?? 0) + 1; if (c.off >= 2) c.steer = drift > 0 ? -1 : 1; }
  else { c.off = 0; if (Math.abs(drift) < ROLL_SETTLE) c.steer = 0; }
  /* the pace is written only when it changes (each write is work for the media pipeline), and nudged within those
     rates: a 16× clip a little behind would ask the browser for 16.48×, and it throws */
  // Catch up after a cold handoff without nudging every camera for
  // sub-frame jitter during steady playback.
  // Along a speed curve the pace is always a little late: the further off, the more it is made up for.
  const nudge = c.span.clock ? Math.min(.25, ROLL_NUDGE + Math.abs(drift)) : hdr && drift < -.022 ? (drift < -.12 ? .24 : .08) : ROLL_NUDGE;
  const pace = Math.max(MEDIA_RATE_MIN, Math.min(MEDIA_RATE_MAX, speed * (1 + (c.steer ?? 0) * nudge)));
  /* along a speed curve it is another at every frame: written as it has changed by a hundredth, the drift made up for as any */
  if (Math.abs(v.playbackRate - pace) > (c.span.clock ? pace / 100 : 1e-4)) v.playbackRate = pace;
  if (v.paused) v.play().catch((e) => { if (e?.name === 'NotAllowedError') c.held = true; });
  c.lastWant = want;
}
/**
 * A video the browser will not play here (an embedding app's autoplay rules): while the film plays it is stepped
 * instead, each frame sought without waiting for it, so the picture still moves. It is tried again after a pause.
 */
function step(c, want) {
  const v = c.el;
  c.lastWant = want;
  if (!v.seeking && Math.abs(v.currentTime - want) > 1 / 30) v.currentTime = want;
}
/*
 * A player sought right before a key frame that opens a group of pictures (HEVC), or to the first few from it on, has a
 * group more to decode (openfilm/kernel/open-gop). A still moment takes that time, as it shows its own picture. A drag
 * takes it once the last picture has stood a moment (UNHURRIED_MS), and as it hurries on while it goes by less than half
 * that stretch at a time. Faster, it is given the first picture after the stretch, which a player has as soon as any
 * other, until it is past it: no slower there than elsewhere, and never a step back. Where it rests, the moment is drawn
 * again, exactly (see watch). A film or a page in the film, drawn a still moment at a time whoever watches, is told that
 * a drag hurries over it (`filmHost.passing`), and says whether it showed another picture (`filmHost.standsIn`).
 */
const UNHURRIED_MS = 50;
/** How long a seek under way may take to arrive before the next moment of a key held down is sought. */
const ARRIVE_MS = 120;
// Replacing every outstanding UHD seek on key repeat can starve the
// decoder indefinitely. Use the loaded video's dimensions so a light
// proxy of a 4K original still seeks immediately.
const waitForStep = (v, seeks = false) => v.seeking && (seeks || v.videoWidth * v.videoHeight >= 3840 * 2160);
/** What the host of an editor's preview says of seeking the video `href` (folder-server.mjs): where it is slow, or null for nowhere. */
async function askSeeks(href, signal) {
  if (EXACT_HOST || !window.filmHost?.studioPreview || new URL(href, location.href).origin !== location.origin) return null;
  try {
    const r = await fetch(href, { headers: { 'x-openfilm-ask': 'seeks' }, cache: 'no-store', signal });
    if (r.ok && r.headers.get('content-type')?.startsWith('application/json')) return await r.json();
    void r.body?.cancel();
  } catch { /* its file let go, or not to be had: its player says so itself */ }
  return null;
}
/**
 * Where a video that a drag hurries over at `want` is sought, last sought as asked at `last`; `seeks` is what the host
 * says of it (askSeeks), and it plays its file from the second `from` and shows it up to `end`.
 */
function passedOver(seeks, want, last, end = Infinity, from = 0) {
  if (!seeks) return want;
  const { each, slow } = seeks, at = want - from + (window.filmHost?.seekNudge ?? 0);
  let lo = 0, hi = slow.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (slow[mid][1] <= at) lo = mid + 1; else hi = mid; }
  const [a, z] = slow[lo] ?? [Infinity, Infinity];
  if (at < a - SAME_TIME || Math.abs(want - last) <= (z - a) / 2 + SAME_TIME) return want;
  /* inside that picture, for each moment at a place of its own: a seek to where a player is shows nothing new, and who
     waits to see it would wait in vain */
  const to = z + from + each * (1 + (at - a) / (z - a)) / 4;
  return to < end ? to : want;
}
/** Where a clip's video is sought for its source second `want`; `passing`: a drag hurries over it. */
function seekFor(c, want, passing) {
  /* a seek still under way gives way to this one, its picture never seen; a film in the film lets it arrive first */
  const last = c.el.seeking && !INSIDE ? NaN : c.soughtAt;
  const to = passing ? passedOver(c.seeks, want, last, c.span.to, c.el.__filmFrom) : want;
  c.standsIn = to !== want;
  if (c.standsIn) window.filmHost.standsIn = true;
  else c.soughtAt = want;
  return to;
}
/** Reverse playback and a forward clip's trimmed end both require explicit frame seeks. */
function playClip(c, t, play) {
  const v = c.el;
  c.rested = undefined;
  const { to, length } = c.span;
  const local = Math.min(Math.max(0, play.now - c.at), length);
  const want = sourceAt(c.span, local, c.row);
  const speed = speedAt(c.span, local, c.row.reverse);
  const pace = v.paused ? speed * play.rate : Math.max(v.playbackRate, speed * play.rate);
  const edge = c.span.lastSeek ?? to;
  const atTrim = (to < c.native || c.span.lastSeek != null) && Math.max(v.currentTime, want) + CUT_GUARD * pace >= edge;
  // Compare consecutive film times. The playback clock trails the requested
  // picture, and even a one-frame jump back can be the start of a loop.
  const forward = !c.row.reverse && c.lastPlayT != null && t >= c.lastPlayT;
  c.lastPlayT = t;
  if (atTrim && forward && finishRolling(c, edge, want, pace)) return;
  disarmTrim(c);
  if (c.row.reverse || atTrim) {
    const rolling = !v.paused;
    if (rolling) v.pause();
    c.steer = c.off = 0;
    let frame = cutFrame(c, t);
    if (forward) {
      // The decoder may be a couple of frames ahead when we stop it. Keep
      // that picture through the trim guard until the timeline catches up.
      // A late presentation callback alone is less reliable after a loop.
      const held = rolling ? heldAt(v) : c.lastWant;
      const shown = held ?? (rolling && !v.seeking ? c.presented : null);
      const lead = held == null ? ROLL_STEER : Math.max(ROLL_STEER, Math.min(ROLL_SEEK, CUT_GUARD * pace));
      if (shown != null && frame < shown && shown - frame <= lead + SAME_TIME) {
        frame = Math.max(frame, Math.min(shown, edge - SEEK_IN - SAME_TIME));
      }
    }
    c.lastWant = frame;
    if (!v.seeking && !landed(v, frame) && previewPacket(c, frame) == null) v.currentTime = frame;
  } else if (c.held) step(c, want);
  else roll(c, want, play.rate, speed);
}

/** A seek adds SEEK_IN in the host; leave room for it before the exclusive out point. */
const cutFrame = (c, t) => Math.max(c.span.from, Math.min(pictureSourceAt(c, t), c.span.to - SEEK_IN - SAME_TIME));
/**
 * A slow drag or a reverse clip can ask for one source picture many times. Reuse only a paused decoder's own
 * timestamp and duration, never an average frame rate. Skip the metadata probe for large jumps. A nominal frame
 * on a rounded packet boundary still needs the Mac seek correction. No pixel readback is requested.
 */
function previewPacket(c, want) {
  const v = c.el;
  if (!c.awake || !v.paused || v.seeking || v.readyState < 2 || v.error || v.ended || Math.abs(v.currentTime - want) > 0.1) return null;
  const host = v.ownerDocument.defaultView.filmHost;
  const start = packetAt(v, want, host?.seekNudge ?? 0);
  if (start != null && host?.pictureClock) {
    const path = url(c.row.src).pathname;
    const packet = packetClocks.get(path);
    if (packet && missedFrameEdge(v, want, frameKnown.get(path), packet)) return null;
  }
  return start;
}
/**
 * A video on screen while a person looks at one moment or scrubs: sought, and waited for until its frame is decoded
 * (not until the compositor shows it: a seek within the frame on screen shows nothing new, and that wait would only
 * run out). The editor asks for the next moment once this one is drawn, so a scrub goes as fast as the decoder; the
 * frame on screen is then made sure of while the person stays there (onScreen).
 */
function glance(c, want, scrub = false) {
  // The original element may be parked when pre-opening a page or
  // switching to an effect which reads the player's pixels.
  leavePreview(c);
  /* asked again for the moment it is being sought to (a seek's pages still opening while its videos are sought, see
     prepareSeekPages; the same moment drawn again): the one seek answers both, unless another moment was asked for in
     between, which that seek gives way to */
  if (c.glancing?.want === want && c.lastWant === want) return c.glancing.done;
  /* Do not mark a reused picture as a seek: a concurrent committed watch of the same instant must still position
     currentTime. The rest of drawClip (animation, effects and grade) runs at the newly requested time either way. */
  if (scrub && !c.glancing && !landed(c.el, want)) {
    const start = previewPacket(c, want);
    if (start != null) {
      c.lastWant = want;
      if (!videoEffectsOn(c) && (c.presented == null || !sameFrame(start, c.presented * 1e6))) void onScreen(c, want);
      return Promise.resolve(true);
    }
  }
  const done = glanceOnce(c, want);
  const mine = c.glancing = { want, done };
  const clear = () => { if (c.glancing === mine) c.glancing = null; };
  void done.then(clear, clear);
  return done;
}
/** How far into the frame it names a host's seek goes (host.mjs SEEK_INSIDE_FRAME): a video sought to t reads t + this. */
const SEEK_IN = 0.001;
/** Whether a video is where a seek to `want` puts it, as its currentTime reads once sought. */
const landed = (v, want) => { const d = v.currentTime - want; return Math.abs(d) < SAME_TIME || Math.abs(d - SEEK_IN) < SAME_TIME; };
/**
 * Where to seek a video whose clock stands at `want` already, but which holds another picture: as it plays, each picture
 * is chosen for the screen's next refresh, so a film stopped right where its player was showed the picture after, and
 * went on showing it. Two microseconds beside `want`, in the same picture: a paused video sought to the very time it
 * stands at is left as it is (Chromium). Null when the picture is the one of `want`, or cannot be read.
 */
function besideHeld(v, want) {
  if (v.seeking || v.readyState < 2) return null;
  try {
    const frame = new VideoFrame(v);
    try {
      const at = (want + (window.filmHost?.seekNudge ?? 0)) * 1e6, start = frame.timestamp + (v.__filmFrom ?? 0) * 1e6;
      if (start > at + 1.5) return want + (start - at > 5 ? 2e-6 : -2e-6);
      return frame.duration > 0 && start + frame.duration < at - 1.5 ? want + 2e-6 : null;
    } finally { frame.close(); }
  } catch { return null; }
}
async function glanceOnce(c, want) {
  const v = c.el;
  if (!v.paused) v.pause();
  c.lastWant = want;
  const awake = wake(c);
  const signal = c.wakeAbort.signal;
  /* its file still loading: sought once it is, unless another moment was asked for meanwhile. Sought even when it
     loaded right there (its first second): a paused video's first frame may not be painted by itself (one loaded
     while its page was hidden or transparent, as Studio's preview loading behind the picture), and the picture
     stayed black until the playhead moved */
  let justLoaded = false;
  if (v.readyState < 2) {
    await awake;
    if (signal.aborted || c.lastWant !== want) return false;
    justLoaded = true;
  }
  follow(c);
  if (v.error) return true;
  /* loaded at this very frame (see wake): it came with the file, and is not sought again. Its being on screen is made
     sure of sooner than a sought frame's (a first frame loaded while its page was hidden or transparent, as Studio's
     preview loading behind the picture, may not be painted by itself: sought then, it is); which takes knowing how
     long its frames last (onScreen), so a video the host has not said that of yet is sought as before */
  const path = url(c.row.src).pathname;
  const packet = packetClocks.get(path);
  if (!packet && justLoaded && c.wokeAt === want && want > 0 && landed(v, want) && !v.seeking &&
      (frameKnown.get(path) > 0 || previewPacket(c, want) != null)) {
    if (!videoEffectsOn(c)) void onScreen(c, want, LOADED_PRESENT_MS);
    return true;
  }
  /* asked for again at rest, it holds what its own seek gave */
  const beside = !justLoaded && landed(v, want) && c.rested !== want ? besideHeld(v, want) : null;
  c.rested = want;
  if (!justLoaded && landed(v, want) && beside == null) {
    if (!packet && !v.seeking && v.readyState >= 2) return true;
  } else v.currentTime = beside ?? want;
  const decoded = await sought(v, undefined, signal);
  if (!decoded || signal.aborted || c.lastWant !== want) return false;
  // A still editor seek can land on the previous packet even after seeked.
  // Use the same measured boundary as export and abandon superseded seeks.
  if (packet && !v.error) {
    const missed = missedFrameEdge(v, want, frameKnown.get(path), packet);
    if (missed && missed.expiredAt === null) {
      v.currentTime = want + missed.by;
      if (!await sought(v, undefined, signal) || signal.aborted || c.lastWant !== want) return false;
    }
  }
  if (!v.error && !videoEffectsOn(c)) void onScreen(c, want);
  return true;
}

/** A seek done: its frame decoded (`seeked`, or the file's first data), or after a time limit. */
const sought = (v, wait = 3000, signal) => new Promise((done) => {
  const ready = () => !signal?.aborted && Boolean(v.error || (!v.seeking && v.readyState >= 2));
  if (signal?.aborted || ready()) { done(ready()); return; }
  const finish = () => {
    clearTimeout(timer);
    v.removeEventListener('seeked', onReady);
    v.removeEventListener('loadeddata', onReady);
    v.removeEventListener('canplay', onReady);
    v.removeEventListener('error', finish);
    signal?.removeEventListener('abort', finish);
    done(ready());
  };
  const onReady = () => { if (ready()) finish(); };
  const timer = setTimeout(finish, wait);
  v.addEventListener('seeked', onReady);
  v.addEventListener('loadeddata', onReady);
  v.addEventListener('canplay', onReady);
  v.addEventListener('error', finish);
  signal?.addEventListener('abort', finish, { once: true });
});

/**
 * Follow the frames a clip's video puts on screen (its frame callback): `c.presented`, the last one's time. `c.pictured`:
 * whether it has shown one since it came into sight, or came with one it held already (see drawClip).
 */
function follow(c) {
  const v = c.el;
  if (c.following || typeof v.requestVideoFrameCallback !== 'function') return;
  c.following = true;
  const note = (/** @type {number} */ _now, /** @type {{ mediaTime: number }} */ meta) => {
    c.presented = meta.mediaTime + (v.__filmFrom ?? 0);
    if (c.seen) c.pictured = true;
    c.onPresented?.();
    v.requestVideoFrameCallback(note);
  };
  v.requestVideoFrameCallback(note);
}

/**
 * A still moment's frame made sure of on screen while the person stays there: a frame decoded may never be presented
 * (Chromium, see showVideoAt), and the picture keeps an older one, frames behind what an export draws at the same t.
 * Not on screen in a moment, it is sought again, half a millisecond on (the same frame), a few times. A scrub that
 * asks for another moment, or the film playing, leaves it; so does a video whose frames' length the host cannot say.
 */
async function onScreen(c, want, first = PRESENT_MS) {
  const v = c.el;
  const signal = c.wakeAbort?.signal;
  const frame = await frameOf(c);
  if (!frame || !c.following) return;
  /* the frame a seek to want lands in, as showVideoAt tells it: the one on screen already, when the video holds it */
  const right = () => c.presented != null && landsIn(c.presented, want, frame, heldAt(v));
  const still = () => !signal?.aborted && c.lastWant === want && v.paused && !v.seeking;
  for (let tries = 1; ; tries++) {
    if (!still() || right()) return;
    // A drag can visit one picture many times before it is presented. Keep only its latest retry timer.
    c.onPresented?.(true);
    const shown = await new Promise((done) => {
      const finish = (ok) => { clearTimeout(timer); c.onPresented = undefined; done(ok); };
      const timer = setTimeout(() => finish(false), tries === 1 ? first : PRESENT_MS);
      c.onPresented = (cancel = false) => { if (cancel || right()) finish(true); };
    });
    if (shown || tries >= SEEK_TRIES || !still()) return;
    v.currentTime = retryVideoTime(v, want, tries, c.span, v.ownerDocument.defaultView.filmHost?.seekNudge ?? 0);
    await sought(v, undefined, signal);
  }
}
/** Cue the first displayed frame. An untrimmed forward clip can begin early to cover play() startup. */
function getReady(c, lead, rate) {
  const v = c.el;
  const cue = sourceAt(c.span, 0, c.row);
  if (c.cued !== cue || c.lastWant !== cue) {
    if (!v.paused) v.pause();
    /* A warm-up can have loaded the file at its cue. A jump can also land there later: keep the decoded
       picture only when its own timestamps and the media clock both agree with the cue. */
    const ready = c.wokeAt === cue ? v.readyState < 2 || landed(v, cue) : landed(v, cue) && previewPacket(c, cue) != null;
    if (!ready) v.currentTime = cue;
    c.cued = c.lastWant = cue;
  }
  const pace = speedAt(c.span, 0, c.row.reverse) * rate;
  const trimmed = c.row.reverse || cue > 0 || c.span.to < c.native;
  if (!trimmed && lead < START_LAG * rate && mediaPlays(pace) && v.paused && !v.seeking && !c.held) {
    v.playbackRate = pace;
    v.play().catch((e) => { if (e?.name === 'NotAllowedError') c.held = true; });
  }
}
function stopRolling() {
  for (const c of videoClips) {
    if (!c.awake) continue;
    disarmTrim(c);
    c.lastPlayT = undefined;
    if (!c.el.paused) c.el.pause();
    c.steer = 0; c.off = 0;
  }
  stopPageFootage();
}

/*
 * A page's own footage while the film plays. A page draws a video by setting its currentTime to the frame it wants and
 * waiting for that frame (SPEC §4): exact, as an export needs, but while the film plays each of those seeks decodes
 * from the last key frame, and a page showing a few videos plays them at a few frames a second. So while the film
 * plays, a video whose wanted times move on at a steady pace is played instead, at that pace, and kept on them as the
 * film's own videos are (see roll); the page is told each seek landed at once (currentTime reads what it asked, and
 * nothing is seeking). A jump, a held frame or a reverse is sought as asked, and when the film stops each such video
 * is sought exactly where its page last asked, so a still frame is as exact as ever. The page changes nothing.
 */
/** the film playing (`rate`, `now` as in draw's `play`) at the frame being drawn (`t`), or null */
let footagePlay = null;
/** which frame a person watching is being drawn (counted), or 0 for an exact one (an export's) */
let footageFrame = 0;
let footageFrames = 0;
/** each page video asked for a time while a person watches: where, at which frame and film second it was asked last,
    its pace, whether it plays by itself */
const footage = new WeakMap();
/** the page videos playing by themselves now */
const footageRolling = new Set();
const FOOTAGE_IDLE = 0.6; // film s: a playing page video not asked for this long is stopped (its page went off)

/** A task soon (a seek's events come as tasks, after whatever the page does next in its own turn). */
const soon = (() => {
  const channel = new MessageChannel();
  const queue = [];
  channel.port1.onmessage = () => queue.shift()?.();
  return (fn) => { queue.push(fn); channel.port2.postMessage(0); };
})();
/** `seeked`s said for a seek not made, a frame: a page asking again for a frame it gave up on is not answered on and on */
const SAID_MOST = 2;

/** Take over the time a page's videos are asked for (once a page): see above. */
function steerFootage(win) {
  const proto = win.HTMLMediaElement?.prototype;
  if (!proto || Object.hasOwn(proto, '__filmFootage')) return;
  const own = Object.getOwnPropertyDescriptor(proto, 'currentTime');
  Object.defineProperty(proto, '__filmFootage', { value: true });
  // In a paused preview a nested timeline draws an exact frame. A correction to a measured packet edge
  // belongs to the current seek, unlike a page asking for an old time. Keep the original request as the
  // playback anchor. Revoke the correction when the parent advances or the source changes.
  Object.defineProperty(proto, retryPausedFrame, { value() {
    if (!footageFrame || footagePlay || !this.paused) return null;
    const frame = footageFrame, from = this.__filmFrom ?? 0, src = this.currentSrc;
    const current = () => frame === footageFrame && !footagePlay && this.paused && this.isConnected &&
      this.currentSrc === src && (this.__filmFrom ?? 0) === from;
    return {
      current,
      retry: (first, time) => {
        const f = footage.get(this);
        if (!current() || f?.seq !== frame || f.rolling || f.want !== Math.max(0, first - from)) return false;
        own.set.call(this, Math.max(0, time - from));
        return true;
      },
    };
  } });
  Object.defineProperty(proto, 'currentTime', {
    configurable: true, enumerable: true,
    get() { const f = footage.get(this); return f?.rolling ? f.want : own.get.call(this); },
    set(value) {
      const how = footageAsked(this, Number(value), own, win);
      if (how === 'seek') { own.set.call(this, footagePassed(this, Number(value), win)); return; }
      if (how === 'drop') return;
      /* the page waits for its seek as for any (SPEC §4): it lands at once, said as a seek is */
      const f = footage.get(this);
      if (f.said.seq !== f.seq) f.said = { seq: f.seq, n: 0 };
      if (++f.said.n > SAID_MOST) return;
      soon(() => this.dispatchEvent(new win.Event('seeked')));
    },
  });
}

/** Where a page's video asked for at `want` is sought: there, or where it is quicker as a drag hurries over it (see passedOver). */
function footagePassed(v, want, win) {
  const f = footageFrame ? footage.get(v) : null, src = v.currentSrc;
  /* a film in the film does it for its own (see seekFor) */
  if (!f || win.__filmEditor) return want;
  if (f.src !== src) {
    f.src = src;
    f.seeks = null;
    if (src) void askSeeks(src).then((seeks) => { if (f.src === src) f.seeks = seeks; });
  }
  /* asked twice in a frame, the page makes sure of its picture */
  const to = win.filmHost?.passing && f.passed !== f.seq ? passedOver(f.seeks, want, v.seeking ? NaN : f.soughtAt) : want;
  f.passed = f.seq;
  if (to !== want) win.filmHost.standsIn = true;
  else f.soughtAt = want;
  return to;
}

/**
 * The seeks under way of a page's videos arrive before the page is asked for the next frame, where the host says that
 * seeking them can take a while (see passedOver). What the page asks for as they do, it asks for the frame before: that
 * must not pass for the next frame's. False once `stale` says that a later one has been asked for.
 */
async function footageArrives(win, stale) {
  const frame = footageFrame, under = [...win.document.querySelectorAll('video')].filter((v) => {
    const f = footage.get(v);
    return f && waitForStep(v, f.seeks);
  });
  if (!under.length) return true;
  for (const v of under) footage.get(v).seq = frame;
  await Promise.all(under.map((v) => sought(v, ARRIVE_MS)));
  for (const v of under) if (footage.get(v).seq === frame) footage.get(v).seq = 0;
  return !stale();
}

/**
 * A page asks for its video `v` at `want` (media seconds): 'seek' to seek as asked; 'play' when it plays on there by
 * itself (the page is told its seek landed); 'drop' for an ask of a frame given up on (see below), neither sought nor
 * answered. `own`: the page's own currentTime, before this one took it over.
 */
function footageAsked(v, want, own, win) {
  const play = footagePlay;
  const frame = footageFrame;
  const f = footage.get(v);
  if (!frame || !(v instanceof win.HTMLVideoElement) || !Number.isFinite(want)) { footageStop(v, false); return 'seek'; }
  if (!f) { footage.set(v, { own, want, t: play?.t ?? null, seq: frame, pace: null, rolling: false, steer: 0, off: 0, said: { seq: null, n: 0 } }); return 'seek'; }
  if (f.seq === frame) {
    /* asked again within the same frame for the same time: the page making sure */
    if (Math.abs(want - f.want) < 1e-6) return f.rolling ? 'play' : 'seek';
    /* for another time, once this frame asked: an earlier frame's wait, left when the host gave up on that frame
       (a slow seek while playing or scrubbing), asking for that frame's time when a seek of this one lands. Sought,
       it would undo this frame's, which would ask again, and so on: the first ask of a frame stands */
    return 'drop';
  }
  f.seq = frame;
  /* a later frame, still: sought as asked */
  if (!play) { f.want = want; f.t = null; f.pace = null; return 'seek'; }
  /* playing: how far on the film went since the last ask, and the video with it */
  const dt = f.t == null ? 0 : play.t - f.t;
  const pace = dt > 0 ? (want - f.want) / dt : 0;
  /* moving on at a pace a video can play at, the same as the frame before: it plays (or plays on) at that pace. A gap
     between asks is a jump, unless it went on playing meanwhile (under a render, see playRenders) */
  const steady = pace > 0.0625 && pace < 16 && (dt < 0.5 || f.rolling) && f.pace != null && Math.abs(pace - f.pace) <= 0.02 * f.pace;
  f.t = play.t;
  f.pace = pace;
  if (!steady || v.readyState < 2) { footageStop(v, false); f.want = want; return 'seek'; }
  f.want = want;
  /* where it should be this moment: the frame asked is the one on its way to the screen, a moment from now */
  const expected = Math.max(0, want - pace * (play.t - play.now));
  const drift = own.get.call(v) - expected;
  if (!f.rolling) {
    own.set.call(v, expected);
    f.rolling = true;
    f.steer = 0; f.off = 0;
    footageRolling.add(v);
  } else if (Math.abs(drift) > ROLL_SEEK || v.ended) {
    own.set.call(v, expected);
    f.steer = 0; f.off = 0;
  } else if (Math.abs(drift) > ROLL_STEER) { f.off += 1; if (f.off >= 2) f.steer = drift > 0 ? -1 : 1; }
  else { f.off = 0; if (Math.abs(drift) < ROLL_SETTLE) f.steer = 0; }
  const rate = pace * play.rate * (1 + f.steer * ROLL_NUDGE);
  if (Math.abs(v.playbackRate - rate) > 1e-4) v.playbackRate = rate;
  /* a page has no sound (SPEC: every sound is a clip): never heard */
  v.muted = true;
  if (v.paused) v.play().catch(() => footageStop(v));
  return 'play';
}

/**
 * A page video that played by itself stops, sought exactly to where its page last asked (not with `seek` false: the
 * page is seeking it itself now).
 */
function footageStop(v, seek = true) {
  const f = footage.get(v);
  if (!f?.rolling) return;
  f.rolling = false;
  f.pace = null;
  footageRolling.delete(v);
  if (!v.paused) v.pause();
  if (seek) f.own.set.call(v, f.want);
}

/** The film stopped: every page video playing by itself stops where it was asked last. */
function stopPageFootage() {
  footagePlay = null;
  for (const v of [...footageRolling]) footageStop(v);
}

/** While playing: a page video no frame asked for lately (its page went off, or stopped showing it) stops. */
function idleFootage(t) {
  for (const v of [...footageRolling]) if (t - footage.get(v).t > FOOTAGE_IDLE) footageStop(v);
}

/*
 * Renders: stretches of the film an editor had rendered into a video because they played late (Studio's preview
 * renders), given as `{ a, b, src }`. While the film plays through one, its video plays above everything, kept on the
 * film's clock as a video clip is; the clips under it are drawn only a few times a second, out of sight, and every
 * frame again just before it ends, so they are on screen as it ends. A still seek can show a decoded cached frame
 * until the live picture is ready. A film exported or looked at has none.
 */
const renders = [];
const RENDER_HANDOVER = 0.5; // s: how long before a render ends the clips under it are drawn every frame again
const EFFECT_HANDOVER = 0.15; // lightweight effects need only a few frames; adjacent ready renders need none
const RENDER_WARM = 0.25;    // s: before that, they are drawn this often, out of sight (see draw)
// A decoded, opaque preview can cover several full-resolution moving layers.
// Keep their players mounted and warm the sources before the preview ends.
const coveredPlayers = new WeakSet();
function pauseCoveredPlayer(c, play) {
  const r = renderOn, v = c.el;
  // Stagger multi-track seeks by one warm-up draw. Resuming several UHD
  // decoders on the same vsync can otherwise stall the foreground player.
  const lead = RENDER_HANDOVER + RENDER_WARM * (1 + c.ti % 3);
  if (!r || !v.muted || !c.seen || !c.awake || c.held || c.row.reverse ||
      r.el.error || r.el.paused || r.el.seeking || r.el.readyState < 3 ||
      Math.abs(r.el.currentTime + r.at - play.now) > .15 ||
      r.end - play.now <= lead * Math.max(1, play.rate)) return false;
  if (!v.paused) v.pause();
  c.quality = null;
  c.lastWant = c.cued = undefined;
  c.steer = c.off = 0;
  coveredPlayers.add(v);
  suspendVideoEffects(c);
  return true;
}
const CACHE_SEEK_MS = 160;   // a slow cache read must not hold up the live seek
const CACHE_SEEK_SLOP = 0.002; // s: preview MP4 timestamps may have a one-millisecond offset
/** the film second the clips under a render were last drawn at */
let warmAt = -Infinity;
/** the render playing now, or null */
let renderOn = null;
let cachedSeekOn = null;
let liveDraws = 0;
let liveDrawnAt = null;

// Cached preview segments use their own video elements, outside nearOf's decoder budget. Keep room for
// the picture on screen, a pending seek, the next cut and a short scrub back, even while paused.
const RENDERS_AWAKE = 4;
const awakeRenders = new Set();
function restRender(r) {
  awakeRenders.delete(r);
  r.el.pause();
  r.el.preload = 'none';
  r.el.removeAttribute('src');
  r.el.load();
  r.awake = null;
  r.lastWant = r.cued = r.quality = undefined;
  r.steer = r.off = 0;
}
function wakeRender(r) {
  awakeRenders.delete(r);
  if (awakeRenders.size >= RENDERS_AWAKE) {
    for (const old of awakeRenders) {
      if (old.el.style.visibility !== 'hidden') continue;
      restRender(old);
      break;
    }
  }
  awakeRenders.add(r);
  if (!r.awake) { r.el.preload = 'auto'; r.el.src = r.row.src; r.awake = true; }
}

/** The renders the film has now (each a video clip of its own, kept while it is the same stretch of the same file). */
function setRenders(list) {
  const kept = new Map(renders.map((r) => [`${r.row.src}\0${r.at}\0${r.end}`, r]));
  const next = [];
  for (const { a, b, src } of list) {
    const key = `${src}\0${a}\0${b}`;
    const had = kept.get(key);
    if (had) { kept.delete(key); next.push(had); continue; }
    const el = document.createElement('video');
    el.muted = true; el.playsInline = true; el.preload = 'none';
    Object.assign(el.style, { position: 'absolute', left: '0', top: '0', margin: '0', objectFit: 'fill', visibility: 'hidden', pointerEvents: 'none' });
    document.body.append(el);
    next.push({ kind: 'video', id: `render ${a}-${b}`, el, at: a, end: b, span: { from: 0, to: b - a, speed: 1, length: b - a }, row: { src }, awake: null });
  }
  for (const r of kept.values()) {
    if (r.awake) restRender(r);
    r.el.remove();
    if (renderOn === r) renderOn = null;
    if (cachedSeekOn?.render === r) cachedSeekOn = null;
  }
  renders.splice(0, renders.length, ...next);
}

/** Try a cached frame without waiting for the live page. The caller still schedules the live seek. */
function showCachedSeek(t, isCurrent) {
  const allowed = () => !ungraded && splitAt == null && !clips.some((c) => activeAt(c, t) && (c.preview || c.draft || c.pictureDraft || c.colorDraft || c.colorView != null));
  const r = renders.find((r) => t >= r.at && t < r.end);
  if (!r || !allowed()) return null;
  const before = liveDraws;
  const current = () => isCurrent() && (liveDraws === before || liveDrawnAt !== t) && renders.includes(r) && allowed();
  return (async () => {
    if (!current()) return false;
    const v = r.el;
    if (!v.paused) v.pause();
    wakeRender(r);
    const when = t - r.at;
    if (Math.abs(v.currentTime - when) >= CACHE_SEEK_SLOP) v.currentTime = when;
    if (!await sought(v, CACHE_SEEK_MS) || v.error || Math.abs(v.currentTime - when) >= CACHE_SEEK_SLOP || !current()) return false;
    Object.assign(v.style, { width: stage.w + 'px', height: stage.h + 'px', zIndex: String(doc.tracks.length + 1), visibility: 'visible' });
    cachedSeekOn = { render: r, t, turn: watched };
    hideRenders(r);
    return true;
  })();
}

/**
 * While playing (`play`), at frame t: the render the film is in plays and shows, one coming up gets ready. True when
 * the clips are not to be drawn this frame (a render covers them, not near its end).
 */
function playRenders(t, play) {
  const on = play ? renders.find((r) => play.now >= r.at && play.now < r.end) ?? null : null;
  // Preloading every short segment within WAKE_AHEAD would continually evict the next cut.
  let next = null;
  if (play) for (const r of renders) if (r.at > play.now && (!next || r.at < next.at)) next = r;
  if (on) wakeRender(on);
  for (const r of renders) {
    if (r.w !== stage.w || r.h !== stage.h || r.tracks !== doc.tracks.length) {
      r.w = stage.w; r.h = stage.h; r.tracks = doc.tracks.length;
      Object.assign(r.el.style, { width: r.w + 'px', height: r.h + 'px', zIndex: String(r.tracks + 1) });
    }
    if (r === on) continue;
    if (play && r === next && r.at - play.now < WAKE_AHEAD * play.rate) {
      wakeRender(r);
      if (r.at - play.now < CUE_AHEAD * play.rate) getReady(r, r.at - play.now, play.rate);
      continue;
    }
    if (!r.el.paused) r.el.pause();
    /* far from where the film plays: its file let go, as a video clip's (see near) */
    if (r !== cachedSeekOn?.render && r.awake && play && (r.at - play.now > KEEP || play.now - r.end > KEEP)) restRender(r);
  }
  if (!on) { renderOn = null; return false; }
  roll(on, play.now - on.at, play.rate);
  if (on.el.readyState < 2) { renderOn = null; return false; }
  // Page scripts still get warm-up draws. Direct muted video layers can
  // suspend decoding while this player has a current, advancing picture.
  renderOn = on;
  on.el.style.visibility = 'visible';
  if (cachedSeekOn) { cachedSeekOn = null; hideRenders(on); }
  return t < on.end - RENDER_HANDOVER * Math.max(1, play.rate);
}
/** The renders but `keep` go from the screen (the film drawn under them is all there). */
function hideRenders(keep = null) {
  for (const r of renders) {
    if (r === keep) continue;
    if (r.el.style.visibility !== 'hidden') r.el.style.visibility = 'hidden';
    if (!r.el.paused) r.el.pause();
  }
}

/*
 * A video holds its file only near the playhead: a film of a hundred clips does not open a hundred files (a browser
 * loads a few at a time, and each one held keeps a decoder and its buffers). Every frame drawn wakes the videos on at
 * t, then the ones about to come on, nearest first; one far from t lets its file go. A frame waits for its own
 * videos to be loaded, so an export's frame is as exact as ever.
 */
const WAKE_AHEAD = 4;   // s: a video this close to coming on is given its file (more than CUE_AHEAD)
const PAGE_WAKE_AHEAD = 12; // s: a page can initialize an entire scene before its first frame
const WAKE_BEHIND = 1;  // s: and one that went off this recently keeps it (a scrub back)
const KEEP = 12;        // s: one further than this from t lets its file go
const AWAKE_MAX = 12;   // videos holding their files at once, besides those on at t

/* A 4K decoder holds four times as many pixels per surface as a 1080p one. Charge actual proxy dimensions once known.
   The browser's coarse memory hint is only a ceiling on speculation, never on visible layers. With no hint keep
   the existing limit by count. Temporary pressure from missed playback frames also shrinks the window. */
const decoderWeight = (c) => Math.max(1, ((c.el.videoWidth || c.nw) * (c.el.videoHeight || c.nh)) / (1920 * 1080));
let decoderPressureUntil = 0;
function decoderRoom() {
  if (watchedAt < decoderPressureUntil) return 8;
  const memory = /** @type {any} */ (navigator).deviceMemory;
  return memory > 0 ? Math.max(8, 2 * memory) : Infinity;
}

/** Measure continuous playback, not seeks or a clip resuming after a long pause. */
function notePlayback(c) {
  const v = c.el;
  if (v.paused || v.seeking || typeof v.getVideoPlaybackQuality !== 'function') { c.quality = null; return; }
  const before = c.quality;
  if (before && watchedAt - before.at < 1000) return;
  const { totalVideoFrames: frames, droppedVideoFrames: dropped } = v.getVideoPlaybackQuality();
  c.quality = { at: watchedAt, frames, dropped };
  if (!before || watchedAt - before.at > 2000) return;
  const count = frames - before.frames;
  if (count >= 12 && dropped - before.dropped >= Math.max(3, count / 10)) decoderPressureUntil = watchedAt + 5000;
}
const LOAD_MS = 30_000; // how long an export's frame waits for a video's file before that is an error

/**
 * The part of its file a video clip plays, as an editor's preview asks for its file (`?of-time=from,to`, source seconds,
 * out to whole ones: a trim dragged within a second asks for nothing new): a host that keeps a proxy of some parts of a
 * long video (Studio's) plays it from that only when the part is in it. An exact host's frames come from the file (or
 * a copy of it) as they always did: null there, and for a clip that plays to its file's end.
 */
const partOf = (row) => (!EXACT_HOST && row.time?.length === 2 && row.time.every(Number.isFinite) ? `${Math.floor(row.time[0])},${Math.ceil(row.time[1])}` : null);
/** Whether a clip's file, asked for with `had` (partOf), holds the part `now`: the same, or one inside it. */
const partHeld = (now, had) => {
  if (now === had) return true;
  if (!now || !had) return false;
  const [a, b] = now.split(',').map(Number), [c, d] = had.split(',').map(Number);
  return a >= c && b <= d;
};
/** A video clip's file, with the part it plays (partOf), which it is given again when that changes (see the row's update). */
function clipHref(c) {
  const href = url(c.row.src);
  const part = c.part = partOf(c.row);
  if (part) href.searchParams.set('of-time', part);
  /* A newly made proxy can have entirely different byte offsets. Keep all range requests from this load
     on the same file, then let the next load choose again (Studio's film-pages.mjs). */
  if (!EXACT_HOST && window.filmHost?.studioPreview && href.origin === location.origin && href.protocol === location.protocol) {
    href.searchParams.set('of-load', crypto.randomUUID());
    /* its pictures may be decoded beside its player (hevc-preview.mjs), which then needs no more than its file */
    if (window.filmHost.reuseWakeFrame && !INSIDE && decodesPreviews()) href.searchParams.set('of-native', '1');
  }
  return href.href;
}

/**
 * Give a video its file, to start at its source second `from` (the frame it is wanted at): a file loaded at its start
 * and sought after decodes two frames for one picture, and takes half as long again. Resolves once its first frame is
 * there (or it failed: a frame of it then shows nothing). A page is opened (see wakePage).
 */
function wake(c, from = null, gradedCopy = null) {
  if (c.awake) return c.awake;
  if (c.kind === 'page') return wakePage(c);
  const v = c.el;
  v.preload = 'auto';
  /* the frames it puts on screen are followed from its first, and how long they last asked for (see glanceOnce, onScreen) */
  follow(c);
  void frameOf(c);
  c.wokeAt = from > 0 ? from : 0;
  const { signal } = c.wakeAbort = new AbortController();
  const pending = Promise.withResolvers();
  c.awake = pending.promise;
  const clean = () => {
    v.removeEventListener('loadeddata', finish);
    v.removeEventListener('error', failed);
    signal.removeEventListener('abort', finish);
  };
  const finish = () => {
    clean();
    if (!signal.aborted && !EXACT_HOST && !v.error && !c.graded && (window.filmHost?.reuseWakeFrame || window.filmHost?.macScrub))
      indexPreview(c,signal);
    pending.resolve();
  };
  const failed = () => {
    finish();
    if (v.error && v.error.code !== v.error.MEDIA_ERR_NETWORK) undecoded(c.row.src);
  };
  signal.addEventListener('abort', finish, { once: true });
  const loadSource = (href, copy = false) => {
    c.playsCopy = copy;
    c.playsOf = c.row.src;
    lighten(c);
    v.addEventListener('loadeddata', finish);
    v.addEventListener('error', failed);
    /* No fragment: the film controls the clip's end. Chromium loads at the requested time: for an exact frame, a seek
       immediately after loading can leave its first frame visible. */
    v.src = href;
    if (from > 0) v.currentTime = from;
    c.seeks = null;
    void askSeeks(href, signal).then((seeks) => { if (!signal.aborted) c.seeks = seeks; });
  };
  /* graded by LUTs: its file once the host says where its graded copy is (see gradeOf); while an editor shows a grade
     not written yet (c.draft), its own file, drawn through that grade (gradeLive) */
  const ask = c.graded = gradeAsk(c.row), own = heldOwn(c);
  /* how light its footage is shown, known by when something is made of it (lighten) */
  if (LIVE_PREVIEW()) void frameOf(c);
  /* split in two (an editor's before and after): its own file, its grade drawn over the half after the line */
  if (ask && !own && (splitAt == null || c.color)) {
    void (gradedCopy ? Promise.resolve(gradedCopy) : gradeOf(ask)).then(async (copy) => {
      if (signal.aborted) return;
      const href = copy?.href ?? null;
      c.gradedSrc = href;
      if (!href) {
        const lut = bakedFor(c, ask);
        /* a film just opened is not seen without its color first */
        if (LIVE_PREVIEW()) await Promise.race([lut, new Promise((done) => setTimeout(done, COLOR_WAIT))]);
        if (signal.aborted) return;
      }
      playsFrom(v, copy?.from ?? 0);
      loadSource(href ?? clipHref(c), Boolean(href));
    }).catch((error) => { clean(); pending.reject(error); });
  } else {
    /* its own file plays now, not the graded copy it may have played before */
    c.gradedSrc = null;
    playsFrom(v, 0);
    if (ask && splitAt != null) void bakedFor(c, ask);
    loadSource(clipHref(c));
  }
  return pending.promise;
}

/** The videos this browser could not play (each src once), told to an editor (see __filmEditor.undecoded). */
const notPlayed = new Set();
function undecoded(src) {
  if (notPlayed.has(src)) return;
  notPlayed.add(src);
  window.__filmEditor.undecoded?.(src);
}

/** Let a video's file go: its decoder and buffers are freed. A page is closed (see restPage). `kept`: another is on its
    way, and what it shows stays until then (see exchange). */
function rest(c, kept = false) {
  if (c.kind === 'page') { restPage(c); return; }
  dragCopies.drop(c);
  disarmTrim(c);
  preparingVideos.delete(c);
  c.awake = null;
  c.onPresented?.(true);
  c.wakeAbort?.abort();
  c.wakeAbort = null;
  c.glancing = c.quality = null;
  c.steer = c.off = 0;
  clearVideoEffects(c);
  clearVideoLut(c);
  if (!kept) { clearFill(c); dropKept(c); }
  c.copyWaits = null;
  const v = c.el;
  if (!v.paused) v.pause();
  v.preload = 'none';
  if (v.hasAttribute('src')) { v.removeAttribute('src'); v.load(); }
  c.lastPlayT = c.lastWant = c.cued = c.presented = undefined;
  c.held = c.pictured = false;
}

/**
 * Video clip `c` lets its file go for another: its graded copy, its own file again, another part of it. In an editor's
 * preview what it shows stays over it (kept-picture.mjs), and what fills the stage behind it, until it shows that one,
 * graded as it is to be: it would be black for as long as the file loads, then ungraded until its grade is made.
 */
function exchange(c) {
  const kept = LIVE_PREVIEW() && c.kind === 'video' && Boolean(c.seen) && !renderOn;
  if (kept) keepPicture(c, () => drawnAgain(c));
  rest(c, kept);
}
/** Whether `c`, given another file, shows its picture as it is to be. */
function drawnAgain(c) {
  const v = c.el;
  if (c.missing || v.error) return true;
  if (!c.awake || !c.pictured || c.glancing || v.seeking || v.readyState < 2) return false;
  if (!ungraded && !c.draft && !c.color && c.graded && !c.gradedSrc && c.liveFor !== c.graded) return false;
  const lut = clipLut(c);
  return !lut || videoEffectsOn(c) || lutShown(c, lut);
}
/** Whether `c` has its own file, not its graded copy: a color changed is drawn from it as it is, and nothing loads. */
const playsOwn = (c) => Boolean(c.awake && c.playsCopy === false && c.playsOf === c.row.src && c.el.hasAttribute('src'));

/*
 * A page is open only near the playhead too, once a film has more of them than it may keep open: each open page keeps
 * its document, its libraries and its canvases, and a browser keeps only 16 WebGL contexts at once (more, and the
 * oldest page's 3D goes blank). A film of fewer pages keeps them all open, as loaded. A page opened again is the same
 * page: a frame is a function of t (SPEC §3), so it draws what it drew before.
 *
 * PAGES_AWAKE may stay open whatever they are, as always. More than that only while they are light together, by what
 * each one holds (pageWeight): a page that draws in 3D, one with its own footage and one not opened yet (nothing is
 * known of it) count in full, one made of words, shapes and pictures alone a quarter, up to PAGES_MOST of those. A
 * film of thirty title cards keeps most of them open once it has shown them: a jump or a drag to one draws at once,
 * where it opened the page again each time.
 */
const PAGES_AWAKE = 8;
const PAGE_HEAVY = 4;                       // what a page in 3D weighs, and one not opened yet
const PAGES_ROOM = PAGES_AWAKE * PAGE_HEAVY; // the weight of the pages kept open at once
const PAGES_MOST = 24;                      // and how many at most, however light

/**
 * What keeping page `c` open costs, from 1 (a document of words and pictures) up: read while it is open, and kept for
 * when it is closed. Its WebGL contexts are counted by a host that says them (`filmHost.gl`, host.mjs GL_COUNT);
 * where none does, a page with a canvas is taken to draw in 3D. Its own videos each hold a decoder. A scene made of
 * pages of its own is weighed by what those hold, counted with it: sixty cards of words in a scene are not sixty
 * pages in 3D (counted so, a film of ten such scenes kept eight open and opened the others again, two seconds each,
 * at every drag onto them). Read again at most every PAGE_WEIGH_MS: a scene's pages are many to look into.
 */
const PAGE_WEIGH_MS = 2000;
const PAGE_INNER_MOST = 256; // pages looked into inside one page
function pageWeight(c) {
  const page = c.child ? c.win?.document : null;
  if (!page) return c.weight ?? PAGE_HEAVY;
  const now = realNow();
  if (c.weighed === c.child && now - c.weighedAt < PAGE_WEIGH_MS) return c.weight;
  let gl = 0, canvases = 0, videos = 0, inner = 0;
  const count = (doc, win) => {
    const own = doc.getElementsByTagName('canvas').length;
    canvases += own;
    gl += win?.filmHost?.gl ?? (own ? 1 : 0);
    videos += doc.getElementsByTagName('video').length;
    for (const frame of doc.getElementsByTagName('iframe')) {
      if (++inner > PAGE_INNER_MOST) return;
      let within = null;
      try { within = frame.contentDocument; } catch { /* another site's */ }
      /* another site's page: nothing is known of it */
      if (within) count(within, frame.contentWindow); else gl += 1;
    }
  };
  count(page, c.win);
  const weight = 1 + (PAGE_HEAVY - 1) * gl + Math.min(2, Math.max(0, canvases - gl)) + Math.min(PAGE_HEAVY, videos) + Math.min(2, inner / 32);
  c.weighed = c.child;
  c.weighedAt = now;
  return c.weight = Math.min(2 * PAGE_HEAVY, weight);
}
/**
 * A host that draws exact frames in a browser of its own (render, look: host.mjs FilmPage sets `__filmExact`) draws them
 * at its size: past 1080p a page holds as many times more (its canvas, its render targets, at that many pixels), so as
 * many times fewer pages stay open, and open at once. One Prompt's eight pages in 3D, all open as loaded, took 1.6 GB in
 * the browser's GPU process at 1080p and over 4 GB at 4K, past what one process may hold: its 4K export was stopped.
 * An editor's preview is no such host: it keeps its pages as it always did.
 */
const EXACT_HOST = Boolean(/** @type {any} */ (window).__filmExact);
/** Whether an editor's preview shows this page (film-pages.mjs), not a render. */
const LIVE_PREVIEW = () => !EXACT_HOST && Boolean(window.filmHost?.studioPreview);
/** Whether the film is a clip of another one, which asks it for still moments whether it plays or stands. */
const INSIDE = (() => { try { return parent !== window && parent.location.origin === location.origin; } catch { return false; } })();
const frozenMain = EXACT_HOST && window === window.top && typeof window.filmHost?.frozenTimeline === 'string';
const pageFacts = frozenMain && window.__filmPageFacts ? new Map(window.__filmPageFacts.map(f => [f.id, f])) : null;
const RECOVER_PREVIEW = SKIP_MISSING && !EXACT_HOST;
// A GPU budget is shared with other tabs and previews. Once Chrome has evicted a
// context, leave room for just the current and adjacent heavy scenes in this preview.
let previewLostGL = false;
const PICTURE_ONLY = Boolean(/** @type {any} */ (window).__filmPictureOnly || window.filmHost?.pictureOnly);
const pixelsOver1080 = () => (EXACT_HOST ? Math.max(1, (innerWidth * innerHeight * (devicePixelRatio || 1) ** 2) / (1920 * 1080)) : 1);
/** Whether `n` pages of `weight` in all are more than may stay open: PAGES_AWAKE always may (two at least, at a size
    past 1080p as many times fewer), more only while light. */
const pagesTooMany = (n, weight) => {
  if (previewLostGL) return n > 2 && weight > 2 * PAGE_HEAVY;
  const k = pixelsOver1080();
  return n > Math.max(2, Math.floor(PAGES_AWAKE / k)) && (weight > PAGES_ROOM / k || n > PAGES_MOST);
};
/** Whether more pages are open than may stay. */
function pagesOver() {
  let weight = 0, n = 0;
  for (const c of pagesAwake) if (c.child) { weight += pageWeight(c); n++; }
  return pagesTooMany(n, weight);
}
/* pages opening at once: with PAGES_AWAKE open, no more WebGL contexts than a browser keeps (past 1080p for an exact
   host, as many times fewer: each holds its share of memory while it opens) */
const pageLimited = gate(Math.max(1, Math.floor(4 / pixelsOver1080())));
/** the pages open now (or opening) */
const pagesAwake = new Set();
const exactMaxGL = EXACT_HOST ? Number(window.__filmMaxGL) || 0 : 0;
let exactTargetT = null;

function sameOriginTop() {
  try { void window.top.document; return window.top; } catch { return window; }
}

function clipWindow(c) {
  if (c.win) return c.win;
  try {
    return c.el?.localName === 'iframe' && c.el.contentDocument ? c.el.contentWindow : null;
  } catch {
    return null;
  }
}

function clipGL(c) {
  const win = clipWindow(c);
  return win && window.__filmGL ? window.__filmGL.tree(win)
    : { live: 0, lostDisplay: 0, damagedDisplay: 0, maxLostSeq: 0, maxEvictedSeq: 0, total: 0 };
}

function pageDamaged(c) {
  if (!c.child || !c.win || nestedFilm(c.row.src)) return false;
  const info = clipGL(c);
  return info.maxLostSeq > (c.glCleanLossSeq ?? 0) && (c.shown ? info.lostDisplay > 0 : info.damagedDisplay > 0);
}

const distanceFrom = (c, t) => (t < c.pictureAt ? c.pictureAt - t : t >= c.pictureEnd ? t - c.pictureEnd : 0);

function releasableGL(c) {
  const live = clipGL(c).live;
  if (!nestedFilm(c.row.src)) return live;
  return Math.max(0, live - (c.win?.__filmGL?.own?.().live ?? 0));
}

function inactiveGLOwners(t, exclude = null) {
  const out = [];
  for (const c of pagesAwake) {
    if (c === exclude || c.measuring || cueing.has(c)) continue;
    const holdsTicket = exactGLGate?.hasTicket(c) ?? false;
    if (!c.child && !holdsTicket) continue;
    if (t != null ? activeAt(c, t) : c.shown) continue;
    if (releasableGL(c) <= 0 && !holdsTicket) continue;
    out.push(c);
  }
  return out.sort((a, b) => distanceFrom(b, t ?? 0) - distanceFrom(a, t ?? 0));
}

/* One real-clock grace period per retiring document for wake, load and already-pending images: gives late
   allocations a chance to be counted in glPeak while bounding how long a speculative page can hold up the next cut. */
const GL_RETIRE_GRACE_MS = 1_500;

async function retireGLPage(c) {
  if (nestedFilm(c.row.src) && c.win?.__filmRecoverGL) {
    await c.win.__filmRecoverGL(-1);
    return;
  }
  const el = c.el;
  const loadDeadline = realNow() + GL_RETIRE_GRACE_MS;
  if (EXACT_HOST && !c.wakeFailed && c.navigating && c.awake) {
    const left = Math.max(0, loadDeadline - realNow());
    if (left > 0) {
      await Promise.race([
        c.awake.catch(() => {}),
        new Promise((done) => setTimeout(done, left)),
      ]);
    }
    if (exactTargetT != null && activeAt(c, exactTargetT)) return;
  }
  const oldDoc = el?.localName === 'iframe' && el.isConnected ? el.contentDocument : null;
  if (EXACT_HOST && oldDoc && !c.wakeFailed) {
    if (oldDoc.readyState !== 'complete') {
      const left = Math.max(0, loadDeadline - realNow());
      if (left > 0) {
        await Promise.race([
          new Promise((done) => el.addEventListener('load', done, { once: true })),
          new Promise((done) => setTimeout(done, left)),
        ]);
      }
    }
    const pendingImgs = [...(oldDoc.images ?? [])].filter((img) => !img.complete && (img.currentSrc || img.getAttribute('src')));
    if (pendingImgs.length) {
      const left = Math.max(0, loadDeadline - realNow());
      if (left > 0) {
        await Promise.race([
          Promise.all(pendingImgs.map((img) => new Promise((done) => {
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
          }))),
          new Promise((done) => setTimeout(done, left)),
        ]);
      }
    }
  }
  const info = clipGL(c);
  if (EXACT_HOST && !nestedFilm(c.row.src) && info.live > 0) {
    c.glPeak = Math.max(c.glPeak ?? 0, info.live);
  }
  const hadGL = Boolean(oldDoc && (info.live > 0 || info.total > 0));
  restPage(c, true);
  if (!EXACT_HOST || !hadGL || !oldDoc) return;
  const deadline = realNow() + 250;
  while (!c.awake && c.el === el && el.isConnected && el.contentDocument === oldDoc && realNow() < deadline) {
    await new Promise((r) => setTimeout(r, 5));
  }
  await new Promise((r) => setTimeout(r, 0));
}

async function retireDamagedActiveClip(c) {
  if (!pageDamaged(c)) return;
  const topWin = sameOriginTop();
  if (c.shown && topWin.__filmGL && c.win) {
    const vis = await topWin.__filmGL.visibleLost(topWin, false, c.win);
    if (!vis.length) return;
  }
  await retireGLPage(c);
}

async function drainSpeculativeGL(t) {
  for (const c of [...pagesAwake]) {
    if (t != null && t >= 0 && activeAt(c, t)) continue;
    if (cueing.has(c)) continue;
    if (nestedFilm(c.row.src)) {
      if (releasableGL(c) > 0 && c.win?.__filmRecoverGL) await c.win.__filmRecoverGL(-1);
      continue;
    }
    if (!c.child || clipGL(c).live > 0) await retireGLPage(c);
  }
}

function createExactGLGate(maxGL) {
  const soft = Math.max(1, maxGL - Math.min(8, Math.floor(maxGL / 4)));
  const tickets = new Set();
  const timelines = new Set();
  let chain = Promise.resolve();
  const serial = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.then(() => {}, () => {});
    return run;
  };
  const inUse = () => {
    const topWin = sameOriginTop();
    const live = topWin.__filmGL?.tree(topWin).live ?? 0;
    let reserved = 0;
    for (const tk of tickets) if (tk.isCurrent()) reserved += Math.max(0, tk.estimate - tk.live());
    return live + reserved;
  };
  const pickVictim = (exclude, tried) => {
    let best = null, bestDist = -1;
    for (const tl of timelines) {
      for (const item of tl.evictable(exclude)) {
        if (tried?.has(item.clip)) continue;
        if (item.dist > bestDist) { best = item; bestDist = item.dist; }
      }
    }
    return best;
  };
  const estimateOf = (c) => (nestedFilm(c.row.src) ? 0 : (c.glPeak != null ? c.glPeak : Math.min(8, maxGL)));
  return {
    maxGL,
    soft,
    timelines,
    tickets,
    inUse,
    overSoft: () => inUse() > soft,
    hasTicket: (c) => {
      for (const tk of tickets) if (tk.clip === c && tk.isCurrent()) return true;
      return false;
    },
    estimateOf,
    async acquire(c, { isCurrent = () => true, isSpeculative = () => false } = {}) {
      if (nestedFilm(c.row.src)) return { release() {} };
      const estimate = estimateOf(c);
      for (;;) {
        const result = await serial(async () => {
          if (!isCurrent()) return { cancelled: true };
          const tried = new Set();
          for (;;) {
            if (!isCurrent()) return { cancelled: true };
            if (inUse() + estimate <= soft) break;
            if (isSpeculative()) return { cancelled: true };
            const victim = pickVictim(c, tried);
            if (victim) {
              tried.add(victim.clip);
              await victim.retire();
              continue;
            }
            const activeTickets = [...tickets].filter((tk) => tk.isCurrent());
            if (activeTickets.length > 0) {
              return { wait: Promise.race(activeTickets.map((tk) => tk.done)) };
            }
            break;
          }
          let finish;
          const done = new Promise((r) => { finish = r; });
          const ticket = {
            clip: c,
            estimate,
            isCurrent,
            live: () => clipGL(c).live,
            done,
            release() {
              if (tickets.delete(ticket)) finish();
            },
          };
          tickets.add(ticket);
          return { ticket };
        });
        if (result.cancelled) return null;
        if (result.ticket) return result.ticket;
        await result.wait;
      }
    },
  };
}

const exactGLGate = (() => {
  if (!EXACT_HOST || exactMaxGL <= 0) return null;
  const topWin = sameOriginTop();
  if (!topWin.__filmGLGate) Object.defineProperty(topWin, '__filmGLGate', { value: createExactGLGate(exactMaxGL) });
  return topWin.__filmGLGate;
})();

if (exactGLGate) {
  const registration = {
    evictable(exclude) {
      const t = exactTargetT ?? shownT;
      return inactiveGLOwners(t, exclude).map((c) => ({
        clip: c,
        dist: distanceFrom(c, t ?? 0),
        retire: () => retireGLPage(c),
      }));
    },
  };
  exactGLGate.timelines.add(registration);
  window.addEventListener('pagehide', () => { exactGLGate.timelines.delete(registration); }, { once: true });
}

// A lost WebGL canvas can keep accepting frame() calls while showing nothing.
// Give the page a chance to restore it, then discard that document so the next
// draw opens a fresh one. Never reload a page in the middle of measuring it.
function watchPageGL(c, mine, doc) {
  const lost = new Set();
  doc.addEventListener('webglcontextlost', ({ target }) => {
    if (c.waking !== mine || target?.localName !== 'canvas' || !target.isConnected) return;
    previewLostGL = true;
    lost.add(target);
    void c.awake.then(() => {
      setTimeout(() => {
        if (c.waking !== mine || !lost.has(target) || !target.isConnected) return;
        // A page which always loses its context must not trigger an endless redraw loop.
        if (c.shown && c.retriedGL) return;
        if (c.shown) c.retriedGL = true;
        restPage(c, true);
        if (c.shown) window.__filmEditor.redraw?.();
      }, 200);
    }, () => {});
  }, true);
  doc.addEventListener('webglcontextrestored', ({ target }) => {
    if (c.waking !== mine || !lost.delete(target) || lost.size) return;
    if (c.shown) window.__filmEditor.redraw?.();
  }, true);
}

/* A packaged page may have arrived without its shared scripts. Only use a real, same-origin 404
   from this document. A slow script or an exception in the page is not a missing file. */
function missingPageScript(win) {
  const failed = win.performance.getEntriesByType('resource').find(entry =>
    entry.initiatorType === 'script' && entry.responseStatus === 404 && new URL(entry.name).origin === location.origin);
  if (!failed) return null;
  const path = fromFilm(new URL(failed.name));
  try { return decodeURIComponent(path); } catch { return path; }
}

/* Long previews can start with a lightweight placeholder (host.mjs holdPages). Keep its placement, edits
   and track order across a swap. A page only gets a browsing context while it is open. */
function swapPage(c, tag) {
  const next = document.createElement(tag);
  for (const attr of c.el.attributes) if (attr.name !== 'src') next.setAttributeNode(attr.cloneNode());
  c.el.replaceWith(next);
  c.el = c.node = next;
  forget();
  if (c.moves) moving(c);
}

/**
 * Open a page clip's file and wait for its window.film to be ready. Rejects when the page is not a film; resolves
 * without opening when it was let go meanwhile (see restPage).
 */
function wakePage(c) {
  const mine = c.waking = Promise.withResolvers();
  c.awake = pageLimited(async () => {
    if (c.waking !== mine) return;
    let ticket = null;
    if (exactGLGate) {
      ticket = await exactGLGate.acquire(c, {
        isCurrent: () => c.waking === mine,
        isSpeculative: () => Boolean(c.speculativeWake) && !(exactTargetT != null && activeAt(c, exactTargetT)),
      });
      if (!ticket) {
        if (c.waking === mine) restPage(c, true);
        return;
      }
      if (c.measuring) c.measuringTicket = ticket;
    }
    try {
    if (c.waking !== mine) return;
    if (c.el.localName === 'of-page') {
      c.virtual = true;
      swapPage(c, 'iframe');
    }
    const el = c.el;
    /* a film is a picture, never scrolled: a page a little larger than its frame shows no scrollbars (some browsers
       always draw them; exports draw none) */
    el.setAttribute('scrolling', 'no');
    /* still open (closed while it loaded, see restPage): taken up again as it is; else the document there now
       (blank) is not the page's, and its window.film, if any, is gone once the page commits */
    const target = url(c.row.src);
    // A compound clip is another timeline. Its missing tracks should not prevent this editor from opening.
    if (SKIP_MISSING && nestedFilm(c.row.src) && target.origin === location.origin) target.searchParams.set('film-missing', 'skip');
    const href = target.href;
    const before = el.getAttribute('src') === href ? null : el.contentDocument;
    // Scripts can read innerWidth before reporting a different native width. Give them their
    // original layout (filmStart, or row.size after settle for unread clips) until ready, then put the settled size back.
    c.initialSize ??= { width: el.style.width, height: el.style.height };
    const initial = c.expectedPage ?? c.initialSize;
    if (initial) {
      el.style.width = initial.width;
      el.style.height = initial.height;
    }
    const evictedBefore = EXACT_HOST ? (sameOriginTop().__filmGL?.seq?.evicted ?? 0) : 0;
    if (before) {
      c.navigating = true;
      el.src = href;
    }
    /* ten seconds on the real clock: a host holds performance.now() at the frame's t (FILM_CLOCK), so a frame asked
       far ahead of the one the page began opening in (an export's check of a few moments across the film) ran the
       film's clock past the limit at once, and a page still loading failed the export */
    const t0 = realNow();
    const film = () => (el.contentDocument !== before ? el.contentWindow?.film : null);
    let loadedAt, missing;
    const registrationError = (reason, message) => Object.assign(new Error(`${c.row.src}: ${message}`),
      { filmPageReadyClip: c.id, filmPageReadyReason: reason });
    while (!(film() && typeof film().frame === 'function')) {
      if (c.waking !== mine) return;
      const now = realNow();
      if (loadedAt === undefined && el.contentDocument !== before && el.contentDocument?.readyState === 'complete') {
        loadedAt = now;
        missing = missingPageScript(el.contentWindow);
        if (missing && !EXACT_HOST && !RECOVER_PREVIEW) throw registrationError('missingScript', `missing script ${missing}`);
        if (missing && RECOVER_PREVIEW) {
          /* Keep the other layers playable even if this page needed the script to report its
             duration. Only the editor can give it a placeholder until the script returns. */
          c.missingScript = missing;
          c.missing = true;
          c.shown = false;
          show(c, false);
          restPage(c);
          window.__filmEditor.learned?.(spanOf(c));
          return;
        }
      }
      // Loading sibling scenes can occupy the thread before this document even runs. Give
      // exact exports a separate registration window after load, within a hard 30 s cap.
      // A script can be optional: a working frame() always wins over a prior script error.
      const limit = EXACT_HOST ? Math.min(t0 + 30000, (loadedAt ?? now) + 10000)
        : t0 + (previewLostGL && loadedAt === undefined ? 30000 : 10000);
      if (now > limit) {
        if (missing) throw registrationError('missingScript', `missing script ${missing}`);
        if (el.contentDocument !== before && el.contentWindow?.__filmInitScriptError)
          throw registrationError('script', 'a page script failed before window.film.frame() was registered');
        throw registrationError('timeout', 'window.film with a frame() function did not appear');
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    const win = el.contentWindow;
    if (RECOVER_PREVIEW) watchPageGL(c, mine, win.document);
    try {
      await Promise.race([ready(win.film), mine.promise]);
    } catch (reason) {
      if (c.waking !== mine) return;
      // The host needs the clip that actually rejected, even when several pages share a basename.
      const error = new Error(reason?.message ?? String(reason), { cause: reason });
      error.filmPageReadyClip = c.id;
      if (EXACT_HOST && window.__filmGL && window.__filmGL.tree(win).maxEvictedSeq > evictedBefore) {
        error.filmWakeLostGL = true;
      }
      throw error;
    }
    if (c.waking !== mine) return;
    // A file replaced before HEAD is measured normally in load(). Once this worker has planned
    // its frames, a different page clock must never silently move a cut or change the picture.
    const expected = c.expectedPage ?? c.pageMeasurement;
    if (expected) {
      const sized = win.film.width > 0 && win.film.height > 0;
      if (win.document.scripts[0]?.dataset.filmPage !== expected.identity || win.film.duration !== expected.duration ||
          sized !== Boolean(expected.own) || (sized && (win.film.width !== expected.own.w || win.film.height !== expected.own.h))) {
        throw new Error(`clip "${c.id}" (${c.row.src}): the page changed after the film was measured`);
      }
    }
    c.seekLoading = false;
    c.speculativeWake = false;
    steerFootage(win);
    c.win = win;
    c.child = win.film;
    c.touched = new Map();
    c.drawn = false;
    c.follows = false;
    c.exactAt = undefined;
    if (EXACT_HOST && !nestedFilm(c.row.src)) {
      const info = clipGL(c);
      c.glPeak = Math.max(c.glPeak ?? 0, info.live);
      // Only leave startup losses unacknowledged when another clip actually evicted a context in this document.
      c.glCleanLossSeq = info.maxEvictedSeq > evictedBefore && info.lostDisplay > 0 ? 0 : info.maxLostSeq;
    }
    /* A paused preview may have drawn a canvas before its images arrived. Ask the editor to paint the same
       moment when they load, including lazy images that arrive after the document's load event. */
    const loadedImages = new Set();
    win.document.addEventListener('load', ({ target }) => {
      if (c.waking !== mine || !c.shown || target?.localName !== 'img') return;
      const src = target.currentSrc || target.src;
      if (!src || loadedImages.has(src)) return;
      loadedImages.add(src);
      window.__filmEditor.redraw?.();
    }, { capture: true });
    /* its own size, when it says one (else its clip's size, or the stage's: see settle) */
    if (!expected && c.child.width > 0 && c.child.height > 0) c.own = { w: c.child.width, h: c.child.height };
    /* opened for the first time after the film was up (see load): its own length and size, which the film had not
       waited for, placed by now (it shows only once drawn) and told to the editor */
    if (c.unread) {
      c.unread = false;
      const length = c.child.duration;
      c.native = Number.isFinite(length) && length > 0 ? length : undefined;
      if (c.own && (c.own.w !== c.nw || c.own.h !== c.nh)) { c.nw = c.own.w; c.nh = c.own.h; }
      if (c.settled) place(c, c.row.box);
      window.__filmEditor.learned?.(spanOf(c));
    } else if (c.settled) {
      place(c, c.row.box);
    }
    window.__filmEditor.stage.woke?.();
    } finally {
      c.navigating = false;
      if (ticket && c.measuringTicket !== ticket) ticket.release();
    }
  });
  pagesAwake.add(c);
  /* one woken ahead and not waited for: its failure is said when a frame of it is drawn */
  c.awake.catch(() => { if (c.waking === mine) c.wakeFailed = true; });
  return c.awake;
}

/**
 * Close a page clip's document: its length and size stay known, its tweaks are put on again when it opens. Closed once
 * its own files are in: a request cut short is a failed one, which a host reports.
 */
function restPage(c, interrupt = false) {
  restoreBackdrop(c);
  pagesAwake.delete(c);
  const waking = c.waking;
  c.awake = c.waking = null;
  waking?.resolve();
  c.seekLoading = false;
  c.navigating = false;
  c.speculativeWake = false;
  c.wakeFailed = false;
  c.win = c.child = null;
  /* These markers identify one opening by its window.film. Keeping either after the iframe navigates
     retains that document, its scripts and its canvases. Only the numeric weight survives a close. */
  c.weighed = c.primed = null;
  c.drawn = false;
  c.follows = false;
  c.exactAt = undefined;
  c.touched = new Map();
  const el = c.el;
  const close = () => {
    if (c.awake || c.el !== el || !el.isConnected || el.localName !== 'iframe') return;
    if (c.virtual) swapPage(c, 'of-page');
    else el.setAttribute('src', 'about:blank');
  };
  if (interrupt || !el.hasAttribute('src') || el.contentDocument?.readyState === 'complete') close();
  else el.addEventListener('load', close, { once: true });
}

/* Exact exports must not turn an unavailable remote picture into a successful movie of the broken-image
   placeholder. Keep only failed elements; an authored fallback can hide, remove, or replace its image
   from its error handler or its own frame(). A healthy document is scanned just once. */
const failedPageImages = new WeakMap();
function visibleBrokenImage(c) {
  const doc = c.win.document;
  let failed = failedPageImages.get(doc);
  if (!failed) {
    failed = new Set([...doc.images].filter((img) => img.complete && !img.naturalWidth && img.currentSrc));
    failedPageImages.set(doc, failed);
    doc.addEventListener('error', ({ target }) => { if (target?.localName === 'img') failed.add(target); }, true);
    doc.addEventListener('load', ({ target }) => { failed.delete(target); }, true);
  }
  if (!failed.size || !inPicture(c.el)) return;
  for (const img of failed) {
    if (!img.isConnected || img.naturalWidth || !img.currentSrc) { failed.delete(img); continue; }
    if (!img.complete || !inPicture(img)) continue;
    const url = new URL(img.currentSrc);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin === c.win.location.origin) continue;
    // A fallback can paint over the failed image without removing it. Only reject when the browser can
    // identify an exposed part of the image itself; leave ambiguous compositing to the page's frame().
    const box = img.getBoundingClientRect();
    const left = Math.max(0, box.left), right = Math.min(c.win.innerWidth, box.right);
    const top = Math.max(0, box.top), bottom = Math.min(c.win.innerHeight, box.bottom);
    for (const x of [0.05, 0.5, 0.95]) for (const y of [0.05, 0.5, 0.95]) {
      if (doc.elementFromPoint(left + x * (right - left), top + y * (bottom - top)) === img) {
        return url.origin + url.pathname;
      }
    }
  }
}

const PAGE_LOAD_MS = 30_000; // how long an exact frame waits for a page's pictures and fonts before it is drawn without them
/** each page document's wait (see pageLoaded): a page opened again is a new document, waited for again */
const pageLoads = new WeakMap();
/**
 * For an exact frame, wait until a page's document has loaded: its pictures (its images, its CSS backgrounds) and its
 * fonts. Its film is ready before them unless its `ready` waits for them (SPEC §2), and a page without that showed its
 * pictures in a preview but lost them in an export. One loaded already is drawn at once; one still loading after
 * PAGE_LOAD_MS is drawn as it is, said once.
 */
function pageLoaded(c) {
  const doc = c.win.document;
  if (doc.readyState === 'complete' && doc.fonts.status === 'loaded') return null;
  if (!pageLoads.has(doc)) {
    let timer;
    const late = new Promise((done) => { timer = setTimeout(() => done(false), PAGE_LOAD_MS); });
    const loaded = Promise.all([
      doc.readyState === 'complete' ? null : new Promise((done) => c.win.addEventListener('load', done, { once: true })),
      doc.fonts.ready,
    ]).then(() => true);
    pageLoads.set(doc, Promise.race([loaded, late]).then((ok) => {
      clearTimeout(timer);
      if (!ok) console.error(`clip "${c.id}" (${c.src}): its page did not finish loading within ${PAGE_LOAD_MS / 1000} s (a picture or font): drawn without it`);
    }));
  }
  return pageLoads.get(doc);
}

/**
 * Wake the videos and pages near t (those on at t always), and let those far from it rest. `only`: wake only those on
 * at t, and let none rest unless far too many are awake (a scrub: the rest is done once it stops, see draw).
 */
function near(t, { only = false, playing = false, scrub = false, exact = false } = {}) {
  // Hand the chosen cut over to nearOf and drop a prediction the user
  // skipped, even if its decoder finished opening in the meantime.
  for (const c of preparingVideos) {
    if (!activeAt(c, t) && !c.seen && !c.shown && !cueing.has(c) && !c.glancing) rest(c);
  }
  preparingVideos.clear();
  // Each Windows export worker would otherwise keep several seconds of full-size decoders.
  // As with stills, release the outgoing clips before opening every layer in this frame.
  if (EXACT_HOST && (window.filmHost?.stillFrames || (exact && window.filmHost?.videoOnDemand))) {
    const active = [];
    for (const c of videoClips) {
      if (activeAt(c, t) && !c.surfaceBackground) active.push(c);
      else if (c.awake && !cueing.has(c)) rest(c);
    }
    /* A video coming on (out of sight a frame ago) is woken without seeking: it is made visible and waits two
       frames before it is sought (see drawClip), so a frame presented as it turns visible is not taken for the one
       asked for. One already in sight, or a strip sample, is woken at its time as before. */
    for (const c of active) wake(c, window.filmHost?.stillFrames || c.seen ? pictureSourceAt(c, t) : undefined);
  } else {
    // The export queue is already preparing future files. Speculative video requests would occupy every
    // connection while those copies are made, keeping even the first frame from reading its own bytes.
    nearOf('video', AWAKE_MAX, t, only || (EXACT_HOST && window.filmHost?.preparingVideo), WAKE_AHEAD, exact);
  }
  if (scrub) scrubPages(t);
  else {
    lastScrub = null;
    cancelScrubPoster();
    nearOf('page', PAGES_AWAKE, t, only, playing ? PAGE_WAKE_AHEAD : WAKE_AHEAD, exact);
  }
  if (!only) stillsNear(t, playing);
  colorsAhead(t);
}

/*
 * A drag along the timeline (a scrub) passes over pages faster than they open. Its frame is drawn at once with what is
 * there (its videos, its stills, its captions, the pages already open); a page not open is left out of that frame,
 * and begins to open then, one at a time: opening every page a fast drag crosses would load them all at once and
 * hold the frames of the ones that are open. It is drawn in as soon as it is ready, if the drag is still on it. A
 * host opens the pages where the drag rests or ends (prepareSeekPages), and the film opens the rest while it stands
 * (warm): a drag seldom meets a page not open.
 */
/** this page's real clock: a host holds performance.now() at a frame's t while it draws (host.mjs FILM_CLOCK) */
const realNow = () => (window.filmHost?.now ?? performance.now.bind(performance))();

// An animation can spend the entire time the pointer is over it just running its
// startup scripts. For a single plain page, try its existing poster under the live
// captions. Keep at most the image in sight and the latest request. A slow drag
// within one scene starts opening the page too, even if the pointer never rests.
const POSTER_LEAD_MS = 65;
let lastScrub = null, posterRequest = null, scrubPoster = null;
function cancelScrubPoster() {
  if (!posterRequest) return;
  const { image, timer } = posterRequest;
  posterRequest = null;
  clearTimeout(timer);
  if (image !== scrubPoster) image.removeAttribute('src');
}
function hideScrubPoster() {
  scrubPoster?.remove();
  scrubPoster = null;
}
function scrubPages(t) {
  // A click starts with a single scrub sample. Open its page immediately.
  const moving = lastScrub != null && (lastScrub !== t || posterRequest);
  lastScrub = t;
  if (moving && tryScrubPoster(t)) return;
  cancelScrubPoster();
  dwell(t);
}
function tryScrubPoster(t) {
  if (!LIVE_PREVIEW() || INSIDE || !pageClips.length || document.hidden) return false;
  const page = pageClips.find(c => !c.child && activeAt(c, t));
  if (!page || page.preview || page.overrides || page.dissolve || page.fade || page.css || page.row.class || page.row.box ||
      page.nw !== stage.w || page.nh !== stage.h || pictureClips.some(c => c !== page && activeAt(c, t))) return false;
  if (posterRequest?.page === page) {
    // A previous opening may have occupied the only slot at the deadline.
    if (posterRequest.opening && !page.awake) dwell(t);
    return true;
  }
  const src = url(page.row.src);
  if (src.origin !== location.origin || src.search || nestedFilm(page.row.src)) return false;
  let file;
  try { file = decodeURIComponent(fromFilm(src)); } catch { return false; }
  if (file.startsWith('../')) return false;
  cancelScrubPoster();
  const image = new Image();
  const open = () => {
    if (posterRequest?.image !== image) return;
    clearTimeout(posterRequest.timer);
    posterRequest.opening = true;
    if (!page.child && !page.awake && activeAt(page, shownT)) dwell(shownT);
  };
  posterRequest = { page, image, opening: false, timer: setTimeout(open, POSTER_LEAD_MS) };
  image.dataset.scrubPoster = page.id;
  image.src = '__film/scrub-poster?' + new URLSearchParams({ of: file, w: String(stage.w), h: String(stage.h) });
  void image.decode().then(() => {
    if (posterRequest?.image !== image || !activeAt(page, shownT) || page.child) return;
    Object.assign(image.style, {
      position: 'absolute', left: '0', top: '0', width: stage.w + 'px', height: stage.h + 'px',
      background: 'black', pointerEvents: 'none', zIndex: page.el.style.zIndex,
    });
    hideScrubPoster();
    scrubPoster = image;
    document.body.append(image);
  }, open);
  return true;
}
function dwell(t) {
  let opening = 0;
  for (const c of pagesAwake) if (!c.child && !c.wakeFailed) opening++;
  if (opening) return;
  const cold = pageClips.filter((c) => !c.child && !c.awake && activeAt(c, t));
  if (!cold.length) return;
  nearOf('page', PAGES_AWAKE, t, true);
  /* drawn in once it is open, if the drag is still on it */
  for (const c of cold) {
    const opened = c.awake;
    void opened?.then(() => { if (c.awake === opened && c.child && shownT != null && activeAt(c, shownT)) window.__filmEditor.redraw?.(); }, () => {});
  }
}

/*
 * The pages a film may keep open are opened before they are needed, while a person watches and the film stands: the
 * nearest to the playhead first, one after another, each once nothing has been drawn for WARM_IDLE_MS (a drag or the
 * film playing is not held by a page loading behind it). A scene takes seconds to open (its own pages, its pictures,
 * its fonts), and opened only as the playhead came to it, every jump and every drag to another scene showed nothing
 * for that long. An export opens a page when a frame needs it, as before.
 */
const WARM_IDLE_MS = 350;
let warmTimer = 0;
let warmBusy = false;
/** when a frame was last drawn for a person watching (real clock) */
let watchedAt = 0;
/** since when the picture in sight has been the one asked for, NaN while another is being drawn */
let standsSince = NaN;
function warmSoon() {
  if (warmTimer) return;
  warmTimer = setTimeout(() => { warmTimer = 0; void warm(); }, WARM_IDLE_MS);
}
async function warm() {
  if (warmBusy || shownT == null) return;
  /* a frame was drawn a moment ago (the film plays, or is dragged): looked at again once it stands */
  if (realNow() - watchedAt < WARM_IDLE_MS) { warmSoon(); return; }
  warmBusy = true;
  let more = false;
  try {
    /* one after another for as long as the film stands: a frame drawn meanwhile ends the round, and the next
       begins once it stands again */
    for (;;) {
      const t = shownT;
      const off = (c) => (t < c.pictureAt ? c.pictureAt - t : t >= c.pictureEnd ? t - c.pictureEnd : 0);
      /* one open and never drawn (opened here, or ahead of the playhead) is drawn once first */
      let undrawn = null;
      let weight = 0, n = 0;
      for (const c of pagesAwake) {
        weight += pageWeight(c); n++;
        if (c.child && !c.drawn && !c.shown && c.primed !== c.child && (!undrawn || off(c) < off(undrawn))) undrawn = c;
      }
      let next = null;
      if (!undrawn && !previewLostGL) for (const c of pageClips) {
        if (c.awake || c.hidden || c.disabled || c.missing || c.warmFailed) continue;
        if (!next || off(c) < off(next)) next = c;
      }
      /* weighed as light until it is open and known: one that is not makes room by the farthest closing (near) */
      if (!undrawn && (!next || pagesTooMany(n + 1, weight + 1))) break;
      if (realNow() - watchedAt < WARM_IDLE_MS) { more = true; break; }
      if (undrawn) await prime(undrawn, t);
      else await wake(next).catch(() => { next.warmFailed = true; });
      /* what waited behind it (a frame asked for, a pointer moved) has its turn */
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally { warmBusy = false; }
  if (more) warmSoon();
}
/**
 * Draw a page once, out of sight, at the moment it would show first from t: a page never drawn runs its own
 * animations by the clock (a host holds them only as a frame is drawn: ten scenes open and waiting kept the film's
 * thread a tenth busy while it stood), and its first frame is its slowest (laid out, its fonts and pictures in).
 */
async function prime(c, t) {
  const { child, win } = c;
  c.primed = child;
  const local = sourceAt(c.span, Math.min(Math.max(0, t - c.at), c.span.length), c.row, c.native);
  try {
    win.filmHost?.time?.(local, PREVIEW.sample);
    if (child.frameReadsOverrides) override(c, c.preview ?? c.overrides);
    await child.frame(local, { ...PREVIEW });
    if (c.child !== child || c.shown) return;
    override(c, c.preview ?? c.overrides, filmKeyframes);
    held(c, local);
  } catch { /* its error is said when a frame of it is drawn for someone */ }
}

/**
 * The videos whose pictures are what the tracks show as a moment is asked for, one a track: the clip wanted there now
 * (`keep`) if it is in sight already, else the one asked for last once it has shown a picture, else the one before it.
 */
function inSight(clips, keep) {
  const tracks = new Map(), rank = (c) => (keep.has(c) ? 2 : c.shown ? 1 : 0);
  for (const c of clips) if (c.pictured && !(tracks.has(c.ti) && rank(tracks.get(c.ti)) >= rank(c))) tracks.set(c.ti, c);
  return new Set(tracks.values());
}

function nearOf(kind, max, t, only, ahead = WAKE_AHEAD, exact = false) {
  const off = (c) => (t < c.pictureAt ? c.pictureAt - t : t >= c.pictureEnd ? t - c.pictureEnd : 0);
  const all = kind === 'video' ? videoClips : pageClips;
  if (!all.length) return;
  const room = kind === 'video' && !exact ? decoderRoom() : Infinity;
  const wanted = [], opened = [];
  for (const c of all) {
    if (c.awake) opened.push(c);
    if (c.hidden || c.disabled || c.missing) continue;
    // A cut belongs to the incoming clip. Distance alone is zero on both sides of it. A preview jump should
    // neither open the outgoing page nor decode a discarded frame at its exclusive out point. Once the pointer
    // rests, keep recently used neighbours for a short scrub back without starting any cold ones behind it.
    if (!exact && t >= c.pictureEnd && (only || !c.awake)) continue;
    if (only ? off(c) === 0 : t < c.pictureAt ? c.pictureAt - t <= ahead : t - c.pictureEnd <= WAKE_BEHIND) wanted.push(c);
  }
  wanted.sort((a, b) => off(a) - off(b));
  const on = wanted.filter((c) => off(c) === 0).length;
  /* Outside the normal loading window, prepare only the nearest page. */
  const early = ahead > WAKE_AHEAD ? wanted.findIndex((c) => c.at - t > WAKE_AHEAD) : -1;
  const pages = kind === 'page';
  /* The hard count comes first. Those on at t are kept whatever they weigh. */
  let most = Math.min(Math.max(on, max), early < 0 ? wanted.length : early + 1);
  if (pages) {
    let weight = 0;
    const within = early < 0 ? wanted.length : early + 1;
    const repairing = exact && sameOriginTop().__filmRepairingGLAt != null;
    let projectedGL = exact && exactGLGate ? exactGLGate.inUse() : 0;
    for (most = 0; most < within; most++) {
      const candidate = wanted[most];
      const active = exact ? activeAt(candidate, t) : off(candidate) === 0;
      if (repairing && !active && !candidate.awake) break;
      if (exact && exactGLGate && !candidate.awake) {
        const add = exactGLGate.estimateOf(candidate);
        if (!active && projectedGL + add > exactGLGate.soft) break;
        projectedGL += add;
      }
      weight += pageWeight(candidate);
      if (!active && most >= on && pagesTooMany(most + 1, weight)) break;
    }
  }
  const keep = new Set(wanted.slice(0, most));
  let weight = 0;
  if (room < Infinity) {
    // Do not starve the next cut when recent, outgoing clips are closer to the playhead.
    const next = !only && wanted.find((c) => c.at > t);
    if (next && most > on && !keep.has(next)) {
      keep.delete(wanted[most - 1]);
      keep.add(next);
    }
    for (const c of keep) weight += decoderWeight(c);
    if (weight > room && !only) {
      for (let i = most - 1; i >= on && weight > room; i--) {
        const c = wanted[i];
        if (!keep.has(c) || c === next || c.seen || cueing.has(c)) continue;
        weight -= decoderWeight(c);
        keep.delete(c);
      }
    }
  }
  if (pages && exact && exactGLGate && exactGLGate.overSoft()) {
    for (const c of inactiveGLOwners(t).filter((p) => !keep.has(p))) {
      if (!exactGLGate.overSoft()) break;
      rest(c);
    }
  }
  /* Wake a video at the frame it shows at t, or its first displayed frame if it is coming up. */
  for (const c of keep) {
    if (pages && exact) c.speculativeWake = !c.awake && !activeAt(c, t);
    wake(c, kind !== 'video' ? null : sourceAt(c.span, Math.min(Math.max(0, t - c.at), c.span.length), c.row));
  }
  /* a still moment asked for while the files of another were still loading (a drag that moved on, a seek that took
     another's place, the neighbors woken once the last one rested): those are let go at once. Left to load, each still
     opens its file and decodes a frame nobody sees, and the frame wanted now waits behind them: a drag across many
     clips showed nothing until it stopped. The picture a track shows has no data in its element either while it seeks,
     and no file while it is on a surface of its own (hevc-preview.mjs): it stays until the clips coming on are drawn,
     and on the screen (see linger) */
  if (only && kind === 'video') {
    const sight = inSight(opened, keep);
    for (const c of opened) if (!keep.has(c) && !cueing.has(c) && c.el.readyState < 2 && !c.el.error && !sight.has(c) && previewSurface(c) === c.el && !pending(c.el) && !indexedAvc(c)) rest(c);
  }
  /* the rest: videos far off rest, and the farthest while too many are awake (pages: only then, and never more than
     may stay open, a scrub's included) */
  const awake = opened.filter((c) => c.awake && !keep.has(c));
  if (pages) {
    let weight = 0, n = keep.size + awake.length;
    if (!pagesTooMany(n, Infinity)) return;
    for (const c of keep) weight += pageWeight(c);
    for (const c of awake) weight += pageWeight(c);
    if (!pagesTooMany(n, weight)) return;
    /* A jump from one end of a full cache to the other can make the only visible page the farthest
       away. Keep that picture through the seek if a hidden page can free the space. */
    awake.sort((a, b) => (RECOVER_PREVIEW && Number(a.seen) - Number(b.seen)) || off(b) - off(a));
    for (const c of awake) {
      if (!pagesTooMany(n, weight)) break;
      /* one an edit is putting on screen (see cue) stays awake, wherever it is now */
      if (cueing.has(c)) continue;
      weight -= pageWeight(c); n--;
      rest(c);
    }
    return;
  }
  awake.sort((a, b) => off(b) - off(a));
  let over = keep.size + awake.length - (only ? 2 * max : max);
  if (room < Infinity) for (const c of awake) weight += decoderWeight(c);
  const limit = only ? 2 * room : room;
  for (const c of awake) {
    if (cueing.has(c) || pending(c.el) || (room < Infinity && c.seen)) continue;
    if ((!only && (c.hidden || c.disabled || off(c) > KEEP)) || over > 0 || weight > limit) {
      if (room < Infinity) weight -= decoderWeight(c);
      rest(c); over--;
    }
  }
}

/** Open the pages a still seek needs before it takes the renderer's drawing slot. */
const PAGE_PREPARE_MS = 400;
const activeAt = (c, t) => !c.hidden && !c.disabled && !c.missing && t >= c.pictureAt && t < c.pictureEnd;
const pictureSourceAt = (c, t) => sourceAt(c.span, Math.max(0, t - c.at), c.row);
// While the previous drag frame is still decoding, only the bridge knows
// the next requested cut. Open its cold videos without moving any decoder
// already in use. Do not prime pages, apply effects or make a picture visible.
const preparingVideos = new Set();
let dragMotion;
function anticipateCut(t) {
  const prior = dragMotion;
  const step = prior && watchedAt - prior.at <= 70 ? t - prior.t : 0;
  dragMotion = { t, step, at: watchedAt };
  // Two matching steps inside a short interval. Never guess at random
  // jumps, a reversal, an isolated click, or near-stationary skimming.
  if (!prior || Math.abs(step) < .015 || Math.abs(step) > 1
    || step * prior.step <= 0 || Math.abs(step - prior.step) > .25 * Math.abs(step)) return;
  // A decimal step ending exactly at a cut can fall a fraction of a
  // microsecond on the outgoing side. Round only the hint, never playback.
  const next = Math.round((t + step) * 1e6) / 1e6;
  if (next >= 0 && videoClips.some(c => !c.awake && activeAt(c, next))) prepareScrub(next);
}
function prepareScrub(t) {
  const memory = /** @type {any} */ (navigator).deviceMemory;
  if (!Number.isFinite(t) || document.hidden || realNow() < decoderPressureUntil || (memory > 0 && memory <= 4)) return;
  for (const c of preparingVideos) {
    if (!activeAt(c, t) && !c.shown && !c.seen && !cueing.has(c) && !c.glancing) rest(c);
  }
  let room = decoderRoom() * 2, slots = 2 * AWAKE_MAX;
  for (const c of videoClips) if (c.awake) { room -= decoderWeight(c); slots--; }
  for (const c of videoClips) {
    if (slots <= 0 || preparingVideos.size >= 2) return;
    if (c.awake || !activeAt(c, t) || c.seen || c.shown || cueing.has(c) || !c.nw || !c.nh) continue;
    const cost = decoderWeight(c);
    if (cost > room || url(c.row.src).origin !== location.origin || gradeAsk(c.row)) continue;
    room -= cost;
    slots--;
    preparingVideos.add(c);
    void wake(c, pictureSourceAt(c, t)).catch(() => {
      if (preparingVideos.has(c)) rest(c);
    });
  }
}
const canScrub = (t) => !pageClips.some((c) => !c.child && activeAt(c, t));
// Replacing a seek repeatedly can keep a long GOP's decoder at the key frame.
// A later pointer needs to wait only for players it would interrupt. Recheck
// that set as each decoder finishes, including a cut on just one camera.
function pendingScrub(t, reconsider) {
  if (shownT !== t || playsNow || document.hidden || !canScrub(t)) return null;
  const pending = [];
  for (const c of videoClips) {
    const seek = c.glancing;
    if (!seek || c.lastWant !== seek.want || !activeAt(c, t) || !waitForStep(c.el)) continue;
    pending.push(to => c.glancing === seek && activeAt(c, to));
    void seek.done.then(reconsider, reconsider);
  }
  return pending.length ? to => pending.some(holds => holds(to)) : null;
}
function prepareSeekPages(t) {
  lastScrub = null;
  cancelScrubPoster();
  clearTimeout(settleNear);
  for (const c of pagesAwake) {
    if (c.seekLoading && !c.shown && !activeAt(c, t) && !cueing.has(c)) restPage(c, true);
  }
  const cold = pageClips.filter((c) => !c.child && activeAt(c, t));
  if (!cold.length) return null;
  for (const c of cold) if (c.wakeFailed) restPage(c, true);
  /* the videos on there are given their files and sought meanwhile, not once the pages are open: the frame drawn then
     finds them on their frame already */
  nearOf('video', AWAKE_MAX, t, true);
  for (const c of videoClips) if (activeAt(c, t)) void glance(c, pictureSourceAt(c, t)).catch(() => {});
  nearOf('page', PAGES_AWAKE, t, true);
  const opening = Promise.allSettled(cold.map((c) => { c.seekLoading = true; return wake(c); }));
  // Keep warming in the background when a document takes longer than an interactive seek can wait.
  let timer;
  const deadline = new Promise((done) => { timer = setTimeout(done, PAGE_PREPARE_MS); });
  return Promise.race([opening, deadline]).finally(() => clearTimeout(timer));
}
/** a scrub's last moment, its neighbors woken (and the far ones let go) once it stops */
let settleNear = 0;
/** the moment last drawn (or being drawn): what an edit puts on there is made ready before the edit shows */
let shownT = null;
/** clips being made ready for an edit (see cue): their files are not let go meanwhile */
/** A file on the film's site, from the film's folder, `../` and all (an edit kept apart from its project names its
    files so): as the host's questions beside the film take a file. */
function fromFilm(src) {
  const here = new URL('.', location.href).pathname.split('/').slice(0, -1);
  const there = src.pathname.split('/');
  let same = 0;
  while (same < here.length && same < there.length - 1 && here[same] === there[same]) same++;
  return [...here.slice(same).map(() => '..'), ...there.slice(same)].join('/');
}

/*
 * A video clip graded by LUTs (its style's --of-lut, SPEC.md) plays a graded copy the host makes of its video
 * (seekable.mjs), asked for beside the film (`__film/graded`, host.mjs) each time the clip is given its file. While
 * the copy is being made (a preview whose grade just changed), the clip plays its video as it is, and the host is
 * asked again every GRADE_POLL_MS; once the copy is there, the clips playing it as it is are given it. A host that
 * does not grade (a plain web server) answers nothing, and the video plays as it is.
 */
const GRADE_POLL_MS = 1000;
/** A clip's grade as the host is asked it (its video and its LUTs, from the film's folder, and what else is done to its
    picture); null without either, or for a video or a LUT from another site. */
/** Whether the picture shows every video as its file is, its grade left off (an editor's before and after). */
let ungraded = false;
/** Where the picture is split between each video as its file is (left) and graded (right), 0–1 across; null: not. */
let splitAt = null;
function gradeAsk(row, view = null) {
  if (ungraded) return null;
  /* a color that moves, or a layer of which has a place, is drawn here (colorLut): only what its picture goes through
     before is in the copy */
  const luts = view != null ? movingChain(lutsOf(row), row.id ?? '', [], [view]).first : copyLutsOf(row, filmKeyframes);
  const treat = treatOf(row);
  if (!luts.length && !treat) return null;
  const src = url(row.src);
  if (src.origin !== location.origin) return null;
  const ask = new URLSearchParams({ of: fromFilm(src) });
  /* steadied, its noise out… (SPEC.md --of-stabilize, --of-denoise): in the same copy as its grade */
  for (const [name, value] of treatAsk(treat)) ask.set(name, value);
  for (const lut of luts) {
    const at = url(lut);
    if (at.origin !== location.origin) return null;
    ask.append('lut', fromFilm(at));
  }
  /* the part of its file the clip plays: its copy holds only that (seekable.mjs gradeRange) */
  if (row.time?.length === 2) ask.set('t', row.time.join(','));
  return ask.toString();
}
/** What the host says of a grade: `{ src }` (its copy's address, from the film's folder, or null), `from` (the source
    second the copy starts at) and `making`. */
const askGrade = (ask) => fetch(new URL(`__film/graded?${ask}`, location.href), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
/** @type {Map<string, Promise<string | null>>} the grades being asked now */
const asking = new Map();
/** @type {Map<string, { phase: 'making' | 'ready' | 'failed', progress?: number | null, src?: string, from?: number }>} what the host last said of each grade's copy */
const gradeState = new Map();
/** What the host said of a grade's copy, kept (see stage.processed). */
function heard(ask, said) {
  gradeState.set(ask, said?.src ? { phase: 'ready', src: said.src, from: Number(said.from) || 0 } : said?.making ? { phase: 'making', progress: Number.isFinite(said.progress) ? said.progress : null } : { phase: 'failed' });
}
/** Where a graded video plays from: its graded copy (`href`, and `from`, the source second it starts at), or null (its
    own file) while there is none. */
function gradeOf(ask) {
  if (!asking.has(ask)) {
    asking.set(ask, askGrade(ask).then((said) => {
      heard(ask, said);
      if (said?.making) { pollGrade(ask); void liveGrade(ask); }
      return said?.src ? { href: new URL(said.src, location.href).href, from: Number(said.from) || 0 } : null;
    }).finally(() => asking.delete(ask)));
  }
  return asking.get(ask);
}

/** a video's own currentTime, read once there is a window to read it from */
let ownTime = null;
/**
 * Video `v` playing a copy of a part of its file that starts at source second `from` (0: its own file, or a copy of
 * all of it): its time read and set in its file's seconds still, as everywhere here, the copy's own time under it.
 */
function playsFrom(v, from) {
  if (!from) { if (Object.hasOwn(v, 'currentTime')) delete v.currentTime; delete v.__filmFrom; return; }
  v.__filmFrom = from;
  ownTime ??= /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime'));
  Object.defineProperty(v, 'currentTime', {
    configurable: true, enumerable: true,
    get() { return /** @type {number} */ (ownTime?.get?.call(this)) + from; },
    set(t) { ownTime?.set?.call(this, Math.max(0, Number(t) - from)); },
  });
}
/*
 * While a grade's copy is made, its clips are drawn through the grade in the page (gradeLive): its files baked into a
 * small LUT by a worker (color/live-worker.mjs), once a grade.
 */
const LIVE_SIZE = 33;
/** a table's while an editor's color of parts moves, and how long the hand rests before one of LIVE_SIZE is made, ms */
const DRAFT_SIZE = 17, DRAFT_REST = 90;
/** a still's own cube, which its export is drawn through too */
const STILL_CUBE = 65;
/** @type {Map<string, Promise<{ size: number, data: Float32Array, key: string } | null>>} each grade's live LUT, by its ask */
const liveGrades = new Map();
/** @type {Map<number, (said: { size: number, data: Float32Array, rough?: boolean, stages?: unknown, view?: unknown } | null) => void>} */
const liveWaiting = new Map();
/** The workers that bake: one for the grades as they are written, one for those an editor is changing, which never wait for the others. @type {Record<'written' | 'drafts', Worker | null>} */
const liveWorkers = { written: null, drafts: null };
let liveAsked = 0;
/** `what` asked of a worker (color/live-worker.mjs), each answer given to `heard` (null: it could not be made): the number it was asked under, 0 where there is no worker. */
function askWorker(of, what, heard) {
  try {
    if (!liveWorkers[of]) {
      liveWorkers[of] = new Worker(new URL('./color/live-worker.mjs', import.meta.url), { type: 'module' });
      liveWorkers[of].onmessage = ({ data }) => {
        const waits = liveWaiting.get(data.id);
        if (!data.rough) liveWaiting.delete(data.id);
        waits?.(data.error ? null : data);
      };
    }
  } catch { heard(null); return 0; }
  const id = ++liveAsked;
  liveWaiting.set(id, heard);
  liveWorkers[of].postMessage({ id, ...what });
  return id;
}
/** A LUT asked of a worker, named `key`; null when it cannot be made. */
const fromWorker = (what, key, of = 'written') => new Promise((done) => {
  askWorker(of, what, (said) => done(said ? { size: said.size, data: said.data, key, ...(said.stages ? { stages: said.stages, view: said.view } : {}) } : null));
});
/** Clip `c` drawn through its grade `ask` once that is baked, the one before until then. */
function bakedFor(c, ask) {
  return liveGrade(ask).then((lut) => {
    if (!c.awake || c.graded !== ask || c.playsCopy === true && c.gradedSrc) return;
    c.liveLut = lut;
    c.liveFor = ask;
    window.__filmEditor.redraw?.();
  });
}
/** Files (urls) baked into one live LUT by the worker, `texts` read in place of those it names; null when it cannot be. */
const liveBake = (files, texts = {}, key = '', { picture = false, size = LIVE_SIZE } = {}) => fromWorker({ files, size, texts, picture }, key);

/*
 * A grade an editor is changing is asked for as fast as the hand moves, faster than a table of it is made. One is made
 * at a time, of the grade asked for last, a clip on screen before one that is not, and every one made is shown: the
 * picture is never further behind the hand than one table takes. First comes a rough table, in a few milliseconds, then,
 * as soon as the hand rests, the whole one (color/draft.mjs).
 */
/** @type {Map<object, { files: string[], texts: Record<string, string>, picture: boolean, token: number, show: (lut: { size: number, data: Float32Array, key: string }) => void, over: () => void }>} the grade asked for last of each clip, not begun yet */
const draftsWaiting = new Map();
let draftBaking = false;
/**
 * Clip `c`'s grade as an editor has it: `files` (urls), `texts` in the place of those it changed. `show` is given each
 * table made of it, until the clip's drafts are over (draftsOver). Resolved once it is shown first, or will not be.
 */
function bakeDraft(c, files, texts, show, picture = false) {
  const token = c.drafting = (c.drafting ?? 0) + 1;
  draftsWaiting.get(c)?.over();
  draftsWaiting.delete(c);
  return new Promise((over) => {
    draftsWaiting.set(c, { files, texts, picture, token, show, over: () => over(undefined) });
    void nextDraft();
  });
}
/** Nothing asked of clip `c`'s drafts before now is shown any more. */
function draftsOver(c) {
  c.draftFloor = c.drafting = (c.drafting ?? 0) + 1;
  draftsWaiting.get(c)?.over();
  draftsWaiting.delete(c);
}
async function nextDraft() {
  if (draftBaking || !draftsWaiting.size) return;
  const c = [...draftsWaiting.keys()].find((x) => x.shown) ?? draftsWaiting.keys().next().value;
  const { files, texts, picture, token, show, over } = draftsWaiting.get(c);
  draftsWaiting.delete(c);
  draftBaking = true;
  try {
    const read = await Promise.all(files.map(async (href) => ({ name: new URL(href).pathname, text: texts[href] ?? await readPictureText(href) })));
    liveWaiting.delete(c.draftAsk);
    await new Promise((rough) => {
      c.draftAsk = askWorker('drafts', { clip: c.id, draft: { files: read, picture } }, (said) => {
        if (said && token > (c.draftFloor ?? 0)) show({ size: said.size, data: said.data, key: `draft:${c.id}` });
        rough(undefined);
      });
    });
  } catch { /* a file that is gone: the picture stays as it was */ }
  over();
  draftBaking = false;
  void nextDraft();
}
/** The files a grade's ask names, as urls. */
const askFiles = (ask) => new URLSearchParams(ask).getAll('lut').map((lut) => new URL(lut, location.href).href);
function liveGrade(ask) {
  /* steadied alone: nothing to draw live, the video as it is until its copy is made */
  if (!askFiles(ask).length) return Promise.resolve(null);
  if (!liveGrades.has(ask)) {
    liveGrades.set(ask, liveBake(askFiles(ask), {}, ask).then((lut) => {
      /* the clips playing this grade's video as it is get it at the next frame drawn */
      let any = false;
      for (const c of clips) if (c.kind === 'video' && c.graded === ask && !c.gradedSrc) { c.liveLut = lut; c.liveFor = ask; any = true; }
      if (any) window.__filmEditor.redraw?.();
      return lut;
    }));
  }
  return liveGrades.get(ask);
}

/**
 * Clip `c` drawn through its grade as written again: its grade's files read anew (one changed on disk), and once they
 * are baked, the grade an editor showed meanwhile (`c.draft`) let go of and the clip woken again, so its graded copy is
 * asked for anew. Nothing between the two grades is drawn: the draft stays until the written one is ready, and one the
 * hand has gone on to since stays after it.
 */
function regrade(c) {
  const ask = gradeAsk(c.row), drafted = c.drafting ?? 0;
  const token = c.settling = (c.settling ?? 0) + 1;
  const done = (lut) => {
    if (c.settling !== token) return;
    c.settling = 0;
    if (ask) { c.liveLut = lut; c.liveFor = ask; }
    const newer = (c.drafting ?? 0) !== drafted;
    if (newer && c.draft) { if (ask) c.graded = ask; return; }
    if (!newer) draftsOver(c);
    c.draft = null;
    if (playsOwn(c)) { gradeHere(c); return; }
    /* one whose color moves goes on playing its own file, where that is what it is drawn from */
    const other = c.awake && !(c.color && !ask && !c.graded);
    if (ask) c.graded = ask;
    if (other) exchange(c);
    window.__filmEditor.redraw?.();
  };
  if (c.color) { void colorNow(c).then(() => done(null)); return; }
  if (!ask) { done(null); return; }
  liveGrades.delete(ask);
  void liveGrade(ask).then(done);
}

/**
 * Clip `c`, which plays its own file (playsOwn), graded from now on as its row says: drawn through its grade as soon as
 * that is baked, through the one before until then, and given its graded copy once it is there. Its file is not loaded
 * again: the picture went with it at each color let go of.
 */
function gradeHere(c) {
  const ask = c.graded = gradeAsk(c.row);
  invalidateComposite(c);
  if (!ask) c.liveLut = c.liveFor = null;
  else {
    void bakedFor(c, ask);
    if (splitAt == null || c.color) copyOf(c, ask);
  }
  window.__filmEditor.redraw?.();
}
/** How long an editor leaves a clip's color as it is before a copy of it is made, ms: a hand goes on from one slider to
    the next, and every copy begun takes the computer away from the picture under it. */
const COPY_CALM = 2000;
/** Clip `c`, drawn from its own file, given its graded copy once there is one. */
function copyOf(c, ask) {
  const wait = (c.draftedAt ?? -Infinity) + COPY_CALM - performance.now();
  clearTimeout(c.copyLater);
  if (wait > 0) { c.copyLater = setTimeout(() => { if (playsOwn(c) && c.graded === ask) copyOf(c, ask); }, wait); return; }
  void gradeOf(ask).then((copy) => { if (copy && playsOwn(c) && c.graded === ask && !heldOwn(c) && (splitAt == null || c.color)) playCopy(c, ask, copy); });
}
/** Clip `c` given its graded copy. One playing keeps the file it plays, drawn through its grade, until the film stops: a
    film does not stand still for it. */
function playCopy(c, ask, copy) {
  if (LIVE_PREVIEW() && c.shown && !c.el.paused) { c.copyWaits = { ask, ...copy }; return; }
  // An exact first frame can still be waiting on the original. A redraw queues
  // behind it, so install the replacement now instead of leaving an empty video.
  const want = c.lastWant ?? c.wokeAt;
  exchange(c);
  if (c.shown) void wake(c, want, copy).catch(() => {});
  window.__filmEditor.redraw?.();
}

/** the grades whose copies are being made, asked again until they are */
const polling = new Set();
function pollGrade(ask) {
  if (polling.has(ask)) return;
  polling.add(ask);
  const again = async () => {
    const said = await askGrade(ask);
    heard(ask, said);
    if (said?.making) { setTimeout(again, GRADE_POLL_MS); return; }
    polling.delete(ask);
    if (!said?.src) return;
    /* Release the original and switch visible clips to the copy immediately. */
    const href = new URL(said.src, location.href).href;
    for (const c of clips) {
      if (c.kind !== 'video' || !c.awake || c.graded !== ask || c.gradedSrc === href || heldOwn(c) || (splitAt != null && !c.color)) continue;
      playCopy(c, ask, { href, from: Number(said.from) || 0 });
    }
  };
  setTimeout(again, GRADE_POLL_MS);
}

/*
 * A clip whose color moves (SPEC.md §1, `--color-exposure`…; color-motion.mjs) has no one grade to make a copy with or
 * to bake: what it is at a few moments of the move is, a table each, by the worker that bakes live grades, and every
 * picture is drawn through the two tables round its moment, so much of one and so much of the other (video-lut.mjs).
 * The same in a preview and an export, finer there. Its own file plays; where something is done to its picture before
 * that (its noise taken out, a camera's footage made what the screen shows: copyLutsOf), the copy of that. A page is
 * drawn through its filter as it is at each moment, worked out right then (pageColor).
 *
 * A clip some layers of whose color work in a part of its picture alone (`--of-place`) is drawn the same way, though
 * nothing of it moves: its tables are of the grade's parts (color/placed.mjs), and each such layer's place is drawn for
 * the picture shown (layer-mask.mjs), moving with its keyframes and with the people in it. An editor's grade of such a
 * clip not written yet is drawn so too, from its files' texts and its style (`c.colorDraft`), and so is what one of its
 * layers works on (`c.colorView`, the layer's number). A page's picture is not taken apart: its layers with a place are
 * left out.
 */
/** A table's size, and the bytes of them kept, those used last. */
const COLOR_SIZE = EXACT_HOST ? 65 : LIVE_SIZE, COLOR_ROOM = 96 * 1024 ** 2;
/** How far before the playhead comes to them tables are made, s. */
const COLOR_AHEAD = 20;
/** How long a still moment waits for its first table, ms: its picture is shown as its file is after that. */
const COLOR_WAIT = 1500;
/** @type {Map<string, { size: number, data: Float32Array, key: string }>} the tables, by their grade and what its numbers say, the last used last */
const colorTables = new Map();
/** @type {Map<string, Promise<{ size: number, data: Float32Array, key: string } | null>>} those being made */
const colorAsked = new Map();
/** Grades by their files' texts, each a short name. */
const colorGrades = new Map();
let colorGrade = 0;
function colorName(text) {
  const name = colorGrades.get(text) ?? `color:${++colorGrade}`;
  colorGrades.delete(text);
  colorGrades.set(text, name);
  if (colorGrades.size > 64) colorGrades.delete(colorGrades.keys().next().value);
  return name;
}
/** @type {[typeof import('./color/page-grade.mjs'), typeof import('./color/moving.mjs')] | null} what draws a page's */
let colorPages = null;

/**
 * Clip `c`'s color read again after its row, the film's keyframes or (`anew`) its grade's files changed: `c.color`, null
 * when it does not move. What was drawn stays until its first table is there.
 */
function recolor(c, anew = false) {
  const draft = c.colorDraft ?? null, view = c.colorView ?? null, row = colorRow(c), drawn = !c.missing && (c.kind === 'video' || c.kind === 'still');
  const luts = c.kind === 'video' ? lutsOf(row) : pictureLutsOf(row);
  const places = drawn ? placedLayers(row, luts) : new Map();
  /* what a layer works on is shown before it does anything there */
  if (drawn && view != null && !places.has(view)) { const place = placesOf(row.style).get(view); if (place) places.set(view, place); }
  finishesOf(c, row, luts, places);
  if (!(drawn && [...places.values()].some((p) => p.shape === 'person'))) forgetPeople(c);
  const motion = (!draft && keyframesColor && c.kind !== 'sound' && !c.missing ? colorMotion(row, filmKeyframes, c.span.length) : null)
    ?? (places.size || (drawn && (draft || view != null)) ? STILL_COLOR : null);
  if (!motion) {
    if (!c.color) return;
    const { last, on } = c.color;
    c.color = null;
    if (c.kind === 'video') c.liveLut = last;
    if (c.kind === 'still' && on) c.pictureLut = last;
    if (c.kind !== 'video' && !c.pictureDraft) regradePicture(c);
    return;
  }
  const picture = c.kind !== 'video';
  const { first, then } = movingChain(luts, c.id, motion.parts, [...new Set([...places.keys(), ...(view != null ? [view] : [])])]);
  const nows = motion.times.map(motion.at);
  const key = JSON.stringify([first, then, nows, view, draft?.texts ?? null, draft?.size ?? null]);
  if (!anew && c.color?.key === key) {
    /* its tables are the same: where its layers work may not be */
    Object.assign(c.color, { motion, places });
    if (c.shown) { if (picture) redrawStill(c); window.__filmEditor.redraw?.(); }
    return;
  }
  const color = { key, motion, nows, picture, places, view, drawn: new Map(), copy: null, own: null, failed: false, last: c.color?.last ?? (picture ? c.pictureLut : c.draft ?? c.liveLut) ?? null, on: false, shown: '', ready: null };
  color.ready = readColor(c, color, first, then, draft).catch((e) => {
    color.failed = true;
    if (c.color === color) console.warn(`clip "${c.id}": its color could not be read (${e instanceof Error ? e.message : e})`);
  });
  c.color = color;
  if (picture) regradePicture(c);
}
/**
 * Clip `c` drawn as an editor has its color and has not written it (`draft`: its style, the texts it has of its files, by
 * their urls, and how fine its tables are; null: as its row says), and what one of its layers works on instead of the picture (`view`).
 */
function colorDrafted(c, draft, view = c.colorView ?? null) {
  if (!draft && !c.colorDraft && view === (c.colorView ?? null)) return;
  const held = heldOwn(c);
  c.colorDraft = draft;
  c.colorView = view;
  recolor(c);
  if (c.kind === 'video') playsAs(c, held);
}
/** Clip `c` given the file it is to play now, when what an editor shows on it is another than was (`held`: heldOwn, before). */
function playsAs(c, held) {
  invalidateComposite(c);
  if (c.awake && held !== heldOwn(c)) {
    if (playsOwn(c)) { if (held) gradeHere(c); }
    else if (held || c.gradedSrc) exchange(c);
  }
  window.__filmEditor.redraw?.();
}
/** Whether an editor's grade of clip `c` is of parts: some of its layers have a place, or what one works on is shown. */
const inParts = (c, style) => c.colorView != null || placedLayers({ id: c.id, style }, (c.kind === 'video' ? lutsOf : pictureLutsOf)({ ...c.row, style })).size > 0;
/** What a clip's color is read from: its row, or an editor's not written yet. */
const colorRow = (c) => (c.colorDraft ? { ...c.row, style: c.colorDraft.style } : c.row);
/** Whether an editor shows something on `c` that its graded copy is not made for: it plays its own file meanwhile. */
const heldOwn = (c) => Boolean(c.draft || ((c.colorDraft || c.colorView != null) && gradeAsk(colorRow(c), c.colorView ?? null) !== gradeAsk(c.row)));
/**
 * The layers of `c`'s color whose finish is a filter on the whole of it, in their order (`c.finishes`): not of one that
 * has a place (drawn with the layer: placeLut), nor of one put out. That is said in the layer's file: it is read when the
 * clip has a finish at all, and an exact frame waits for it (`c.finishReady`).
 */
function finishesOf(c, row, luts, places) {
  const own = ownNumbers(luts), all = own.includes(1) ? own : [1, ...own];
  const say = (out) => { c.finishesOut = out; c.finishes = all.filter((n) => !out.has(n) && !places.has(n)); };
  say(c.finishesOut ?? new Set());
  const token = c.finishToken = (c.finishToken ?? 0) + 1;
  c.finishReady = null;
  if (!own.length || !(headFinished || keyframesFinished || FINISHED.test(row.style ?? ''))) { say(new Set()); return; }
  const read = Promise.all(own.map(async (n) => {
    const { isOff } = await import('./color/moving.mjs'), href = url(ownIn(luts, c.id, n)).href;
    return isOff(c.colorDraft?.texts?.[href] ?? await readPictureText(href).catch(() => '')) ? n : 0;
  })).then((out) => {
    if (c.finishToken !== token) return;
    c.finishReady = null;
    const now = new Set(out.filter(Boolean)), other = [...now].join() !== [...c.finishesOut].join();
    say(now);
    if (other) { if (c.shown && c.fadeT != null) finishAt(c, c.fadeT); window.__filmEditor.redraw?.(); }
  });
  c.finishReady = read;
}
/** The files a color goes through, read (`draft`: what an editor has not written yet, its texts of some of them): as its copy is drawn (`copy`), and as its own file is while there is none (`own`). */
async function readColor(c, color, first, then, draft) {
  const text = (f) => {
    const drafted = f.url ? draft?.texts[url(f.url).href] : null;
    if (drafted != null) return drafted;
    if (!f.url) return f.standard ? readPictureText(new URL(`./color/transforms/${f.standard}`, import.meta.url).href) : null;
    const at = url(f.url);
    if (at.origin !== location.origin) throw new Error(`${f.url}: not in the film's folder`);
    return readPictureText(at.href);
  };
  if (c.kind === 'page') colorPages ??= await Promise.all([import('./color/page-grade.mjs'), import('./color/moving.mjs')]);
  const files = await Promise.all(then.map(async (f) => ({ ...f, text: await text(f) })));
  const way = (list) => {
    const size = draft ? draft.size : COLOR_SIZE, key = colorName(JSON.stringify([color.picture, color.view, size, list]));
    return { key, size, files: list, names: color.nows.map((now) => `${key} ${JSON.stringify(now)}`), failed: false, of: draft ? 'drafts' : 'written' };
  };
  const copy = way(files);
  color.own = first.length ? way([{ name: first[0], url: first[0], text: await text({ url: first[0] }) }, ...files.slice(1)]) : copy;
  color.copy = copy;
}
const colorWay = (c) => (c.kind === 'video' && !c.gradedSrc ? c.color.own : c.color.copy);
/** Table `i` of a color, made when it is not there; null when it cannot be. */
function askTable(c, way, i) {
  const name = way.names[i], have = colorTables.get(name);
  if (have) return Promise.resolve(have);
  if (!colorAsked.has(name)) {
    colorAsked.set(name, fromWorker({ moving: { key: way.key, files: way.files, size: way.size, picture: c.color.picture, view: c.color.view }, now: c.color.nows[i] }, name, way.of).then((table) => {
      if (!table) { way.failed = true; return null; }
      colorTables.set(name, table);
      for (const old of colorTables.keys()) { if (colorTables.size * table.data.byteLength <= COLOR_ROOM) break; colorTables.delete(old); }
      return table;
    }).finally(() => colorAsked.delete(name)));
  }
  return colorAsked.get(name);
}
/** The second of its own a clip was last drawn at. */
const colorTime = (c) => (c.fadeT ?? shownT ?? c.at) - c.at;
/** The tables clip `c` is drawn through at the moment it is at, made: what an exact frame waits for. */
async function colorNow(c) {
  const { color } = c;
  await color.ready;
  if (c.color !== color || color.failed || c.kind === 'page') return;
  const way = colorWay(c), [a, b] = betweenTimes(color.motion.times, colorTime(c));
  await Promise.all([askTable(c, way, a), askTable(c, way, b)]);
  if (EXACT_HOST && b + 1 < way.names.length) void askTable(c, way, b + 1);
}
/**
 * The LUT clip `c` is drawn through at the moment it is at: its two tables round it, or, until they are made, the
 * nearest there are; before the first, what it was drawn through last.
 */
function colorLut(c) {
  const { color } = c, way = color.copy && colorWay(c);
  if (!way || color.failed) return color.failed ? null : color.last;
  const { times } = color.motion, t = colorTime(c), [lo, hi] = betweenTimes(times, t);
  let a = lo, b = hi;
  while (a >= 0 && !colorTables.has(way.names[a])) a--;
  while (b < times.length && !colorTables.has(way.names[b])) b++;
  const from = colorTables.get(way.names[a]), to = colorTables.get(way.names[b]);
  if (!from && !to) return color.last;
  /* used last: those furthest from the playhead go first */
  for (const table of [from, to]) if (table) { colorTables.delete(table.key); colorTables.set(table.key, table); }
  const k = from && to && from !== to ? Math.min(1, Math.max(0, (t - times[a]) / (times[b] - times[a]))) : 0;
  /* a clip's effects go on from one picture to the next while it is one color (gradeForEffects) */
  const moving = `${way.key} ${color.key}${a === lo && b === hi ? '' : ' at first'}`;
  return (color.last = placeLut(c, { ...(from ?? to), over: k > 0 ? to : null, k, moving }));
}
/** Whether the frame drawn last is one of the film playing. */
let playsNow = false;
/** The most pixels a place is drawn with on its long side. */
const PLACE_SIDE = EXACT_HOST ? 2048 : 1280;
/** `lut` with the places of its layers as they are now, drawn for the picture `c` shows; as it is when it has none. */
function placeLut(c, lut) {
  const { color } = c;
  if (!lut.stages || !color.places.size) return lut;
  const el = c.el, picture = c.kind === 'video' ? { w: el.videoWidth, h: el.videoHeight } : { w: el.naturalWidth, h: el.naturalHeight };
  if (!picture.w || !picture.h) return lut;
  const masks = new Map(), finish = [], words = [], t = colorTime(c);
  for (const [n, place] of placesNow(color.places, color.motion, t)) {
    if (place.shape === 'person' && !EXACT_HOST) void findPeople(c, { playing: playsNow, then: () => { redrawStill(c); window.__filmEditor.redraw?.(); } });
    const drawn = drawPlace(place, picture, PLACE_SIDE, place.shape === 'person' ? peopleIn(c) : null, color.drawn.get(n) ?? null);
    if (!drawn) { words.push(`${n}?`); continue; }
    color.drawn.set(n, drawn);
    masks.set(n, drawn.canvas);
    words.push(`${n}${drawn.key}`);
    if (color.view != null || c.finishesOut?.has(n) || !(headFinished || keyframesFinished || FINISHED.test(c.css ?? '') || FINISHED.test(colorRow(c).style ?? ''))) continue;
    const shown = c.kind === 'video' ? Math.min(1, LIVE_SIDE / Math.max(picture.w, picture.h)) : 1, wide = pictureWide(c, picture);
    const size = { w: Math.round(picture.w * (EXACT_HOST ? 1 : shown)), h: Math.round(picture.h * (EXACT_HOST ? 1 : shown)), wide };
    const how = layerFinish(c, n, stage, t, size);
    if (how) { finish.push({ filter: how.filter, mask: drawn.canvas }); words.push(how.key); }
  }
  return { ...lut, places: { key: words.join(' '), masks, finish } };
}
/** How wide the picture of `c` shows on the stage, px. */
function pictureWide(c, picture) {
  const box = c.placed && c.placed.w > 0 ? c.placed : stage, fit = getComputedStyle(c.el).objectFit;
  return picture.w * (fit === 'contain' || fit === 'scale-down' ? Math.min : Math.max)(box.w / picture.w, box.h / picture.h);
}
/** The people in the very picture `c` shows found, when a layer of its color works on them: what an exact frame waits for. */
async function peopleNow(c) {
  if (c.color && !c.color.failed && [...c.color.places.values()].some((p) => p.shape === 'person')) await findPeople(c, { exact: true });
}
let colorBusy = false, colorsAt = 0;
/** The tables the clips on at `t` and those coming on need, made one at a time, the nearest first. */
function colorsAhead(t) {
  colorsAt = t;
  if (colorBusy || EXACT_HOST || ungraded) return;
  let next = null, nearest = COLOR_AHEAD;
  for (const c of pictureClips) {
    if (!c.color?.copy || c.color.failed || c.kind === 'page' || c.hidden || c.disabled || c.at > t + COLOR_AHEAD || c.end < t) continue;
    const way = colorWay(c), { times } = c.color.motion;
    if (way.failed) continue;
    const pair = activeAt(c, t) ? betweenTimes(times, t - c.at) : [-1, -1];
    for (let i = 0; i < times.length; i++) {
      if (colorTables.has(way.names[i])) continue;
      const ahead = c.at + times[i] - t, far = i === pair[0] || i === pair[1] ? -1 : ahead >= 0 ? ahead : 2 - ahead;
      if (far < nearest) { nearest = far; next = { c, way, i }; }
    }
  }
  /* no room: only what is about to be drawn */
  if (!next || (nearest > 1 && (colorTables.size + 1) * COLOR_SIZE ** 3 * 12 > COLOR_ROOM)) return;
  colorBusy = true;
  void askTable(next.c, next.way, next.i).finally(() => {
    colorBusy = false;
    if (nearest < 0 && next.c.shown) window.__filmEditor.redraw?.();
    colorsAhead(colorsAt);
  });
}
/** Page `c`'s filter as its color is at the moment it is at. */
function pageColor(c) {
  const { color } = c;
  if (!color.copy || color.failed || !color.on || c.pictureDraft || !colorPages) return;
  const now = color.motion.at(colorTime(c)), key = JSON.stringify(now);
  if (color.shown === key) return;
  color.shown = key;
  const [grade, moving] = colorPages;
  pageGrade = grade;
  const got = grade.pageStages(moving.gradeAt(color.copy.files.filter((f) => !grade.leftOut(f.url ?? f.name)), now));
  c.pictureSkipped = got?.skipped ?? [];
  c.pictureStages = got?.stages.length ? got.stages : null;
  showPictureGrade(c);
}
/** Whether clip `c`'s picture is drawn through a LUT here, or is about to be. */
const drawnHere = (c) => Boolean(clipLut(c)) || Boolean(c.color && !c.color.failed && !ungraded && !renderOn);

/*
 * A page or a still graded by LUTs (its style's --of-lut, SPEC.md) is drawn through an SVG filter the browser applies
 * to its element (color/page-grade.mjs): its picture is what the screen shows already, so the grade's layers work on
 * it in ACEScct without the input and output a camera's footage needs. The same in a preview and an export: a frame
 * drawn exactly waits for the clip's filter. The grade's files are read once each, and again when they change on disk
 * (regraded); an editor's grade not written yet (stage.grade) is drawn from its texts at once.
 */
/** @type {typeof import('./color/page-grade.mjs') | null} */
let pageGrade = null;
/** @type {Promise<typeof import('./color/page-grade.mjs')> | null} */
let pageGradeLoading = null;
let pictureGrades = 0;
/** @type {Map<string, Promise<string>>} the texts of grade files read for pages and stills, by url */
const pictureTexts = new Map();
const readPictureText = (/** @type {string} */ href) => {
  if (!pictureTexts.has(href)) {
    const read = fetch(href, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`${href}: ${r.status}`))));
    read.catch(() => pictureTexts.delete(href));
    pictureTexts.set(href, read);
  }
  return /** @type {Promise<string>} */ (pictureTexts.get(href));
};
/** The files a page or a still is graded by, as urls of the film's site; none from another site (not this page's to read). */
function pictureFiles(row) {
  const luts = pictureLutsOf(row), placed = [...placedLayers(row, luts).keys()].map((n) => ownIn(luts, row.id ?? '', n));
  const files = luts.filter((f) => !placed.includes(f)).map((f) => url(f));
  return files.every((u) => u.origin === location.origin) ? files.map((u) => u.href) : [];
}
/**
 * Clip `c` (a page or a still) graded as its row says, or as an editor has it (`draft`: its files, urls, and the texts
 * it has of them): its filter made, and put on it. A frame drawn exactly waits for it (`c.gradePending`). A clip whose
 * file is not read (an export of a part of the film: load) is graded in the loading's first turn, before there is a
 * `__filmEditor` to ask for a redraw.
 */
function regradePicture(c, draft = null) {
  const files = draft?.files ?? pictureFiles(c.row);
  c.gradeKey = pictureFiles(c.row).join(' ');
  c.pictureDraft = Boolean(draft);
  const token = c.pictureToken = (c.pictureToken ?? 0) + 1;
  /** It is drawn so from now on, whatever an editor asked before. */
  const drawn = (lut, stages) => { draftsOver(c); c.pictureLut = lut; c.pictureStages = stages; showPictureGrade(c); redrawStill(c); };
  if (c.color && !draft) {
    /* its color moves (colorLut, pageColor): what it was drawn through stays until it can be drawn so */
    const { color } = c;
    c.pictureDraft = c.pictureHeld ?? false;
    const made = colorNow(c).then(() => {
      if (c.pictureToken !== token || c.color !== color) return;
      c.pictureDraft = c.pictureHeld = false;
      color.on = true;
      color.shown = '';
      draftsOver(c);
      c.pictureStages = c.pictureLut = null;
      if (c.kind === 'page' && !color.failed) pageColor(c); else showPictureGrade(c);
      redrawStill(c);
    });
    c.gradePending = made.finally(() => { if (c.pictureToken === token) c.gradePending = null; });
    window.__filmEditor?.redraw?.();
    return;
  }
  c.pictureHeld = Boolean(draft);
  if (!files.length) { c.gradePending = null; drawn(null, null); return; }
  const made = (async () => {
    pageGrade ??= await (pageGradeLoading ??= import('./color/page-grade.mjs'));
    const { leftOut, pageStages } = pageGrade;
    const read = files.filter((href) => !leftOut(new URL(href).pathname));
    const texts = await Promise.all(read.map((href) => draft?.texts?.[href] ?? readPictureText(href)));
    if (c.pictureToken !== token) return;
    const got = pageStages(read.map((href, i) => ({ name: new URL(href).pathname, text: texts[i] })));
    c.pictureSkipped = got?.skipped ?? [];
    /* a still whose grade has what the filter cannot draw is drawn through all of it, baked into a cube */
    const cube = c.kind === 'still' && c.pictureSkipped.length > 0;
    if (cube && draft) {
      const show = (lut) => { c.pictureLut = lut; c.pictureStages = null; showPictureGrade(c); redrawStill(c); };
      await bakeDraft(c, read, Object.fromEntries(read.map((href, i) => [href, texts[i]])), show, true);
      return;
    }
    const lut = cube ? await stillCube(c, read, texts) : null;
    if (c.pictureToken !== token) return;
    drawn(lut, !lut && got?.stages.length ? got.stages : null);
  })().catch((e) => {
    if (c.pictureToken !== token) return;
    drawn(null, null);
    console.warn(`clip "${c.id}": its grade could not be read (${e instanceof Error ? e.message : e})`);
  });
  c.gradePending = made.finally(() => { if (c.pictureToken === token) c.gradePending = null; });
  window.__filmEditor?.redraw?.();
}
/**
 * Still `c`'s grade as it is written baked into a cube, finer than one an editor is changing. One at a time a clip: only
 * the last asked waits.
 */
async function stillCube(c, files, texts) {
  const token = c.pictureToken;
  while (c.cubing) await c.cubing;
  if (c.pictureToken !== token) return null;
  const baked = liveBake(files, Object.fromEntries(files.map((href, i) => [href, texts[i]])), `still:${token}:${c.id}`, { picture: true, size: STILL_CUBE });
  c.cubing = baked;
  try { return await baked; } finally { c.cubing = null; }
}
/** Clip `c`'s filter on its element as it is now (or taken off: none, or every grade left off), before its own CSS filter. */
function showPictureGrade(c) {
  if (!c.el) return;
  const stages = ungraded ? null : c.pictureStages;
  if (!stages || !pageGrade) {
    if (c.gradeEl) { c.gradeEl.remove(); c.gradeEl = null; filtersOn(c); }
    return;
  }
  const id = c.gradeId ??= `of-grade-${++pictureGrades}`;
  if (!c.gradeEl) {
    c.gradeEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    c.gradeEl.setAttribute('aria-hidden', 'true');
    c.gradeEl.style.cssText = 'position: absolute; width: 0; height: 0; overflow: hidden; pointer-events: none';
    document.body.append(c.gradeEl);
  }
  c.gradeEl.innerHTML = pageGrade.filterMarkup(stages, id, { split: splitAt });
  filtersOn(c);
}

/** The most pixels a still drawn through its grade's cube has on its long side. */
const STILL_SIDE = 8192;
/**
 * Still clip `c` drawn through its grade's cube (`c.pictureLut`, see regradePicture) in its place, at about the size it
 * shows at: larger where it moves (it may be brought nearer), in steps, so that a box pulled is not drawn anew at every
 * pixel. Its own picture when it has no cube. Where its effects show, drawn from it (stillEffects), it stays off the
 * page: only the stage behind it may be filled with it.
 */
function gradeStill(c) {
  if (c.kind !== 'still') return;
  const shown = !videoEffectsShown(c), lut = stillLut(c);
  if (!lut || !c.el.naturalWidth || !(shown || fills(c))) { clearVideoLut(c); return; }
  const { naturalWidth: w, naturalHeight: h } = c.el;
  const fit = getComputedStyle(c.el).objectFit;
  const k = (fit === 'contain' || fit === 'scale-down' ? Math.min : Math.max)(c.w / w, c.h / h);
  const wanted = Math.max(w, h) * k * Math.max(1, window.devicePixelRatio) * (c.moves ? 2 : 1);
  drawPictureLut(c, lut, Math.min(STILL_SIDE, 512 * 2 ** (Math.ceil(2 * Math.log2(Math.max(1, wanted / 512))) / 2)), shown);
}
/** The cube a still is graded by here; null where the filter on it draws its grade, or every grade is left off. */
const stillLut = c => (ungraded ? null : c.color?.on && !c.pictureDraft ? colorLut(c) : c.pictureLut ?? null);
/** Still `c` on screen drawn again after its grade changed: that, its effects from it, and the stage behind it. */
function redrawStill(c) {
  if (c.kind !== 'still' || !c.shown) return;
  gradeStill(c);
  if (videoEffectsOn(c)) void stillEffects(c);
  drawFill(c, stage);
}

/*
 * A clip's picture as it is on screen, small, for an editor's scopes to read (stage.scope), in the film's own numbers, those
 * an export has: taken from the chip once it is small, never at its own size, and each pixel one of the picture's own, so
 * that no color shows there that is not in it.
 */
/** The most pixels it has on its long side. */
const SCOPE_SIDE = 384;
/** @type {{ small: HTMLCanvasElement, read: CanvasRenderingContext2D } | null} where it is made small, on the chip, and where it is read from there */
let scoped = null;
/** Each picture's own number, for one to be told from the next. */
const scopeNames = new WeakMap();
let scopeNamed = 0;
const scopeName = (/** @type {object | null | undefined} */ of) => { if (!of) return 0; if (!scopeNames.has(of)) scopeNames.set(of, ++scopeNamed); return scopeNames.get(of); };
/** What clip `c` shows now: its element, its size, what its colors go through, and a name for it as it is; null while it shows none that is ready. */
function scopeOf(c) {
  if (!c.shown || !c.el) return null;
  const seen = (/** @type {HTMLCanvasElement | null | undefined} */ canvas) => (canvas?.isConnected && canvas.style.visibility === 'visible' ? canvas : null);
  const drawn = seen(lutPicture(c)), effects = drawn ? null : seen(effectsPicture(c)), el = drawn ?? effects ?? (c.kind === 'video' ? previewSurface(c) : c.el);
  const w = el.videoWidth || el.naturalWidth || el.width, h = el.videoHeight || el.naturalHeight || el.height;
  if (!w || !h || el.seeking || el.readyState < 2) return null;
  const { frames, sourceTime } = effects ? videoEffectsState(c) : {}, filter = el === c.el ? colorsFilter(c) : '';
  return { el, w, h, filter, name: [scopeName(el), scopeName(drawn && lutDrawn(c)), frames, sourceTime, el.currentTime, el.currentSrc, filter, filter && scopeName(c.pictureStages), splitAt, c.frame].join(' ') };
}
/** That picture, read. */
async function scopePicture({ el, w, h, filter, name }) {
  const k = Math.min(1, SCOPE_SIDE / Math.max(w, h)), sw = Math.max(1, Math.round(w * k)), sh = Math.max(1, Math.round(h * k));
  if (!scoped) {
    const read = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!read) return null;
    scoped = { small: document.createElement('canvas'), read };
  }
  const { small, read } = scoped, on = small.getContext('2d');
  if (!on) return null;
  /* sized anew each time: clear, and its filter none, so one of the same name is looked up again */
  small.width = sw; small.height = sh;
  on.imageSmoothingEnabled = false;
  if (filter) on.filter = filter;
  on.drawImage(el, 0, 0, sw, sh);
  const taken = await createImageBitmap(small);
  read.canvas.width = sw; read.canvas.height = sh;
  read.drawImage(taken, 0, 0);
  taken.close();
  return { w: sw, h: sh, data: read.getImageData(0, 0, sw, sh).data, seen: name };
}

/**
 * Clip `c` drawn through its grade in the page (video-lut.mjs) while it plays its video as it is: an editor's grade not
 * written yet (`c.draft`), else its color as it moves (colorLut), else its grade's own LUT while its graded copy is made
 * (`c.liveLut`). Live effects use
 * the same LUT as input. A graded copy already contains the look, and an export waits for that copy.
 */
const clipLut = c => ungraded || renderOn ? null : c.draft ?? (c.color ? colorLut(c) : c.awake && c.graded && !c.gradedSrc ? c.liveLut : null);
const liveEffects = (c, when, playing = false, scrub = false) => drawVideoEffects(c, when, false, {
  playing, scrubPicture: scrub ? heldAt : undefined, lut: gradeForEffects(c, clipLut(c)),
});
/** A still's effects (its background out, its retouching): drawn once from its one picture, a moving one's from each. */
async function stillEffects(c, { exact = false, playing = false, ahead = false } = {}) {
  await drawVideoEffects(c, c.anim ? c.anim.starts[c.frame ?? 0] / 1000 : 0, exact, { playing: playing && Boolean(c.anim), ahead, lut: gradeForEffects(c, stillLut(c)) });
  if (c.shown) gradeStill(c);
}
/** How long before a still comes on its effects are begun, and how long it keeps them off screen, s. */
const STILL_EFFECTS_AHEAD = 3, STILL_EFFECTS_KEPT = 8;
/** What a moment asked for waits for a still's effects, and what one of a drag does, ms: its picture mostly takes less. */
const STILL_EFFECTS_WAIT = 400, STILL_EFFECTS_DRAG = 80;
/** Begin the effects of the stills coming on soon, while the film plays, and let go of those long off screen. */
function stillsNear(t, playing) {
  for (const c of clips) {
    if (c.kind !== 'still' || c.missing || c.hidden || c.disabled || activeAt(c, t)) continue;
    const ahead = c.at - t;
    if (videoEffectsHeld(c)) { if (ahead > STILL_EFFECTS_KEPT || t - c.end > STILL_EFFECTS_KEPT) clearVideoEffects(c); }
    else if (playing && ahead > 0 && ahead < STILL_EFFECTS_AHEAD && videoEffectsOn(c)) void stillEffects(c, { ahead: true });
  }
}
// Inspector changes can arrive during the held HDR frame, before the
// ordinary player has a picture. Move CSS with the visible surface. A
// pixel effect needs that same source time on the original player first.
function refreshLook(c) {
  if (!c.shown) return;
  if (c.kind === 'video') {
    // A live inspector edit can arrive between submission and presentation,
    // without a new watch(). Keep a shared picture out of followVideo,
    // which would move it into this clip's section and apply its CSS twice.
    if (invalidateComposite(c)) {
      window.__filmEditor.redraw?.();
      return;
    }
    const surface = previewSurface(c);
    const want = c.lastWant ?? c.el.currentTime;
    if (surface !== c.el) {
      if (!videoEffectsOn(c) && !drawnHere(c) && !fills(c)) {
        followVideo(c, surface);
        return;
      }
      void glance(c, want).then(async (ok) => {
        const mine = () => c.shown && c.lastWant === want && previewSurface(c) === c.el;
        if (!ok || !mine()) return;
        const drawn = liveEffects(c, want);
        gradeLive(c);
        drawFill(c, stage);
        await drawn;
        // No draw follows to take away the picture kept over it.
        if (mine()) settlePreviews(c);
      });
      return;
    }
    void liveEffects(c, want);
  }
  if (c.kind === 'still') void stillEffects(c);
  if (c.kind === 'video' || c.kind === 'still') drawFill(c, stage);
}
function gradeLive(c) {
  const lut = clipLut(c);
  /* an export's picture of a color that moves has all its file has */
  if (lut && !videoEffectsOn(c) && drawVideoLut(c, lut, EXACT_HOST && c.color ? Infinity : undefined)) return;
  clearVideoLut(c);
}

const cueing = new Set();
/** how long an edit waits for what it puts on screen; then it shows anyway, the rest drawn as it comes */
const CUE_MS = 5000;

/** @type {Map<string, Promise<number | null>>} */
const frameLengths = new Map();
/** @type {Map<string, number | null>} the ones the host has said, by the same name */
const frameKnown = new Map();
const firstPictures = new Map();
const packetClocks = new Map();
/**
 * How long a video clip's frames last, as the host that serves the film says (host.mjs, from ffprobe); null from a
 * server that cannot tell, or that does not answer within 10 s (the request or its body). Asked once a file: a null
 * stays, so a stalled lookup cannot hold this frame or the next one of the same file. The frame is drawn without it.
 * The file is named from the film's folder, as the host's other questions name one (hostFacts): a film served under
 * a folder of its site (Studio's, under its project's token) was asked by its address there, which that host looked
 * for in the film's folder and never found.
 */
function frameOf(c) {
  const src = url(c.row.src);
  /* a video from another site: not the host's to say */
  if (src.origin !== location.origin) return Promise.resolve(null);
  if (!frameLengths.has(src.pathname)) {
    frameLengths.set(src.pathname, fetch(new URL(`__film/frame-duration?of=${encodeURIComponent(fromFilm(src))}`, location.href), { signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? r.json() : null)).then((said) => {
        if (said?.firstPicture > 0) firstPictures.set(src.pathname, said.firstPicture);
        if (said?.packetTick > 0) packetClocks.set(src.pathname, { tick: said.packetTick, first: said.firstPicture ?? 0 });
        if (said?.windowsNtsc) packetClocks.set(src.pathname, { windowsNtsc: true });
        if (said?.lighter && LIVE_PREVIEW()) { lighterFiles.add(src.pathname); for (const other of clips) lighten(other); }
        return said?.seconds > 0 ? said.seconds : null;
      }).catch(() => null)
      .then((seconds) => { frameKnown.set(src.pathname, seconds); return seconds; }));
  }
  return frameLengths.get(src.pathname);
}

/**
 * Wait for a video's file for an exact frame: too long, or a file this browser does not decode (one a render could
 * not copy, see seekable.mjs), is the film's error, said by the clip. Drawn, it would show nothing: a black frame.
 */
const localVideoTimeouts = new WeakSet();
window.__filmLocalVideoTimeout = error => localVideoTimeouts.has(error);
async function loaded(c) {
  let timer;
  const late = new Promise((_, fail) => {
    timer = setTimeout(() => {
      const error = new Error(`clip "${c.id}" (${c.src}): its video did not load within ${LOAD_MS / 1000} s`);
      const video = c.el;
      if (window.filmHost?.pictureClock && !video.error && video.src && new URL(c.src, location.href).origin === location.origin &&
          new URL(video.src, location.href).origin === location.origin) localVideoTimeouts.add(error);
      fail(error);
    }, LOAD_MS);
  });
  try {
    // The grade poll can replace an in-flight decoder. Keep the same deadline
    // and wait for the video whose frame will actually be drawn.
    let pending = wake(c);
    for (;;) {
      await Promise.race([pending, late]);
      if (!c.awake || c.awake === pending) break;
      pending = c.awake;
    }
  } finally { clearTimeout(timer); }
  const error = c.el.error;
  if (error) throw new Error(`clip "${c.id}" (${c.src}): this browser can't play its video${error.message ? ` (${error.message})` : ''}`);
}

/**
 * Every clip of the film, as loaded: its element, its source's own length (`native`) and picture size, and what
 * film.html says of it now (`row`). A sound has no element. `sounds` is worked out from these, so an edit to a clip's
 * fields is applied by changing its record (see update).
 */
const clips = [];
const sounds = [];
/* Split by kind only when the edit changes. The per-frame paths use the same live records, in file
   order, without walking all the voice clips or allocating lists of every page and video each time. */
let pictureClips = [], pageClips = [], videoClips = [];
// An exact source out point (e.g. 32/30 s) and the next clip's millisecond placement (1.067 s)
// can be the same cut on the timeline. Show the incoming first picture at that boundary. Keep the
// authored placements, audio clock, and gaps between distinct timeline milliseconds intact.
function alignPictureCuts(records) {
  const ends = new Map();
  const videoStarts = new Map();
  for (const c of records) {
    if (c.kind === 'sound' || c.hidden || c.disabled || c.missing) continue;
    const rounded = Math.round(c.end * 1000) / 1000;
    if (rounded > c.end) ends.set(c.ti + ':' + rounded, c.end);
    // Records are in track order, so the last video at a time is the lowest one.
    if (c.kind === 'video') videoStarts.set(c.at, c.ti);
  }
  for (const c of records) {
    if (c.kind === 'sound') continue;
    if (ends.size) c.pictureAt = ends.get(c.ti + ':' + c.at) ?? c.at;
    // The opposite rounding direction can leave the previous shot on top of a new
    // one for a frame. Only release it for a lower video starting at that exact
    // timeline millisecond. A real overlap or an unrelated layer stays untouched.
    if (c.kind !== 'video') continue;
    const cut = Math.round(c.end * 1000) / 1000;
    if (cut > c.at && cut < c.end && videoStarts.get(cut) > c.ti) c.pictureEnd = cut;
  }
}

function setClips(records) {
  clips.splice(0, clips.length, ...records);
  pictureClips = records.filter((c) => c.kind !== 'sound');
  pageClips = pictureClips.filter((c) => c.kind === 'page');
  videoClips = pictureClips.filter((c) => c.kind === 'video');
  /* what a page clip's backdrop-filter may reach is read again (keepBlurToItsOwnPicture) */
  blurEpoch++;
  hasFootage = records.some((c) => c.kind === 'video' || c.kind === 'still');
  lengthNow = null;
}

/* With no out point, a missing source has no duration. In the editor give it the same
   temporary space as film-shape's guessedSpan. An omitted layer outside a render selection
   needs only its start. Neither value is a source duration or written back to the film. */
function placeholderSpan(row) {
  const from = row.time?.[0] ?? 0;
  const speed = clipSpeed(row);
  const length = RECOVER_PREVIEW ? 5 : 0.001;
  return { from, to: from + length * speed, speed, length };
}

/** A clip's timing, volume and placement from its film.html row (its source already loaded). */
function settle(c, row, track, ti) {
  const where = `clip "${row.id}" (${row.src})`;
  c.row = row;
  c.ti = ti;
  c.track = ti;
  c.at = row.at ?? 0;
  c.pictureAt = c.at;
  /* a hidden track's clips are loaded (an editor shows them, grayed) but neither drawn nor heard */
  c.hidden = Boolean(track.hidden);
  // A file can be present while neither the browser nor the host can read its length.
  // Only a clip without an out point depends on that length for its place in the edit.
  c.durationUnknown = RECOVER_PREVIEW && !c.missing && row.time?.length !== 2 &&
    (c.kind === 'video' || c.kind === 'sound') && !(Number.isFinite(c.native) && c.native > 0);
  c.disabled = Boolean(row.disabled || c.durationUnknown);
  c.trimOutside = false;
  try {
    c.span = (c.missing || c.durationUnknown) && row.time?.length !== 2 ? placeholderSpan(row) : clipSpan(row, c.native, where);
  } catch (error) {
    // A replaced file may have become much shorter. Keep the edit and show the usable
    // part while it is repaired. Real exports must still identify the invalid source.
    if (!RECOVER_PREVIEW || !(error instanceof MediaTrimError)) throw error;
    c.trimOutside = true;
    c.span = row.time?.length === 2 ? clipSpan(row, undefined, where) : placeholderSpan(row);
    if (c.span.from >= c.native) c.disabled = true;
    else c.span.lastSeek = lastMediaSeek(c.span.from, c.native);
  }
  c.volume = track.muted || c.hidden || c.disabled || c.missing ? 0 : (row.volume ?? 1);
  c.end = clipEnd(row, c.span.length);
  c.pictureEnd = c.end;
  lengthNow = null;
  c.fade = fittedFade(clipFade(row), c.span.length);
  /* its volume over its time, at seconds into the clip (a video's or a sound's) */
  c.levels = c.kind === 'video' || c.kind === 'sound' ? clipLevels(row, c.span) : null;
  /* how its sound is changed: what it goes through, and whether its pitch goes with its speed */
  c.audio = c.kind === 'video' || c.kind === 'sound' ? clipAudio(row) : null;
  const mix = clipMix(row);
  c.role = mix.role;
  c.chain = [...(mix.chain ?? []), ...audioSteps(c.audio)];
  recolor(c);
  /* a video whose LUTs changed lets its file go, and is given it graded as it is now when drawn next (see wake); so
     does one that plays past the part it was given its file for (a proxy of the film's parts may not have it, see
     partOf): trimmed inward, it keeps it */
  if (c.kind === 'video' && c.awake) {
    const part = !c.gradedSrc && !partHeld(partOf(row), c.part);
    if (!part && gradeAsk(row) !== c.graded && playsOwn(c)) gradeHere(c);
    else if (part || gradeAsk(row) !== c.graded) { exchange(c); window.__filmEditor.redraw?.(); }
  }
  /* a page or a still whose LUTs changed is drawn through them as they are now (not over an editor's draft) */
  if ((c.kind === 'page' || c.kind === 'still') && !c.pictureDraft && !c.color && pictureFiles(row).join(' ') !== (c.gradeKey ?? '')) regradePicture(c);
  /* a page that sets no size of its own is laid out at its clip's size, else the stage's */
  if (c.kind === 'page') { const own = c.own ?? row.size ?? stage; c.nw = own.w; c.nh = own.h; }
  c.dissolve = dissolves.get(row.id);
  dress(c, row);
  /* the tweaks of a page's elements (the clip's own entry, its fades, is not one) */
  let tweaks = row.overrides?.filter((o) => o.at !== undefined);
  // Older edits wrote the short head's out point into the component. Correct only that
  // generated value, without changing the file or a custom duration.
  if (c.kind === 'page' && c.dissolve?.offset === 0 && row.attrs?.['data-props']?.includes('--clip-length')) {
    tweaks = tweaks?.map(o => o.at === ':root' && o.style?.['--clip-length'] === `${row.time[1]}s`
      ? { ...o, style: { ...o.style, '--clip-length': `${c.dissolve.pageEnd}s` } } : o);
  }
  if (c.kind === 'page' && JSON.stringify(c.overrides ?? []) !== JSON.stringify(tweaks ?? [])) {
    restore(c);
    c.overrides = tweaks?.length ? tweaks : undefined;
  }
}

/** A clip's page that is a film of its own: a folder's film.html. */
const nestedFilm = (src) => /(^|\/)film\.html$/.test(src.replace(/[#?].*$/, '')) && src.includes('/');

/**
 * The film a page clip would open that is this one or one playing it (a timeline put in itself, or in one it holds):
 * its address, or null. The browser opens no frame of a document its frame is inside, so such a page never came, and
 * an export said only that window.film did not appear, ten seconds later.
 */
function holding(src) {
  const plain = (href) => href.replace(/[#?].*$/, '');
  const target = plain(url(src).href);
  for (let w = window; ; w = w.parent) {
    let at = null;
    try { at = plain(w.location.href); } catch { return null; }
    if (at === target) return target;
    if (w === w.parent) return null;
  }
}

/** The mix's samples a second (the kernel's sound-engine RATE, which the page cannot import). */
const MIX_RATE = 48000;

/** Where someone speaks is asked of the host so many seconds of a file at a time, a file's in one question. */
const SPEECH_PART = 30;
/** So many files are asked about at once. */
const SPEECH_AT_ONCE = 3;
/** A film inside this one waits this long (ms) for it in a preview: what opens it takes its sound as it is then. */
const SPEECH_WAIT = 8000;
/** @type {Map<string, Map<number, [number, number][]>>} what the host said of each sound of a file, part by part */
const speechOf = new Map();
/** @type {Map<string, Promise<unknown>>} the parts it is being asked about */
const speechAsked = new Map();
const speechKey = (s) => `${s.src}\0${s.stream ?? 1}`;
const speechParts = (s) => Array.from({ length: Math.max(0, Math.ceil(s.to / SPEECH_PART) - Math.floor(s.from / SPEECH_PART)) }, (_, i) => Math.floor(s.from / SPEECH_PART) + i);

/**
 * Where someone speaks in these sounds, asked of the host (`__film/speech`, see host.mjs), which finds it in the files
 * themselves and says `making` until it has. A host that does not know it leaves them silent: nothing gives way to them.
 * @param {{ src: string, stream?: number, from: number, to: number }[]} list @returns {Promise<boolean>} whether any of it is new
 */
async function learnSpeech(list) {
  /** @type {Map<string, { src: string, stream: number, parts: Set<number> }>} */
  const wanted = new Map();
  const under = [];
  for (const s of list) {
    const key = speechKey(s);
    for (const part of speechParts(s)) {
      if (speechOf.get(key)?.has(part)) continue;
      const asked = speechAsked.get(`${key}\0${part}`);
      if (asked) { under.push(asked); continue; }
      if (!wanted.has(key)) wanted.set(key, { src: s.src, stream: s.stream ?? 1, parts: new Set() });
      wanted.get(key).parts.add(part);
    }
  }
  const ask = async ([key, { src, stream, parts }]) => {
    const ranges = [];
    for (const part of [...parts].sort((a, b) => a - b)) {
      const last = ranges.at(-1);
      if (last && last[1] === part * SPEECH_PART) last[1] += SPEECH_PART; else ranges.push([part * SPEECH_PART, (part + 1) * SPEECH_PART]);
    }
    const href = new URL(src, location.origin);
    let said = null;
    if (href.origin === location.origin) {
      const question = new URL(`__film/speech?of=${encodeURIComponent(fromFilm(href))}&stream=${stream}&at=${ranges.map((r) => r.join(',')).join(';')}`, location.href);
      do {
        said = await fetch(question).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        window.filmHost?.progress?.();
      } while (said?.making);
    }
    const found = speechOf.get(key) ?? new Map();
    for (const part of parts) {
      const lo = part * SPEECH_PART, hi = lo + SPEECH_PART;
      found.set(part, (said?.speech ?? []).flatMap(([a, b]) => (Math.min(b, hi) > Math.max(a, lo) ? [[Math.max(a, lo), Math.min(b, hi)]] : [])));
      speechAsked.delete(`${key}\0${part}`);
    }
    speechOf.set(key, found);
  };
  const queue = [...wanted];
  const work = Promise.all(Array.from({ length: Math.min(SPEECH_AT_ONCE, queue.length) }, async () => { for (let one = queue.shift(); one; one = queue.shift()) await ask(one); }));
  for (const [key, { parts }] of wanted) for (const part of parts) speechAsked.set(`${key}\0${part}`, work);
  await Promise.all([work, ...under]);
  return wanted.size > 0;
}

/**
 * The sounds that give way to speech (clip-audio.mjs `duck`) turned down where someone speaks in the others. A person
 * watching does not wait for the host to find where: the film plays without it, and is heard with it once it is known.
 * @param {{ sound: Record<string, any>, duck?: number, file: { src: string, stream?: number, from: number, to: number } }[]} list
 *   each sound, how far it gives way, and the file speech is looked for in (its clip's own, not one made of it)
 */
async function giveWay(list) {
  const down = list.filter((one) => one.duck > 0);
  if (!down.length) return;
  const voices = list.filter((one) => !one.duck && maySpeak(one.sound, one.file.src) && down.some((d) => meets(one.sound, d.sound)));
  const unknown = voices.map((v) => v.file).filter((f) => speechParts(f).some((part) => !speechOf.get(speechKey(f))?.has(part)));
  if (unknown.length) {
    const learnt = learnSpeech(unknown);
    if (!LIVE_PREVIEW()) await learnt;
    else if (INSIDE) await Promise.race([learnt, new Promise((done) => setTimeout(done, SPEECH_WAIT))]);
    else void learnt.then(async (fresh) => { if (fresh) { await hear(); window.__filmEditor?.heard?.(); } });
  }
  const spoken = voices.map(({ sound, file }) => {
    const known = speechOf.get(speechKey(file));
    return { sound, words: known ? spokenAt(sound, speechParts(file).flatMap((part) => known.get(part) ?? [])) : [] };
  });
  for (const { sound, duck } of down) {
    const levels = duckedLevels(sound, spoken.flatMap((v) => (meets(v.sound, sound) ? v.words : [])), duck);
    if (levels) sound.levels = levels;
  }
}

/**
 * The film's sound: each sound clip's and each video's own, placed where its clip sits (`clip`: whose), and a film's in
 * the film: each of its sounds, cut to the part of it the clip plays, where that part sits here, as loud as it is
 * there times the clip's volume; the clip's fades go on the ones at its edges. At the clip's speed, its sounds are
 * too: each that much faster (keeping its pitch, as a video's own), its place, fades and volume line in this film's
 * seconds. `levels`: a sound's volume over its time, `[seconds into it on the film, level, curve to the next?]` (film-doc
 * clipLevels), on top of its volume and fades; `chain`: what it goes through before those (clip-audio.mjs audioSteps),
 * `joined` how many seconds of the same sound are right before it and after it (joinSounds);
 * `preservesPitch: false`: its pitch goes with its speed. `curve`: its clip's speed curve, its `speed` the average
 * (speed-curve.mjs).
 */
async function hear() {
  /* Each repair covers the source's full clock and contains one stream. A deleted WAV must leave the original
     audible. Split clips share a single check. The picture, duration and trim always come from the original. */
  const repairs = new Set();
  for (const c of clips) {
    const repair = c.volume > 0 && audioRepairOf(c.row);
    if (repair) repairs.add(repair.src);
  }
  if (repairs.size) await Promise.all([...repairs].map(async src => {
    const res = await fetch(url(src), { method: 'HEAD', cache: 'no-store', headers: { 'x-openfilm-repair': 'optional' } }).catch(() => null);
    if (!res?.ok) repairs.delete(src);
  }));
  /* each sound, with how far it gives way to speech and the file its speech is looked for in (giveWay) */
  const list = [];
  for (const c of clips) {
    if (c.inner && c.volume > 0) {
      const from = c.span.from, to = c.span.to;
      /* its film's seconds a second here */
      const k = c.span.speed > 0 ? c.span.speed : 1;
      const here = (/** @type {number} */ s) => Math.round((s / k) * 1e6) / 1e6;
      for (const s of c.inner) {
        const end = s.at + (s.to - s.from) / s.speed;
        const lo = Math.max(s.at, from), hi = Math.min(end, to);
        /* at least one sample of the mix here: a clip that starts where the sound ends is left less by rounding */
        if (!(hi - lo >= k / MIX_RATE)) continue;
        const fade = s.fade ? [here(Math.max(0, s.fade[0] - (lo - s.at))), here(Math.max(0, s.fade[1] - (end - hi)))] : [0, 0];
        if (c.fade && lo === from) fade[0] = Math.max(fade[0], c.fade[0]);
        if (c.fade && hi === to) fade[1] = Math.max(fade[1], c.fade[1]);
        const span = s.curve ? clipSpan({ src: s.src, time: [s.from, s.to], speed: s.speed, speedCurve: s.curve }, undefined) : s;
        const sourceFrom = playedAt(span, (s.reverse ? hi : lo) - s.at, s.reverse);
        const sourceTo = playedAt(span, (s.reverse ? lo : hi) - s.at, s.reverse);
        /* its volume over its time from where this part of it starts */
        const levels = s.levels?.map(([u, v, ease]) => (ease ? [here(u - (lo - s.at)), v, ease] : [here(u - (lo - s.at)), v]));
        list.push({ file: { src: s.src, stream: s.stream, from: sourceFrom, to: sourceTo }, sound: { clip: `${c.id}/${s.clip}`, src: s.src, ...(s.audioOnly ? { audioOnly: true } : {}), ...(s.stream ? { stream: s.stream } : {}), at: c.at + (lo - from) / k,
          from: sourceFrom, to: sourceTo, volume: s.volume * c.volume, speed: s.curve ? ((sourceTo - sourceFrom) / (hi - lo)) * k : s.speed * k,
          ...(s.curve ? { curve: s.curve } : {}), ...(s.reverse ? { reverse: true } : {}), ...(s.preservesPitch === false ? { preservesPitch: false } : {}),
          ...(fade[0] || fade[1] ? { fade } : {}), ...(levels?.length ? { levels } : {}), ...(s.role ? { role: s.role } : {}), ...(s.chain ? { chain: s.chain } : {}) } });
      }
      continue;
    }
    if (c.volume <= 0 || (c.kind !== 'sound' && c.kind !== 'video')) continue;
    /* `stream`: which of its file's sounds (film.html's #track=); the first without one, as a video's own */
    const wav = audioRepairOf(c.row)?.src;
    const repaired = wav && repairs.has(wav);
    list.push({ duck: c.audio?.duck, file: { src: url(c.row.src).pathname, stream: c.row.stream, from: c.span.from, to: c.span.to }, sound: { clip: c.id, ...(c.role ? { role: c.role } : {}), src: url(repaired ? wav : c.row.src).pathname, ...(c.kind === 'sound' || repaired ? { audioOnly: true } : {}), ...(!repaired && c.row.stream > 1 ? { stream: c.row.stream } : {}), at: c.at, from: c.span.from, to: c.span.to, volume: c.volume, speed: c.span.speed,
      ...(c.span.clock ? { curve: c.row.speedCurve } : {}), ...(c.row.reverse ? { reverse: true } : {}), ...(c.audio?.preservesPitch === false ? { preservesPitch: false } : {}),
      ...(c.fade ? { fade: c.fade } : {}), ...(c.levels ? { levels: c.levels } : {}), ...(c.chain?.length ? { chain: c.chain } : {}) } });
  }
  await giveWay(list);
  /* one cut in two and left where it was goes on through the cut */
  const heard = list.map((one) => one.sound);
  sounds.length = 0;
  for (const s of heard.some((one) => one.chain) ? joinSounds(heard) : heard) sounds.push(s);
}

/**
 * A clip's file has to be there: a missing one is said at once, by its name (not as a page that never answered).
 * Return false for a confirmed missing file when this clip can be skipped.
 */
async function mustBeThere(src, skip = SKIP_MISSING, page = null) {
  const res = await fetch(url(src), { method: 'HEAD' }).catch(() => null);
  if (page && frozenMain && res?.ok && !res.redirected && new URL(res.url).origin === location.origin) {
    page.pageIdentity = res.headers.get('x-openfilm-media-id');
  }
  if (res?.status === 507 && macHeic(srcHref(src))) throw new Error('No space left on device.');
  if (!(res && res.status === 404)) return true;
  if (skip) return false;
  throw new Error(`${src}: there is no such file`);
}

/** Clips loaded so far: what a host waiting for `ready` sees moving (see host.mjs). */
let progress = 0;

/**
 * Take over one clip's element (`el`, the file's own, or one an update made): read its source and make its record.
 * A video's file is read for its length and size only; it loads when the playhead comes near (see near).
 */
async function load(row, track, ti, el) {
  const kind = kindOf(row);
  /* the element's own style as the file wrote it, its place (left, top…) included: place() writes over that */
  const c = { kind, id: row.id, src: row.src, track: ti, el, node: el, touched: new Map(), found: [], drawn: false, shown: false, css: el.getAttribute('style') ?? '' };
  const hidden = renderRanges && track.hidden;
  /* A still preview needs the sound's place in the timeline, even if its file is offline.
     Only a sound with no explicit end needs to be opened to find the film's duration. */
  const inactive = row.time?.length === 2 && ((PICTURE_ONLY && kind === 'sound') ||
    (renderRanges && (row.disabled || (kind === 'sound' && track.muted))));
  if (hidden || inactive || clipOutsideRanges(row, renderRanges)) {
    /* Visible tracks retain their exact clock. A hidden track does not contribute to the film's duration. */
    c.missing = true;
    c.nw = stage.w; c.nh = stage.h;
    if (kind === 'sound') c.el = null;
  } else if (kind === 'sound') {
    /* a sound is heard in the mix (see hear), never by its element */
    el.pause?.();
    el.preload = 'none';
    c.el = null;
    const facts = await factsOf(row.src);
    // An explicit end keeps the timeline intact even when a local audio file is offline.
    const skip = SKIP_MISSING || (window.filmHost?.skipMissingAudio && row.time?.length === 2 && url(row.src).origin === location.origin);
    if (!facts && !(await mustBeThere(row.src, skip))) c.missing = true;
    c.native = facts?.duration ?? NaN;
  } else if (kind === 'still') {
    /* its file as the film names it: a name written with a bare `?` or `%` asks the browser for another file */
    const href = url(row.src).href;
    el.__filmAnim?.decoder.close();
    el.__filmAnim = null;
    if (el.src.replace(/#.*$/, '') !== href) el.src = href;
    await el.decode().catch(() => {});
    if (!el.naturalWidth) {
      if (!(await mustBeThere(row.src))) c.missing = true;
      else if (macHeic(srcHref(row.src))) {
        if (!SKIP_MISSING) {
          const error = new Error(`${row.src}: the HEIC picture could not be decoded`);
          error.filmPageReadyClip = row.id;
          throw error;
        }
        c.missing = true;
      }
    }
    c.nw = el.naturalWidth || stage.w; c.nh = el.naturalHeight || stage.h;
    /* a moving picture: drawn frame by frame at the film's t (see animate), never left to play by itself */
    if (!c.missing) {
      c.anim = el.__filmAnim = await animationOf(href);
      if (c.anim) await animate(c, c.at, true);
    }
  } else if (kind === 'video') {
    el.muted = true; el.playsInline = true;
    rest(c);
    const facts = await factsOf(row.src, true);
    if (!facts && !(await mustBeThere(row.src))) c.missing = true;
    c.native = facts?.duration ?? NaN;
    c.nw = facts?.w || stage.w; c.nh = facts?.h || stage.h;
  } else if (!(await mustBeThere(row.src, SKIP_MISSING, c))) {
    /* a page that is not there: its clip keeps its time, at the stage's size */
    c.missing = true;
    c.nw = stage.w; c.nh = stage.h;
  } else if (holding(row.src)) {
    throw new Error(`clip "${row.id}" of ${decodeURI(location.pathname).replace(/^\//, '')} plays ${row.src.replace(/#.*$/, '')}, a film this clip is inside: a timeline can't be put in itself or in a timeline it holds. Take that clip out.`);
  } else if (nestedFilm(row.src)) {
    /* a film in the film (its own folder's film.html): opened now, as it is loaded, for its sound, heard in this one
       (see hear) wherever the playhead is */
    c.row = row;
    await wakePage(c);
    const length = c.child?.duration;
    c.native = Number.isFinite(length) && length > 0 ? length : undefined;
    c.inner = (c.win?.__filmSounds?.() ?? []).map((s) => ({ ...s }));
    if (pagesOver()) restPage(c);
  } else if ((SKIP_MISSING || renderRanges) && row.time?.length === 2) {
    /* A page whose #t= is its length opens when a frame needs it (see near), its own
       length and size learned then (see wakePage); the film is up without waiting for every page of a long film */
    c.row = row;
    c.unread = true;
  } else {
    c.row = row;
    // A measured page starts in the same state as one that was opened and put to rest.
    // The file, recursion, nested mix and explicit trim checks above still run in every tab.
    const previous = pageFacts?.get(row.id);
    if (c.pageIdentity && previous?.identity === c.pageIdentity && previous.src === row.src && previous.track === ti) {
      c.native = previous.duration;
      c.own = previous.own;
      c.expectedPage = { ...previous, width: el.style.width, height: el.style.height };
    } else {
      /* opened to read its length (the host serves it unopened, see holdPages; filmStart gives it the stage's size) */
      c.measuring = true;
      try {
        await wakePage(c);
        /* a page without a duration has no end: its clip's #t= is its length, as a still's */
        const length = c.child?.duration;
        c.native = Number.isFinite(length) && length > 0 ? length : undefined;
        if (c.pageIdentity && c.pageIdentity === c.win?.document.scripts[0]?.dataset.filmPage && c.native && row.time?.length !== 2 &&
            (!c.own || (Number.isFinite(c.own.w) && Number.isFinite(c.own.h)))) {
          c.pageMeasurement = { id: row.id, src: row.src, track: ti, identity: c.pageIdentity, duration: c.native, own: c.own };
        }
      } catch (e) {
        if (e?.filmWakeLostGL) await retireGLPage(c);
        throw e;
      } finally {
        c.measuring = false;
        const tk = c.measuringTicket;
        c.measuringTicket = null;
        tk?.release();
      }
      /* more pages than are kept open: the ones read later close again until the playhead comes near (see near).
         Only force an immediate blank navigation when active WebGL contexts exceed the watermark; ordinary page trims
         still wait for their load event so in-flight images are not aborted. */
      if (exactGLGate?.overSoft() && clipGL(c).live > 0 && (pagesAwake.size > 1 || exactGLGate.timelines.size > 1)) await retireGLPage(c);
      else if (pagesOver()) restPage(c);
    }
  }
  settle(c, row, track, ti);
  c.settled = true;
  progress++;
  return c;
}

/**
 * Load clips side by side (a few files at a time, see limited) and give their records in file order; a clip that
 * fails is said, the first one in the file's order when several do.
 */
async function loadAll(list) {
  const settled = await Promise.allSettled(list.map(({ row, track, ti, el }) => load(row, track, ti, el)));
  if (EXACT_HOST && settled.some((s) => s.status === 'rejected' && s.reason?.filmWakeLostGL)) {
    for (const c of [...pagesAwake]) if (!nestedFilm(c.row.src) && clipGL(c).live > 0) await retireGLPage(c);
    for (let i = 0; i < settled.length; i++) {
      if (settled[i].status !== 'rejected' || !settled[i].reason?.filmWakeLostGL) continue;
      const { row, track, ti, el } = list[i];
      try {
        const value = await load(row, track, ti, el);
        if (exactGLGate) await retireGLPage(value);
        settled[i] = { status: 'fulfilled', value };
      } catch (reason) {
        settled[i] = { status: 'rejected', reason };
      }
    }
  }
  const failed = settled.find((s) => s.status === 'rejected');
  if (failed) throw failed.reason;
  return settled.map((s) => s.value);
}

/** the film's length as its clips have it now; null: worked out again when asked (a clip's timing changed, see settle).
 * Declared before the loading below: a clip whose length is known at once is placed in that very turn. */
let lengthNow = null;

/* window.film is there at once and `ready` is the loading: a film of many pages (each with its own libraries and
   fonts from the network) takes longer to load than a host waits for the object to appear. Ready is every clip's
   length and place known and every page ready; a video's picture loads when a frame needs it. */
const loading = (async () => {
  const captionsRead = syncCaptions(doc);
  setClips(await loadAll(doc.tracks.flatMap((track, ti) => track.clips.map((row, ci) => ({ row, track, ti, el: elements[ti][ci] })))));
  alignPictureCuts(clips);
  await captionsRead;
  await hear();
  camera();
})();
/* a film that cannot load (a clip with no length, a missing file) is the host's to report, once, when it awaits
   `ready`: until it does, that is not an error nobody handled */
loading.catch(() => {});

// A reference texture can pass through the current effects only when all
// visible sources follow one clock and the rest of the picture stays still.
// Check each crossed PTS as a short overlay may be absent at both ends. What
// is out of sight has no part in it: a fade, a title page or a caption
// elsewhere in the film leaves the drag as quick as it is without one.
function sharedCut(targets, t) {
  if (targets.size < 3) return false;
  const first = targets.keys().next().value;
  const offset = first.span.from - first.at;
  for (const c of targets.keys()) {
    if (c.span.speed !== 1 || c.span.clock || c.row.reverse || c.span.from - c.at !== offset) return false;
  }
  const visual = pictureClips;
  if (visual.some(c => c.seen && (c.kind === 'page' || c.moves || c.fade || c.anim || (c.kind === 'video' && !targets.has(c))))) return false;
  const unchanged = time => visual.every(c => Boolean(c.seen) === activeAt(c, time)) && captionsStand(time);
  return unchanged(t) && (pts => unchanged(pts / 1e6 - offset));
}
/** Whether the captions at t are the ones on screen now, none of them with a word or a motion of its own time. */
function captionsStand(t) {
  return captionLayers.every((layer) => {
    if (layer.hidden) return true;
    if (layer.legacy) {
      const { cues, style, paint, cue } = layer.legacy;
      return !style.karaoke && !style.fadeMs && paint.filmSubtitleAt(cues, t * 1000) === cue;
    }
    const now = layer.cuesAt(t);
    return now.size === layer.on.size && [...now].every((cue) => {
      const kept = cuesKept.get(layer.on.get(cue));
      return kept && !kept.words.length && !kept.anims.size;
    });
  });
}

/**
 * The elements of the pictures on at t, those among them that are still out of sight. Looked up only if the preview
 * asks, which a film without cameras to compose never does.
 */
function onAt(t) {
  let on;
  return { has: (el) => (on ??= new Set(pictureClips.flatMap((c) => (activeAt(c, t) ? [c.el] : [])))).has(el) };
}

/** the latest frame drawn for a person watching: an earlier one that finishes after it does not change what shows */
let watched = 0;
/** the videos that have come on since the last whole frame drawn for a person watching, or that something is still on its
    way out for: that is all there is to see until the screen has a picture of them (see linger) */
const arrivals = new Set();
/**
 * Whether others may lie over all of a video in sight, each of them or together: the screen has no picture of such a
 * one as they go (see linger). A page lets it be seen.
 */
function covered() {
  const meet = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
  const area = (r) => Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top);
  const view = document.body.getBoundingClientRect();
  const sight = pictureClips.filter((c) => c.seen && c.kind !== 'page').map((c) => ({ c, box: meet(c.el.getBoundingClientRect(), view) }));
  return sight.some(({ c: v, box }) => v.kind === 'video' && v.shown
    && sight.reduce((sum, { c, box: over }) => sum + (c !== v && c.ti <= v.ti ? area(meet(over, box)) : 0), 0) > area(box) * 0.99);
}
/** Shots that have been seen through for as long as it takes go, if they are still off, whatever is drawn meanwhile. */
function letGo(clips) {
  for (const c of clips) if (!c.shown && !activeAt(c, shownT) && passed(c.el)) show(c, false);
}
/** how many frames were drawn, watched or exact: a page drawn exactly in the frame before this one was not moved since */
let draws = 0;

/**
 * Draw the film at t. `live`: a person is watching (an editor, or the film opened as a page), so a scrub's frame does
 * not wait for its video to be on screen; otherwise the frame is exact (an export's, `look`'s). `play`: the film is
 * playing, `rate` film seconds a second, and is at film second `now` this moment (t is the frame on its way to the
 * screen, a moment later): videos play by themselves, kept on that clock; without it, every video stops.
 * `sampling`: which picture of the frame its pages draw (see PREVIEW): a preview while a person watches.
 */
async function draw(t, live, play = null, how = null, sampling = PREVIEW) {
  shownT = t;
  draws++;
  const playing = playsNow = live && play != null;
  /* a drag passing over this moment: drawn with what is there, the pages not open left out (see dwell) */
  const scrub = live && !playing && Boolean(how?.scrub);
  /* hurrying over it: a film in the film is told by the one it is in (see passedOver) */
  const passing = live ? !playing && Boolean(how?.moving) && !(realNow() - standsSince >= UNHURRIED_MS) : Boolean(window.filmHost?.passing);
  if (live) standsSince = NaN;
  if (live) { watchedAt = realNow(); warmSoon(); }
  if (!playing) stopRolling();
  if (!live || playing) hideScrubPoster();
  if (!live) {
    exactTargetT = t;
    for (const c of pageClips) {
      if (activeAt(c, t)) {
        c.speculativeWake = false;
        await retireDamagedActiveClip(c);
      }
    }
    if (exactGLGate) {
      let activeDemand = 0;
      for (const c of pageClips) {
        if (activeAt(c, t) && !c.child && !exactGLGate.hasTicket(c)) activeDemand += exactGLGate.estimateOf(c);
      }
      if (exactGLGate.inUse() + activeDemand > exactGLGate.soft) {
        for (const v of inactiveGLOwners(t)) {
          if (exactGLGate.inUse() + activeDemand <= exactGLGate.soft) break;
          await retireGLPage(v);
        }
      }
    }
  }
  clearTimeout(settleNear);
  if (live && !playing) { near(t, { only: true, scrub }); settleNear = setTimeout(() => near(t), 250); } else near(t, { playing, exact: !live });
  if (scrub && how.moving) {
    pointerClock.sample(t);
    anticipateCut(t);
  } else {
    pointerClock.reset();
    dragMotion = null;
  }
  /* watched, a page coming on shows once its frame is drawn, and the pictures going off stay until then: shown first,
     it showed what it held before (its own first state, or the frame it drew the last time it was on) for as long as
     its frame took, a flash at the cut. An exact frame is taken when all of it is drawn, so it shows each at once. */
  const turn = live ? ++watched : 0;
  const coming = [], going = [];
  /* a render of this stretch plays instead of the clips (see setRenders). Under it they are drawn a few times a
     second, out of sight: what a page loads as it goes (its footage, its pictures) comes as it would, not all at once
     as the render ends, and its footage goes on playing in step */
  if (live && playRenders(t, playing ? play : null) && Math.abs(t - warmAt) < RENDER_WARM) return true;
  warmAt = t;
  /* the pages' footage plays by itself while the film does (see steerFootage) */
  footageFrame = live ? ++footageFrames : 0;
  footagePlay = playing ? { rate: play.rate, now: play.now, t } : null;
  let complete = false;
  /* whether a video is in sight, and whether what goes off has one to make way for, which came on or lay under it: it
     goes at once otherwise */
  const comes = () => !document.hidden && videoClips.some((c) => c.seen && c.shown);
  let behind = true;
  /* whether a page not open was left out of this frame (a drag's): what is drawn is not the whole picture */
  let partial = false;
  try {
    /* on again before it was gone, or drawn exactly: no longer seen through */
    if (lingers()) unlinger(live ? pictureClips.flatMap((c) => (activeAt(c, t) ? [previewSurface(c)] : [])) : undefined);
    // A cold UHD seek can span multiple display refreshes. Start the native
    // decoders together before replacing the currently visible cut, captions
    // and still layers. Keep the decoded surfaces on their own video elements.
    // Pages have their own parallel seek protocol and must not wait here.
    // A drag copy has its own muted player. drawClip uses the normal leavePreview
    // handoff before showing it. Never interrupt a pending group or sample an effect.
    let prepared, surfaces, light, localCue = false;
    if (dragCopies.ready && scrub && how.moving && !renderOn && !EXACT_HOST && !INSIDE &&
        !document.hidden && !seekingNative() && !previewKept()) {
      for (const c of videoClips) {
        if (!activeAt(c,t) || !c.seen || c.glancing || cueing.has(c) || c.graded || drawnHere(c)) continue;
        const part = dragCopies.match(c, pictureSourceAt(c,t), decoderSurface(c));
        if (part && !videoEffectsOn(c) && !fills(c)) (light ??= new Map()).set(c, part);
      }
    }
    if (live && !playing && !renderOn && !EXACT_HOST && !document.hidden && (window.filmHost?.reuseWakeFrame || window.filmHost?.macScrub)) {
      const targets = new Map();
      for (const c of videoClips) {
        if (light?.has(c) || !activeAt(c,t) || (!c.seen && !(scrub && how.moving && indexedAvc(c))) || c.glancing || cueing.has(c) || c.graded || drawnHere(c) ||
            !previewable(c) || fills(c) || videoEffectsOn(c)) continue;
        targets.set(c, pictureSourceAt(c, t));
      }
      const nudge = window.filmHost.seekNudge ?? 0;
      localCue = targets.size > 0 && scrub && how.moving && [...targets].every(([c, want]) => shortAvcCue(c, want, nudge));
      if (targets.size && !localCue) {
        /* on again before the clips that came on meanwhile were drawn: their surfaces show from here */
        for (const c of targets.keys()) c.shown = true;
        const share = scrub && how.moving && sharedCut(targets, t);
        surfaces = await seekPreviews(targets, () => turn === watched, nudge, scrub && how.moving, share, onAt(t));
        if (turn !== watched) return false;
      }
    }
    if (scrub && !renderOn && !pageClips.some(c => activeAt(c, t)) &&
        videoClips.some(c => !c.seen && activeAt(c,t) && c.nw*c.nh >= 3840*2160)) {
      const pending = [];
      for (const c of videoClips) if (activeAt(c, t) && !soundOnly(c.el)) {
        if (surfaces?.has(c) || light?.has(c)) continue;
        const want = seekFor(c, pictureSourceAt(c, t), passing && !localCue);
        (prepared ??= new Map()).set(c, want);
        pending.push(glance(c, want, true));
      }
      if (pending.length && (!(await Promise.all(pending)).every(Boolean) || turn !== watched)) return false;
    }
    const rolling = playing && !renderOn && play.rate === 1
      ? rollPreviews(c => activeAt(c,t) && !videoEffectsOn(c) && !drawnHere(c) && !fills(c)
        ? cutFrame(c, t) : null, window.filmHost.seekNudge ?? 0, onAt(t)) : null;
    drawCaptions(t);
    /* the clips with a part in this frame: those on at t, those in sight (going off) or said to be shown, and the
       videos that hold a file (coming up, or to be stopped). One that is off, out of sight and holds nothing has none,
       and in a film of a thousand clips that is all but a few: each still cost its own turn of the frame */
    const parts = [], videos = [];
    for (const c of pictureClips) {
      if (!(c.seen || c.shown || (c.kind === 'video' && c.awake) || activeAt(c, t))) continue;
      if (live && c.kind === 'video' && !c.seen && activeAt(c, t)) arrivals.add(c);
      const drawing = drawClip(c, t, live, playing ? play : null, turn, coming, going, scrub, live ? PREVIEW : sampling, prepared?.get(c), surfaces?.get(c), rolling?.has(c), passing, light?.get(c));
      parts.push(drawing);
      if (c.kind === 'video') videos.push(drawing);
    }
    /* the last picture of cameras drawn together, or of one whose seek failed, lies over the videos that take its place
       (hevc-preview.mjs): it goes once each of them is there, and does not wait for a page */
    if (live && previewKept()) void Promise.all(videos).then((ready) => { if (turn === watched && !ready.includes(false)) settlePreviews(null, playing || !comes()); }, () => {});
    const drawn = await Promise.all(parts);
    if (!live) clearKept();
    const whole = live && drawn.every((ready) => ready !== false);
    /* what goes off stays until the videos that come in its place, or that it lay over, are on the screen: a drag's
       next seek is there first at times, and the cut was a black picture. Played over, a cut has none. A drag goes on
       meanwhile, or it would lose half its pictures where cuts are many; where cameras are drawn together it waits, as
       they are drawn with what is around them. Whoever asks for the next moment too soon has the rest of the time to
       wait: with a key held down it began anew each time, and the shot left never went. */
    const left = whole && !playing && !renderOn && turn === watched ? going.filter((c) => c.seen && !c.shown) : [];
    if (left.length && comes()) {
      const arrived = [...arrivals].some((c) => c.seen && c.shown);
      behind = arrived || covered();
      const over = left.filter((c) => behind && (arrived || c.kind !== 'page' || pending(previewSurface(c))));
      const seen = linger([...new Set(over.map(previewSurface))], true);
      if (over.some((c) => previewSurface(c) !== c.el) || (window.filmHost?.reuseWakeFrame && videoClips.some((c) => c.seen && previewable(c)))) await seen;
      else {
        const gone = seen.then(() => letGo(over));
        if (!scrub || !how.moving) await gone;
      }
    }
    complete = whole && turn === watched;
    partial = drawn.includes(LEFT_OUT);
    if (playing && turn === watched) idleFootage(t);
    /* a drag's frame with a page left out is said so (`partial`, not true): whoever asked may still have the whole
       picture of the moment to show (Studio's bridge, a render of the stretch) */
    if (live && !playing) return complete && partial ? 'partial' : complete;
    if (playing) return renderOn != null || (complete && !partial);
  } finally {
    if (!live) hideRenders();
    for (const c of coming) if (c.coming === turn) c.coming = 0;
    if (live && turn === watched) {
      /* a drag's frame that left a page out and has no other picture in it would be black: the page that was there
         stays until the one coming is open (a moment of the scene before, not of nothing); over a video or a still,
         which are drawn, an old page would be the wrong title on the right picture, and goes as always */
      const held = partial && !clips.some((c) => c.shown && c.kind !== 'sound' && (c.kind !== 'page' || c.child));
      if (!held || !posterRequest) hideScrubPoster();
      if (held) unlinger(going.flatMap((c) => (c.kind === 'page' ? [c.el] : [])));
      if (complete) {
        standsSince = realNow();
        /* one on its way out has the rest of its time first */
        const waits = behind && comes();
        const off = going.filter((c) => !c.shown && !(held && c.kind === 'page') && !(waits && pending(previewSurface(c))));
        const surfaces = off.map(previewSurface);
        /* A picture on a surface of its own took the file from the clip's element. Given back as the film plays on,
           six players would load the shot just left while those of the next one start. */
        const played = playing ? off.filter((c) => c.kind === 'video' && parked(c) && !cueing.has(c)) : [];
        for (const c of off) show(c, false);
        for (const c of played) rest(c);
        for (const c of off) if (c.kind === 'video') leavePreview(c);
        settlePreviews(null, playing || !comes());
        unlinger(surfaces);
        if (off.length === going.length) arrivals.clear();
      }
      let appeared = false;
      for (const c of coming) if (c.shown && c.drawn) { show(c, true); appeared = true; }
      /* Retain a cached still through an unfinished draw. Only the current live frame can replace it: a drag's frame
         with a page left out is not the whole picture, and replaces only a still of a stretch it has left. */
      if (complete && !partial) {
        liveDraws++;
        liveDrawnAt = t;
        if (cachedSeekOn && (cachedSeekOn.t === t || turn > cachedSeekOn.turn)) cachedSeekOn = null;
      } else if (complete && cachedSeekOn && !(t >= cachedSeekOn.render.at && t < cachedSeekOn.render.end)) cachedSeekOn = null;
      hideRenders((playing ? renderOn : null) ?? cachedSeekOn?.render);
      /* a page that came on shows now: an editor that reads the picture (Studio's Layers panel) looks again */
      if (appeared) window.__filmEditor.appeared?.();
    }
  }
}

/** Whether a clip on at t shows a picture of its video beside the one of t (see passedOver, and leading in hevc-preview.mjs). */
const standsIn = (c, t) => c.seen && activeAt(c, t) && (c.kind === 'page' ? Boolean(c.win?.filmHost?.standsIn)
  : c.standsIn || playerMisses(c, pictureSourceAt(c, t), window.filmHost?.seekNudge ?? 0));
/** How long a still moment waits to be said drawn for files that are being read: mostly a few milliseconds. */
const READ_WAIT = 60;
/** how many still moments are being drawn, those given up for the next one too until they have ended */
let stills = 0;
/**
 * Draw the film at t for a person watching (see draw). A shot that has just come on is drawn by its own player, which
 * cannot show every picture of its file (see leading in hevc-preview.mjs). A still moment on such a one is drawn once
 * more, by the preview, which has the clips in sight then: at once, so that it is said to be drawn when it is right,
 * or, where their files take longer to read, as soon as they are. In a drag that is only where it rests, however long
 * the draw took, and so is a moment it passed over (see passedOver). A still moment asked for before the last one is
 * drawn (an arrow key or J held down) is one of those too.
 */
async function watch(t, play = null, how = null) {
  const still = play == null && !how;
  if (still && stills && t !== shownT) how = { moving: true };
  if (still) stills++;
  const drawing = draw(t, true, play, how), turn = watched;
  const said = await drawing.finally(() => { if (still) stills--; });
  if (said !== true || play != null || renderOn || document.hidden) return said;
  const missed = () => turn === watched && shownT === t && pictureClips.some((c) => (c.kind === 'video' || c.kind === 'page') && standsIn(c, t));
  const waits = videoClips.flatMap((c) => (c.seen && activeAt(c, t) && indexing(c)) || []);
  if (!waits.length || (!how?.moving
    && await Promise.race([Promise.all(waits).then(() => true), new Promise((r) => setTimeout(r, READ_WAIT))]))) {
    if (!missed()) return said;
    if (!how?.moving) return draw(t, true);
  }
  if (how?.moving) waits.push(new Promise((r) => setTimeout(r, 250)));
  /* what was drawn stays if this one fails: the next moment asked for says what is wrong */
  void Promise.all(waits).then(async () => { if (missed() && await draw(t, true) === true) window.__filmEditor.redrawn?.(t); }).catch(() => {});
  return said;
}

/** What drawClip says of a page not open that a drag's frame leaves out (see dwell). */
const LEFT_OUT = 'left out';

/* An exact-frame failure belongs to the page clip being drawn on this timeline. Its script may throw
   arbitrary text or another timeline's error, so keep its identity separately from the message. */
const failedPages = new WeakMap();
window.__filmFailedPage = error => failedPages.get(error);
function pageDrawError(c, reason, message, opening = false) {
  const error = new Error(message, { cause: reason });
  // A rejected img.decode() bypasses the visible-image check after frame().
  // Keep the actual frame error even when its document has gone away.
  let image;
  if (reason?.name === 'EncodingError') {
    try { image = visibleBrokenImage(c); } catch { /* page replaced during the seek */ }
  }
  // Only the timeline's own wake failure may describe registration. A user frame()
  // can throw an object with any properties, including another clip's error.
  const ready = opening && reason?.filmPageReadyClip === c.id;
  failedPages.set(error, { clip: c.id, source: c.src, image, ready, readyReason: ready ? reason.filmPageReadyReason : undefined });
  return error;
}

/** What is drawn over a clip or under it (its effects, its grade, its bars) out of sight. */
function hideDrawn(c) {
  hideVideoEffects(c);
  hideVideoLut(c);
  hideFill(c);
  dropKept(c);
}

/** One clip's part of a frame (see draw): a page coming on while watched is put in `coming`, a picture going off in `going`. */
async function drawClip(c, t, live, play, turn, coming, going, scrub = false, sampling = PREVIEW, prepared = undefined, surfaceTime = undefined, rolling = false, passing = false, light = undefined) {
  if (c.kind === 'sound') return;
  let on = activeAt(c, t);
  if (on && t < c.at) t = c.at;
  let clock;
  if (on && !live && c.kind === 'video' && window.filmHost?.pictureClock) {
    clock = await frameOf(c);
    const first = firstPictures.get(url(c.row.src).pathname);
    // Chromium can hold its first decoded picture during an empty leading edit. Keep the underlying track visible.
    if (first && pictureSourceAt(c, t) < first - 1e-6) on = false;
  }
  const serial = draws;
  /* a page whose own videos are followed (see videoShown): in the picture as the last frame was drawn, an exact one,
     read before this frame shows, hides or fades it */
  const steady = !live && on && c.follows && c.exactAt === serial - 1 && c.el.style.visibility === 'visible' && inPicture(c.el);
  c.shown = on;
  if (!on && c.kind === 'page') c.retriedGL = false;
  const appears = on && !c.seen;
  if (c.seen !== on) c.visibilityDraw = serial;
  if (c.kind === 'video' && on && (play || !live || surfaceTime !== undefined)) dragCopies.drop(c);
  if (c.kind === 'video' && surfaceTime === undefined) {
    /* one going off keeps the surface its picture is on until the clips coming on are drawn (see draw) */
    if (!on ? !live || !c.seen : !play) leavePreview(c);
    else if (!on) holdPreview(c);
    else {
      if (rolling) {
        show(c, true);
        hold(c, t, appears);
        lookAt(c, t);
        return showPreview(c);
      }
      if (!resumePlayer(c, cutFrame(c, t), (other) => activeAt(other, t))) return false;
    }
  }
  if (live && on && c.kind === 'video' && (play || scrub) && soundOnly(c.el)) {
    if (!c.el.paused) c.el.pause();
    show(c, true);
    hold(c, t, appears);
    lookAt(c, t);
    return true;
  }
  if (play && on && c.kind === 'video') {
    const v = c.el;
    if (pauseCoveredPlayer(c, play)) return;
    if (coveredPlayers.delete(v) && !v.seeking) {
      // Account for play() startup only while the cached picture still
      // covers the seek. A stop or manual reposition uses the exact clock.
      const lead = renderOn && renderOn.end - t > START_LAG * play.rate ? START_LAG * play.rate : 0;
      const when = cutFrame(c, t + lead);
      if (Math.abs(v.currentTime - when) > ROLL_STEER) v.currentTime = when;
    }
    const { from, to } = c.span;
    const ready = !v.seeking && v.readyState >= 2;
    if (appears && ready && (v.currentTime < from - SAME_TIME || v.currentTime >= Math.max(to, from + SEEK_IN + SAME_TIME))) {
      if (!v.paused) v.pause();
      v.currentTime = cutFrame(c, t);
      return false;
    }
    playClip(c, t, play);
    /* Keep the preceding picture while the incoming video decodes its first in-range frame (one asked for by a still
       moment may be in sight already, with no picture yet), and what lies over one in sight until that has a picture
       of its own again (see draw). */
    if (outdated(c) || (!c.pictured && !v.error && (v.seeking || v.readyState < 2))) return false;
    c.pictured = true;
  }
  // A returning player still holds its last picture. Revealing it as the seek starts can leave that picture
  // on the compositor long after Chromium has reported the new one. Let the current draw reveal it on decode.
  const revealOnSeek = live && !play && appears && c.kind === 'video' && surfaceTime === undefined &&
    (c.el.readyState >= 2 || c.glancing);
  if (live && appears && c.kind === 'page') { c.coming = turn; coming.push(c); }
  else if (live && !on && c.seen) going.push(c);
  else if (!revealOnSeek) show(c, on);
  /* its animations at its own time, its fade: while it is on (off, nothing of them shows; see hold) */
  if (on) { hold(c, t, appears); lookAt(c, t); }
  /* a frame drawn exactly shows a page's or a still's grade: its filter made first */
  if (on && !live && c.gradePending) await c.gradePending;
  if (on && !live && c.finishReady) await c.finishReady;
  /* a color that moves: a page's filter as it is now, a still's tables (a video's: once its file is known) */
  if (on && !live && c.color && c.kind !== 'video') { await colorNow(c); if (c.kind === 'page') pageColor(c); }
  if (!on) {
    disarmTrim(c);
    c.lastPlayT = undefined;
    if (c.kind !== 'video') return;
    if (play && c.awake && c.at > t && c.at - play.now < CUE_AHEAD * play.rate) getReady(c, c.at - play.now, play.rate);
    else { if (!c.el.paused) c.el.pause(); c.lastWant = c.cued = undefined; }
    return;
  }
  if (c.kind === 'still') {
    if (c.anim) {
      const shown = animate(c, t, !live);
      if (!live) await shown;
      /* its next picture is worked on once it is in */
      else if (videoEffectsHeld(c)) void shown.then(() => c.el.decode()).then(() => { if (c.shown && !renderOn) void stillEffects(c, { playing: Boolean(play) }); }, () => {});
    }
    const effects = videoEffectsOn(c);
    if (!live && (effects || c.pictureLut || c.color) && !(c.el.complete && c.el.naturalWidth)) await c.el.decode().catch(() => {});
    if (!live) await peopleNow(c);
    if (!effects) clearVideoEffects(c);
    /* as it is graded, until its effects are drawn from that */
    gradeStill(c);
    if (play && renderOn) suspendVideoEffects(c);
    else if (effects && !live) await stillEffects(c, { exact: true });
    else if (effects) {
      const drawn = stillEffects(c, { playing: Boolean(play) });
      if (!play) {
        await Promise.race([drawn, new Promise((r) => setTimeout(r, scrub ? STILL_EFFECTS_DRAG : STILL_EFFECTS_WAIT))]);
        if (turn !== watched) return false;
      }
    }
    /* the stage behind it filled (video-fill.mjs): an exact frame waits for the picture */
    if (fills(c)) {
      if (!live && !(c.el.complete && c.el.naturalWidth)) await c.el.decode().catch(() => {});
      drawFill(c, stage);
    } else clearFill(c);
    return;
  }
  if (c.kind === 'video') {
    if (play) {
      if (renderOn && (t < renderOn.end - EFFECT_HANDOVER || renders.some((r) => r !== renderOn && r.at <= renderOn.end + .001 && r.end > renderOn.end && r.el.readyState >= 2))) { suspendVideoEffects(c); return; }
      follow(c);
      void liveEffects(c, c.el.currentTime, true);
      gradeLive(c);
      drawFill(c, stage);
      return;
    }
    /* a key held down asks on while its last seek is under way: that one arrives first, as a drag's does, or none of
       those that take a while would be seen */
    if (live && passing && !scrub && waitForStep(c.el, c.seeks)) {
      await sought(c.el, ARRIVE_MS);
      if (turn !== watched) return false;
    }
    /* its graded copy, made while the film played */
    if (live && c.copyWaits) {
      const { ask, ...copy } = c.copyWaits;
      c.copyWaits = null;
      if (c.graded === ask && !heldOwn(c) && !c.gradedSrc && (splitAt == null || c.color)) playCopy(c, ask, copy);
    }
    if (light) {
      if (await dragCopies.seek(c, light, () => turn === watched && c.shown)) {
        c.standsIn = true;
        return true;
      }
      if (turn !== watched) return false;
    }
    const want = prepared ?? seekFor(c, pictureSourceAt(c, t), passing && surfaceTime === undefined);
    c.held = false;
    if (live) {
      if (surfaceTime === want) {
        if (!videoEffectsOn(c) && !drawnHere(c) && !fills(c) && showPreview(c)) return true;
        leavePreview(c);
      }
      /* its color moves and has not been drawn yet: its first table, before its picture shows without */
      if (c.color && !c.color.last && !c.draft && !ungraded) {
        await Promise.race([colorNow(c), new Promise((done) => setTimeout(done, COLOR_WAIT))]);
        if (turn !== watched) return false;
      }
      if ((prepared !== want && !await glance(c, want, scrub)) || turn !== watched || c.lastWant !== want) return false;
      if (revealOnSeek) show(c, true);
      dragCopies.drop(c);
      await liveEffects(c, want, false, scrub);
      if (turn !== watched || c.lastWant !== want) return false;
      gradeLive(c);
      drawFill(c, stage);
      c.pictured = true;
      return true;
    }
    if (!c.el.paused) c.el.pause();
    c.lastWant = want;
    // A checked, full-stage background is presented by the export canvas.
    // It shares this exact cut/clock, without a second HTML media seek.
    if (EXACT_HOST && c.surfaceBackground) { videoSeen.shown++; return; }
    await loaded(c);
    if (c.color) await colorNow(c);
    if (videoEffectsOn(c)) {
      await glance(c, want);
      await peopleNow(c);
      await drawVideoEffects(c, want, true, c.color ? { lut: gradeForEffects(c, clipLut(c)) } : {});
      drawFill(c, stage);
      videoSeen.shown++;
      return;
    }
    clearVideoEffects(c);
    /* a video coming on: shown before it is sought. A frame made current in the moment it turns visible is said to
       be presented, yet the picture keeps the frame it had for a second or so (Chromium, its frames sent apart from
       the page's): the same t drew two pictures */
    if (appears) await frames(2);
    /* one without a picture (a sound in a video clip) has no frame to show */
    if (await showVideoAt(c, want, clock === undefined ? await frameOf(c) : clock, packetClocks.get(url(c.row.src).pathname), c.span)) videoSeen.shown++;
    else if (c.el.videoWidth > 0) videoSeen.unshown++;
    await peopleNow(c);
    gradeLive(c);
    drawFill(c, stage);
    return;
  }
  /* a page closed while the playhead was far (see near): opened again, then drawn; one that will not open is the
     film's error in an exact frame, and shows nothing to a person watching */
  if (!live) await retireDamagedActiveClip(c);
  if (!c.child) {
    if (play) return false;
    if (scrub) return LEFT_OUT;
    c.speculativeWake = false;
    try { await wake(c); } catch (firstErr) {
      if (live) return false;
      let err = firstErr;
      if (err?.filmWakeLostGL) {
        await retireGLPage(c);
        await drainSpeculativeGL(t);
        try { await wake(c); err = null; } catch (retryErr) { err = retryErr; }
      }
      if (err) {
        const raw = String(err?.message ?? err);
        const prefix = `clip "${c.id}" (`;
        throw pageDrawError(c, err, raw.startsWith(prefix) ? raw : `clip "${c.id}" (${c.src}): ${raw}`, true);
      }
    }
    if (c.missing) return;
    if (!c.child || !c.shown || (live && turn !== watched)) return false;
  }
  /* an exact frame shows the page's pictures: it waits for them, as a video clip's frame waits for its file */
  if (!live) {
    await pageLoaded(c);
    // A page seek can finish while Chromium still has its hidden iframe's old video layer.
    // Make the newly visible layer compositable before the page seeks its first exact frame.
    if (appears && [...c.win.document.querySelectorAll('video')].some((v) => v.videoWidth && inPicture(v))) await frames(2);
  }
  const { child, win } = c;
  const stale = () => live && (turn !== watched || !c.shown || c.child !== child);
  /* a key held down: the seeks of its own videos arrive first too */
  if (live && passing && !scrub && !await footageArrives(win, stale)) return false;
  const local = sourceAt(c.span, t - c.at, c.row, c.native);
  if (!live && !nestedFilm(c.row.src)) win.__filmGL?.clearUnpainted?.(win);
  win.filmHost?.time?.(local, sampling.sample);
  if (win.filmHost) Object.assign(win.filmHost, { passing, standsIn: false });
  if (child.frameReadsOverrides) override(c, c.preview ?? c.overrides);
  /* a page's error says which clip and which of its own seconds (and samples), not only the film's t */
  try { await child.frame(local, { ...sampling }); }
  catch (e) {
    if (stale()) return false;
    const of = sampling.samples > 1 ? ` (sample ${sampling.sample} of ${sampling.samples})` : '';
    throw pageDrawError(c, e, `clip "${c.id}" (${c.src}) at its ${Number(local.toFixed(3))}s${of}: ${e?.message ?? e}`);
  }
  if (win.filmHost?.standsIn) window.filmHost.standsIn = true;
  if (stale()) return false;
  win.filmHost?.settle?.(local);
  if (!live) { c.follows = await mediaShown(win.document, steady); c.exactAt = serial; }
  c.drawn = true;
  c.everDrawn = true;
  override(c, c.preview ?? c.overrides, filmKeyframes);
  held(c, local);
  /* drawn again once they are in: the page laid its frame out without them, from its clock and its seed as they were
     (its random numbers as any drawing of t draws them) */
  if (!live && await overrideFonts(c)) {
    if (!nestedFilm(c.row.src)) c.win.__filmGL?.clearUnpainted?.(c.win);
    c.win.filmHost?.time?.(local, sampling.sample);
    await c.child.frame(local, { ...sampling });
    c.win.filmHost?.settle?.(local);
    held(c, local);
  }
  if (!live && !nestedFilm(c.row.src)) {
    const info = clipGL(c);
    c.glPeak = Math.max(c.glPeak ?? 0, info.live);
    if (info.damagedDisplay === 0) c.glCleanLossSeq = info.maxLostSeq;
  }
  keepBlurToItsOwnPicture(c, t);
  if (!live) {
    const image = visibleBrokenImage(c);
    if (image) throw new Error(`clip "${c.id}" (${c.src}): its visible image could not load: ${image}`);
  }
}

/**
 * For an exact frame, wait for the fonts a page's overrides name (a font picked in Studio for a line of words): the page
 * has loaded before they were put on, and such a font starts loading only once it is named, so the frame would be drawn
 * without its words. Laid out first, so that what they name starts loading; given up after PAGE_LOAD_MS. Whether it
 * waited.
 */
async function overrideFonts(c) {
  const doc = c.win.document;
  void doc.body?.offsetWidth;
  if (doc.fonts.status === 'loaded') return false;
  let timer;
  await Promise.race([doc.fonts.ready, new Promise((done) => { timer = setTimeout(done, PAGE_LOAD_MS); })]);
  clearTimeout(timer);
  return true;
}

/**
 * A page's animations held at its own second `local` again, after its overrides were put on: an override that names
 * another animation (a line of words' way in) makes a new one, which would otherwise play on by itself while the film
 * stands still.
 */
function held(c, local) {
  c.local = local;
  c.win?.filmHost?.settle?.(local);
}

/* ── caption tracks (SPEC §1 Captions): a track's <track>, its WebVTT cues drawn over the tracks below it ── */


/** The caption tracks of `value`, each with its layer and its file read: those gone taken out. */
async function syncCaptions(value) {
  if (!captionBase && value.tracks.some((t) => t.captions)) {
    captionBase = document.createElement('style');
    captionBase.textContent = CAPTION_BASE_CSS;
    document.head.append(captionBase);
    /* the library text's fonts and motions: a caption's look can be any of its looks */
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '__film/caption-text.css' });
    captionFonts = link;
    captionText = new Promise((done) => { link.onload = done; link.onerror = done; });
    document.head.append(link);
  }
  const want = value.tracks.flatMap((track, ti) => (track.captions && !(renderRanges && track.hidden) ? [{ ti, track }] : []));
  for (const layer of [...captionLayers]) {
    if (want.some((w) => w.ti === layer.ti && w.track.captions.src === layer.src)) continue;
    layer.el.remove();
    layer.css.remove();
    captionLayers.splice(captionLayers.indexOf(layer), 1);
  }
  await captionText;
  await Promise.all(want.map(async ({ ti, track }) => {
    let layer = captionLayers.find((l) => l.ti === ti);
    if (!layer) {
      const el = document.createElement('div');
      el.dataset.filmCaptions = String(ti);
      Object.assign(el.style, { width: stage.w + 'px', height: stage.h + 'px' });
      sectionOf(ti, track).append(el);
      const css = document.createElement('style');
      document.head.append(css);
      layer = { ti, src: track.captions.src, el, css, cues: [], cuesAt: indexCues([]), regions: new Map(), on: new Map(), hidden: false, locked: false, read: null };
      captionLayers.push(layer);
    }
    layer.hidden = Boolean(track.hidden);
    layer.locked = Boolean(track.locked);
    layer.el.style.zIndex = String(value.tracks.length - ti); // track 0 on top
    Object.assign(layer.el.style, { width: stage.w + 'px', height: stage.h + 'px' });
    layer.read ??= readCaptions(layer);
    await layer.read;
  }));
}

/** What some caption tracks are drawn from instead of their files, by their src (an editor's: see `captions`). */
let captionTexts = null;

/**
 * A caption track's file read into its layer: its cues, its regions, its STYLE as the page's CSS. `draft`: what is shown
 * instead of the file (an editor's change not written yet). The last asked is the one shown.
 */
async function readCaptions(layer, draft = null) {
  const turn = layer.turn = (layer.turn ?? 0) + 1;
  let text = draft ?? captionTexts?.[layer.src];
  if (typeof text !== 'string') {
    const res = await fetch(url(layer.src), { cache: 'no-store' }).catch(() => null);
    if (!res?.ok) {
      if (!SKIP_MISSING) throw new Error(`caption track ${layer.ti + 1} (${layer.src}): its file is not there`);
      layer.cues = [];
      layer.cuesAt = indexCues(layer.cues);
      return;
    }
    text = await res.text();
  }
  const vtt = readVtt(text);
  const legacy = await subtitleLayout(vtt);
  if (turn !== layer.turn) return;
  layer.legacy = null;
  if (legacy) {
    const src = './legacy-subtitle.mjs'; // The host serves the same pure renderer used for a legacy burn.
    const paint = await import(src);
    layer.legacy = { ...legacy, style: paint.parseFilmSubtitleStyle(legacy.style), paint };
  }
  /* An empty cue has no words to paint. Its padded box would otherwise flash on the picture. */
  // The export planner walks every cue, including those outside the current frame.
  layer.cues = vtt.cues.filter((cue) => cuePlain(cue.text).trim());
  layer.cuesAt = indexCues(layer.cues);
  layer.regions = new Map(vtt.regions.map((r) => regionBox(r)).map((r) => [r.id, r]));
  layer.css.textContent = cueCss(vtt.styles.join('\n'), `[data-film-captions="${layer.ti}"]`);
  /* the fonts it names, loaded before a frame is drawn with them (they are shown only once loaded) */
  const named = vtt.styles.join('\n');
  await Promise.all([...document.fonts].filter((f) => named.includes(f.family.replace(/^["']|["']$/g, ''))).map((f) => f.load().catch(() => null)));
  for (const el of layer.on.values()) el.remove();
  layer.on.clear();
  layer.el.replaceChildren();
}

/** A cue's text as elements: its spans as the tags WebVTT names (`<c>`, `<v voice>`…), a word after a timestamp marked by it. */
function cueContent(parent, nodes, t = null) {
  for (const n of nodes) {
    if (n.type === 'text') {
      /* a word said as the span it is in opens (`<00:00:02.500><c.em>word</c>`) comes with it, not once more by itself */
      if (n.t === t || n.t == null) { parent.append(n.text); continue; }
      const span = document.createElement('span');
      span.dataset.t = String(n.t);
      span.textContent = n.text;
      parent.append(span);
      continue;
    }
    const el = document.createElement(n.tag);
    if (n.classes.length) el.className = n.classes.join(' ');
    if (n.tag === 'v' && n.annotation) el.setAttribute('voice', n.annotation);
    if (n.tag === 'lang' && n.annotation) el.setAttribute('lang', n.annotation);
    if (n.t != null) el.dataset.t = String(n.t);
    cueContent(el, n.children, n.t);
    parent.append(el);
  }
}

/** @type {Map<string, boolean>} */
const uprights = new Map();
/**
 * Whether words that are to lean stand as they did: a font made slanted (Smiley Sans) is not slanted by the browser.
 * Seen by drawing them.
 */
function staysUpright(words, css) {
  const said = words.replace(/[\s\p{Extended_Pictographic}]+/gu, '').slice(0, 4);
  if (!said || css.fontStyle === 'normal') return false;
  const key = [said, css.fontWeight, css.fontFamily].join(' ');
  if (!uprights.has(key)) {
    const pen = /** @type {OffscreenCanvasRenderingContext2D} */ (new OffscreenCanvas(160, 48).getContext('2d', { willReadFrequently: true }));
    const [as, asked] = ['normal', 'italic'].map((style) => {
      pen.clearRect(0, 0, 160, 48);
      pen.font = `${style} ${css.fontWeight} 32px ${css.fontFamily}`;
      pen.fillText(said, 8, 36);
      return pen.getImageData(0, 0, 160, 48).data;
    });
    uprights.set(key, as.some(Boolean) && as.every((v, i) => v === asked[i]));
  }
  return uprights.get(key);
}

/** A cue's element, placed as its settings say (an `auto` one stacked from the bottom, a region's in its region). */
function cueElement(layer, cue) {
  const box = document.createElement('div');
  box.className = 'cue';
  const text = document.createElement('span');
  text.className = 'cue-text';
  if (cue.id) text.dataset.cueId = cue.id;
  /* its words in a box of their own: what a fill paints and a motion moves (CAPTION_BASE_CSS) */
  const words = document.createElement('span');
  words.className = 'cue-words';
  const said = cueNodes(cue.text);
  cueContent(words, said);
  text.append(words);
  box.append(text);
  box.style.setProperty('--clip-length', `${Math.max(0, cue.end - cue.start)}s`);
  const at = cueLayout(cue.settings, new Set(layer.regions.keys()));
  box.style.textAlign = at.align;
  let into = layer.el;
  if (at.mode === 'auto') {
    into = layer.el.querySelector(':scope > .cue-auto') ?? layer.el.appendChild(Object.assign(document.createElement('div'), { className: 'cue-auto' }));
  } else if (at.mode === 'region') {
    const r = layer.regions.get(at.region);
    into = layer.el.querySelector(`:scope > .cue-region[data-region="${CSS.escape(at.region)}"]`) ?? layer.el.appendChild(Object.assign(document.createElement('div'), { className: 'cue-region' }));
    into.dataset.region = at.region;
    Object.assign(into.style, { left: r.left + '%', top: r.top + '%', width: r.width + '%', height: r.height + '%' });
  } else {
    Object.assign(box.style, { left: at.left + '%', width: at.width + '%', ...(at.top != null ? { top: at.top + '%' } : { bottom: at.bottom + '%' }), ...(at.shift ? { transform: `translateY(${at.shift}%)` } : {}) });
  }
  // Both stacks lay out a cue relative to their own width.
  if (at.mode === 'auto' || at.mode === 'region') {
    Object.assign(box.style, { width: at.width + '%', marginLeft: at.left + '%', alignSelf: 'flex-start' });
  }
  into.append(box);
  /* its lines' space and its letters' lean; with a fill under an outline or a shadow, the words once with those and
     over them once with the fill (CAPTION_BASE_CSS) */
  const css = getComputedStyle(words), filled = css.backgroundImage !== 'none';
  const em = parseFloat(css.fontSize) || 1, line = Math.round(((parseFloat(css.lineHeight) || 1.25 * em) / em) * 1000) / 1000;
  const say = (name, n) => { if (n > 0) words.style.setProperty(name, `${Math.round(n * 10000) / 10000}em`); };
  if (line !== 1.25) {
    say('--tight', (1.25 - line) / 2);
    say('--loose', (line - 1.25) / 2);
    /* the box behind is of the usual height around one line, whatever the space between two */
    words.style.lineHeight = String(line);
    text.style.lineHeight = '1.25';
  }
  if (filled && [words, ...words.querySelectorAll('i')].some((el) => getComputedStyle(el).fontStyle !== 'normal')) say('--lean', 0.25);
  if (staysUpright(words.textContent ?? '', css)) {
    const lean = document.createElement('span');
    lean.className = 'cue-lean';
    words.replaceWith(lean);
    lean.append(words);
  }
  if (filled && (parseFloat(css.webkitTextStrokeWidth) > 0 || css.textShadow !== 'none')) {
    const over = document.createElement('span'), under = document.createElement('span');
    over.className = 'cue-over';
    over.append(...words.childNodes);
    under.className = 'cue-under';
    under.setAttribute('aria-hidden', 'true');
    cueContent(under, said);
    words.append(over, under);
    words.dataset.layers = '';
  }
  /* a region is as high as its lines at the usual size: one drawn taller is not cut off at its top */
  if (at.mode === 'region' && text.getBoundingClientRect().top < into.getBoundingClientRect().top - 1) into.dataset.tall = '';
  /* one its place would leave partly out of the picture is at its edge, as WebVTT has it (a second line at `line:90%`) */
  if (at.mode === 'placed') {
    const [cue, all] = [box.getBoundingClientRect(), layer.el.getBoundingClientRect()];
    if (cue.height <= all.height && (cue.bottom > all.bottom + 0.5 || cue.top < all.top - 0.5)) {
      Object.assign(box.style, { transform: '', top: '', bottom: '', [cue.top < all.top ? 'top' : 'bottom']: '0' });
    }
  }
  return box;
}

/** @type {WeakMap<Element, { words: { el: Element, at: number, past: boolean | null, future: boolean | null }[], anims: Map<Animation, number>, read: boolean }>} */
const cuesKept = new WeakMap();

/** @type {WeakMap<object[], Set<string>>} */
const cueClasses = new WeakMap();
/** The classes a track's own words have (`<c.loud>`), read once. */
function classesOf(cues) {
  let names = cueClasses.get(cues);
  if (names) return names;
  names = new Set();
  const read = (nodes) => { for (const n of nodes) if (n.type === 'tag') { for (const name of n.classes) names.add(name); read(n.children); } };
  for (const cue of cues) if (cue.text.includes('<')) read(cueNodes(cue.text));
  cueClasses.set(cues, names);
  return names;
}

// A native compositor can hold a caption until the cue or a styled word changes. Read the same parsed
// cues as drawCaptions, including those not on screen yet. A legacy subtitle uses its own clock and paint.
function captionPlan(boundary) {
  if (!captionLayers.length || !captionBase?.sheet || !captionFonts?.sheet) return null;
  const sheets = new Set([captionBase.sheet, captionFonts.sheet]);
  /* what a rule of the film's own would have to name to be about a caption (cueElement) */
  const names = new Set(['cue', 'cue-auto', 'cue-region', 'cue-text', 'cue-words', 'past', 'future']);
  const tracks = [];
  for (const { ti, src, el, css, cues, hidden, legacy } of captionLayers) {
    if (legacy || hidden || !css.sheet) return null;
    sheets.add(css.sheet);
    for (const name of classesOf(cues)) names.add(name);
    let past = false, future = false;
    for (const rule of css.sheet.cssRules) {
      // Only rules confined to the cue and independent of the underlying picture. In particular a
      // transition, CSS animation or animated image can change between two word timestamps.
      if (!(rule instanceof CSSStyleRule) || rule.cssRules.length
        || /(?:url|image-set|paint|random)\(/i.test(rule.style.cssText)) return null;
      for (const property of rule.style) {
        if (/^(?:animation-|transition-|backdrop-filter|mix-blend-mode)/.test(property)) return null;
        if (['--in', '--out', '--loop'].includes(property) && rule.style.getPropertyValue(property).trim() !== 'none') return null;
      }
      const scope = `[data-film-captions="${ti}"] .cue-text`;
      for (const selector of rule.selectorText.split(',')) {
        const s = selector.trim();
        if (!s.startsWith(scope) || !/^(?: ?:is\((?:[.\w-]+|\[data-cue-id="[\w-]+"\])\))?$/.test(s.slice(scope.length))) return null;
        past ||= s.includes('.past');
        future ||= s.includes('.future');
      }
    }
    const changes = new Set();
    if (boundary) {
      const words = nodes => {
        for (const n of nodes) {
          // Exactly at a timestamp the word is neither past nor future.
          if (n.t != null) {
            if (future) changes.add(boundary(n.t));
            if (past) changes.add(boundary(n.t, true));
          }
          if (n.type === 'tag') words(n.children);
        }
      };
      let previous = -Infinity;
      for (const cue of cues) {
        // A backwards seek into out-of-order overlapping cues could stack the text differently.
        if (cue.start < previous) return null;
        previous = cue.start;
        changes.add(boundary(cue.start));
        changes.add(boundary(cue.end));
        if (past || future) words(cueNodes(cue.text));
      }
    }
    tracks.push({ track: ti, src, el, changes: [...changes].sort((a, b) => a - b) });
  }
  return { tracks, sheets, names };
}

const noCues = new Set();
/** The caption tracks at film second t: the cues on now shown, their words past and future, their animations at their own time. */
function drawCaptions(t) {
  for (const layer of captionLayers) {
    layer.el.style.visibility = layer.hidden ? 'hidden' : 'visible';
    if (layer.legacy) {
      const { cues, style, paint } = layer.legacy;
      const cue = layer.hidden ? null : paint.filmSubtitleAt(cues, t * 1000);
      // Static legacy cues keep their DOM and selection while the playhead advances.
      const still = !style.karaoke && !style.fadeMs;
      const size = stage.w + 'x' + stage.h;
      if (still && layer.legacy.cue === cue && layer.legacy.size === size) continue;
      layer.changedAtDraw = draws;
      layer.legacy.cue = cue;
      layer.legacy.size = size;
      layer.on.clear();
      layer.el.innerHTML = cue ? paint.filmSubtitleFrameHtml([cue], style, stage, t * 1000) : '';
      const box = layer.el.firstElementChild?.firstElementChild;
      if (box) {
        box.firstElementChild?.setAttribute('data-subtitle-text', '');
        layer.on.set(cue, box);
      }
      continue;
    }
    const now = layer.hidden ? noCues : layer.cuesAt(t);
    for (const [cue, el] of layer.on) if (!now.has(cue)) {
      layer.changedAtDraw = draws;
      el.remove();
      layer.on.delete(cue);
    }
    // After a backward seek an earlier cue may reappear before a surviving cue.
    // Appending it at the end would invert their stack relative to a fresh draw.
    if (layer.on.size && now.size > 1) {
      let inserting = false;
      for (const cue of now) {
        if (!layer.on.has(cue)) inserting = true;
        else if (inserting) {
          layer.on.clear();
          layer.el.replaceChildren();
          break;
        }
      }
    }
    for (const cue of now) {
      let el = layer.on.get(cue);
      /* what is kept of a cue while it is on: its timed words, and the animations held so far */
      let kept = el ? cuesKept.get(el) : null;
      if (!el || !kept) {
        el ??= cueElement(layer, cue);
        kept = { words: [...el.querySelectorAll('[data-t]')].map((w) => ({ el: w, at: Number(w.dataset.t), past: null, future: null })), anims: new Map(), read: false };
        cuesKept.set(el, kept);
      }
      layer.on.set(cue, el);
      /* a word turned (said now, or not yet again): its look may animate it from there */
      let turned = !kept.read;
      kept.read = true;
      for (const w of kept.words) {
        const past = w.at < t, future = w.at > t;
        if (w.past !== past) { w.past = past; w.el.classList.toggle('past', past); turned = true; }
        if (w.future !== future) { w.future = future; w.el.classList.toggle('future', future); turned = true; }
      }
      /* each animation on the cue's own time, from its start or from the timestamp before the element. They are read
         when the cue comes on and when a word turns, not every frame (each reading looks through every animation of
         the page), and kept: one past its end is no longer said, yet shows again when the playhead goes back */
      if (turned) {
        layer.changedAtDraw = draws;
        for (const a of el.getAnimations({ subtree: true })) {
          if (kept.anims.has(a)) continue;
          const from = a.effect?.target?.closest?.('[data-t]')?.dataset.t;
          kept.anims.set(a, from != null ? Number(from) : cue.start);
        }
      }
      for (const [a, from] of kept.anims) {
        if (a.playState === 'idle' || !el.contains(a.effect?.target ?? null)) { kept.anims.delete(a); continue; }
        if (a.playState !== 'paused') a.pause();
        const at = Math.max(0, t - from) * 1000;
        if (a.currentTime !== at) a.currentTime = at;
      }
    }
    for (const box of layer.el.querySelectorAll(':scope > .cue-auto, :scope > .cue-region')) if (!box.childElementCount) box.remove();
  }
}

/** The lines words are drawn in, as the browser breaks them (a typed new line too), and how far across they reach. */
function drawnLines(el) {
  const range = document.createRange();
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const lines = [''];
  let left = Infinity, right = -Infinity, on = null;
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    /* the words written a second time under a fill, and a reading above its characters, are on no line of their own */
    if (node.parentElement.closest('.cue-under')) continue;
    const reading = node.parentElement.closest('rt');
    let at = 0;
    for (const ch of node.data) {
      range.setStart(node, at);
      range.setEnd(node, at += ch.length);
      if (ch === '\n') { lines.push(''); on = null; continue; }
      const box = reading ? null : [...range.getClientRects()].find((r) => r.width > 0);
      if (box) {
        const middle = (box.top + box.bottom) / 2;
        if (on && (middle < on.top || middle > on.bottom)) { lines.push(''); on = null; }
        on = on ? { top: Math.min(on.top, box.top), bottom: Math.max(on.bottom, box.bottom) } : { top: box.top, bottom: box.bottom };
        if (ch.trim()) { left = Math.min(left, box.left); right = Math.max(right, box.right); }
      }
      lines[lines.length - 1] += ch;
    }
  }
  return { lines: lines.map((line) => line.trim()).filter(Boolean), left, right };
}

/**
 * How each caption is drawn, for an editor that is given its words to draw itself (a 剪映 or CapCut draft): a list a
 * track, top one first, its cues with words in their file's order, each on the picture alone: its lines, the middle of
 * its words and how wide they are, its type's size and how far apart its lines are. Parts of the picture's width (`x`,
 * `w`) and height (`y`, `size`, `pitch`). Null for one not drawn. The next frame draws the captions again.
 */
function captionLayouts() {
  return captionLayers.filter((layer) => !layer.hidden).sort((a, b) => a.ti - b.ti).map((layer) => {
    const { legacy } = layer;
    const clear = () => { layer.on.clear(); layer.el.replaceChildren(); if (legacy) legacy.cue = undefined; };
    const all = layer.el.getBoundingClientRect();
    const out = (legacy ? legacy.cues : layer.cues).filter((cue) => cue.text.trim()).map((cue) => {
      clear();
      if (legacy) layer.el.innerHTML = legacy.paint.filmSubtitleFrameHtml([cue], legacy.style, stage, cue.startMs + cue.durMs / 2);
      const box = legacy ? layer.el.firstElementChild?.firstElementChild : cueElement(layer, cue);
      const text = legacy ? box?.firstElementChild : box?.querySelector('.cue-text');
      if (!text) return null;
      /* where it rests, not where its way in begins */
      for (const a of box.getAnimations({ subtree: true })) a.cancel();
      const { lines, left, right } = drawnLines(text);
      if (!lines.length || !(right > left)) return null;
      const css = getComputedStyle(text.querySelector('.cue-words') ?? text), around = getComputedStyle(text), r = text.getBoundingClientRect();
      const px = parseFloat(css.fontSize), k = all.height / stage.h;
      const top = r.top + parseFloat(around.paddingTop) * k, bottom = r.bottom - parseFloat(around.paddingBottom) * k;
      return { lines, x: ((left + right) / 2 - all.left) / all.width, y: ((top + bottom) / 2 - all.top) / all.height, w: (right - left) / all.width,
        size: px / stage.h, pitch: (parseFloat(css.lineHeight) || px * 1.25) / stage.h };
    });
    clear();
    return out;
  });
}

window.__filmVideos = () => ({ ...videoSeen });

// A flat SVG page draws synchronously at the film clock. The new-surface screenshot still
// rasterizes every pose in Chromium, including fractional edges and group opacity.
const paintedSvgs = new WeakMap();
window.__filmPresentedSvg = () => {
  if (!EXACT_HOST || !window.filmHost?.reuseWakeFrame || captionLayers.length) return false;
  let page;
  for (const c of clips) {
    // The SVG may already be warm from drawing over the outgoing video.
    if (!c.seen && c.kind !== 'sound' && c.visibilityDraw === draws) return false;
    if (!c.seen || c.kind === 'sound') continue;
    if (page || c.kind !== 'page') return false;
    page = c;
  }
  return presentedSvg(page);
};

function presentedSvg(page) {
  if (!page || page.exactAt !== draws || page.moves || page.fade || page.overrides?.length) return false;
  const win = page.win, doc = win?.document;
  const svg = doc?.body?.querySelector(':scope > svg');
  if (!svg || svg.namespaceURI !== 'http://www.w3.org/2000/svg' || !win.filmHost || win.filmHost.frameRequested
    || document.getAnimations().length || document.fonts.status !== 'loaded'
    || doc.readyState !== 'complete' || doc.fonts.status !== 'loaded' || doc.adoptedStyleSheets.length
    || doc.querySelector('link, base, meta[http-equiv], script[src]')) return false;
  for (const el of doc.body.childNodes) {
    if (el.nodeType === 3 && el.textContent.trim()) return false;
    if (el.nodeType === 1 && el !== svg && !['script', 'style'].includes(el.localName)) return false;
  }
  // SMIL, external paint servers, text, filters and 3D layers can change after layout.
  const nodes = svg.getElementsByTagName('*');
  if (nodes.length > 256) return false;
  for (const el of nodes) {
    if (el.namespaceURI !== svg.namespaceURI || !/^(?:svg|g|path|rect|circle|ellipse|line|polyline|polygon|title|desc)$/.test(el.localName)) return false;
  }
  for (const el of [page.el, doc.documentElement, doc.body, svg, ...nodes]) {
    const css = el.ownerDocument.defaultView.getComputedStyle(el);
    // The individual transform properties do not appear in the computed transform matrix.
    if (el.shadowRoot || !flatLayer(css) || css.filter !== 'none' || css.clipPath !== 'none' || css.maskImage !== 'none'
        || css.rotate !== 'none' || css.translate.split(' ').length > 2 || css.scale.split(' ').length > 2
        || css.backgroundImage !== 'none' || css.mixBlendMode !== 'normal' || css.fill.startsWith('url(') || css.stroke.startsWith('url(')
        || css.markerStart !== 'none' || css.markerMid !== 'none' || css.markerEnd !== 'none') return false;
  }
  for (const animation of doc.getAnimations()) {
    const effect = animation.effect;
    if (!(animation instanceof win.CSSAnimation) || animation.playState !== 'paused' || animation.timeline !== doc.timeline
      || !(effect instanceof win.KeyframeEffect) || !svg.contains(effect.target) || effect.pseudoElement
      || effect.getKeyframes().some(key => Object.keys(key).some(k =>
        !['offset', 'computedOffset', 'easing', 'composite', 'transform', 'translate', 'scale', 'opacity'].includes(k)))) return false;
  }
  const previous = paintedSvgs.get(svg);
  paintedSvgs.set(svg, draws);
  return previous === draws - 1 && page.visibilityDraw !== draws;
}

// The Windows host asks this only for an immediate new-surface screenshot. Every visible video needs this
// draw's presentation. Return 'video-only' only when the same layers are already on screen and a fresh
// video frame is all that needs compositing. Keep a layout tick for changed text and flat transforms.
const paintedClips = new WeakMap();
window.__filmPresentedVideo = (stillPictures = [], allowImmediate = false, svgOverlay = false) => {
  if (!EXACT_HOST || !window.filmHost?.reuseWakeFrame) return false;
  let video = false, settled = true, same = allowImmediate, movingSvg = false;
  for (const c of clips) {
    if (c.visibilityDraw === draws) settled = false;
    if (!c.seen || c.kind === 'sound') continue;
    if (c.moves || !plainLayer(c.el, c.kind === 'video') || fillShown(c) || (c.kind === 'still' && videoEffectsShown(c))) return false;
    const previous = paintedClips.get(c.el);
    const style = c.el.style.cssText, src = c.el.currentSrc, classes = c.el.className;
    if (previous?.draw !== draws - 1 || previous.style !== style || previous.src !== src || previous.classes !== classes) same = false;
    paintedClips.set(c.el, { draw: draws, style, src, classes });
    if (c.kind === 'video') {
      if (c.presentedAtDraw !== draws || !c.el.paused || c.el.seeking || c.el.readyState < 2) return false;
      if (c.draft || c.liveLut || c.color || c.presented == null || c.presented !== heldAt(c.el)) same = false;
      video = true;
    } else if (c.kind === 'still') {
      if (c.anim || c.pictureLut || c.color || !c.el.complete || !c.el.naturalWidth
          || (!/\.jpe?g$/i.test(url(c.row.src).pathname) && !stillPictures.includes(c.el.currentSrc))) return false;
    } else if (c.kind === 'page') {
      const page = settledPage(c, stillPictures);
      if (!page && svgOverlay && !captionLayers.length && presentedSvg(c)) movingSvg = true;
      else {
        if (!page) settled = false;
        if (page !== 'unchanged') same = false;
      }
    } else return false;
  }
  if (!video || !settled || captionLayers.some((layer) => layer.changedAtDraw === draws)) return false;
  if (!document.getAnimations().every(({ effect }) => effect?.target?.style?.visibility === 'hidden'
    && getComputedStyle(effect.target).visibility === 'hidden')) return false;
  // Only the SVG contents may have changed. The video must have presented
  // this seek's decoded frame and the new SVG pose still gets a layout tick.
  if (movingSvg) return same && 'svg-video';
  return same ? 'video-only' : true;
};

// Only per-pixel colour operations on a paused video. A blur, a backdrop or a 3D layer still gets both waits.
const colourOnly = /^(?:(?:brightness|contrast|saturate)\([0-9.]+\)\s*)+$/;
function plainLayer(el, video = false) {
  const style = el.ownerDocument.defaultView.getComputedStyle(el);
  return flatLayer(style) && (style.filter === 'none' || (video && colourOnly.test(style.filter)));
}

function flatLayer(style) {
  return style.backdropFilter === 'none' && style.perspective === 'none'
    && style.transformStyle !== 'preserve-3d' && !style.transform.startsWith('matrix3d');
}

// Text cards can write the very same text and classes on every call. For small SVGs and their shadows, only
// accept the exact markup already painted on the preceding draw. The record lives with this document and
// never leaves Chromium. No frame() call, image wait, caption update or screenshot is skipped.
const paintedPages = new WeakMap();
function settledPage(c, stillPictures) {
  const doc = c.win?.document;
  if (!doc || c.exactAt !== draws || !c.win.filmHost || c.win.filmHost.frameRequested
      || doc.readyState !== 'complete' || doc.fonts.status !== 'loaded' || doc.getAnimations().length
      || doc.querySelector('video, iframe, canvas, picture, object, embed, marquee, animate, animateMotion, animateTransform, set, image, use, foreignObject')) return false;
  const nodes = doc.getElementsByTagName('*');
  if (nodes.length > 96) return false;
  // The extension alone does not distinguish a PNG from an APNG. Only the local server can vouch
  // for the bytes it just served. Also require a fully loaded, stable source in this document.
  for (const img of doc.images) {
    if (!img.complete || !img.naturalWidth || img.srcset || !stillPictures.includes(img.currentSrc)) return false;
  }
  let checkPaint = doc.images.length > 0;
  for (const el of nodes) {
    const style = c.win.getComputedStyle(el);
    if (el.shadowRoot || !flatLayer(style)) return false;
    if (el.localName === 'svg') checkPaint = true;
    if (style.filter === 'none') continue;
    const local = /^url\("#([^"]+)"\)$/.exec(style.filter);
    if (local) {
      const filter = doc.getElementById(local[1]);
      if (filter?.localName !== 'filter' || filter.childElementCount !== 1 || filter.firstElementChild.localName !== 'feDropShadow') return false;
    } else if (!/^drop-shadow\((?:rgba?\([^)]*\)|[^()])+\)$/.test(style.filter)) return false;
    checkPaint = true;
  }
  if (doc.documentElement.textContent.length > 32768) return !checkPaint;
  const markup = doc.documentElement.outerHTML;
  if (markup.length > 32768) return !checkPaint;
  const previous = paintedPages.get(doc);
  const same = previous?.draw === draws - 1 && previous.markup === markup;
  paintedPages.set(doc, { draw: draws, markup });
  return same ? 'unchanged' : !checkPaint;
}

window.film = {
  /* asked every frame while the film plays (a host stops at its end) */
  get duration() {
    if (lengthNow == null) { let end = 0.001; for (const c of clips) if (!c.hidden && c.end > end) end = c.end; lengthNow = end; }
    return lengthNow;
  },
  width: stage.w, height: stage.h,
  ready: loading,
  frame(t, how) { return draw(t, false, null, null, samplingOf(how)); },
};

/* for every tool that plays the film's sound (render, look, Studio's preview and exports): what is heard, where, how
   loud; `src` is a path on the film's origin */
window.__filmSounds = () => sounds;
/* for a host waiting for `ready`: how many clips have loaded, so a long film still loading is told from a stuck one */
window.__filmProgress = () => progress;
/* for `look`: where each picture starts, to check the picture is there */
window.__filmCuts = () => clips.filter((c) => c.kind !== 'sound' && !c.hidden && !c.disabled).map((c) => ({ id: c.id, src: c.src, at: c.at, end: c.end }));
/* for an editor: where every clip sits on the film, sounds included, in seconds, its source's own length and picture
   size (a page's width × height, a video's frame, a still's pixels; none for a sound), whether it is a page that sets
   no size of its own (`reflows`: laid out at its clip's size, else the stage's), and how a picture looks */
window.__filmSpans = () => clips.map(spanOf);
const spanOf = (c) => ({
  id: c.id, src: c.src, track: c.track, at: c.at, end: c.end, native: Number.isFinite(c.native) ? c.native : null,
  // Exporters draw from pictureAt but still sample the source against at.
  ...(c.pictureAt < c.at ? { pictureAt: c.pictureAt } : {}),
  ...(c.pictureEnd < c.end ? { pictureEnd: c.pictureEnd } : {}),
  ...(c.kind !== 'sound' && c.nw > 0 && c.nh > 0 ? { w: c.nw, h: c.nh } : {}),
  ...(c.kind === 'page' && !c.own ? { reflows: true } : {}),
  ...(c.missingScript ? { missingScript: c.missingScript } : {}),
  ...(c.trimOutside ? { trimOutside: true } : {}),
  ...(c.durationUnknown ? { durationUnknown: true } : {}),
  ...(c.inner?.length ? { nestedAudio: true } : {}),
  ...(c.el ? { look: lookOf(c) } : {}),
});
/**
 * How a picture looks as all of the film's CSS for it makes it (its classes and its own style): what an editor shows.
 * Its opacity is its own, not as a fade has it now.
 */
function lookOf(c) {
  const { opacity, blend } = fillLook(c);
  const css = getComputedStyle(c.el);
  return {
    fit: css.objectFit, position: css.objectPosition, radius: css.borderTopLeftRadius, opacity: c.faded && c.base != null ? String(c.base) : opacity,
    /* its grade's filter and its finish's are the host's, put before its own (filtersOn) */
    blend, clip: css.clipPath, filter: css.filter.replace(/url\(["']?#of-(?:finish-|grade-|lighter)[^)]*\)\s*/g, '') || 'none',
  };
}
/* for `look`: the person's tweaks inside pages, whether each still finds its element in the frames drawn, fades, and
   how a clip's sound is changed */
window.__filmOverrides = () => clips.filter((c) => (c.overrides?.length || c.fade || c.audio) && !c.hidden).map((c) => ({
  id: c.id, src: c.src, drawn: Boolean(c.drawn || c.everDrawn), overrides: (c.overrides ?? []).map((o, i) => ({ ...o, found: Boolean(c.found[i]) })),
  ...(c.fade ? { fade: clipFade(c.row) } : {}), ...(c.audio ? { audio: c.audio } : {}),
}));

if (EXACT_HOST) {
  window.__filmActiveGLDemand = (t) => {
    let activeLive = 0, inactiveLive = 0;
    for (const c of pageClips) {
      if (activeAt(c, t)) {
        if (nestedFilm(c.row.src)) {
          const local = sourceAt(c.span, Math.max(0, t - c.at), c.row, c.native);
          const sub = c.win?.__filmActiveGLDemand?.(local);
          activeLive += c.win?.__filmGL?.own?.().live ?? 0;
          if (sub) {
            activeLive += sub.activeLive;
            inactiveLive += sub.inactiveLive;
          }
        } else {
          activeLive += clipGL(c).live;
        }
      } else if (c.child || !c.wakeFailed) {
        inactiveLive += releasableGL(c);
      }
    }
    return { activeLive, inactiveLive };
  };
  window.__filmMarkCleanGL = (t) => {
    for (const c of pageClips) {
      if (!activeAt(c, t) || !c.child || !c.win) continue;
      if (nestedFilm(c.row.src)) {
        const local = sourceAt(c.span, Math.max(0, t - c.at), c.row, c.native);
        c.win.__filmMarkCleanGL?.(local);
      } else {
        c.glCleanLossSeq = clipGL(c).maxLostSeq;
      }
    }
  };
  window.__filmCanRecoverGL = (t, visibleStillLost = 0) => {
    const { activeLive, inactiveLive } = window.__filmActiveGLDemand(t);
    if (inactiveLive > 0) return true;
    return exactMaxGL > 0 && activeLive + visibleStillLost <= exactMaxGL;
  };
  window.__filmRecoverGL = async (t) => {
    exactTargetT = t >= 0 ? t : null;
    await drainSpeculativeGL(t);
    if (t < 0) return;
    const topWin = sameOriginTop();
    for (const c of pageClips) {
      if (!activeAt(c, t)) continue;
      if (nestedFilm(c.row.src) && c.win?.__filmRecoverGL) {
        const local = sourceAt(c.span, Math.max(0, t - c.at), c.row, c.native);
        await c.win.__filmRecoverGL(local);
      } else if (c.child && c.win) {
        const stillLostVis = topWin.__filmGL
          ? (await topWin.__filmGL.visibleLost(topWin, false, c.win)).length > 0
          : clipGL(c).lostDisplay > 0;
        if (stillLostVis) await retireGLPage(c);
        else c.glCleanLossSeq = clipGL(c).maxLostSeq;
      }
    }
  };
}

/* ── for an editor: change the film in place, find what is under a point, show a tweak before it is kept ── */

/** A clip's element as film.html holds it (film-doc's clipTag), for a clip an edit added; its file is not loaded yet. */
function element(row) {
  const shell = document.createElement('template');
  shell.innerHTML = clipTag(row);
  const el = document.importNode(shell.content.firstElementChild, true);
  if (el.localName === 'video' || el.localName === 'audio') el.preload = 'none';
  /* a page opens when it is loaded (see wakePage), a few at a time */
  if (el.localName === 'iframe') el.removeAttribute('src');
  /* out of sight until it is placed and drawn: a page loading would show at its own size in the corner */
  el.style.visibility = 'hidden';
  forget();
  return el;
}

/**
 * The film's keyframes after an edit: all of them in a <style> of their own at the end of the head, so each one there
 * stands over the one of its name the film was loaded with (a running animation takes its keyframes' change).
 */
let keyframesStyle = null;
function keyframesNow(keyframes) {
  if (!keyframes) return;
  filmKeyframes = keyframes;
  keyframesFinished = FINISHED.test(JSON.stringify(keyframes));
  keyframesMask = MASK_MOVES.test(JSON.stringify(keyframes));
  keyframesColor = COLOR_MOVES.test(JSON.stringify(keyframes));
  keyframesStyle ??= document.head.appendChild(document.createElement('style'));
  const text = Object.entries(keyframes).map(([name, body]) => `@keyframes ${name} { ${body} }`).join('\n');
  if (keyframesStyle.textContent !== text) { keyframesStyle.textContent = text; forget(); }
}

/** Track `ti`'s section; one more is made after the last for a track the film did not have when it loaded. */
function sectionOf(ti, track) {
  while (sections.length <= ti) {
    const s = document.createElement('section');
    for (const flag of ['hidden', 'muted', 'locked']) if (track[flag] && sections.length === ti) s.setAttribute(flag, '');
    s.style.display = 'contents';
    if (sections.length) sections.at(-1).after(s); else document.body.append(s);
    sections.push(s);
  }
  return sections[ti];
}

/**
 * The film after an edit, changed in place: clips kept (by id, with the same source) take their new fields, clips
 * added get elements and load (a video's file only once the playhead comes near), clips gone are taken out. False
 * when the film has to be loaded again: another head (its styles), or a clip that cannot load (that says why). Another
 * stage is changed in place too (reshape).
 */
async function change(value, look) {
  if (look != null && styleOf(look) !== head) return false;
  const next = parseFilm(value);
  keyframesNow(value.keyframes);
  const rows = next.tracks.flatMap((track, ti) => track.clips.map((row) => ({ row, track, ti })));
  const byId = new Map(clips.map((c) => [c.id, c]));
  const kept = (row) => { const c = byId.get(row.id); return c && c.src === row.src && c.kind === kindOf(row) ? c : null; };
  /* each new element right after the one before it on its track, where that one is */
  const fresh = [];
  let before = null;
  rows.forEach(({ row, track, ti }, i) => {
    if (i === 0 || rows[i - 1].ti !== ti) before = null;
    const c = kept(row);
    if (c) { if (c.node.parentElement === sections[ti]) before = c.node; return; }
    const el = element(row);
    if (before) before.after(el); else sectionOf(ti, track).prepend(el);
    before = el;
    fresh.push({ row, track, ti, el });
  });
  let made;
  try { made = new Map((await loadAll(fresh)).map((c) => [c.id, c])); }
  catch { for (const f of fresh) f.el.remove(); return false; }
  const records = rows.map(({ row }) => made.get(row.id) ?? kept(row));
  if (shownT != null) {
    const t = shownT;
    let timer;
    const late = new Promise((done) => { timer = setTimeout(done, CUE_MS); });
    const ready = Promise.all(rows.map(({ row, track }, i) => cue(records[i], row, track, t, made.has(row.id)).catch(() => {})));
    await Promise.race([ready, late]);
    clearTimeout(timer);
  }
  // The bridge redraws after the document update. Invalidate before changing
  // the stack so a pending frame cannot publish the old track order.
  for (const c of videoClips) if (c.shown) invalidateComposite(c);
  try {
    reshape(next.stage);
    doc = next;
    dissolves = dissolveClocks(next.tracks, next.keyframes);
    rows.forEach(({ row, track, ti }, i) => settle(records[i], row, track, ti));
    await syncCaptions(next);
  }
  catch { return false; }
  alignPictureCuts(records);
  if (shownT != null) drawCaptions(shownT);
  /* what the change put on at the moment shown and made ready shows now, with the clips it took away going: the
     picture changes at once, not first without them until that moment is drawn again */
  if (shownT != null) {
    for (const c of records) {
      const on = c.el && activeAt(c, shownT);
      const ready = c.kind === 'still' || (c.kind === 'video' && c.el.readyState >= 2) || (c.kind === 'page' && made.has(c.id) && c.drawn);
      if (on && !c.shown && ready) { c.shown = true; show(c, true); lookAt(c, shownT); }
    }
  }
  const now = new Set(records);
  for (const c of clips) {
    if (now.has(c)) continue;
    if (c.kind === 'video' || c.kind === 'page') rest(c);
    else { clearVideoEffects(c); clearFill(c); if (c.kind === 'still') clearVideoLut(c); }
    clearFinish(c);
    c.gradeEl?.remove();
    c.node.remove();
  }
  setClips(records);
  await hear();
  camera();
  window.__filmEditor.stage.updated?.();
  return true;
}
/**
 * The stage at another size, in place: the body, the viewport and what the film says of its size. Every clip is
 * placed again after (settle): a picture without a box fills the new stage, a page without a size of its own is laid
 * out at it, a boxed one stays where its box says.
 */
function reshape(next) {
  if (next.w === stage.w && next.h === stage.h) return;
  stage.w = next.w; stage.h = next.h;
  Object.assign(document.body.style, { width: stage.w + 'px', height: stage.h + 'px' });
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', `width=${stage.w}, height=${stage.h}`);
  window.film.width = stage.w; window.film.height = stage.h;
}
/* edits are changed in the order they came, each once the one before is done */
let changing = Promise.resolve(true);

/**
 * Make ready, out of sight, what an edit puts on screen at `t` (`row` on `track`: the clip as the edit has it): a
 * video not showing now is given its file and sought to its frame there, a page just added is drawn there. Until
 * then the picture stays as it was: it does not go black while a file loads, and a page does not show its first
 * state before its frame. A video on screen already keeps its picture until its new frame is drawn.
 */
async function cue(c, row, track, t, fresh) {
  if (track.hidden || row.disabled || c.missing || (c.kind !== 'video' && !(fresh && c.kind === 'page'))) return;
  if (c.kind === 'video' && c.shown && c.el.readyState >= 2) return;
  let span;
  try { span = clipSpan(row, c.native, row.id); } catch { return; }
  const at = row.at ?? 0;
  if (t < at || t >= at + span.length) return;
  cueing.add(c);
  try {
    if (c.kind === 'video') { await glance(c, sourceAt(span, t - at, row)); return; }
    await wake(c);
    if (!c.child) return;
    const local = sourceAt(span, t - at, row, c.native);
    c.win.filmHost?.time?.(local, PREVIEW.sample);
    if (c.child.frameReadsOverrides) override(c, c.overrides);
    await c.child.frame(local, { ...PREVIEW });
    c.win.filmHost?.settle?.(local);
    c.drawn = true;
    override(c, c.overrides, filmKeyframes);
    held(c, local);
  } finally { cueing.delete(c); }
}

/**
 * Where a clip's own pixel (x, y) is on the stage: its placement and its animation's translate, rotate and scale at
 * this moment, about its origin, as the browser applies them.
 */
function matrixOf(c) {
  const css = getComputedStyle(c.el);
  const [ox, oy] = css.transformOrigin.split(' ').map(parseFloat);
  const m = new DOMMatrix().translateSelf(ox, oy);
  if (css.translate && css.translate !== 'none') {
    const [x = '0', y = '0', z = '0'] = css.translate.split(' ');
    m.translateSelf(parseFloat(x), parseFloat(y), parseFloat(z));
  }
  if (css.rotate && css.rotate !== 'none') {
    const parts = css.rotate.split(' ');
    const deg = parseFloat(parts.pop());
    const axis = parts.length === 3 ? parts.map(Number) : parts[0] === 'x' ? [1, 0, 0] : parts[0] === 'y' ? [0, 1, 0] : [0, 0, 1];
    m.rotateAxisAngleSelf(axis[0], axis[1], axis[2], deg);
  }
  if (css.scale && css.scale !== 'none') {
    const [sx, sy = sx, sz = '1'] = css.scale.split(' ');
    m.scaleSelf(parseFloat(sx), parseFloat(sy), parseFloat(sz));
  }
  return m.multiplySelf(new DOMMatrix(css.transform)).translateSelf(-ox, -oy);
}
const toStage = (c, x, y) => { const p = matrixOf(c).transformPoint(new DOMPoint(x, y)); return [p.x, p.y]; };

/** A selector that finds this element in its page (a unique id or class, else its path), and which match it is. */
function selectorOf(el) {
  const page = el.ownerDocument;
  const unique = (s) => { try { return page.querySelectorAll(s).length === 1; } catch { return false; } };
  if (el.id && unique(`#${CSS.escape(el.id)}`)) return { at: `#${CSS.escape(el.id)}` };
  for (const cls of el.classList) if (unique(`${el.localName}.${CSS.escape(cls)}`)) return { at: `${el.localName}.${CSS.escape(cls)}` };
  const parts = [];
  for (let node = el; node && node !== page.body && node.nodeType === 1; node = node.parentElement) {
    if (node !== el && node.id) { parts.unshift(`#${CSS.escape(node.id)}`); break; }
    const same = [...node.parentElement.children].filter((n) => n.localName === node.localName);
    parts.unshift(same.length > 1 ? `${node.localName}:nth-of-type(${same.indexOf(node) + 1})` : node.localName);
  }
  const at = parts.join(' > ');
  const all = [...page.querySelectorAll(at)];
  return all.length > 1 ? { at, n: all.indexOf(el) + 1 } : { at };
}

/** Whether a person sees the element: not hidden, and not faded out along the way up. */
function seen(win, el) {
  let opacity = 1;
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    const style = win.getComputedStyle(node);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    opacity *= Number(style.opacity);
  }
  return opacity > 0.05;
}

const STYLE_KEYS = ['color', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align', 'background-color', 'opacity', 'border-radius'];

/** What an editor shows of a target: its corners on the stage, its text when it holds text alone, its style. */
function describe(c, el) {
  const r = el ? el.getBoundingClientRect() : { left: 0, top: 0, right: c.w, bottom: c.h };
  const quad = [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]].map(([x, y]) => toStage(c, x, y));
  if (!el) return { clip: c.id, kind: c.kind, quad };
  const computed = c.win.getComputedStyle(el);
  return {
    clip: c.id, kind: 'element', quad, ...selectorOf(el), tag: el.localName,
    text: el.childElementCount === 0 && el.textContent.trim() ? el.textContent : null,
    style: Object.fromEntries(STYLE_KEYS.map((k) => [k, computed.getPropertyValue(k)])),
  };
}

window.__filmEditor = {
  canScrub,
  canRecoverFrame(from, to) {
    return rollingAvc() && pictureClips.every(c =>
      !(c.pictureAt > from && c.pictureAt <= to) && !(c.pictureEnd > from && c.pictureEnd <= to));
  },
  redirectScrub(t) {
    return canScrub(t) && redirectPreview(c => activeAt(c, t) ? pictureSourceAt(c, t) : null);
  },
  prepareScrub(t) {
    pointerClock.sample(t);
    prepareScrub(t);
  },
  showCachedSeek,
  prepareSeekPages,
  /**
   * Draw the film at t for a person watching it (see draw); `play` while it plays: `{ rate, now }`. `how.scrub`: a drag
   * is passing over t, which is drawn at once with what is there, a page not open left out (see dwell).
   */
  watch,
  proxyWindows: dragCopies.update,
  previewSurface,
  previewStats,
  cuePreviews,
  prioritizePlayback,
  needsPlayerCue,
  seekingNative,
  pendingScrub,
  /**
   * For Studio's stage (plugins/film/server/stage.js): the clips as loaded, a clip placed by a box not kept yet (null: by
   * its own again), `updated`, which the stage sets to hear of each update made in place, and `woke`, to hear of a page
   * opened again (see wakePage).
   */
  stage: {
    clips: () => clips,
    animationTime,
    async preciseVideoSeek(c) {
      await frameOf(c);
      return !!(window.filmHost?.reuseWakeFrame && !c.gradedSrc && packetClocks.get(url(c.row.src).pathname)?.windowsNtsc);
    },
    /* `size`: a page without a size of its own laid out at another while it is shown so (a line of words pulled wider:
       it lays itself out again as it goes); none, at its clip's own again */
    place(id, box, size) {
      const c = clips.find((x) => x.id === id);
      if (!c?.el || c.kind === 'sound') return;
      if (c.kind === 'page' && !c.own) { const s = size ?? c.row.size ?? stage; c.nw = s.w; c.nh = s.h; }
      place(c, box ?? c.row.box);
      refreshLook(c);
    },
    /** Show a clip in CSS of its own not kept yet (null: its own again), as an inspector's value is dragged. */
    look(id, css) {
      const c = clips.find((x) => x.id === id);
      if (!c?.el) return;
      wear(c, css ?? c.row.style ?? '');
      /* an animation this look names is held at once, on screen or not (see hold) */
      moving(c);
      place(c, c.row.box);
      if (c.shown) finishAt(c, c.fadeT ?? shownT ?? c.at);
      refreshLook(c);
    },
    updated: null,
    woke: null,
    captionPlan,
    captionLayouts,
    gain: gainAt,
    source: pictureSourceAt,
    /** What a clip's colors go through before its CSS: its LUTs as written, and what else is done to its picture. Null for a color that moves, or a layer of one that works in a part of the picture. */
    colorOf(c) {
      const luts = c.kind === 'video' ? lutsOf(c.row) : pictureLutsOf(c.row);
      return c.color || (c.kind === 'video' && copyLutsOf(c.row, filmKeyframes).length !== luts.length) ? null : { luts, treat: treatOf(c.row) };
    },
    /** What lies behind a clip's picture as its CSS is now, null for nothing (video-fill.mjs). */
    behind: c => fillNow(c, stage),
    /** The caption cues on the picture now, each with its element (`.cue`, its text in `.cue-text`), top track first. */
    captions: () => captionLayers.filter((l) => !l.hidden).sort((a, b) => a.ti - b.ti)
      .flatMap((l) => [...l.on].map(([cue, el]) => ({ track: l.ti, src: l.src, id: cue.id, locked: l.locked, el }))),
    vision: (id) => { const c = clips.find((c) => c.id === id); return c ? { ...videoEffectsState(c), ...(renderOn ? { preview: 'cached', phase: 'ready' } : {}) } : { phase: 'idle' }; },
    /**
     * Where a video clip's processed copy stands (its grade, its steadying, its noise: SPEC.md --of-lut, --of-stabilize, --of-denoise): `making`
     * (how far along, 0–1, once the host can tell), `ready` (`src`, its address, and `from`, the second of the video it
     * begins at), or `failed` (it plays as it is); null when it has none. `moved`: its picture is not where the video has
     * it (steadied). Asked of one not asked for yet (a clip far from the playhead), its copy is begun.
     */
    processed(id) {
      const c = clips.find((x) => x.id === id);
      if (!c || c.kind !== 'video') return null;
      const ask = gradeAsk(c.row);
      if (!ask) return null;
      const state = gradeState.get(ask), moved = Boolean(treatOf(c.row)?.steady);
      if (state) return { ...state, moved };
      void gradeOf(ask);
      return { phase: 'making', progress: null, moved };
    },
    visionPreview: setVideoPreview,
    visionClear: clearVideoAnalysisCache,
    visionRetry: (id) => { const c = clips.find((c) => c.id === id); if (c) { retryVideoEffects(c); if (c.shown) void (c.kind === 'still' ? stillEffects(c) : liveEffects(c, c.lastWant ?? c.el.currentTime)); } },
    visionPortrait: (id) => { const c = clips.find((c) => c.id === id); return c ? captureBeautyPortrait(c) : { faceDetected: false, thumbnail: null }; },
    /**
     * Show video clip `id` graded as an editor has it but has not written yet: `lut` ({ size, data, key }, a 3D LUT of
     * its whole grade from the file's own picture), drawn in the page at once (video-lut.mjs); null, as written again.
     * A clip playing its graded copy plays its own file meanwhile, the grade drawn over it. With `style`, the clip's as
     * the editor has it, layers of its color that have a place are drawn where they work.
     */
    grade(id, lut) {
      const c = clips.find((x) => x.id === id);
      if (!c) return;
      const style = lut && 'files' in lut && typeof lut.style === 'string' ? lut.style : null, drawn = c.kind === 'video' || c.kind === 'still';
      if (lut) c.draftedAt = performance.now();
      const texts = Object.fromEntries(Object.entries((lut && 'files' in lut && lut.texts) || {}).map(([f, text]) => [url(f).href, text]));
      for (const href of Object.keys(texts)) (c.drafted ??= new Set()).add(href);
      /* the files it changed are read again as they are on disk now */
      if (!lut || 'written' in lut) { for (const href of c.drafted ?? []) pictureTexts.delete(href); c.drafted = null; }
      if (style != null && drawn && inParts(c, style)) {
        draftsOver(c);
        const token = c.drafting;
        /* rougher while the hand moves, as fine as any once it rests */
        const give = (size) => {
          if (c.drafting !== token) return;
          c.baking = true;
          colorDrafted(c, { style, texts, size });
          c.draft = null;
          void colorNow(c).finally(() => {
            c.baking = false;
            if (c.shown) window.__filmEditor.redraw?.();
            const next = c.nextBake;
            c.nextBake = null;
            if (next) next();
            else if (size !== LIVE_SIZE) setTimeout(() => { if (!c.baking) give(LIVE_SIZE); }, DRAFT_REST);
          });
        };
        const begin = () => give(DRAFT_SIZE);
        if (c.baking) c.nextBake = begin;
        else begin();
        return;
      }
      if (lut && 'written' in lut && (c.color || c.colorDraft)) {
        /* what is drawn stays until its first table is made */
        if (c.colorDraft || !c.draft) draftsOver(c);
        c.nextBake = null;
        for (const f of (c.kind === 'video' ? lutsOf : pictureLutsOf)(c.row)) pictureTexts.delete(url(f).href);
        const held = heldOwn(c), page = c.kind === 'page';
        c.colorDraft = null;
        if (!page) { recolor(c, true); if (c.kind === 'video') { if (held && !c.draft) playsAs(c, held); else regrade(c); return; } if (c.color) return; }
      }
      /* a page or a still: drawn from the editor's files and texts at once (its filter), or as written again */
      if (c.kind === 'page' || c.kind === 'still') {
        if (lut && 'files' in lut) {
          const out = style == null || c.kind === 'still' ? [] : [...placedLayers({ id: c.id, style }, lut.files).keys()].map((n) => ownIn(lut.files, c.id, n));
          const files = lut.files.filter((f) => !out.includes(f)).map((f) => url(f).href);
          if (c.colorDraft) { draftsOver(c); c.nextBake = null; colorDrafted(c, null); }
          regradePicture(c, { files, texts });
          return;
        }
        if (!lut || c.colorDraft) draftsOver(c);
        if (c.colorDraft) { c.nextBake = null; colorDrafted(c, null); }
        regradePicture(c);
        return;
      }
      if (c.kind !== 'video') return;
      const show = (table) => {
        const held = heldOwn(c);
        c.draft = table;
        if (c.colorDraft) { c.colorDraft = null; recolor(c); }
        /* to the file as it is (or back to its copy): woken again; one that plays it already goes on */
        playsAs(c, held);
      };
      /* its files as the editor has them, baked here */
      if (lut && 'files' in lut) { void bakeDraft(c, lut.files.map((f) => url(f).href), texts, show); return; }
      /* written: shown as written once that is ready, the draft until then */
      if (lut && 'written' in lut) { regrade(c); return; }
      draftsOver(c);
      show(lut ?? null);
    },
    /** Show how much of clip `id`'s picture layer `layer` of its color works on, white where it does all, in place of the picture; null: the picture again. */
    colorView(id, layer = null) {
      const c = clips.find((x) => x.id === id);
      if (!c || (c.kind !== 'video' && c.kind !== 'still')) return;
      colorDrafted(c, c.colorDraft ?? null, Number.isInteger(layer) ? layer : null);
      if (c.color) void colorNow(c).then(() => { if (c.shown) window.__filmEditor.redraw?.(); });
    },
    /** How far finding the people in clip `id`'s picture is, for a layer of its color that works on them (video-effects.mjs peopleState); `retry`: looked for again after it failed. */
    colorPeople(id, retry = false) {
      const c = clips.find((x) => x.id === id);
      if (!c) return { phase: 'idle' };
      const said = peopleState(c, retry);
      if (retry) { redrawStill(c); window.__filmEditor.redraw?.(); }
      return said;
    },
    /**
     * Clip `id`'s picture as it is on screen now, for an editor's scopes: `{ w, h, data, seen }`, a small one, its RGBA and
     * its name; `{ same: true }` while it is still the one named `since`; `{ unread: true }` of a clip whose picture
     * no page can read (a page's); null while it shows none.
     */
    async scope(id, since = null) {
      const c = clips.find((x) => x.id === id);
      if (c && c.kind !== 'video' && c.kind !== 'still') return { unread: true };
      const now = c ? scopeOf(c) : null;
      if (!now) return null;
      if (now.name === since) return { same: true };
      try { return await scopePicture(now); } catch { return { unread: true }; }
    },
    /** Every graded clip (a video, a page, a still) drawn as it is (`off`), or through its grade again; `split`: graded right of that share of the picture only. */
    compare(off, split = null) {
      const at = split == null ? null : Math.min(1, Math.max(0, Number(split)));
      if (ungraded === off && (splitAt == null) === (at == null)) {
        /* only the line moved: drawn again where it is now */
        if (at != null && at !== splitAt) {
          splitAt = at;
          setVideoSplit(at);
          for (const c of clips) { if (c.gradeEl) showPictureGrade(c); if (c.shown && (c.pictureLut || c.color)) gradeStill(c); }
          window.__filmEditor.redraw?.();
        }
        return;
      }
      ungraded = off;
      splitAt = at;
      setVideoSplit(at);
      for (const c of clips) if (c.gradeEl || c.pictureStages) showPictureGrade(c);
      for (const c of clips) if (c.shown && (c.pictureLut || c.color)) gradeStill(c);
      /* those graded (or not, while their grade was left off) woken again: with their copy, or their own file */
      for (const c of clips) if (c.kind === 'video' && c.awake) { if (playsOwn(c)) gradeHere(c); else exchange(c); }
      window.__filmEditor.redraw?.();
    },
    /** Color files of the film's folder (paths from it) changed on disk: the clips they grade drawn through them again. */
    regraded(paths) {
      const changed = new Set(paths.map((p) => url(p).href));
      for (const ask of [...liveGrades.keys()]) if (askFiles(ask).some((f) => changed.has(f))) liveGrades.delete(ask);
      /* the pages and stills they grade read them again, and are drawn through them */
      for (const href of changed) pictureTexts.delete(href);
      for (const c of clips) if (!c.color && !c.colorDraft && c.kind !== 'sound' && FINISHED.test(c.row.style ?? '') && (c.kind === 'video' ? lutsOf : pictureLutsOf)(c.row).some((f) => changed.has(url(f).href))) recolor(c);
      for (const c of clips) if (c.color && !c.pictureDraft && !c.draft && !c.colorDraft && (c.kind === 'video' ? lutsOf : pictureLutsOf)(c.row).map((f) => url(f).href).some((f) => changed.has(f))) { recolor(c, true); window.__filmEditor.redraw?.(); }
      for (const c of clips) if (!c.color && (c.kind === 'page' || c.kind === 'still') && !c.pictureDraft && pictureFiles(c.row).some((f) => changed.has(f))) regradePicture(c);
      for (const c of clips) {
        if (c.kind !== 'video' || c.draft || c.colorDraft) continue;
        const ask = gradeAsk(c.row);
        if (ask && askFiles(ask).some((f) => changed.has(f))) regrade(c);
      }
    },
  },
  /** Set by a host (Studio's bridge) to hear of a page's own length and size learned as it first opens (see load). */
  learned: null,
  /** Set by a host to hear of each video this browser could not play (its src): `unplayed()` lists those so far. */
  undecoded: null,
  /**
   * The caption tracks' files read again (an editor wrote one, or the agent did), and the moment shown drawn again.
   * `texts`: what some of them are drawn from instead, by their src (a look tried on them, nothing written), until this is
   * asked without.
   */
  async captions(texts) {
    captionTexts = texts ?? null;
    for (const layer of captionLayers) layer.read = null;
    await syncCaptions(doc);
    if (shownT != null) drawCaptions(shownT);
  },
  /** Caption track `src` shown as `text` says, not written yet (an inspector's value as it is dragged); null: as it is again. */
  async captionDraft(src, text) {
    const theirs = captionLayers.filter((layer) => layer.src === src);
    if (typeof text === 'string') await Promise.all(theirs.map((layer) => readCaptions(layer, text)));
    else { for (const layer of theirs) layer.read = null; await syncCaptions(doc); }
    if (shownT != null) drawCaptions(shownT);
  },
  /**
   * A page clip drawn at `secs` since it began, round and round, everything else as it is: what goes on by itself while the
   * film stands (a thing tried on it: Studio's bridge asks each refresh). Nothing when it is not in the picture.
   */
  async clipAt(id, secs) {
    const c = pageClips.find((x) => x.id === id);
    if (!c?.child || !c.shown || !c.drawn || c.missing) return;
    const { child, win } = c;
    const round = c.row.attrs?.[LOOP_ATTR] != null && c.native ? c.native : c.span.length;
    const local = sourceAt(c.span, round > 0 ? secs % round : 0, c.row, c.native);
    win.filmHost?.time?.(local, PREVIEW.sample);
    if (child.frameReadsOverrides) override(c, c.preview ?? c.overrides);
    await child.frame(local, { ...PREVIEW });
    if (c.child !== child) return;
    win.filmHost?.settle?.(local);
    override(c, c.preview ?? c.overrides, filmKeyframes);
    held(c, local);
  },
  unplayed: () => [...notPlayed],
  /** Set by a host to hear of a page that came on being shown (its first frame drawn, see draw): it is in the picture
      only then, and an editor that read the picture before (Studio's Layers panel) looks again. */
  appeared: null,
  /** Set by a host to hear of a still moment drawn once more by itself after it was said to be drawn (see watch). */
  redrawn: null,
  /**
   * The film after an edit (`look`: its file's filmHead, when the edit came from the file; another one than this film
   * was loaded with needs the page loaded again): changed in place (see change), resolving to true, or to false when
   * the page has to be loaded again.
   */
  update(value, look) {
    changing = changing.then(() => change(value, look)).catch(() => false);
    return changing;
  },
  /** The stretches rendered for the preview, `{ a, b, src }` (see setRenders); [] none. */
  renders(list) { setRenders(Array.isArray(list) ? list.filter((r) => r && r.b > r.a && typeof r.src === 'string') : []); },
  /** Whether a render plays in the film's place now. */
  rendering: () => renderOn != null,
  needsDetailedPreview: (budget = 1000 / 30) => !renderOn && videoClips.some((c) => { if (!c.shown) return false; const s = videoEffectsState(c); return s.policy === 'auto' && (s.preview === 'original' || (s.preview === 'draft' && (s.needsDetail || s.processingMs > budget * 1.3))); }),
  /** Show `overrides` on a page clip instead of its own until called with null (a drag, a typed word). */
  preview(id, overrides) {
    const c = clips.find((x) => x.id === id && x.kind === 'page');
    if (!c) return;
    restore(c);
    c.preview = overrides ?? undefined;
    if (!c.drawn) return;
    override(c, c.preview ?? c.overrides, filmKeyframes);
    if (c.local != null) held(c, c.local);
  },
  /** What is on top under the stage point (x, y) now: an element of a page, or a clip. */
  pick(x, y) {
    const shown = clips.filter((c) => c.el && c.seen).sort((a, b) => a.ti - b.ti);
    for (const c of shown) {
      const local = matrixOf(c).inverse().transformPoint(new DOMPoint(x, y));
      if (local.x < 0 || local.y < 0 || local.x > c.w || local.y > c.h) continue;
      if (c.kind !== 'page' || !c.win) return describe(c, null);
      /* the topmost element a person can see there: one faded out or hidden (a line still to come) is passed over */
      const page = c.win.document;
      const el = page.elementsFromPoint(local.x, local.y).find((e) => e !== page.body && e !== page.documentElement && seen(c.win, e));
      return describe(c, el ?? null);
    }
    return null;
  },
};

if (!window.filmHost) {
  await loading;
  const t0 = performance.now();
  const loop = async () => {
    const t = ((performance.now() - t0) / 1000) % film.duration;
    await draw(t, true, { rate: 1, now: t });
    requestAnimationFrame(loop);
  };
  loop();
}
