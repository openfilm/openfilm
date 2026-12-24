// @ts-check
/**
 * What a video clip shows, kept over it while it is given another file: its graded copy, once made or out of date; its
 * own file again, for a color in hand. A video shows nothing from the moment its file goes to the first picture of the
 * next one, and that one ungraded until its grade is there: a color let go of blinked black, then plain. An editor's
 * preview only (timeline.mjs exchange).
 */
import { effectsPicture, followVideo } from './video-effects.mjs';
import { lutPicture } from './video-lut.mjs';

/** A picture kept is at most this many pixels on its long side. */
const SIDE = 1920;
/** It is kept no longer than this, ms: a file that does not come is seen not to. */
const KEPT_MS = 5000;
/** How many frames the clip's own picture has been there before the kept one goes: it is on the screen by then. */
const SURE = 2;

/** @typedef {{ el: HTMLVideoElement, id: string, lighter?: string, pictured?: boolean }} Clip */
/** @type {Map<Clip, { canvas: HTMLCanvasElement, until: number, sure: number, drawn: () => boolean }>} */
const kept = new Map();
let looking = false;

/** @param {HTMLCanvasElement | null | undefined} canvas */
const inSight = (canvas) => (canvas?.isConnected && canvas.style.visibility === 'visible' ? canvas : null);

/**
 * Keep over clip `c` what it shows now, until `drawn` says it shows its picture again. One kept already stays while the
 * clip has none of its own. @param {Clip} c @param {() => boolean} drawn
 */
export function keepPicture(c, drawn) {
  const v = c.el;
  const from = inSight(lutPicture(c)) ?? inSight(effectsPicture(c)) ?? (c.pictured && v.readyState >= 2 && v.videoWidth ? v : null);
  const had = kept.get(c);
  if (!from) { if (had) { had.until = performance.now() + KEPT_MS; had.sure = 0; had.drawn = drawn; } return; }
  const w = from instanceof HTMLVideoElement ? from.videoWidth : from.width, h = from instanceof HTMLVideoElement ? from.videoHeight : from.height;
  const k = Math.min(1, SIDE / Math.max(w, h));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
  canvas.setAttribute('data-film-kept', c.id);
  canvas.style.pointerEvents = 'none';
  /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')).drawImage(from, 0, 0, canvas.width, canvas.height);
  followVideo(c, canvas, { drawn: true });
  had?.canvas.remove();
  kept.set(c, { canvas, until: performance.now() + KEPT_MS, sure: 0, drawn });
  if (!looking) { looking = true; requestAnimationFrame(look); }
}

/** Let go of what is kept over clip `c`. @param {any} c */
export function dropKept(c) {
  const had = kept.get(c);
  if (!had) return;
  kept.delete(c);
  had.canvas.remove();
  had.canvas.width = had.canvas.height = 0;
}

/** Each frame while there is one: those whose clip has its picture again go. */
function look() {
  for (const [c, had] of kept) {
    had.sure = had.drawn() ? had.sure + 1 : 0;
    if (had.sure > SURE || performance.now() > had.until) dropKept(c);
  }
  looking = kept.size > 0;
  if (looking) requestAnimationFrame(look);
}
