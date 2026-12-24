/**
 * A line around what a cutout keeps (`--of-cutout-outline`): solid, dashed, or a glow. It is made from the finished
 * picture's own transparency, so it follows a person, an object, a tracked subject and a color key alike, softened or
 * grown edge included. The silhouette is measured on a small copy of the picture, the same size whatever the picture's
 * own, and the line is drawn over the full picture as a path: a preview and an export at 4K show the same line, sharp.
 */

/** The long side of the copy the silhouette is measured on: while a film plays, and otherwise. */
const MEASURED = { draft: 320, full: 512 };
/** The widest line, and the farthest it stands from the subject, as parts of the picture's shorter side. */
export const OUTLINE_WIDTH = 0.05;
/** Specks and pinholes of a matte get no line of their own: anything smaller than this part of the picture. */
const SPECK = 0.0006;
const FAR = 1e10;

let small, sheet, soft;
const canvas = (kept, w, h) => {
  kept ??= new OffscreenCanvas(w, h);
  if (kept.width !== w || kept.height !== h) { kept.width = w; kept.height = h; }
  return kept;
};

/** The picture's transparency at `w` × `h`, 0 to 1, a pixel's softness around it so that no line shows the steps. */
function silhouette(bitmap, w, h) {
  small = canvas(small, w, h);
  const ctx = small.getContext('2d', { willReadFrequently: false });
  ctx.globalCompositeOperation = 'copy';
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(bitmap, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  let from = new Float32Array(w * h), to = new Float32Array(w * h);
  for (let i = 0; i < from.length; i++) from[i] = data[i * 4 + 3] / 255;
  for (const [step, size, stride, lines] of [[1, w, w, h], [w, h, 1, w]]) {
    for (let line = 0; line < lines; line++) {
      const at = line * stride, end = at + (size - 1) * step;
      for (let i = at; ; i += step) {
        to[i] = (from[i === at ? i : i - step] + 2 * from[i] + from[i === end ? i : i + step]) / 4;
        if (i === end) break;
      }
    }
    [from, to] = [to, from];
  }
  return from;
}

/** Specks out of the silhouette and pinholes in it filled, each found as what touches side by side. */
function tidy(alpha, w, h) {
  const least = SPECK * w * h, seen = new Uint8Array(w * h), stack = new Int32Array(w * h);
  for (let start = 0; start < alpha.length; start++) {
    if (seen[start]) continue;
    const inside = alpha[start] >= 0.5;
    let top = 0, count = 0;
    stack[top++] = start;
    seen[start] = 1;
    /* what is found stays at the bottom of the stack: a speck is changed without being looked for again */
    while (count < top) {
      const i = stack[count++], x = i % w;
      if (x > 0 && !seen[i - 1] && alpha[i - 1] >= 0.5 === inside) { seen[i - 1] = 1; stack[top++] = i - 1; }
      if (x < w - 1 && !seen[i + 1] && alpha[i + 1] >= 0.5 === inside) { seen[i + 1] = 1; stack[top++] = i + 1; }
      if (i >= w && !seen[i - w] && alpha[i - w] >= 0.5 === inside) { seen[i - w] = 1; stack[top++] = i - w; }
      if (i < alpha.length - w && !seen[i + w] && alpha[i + w] >= 0.5 === inside) { seen[i + w] = 1; stack[top++] = i + w; }
    }
    if (top < least) for (let k = 0; k < top; k++) alpha[stack[k]] = inside ? 0 : 1;
  }
}

/**
 * How far each point is from the silhouette, in its pixels, 0 inside. `pad` more on every side, where what the picture
 * cuts off goes on as it is at the edge: no line runs along the edge of the picture.
 */
function distances(alpha, w, h, pad) {
  const fw = w + 2 * pad, fh = h + 2 * pad, field = new Float32Array(fw * fh);
  for (let y = 0; y < fh; y++) {
    const sy = Math.min(h - 1, Math.max(0, y - pad));
    for (let x = 0; x < fw; x++) {
      const sx = Math.min(w - 1, Math.max(0, x - pad)), i = sy * w + sx, a = alpha[i];
      if (a >= 0.5) continue;
      /* next to the edge: how far it is from this pixel's middle, from how fast the transparency falls there */
      const gx = (alpha[sx < w - 1 ? i + 1 : i] - alpha[sx > 0 ? i - 1 : i]) / 2;
      const gy = (alpha[sy < h - 1 ? i + w : i] - alpha[sy > 0 ? i - w : i]) / 2;
      const fall = Math.hypot(gx, gy), near = (0.5 - a) / Math.max(fall, 0.05);
      field[y * fw + x] = fall > 0.05 && near < 1 ? near * near : FAR;
    }
  }
  /* the squared distance along columns, then rows: the lower envelope of the parabolas over each line */
  const n = Math.max(fw, fh), f = new Float32Array(n), at = new Int32Array(n), z = new Float32Array(n + 1);
  const pass = (offset, step, size) => {
    let any = false;
    for (let q = 0; q < size; q++) { f[q] = field[offset + q * step]; if (f[q] < FAR) any = true; }
    if (!any) return;
    let k = 0;
    at[0] = 0; z[0] = -FAR; z[1] = FAR;
    for (let q = 1; q < size; q++) {
      let s;
      do { const v = at[k]; s = (f[q] - f[v] + q * q - v * v) / (2 * (q - v)); } while (s <= z[k] && --k >= 0);
      k++;
      at[k] = q; z[k] = s; z[k + 1] = FAR;
    }
    for (let q = 0, m = 0; q < size; q++) {
      while (z[m + 1] < q) m++;
      field[offset + q * step] = f[at[m]] + (q - at[m]) * (q - at[m]);
    }
  };
  for (let x = 0; x < fw; x++) pass(x, fw, fh);
  for (let y = 0; y < fh; y++) pass(y * fw, 1, fw);
  for (let i = 0; i < field.length; i++) field[i] = Math.sqrt(field[i]);
  return { field, w: fw, h: fh };
}

/**
 * The closed lines where a field of values passes `level`, the lower side on their left, each a list of x, y in its
 * pixels (their middles at .5). The outermost ring counts as above it, so every line closes.
 */
export function contours({ field, w, h }, level) {
  const next = new Int32Array(2 * w * h).fill(-1), starts = [];
  const value = (x, y) => (x === 0 || y === 0 || x === w - 1 || y === h - 1 ? Math.max(level + 1, field[y * w + x]) : field[y * w + x]);
  const flat = (x, y) => y * w + x, down = (x, y) => w * h + y * w + x;
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      const edge = x === 0 || y === 0 || x === w - 2 || y === h - 2;
      const a = (edge ? value(x, y) : field[i]) < level, b = (edge ? value(x + 1, y) : field[i + 1]) < level;
      const c = (edge ? value(x + 1, y + 1) : field[i + w + 1]) < level, d = (edge ? value(x, y + 1) : field[i + w]) < level;
      if (a === b && b === c && c === d) continue;
      const top = flat(x, y), bottom = flat(x, y + 1), left = down(x, y), right = down(x + 1, y);
      const link = (from, to) => { next[from] = to; starts.push(from); };
      const middle = a === c && b === d ? (value(x, y) + value(x + 1, y) + value(x, y + 1) + value(x + 1, y + 1)) / 4 < level : false;
      if (a && !b && !c && !d) link(left, top);
      else if (!a && b && !c && !d) link(top, right);
      else if (!a && !b && c && !d) link(right, bottom);
      else if (!a && !b && !c && d) link(bottom, left);
      else if (a && b && !c && !d) link(left, right);
      else if (!a && b && c && !d) link(top, bottom);
      else if (!a && !b && c && d) link(right, left);
      else if (a && !b && !c && d) link(bottom, top);
      else if (!a && b && c && d) link(top, left);
      else if (a && !b && c && d) link(right, top);
      else if (a && b && !c && d) link(bottom, right);
      else if (a && b && c && !d) link(left, bottom);
      else if (a && c) { if (middle) { link(right, top); link(left, bottom); } else { link(left, top); link(right, bottom); } }
      else if (middle) { link(top, left); link(bottom, right); } else { link(top, right); link(bottom, left); }
    }
  }
  const lines = [];
  for (const start of starts) {
    if (next[start] < 0) continue;
    const line = [];
    for (let e = start; next[e] >= 0;) {
      const flatEdge = e < w * h, i = flatEdge ? e : e - w * h, x = i % w, y = (i - x) / w;
      const p = value(x, y), q = flatEdge ? value(x + 1, y) : value(x, y + 1);
      const k = Math.min(1, Math.max(0, (level - p) / (q - p || 1)));
      line.push(x + 0.5 + (flatEdge ? k : 0), y + 0.5 + (flatEdge ? 0 : k));
      const to = next[e];
      next[e] = -1;
      e = to;
    }
    if (line.length >= 6) lines.push(line);
  }
  return lines;
}

