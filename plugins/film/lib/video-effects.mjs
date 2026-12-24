import { hasVideoEffects, videoEffects, hasBeauty } from './vision-config.mjs';
import { adaptiveSide, PREVIEW_MODES, previewPlan, keyOnly, decodedPicture } from './vision-preview.mjs';

const states = new Map(), lanes = new Map(), pending = new Map(), identities = new Map();
let nextId = 0, previewMode = 'auto', editorPreview = false;
const now = () => window.filmHost?.now?.() ?? performance.now();
function rejectLane(lane, error) {
  lanes.get(lane)?.terminate(); lanes.delete(lane);
  for (const [id, job] of pending) if (job.lane === lane) { clearTimeout(job.timer); job.reject(error); pending.delete(id); }
}
function rejectAll(error) { for (const lane of [...lanes.keys()]) rejectLane(lane, error); }
function processFrame(frame, options, progress = () => {}, lane = 'interactive') {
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
      if (data.error) job.reject(new Error(data.error)); else job.resolve({ bitmap: data.bitmap, meta: data.meta });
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
async function identity(c) {
  const src = c.el.currentSrc || c.el.src;
  if (!src) return null;
  if (!identities.has(src)) identities.set(src, fetch(src, { method: 'HEAD' }).then((r) => r.headers.get('x-openfilm-media-id'), () => null));
  return identities.get(src);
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
/**
 * A canvas drawn in a video clip's place: its look as the video's (APPEARANCE), in sight while the clip is, just after
 * it; `before`, just before it (under it: a fill of its bars, video-fill.mjs), `fill`, its picture filling the box.
 * A clip that is off already stays in sight until the next one is drawn (draw in timeline.mjs), and so does a picture
 * of it that is finished meanwhile.
 * @param {{ el: HTMLElement }} c @param {HTMLCanvasElement|HTMLVideoElement} canvas @param {{ before?: boolean, fill?: boolean }} [o]
 */
export function followVideo(c, canvas, { before = false, fill = false } = {}) {
  const css = getComputedStyle(c.el);
  for (const key of APPEARANCE) {
    const value = fill && key === 'object-fit' ? 'fill' : css.getPropertyValue(key);
    if (canvas.style.getPropertyValue(key) !== value) canvas.style.setProperty(key, value);
  }
  canvas.style.visibility = c.el.style.visibility === 'visible' ? 'visible' : 'hidden';
  if (before ? canvas.nextElementSibling !== c.el : canvas.previousElementSibling !== c.el) {
    if (before) c.el.before(canvas); else c.el.after(canvas);
  }
}
function sync(c, state) {
  if (state.canvas) followVideo(c, state.canvas);
}
export function videoEffectsOn(c) { const css = getComputedStyle(c.el); return hasVideoEffects(videoEffects((k) => css.getPropertyValue(k))); }
export function videoEffectsState(c) {
  const s = states.get(c);
  return {
    phase: s?.phase ?? 'idle', sourceTime: s?.profile === 'original' ? c.el.currentTime : s?.time ?? null, frames: s?.frames ?? 0,
    preview: s?.profile ?? null, needsDetail: s?.needsDetail ?? false, backend: s?.backend ?? null, processingMs: s?.ms ?? null, fps: s?.fps ?? null,
    cache: s?.cache ?? null, refining: Boolean(s?.refining), policy: previewMode, faceCount: s?.faceCount ?? 0,
    ...(s?.error ? { error: s.error } : {}), ...(s?.download ? { download: s.download } : {}),
  };
}
/** Crop a 128x128 square portrait thumbnail around the primary detected face on the current frame. */
export function captureBeautyPortrait(c) {
  const s = states.get(c);
  if (!s || !s.faceCount || !s.faceBox) return { faceDetected: false, thumbnail: null };
  const source = s.canvas ?? (c.el?.readyState >= 2 ? c.el : null);
  if (!source) return { faceDetected: false, thumbnail: null };
  const sw = source instanceof HTMLCanvasElement ? source.width : source.videoWidth;
  const sh = source instanceof HTMLCanvasElement ? source.height : source.videoHeight;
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
  if (!states.size && lanes.size) rejectAll(new DOMException('Video effects stopped.', 'AbortError'));
}
export function retryVideoEffects(c) { clearVideoEffects(c); }
export function setVideoPreview({ mode, editor } = {}) {
  if (typeof editor === 'boolean') editorPreview = editor;
  if (!PREVIEW_MODES.includes(mode) || mode === previewMode) return;
  previewMode = mode;
  for (const [c, s] of states) { if (s.playing && s.lane === 'precise') s.job = null; s.generation++; s.requestKey = ''; s.lastPaused = ''; s.error = null; if (c.shown) void drawVideoEffects(c, c.lastWant ?? c.el.currentTime, false, { lut: s.lut }); }
}
export async function clearVideoAnalysisCache() {
  for (const s of states.values()) s.output = null;
  await Promise.all([...new Set(['interactive', ...lanes.keys()])].map((lane) => processFrame(null, { type: 'clear' }, undefined, lane)));
}
function ensureState(c) {
  let s = states.get(c);
  if (!s) { s = { active: true, phase: 'loading', settings: '', generation: 0, job: null, desired: null, playing: false, side: 256, frames: 0 }; states.set(c, s); }
  return s;
}
async function run(c, s, request) {
  let bitmap;
  const { settings, config, generation, exact, policy, draft } = request;
  const lane = exact ? 'export' : draft ? 'interactive' : 'precise';
  s.lane = lane;
  try {
    if (!s.active || s.generation !== generation || c.el.readyState < 2 || c.el.seeking) return;
    // A draft LUT is local to this editor page. Never reuse an ungraded
    // mask for it or persist it as analysis of the source on disk.
    const lut = request.lut;
    const current = c.el.currentSrc || c.el.src;
    const sourceVersion = lut || keyOnly(settings) ? null : await identity(c);
    const stale = () => !s.active || s.generation !== generation ||
      (!exact && (c.el.seeking || c.el.readyState < 2 || current !== (c.el.currentSrc || c.el.src)));
    if (stale()) return;
    const playing = draft || (!exact && s.playing);
    const pts = draft && s.playing && c.presented != null && Math.abs(c.el.currentTime - c.presented) < .15 ? c.presented : request.time;
    const captureStamp = `${generation}:${pts.toFixed(6)}:${draft}`;
    if (!exact && !request.refresh && s.captureStamp === captureStamp && s.time === pts) return;
    s.captureStamp = captureStamp;
    const plan = previewPlan(settings, { playing, exact, mode: policy, side: s.side });
    const ratio = Math.min(1, plan.side / Math.max(c.el.videoWidth, c.el.videoHeight));
    const resizeWidth = Math.max(1, Math.round(c.el.videoWidth * ratio)), resizeHeight = Math.max(1, Math.round(c.el.videoHeight * ratio));
    const paused = !s.playing && c.el.paused;
    let frame, snapshot, picture, texture, graded;
    try { if (globalThis.VideoFrame && (!lut || paused)) snapshot = new VideoFrame(c.el); } catch {}
    try {
      if (snapshot && paused) picture = decodedPicture(c.el, snapshot.timestamp);
      // Higher output frame rates, slow motion and holds can request the
      // same source picture repeatedly. Only reuse an exact canvas, never
      // a lower-resolution preview. sync still updates this tick's CSS.
      if (exact && picture && s.profile === 'export' && s.output?.picture === picture && s.output.config === config &&
          s.canvas && s.canvas.width === resizeWidth && s.canvas.height === resizeHeight) {
        s.time = pts; s.ms = 0;
        c.el.setAttribute('data-film-vision-source', '');
        sync(c, s);
        return;
      }
      // A worker has one source texture shared by every layer. Only a
      // pure color key can skip the bitmap entirely; segmentation and
      // retouching may need its pixels for a new analysis.
      if (picture) texture = `${picture.id}:${resizeWidth}x${resizeHeight}:${lut?.revision ?? 0}`;
      if (!texture || !keyOnly(settings) || request.refresh || lanes.get(lane)?.texture !== texture) {
        graded = lut?.capture(plan.side, picture);
        if (lut && !graded) texture = null;
        frame = await (graded ?? createImageBitmap(snapshot ?? c.el, { resizeWidth, resizeHeight }));
      }
    } finally { snapshot?.close(); }
    // Slider changes, playback jumps and source swaps may supersede a
    // snapshot while the browser is resizing it. Retire it before inference.
    if (stale()) { frame?.close(); return; }
    const started = now();
    const result = await processFrame(frame, {
      src: graded ? `${current}\0live:${lut.revision}` : c.src, time: pts, settings, exact, playing, policy, sourceVersion,
      sourceSize: `${c.el.videoWidth}x${c.el.videoHeight}`, analysisSide: s.side, texture,
    }, (status) => { if (s.active && s.generation === generation) { s.phase = status.phase; s.download = status.download; } }, lane);
    bitmap = result.bitmap;
    if (stale() || s.settings !== config || s.bypassed) return;
    if (result.meta?.needFrame && !request.refresh) return run(c, s, { ...request, refresh: true });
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
      style.textContent = 'video[data-film-vision-source]{visibility:hidden!important}';
      s.canvas = document.createElement('canvas'); s.canvas.setAttribute('data-film-vision', c.id); s.canvas.style.pointerEvents = 'none';
      s.canvas.addEventListener('contextlost', () => { s.output = null; });
    }
    if (s.canvas.width !== bitmap.width || s.canvas.height !== bitmap.height) { s.canvas.width = bitmap.width; s.canvas.height = bitmap.height; }
    s.output = null;
    const context = s.canvas.getContext('2d');
    context.globalCompositeOperation = 'copy'; context.drawImage(bitmap, 0, 0); context.globalCompositeOperation = 'source-over';
    c.el.setAttribute('data-film-vision-source', '');
    if (exact && picture) s.output = { picture, config };
    const completed = now();
    if (s.completed && s.playing) { const fps = 1000 / Math.max(1, completed - s.completed); s.fps = s.fps == null ? fps : s.fps * .8 + fps * .2; }
    s.completed = completed; s.frames++; s.time = pts; s.phase = 'ready'; s.error = null; s.download = null;
    s.profile = request.fullKey ? 'quality' : result.meta?.profile ?? (exact ? 'export' : draft ? 'draft' : 'quality');
    s.backend = result.meta?.backend; s.cache = result.meta?.cache; s.ms = Math.round(elapsed);
    s.faceCount = result.meta?.faceCount ?? 0; s.faceBox = result.meta?.faceBox ?? null;
    sync(c, s);
  } catch (error) {
    if (error?.name === 'AbortError' || !s.active || s.generation !== generation) return;
    s.phase = 'error'; s.error = error?.message ?? String(error); s.canvas?.remove(); s.canvas = null; restoreVideo(c);
    if (exact) throw new Error(`clip "${c.id}": ${s.error}`);
  } finally { bitmap?.close(); }
}
function pump(c, s) {
  if (s.exactActive || s.job || !s.desired || !s.active || !c.shown) return;
  const request = s.desired; s.desired = null;
  const job = run(c, s, request).finally(() => { if (s.job === job) s.job = null; if (s.desired) queueMicrotask(() => pump(c, s)); });
  s.job = job;
}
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
  const lut = exact ? null : context.lut ?? null;
  const source = c.el.currentSrc || c.el.src;
  if (s.settings !== config || s.lut !== lut || s.source !== source) {
    s.lut = lut; s.source = source;
    const model = `${settings.mode}:${settings.quality}`;
    if (s.job && s.model !== model) rejectLane(s.lane, new DOMException('Video effects model changed.', 'AbortError'));
    s.needsDetail = (settings.cutout && [2, 4].includes(settings.mode)) || (hasBeauty(settings) && settings.quality >= .5);
    s.settings = config; s.model = model; s.generation++; s.requestKey = ''; s.lastPaused = ''; s.error = null;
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
  if (!exact && s.canvas && Math.abs((picture ?? time) - (s.time ?? time)) > .18) { hideVideoEffects(c); restoreVideo(c); }
  if (c.el.readyState < 2 || c.el.seeking) { if (exact) throw new Error(`clip "${c.id}": its video frame is not decoded for processing`); return; }
  const request = {
    settings, config, lut, generation: s.generation, time: pts, exact, policy: previewMode, draft: playing && previewMode !== 'quality',
    scrubPicture: picture != null ? context.scrubPicture : null,
  };
  if (exact) {
    s.exactActive = true; clearTimeout(s.stillTimer); s.desired = null; s.generation++;
    try { if (s.job) await s.job; s.desired = null; await run(c, s, { ...request, generation: s.generation }); }
    finally { s.exactActive = false; s.refining = false; }
    return;
  }
  const key = `${s.generation}:${pts.toFixed(6)}:${playing}`;
  if (key !== s.requestKey) {
    s.requestKey = key;
    // Paused scrubbing gets a lightweight frame first, followed by the selected precise effect.
    // Pure chroma key has no analysis pass. If the source already fits the
    // interactive texture, the second worker would repeat the same shader.
    const fullKey = !playing && keyOnly(settings) &&
      Math.max(c.el.videoWidth, c.el.videoHeight) <= previewPlan(settings, { playing: true, mode: 'smooth' }).side;
    s.desired = { ...request, fullKey, draft: playing ? previewMode !== 'quality' : true, policy: playing ? previewMode : 'smooth' };
    if (fullKey) { clearTimeout(s.stillTimer); s.lastPaused = key; s.refining = false; }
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
    if (queued && s.requestKey === key && s.generation === request.generation && s.job) await s.job;
  }
}
window.addEventListener('pagehide', () => { for (const c of states.keys()) clearVideoEffects(c); rejectAll(new DOMException('The film was closed.', 'AbortError')); });
