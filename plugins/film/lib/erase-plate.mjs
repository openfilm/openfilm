// All masks belong to source frames. A single background in the first frame's
// coordinates avoids generating a different texture on every frame of a shot.
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { setImmediate as yieldFrame } from 'node:timers/promises';

const clamp = (n, max) => Math.max(0, Math.min(max - 1, n));
const luma = (rgba, i) => (rgba[i] + 2 * rgba[i + 1] + rgba[i + 2]) >> 2;

// A small translation only. Compare unmasked points against a fixed reference
// rather than accumulating round-off from pairwise transforms.
export function translation(ref, frame, w, h, previous) {
  const stride = Math.max(2, Math.floor(Math.sqrt(w * h / 1800)));
  const limitX = Math.floor(w / 4), limitY = Math.floor(h / 4);
  let best = Infinity, x = 0, y = 0;
  const consider = (dx, dy) => {
    if (Math.abs(dx) > limitX || Math.abs(dy) > limitY) return;
    let sum = 0, n = 0;
    for (let j = stride; j < h; j += stride) {
      if (j + dy < 0 || j + dy >= h) continue;
      for (let i = stride; i < w; i += stride) {
        if (i + dx < 0 || i + dx >= w) continue;
        const a = (j * w + i) * 4, b = a + (dy * w + dx) * 4;
        if (frame[a + 3] || ref[b + 3]) continue;
        sum += Math.min(90, Math.abs(luma(frame, a) - luma(ref, b)));
        n++;
      }
    }
    if (n < w * h / (stride * stride) * .15) return;
    const cost = sum / n + .06 * (Math.abs(dx - previous.x) + Math.abs(dy - previous.y));
    if (cost < best) { best = cost; x = dx; y = dy; }
  };
  consider(0, 0);
  if (best > 1.5) {
    for (let j = -12; j <= 12; j += 3) for (let i = -12; i <= 12; i += 3) consider(previous.x + i, previous.y + j);
    const u = x, v = y;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) consider(u + i, v + j);
  }
  if (best > 28) throw new Error('eraseMotion');
  return { x, y };
}

// Touch up the matte after the automatic edge expansion. A protected region
// must remain clear of that expansion. Never paint on the stored SAM masks.
function corrections(strokes, count, w, h) {
  const byFrame = new Map();
  const invalid = () => { throw new Error('Invalid mask correction.'); };
  if (!Array.isArray(strokes) || strokes.length > 256) invalid();
  let pointsLeft = 8192;
  for (const stroke of strokes) {
    const { frame, keep, radius, points, all = false } = stroke ?? {};
    if (!Number.isInteger(frame) || frame < 0 || frame >= count || typeof keep !== 'boolean' ||
        typeof all !== 'boolean' || !Number.isFinite(radius) || radius < .005 || radius > .15 ||
        !Array.isArray(points) || !points.length || (pointsLeft -= points.length) < 0 ||
        !points.every(p => Array.isArray(p) && p.length === 2 && p.every(n => Number.isFinite(n) && n >= 0 && n <= 1))) invalid();
    const index = all ? -1 : frame;
    if (!byFrame.has(index)) byFrame.set(index, []);
    byFrame.get(index).push(stroke);
  }
  let work = 0;
  function paint(frame, rgba) {
    for (const { points, radius, keep } of byFrame.get(frame) ?? []) {
      const r = Math.max(1, radius * Math.min(w, h));
      let x = points[0][0] * w, y = points[0][1] * h;
      for (const [u, v] of points) {
        const dx = u * w - x, dy = v * h - y;
        const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (.4 * r)));
        // Bound CPU work even for long zigzags with a large brush.
        work += steps * (2 * r + 3) ** 2;
        if (work > 100_000_000) invalid();
        for (let s = 1; s <= steps; s++) {
          const cx = x + dx * s / steps, cy = y + dy * s / steps;
          for (let j = Math.max(0, Math.floor(cy - r)); j < Math.min(h, cy + r); j++) {
            for (let i = Math.max(0, Math.floor(cx - r)); i < Math.min(w, cx + r); i++) {
              const distance = Math.sqrt((i + .5 - cx) ** 2 + (j + .5 - cy) ** 2);
              const opacity = Math.round(255 * Math.max(0, Math.min(1, r + .5 - distance)));
              const k = (j * w + i) * 4 + 3;
              rgba[k] = keep ? Math.min(rgba[k], 255 - opacity) : Math.max(rgba[k], opacity);
            }
          }
        }
        x += dx; y += dy;
      }
    }
  }
  if (!byFrame.has(-1)) return paint;
  // The same fixed strokes apply to every frame. Their min and max operations
  // reduce to one clamp per pixel. Per-frame refinements are always applied last.
  const low = Buffer.alloc(w * h * 4), high = Buffer.alloc(low.length, 255);
  paint(-1, low);
  paint(-1, high);
  return (frame, rgba) => {
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = Math.max(low[i], Math.min(high[i], rgba[i]));
    paint(frame, rgba);
  };
}

