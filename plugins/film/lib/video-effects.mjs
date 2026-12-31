import { BEAUTY_KEYS, BODY_KEYS, hasVideoEffects, videoEffects, hasBeauty, VISION_PROPERTIES } from './vision-config.mjs';
import { adaptiveSide, analysisVariant, PREVIEW_MODES, previewPlan, keyOnly, decodedPicture, isStill, hasPicture, pictureSize } from './vision-preview.mjs';

const states = new Map(), lanes = new Map(), pending = new Map(), identities = new Map();
let nextId = 0, previewMode = 'auto', editorPreview = false, idle = 0;
/** A cut clears one clip before the next is drawn: workers wait this long for it, with the models they loaded. */
const IDLE_MS = 30_000;
const now = () => window.filmHost?.now?.() ?? performance.now();
function rejectLane(lane, error) {
  lanes.get(lane)?.terminate(); lanes.delete(lane);
  for (const [id, job] of pending) if (job.lane === lane) { clearTimeout(job.timer); job.reject(error); pending.delete(id); }
}
function rejectAll(error) { for (const lane of [...lanes.keys()]) rejectLane(lane, error); }
function stopUnused() { clearTimeout(idle); idle = 0; if (!states.size && !crowds.size) rejectAll(new DOMException('Video effects stopped.', 'AbortError')); }
function processFrame(frame, options, progress = () => {}, lane = 'interactive') {
  clearTimeout(idle); idle = 0;
  let worker = lanes.get(lane);
  if (!worker) {
    worker = new Worker(new URL('./vision-worker.mjs', import.meta.url), { type: 'module' }); lanes.set(lane, worker);
    worker.onmessage = ({ data }) => {
      const job = pending.get(data.id);
      if (!job) { data.bitmap?.close(); return; }
      if (!['ready', 'error'].includes(data.phase)) { job.progress(data); return; }
      pending.delete(data.id); clearTimeout(job.timer);
      // A newer request may already be replacing this texture. Only the
      // final reply on the lane is safe to reuse without a new bitmap.
      if (data.id === worker.lastId) worker.texture = data.meta?.texture;
      if (data.error) { worker.failed = true; job.reject(new Error(data.error)); } else job.resolve({ bitmap: data.bitmap, meta: data.meta });
    };
    worker.onerror = (event) => { event.preventDefault(); rejectLane(lane, new Error(event.message || 'Video effects worker failed.')); };
    worker.onmessageerror = () => rejectLane(lane, new Error('Video effects returned an unreadable frame.'));
  }
  const id = ++nextId;
  worker.lastId = id;
  worker.texture = null;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => rejectLane(lane, new Error('Video effects timed out. Retry processing.')), 660000);
    pending.set(id, { lane, timer, resolve, reject, progress });
    try { worker.postMessage({ id, frame, ...options }, frame ? [frame] : []); }
    catch (error) { clearTimeout(timer); pending.delete(id); frame?.close(); reject(error); }
  });
}
// A still can be reloaded in place. Share its file stamp across effects and masks only for that decoded picture.
const stillVersions = new WeakMap();
const replaced = (el, image) => image && (!hasPicture(el) || decodedPicture(el, 0) !== image);
async function identity(c, image) {
  const src = image?.url ?? (c.el.currentSrc || c.el.src);
  /* a frame of a moving picture is a picture made in this page: no file of the project's */
  if (!src || src.startsWith('blob:')) return null;
  const versions = image ? stillVersions : identities, key = image ?? src;
  if (!versions.has(key)) versions.set(key, fetch(src, { method: 'HEAD', cache: image ? 'no-store' : 'default' }).then((r) => r.headers.get('x-openfilm-media-id'), () => null));
  return versions.get(key);
}
let style;
const APPEARANCE = [
  'position',
  'left',
  'top',
  'width',
  'height',
  'translate',
  'rotate',
  'scale',
  'transform',
  'transform-origin',
  'opacity',
  'mix-blend-mode',
  'clip-path',
  'filter',
  'border',
  'border-radius',
  'box-shadow',
  'box-sizing',
  'object-fit',
  'object-position',
  'mask-image',
  'mask-size',
  'mask-position',
  'mask-repeat',
  'mask-composite',
  'mask-mode',
  'z-index',
  'backface-visibility',
];
/** Where a clip's picture is, in the seconds its effects are asked by. */
const timeOf = (c, s) => c.lastWant ?? c.el.currentTime ?? s?.pausedTime ?? 0;
/**
 * A canvas drawn in a video clip's place: its look as the video's (APPEARANCE), in sight while the clip is, just after
 * it; `before`, just before it (under it: a fill of its bars, video-fill.mjs), `fill`, its picture filling the box.
 * A clip that is off already stays in sight until the next one is drawn (draw in timeline.mjs), and so does a picture
 * of it that is finished meanwhile.
 * `drawn`: what is on it is drawn from the video, by its numbers: it is shown as light as the footage (`c.lighter`, a
 * filter; timeline.mjs lighten).
 * @param {{ el: HTMLElement, lighter?: string }} c @param {HTMLCanvasElement|HTMLVideoElement} canvas
 * @param {{ before?: boolean, fill?: boolean, drawn?: boolean }} [o]
 */
