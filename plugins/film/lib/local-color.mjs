// @ts-check
/** Hue and range in degrees. Centre, radii and feather in percent of the source picture. */
export const localLimits = /** @type {const} */ ({
  hue: [0, 360], range: [3, 90], x: [0, 100], y: [0, 100], rx: [2, 100], ry: [2, 100],
  feather: [0, 100], shift: [-180, 180], saturation: [-100, 100], lightness: [-100, 100], mask: [0, 1],
});
/** @typedef {Record<keyof typeof localLimits, number>} LocalColor */
const keys = /** @type {(keyof LocalColor)[]} */ (Object.keys(localLimits));
/** @param {LocalColor} local */
export const localValue = (local) => keys.map(k => Math.round(local[k] * 100) / 100).join(' ');
/** Reject malformed selections as a whole. @param {string | undefined} text @returns {LocalColor | null} */
export function readLocalColor(text) {
  if (!text) return null;
  const parts = text.trim().split(/\s+/).map(Number);
  if (parts.length !== keys.length) return null;
  const value = /** @type {LocalColor} */ ({});
  for (const [i, key] of keys.entries()) {
    const n = parts[i], [min, max] = localLimits[key];
    if (!Number.isFinite(n) || n < min || n > max) return null;
    value[key] = n;
  }
  return Number.isInteger(value.mask) ? value : null;
}

/** Angle around the grey axis, the same projection used in the two half-plane tests below.
 * @param {number} r @param {number} g @param {number} b */
export function pickedHue(r, g, b) {
  if (Math.max(r, g, b) - Math.min(r, g, b) < 8) return null;
  return (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180 / Math.PI + 360) % 360;
}

let lastFeather = -1, ellipse = '';
/** @param {number} feather */
function windowImage(feather) {
  if (lastFeather === feather) return ellipse;
  const canvas = Object.assign(document.createElement('canvas'), { width: 384, height: 384 });
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const fill = ctx.createRadialGradient(192, 192, 0, 192, 192, 192);
  fill.addColorStop(1 - feather / 100, 'black');
  fill.addColorStop(1, 'transparent');
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, 384, 384);
  lastFeather = feather;
  return ellipse = canvas.toDataURL();
}

/** A hue wedge intersected with an optional soft ellipse. The changed picture is opaque until
 * composited atop the original, preserving its alpha even at semitransparent edges.
 * @param {LocalColor} v @param {{x:number,y:number,w:number,h:number}} box @param {number|null} split @param {boolean} [highlight] */
export function localSteps(v, box, split, highlight = false) {
  const rad = Math.PI / 180;
  const steps = [];
  for (const sign of [-1, 1]) {
    const angle = (v.hue + sign * (90 - v.range)) * rad;
    const gain = 16 / Math.max(0.15, Math.sin(v.range * rad));
    const row = [0, 120, 240].map(h => (gain * Math.cos(angle - h * rad)).toFixed(6)).join(' ');
    steps.push(`<feColorMatrix in="SourceGraphic" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${row} 0 -0.08" result="key${sign}"/>`);
  }
  steps.push('<feComposite in="key-1" in2="key1" operator="in" result="selection"/>');
  if (v.mask) {
    const x = box.x + (v.x - v.rx) * box.w / 100, y = box.y + (v.y - v.ry) * box.h / 100;
    steps.push(`<feImage href="${windowImage(v.feather)}" x="${x}" y="${y}" width="${box.w * v.rx / 50}" height="${box.h * v.ry / 50}" preserveAspectRatio="none" result="ellipse"/>`,
      '<feComposite in="selection" in2="ellipse" operator="in" result="selection"/>');
  }
  if (split != null) {
    steps.push(`<feFlood x="${box.x + split * box.w}" y="${box.y}" width="${box.w * (1 - split)}" height="${box.h}" result="right"/>`,
      '<feComposite in="selection" in2="right" operator="in" result="selection"/>');
  }
  if (highlight) return steps.join('') + '<feFlood flood-color="#ffd568" result="gold"/><feComposite in="gold" in2="selection" operator="in"/><feComposite in2="SourceGraphic" operator="atop"/>';
  // Rotate and scale chroma without tinting neutral pixels, then move towards black or white.
  const theta = v.shift * rad, scale = 1 - Math.abs(v.lightness) / 100, add = Math.max(0, v.lightness / 100);
  const [a, b, c] = [0, 120, 240].map(h => scale * (1 + 2 * (1 + v.saturation / 100) * Math.cos(theta - h * rad)) / 3);
  steps.push(`<feColorMatrix in="SourceGraphic" values="${a} ${c} ${b} 0 ${add} ${b} ${a} ${c} 0 ${add} ${c} ${b} ${a} 0 ${add} 0 0 0 0 1" result="shifted"/>`,
    '<feComposite in="shifted" in2="selection" operator="in" result="tinted"/>',
    '<feComposite in="tinted" in2="SourceGraphic" operator="atop" result="local"/>');
  return steps.join('');
}