// Keep just compressed mattes and a bounded number of reference frames, even
// when a project uses a high frame rate. The original video is streamed again at export.
export function collectPlate(w, h, count, { reference, strokes = [] } = {}) {
  const samples = [], masks = [];
  const correct = corrections(strokes, count, w, h);
  const selected = new Set(Array.from({ length: 13 }, (_, i) => Math.round(i * (count - 1) / 12)));
  if (reference !== undefined) {
    if (!Number.isInteger(reference) || reference < 0 || reference >= count) throw new Error('Invalid reference frame.');
    selected.add(reference);
  }
  let previous = { x: 0, y: 0 };
  let bytes = 0;
  function add(frame) {
    correct(masks.length, frame);
    const shift = masks.length ? translation(samples[0].frame, frame, w, h, previous) : previous;
    previous = shift;
    const alpha = Buffer.allocUnsafe(w * h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = frame[i * 4 + 3];
    const packed = deflateRawSync(alpha, { level: 1 });
    bytes += packed.length;
    if (bytes > 48 * 1024 * 1024) throw new Error('eraseMotion');
    if (selected.has(masks.length)) samples.push({ ...shift, frame, index: masks.length });
    masks.push({ ...shift, packed });
  }
  async function finish(signal, inpaint) {
    if (masks.length !== count) throw new Error('Incomplete video or selection.');
    const left = Math.min(...masks.map(m => m.x)), top = Math.min(...masks.map(m => m.y));
    const width = w + Math.max(...masks.map(m => m.x)) - left;
    const height = h + Math.max(...masks.map(m => m.y)) - top;
    const need = new Uint8Array(width * height);
    const alphaOf = m => inflateRawSync(m.packed, { maxOutputLength: w * h });
    let any = false;
    for (const m of masks) {
      signal.throwIfAborted();
      const a = alphaOf(m);
      for (let y = 0; y < h; y++) {
        let k = (y + m.y - top) * width + m.x - left;
        for (let x = 0; x < w; x++, k++) if (a[y * w + x]) { need[k] = 1; any = true; }
      }
      await yieldFrame();
    }
    if (!any) throw new Error('eraseEmpty');
    // Alignment used frame zero. Only reorder the donors once registration is complete.
    if (reference !== undefined) samples.unshift(...samples.splice(samples.findIndex(s => s.index === reference), 1));

    // Choose a real donor pixel near the temporal median. Keeping its RGB
    // components together avoids inventing colors across moving edges.
    const colors = Buffer.alloc(width * height * 3);
    const hole = new Uint8Array(width * height);
    const sorted = new Uint32Array(samples.length);
    for (let y = 0; y < height; y++) {
      if (!(y % 24)) { await yieldFrame(); signal.throwIfAborted(); }
      for (let x = 0; x < width; x++) {
        const k = y * width + x;
        let n = 0;
        for (const sample of samples) {
          const u = x + left - sample.x, v = y + top - sample.y;
          if (u < 0 || u >= w || v < 0 || v >= h) continue;
          const p = (v * w + u) * 4, f = sample.frame;
          if (f[p + 3]) continue;
          const packed = ((luma(f, p) << 24) | (f[p] << 16) | (f[p + 1] << 8) | f[p + 2]) >>> 0;
          let i = n++;
          while (i && sorted[i - 1] > packed) { sorted[i] = sorted[i - 1]; i--; }
          sorted[i] = packed;
          if (!need[k] || sample.index === reference) break;
        }
        if (!n) { if (need[k]) hole[k] = 255; continue; }
        const value = sorted[n >> 1];
        colors[k * 3] = value >>> 16;
        colors[k * 3 + 1] = value >>> 8;
        colors[k * 3 + 2] = value;
      }
    }
    if (hole.includes(255)) await fillHoles(colors, hole, width, height, inpaint);
    return function overlay(index) {
      const m = masks[index], alpha = alphaOf(m);
      const rgba = Buffer.allocUnsafe(w * h * 4);
      for (let y = 0; y < h; y++) {
        let src = ((y + m.y - top) * width + m.x - left) * 3;
        let dst = y * w * 4;
        for (let x = 0; x < w; x++, src += 3, dst += 4) {
          rgba[dst] = colors[src];
          rgba[dst + 1] = colors[src + 1];
          rgba[dst + 2] = colors[src + 2];
          rgba[dst + 3] = alpha[dst >> 2];
        }
      }
      return rgba;
    };
  }
  return { add, finish };
}

// LaMa sees a square around the persistent hole with surrounding context.
// Reduce a binary mask by union so that a thin hole cannot vanish on resize.
async function fillHoles(colors, hole, w, h, inpaint) {
  let l = w, r = 0, t = h, b = 0;
  for (let i = 0; i < hole.length; i++) if (hole[i]) {
    const x = i % w, y = Math.floor(i / w);
    l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y);
  }
  const span = Math.max(r - l + 1, b - t + 1);
  const size = Math.max(128, Math.min(span * 2, Math.max(w, h)));
  const start = (center, length) => Math.max(Math.min(0, length - size), Math.min(Math.max(0, length - size), Math.round(center - size / 2)));
  const x0 = start((l + r + 1) / 2, w), y0 = start((t + b + 1) / 2, h);
  const rgb = new Uint8Array(512 * 512 * 3), mask = new Uint8Array(512 * 512);
  const source = (u, offset, limit) => clamp(offset + Math.floor((u + .5) * size / 512), limit);
  const target = (x, y) => Math.floor((y - y0 + .5) * 512 / size) * 512 + Math.floor((x - x0 + .5) * 512 / size);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
    const i = source(y, y0, h) * w + source(x, x0, w), j = y * 512 + x;
    mask[j] = hole[i];
    for (let c = 0; c < 3; c++) rgb[j * 3 + c] = colors[i * 3 + c];
  }
  for (let y = t; y <= b; y++) for (let x = l; x <= r; x++) if (hole[y * w + x]) mask[target(x, y)] = 255;
  if (!mask.includes(0)) throw new Error('eraseEmpty');
  const out = await inpaint(rgb, mask);
  for (let y = t; y <= b; y++) for (let x = l; x <= r; x++) if (hole[y * w + x]) {
    // Interpolate at pixel centers, especially when a tall object spans nearly
    // the entire crop. Nearest-neighbor enlargement leaves square steps.
    const u = Math.max(0, Math.min(511, (x - x0 + .5) * 512 / size - .5));
    const v = Math.max(0, Math.min(511, (y - y0 + .5) * 512 / size - .5));
    const a = Math.floor(u), b0 = Math.floor(v), dx = u - a, dy = v - b0;
    const k = (b0 * 512 + a) * 3, right = a < 511 ? 3 : 0, down = b0 < 511 ? 512 * 3 : 0;
    for (let c = 0; c < 3; c++) {
      const top = out[k + c] * (1 - dx) + out[k + c + right] * dx;
      const bottom = out[k + c + down] * (1 - dx) + out[k + c + down + right] * dx;
      colors[(y * w + x) * 3 + c] = Math.round(top * (1 - dy) + bottom * dy);
    }
  }
}