export function followVideo(c, canvas, { before = false, fill = false, drawn = false } = {}) {
  const css = getComputedStyle(c.el);
  for (const key of APPEARANCE) {
    const value = fill && key === 'object-fit' ? 'fill' : key === 'filter' && drawn ? asLight(c, css.filter) : css.getPropertyValue(key);
    if (canvas.style.getPropertyValue(key) !== value) canvas.style.setProperty(key, value);
  }
  canvas.style.visibility = c.el.style.visibility === 'visible' ? 'visible' : 'hidden';
  if (before ? canvas.nextElementSibling !== c.el : canvas.previousElementSibling !== c.el) {
    if (before) c.el.before(canvas); else c.el.after(canvas);
  }
}
/** The filter of what is drawn from clip `c`'s video, which has `filter`: as light as the footage first. @param {{ lighter?: string }} c @param {string} filter */
export const asLight = (c, filter) => (!c.lighter ? filter : filter === 'none' ? c.lighter : `${c.lighter} ${filter}`);
function sync(c, state) {
  if (state.canvas) followVideo(c, state.canvas, { drawn: true });
}
/** What turns effects on: with none of these set, asked of every picture on screen for every frame, the rest is not read. */
const DECIDING = ['cutout', ...BEAUTY_KEYS, ...BODY_KEYS].map((key) => VISION_PROPERTIES[key]);
export function videoEffectsOn(c) {
  const css = getComputedStyle(c.el);
  return DECIDING.some((property) => css.getPropertyValue(property)) && hasVideoEffects(videoEffects((k) => css.getPropertyValue(k)));
}
/** The canvas clip `c`'s effects are drawn on; null without one. @returns {HTMLCanvasElement | null} */
export const effectsPicture = (c) => states.get(c)?.canvas ?? null;
export function videoEffectsState(c) {
  const s = states.get(c);
  return {
    phase: s?.phase ?? 'idle', sourceTime: s?.profile === 'original' ? timeOf(c, s) : s?.time ?? null, frames: s?.frames ?? 0,
    preview: s?.profile ?? null, needsDetail: s?.needsDetail ?? false, backend: s?.backend ?? null, processingMs: s?.ms ?? null, fps: s?.fps ?? null,
    cache: s?.cache ?? null, refining: Boolean(s?.refining), policy: previewMode, faceCount: s?.faceCount ?? 0,
    ...(s?.error ? { error: s.error } : {}), ...(s?.download ? { download: s.download } : {}),
  };
}
/** Crop a 128x128 square portrait thumbnail around the primary detected face on the current frame. */
export function captureBeautyPortrait(c) {
  const s = states.get(c);
  if (!s || !s.faceCount || !s.faceBox) return { faceDetected: false, thumbnail: null };
  const source = s.canvas ?? (c.el && hasPicture(c.el) ? c.el : null);
  if (!source) return { faceDetected: false, thumbnail: null };
  const { w: sw, h: sh } = source instanceof HTMLCanvasElement ? { w: source.width, h: source.height } : pictureSize(source);
  if (!sw || !sh) return { faceDetected: false, thumbnail: null };
  const { cx, cy, w, h } = s.faceBox;
  const side = Math.min(sw, sh, Math.max(32, Math.max(w * sw, h * sh) * 1.75));
  const sx = Math.max(0, Math.min(sw - side, cx * sw - side / 2));
  const sy = Math.max(0, Math.min(sh - side, cy * sh - h * sh * 0.08 - side / 2));
  const out = document.createElement('canvas');
  out.width = 128;
  out.height = 128;
  const ctx = out.getContext('2d');
  if (!ctx) return { faceDetected: false, thumbnail: null };
  ctx.drawImage(source, sx, sy, side, side, 0, 0, 128, 128);
  let thumbnail = out.toDataURL('image/webp', 0.82);
  if (!thumbnail.startsWith('data:image/webp')) thumbnail = out.toDataURL('image/jpeg', 0.82);
  return { faceDetected: true, thumbnail };
}
function restoreVideo(c) { c.el?.removeAttribute('data-film-vision-source'); }
/** Whether clip `c` has been worked on: its effects' picture, made or being made, is kept. */
export const videoEffectsHeld = (c) => states.has(c);
/** Whether clip `c` shows its effects' picture now. */
export const videoEffectsShown = (c) => states.get(c)?.canvas?.style.visibility === 'visible';
export function hideVideoEffects(c) { const s = states.get(c); if (s?.canvas) s.canvas.style.visibility = 'hidden'; }
/** A rendered preview covers this source. Stop queued still work until the source is needed again. */
export function suspendVideoEffects(c) {
  const s = states.get(c); hideVideoEffects(c); restoreVideo(c);
  if (!s || s.suspended) return;
  s.suspended = true; s.generation++; s.desired = null; s.refining = false;
  clearTimeout(s.stillTimer); s.requestKey = ''; s.lastPaused = '';
}
export function clearVideoEffects(c) {
  const s = states.get(c);
  if (s) { s.active = false; s.generation++; clearTimeout(s.stillTimer); s.canvas?.remove(); states.delete(c); }
  restoreVideo(c);
  if (states.size || !lanes.size) return;
  if (pending.size || [...lanes.values()].some(worker => worker.failed)) stopUnused();
  else idle ||= setTimeout(stopUnused, IDLE_MS);
}
export function retryVideoEffects(c) { clearVideoEffects(c); }
export function setVideoPreview({ mode, editor } = {}) {
  if (typeof editor === 'boolean') editorPreview = editor;
  if (!PREVIEW_MODES.includes(mode) || mode === previewMode) return;
  previewMode = mode;
  for (const [c, s] of states) { if (s.playing && s.lane === 'precise') s.job = null; s.generation++; s.requestKey = ''; s.lastPaused = ''; s.error = null; if (c.shown) void drawVideoEffects(c, timeOf(c, s), false, { lut: s.lut }); }
}
export async function clearVideoAnalysisCache() {
  for (const s of states.values()) { s.output = null; s.fine = s.known = null; }
  await Promise.all([...new Set(['interactive', ...lanes.keys()])].map((lane) => processFrame(null, { type: 'clear' }, undefined, lane)));
}
const hdrTransfer = (transfer) => transfer === 'hlg' || transfer === 'pq';
const stillHdr = new WeakMap();
function isStillHdr(img, picture) {
  if (picture && stillHdr.has(picture)) return stillHdr.get(picture);
  if (!globalThis.VideoFrame) return false;
  let probe;
  try {
    probe = new VideoFrame(img, { timestamp: 0 });
    const transfer = probe.colorSpace?.transfer;
    const hdr = hdrTransfer(transfer);
    if (picture && transfer != null) stillHdr.set(picture, hdr);
    return hdr;
  } catch {
    return false;
  } finally { probe?.close(); }
}
function toneMapHdr(source, width, height, straight) {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' }) ?? canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is unavailable for HDR video effects.');
  if (straight) ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return straight ? createImageBitmap(canvas, { premultiplyAlpha: 'none' }) : canvas.transferToImageBitmap();
}
function ensureState(c) {
  let s = states.get(c);
  if (!s) { s = { active: true, phase: 'loading', settings: '', generation: 0, edit: 0, job: null, desired: null, playing: false, side: 256, frames: 0 }; states.set(c, s); }
  return s;
}
async function run(c, s, request) {
  let bitmap;
  const { settings, config, generation, exact, policy, draft, image } = request;
  const lane = exact ? 'export' : draft ? 'interactive' : 'precise', still = isStill(c.el);
  s.lane = lane;
  try {
    if (!s.active || s.generation !== generation || !hasPicture(c.el) || replaced(c.el, image)) return;
    // A draft LUT is local to this editor page. Never reuse an ungraded
    // mask for it or persist it as analysis of the source on disk.
    const lut = request.lut;
    const current = c.el.currentSrc || c.el.src;
    const sourceVersion = lut || keyOnly(settings) ? null : await identity(c, image);
    const stale = () => !s.active || s.generation !== generation || replaced(c.el, image) ||
      (!exact && (!hasPicture(c.el) || current !== (c.el.currentSrc || c.el.src)));
    if (stale()) return;
    const playing = draft || (!exact && s.playing);
    const pts = draft && s.playing && c.presented != null && Math.abs(c.el.currentTime - c.presented) < .15 ? c.presented : request.time;
    const captureStamp = `${generation}.${request.edit}:${pts.toFixed(6)}:${draft}`;
    if (!exact && !request.refresh && s.captureStamp === captureStamp && s.time === pts) return;
    s.captureStamp = captureStamp;
    const plan = previewPlan(settings, { playing, exact, mode: policy, side: s.side, still });
    const size = pictureSize(c.el), ratio = Math.min(1, plan.side / Math.max(size.w, size.h));
    const resizeWidth = Math.max(1, Math.round(size.w * ratio)), resizeHeight = Math.max(1, Math.round(size.h * ratio));
    const paused = still || (!s.playing && c.el.paused);
    let frame, snapshot, picture, texture, graded, hdr = false;
    try { if (!still && globalThis.VideoFrame && (!lut || paused)) snapshot = new VideoFrame(c.el); } catch {}
    try {
      if (still) picture = image;
      else if (snapshot && paused) picture = decodedPicture(c.el, snapshot.timestamp);
      // Higher output frame rates, slow motion and holds can request the
      // same source picture repeatedly. Only reuse an exact canvas, never
      // a lower-resolution preview. sync still updates this tick's CSS.
      if (exact && picture && s.profile === 'export' && s.output?.picture === picture && s.output.config === config && s.output.grade === (lut?.revision ?? 0) &&
          s.canvas && s.canvas.width === resizeWidth && s.canvas.height === resizeHeight) {
        s.time = pts; s.ms = 0;
        c.el.setAttribute('data-film-vision-source', '');
        sync(c, s);
        return;
      }
      // A worker has one source texture shared by every layer. A picture that needs no analysis, or whose analysis
      // the worker has already, is drawn anew from it: a slider then costs one draw, and no bitmap is made at all.
      // Where the worker has let either go, it says so and is asked again with the pixels.
      if (picture) texture = `${picture.id}:${resizeWidth}x${resizeHeight}:${lut?.revision ?? 0}`;
      const needFrame = !texture || request.refresh || lanes.get(lane)?.texture !== texture
        || (!keyOnly(settings) && s.known !== `${lane}\0${texture}\0${analysisVariant(plan.settings)}`);
      if (needFrame) {
        graded = lut?.capture(plan.side, picture);
        if (lut && !graded) {
          texture = null;
          try { if (!still && !snapshot && globalThis.VideoFrame) snapshot = new VideoFrame(c.el); } catch {}
        }
      }
      // WebGL RGBA8 unpacks HDR ImageBitmaps linearly and clips highlights above SDR white.
      // Tone-map ungraded HLG/PQ frames through an sRGB 2D canvas before worker upload and inference.
      hdr = (!lut || (needFrame && !graded)) && (still ? isStillHdr(c.el, picture) : hdrTransfer(snapshot?.colorSpace?.transfer));
      if (needFrame) {
        if (hdr) {
          const straight = still || Boolean(snapshot?.format?.includes('A'));
          frame = await toneMapHdr(still ? c.el : snapshot ?? c.el, resizeWidth, resizeHeight, straight);
        } else {
          /* a photo is made much smaller, and may be clear in places: its colors there are kept as they are */
          const fine = still ? { resizeQuality: 'high', premultiplyAlpha: 'none' } : {};
          frame = await (graded ?? createImageBitmap(snapshot ?? c.el, { resizeWidth, resizeHeight, ...fine }));
        }
      }
    } finally { snapshot?.close(); }
    // Slider changes, playback jumps and source swaps may supersede a
    // snapshot while the browser is resizing it. Retire it before inference.
    if (stale()) { frame?.close(); return; }
    const started = now();
    const result = await processFrame(frame, {
      src: lut ? `${current}\0live:${lut.revision}` : c.src, time: pts, settings, exact, playing, policy, sourceVersion, still, stillId: image?.id, sdr: hdr,
      sourceSize: `${size.w}x${size.h}`, frameSize: `${resizeWidth}x${resizeHeight}`, analysisSide: s.side, texture, detail: request.fullKey,
    }, (status) => { if (!stale()) { s.phase = status.phase; s.download = status.download; } }, lane);
    bitmap = result.bitmap;
    if (stale() || s.bypassed) return;
    if (result.meta?.needFrame) return request.refresh ? undefined : run(c, s, { ...request, refresh: true });
    /* A slider goes on while its picture is made. What it was a moment ago is drawn meanwhile: waiting for the picture
       of where it is would show none until it stops. */
    if (exact && s.settings !== config) return;
    if (texture && result.meta?.texture === texture) s.known = `${lane}\0${texture}\0${analysisVariant(plan.settings)}`;
    if (!exact && !s.playing) {
      const same = request.scrubPicture
        ? request.scrubPicture(c.el) === request.time
        : Math.abs((c.lastWant ?? request.time) - request.time) <= .002;
      if (!same) return;
    }
    if (!exact && s.playing && !draft && policy !== 'quality') return;
    const elapsed = now() - started;
    if (draft && result.meta?.analysisMs) s.side = adaptiveSide(s.side, elapsed);
    // Never cover a moving source with a result that has fallen far behind it.
    if (!exact && s.playing && draft && Math.abs(c.el.currentTime - pts) > .18) { hideVideoEffects(c); restoreVideo(c); s.profile = 'original'; return; }
    if (!s.canvas) {
      style ??= document.head.appendChild(document.createElement('style'));
      style.textContent = '[data-film-vision-source]{visibility:hidden!important}';
      s.canvas = document.createElement('canvas'); s.canvas.setAttribute('data-film-vision', c.id); s.canvas.style.pointerEvents = 'none';
      s.canvas.addEventListener('contextlost', () => { s.output = null; });
    }
    if (s.canvas.width !== bitmap.width || s.canvas.height !== bitmap.height) { s.canvas.width = bitmap.width; s.canvas.height = bitmap.height; }
    s.output = null;
    const context = s.canvas.getContext('2d');
    context.globalCompositeOperation = 'copy'; context.drawImage(bitmap, 0, 0); context.globalCompositeOperation = 'source-over';
    c.el.setAttribute('data-film-vision-source', '');
    if (exact && picture) s.output = { picture, config, grade: lut?.revision ?? 0 };
    const completed = now();
    if (s.completed && s.playing) { const fps = 1000 / Math.max(1, completed - s.completed); s.fps = s.fps == null ? fps : s.fps * .8 + fps * .2; }
    s.completed = completed; s.frames++; s.time = pts; s.phase = 'ready'; s.error = null; s.download = null;
    s.profile = request.fullKey ? 'quality' : result.meta?.profile ?? (exact ? 'export' : draft ? 'draft' : 'quality');
    s.backend = result.meta?.backend; s.cache = result.meta?.cache; s.ms = Math.round(elapsed);
    s.faceCount = result.meta?.faceCount ?? 0; s.faceBox = result.meta?.faceBox ?? null;
    if (!exact && !draft && !s.playing && !lut) s.fine = fineKey(c, pts, settings);
    sync(c, s);
  } catch (error) {
    if (error?.name === 'AbortError' || !s.active || s.generation !== generation || replaced(c.el, image)) return;
    s.phase = 'error'; s.error = error?.message ?? String(error); s.canvas?.remove(); s.canvas = null; restoreVideo(c);
    if (exact) throw new Error(`clip "${c.id}": ${s.error}`);
  } finally { bitmap?.close(); }
}
/** The picture and the analysis of it that a clip's precise picture was drawn from. */
const fineKey = (c, pts, settings) => `${c.el.currentSrc || c.el.src}\0${pts.toFixed(6)}\0${analysisVariant(settings)}`;
function pump(c, s) {
  if (s.exactActive || s.job || !s.desired || !s.active || !(c.shown || s.desired.ahead)) return;
  const request = s.desired; s.desired = null;
  const job = run(c, s, request).finally(() => { if (s.job === job) s.job = null; if (s.desired) queueMicrotask(() => pump(c, s)); });
  s.job = job;
}
/** People asked for of each clip: the last found, what is being looked at, and how far that is. @type {Map<object, { image: ReturnType<typeof decodedPicture>, found: { w: number, h: number, data: Uint8Array, id: string, time: number, some?: boolean } | null, job: Promise<void> | null, picture: string, failed: string, phase: 'loading' | 'processing', download: { received: number, bytes: number } | null, error: string }>} */
const crowds = new Map();
function currentCrowd(c) {
  const s = crowds.get(c);
  return s && !replaced(c.el, s.image) ? s : null;
}
/** What the people of a picture are found as: a cutout of them, whatever the clip's own effects are. */
const PEOPLE = () => ({ ...videoEffects(() => ''), cutout: true, mode: 1 });
/** What a video or a still shows now, in a word: its file and the picture's own time (a still's: its only one). */
const pictureNow = (el) => `${el.currentSrc || el.src}\0${isStill(el) ? 0 : el.currentTime.toFixed(4)}`;
/**
 * The people in the picture clip `c` shows, as it is in its file (its grade changes nothing of who is there): how much of
 * each point of it is one. `exact`: those of this very picture, waited for; else the last found while others are looked
 * for (`then` is called when they are there), none when the picture has gone far on. Null: not known.
 * @param {{ el: HTMLVideoElement | HTMLImageElement, id: string, src?: string, lastWant?: number }} c
 * @param {{ exact?: boolean, playing?: boolean, then?: () => void }} [how]
 */
