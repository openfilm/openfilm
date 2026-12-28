/**
 * A clip's color worked out from its own pictures: Auto, which makes its greys grey, puts its middle, its dark and its
 * bright where a picture usually has them and gives pale color a little back; and a match, which brings its light and
 * color to another picture's. Each is one operation of the clip's own layer (an ASC CDL in ACEScct, where light adds up
 * as stops), before what a person sets by hand and worn at a strength (`openfilm/color` withMeasured).
 */
import { compile, type Cdl } from 'openfilm/color';

/** A picture as shown, its red, green and blue 0–1. */
export interface Picture { w: number; h: number; rgb: Float32Array }
export type Grade = (r: number, g: number, b: number, out: { [i: number]: number }) => void;
export type { Cdl };

const LUMA = [0.2126, 0.7152, 0.0722] as const;
/** How many pixels are looked at: plenty for numbers about the whole of a picture. */
const PIXELS = 6000;
/** ACEScct's step of a stop of light. */
const STOP = 1 / 17.52;
/** Between what a scene's middle (median luma, as shown) usually is, and what one off it is brought toward. */
const MIDDLES = [0.33, 0.52] as const, MIDDLE = 0.42;
/** How much of the way there, and the most it goes: stops up, stops down. */
const TOWARD = 0.7, LIFT = 1.4, LOWER = 0.7;
/** Never brighter than keeps the brightest 2 % below this. */
const HEADROOM = 0.94;
/** How many stops the light on the screen goes for one in the working space, about: the output's tone curve. */
const BEND = 1.5;
/** How much of a cast goes, and the most red and blue are moved for it (stops), and turned. */
const MOST = 0.75, CAST = 1.6, TURN = 1.2;
/** Which of the working space's values may be a grey, its middle one, and how near grey one is. */
const GREYS = [0.2, 0.85] as const, MIDGREY = 0.4135, GREY = 0.012;
/** Where a picture's darkest and brightest are, as shown, and how far its contrast is stretched for it. */
const ENDS = [0.03, 0.92] as const, STRETCH = 1.35;
/** A picture paler than this on average gets color back, up to a third more. */
const PALE = 0.24, COLOR = 0.33;

const lin = (v: number) => Math.max(1e-4, v) ** 2.4;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A picture without the black bars at its edges (an upright video put in a wide frame, a letterbox). */
export function withoutBars(p: Picture): Picture {
  const { w, h, rgb } = p;
  const top1 = (x: number, y: number) => { const i = (y * w + x) * 3; return Math.max(rgb[i]!, rgb[i + 1]!, rgb[i + 2]!); };
  const black = (line: (k: number) => number, n: number) => { let sum = 0; for (let k = 0; k < n; k++) sum += line(k); return sum / n <= 0.03; };
  let top = 0, bottom = h, left = 0, right = w;
  while (top < bottom - 1 && black((x) => top1(x, top), w)) top++;
  while (bottom - 1 > top && black((x) => top1(x, bottom - 1), w)) bottom--;
  while (left < right - 1 && black((y) => top1(left, y), h)) left++;
  while (right - 1 > left && black((y) => top1(right - 1, y), h)) right--;
  if ((right - left) * (bottom - top) === w * h || (right - left) * (bottom - top) < w * h * 0.1) return p;
  const cw = right - left, ch = bottom - top, out = new Float32Array(cw * ch * 3);
  for (let y = 0; y < ch; y++) out.set(rgb.subarray(((top + y) * w + left) * 3, ((top + y) * w + right) * 3), y * cw * 3);
  return { w: cw, h: ch, rgb: out };
}

/** Pixels of several pictures as one, evenly taken. */
export function pixelsOf(pictures: readonly Picture[]): Float32Array {
  const shown = pictures.map((p) => withoutBars(p).rgb);
  const all = shown.reduce((n, p) => n + p.length / 3, 0);
  const step = Math.max(1, all / PIXELS), out: number[] = [];
  let at = 0, from = 0;
  for (const p of shown) {
    const n = p.length / 3;
    for (; at < from + n; at += step) { const i = Math.floor(at - from) * 3; out.push(p[i]!, p[i + 1]!, p[i + 2]!); }
    from += n;
  }
  return Float32Array.from(out);
}

/** Pixels through a grade. */
export function through(rgb: Float32Array, grade: Grade): Float32Array {
  const out = new Float32Array(rgb.length), o = [0, 0, 0];
  for (let i = 0; i < rgb.length; i += 3) { grade(rgb[i]!, rgb[i + 1]!, rgb[i + 2]!, o); out[i] = o[0]!; out[i + 1] = o[1]!; out[i + 2] = o[2]!; }
  return out;
}

