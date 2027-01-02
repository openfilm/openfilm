// @ts-check
/**
 * Pure display-domain video scopes (histogram, luma waveform, RGB parade, BT.709 vectorscope).
 *
 * Works identically in Node and in browsers (pure ESM, no Node-only imports, no DOM dependencies).
 *
 * BT.709 vectorscope coordinate convention (strictly aligned with `computeColorMetrics` 123° skin line):
 *   Y  = 0.2126 * r + 0.7152 * g + 0.0722 * b
 *   Cb = (b - Y) / (2 * (1 - 0.0722))  ≈ (b - Y) * 0.5389
 *   Cr = (r - Y) / (2 * (1 - 0.2126))  ≈ (r - Y) * 0.6350
 *   Plane axes: horizontal x = Cb, vertical y = Cr (mathematical +y / +Cr points upward).
 *   Angle: angleDeg = atan2(Cr, Cb) normalized into [0, 360) degrees, placing typical skin tones
 *   such as RGB(200, 140, 110) right along the 123° skin line (`SKIN_LINE_DEG`).
 */

/** Standard BT.709 vectorscope skin-tone indicator line angle in degrees (atan2(Cr, Cb)). */
export const SKIN_LINE_DEG = 123;

const KR = 0.2126;
const KG = 0.7152;
const KB = 0.0722;
const CB_SCALE = 1 / (2 * (1 - KB));
const CR_SCALE = 1 / (2 * (1 - KR));

const MAX_FULL_PIXELS = 65536;
const TARGET_SAMPLED_PIXELS = 40000;

/**
 * Six standard SMPTE/BT.709 color bar primaries/secondaries at unit amplitude.
 * @type {readonly [string, number, number, number][]}
 */
const BAR_DEFS = [
  ['yellow', 1, 1, 0],
  ['cyan', 0, 1, 1],
  ['green', 0, 1, 0],
  ['magenta', 1, 0, 1],
  ['red', 1, 0, 0],
  ['blue', 0, 0, 1],
];

/**
 * @typedef {{ x: number, y: number, angleDeg: number }} VectorscopeUv
 * @typedef {{ name: string, x: number, y: number }} VectorscopeBarTarget
 * @typedef {{ t100: VectorscopeBarTarget[], t75: VectorscopeBarTarget[], norm: number }} Bt709BarTargets
 * @typedef {{
 *   width: number,
 *   height: number,
 *   sampledCount: number,
 *   luma256: number[],
 *   histR: number[],
 *   histG: number[],
 *   histB: number[],
 *   waveform: { cols: number, rows: number, cells: number[] },
 *   parade: { cols: number, rows: number, r: number[], g: number[], b: number[] },
 *   vectorscope: { size: number, cells: number[] },
 *   vecNorm: number,
 * }} ScopeResult
 */

/**
 * Converts display RGB (0..1 float; out-of-range values allowed) to BT.709 vectorscope
 * coordinates and angle.
 *
 * Horizontal axis `x = Cb = (b - Y) / (2 * (1 - 0.0722))`, vertical axis
 * `y = Cr = (r - Y) / (2 * (1 - 0.2126))`, and `angleDeg = atan2(Cr, Cb)` in `[0, 360)`.
 * This matches the 123° skin-line definition in `computeColorMetrics`.
 *
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @returns {VectorscopeUv}
 */
export function bt709VectorscopeUv(r, g, b) {
  const luma = KR * r + KG * g + KB * b;
  const cb = (b - luma) * CB_SCALE;
  const cr = (r - luma) * CR_SCALE;
  const rawDeg = (Math.atan2(cr, cb) * 180) / Math.PI;
  const angleDeg = ((rawDeg % 360) + 360) % 360;
  return {
    x: Object.is(cb, -0) ? 0 : cb,
    y: Object.is(cr, -0) ? 0 : cr,
    angleDeg: Object.is(angleDeg, -0) ? 0 : angleDeg,
  };
}

/**
 * Internal shared calculation for BT.709 bar targets and their common radial normalization factor.
 * @returns {Bt709BarTargets}
 */