export async function findPeople(c, { exact = false, playing = false, then } = {}) {
  if (!hasPicture(c.el)) return;
  let s = currentCrowd(c);
  if (!s) { s = { image: isStill(c.el) ? decodedPicture(c.el, 0) : null, found: null, job: null, picture: '', failed: '', phase: 'processing', download: null, error: '' }; crowds.set(c, s); }
  if (s.job && exact) await s.job;
  if (s.job || !hasPicture(c.el) || s !== currentCrowd(c)) return;
  const asked = `${pictureNow(c.el)}\0${playing ? 'draft' : exact ? 'export' : 'fine'}`;
  if (s.picture === asked || s.failed === asked) return;
  const mine = s, still = isStill(c.el), time = still ? 0 : c.lastWant ?? c.el.currentTime, at = still ? 0 : c.el.currentTime;
  const job = (async () => {
    try {
      const settings = PEOPLE(), plan = previewPlan(settings, { playing, exact, mode: previewMode, still });
      const size = pictureSize(c.el), k = Math.min(1, plan.side / Math.max(size.w, size.h));
      /* the picture before anything is waited for: another may be shown by then */
      const frame = await createImageBitmap(c.el, { resizeWidth: Math.max(1, Math.round(size.w * k)), resizeHeight: Math.max(1, Math.round(size.h * k)) });
      const sourceVersion = await identity(c, mine.image);
      if (currentCrowd(c) !== mine) { frame.close(); return; }
      const { meta } = await processFrame(frame, {
        type: 'people', src: c.src ?? c.id, time, settings, exact, playing, policy: previewMode, sourceVersion, still, stillId: mine.image?.id, sourceSize: `${size.w}x${size.h}`, frameSize: `${frame.width}x${frame.height}`,
      }, (status) => { mine.phase = status.phase === 'loading' ? 'loading' : 'processing'; mine.download = status.download ?? null; }, exact ? 'export' : playing ? 'interactive' : 'precise');
      if (currentCrowd(c) !== mine) return;
      mine.picture = asked;
      mine.found = { ...meta.people, id: `${++crowd}`, time: at };
      mine.failed = '';
    } catch (error) {
      if (error?.name === 'AbortError' || currentCrowd(c) !== mine) return;
      mine.failed = asked;
      mine.error = error?.message ?? String(error);
      if (exact) throw new Error(`clip "${c.id}": the people in it could not be found (${error?.message ?? error})`);
      console.warn(`clip "${c.id}": the people in it could not be found (${error?.message ?? error})`);
    }
  })();
  s.job = job.then(() => {}, () => {}).finally(() => { mine.job = null; mine.download = null; });
  if (exact) return job;
  void s.job.then(() => { if (currentCrowd(c) === mine && mine.picture === asked) then?.(); });
}
let crowd = 0;
/** Those found last in clip `c`'s picture; null when there are none known, or it has gone on too far since. @param {{ el: HTMLVideoElement | HTMLImageElement }} c */
export function peopleIn(c) {
  const found = currentCrowd(c)?.found;
  return found && (isStill(c.el) || Math.abs(c.el.currentTime - found.time) < 0.35) ? found : null;
}
/**
 * How far finding clip `c`'s people is: looked for the first time (`loading`, what finds them being fetched, `download` how
 * much of it; `processing`), found (`ready`; `none`: there are none in this picture) or not to be found (`error`).
 * `retry`: what failed is tried again.
 * @param {object} c @param {boolean} [retry]
 * @returns {{ phase: 'idle' | 'loading' | 'processing' | 'ready' | 'error', download?: { received: number, bytes: number }, error?: string, none?: boolean }}
 */