/** A closed line without the steps of the pixels it was found on. The farther it stands from the subject, the rounder:
 *  close to it, a fingertip must not come through the line. */
function rounded(line, away) {
  const n = line.length / 2;
  let from = Float32Array.from(line), to = new Float32Array(line.length);
  for (let pass = Math.min(12, Math.max(1, Math.round(away * 1.4))); pass > 0; pass--) {
    for (let i = 0; i < n; i++) {
      const a = (i ? i - 1 : n - 1) * 2, b = i * 2, c = (i + 1 < n ? i + 1 : 0) * 2;
      to[b] = (from[a] + 2 * from[b] + from[c]) / 4;
      to[b + 1] = (from[a + 1] + 2 * from[b + 1] + from[c + 1]) / 4;
    }
    [from, to] = [to, from];
  }
  return from;
}

function draw(path, line, start = 0) {
  const n = line.length / 2;
  for (let i = 0; i < n; i++) { const k = ((i + start) % n) * 2; path[i ? 'lineTo' : 'moveTo'](line[k], line[k + 1]); }
  path.closePath();
}

/**
 * `bitmap` with its line behind it, as a new picture; `bitmap` itself where there is nothing to draw one around. The
 * given one is closed when another is returned.
 * @param {ImageBitmap} bitmap
 * @param {{ outline: number, outlineOffset?: number, outlineStyle?: string, outlineColor?: string }} settings
 * @param {{ draft?: boolean }} [o] draft: a frame of a film playing, measured on a smaller copy
 */