function computeBarTargetsInternal() {
  const raw100 = BAR_DEFS.map(([name, r, g, b]) => {
    const uv = bt709VectorscopeUv(r, g, b);
    return { name, x: uv.x, y: uv.y };
  });
  let norm = 0;
  for (let i = 0; i < raw100.length; i++) {
    const radius = Math.hypot(raw100[i].x, raw100[i].y);
    if (radius > norm) norm = radius;
  }
  const t100 = raw100.map((p) => ({
    name: p.name,
    x: p.x / norm,
    y: p.y / norm,
  }));
  const t75 = BAR_DEFS.map(([name, r, g, b]) => {
    const uv = bt709VectorscopeUv(r * 0.75, g * 0.75, b * 0.75);
    return {
      name,
      x: uv.x / norm,
      y: uv.y / norm,
    };
  });
  return { t100, t75, norm };
}

const SHARED_BAR_NORM = computeBarTargetsInternal().norm;

/**
 * Returns normalized BT.709 vectorscope color-bar target positions for 100% and 75% bars
 * (yellow, cyan, green, magenta, red, blue), normalized by the maximum radius among the
 * six 100% targets so all 100% targets lie within the unit circle and 75% targets sit at
 * exactly 0.75× the radius of their 100% counterparts.
 *
 * @returns {Bt709BarTargets}
 */
export function bt709BarTargets() {
  return computeBarTargetsInternal();
}

/**
 * @param {number} v
 * @param {number} lo
 * @param {number} hi
 */