export function peopleState(c, retry = false) {
  const s = currentCrowd(c);
  if (!s) return { phase: 'idle' };
  if (retry) s.failed = '';
  if (s.failed && !s.job) return { phase: 'error', error: s.error };
  if (s.found) return { phase: 'ready', none: !(s.found.some ??= s.found.data.some((v) => v > 127)) };
  return s.job ? { phase: s.phase, ...(s.download ? { download: s.download } : {}) } : { phase: 'idle' };
}
/** Clip `c`'s people are asked for no more. @param {object} c */
export function forgetPeople(c) { if (crowds.delete(c) && !crowds.size && !states.size) idle ||= setTimeout(stopUnused, IDLE_MS); }

/** Playback is frame-driven. Interaction keeps only its newest request; still refinement is debounced. */
export async function drawVideoEffects(c, time, exact = false, context = {}) {
  // Editor replacement frames wait for the page, but must not run the export pipeline for their first picture.
  exact = exact && !editorPreview;
  const css = getComputedStyle(c.el), settings = videoEffects((key) => css.getPropertyValue(key));
  if (settings.mode === 5) settings.trackSource = c.src;
  if (settings.bypass) { const s = states.get(c); if (s) { s.bypassed = true; s.generation++; clearTimeout(s.stillTimer); hideVideoEffects(c); } restoreVideo(c); return; }
  if (!hasVideoEffects(settings)) { clearVideoEffects(c); return; }
  const s = ensureState(c), config = JSON.stringify(settings), playing = !exact && (context.playing ?? !c.el.paused);
  if (s.suspended) { s.suspended = false; s.requestKey = ''; s.lastPaused = ''; }
  if (!exact && s.exactActive) return;
  /* a video's exact picture is of its graded copy; a still has none, and a color that moves is in no copy */
  const still = isStill(c.el), lut = context.lut ?? null;
  const source = c.el.currentSrc || c.el.src;
  // Check the load before deduplicating requests. A replacement can have the same URL, size and paused time.
  const image = still && hasPicture(c.el) ? decodedPicture(c.el, 0) : null;
  const changed = s.source !== source || s.image !== image;
  if (s.settings !== config || s.lut !== lut || changed) {
    const model = `${settings.mode}:${settings.quality}`;
    /* a control moved, on the same picture: what is being made of it is still worth showing (see run) */
    const moved = s.model === model && s.lut === lut && !changed && !s.bypassed;
    if (changed) s.output = s.fine = s.known = null;
    s.lut = lut; s.source = source; s.image = image;
    if (s.job && s.model !== model) rejectLane(s.lane, new DOMException('Video effects model changed.', 'AbortError'));
    s.needsDetail = (settings.cutout && [2, 4].includes(settings.mode)) || (hasBeauty(settings) && settings.quality >= .5);
    s.settings = config; s.model = model; s.edit++; if (!moved) s.generation++;
    s.requestKey = ''; s.lastPaused = ''; s.error = null;
  }
  if (s.playing !== playing) { if (playing && s.lane === 'precise') s.job = null; s.generation++; s.playing = playing; s.requestKey = ''; s.lastPaused = ''; s.fps = null; s.completed = null; }
  s.bypassed = false;
  if (playing) clearTimeout(s.stillTimer);
  // A drag can cross several film times over the same decoded picture. Only the pixel work is keyed by that
  // picture. Settings, grade and split still invalidate it above, and sync applies this instant's CSS below.
  const picture = !playing && !exact ? context.scrubPicture?.(c.el) : null;
  // Seeks/cuts invalidate pending results. Continuous playback itself does not cancel every in-flight frame.
  const pts = playing && c.presented != null && Math.abs(c.el.currentTime - c.presented) < .15 ? c.presented : picture ?? time;
  if (playing && s.lastRequested != null && (pts < s.lastRequested - .002 || pts - s.lastRequested > .2)) { s.generation++; s.requestKey = ''; }
  if (!playing && s.pausedTime != null && Math.abs(pts - s.pausedTime) > .002) { s.generation++; s.requestKey = ''; if (s.lane === 'precise') s.job = null; }
  if (!playing) s.pausedTime = pts;
  s.lastRequested = pts;
  sync(c, s);
  /* a moving picture's last frame stands until this one is made */
  if (!exact && !still && s.canvas && Math.abs((picture ?? time) - (s.time ?? time)) > .18) { hideVideoEffects(c); restoreVideo(c); }
  if (!hasPicture(c.el)) { if (exact) throw new Error(`clip "${c.id}": its ${still ? 'picture' : 'video frame'} is not decoded for processing`); return; }
  const request = {
    settings, config, lut, image, generation: s.generation, edit: s.edit, time: pts, exact, policy: previewMode, draft: playing && previewMode !== 'quality',
    scrubPicture: picture != null ? context.scrubPicture : null, ahead: Boolean(context.ahead),
  };
  if (exact) {
    s.exactActive = true; clearTimeout(s.stillTimer); s.desired = null; s.generation++;
    try { if (s.job) await s.job; s.desired = null; await run(c, s, { ...request, generation: s.generation }); }
    finally { s.exactActive = false; s.refining = false; }
    return;
  }
  const key = `${s.generation}.${s.edit}:${pts.toFixed(6)}:${playing}`;
  if (key !== s.requestKey) {
    s.requestKey = key;
    // Paused scrubbing gets a lightweight frame first, followed by the selected precise effect.
    // Pure chroma key has no analysis pass. If the source already fits the
    // interactive texture, the second worker would repeat the same shader.
    const { w, h } = pictureSize(c.el);
    const fullKey = !playing && keyOnly(settings) &&
      Math.max(w, h) <= previewPlan(settings, { playing: true, mode: 'smooth' }).side;
    // The precise picture of this moment is there already: a control moved on it is drawn from the same analysis, at
    // once and as fine. A still about to come on has the time for its precise picture straight away.
    const fine = !playing && !fullKey && (context.ahead || (!lut && s.fine === fineKey(c, pts, settings)));
    s.desired = fine ? { ...request, draft: false }
      : { ...request, fullKey, draft: playing ? previewMode !== 'quality' : true, policy: playing ? previewMode : 'smooth' };
    if (fullKey || fine) { clearTimeout(s.stillTimer); s.lastPaused = key; s.refining = false; }
    pump(c, s);
  }
  if (!playing && s.lastPaused !== key) {
    s.lastPaused = key; clearTimeout(s.stillTimer); s.refining = true;
    const refine = () => {
      if (!s.active || s.playing || s.lastPaused !== key) return;
      if ([...states].some(([clip, state]) => clip.shown && state.playing)) { s.stillTimer = setTimeout(refine, 250); return; }
      s.desired = { ...request, draft: false }; pump(c, s);
      const wait = () => { if (s.job) void s.job.finally(wait); else if (s.lastPaused === key) s.refining = false; }; wait();
    };
    s.stillTimer = setTimeout(refine, 180);
  }
  if (!playing && s.job) {
    // A previous edit can still be capturing its bitmap. Its completion
    // starts the queued edit, but does not mean that edit is on the canvas.
    const queued = Boolean(s.desired);
    await s.job;
    if (queued && s.requestKey === key && s.job) await s.job;
  }
}
window.addEventListener('pagehide', () => { for (const c of states.keys()) clearVideoEffects(c); rejectAll(new DOMException('The film was closed.', 'AbortError')); });
