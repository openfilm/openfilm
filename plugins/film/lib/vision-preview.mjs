/** Preview choices never enter clip CSS or change export settings. */
import { hasBeauty, hasBody } from './vision-config.mjs';
// A repeated media timestamp identifies one decoded picture only within
// the same element and load. Never key pixel work by a requested seek time.
/** @typedef {{ id:number, url:string, w:number, h:number, time:number }} Picture */
/** @type {WeakMap<HTMLVideoElement | HTMLImageElement, Picture>} */
const pictures = new WeakMap();
// A still's decode() can finish before its load event. Watch the source assignment instead, even when
// its value repeats, so that the eventual load cannot invalidate work already started on the new pixels.
/** @param {MutationRecord[]} changes */
function invalidateStills(changes) {
  for (const { target } of changes) pictures.delete(/** @type {HTMLImageElement} */ (target));
}
/** @type {MutationObserver | undefined} */
let stillChanges;
let serial = 0;
/** A still: it has one picture, or, a moving one (a GIF), the picture its element is given for each moment. */
export const isStill = (/** @type {unknown} */ el) => typeof HTMLImageElement !== 'undefined' && el instanceof HTMLImageElement;
/** Whether the element has the picture of its moment. @param {any} el */
export const hasPicture = (el) => (isStill(el) ? el.complete && el.naturalWidth > 0 : el.readyState >= 2 && !el.seeking);
/** @param {any} el @returns {{ w: number, h: number }} */
export const pictureSize = (el) => (isStill(el) ? { w: el.naturalWidth, h: el.naturalHeight } : { w: el.videoWidth, h: el.videoHeight });
/** @param {HTMLVideoElement | HTMLImageElement} el @param {number} time */
export function decodedPicture(el, time) {
  if (/** @type {HTMLVideoElement} */ (el).seeking || !el.currentSrc || !Number.isSafeInteger(time)) return null;
  const still = isStill(el);
  if (still && stillChanges) invalidateStills(stillChanges.takeRecords());
  const previous = pictures.get(el);
  const { w, h } = pictureSize(el), url = el.currentSrc;
  if (previous?.time === time && previous.w === w && previous.h === h && previous.url === url) return previous;
  if (!previous) {
    if (still) {
      stillChanges ??= new MutationObserver(invalidateStills);
      stillChanges.observe(el, { attributeFilter: ['src', 'srcset', 'sizes'] });
    } else el.addEventListener('emptied', () => pictures.delete(el), { once: true });
  }
  const picture = { id: ++serial, time, w, h, url };
  pictures.set(el, picture);
  return picture;
}

export const PREVIEW_MODES = Object.freeze(['auto', 'smooth', 'quality']);
/** The long side of a still drawn for an export: a photo may have many more pixels than any film shows of it. */
const STILL_SIDE = 4096;
export function previewPlan(settings, { playing = false, exact = false, mode = 'auto', side = 256, still = false } = {}) {
  if (exact) return { settings, profile: 'export', side: still ? STILL_SIDE : Infinity, analysisSide: Infinity, preview: false };
  // A still is drawn once and then looked at: it can have the pixels a sharp screen shows.
  if (!playing || mode === 'quality')
    return { settings, profile: 'quality', side: still ? 2048 : 1280, analysisSide: 1280, preview: false };
  // A general object model cannot be replaced by a person model without changing the chosen subject.
  if (settings.cutout && settings.mode === 2)
    return { settings, profile: 'original', side: 960, analysisSide: 0, preview: true };
  return {
    settings: { ...settings, mode: settings.mode === 4 ? 1 : settings.mode, personPreview: settings.cutout && settings.mode === 4, quality: 0, analysisSize: side },
    profile: 'draft', side: 960, analysisSide: 640, preview: true,
  };
}
/** Chroma key uses the compositor's pixel values directly, and a body is shaped where its area says. Neither needs
 * a model input or a per-timestamp analysis cache entry. */
export const keyOnly = (settings) => !hasBeauty(settings) && (settings.cutout ? settings.mode === 3 : hasBody(settings));
export const analysisVariant = (s) => `${s.cutout ? (s.mode === 5 ? JSON.stringify([s.track, s.trackSource]) : s.mode) : '-'}:${s.quality >= .5 ? 1 : 0}:${hasBeauty(s) ? 1 : 0}:${s.personPreview ? 1 : 0}`;
export const analysisBytes = (value) => Object.values(value ?? {}).reduce((n, v) => n + (v?.data?.byteLength ?? v?.byteLength ?? 0), 0);

/** Keep an interactive inference inside its budget. Changes are bounded and include hysteresis. */
export function adaptiveSide(previous, ms) {
  if (!Number.isFinite(ms) || ms <= 0) return previous;
  if (ms > 34 && previous > 192) return previous - 32;
  if (ms < 14 && previous < 320) return previous + 32;
  return previous;
}