const cdlOf = (c: Cdl): Grade => compile([{ type: 'cdl', style: 'FwdNoClamp', slope: c.slope, offset: c.offset, power: [1, 1, 1], saturation: c.saturation }] as never);
const lumasOf = (rgb: Float32Array) => { const out = new Float32Array(rgb.length / 3); for (let i = 0; i < out.length; i++) out[i] = LUMA[0] * rgb[3 * i]! + LUMA[1] * rgb[3 * i + 1]! + LUMA[2] * rgb[3 * i + 2]!; return out; };
const at = (sorted: Float32Array, p: number) => sorted[clamp(Math.round((sorted.length - 1) * p), 0, sorted.length - 1)]!;

/** What a picture's light is, as shown: its median, its brightest, how much color is in it. */
function read(rgb: Float32Array): { median: number; high: number; saturation: number } {
  const n = rgb.length / 3;
  let sats = 0;
  for (let i = 0; i < n; i++) {
    const r = clamp(rgb[3 * i]!, 0, 1), g = clamp(rgb[3 * i + 1]!, 0, 1), b = clamp(rgb[3 * i + 2]!, 0, 1);
    const max = Math.max(r, g, b);
    sats += max > 1e-6 ? (max - Math.min(r, g, b)) / max : 0;
  }
  const sorted = lumasOf(rgb).sort();
  return { median: at(sorted, 0.5), high: at(sorted, 0.98), saturation: n ? sats / n : 0 };
}

/**
 * What makes the greys of a picture grey, in the working space: red and blue brought onto green, each by a slope and an
 * offset, since light with a cast is not off by the same in the dark and in the bright. Which of its pixels are grey is
 * not known, so the most that could be are looked for: tried from the picture as it is, from its average made grey and
 * from its brightest made white, each time the pixels near grey pulling the more the nearer they are, and the one that
 * ends with most of the picture grey is right. Nothing in it that is grey: it stays as it is.
 */
function neutral(px: Float32Array): { slope: number[]; offset: number[] } {
  const lit: number[] = [];
  for (let i = 0; i < px.length; i += 3) if (px[i + 1]! > GREYS[0] && px[i + 1]! < GREYS[1]) lit.push(i);
  if (lit.length < 30) return { slope: [1, 1, 1], offset: [0, 0, 0] };
  const mean = (of: readonly number[], c: number) => of.reduce((sum, i) => sum + px[i + 1]! - px[i + c]!, 0) / of.length;
  const bright = [...lit].sort((a, b) => px[b + 1]! - px[a + 1]!).slice(0, Math.max(10, Math.round(lit.length * 0.05)));
  let best = { slope: [1, 1, 1], offset: [0, 0, 0] }, most = 0;
  for (const start of [[0, 0, 0], [mean(lit, 0), 0, mean(lit, 2)], [mean(bright, 0), 0, mean(bright, 2)]]) {
    const slope = [1, 1, 1], offset = [...start];
    let grey = 0;
    for (let round = 0; round < 12; round++) {
      /* the pull of each, from far to near as it settles */
      const near = GREY * (round < 4 ? 2.5 : 1);
      const w = lit.map((i) => {
        const g = px[i + 1]!, r = px[i]! * slope[0]! + offset[0]! - g, b = px[i + 2]! * slope[2]! + offset[2]! - g;
        return 1 / (1 + (r * r + b * b) / (near * near)) ** 2;
      });
      grey = w.reduce((sum, v) => sum + v, 0);
      for (const c of [0, 2]) {
        let mx = 0, my = 0, xx = 0, xy = 0;
        lit.forEach((i, k) => { mx += w[k]! * px[i + c]! / grey; my += w[k]! * px[i + 1]! / grey; });
        lit.forEach((i, k) => { const x = px[i + c]! - mx; xx += w[k]! * x * x; xy += w[k]! * x * (px[i + 1]! - my); });
        slope[c] = xx / grey > 1e-3 ? clamp(xy / xx, 1 / TURN, TURN) : 1;
        offset[c] = my - mx * slope[c]!;
      }
    }
    if (grey > most * 1.1) { most = grey; best = { slope, offset }; }
  }
  if (most < lit.length * 0.04) return { slope: [1, 1, 1], offset: [0, 0, 0] };
  /* most of a cast goes, not all of it (a warm room stays a little warm), and no more than light in a room or at dusk
     is off; red and blue by the same part of the way, or what is left would be another cast */
  const far = Math.max(...[0, 2].map((c) => Math.abs(MIDGREY * best.slope[c]! + best.offset[c]! - MIDGREY)));
  const k = Math.min(MOST, far > 0 ? (CAST * STOP) / far : 1);
  return { slope: best.slope.map((v) => 1 + (v - 1) * k), offset: best.offset.map((v) => v * k) };
}

/**
 * What puts a clip's picture right by itself: `rgb` its pixels as its file has them, `into` the working space (its
 * footage's input), `out` of it to the screen; `before`: what other layers of its color make of it first.
 */