function clampInt(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

/**
 * Computes display-domain histogram, luma waveform, RGB parade, and BT.709 vectorscope
 * grids in a single pass over an 8-bit RGB or RGBA pixel buffer.
 *
 * Row convention for `waveform` and `parade`:
 *   rows are indexed top-to-bottom (`0` at top = high code value 255 / 100%,
 *   `rows - 1` at bottom = low code value 0 / 0%), so `cells[row * cols + col]`
 *   can be painted directly top-down onto a 2D canvas.
 *
 * Vectorscope grid convention:
 *   columns map normalized `Cb / vecNorm` in `[-1, 1]` left-to-right (`0..vecSize-1`);
 *   rows map normalized `Cr / vecNorm` in `[-1, 1]` with mathematical `+Cr` upward
 *   (`row = 0` at top for `+1`, `row = vecSize - 1` at bottom for `-1`).
 *
 * @param {ArrayLike<number>} data Pixel bytes in RGB (`channels = 3`) or RGBA (`channels = 4`) order, 0..255.
 * @param {number} width Positive integer image width in pixels.
 * @param {number} height Positive integer image height in pixels.
 * @param {{ channels?: 3 | 4, cols?: number, rows?: number, vecSize?: number }} [options]
 * @returns {ScopeResult}
 */
export function computeScopes(
  data,
  width,
  height,
  { channels = 4, cols = 96, rows = 64, vecSize = 64 } = {},
) {
  if (!Number.isInteger(width) || width <= 0) {
    throw new Error(`computeScopes: width must be a positive integer, got ${width}`);
  }
  if (!Number.isInteger(height) || height <= 0) {
    throw new Error(`computeScopes: height must be a positive integer, got ${height}`);
  }
  if (channels !== 3 && channels !== 4) {
    throw new Error(`computeScopes: channels must be 3 or 4, got ${channels}`);
  }
  if (!Number.isInteger(cols) || cols <= 0) {
    throw new Error(`computeScopes: cols must be a positive integer, got ${cols}`);
  }
  if (!Number.isInteger(rows) || rows <= 0) {
    throw new Error(`computeScopes: rows must be a positive integer, got ${rows}`);
  }
  if (!Number.isInteger(vecSize) || vecSize <= 0) {
    throw new Error(`computeScopes: vecSize must be a positive integer, got ${vecSize}`);
  }
  const totalPixels = width * height;
  const needed = totalPixels * channels;
  if (!data || typeof data.length !== 'number' || data.length < needed) {
    throw new Error(`computeScopes: data length ${data?.length ?? 0} is smaller than required ${needed}`);
  }

  /** @type {number[]} */
  const luma256 = new Array(256).fill(0);
  /** @type {number[]} */
  const histR = new Array(256).fill(0);
  /** @type {number[]} */
  const histG = new Array(256).fill(0);
  /** @type {number[]} */
  const histB = new Array(256).fill(0);

  const gridLen = cols * rows;
  /** @type {number[]} */
  const wfCells = new Array(gridLen).fill(0);
  /** @type {number[]} */
  const paradeR = new Array(gridLen).fill(0);
  /** @type {number[]} */
  const paradeG = new Array(gridLen).fill(0);
  /** @type {number[]} */
  const paradeB = new Array(gridLen).fill(0);

  /** @type {number[]} */
  const vecCells = new Array(vecSize * vecSize).fill(0);

  const norm = SHARED_BAR_NORM;
  const invNorm = 1 / norm;
  const inv255 = 1 / 255;
  const vecMaxIdx = vecSize - 1;

  // Uniform 2D sampling: full scan up to 65,536 pixels; downsample to ~40,000 pixels when larger.
  let sampleW = width;
  let sampleH = height;
  const downsample = totalPixels > MAX_FULL_PIXELS;
  if (downsample) {
    const scale = Math.sqrt(TARGET_SAMPLED_PIXELS / totalPixels);
    sampleW = Math.min(width, Math.max(1, Math.round(width * scale)));
    sampleH = Math.min(height, Math.max(1, Math.round(height * scale)));
  }

  let sampledCount = 0;

  for (let sy = 0; sy < sampleH; sy++) {
    const py = downsample
      ? Math.min(height - 1, Math.floor(((sy + 0.5) * height) / sampleH))
      : sy;
    const rowBase = py * width;
    for (let sx = 0; sx < sampleW; sx++) {
      const px = downsample
        ? Math.min(width - 1, Math.floor(((sx + 0.5) * width) / sampleW))
        : sx;
      const off = (rowBase + px) * channels;
      const r = data[off];
      const g = data[off + 1];
      const b = data[off + 2];

      const y = KR * r + KG * g + KB * b;

      luma256[clampInt(Math.round(y), 0, 255)]++;
      histR[clampInt(Math.round(r), 0, 255)]++;
      histG[clampInt(Math.round(g), 0, 255)]++;
      histB[clampInt(Math.round(b), 0, 255)]++;

      const col = Math.min(cols - 1, Math.floor((px / width) * cols));
      const wfRow = clampInt(Math.floor((1 - y * inv255) * rows), 0, rows - 1);
      const rRow = clampInt(Math.floor((1 - r * inv255) * rows), 0, rows - 1);
      const gRow = clampInt(Math.floor((1 - g * inv255) * rows), 0, rows - 1);
      const bRow = clampInt(Math.floor((1 - b * inv255) * rows), 0, rows - 1);

      wfCells[wfRow * cols + col]++;
      paradeR[rRow * cols + col]++;
      paradeG[gRow * cols + col]++;
      paradeB[bRow * cols + col]++;

      const rn = r * inv255;
      const bn = b * inv255;
      const yn = y * inv255;
      const cb = (bn - yn) * CB_SCALE;
      const cr = (rn - yn) * CR_SCALE;

      const nx = cb * invNorm;
      const ny = cr * invNorm;
      const vCol = clampInt(Math.round((nx * 0.5 + 0.5) * vecMaxIdx), 0, vecMaxIdx);
      const vRow = clampInt(Math.round((0.5 - ny * 0.5) * vecMaxIdx), 0, vecMaxIdx);
      vecCells[vRow * vecSize + vCol]++;

      sampledCount++;
    }
  }

  return {
    width,
    height,
    sampledCount,
    luma256,
    histR,
    histG,
    histB,
    waveform: { cols, rows, cells: wfCells },
    parade: { cols, rows, r: paradeR, g: paradeG, b: paradeB },
    vectorscope: { size: vecSize, cells: vecCells },
    vecNorm: norm,
  };
}
