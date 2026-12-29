// @ts-check
/**
 * How much of a layer's place (layer-place.mjs) each point of a clip's picture has, drawn on a canvas in the picture's
 * own proportions, in its alpha: what a layer of a color works by there (video-lut.mjs). A shape is drawn from its
 * numbers, people from what was found in the picture (video-effects.mjs personIn). The numbers are of the picture, so a
 * shape stays on what it was put on however the clip is framed.
 */
import { pathOf } from './clip-mask.mjs';

/** @typedef {import('./layer-place.mjs').Place} Place */
/** People as found in one picture of a clip: how much of each point is one, 0–255. @typedef {{ w: number, h: number, data: Uint8Array | Uint8ClampedArray, id: string }} People */

/** A shape's feather is this many times the blur that draws it, as a clip's own mask has it (clip-mask.mjs); people's reaches this part of a shape's. */
const BLUR = 3, PERSON = 0.12;
/** The long side of what a soft edge is drawn at; a hard one is drawn at the picture's. */
const SOFT_SIDE = 640;

/** A mask's canvas and what is on it. @typedef {{ canvas: HTMLCanvasElement, key: string }} Drawn */

/**
 * `place` drawn for a picture of `w` × `h` px, no more than `side` px on its long side; `was`: what was drawn of it
 * last, used again. Null: people are asked for and are not found yet.
 * @param {Place} place @param {{ w: number, h: number }} picture @param {number} side @param {People | null} people @param {Drawn | null} was @returns {Drawn | null}
 */
export function drawPlace(place, picture, side, people, was = null) {
  if (place.shape === 'person' && !people) return null;
  const k = Math.min(1, (place.feather >= 8 && place.shape !== 'person' ? Math.min(side, SOFT_SIDE) : side) / Math.max(picture.w, picture.h));
  const W = Math.max(1, Math.round(picture.w * k)), H = Math.max(1, Math.round(picture.h * k));
  const key = JSON.stringify([place, W, H, place.shape === 'person' ? people?.id : '']);
  if (was?.key === key) return was;
  const canvas = was?.canvas ?? document.createElement('canvas');
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.filter = 'none';
  g.globalCompositeOperation = 'copy';
  g.fillStyle = place.invert ? '#fff' : 'transparent';
  g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = place.invert ? 'destination-out' : 'source-over';
  g.fillStyle = '#fff';
  const short = Math.min(W, H) / 100, blurred = (/** @type {number} */ px) => { g.filter = px > 0.2 ? `blur(${px}px)` : 'none'; };
  if (place.shape === 'person') {
    blurred(((place.feather * short) / BLUR) * PERSON);
    g.imageSmoothingQuality = 'high';
    g.drawImage(peopleCanvas(/** @type {People} */ (people)), 0, 0, W, H);
  } else shapeOn(g, place, W, H, short, blurred);
  g.filter = 'none';
  g.setTransform(1, 0, 0, 1, 0, 0);
  return { canvas, key };
}

/** @param {CanvasRenderingContext2D} g @param {Place} m @param {number} W @param {number} H @param {number} short @param {(px: number) => void} blurred */
function shapeOn(g, m, W, H, short, blurred) {
  const x = (m.x / 100) * W, y = (m.y / 100) * H, turn = (m.rotate * Math.PI) / 180, f = m.feather * short;
  if (m.shape === 'linear' || m.shape === 'mirror') {
    /* along the line's own way down: a line shows below it, a band as far as it is wide; its edge eases over the feather */
    const far = Math.hypot(W, H) + f, at = (/** @type {number} */ d) => (d + far) / (2 * far);
    const band = (m.h * short) / 2, soft = m.shape === 'mirror' ? Math.min(f, band * 2) : f;
    g.translate(x, y);
    g.rotate(turn);
    const line = g.createLinearGradient(0, -far, 0, far);
    const edge = (/** @type {number} */ where, /** @type {boolean} */ on) => {
      for (let i = 0; i <= 8; i++) { const t = i / 8, a = t * t * (3 - 2 * t); line.addColorStop(Math.min(1, Math.max(0, at(where - soft / 2 + soft * t))), `rgba(255,255,255,${on ? a : 1 - a})`); }
    };
    if (m.shape === 'linear') edge(0, true); else { edge(-band, true); edge(band, false); }
    g.fillStyle = line;
    g.fillRect(-far, -far, 2 * far, 2 * far);
    return;
  }
  const rx = (m.w / 200) * W, ry = (m.h / 200) * H;
  /* a feather no wider than the shape: past that it would be gone */
  blurred(Math.min(f, m.shape === 'rect' ? 2 * Math.min(rx, ry) : 2 * (rx + ry)) / BLUR);
  g.beginPath();
  if (m.shape === 'ellipse') g.ellipse(x, y, rx, ry, turn, 0, 2 * Math.PI);
  else {
    const path = new Path2D();
    if (m.shape === 'rect') path.roundRect(-rx, -ry, 2 * rx, 2 * ry, Math.min(m.radius * short, rx, ry));
    else path.addPath(new Path2D(pathOf(/** @type {import('./clip-mask.mjs').Mask} */ (m)) ?? ''), new DOMMatrix([rx, 0, 0, ry, 0, 0]));
    const placed = new Path2D();
    placed.addPath(path, new DOMMatrix([Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), x, y]));
    g.fill(placed);
    return;
  }
  g.fill();
}

/** @type {{ canvas: HTMLCanvasElement, id: string } | undefined} */
let found;
/** What was found, as a picture of its own size. @param {People} people */
function peopleCanvas(people) {
  if (found?.id === people.id) return found.canvas;
  const canvas = found?.canvas ?? document.createElement('canvas');
  canvas.width = people.w; canvas.height = people.h;
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')), px = g.createImageData(people.w, people.h);
  for (let i = 0; i < people.data.length; i++) { px.data[4 * i] = px.data[4 * i + 1] = px.data[4 * i + 2] = 255; px.data[4 * i + 3] = people.data[i]; }
  g.putImageData(px, 0, 0);
  found = { canvas, id: people.id };
  return canvas;
}
