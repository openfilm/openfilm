/**
 * A sticker made by a page comes as a picture of it on a plain dark ground, in the middle, and of any size: an arrow
 * fills a quarter of the height, a line under words the whole width. So the picture is looked at once, small, for how
 * much of it is not ground; that says how near to draw it for the sticker to fill its box, all of it in sight. One
 * that is wide leaves room over and under it, which takes the ground's own colours.
 */
export interface Drawn {
  /** the picture's height, in heights of its box */
  near: number;
  /** what is behind it, as a CSS background */
  ground?: string;
}

const W = 96;
const H = 54;
/** How far from the ground a colour is to be the sticker's (of 255, in its most different part). */
const APART = 56;
const PLAIN: Drawn = { near: 1 };
const known = new Map<string, Drawn>();
let paper: CanvasRenderingContext2D | null = null;

type Colour = readonly [number, number, number];
const css = (c: Colour): string => `rgb(${c.map(Math.round).join(', ')})`;

/** What is known of a picture already looked at. */
export const drawnOf = (src: string | null | undefined): Drawn | undefined => (src ? known.get(src) : undefined);

/** Looks at a picture that has just come. */
export function lookAt(img: HTMLImageElement, src: string): Drawn {
  const had = known.get(src);
  if (had) return had;
  let found = PLAIN;
  try {
    paper ??= Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d', { willReadFrequently: true });
    if (paper) { paper.clearRect(0, 0, W, H); paper.drawImage(img, 0, 0, W, H); found = measured(paper.getImageData(0, 0, W, H).data); }
  } catch { /* a picture that may not be read is drawn as it comes */ }
  known.set(src, found);
  return found;
}

/** The sticker in W × H dots of colour, on a ground that goes evenly from the top corners' colour to the bottom ones'. */
export function measured(dots: ArrayLike<number>): Drawn {
  const corner = (right: boolean, foot: boolean): Colour => {
    const sum: [number, number, number] = [0, 0, 0];
    for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) for (const c of [0, 1, 2] as const) sum[c] += (dots[((foot ? H - 1 - y : y) * W + (right ? W - 1 - x : x)) * 4 + c] ?? 0) / 16;
    return sum;
  };
  const between = (a: Colour, b: Colour): Colour => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const top = between(corner(false, false), corner(true, false));
  const foot = between(corner(false, true), corner(true, true));
  /* from the middle, as it stays in the middle of its box */
  let wide = 0;
  let high = 0;
  for (let y = 0; y < H; y += 1) {
    const k = y / (H - 1);
    for (let x = 0; x < W; x += 1) {
      const at = (y * W + x) * 4;
      if (![0, 1, 2].some((c) => Math.abs((dots[at + c] ?? 0) - (top[c]! * (1 - k) + foot[c]! * k)) > APART)) continue;
      wide = Math.max(wide, Math.abs(x + 0.5 - W / 2) + 0.5);
      high = Math.max(high, Math.abs(y + 0.5 - H / 2) + 0.5);
    }
  }
  /* nothing told apart, or all of it: a ground that is a picture itself, which fills the box */
  if (!wide || high > H * 0.48) return PLAIN;
  const near = Math.min(2.4, 0.84 / (2 * Math.max(wide, high) / H));
  return { near, ground: `linear-gradient(${css(top)} ${Math.max(0, (1 - near) * 50).toFixed(1)}%, ${css(foot)} ${Math.min(100, (1 + near) * 50).toFixed(1)}%)` };
}