export function outlined(bitmap, { outline, outlineOffset = 0, outlineStyle = 'solid', outlineColor = '#ffffff' }, { draft = false } = {}) {
  const { width: W, height: H } = bitmap;
  const k = Math.min(1, (draft ? MEASURED.draft : MEASURED.full) / Math.max(W, H));
  const w = Math.max(4, Math.round(W * k)), h = Math.max(4, Math.round(H * k));
  const width = Math.max(0.0015, outline * OUTLINE_WIDTH) * Math.min(w, h), gap = outlineOffset * OUTLINE_WIDTH * Math.min(w, h);
  const alpha = silhouette(bitmap, w, h);
  tidy(alpha, w, h);
  const pad = Math.ceil(gap + width) + 4, field = distances(alpha, w, h, pad);
  const at = (level) => contours(field, level).map((line) => rounded(line, level));
  /* right against the subject, the line goes on under its soft edge: no gap shows through it */
  const under = gap < 1;
  sheet = canvas(sheet, W, H);
  const ctx = sheet.getContext('2d');
  const place = (target, kx, ky) => target.setTransform(kx, 0, 0, ky, -pad * kx, -pad * ky);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  let drawn = false;
  if (outlineStyle === 'dashed') {
    place(ctx, W / w, H / h);
    const thick = under ? width + 1 : width;
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = thick;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const line of at(under ? Math.max(0.3, (width - 1) / 2) : gap + width / 2)) {
      const n = line.length / 2;
      let length = 0, top = 0;
      for (let i = 0; i < n; i++) {
        const j = ((i + 1) % n) * 2;
        length += Math.hypot(line[j] - line[i * 2], line[j + 1] - line[i * 2 + 1]);
        if (line[i * 2 + 1] < line[top * 2 + 1]) top = i;
      }
      /* a whole number of dashes, counted from the top of the head: none is cut short, and a small change of the
         silhouette moves those near it hardly at all */
      const dash = width * 1.5, space = width * 2.6, each = length / Math.max(2, Math.round(length / (dash + space)));
      ctx.setLineDash([each * dash / (dash + space), each * space / (dash + space)]);
      const path = new Path2D();
      draw(path, line, top);
      ctx.stroke(path);
      drawn = true;
    }
  } else if (outlineStyle === 'glow') {
    /* light has no edge to keep sharp: it is made small and drawn large, and costs the same at any size */
    const g = Math.min(1, 640 / Math.max(W, H)), gw = Math.max(1, Math.round(W * g)), gh = Math.max(1, Math.round(H * g));
    soft = canvas(soft, gw, gh);
    const light = soft.getContext('2d');
    light.setTransform(1, 0, 0, 1, 0, 0);
    light.clearRect(0, 0, gw, gh);
    const lit = at(Math.max(0.3, gap + width * 0.3)), inner = under ? [] : at(gap);
    if (lit.length) {
      const path = new Path2D();
      for (const line of [...lit, ...inner]) draw(path, line);
      const unit = width * gw / w;
      light.fillStyle = outlineColor;
      for (const [reach, strength] of [[1.5, 0.75], [0.7, 0.8], [0.22, 0.95]]) {
        light.save();
        light.filter = `blur(${Math.max(0.3, unit * reach)}px)`;
        light.globalAlpha = strength;
        place(light, gw / w, gh / h);
        light.fill(path, 'evenodd');
        light.restore();
      }
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(soft, 0, 0, W, H);
      drawn = true;
    }
  } else {
    const outer = at(gap + width);
    if (outer.length) {
      place(ctx, W / w, H / h);
      const path = new Path2D();
      for (const line of outer) draw(path, line);
      /* inside, only where the subject is whole: what one sees through in it stays clear */
      const whole = under ? { field: wholeness(alpha, w, h, pad), w: field.w, h: field.h } : null;
      for (const line of whole ? contours(whole, 0.08).map((line) => rounded(line, 0)) : at(gap)) draw(path, line);
      ctx.fillStyle = outlineColor;
      ctx.fill(path, 'evenodd');
      drawn = true;
    }
  }
  ctx.restore();
  if (!drawn) return bitmap;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return sheet.transferToImageBitmap();
}

/** How far each point is from being wholly the subject's, 0 to 1, laid out as `distances` is. */
function wholeness(alpha, w, h, pad) {
  const fw = w + 2 * pad, fh = h + 2 * pad, out = new Float32Array(fw * fh);
  for (let y = 0; y < fh; y++) {
    const row = Math.min(h - 1, Math.max(0, y - pad)) * w;
    for (let x = 0; x < fw; x++) out[y * fw + x] = 1 - alpha[row + Math.min(w - 1, Math.max(0, x - pad))];
  }
  return out;
}
