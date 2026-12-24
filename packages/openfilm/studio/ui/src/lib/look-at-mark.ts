/**
 * What there is to see in a logo's picture: whether anything is behind it, the colors it is made of, how much of the
 * picture is empty around it. A brand is drawn by it (openfilm/src brand-pages.mjs): a dark logo with nothing behind it
 * goes on something light, one on white of its own goes on white.
 */
import { colored } from '../../../../src/brand-pages.mjs';

export interface Seen {
  /** how wide it is for its height, without what is empty around it */
  ratio: number;
  /** nothing is behind it */
  clear: boolean;
  /** clear: the color of its rim, which has to be told from what it is put on */
  edge?: string;
  /** not clear: the one color around it, if it is one */
  ground?: string;
  /** what is empty around it: top, right, bottom, left, in hundredths of the picture's height and width */
  trim?: [number, number, number, number];
  /** its colors, the most of it first */
  inks: string[];
}

const hex = (rgb: number) => `#${rgb.toString(16).padStart(6, '0')}`;
/** Near enough to be one flat color, whatever a JPEG or a soft edge did to it. */
const near = (a: number, b: number, by: number) => Math.abs((a >> 16) - (b >> 16)) <= by && Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) <= by && Math.abs((a & 255) - (b & 255)) <= by;
/** The colors of these dots, each as it is found most, with how many are of it; the most first. */
function flat(dots: readonly number[]): { rgb: number; n: number }[] {
  const each = new Map<number, number>();
  for (const rgb of dots) each.set(rgb, (each.get(rgb) ?? 0) + 1);
  const groups: { rgb: number; n: number }[] = [];
  for (const [rgb, n] of [...each].sort((a, b) => b[1] - a[1]).slice(0, 4000)) {
    const group = groups.find((one) => near(one.rgb, rgb, 28));
    if (group) group.n += n; else if (groups.length < 48) groups.push({ rgb, n });
  }
  return groups.sort((a, b) => b.n - a.n);
}

/** A color is one of the logo's from this share of it on; a lively one from less: a small red dot is what one remembers. */
const SHARE = 0.025;
const LIVELY = 0.008;
/** Room around it that is worth leaving out, in hundredths. */
const WORTH = 5;

/** `dots`: its picture's red, green, blue and alpha, row by row. */
export function markOf(dots: Uint8ClampedArray, w: number, h: number): Seen {
  const alpha = (x: number, y: number) => dots[(y * w + x) * 4 + 3]!;
  const rgb = (x: number, y: number) => { const at = (y * w + x) * 4; return (dots[at]! << 16) | (dots[at + 1]! << 8) | dots[at + 2]!; };
  const rim: [number, number][] = [];
  for (let x = 0; x < w; x++) rim.push([x, 0], [x, h - 1]);
  for (let y = 1; y < h - 1; y++) rim.push([0, y], [w - 1, y]);
  const clear = rim.filter(([x, y]) => alpha(x, y) < 24).length > rim.length / 2;
  const around = clear ? [] : flat(rim.filter(([x, y]) => alpha(x, y) > 200).map(([x, y]) => rgb(x, y)));
  const ground = around[0] && around[0].n >= 0.9 * around.reduce((sum, one) => sum + one.n, 0) ? around[0].rgb : null;
  /* what is drawn: whatever is there, or whatever is not the ground */
  const drawn = (x: number, y: number) => (clear ? alpha(x, y) > 40 : ground === null || (alpha(x, y) > 40 && !near(rgb(x, y), ground, 26)));
  let [top, right, bottom, left] = [h, -1, -1, w];
  const own: number[] = [];
  const edge: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!drawn(x, y)) continue;
    top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x);
    if (alpha(x, y) < 200) continue;
    own.push(rgb(x, y));
    /* its rim: nothing is there two dots further on (between them is its soft edge) */
    if (clear && ([[2, 0], [-2, 0], [0, 2], [0, -2]] as const).some(([dx, dy]) => { const [a, b] = [x + dx, y + dy]; return a >= 0 && b >= 0 && a < w && b < h && alpha(a, b) < 24; })) edge.push(rgb(x, y));
  }
  const colours = flat(own);
  const all = colours.reduce((sum, one) => sum + one.n, 0);
  const inks = colours.filter((one) => one.n >= (colored(hex(one.rgb)) ? LIVELY : SHARE) * all).slice(0, 6).map((one) => hex(one.rgb));
  const around_: Pick<Seen, 'clear' | 'edge' | 'ground'> = clear
    ? { clear: true, ...(edge.length || inks[0] ? { edge: edge.length ? hex(flat(edge)[0]!.rgb) : inks[0]! } : {}) }
    : { clear: false, ...(ground === null ? {} : { ground: hex(ground) }) };
  /* nothing was found drawn: the picture as it is */
  if (right < 0) return { ratio: w / h, ...around_, inks };
  /* on a ground of its own it keeps a little of that around it: it may be put where that is seen */
  const keep = clear ? 0 : 0.16 * Math.min(right - left + 1, bottom - top + 1);
  const box = { top: Math.max(0, top - keep), right: Math.min(w, right + 1 + keep), bottom: Math.min(h, bottom + 1 + keep), left: Math.max(0, left - keep) };
  const part = (n: number, of: number) => Math.min(49, Math.floor((n / of) * 1000) / 10);
  const trim: [number, number, number, number] = [part(box.top, h), part(w - box.right, w), part(h - box.bottom, h), part(box.left, w)];
  const worth = trim.some((n) => n >= WORTH);
  return {
    ratio: Math.round((worth ? (w * (100 - trim[1] - trim[3])) / (h * (100 - trim[0] - trim[2])) : w / h) * 1000) / 1000,
    ...around_, ...(worth ? { trim } : {}), inks,
  };
}

/** How long its longest side is looked at in dots: enough for a thin line, little enough to be done at once. */
const SIDE = 240;
/** A picture of this app's own server, looked at; null: it does not draw. */
export async function lookAtMark(url: string): Promise<Seen | null> {
  const picture = new Image();
  picture.src = url;
  try { await picture.decode(); } catch { return null; }
  const [wide, high] = [picture.naturalWidth || 300, picture.naturalHeight || 300];
  const scale = SIDE / Math.max(wide, high);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(wide * scale));
  canvas.height = Math.max(1, Math.round(high * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const seen = markOf(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
  return seen;
}
