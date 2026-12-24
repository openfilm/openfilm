/**
 * One standard for every icon (components/AppIcon): a full tile. Its maker's picture is never coloured or drawn again,
 * but not every maker fills the square: one that comes as a tile with corners of its own, or a round one, has its own
 * colour go on to the edge; a mark cut out, with nothing behind it, stands in the middle of a plain tile, as large as
 * every other such mark whatever room was left round it. What to do is seen from the picture itself, drawn small; that
 * is pure, and icon-fit.test.ts runs it.
 */

/** What its picture stands on, and where it stands there: how much larger than drawn, and how far moved, in parts of the tile. */
export interface IconFit { ground: string; scale: number; x: number; y: number }

/* the pixels to a side it is looked at in */
export const SEEN = 64;
/* how much of the tile a mark takes: one as high as it is wide, and what a long one has on top of that */
const MARK = 0.62, LONGER = 0.12;
const WHITE = '#ffffff', INK = '#1c1e23';
/* two colours nearer than this are one */
const NEAR = 48;

/** `data`: the picture as RGBA, `n` pixels to a side. null: it fills the tile, and is shown as it is. */
export function fitOf(data: ArrayLike<number>, n: number = SEEN): IconFit | null {
  const at = (x: number, y: number) => (y * n + x) * 4;
  const alpha = (x: number, y: number) => data[at(x, y) + 3] ?? 0;
  let left = n, top = n, right = -1, bottom = -1, filled = 0, light = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = alpha(x, y);
    if (a > 127) {
      const i = at(x, y);
      filled += 1;
      light += (0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!) / 255;
    }
    if (a > 24) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  }
  if (right < 0 || filled >= n * n * 0.995) return null;
  const wide = right - left + 1, high = bottom - top + 1, side = Math.max(wide, high);
  const middle = { x: (left + right + 1) / 2, y: (top + bottom + 1) / 2 };
  const placed = (scale: number) => ({ scale, x: (n / 2 - middle.x) * scale / n, y: (n / 2 - middle.y) * scale / n });

  /* a tile of its own: at the middle of each of its sides there is colour, and along most of them, or it is round */
  const inset = Math.min(1, side - 1), cx = Math.floor(middle.x), cy = Math.floor(middle.y);
  const mids = [[cx, top + inset], [cx, bottom - inset], [left + inset, cy], [right - inset, cy]] as const;
  if (Math.min(wide, high) / side > 0.93 && mids.every(([x, y]) => alpha(x, y) > 200)) {
    let along = 0;
    for (let i = 0; i < side; i++) for (const [x, y] of [[left + i, top + inset], [left + i, bottom - inset], [left + inset, top + i], [right - inset, top + i]] as const) if (x <= right && y <= bottom && alpha(x, y) > 127) along += 1;
    const colours = mids.map(([x, y]) => [0, 1, 2].map((c) => data[at(x, y) + c]!) as [number, number, number]);
    const one = colours.every((a) => colours.every((b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < NEAR));
    const tile = along / (side * 4) >= 0.5, round = !tile && one && filled / (wide * high) > 0.72;
    if (tile || round) {
      const said = ([r, g, b]: [number, number, number]) => `rgb(${r} ${g} ${b})`;
      /* what is cut out of it is white: its own colour is only round it, where its corners are not */
      const within = tile ? 80 : 70;
      return { ground: `linear-gradient(${WHITE}, ${WHITE}) center / ${within}% ${within}% no-repeat, linear-gradient(${said(colours[0]!)}, ${said(colours[1]!)})`, ...placed(n / side) };
    }
  }
  /* a mark: on white, or on ink where it is as light as that */
  return { ground: light / Math.max(1, filled) > 0.86 ? INK : WHITE, ...placed(((MARK + LONGER * (1 - Math.min(wide, high) / side)) * n) / side) };
}

const seen = new Map<string, IconFit | null>();
let canvas: HTMLCanvasElement | null = null;
/** What was found of a picture by its address; undefined: it was not looked at yet. */
export const fitSeen = (src: string): IconFit | null | undefined => seen.get(src);
/** Look at one that is here. A picture that is no icon (it is not square, and nothing of it is cut out) fills the tile. */
export function lookAt(src: string, img: HTMLImageElement): IconFit | null {
  const known = seen.get(src);
  if (known !== undefined) return known;
  let fit: IconFit | null = null;
  try {
    canvas ??= Object.assign(document.createElement('canvas'), { width: SEEN, height: SEEN });
    const paint = canvas.getContext('2d', { willReadFrequently: true });
    /* one drawn without a size of its own is square */
    const w = img.naturalWidth || 1, h = img.naturalHeight || 1, long = Math.max(w, h);
    if (paint) {
      paint.clearRect(0, 0, SEEN, SEEN);
      paint.drawImage(img, (SEEN * (1 - w / long)) / 2, (SEEN * (1 - h / long)) / 2, (SEEN * w) / long, (SEEN * h) / long);
      const { data } = paint.getImageData(0, 0, SEEN, SEEN);
      fit = fitOf(data);
      /* a photograph wider than high: nothing of it is cut out, it is only not square */
      if (fit && Math.abs(w - h) / long > 0.04 && solid(data, w / long, h / long)) fit = null;
    }
  } catch { fit = { ground: WHITE, scale: 1, x: 0, y: 0 }; /* another site's, which cannot be looked at: on white, whatever of it is cut out */ }
  seen.set(src, fit);
  return fit;
}
function solid(data: ArrayLike<number>, wide: number, high: number): boolean {
  const x0 = Math.ceil((SEEN * (1 - wide)) / 2) + 1, y0 = Math.ceil((SEEN * (1 - high)) / 2) + 1;
  for (let y = y0; y < SEEN - y0; y += 2) for (let x = x0; x < SEEN - x0; x += 2) if (data[(y * SEEN + x) * 4 + 3]! < 200) return false;
  return true;
}
