/**
 * What a picture's scopes say of it: how much of it is how light in each column (the waveform), the same of its red, its
 * green and its blue side by side (the parade), which way its colors lean and how far (the vectorscope), and how much of
 * it there is at each level (the histogram). Counted here from the small picture the film's page gives; drawn by
 * components/ColorScopes.
 */
export const SCOPES = ['waveform', 'parade', 'vector', 'histogram'] as const;
export type ScopeKind = typeof SCOPES[number];

/** A picture's pixels, RGBA. */
export interface ScopePicture { w: number; h: number; data: Uint8ClampedArray }
/** A trace to be laid over a scope's lines: RGBA, its top row the lightest. */
export interface Trace { w: number; h: number; data: Uint8ClampedArray<ArrayBuffer> }

/** The light of a color, and how far it leans to blue and to red (BT.709), -0.5 to 0.5 of the range `r`, `g` and `b` are in. */
export const lumaOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
export const leanOf = (r: number, g: number, b: number): [number, number] => { const y = lumaOf(r, g, b); return [(b - y) / 1.8556, (r - y) / 1.5748]; };

const LEVELS = 256;
/** A pixel this clear is no part of the picture: what a cutout took away. */
const CLEAR = 8;
/** The least a trace shows of a single pixel, and how soon more of them are as bright as it gets. */
const FAINT = 0.16;
const lit = (share: number, gain: number) => (share ? Math.max(FAINT, 1 - Math.exp(-share * gain)) : 0);

/** The colors the parade's three traces are drawn in, the light's own among them. */
const INKS: readonly (readonly [number, number, number])[] = [[255, 92, 82], [84, 224, 124], [98, 146, 255]];
const LIGHT = [226, 230, 226] as const;

/** How many pixels of each column of the picture have each level: a list a trace, `w` columns of 256 levels, the lowest first. */
export function levelsOf(p: ScopePicture, parade = false): { w: number; traces: Uint32Array[] } {
  const w = parade ? Math.max(1, Math.round(p.w / 3)) : p.w, traces = Array.from({ length: parade ? 3 : 1 }, () => new Uint32Array(w * LEVELS));
  for (let y = 0, i = 0; y < p.h; y++) for (let x = 0; x < p.w; x++, i += 4) {
    if (p.data[i + 3]! < CLEAR) continue;
    const at = Math.floor((x * w) / p.w), r = p.data[i]!, g = p.data[i + 1]!, b = p.data[i + 2]!;
    if (parade) { traces[0]![at + w * r]!++; traces[1]![at + w * g]!++; traces[2]![at + w * b]!++; } else traces[0]![at + w * Math.round(lumaOf(r, g, b))]!++;
  }
  return { w, traces };
}

/**
 * The waveform, or the parade (red, green and blue from left to right), as it is drawn: in `rows`, no more than it has
 * room for on screen, where a level drawn smaller could fall between two of them and not be seen.
 */
export function waveOf(p: ScopePicture, parade = false, rows = LEVELS): Trace {
  const h = Math.max(2, Math.min(LEVELS, Math.round(rows)));
  const { w, traces } = levelsOf(p, parade), across = w * traces.length, data = new Uint8ClampedArray(across * h * 4), column = (p.w * p.h) / w;
  traces.forEach((counts, t) => {
    const [r, g, b] = parade ? INKS[t]! : LIGHT, here = new Uint32Array(w * h);
    counts.forEach((n, at) => { if (n) here[(at % w) + w * Math.round((Math.floor(at / w) * (h - 1)) / (LEVELS - 1))]! += n; });
    here.forEach((n, at) => {
      if (!n) return;
      const i = 4 * ((at % w) + w * t + across * (h - 1 - Math.floor(at / w)));
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255 * lit(n / column, 40);
    });
  });
  return { w: across, h, data };
}

/** The vectorscope as it is drawn, the picture's grays in its middle: more blue to the right, more red upward, each color in its own; `side`, how many rows and columns, as waveOf's. */
export function vectorOf(p: ScopePicture, side = LEVELS): Trace {
  const s = Math.max(2, Math.min(LEVELS, Math.round(side))), counts = new Uint32Array(s * s), data = new Uint8ClampedArray(s * s * 4);
  const cell = (v: number) => Math.min(s - 1, Math.max(0, Math.round((v / 255 + 0.5) * (s - 1))));
  for (let i = 0; i < p.data.length; i += 4) {
    if (p.data[i + 3]! < CLEAR) continue;
    const [blue, red] = leanOf(p.data[i]!, p.data[i + 1]!, p.data[i + 2]!);
    counts[cell(blue) + s * cell(-red)]!++;
  }
  const all = p.w * p.h;
  counts.forEach((n, at) => {
    if (!n) return;
    /* the color that leans so, at one lightness all round */
    const cb = (at % s) / (s - 1) - 0.5, cr = 0.5 - Math.floor(at / s) / (s - 1), y = 0.62, r = y + 1.5748 * cr, b = y + 1.8556 * cb;
    data[4 * at] = 255 * r; data[4 * at + 1] = (255 * (y - 0.2126 * r - 0.0722 * b)) / 0.7152; data[4 * at + 2] = 255 * b;
    data[4 * at + 3] = 255 * lit(n / all, 20_000);
  });
  return { w: s, h: s, data };
}

/** How much of the picture there is at each of 256 levels, of its red, its green, its blue and its light: 0 to 1, black and white themselves not measured by (a film's bars would leave nothing of the rest). */
export function histogramOf(p: ScopePicture): number[][] {
  const counts = Array.from({ length: 4 }, () => new Uint32Array(LEVELS));
  for (let i = 0; i < p.data.length; i += 4) {
    if (p.data[i + 3]! < CLEAR) continue;
    const r = p.data[i]!, g = p.data[i + 1]!, b = p.data[i + 2]!;
    counts[0]![r]!++; counts[1]![g]!++; counts[2]![b]!++; counts[3]![Math.round(lumaOf(r, g, b))]!++;
  }
  let most = 0;
  for (const of of counts) for (let level = 2; level < LEVELS - 2; level++) most = Math.max(most, of[level]!);
  if (!most) for (const of of counts) for (const n of of) most = Math.max(most, n);
  return counts.map((of) => Array.from(of, (n) => (most ? Math.min(1, Math.sqrt(n / most)) : 0)));
}