export function autoCdl(rgb: Float32Array, into: Grade, out: Grade, before: readonly Grade[] = []): Cdl {
  const working = before.reduce(through, through(rgb, into));
  const { slope, offset } = neutral(working);
  const plain = through(working, cdlOf({ slope, offset, saturation: 1 }));

  /* its middle to where a scene usually has it, some of the way, and never past what its brightest can take: solved a
     few times over, since the output's tone curve bends what a step does */
  const lift = (stops: number) => cdlOf({ slope: [1, 1, 1], offset: [stops * STOP, stops * STOP, stops * STOP], saturation: 1 });
  const shown = (stops: number) => read(through(through(plain, lift(stops)), out));
  const was = shown(0);
  const off = was.median < MIDDLES[0] || was.median > MIDDLES[1] ? Math.log2(lin(MIDDLE) / lin(was.median)) * TOWARD : 0;
  const want = lin(was.median) * 2 ** clamp(off, -LOWER, LIFT);
  let stops = 0, now = was;
  for (let i = 0; off && i < 5; i++) {
    let more = lin(now.median) > 2e-4 ? Math.log2(want / lin(now.median)) / BEND : 0;
    if (more > 0) more = Math.max(0, Math.min(more, Math.log2(lin(HEADROOM) / Math.max(1e-4, lin(now.high))) / BEND));
    if (Math.abs(more) < 0.02) break;
    stops += more;
    now = shown(stops);
  }

  /* its dark and its bright to where a picture has them, about its own middle */
  const lumas = lumasOf(through(plain, lift(stops))).sort();
  const ends = ENDS.map((v) => { const o = [0, 0, 0]; into(v, v, v, o); return o[1]!; });
  const spread = at(lumas, 0.98) - at(lumas, 0.02);
  const stretch = spread > 0.02 ? clamp((ends[1]! - ends[0]!) / spread, 1, STRETCH) : 1;
  const pivot = at(lumas, 0.5);
  const cdl: Cdl = { slope: slope.map((v) => v * stretch), offset: offset.map((v) => (v + stops * STOP) * stretch + (1 - stretch) * pivot), saturation: 1 };
  /* pale color comes back; black and white stays so */
  const { saturation } = read(through(through(working, cdlOf(cdl)), out));
  if (saturation > 0.03 && saturation < PALE) cdl.saturation = 1 + Math.min(COLOR, (PALE - saturation) * 2);
  return cdl;
}

/** Each channel's mean and spread, and how much color there is about its mean. */
function spreadOf(v: Float32Array) {
  const n = v.length / 3, mean = [0, 0, 0], sd = [0, 0, 0];
  for (let i = 0; i < v.length; i++) mean[i % 3]! += v[i]! / n;
  let color = 0;
  for (let i = 0; i < n; i++) {
    const d = [0, 1, 2].map((c) => v[3 * i + c]! - mean[c]!) as [number, number, number];
    d.forEach((x, c) => { sd[c]! += x * x / n; });
    color += ((d[0] - d[1]) ** 2 + (d[2] - d[1]) ** 2) / n;
  }
  return { mean, sd: sd.map(Math.sqrt), color: Math.sqrt(color) };
}

/**
 * What brings a picture's light and color to another's, both as pixels of the working space: each channel to the
 * other's mean and spread, then as much color as it has.
 */
export function matchCdl(mine: Float32Array, reference: Float32Array): Cdl {
  const a = spreadOf(mine), b = spreadOf(reference);
  const slope = a.sd.map((v, c) => (v > 1e-4 ? clamp(b.sd[c]! / v, 0.6, 1.7) : 1));
  const offset = a.mean.map((v, c) => b.mean[c]! - v * slope[c]!);
  const { color } = spreadOf(through(mine, cdlOf({ slope, offset, saturation: 1 })));
  const saturation = color > 1e-3 ? clamp(b.color / color, 0.6, 1.6) : 1;
  /* a saturation turns about each pixel's own luma, which leaves the means where they are only for a neutral mean */
  const luma = LUMA[0] * b.mean[0]! + LUMA[1] * b.mean[1]! + LUMA[2] * b.mean[2]!;
  return { slope, offset: offset.map((v, c) => v + (b.mean[c]! - luma) * (1 / saturation - 1)), saturation };
}

/** A picture's pixels, read by the page (small: `side` px on its long side). */
export async function readPicture(url: string, side = 200): Promise<Picture> {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  await img.decode();
  const k = Math.min(1, side / Math.max(1, img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, w, h);
  const { data } = g.getImageData(0, 0, w, h);
  const rgb = new Float32Array(w * h * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) { rgb[j] = data[i]! / 255; rgb[j + 1] = data[i + 1]! / 255; rgb[j + 2] = data[i + 2]! / 255; }
  return { w, h, rgb };
}
