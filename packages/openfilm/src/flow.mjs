// @ts-check
/**
 * What moves between two frames of a video, and the pictures that follow from it: a frame between two others (footage
 * slowed down plays on without steps), and a frame smeared along its motion as an open shutter would. All on planes of
 * plain numbers, on any machine: no library, no graphics card.
 *
 * The motion (flowBetween) is found on small grey pictures, from coarse to fine: patches of 8 × 8 pixels, one every 4,
 * each moved by steps of its own gradient until it lies on the other frame (its brightness left out, so a light that
 * flickers moves nothing), starting from what the coarser picture and the patches beside it found.
 *
 * Pure.
 */

/** The long side of the pictures the motion is found on. */
export const FLOW_SIDE = 480;
const PATCH = 8, STEP = 4;
/** Steps a patch is moved by at most, on each picture of the way down. */
const STEPS = 10;

/** @typedef {Uint8Array | Uint16Array} Plane a frame's plane, its rows one after another; 16-bit ones hold 10 bits */
/** @typedef {{ w: number, h: number, p: Float32Array, gx: Float32Array, gy: Float32Array }} Level */
/** @typedef {{ w: number, h: number, scale: number, u: Float32Array, v: Float32Array }} Flow
 * where each pixel of a small picture goes, in its own pixels; `scale` of the frame's pixels to one of its own */

/** How many of a frame's pixels one of the motion's pictures takes, each way. @param {number} w @param {number} h */
export const flowScale = (w, h) => Math.max(1, Math.ceil(Math.max(w, h) / FLOW_SIDE));

/**
 * A frame's light at a `scale`th of its size, 0–255, and its halves down to about 20 pixels, each with its gradients.
 * @param {Plane} y @param {number} w @param {number} h @param {number} scale @returns {Level[]}
 */
export function greys(y, w, h, scale) {
  const lw = Math.floor(w / scale), lh = Math.floor(h / scale), k = 1 / (scale * scale * (y instanceof Uint16Array ? 4 : 1));
  let p = new Float32Array(lw * lh);
  for (let ly = 0; ly < lh; ly++) for (let lx = 0; lx < lw; lx++) {
    let sum = 0;
    for (let j = 0; j < scale; j++) { const at = (ly * scale + j) * w + lx * scale; for (let i = 0; i < scale; i++) sum += y[at + i]; }
    p[ly * lw + lx] = sum * k;
  }
  const levels = [];
  for (let cw = lw, ch = lh; ;) {
    levels.push(sloped(p, cw, ch));
    const hw = cw >> 1, hh = ch >> 1;
    if (Math.min(hw, hh) < 2 * PATCH || Math.max(hw, hh) < 24) break;
    const half = new Float32Array(hw * hh);
    for (let j = 0; j < hh; j++) for (let i = 0; i < hw; i++) { const at = 2 * j * cw + 2 * i; half[j * hw + i] = (p[at] + p[at + 1] + p[at + cw] + p[at + cw + 1]) / 4; }
    p = half; cw = hw; ch = hh;
  }
  return levels;
}

/** @param {Float32Array} p @param {number} w @param {number} h @returns {Level} */
function sloped(p, w, h) {
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const up = y > 0 ? -w : 0, down = y < h - 1 ? w : 0;
    for (let x = 0; x < w; x++) {
      const at = y * w + x;
      gx[at] = (p[x < w - 1 ? at + 1 : at] - p[x > 0 ? at - 1 : at]) / 2;
      gy[at] = (p[at + down] - p[at + up]) / 2;
    }
  }
  return { w, h, p, gx, gy };
}

/**
 * Where each pixel of `a` is in `b` (greys of two frames of one size), at the finest of their pictures.
 * @param {Level[]} a @param {Level[]} b @param {number} scale @returns {Flow}
 */
export function flowBetween(a, b, scale) {
  /** @type {{ w: number, h: number, u: Float32Array, v: Float32Array } | null} */
  let dense = null;
  for (let l = a.length - 1; l >= 0; l--) dense = level(a[l], b[l], dense);
  return { ...(/** @type {NonNullable<typeof dense>} */ (dense)), scale };
}

const TA = new Float32Array(PATCH * PATCH), TX = new Float32Array(PATCH * PATCH), TY = new Float32Array(PATCH * PATCH);

/** @param {Level} A @param {Level} B @param {{ w: number, h: number, u: Float32Array, v: Float32Array } | null} coarse */
function level(A, B, coarse) {
  const { w, h, p, gx, gy } = A, q = B.p;
  const cols = Math.max(1, Math.ceil((w - PATCH) / STEP) + 1), rows = Math.max(1, Math.ceil((h - PATCH) / STEP) + 1);
  const px = (/** @type {number} */ c) => Math.min(c * STEP, w - PATCH), py = (/** @type {number} */ r) => Math.min(r * STEP, h - PATCH);
  const U = new Float32Array(cols * rows), V = new Float32Array(cols * rows), E = new Float32Array(cols * rows);
  const n = PATCH * PATCH, right = w - 1.001, foot = h - 1.001;

  /** How unlike the patch in hand (TA) is to `b` moved by (u, v): the mean square, each one's brightness left out. */
  const unlike = (/** @type {number} */ x0, /** @type {number} */ y0, /** @type {number} */ u, /** @type {number} */ v) => {
    let sum = 0, sq = 0;
    for (let j = 0, k = 0; j < PATCH; j++) {
      let sy = y0 + j + v; sy = sy < 0 ? 0 : sy > foot ? foot : sy;
      const iy = sy | 0, fy = sy - iy, row = iy * w;
      for (let i = 0; i < PATCH; i++, k++) {
        let sx = x0 + i + u; sx = sx < 0 ? 0 : sx > right ? right : sx;
        const ix = sx | 0, fx = sx - ix, at = row + ix;
        const top = q[at] + (q[at + 1] - q[at]) * fx, low = q[at + w] + (q[at + w + 1] - q[at + w]) * fx;
        const d = top + (low - top) * fy - TA[k];
        sum += d; sq += d * d;
      }
    }
    return sq - (sum * sum) / n;
  };

  for (let pass = 0; pass < 2; pass++) {
    const back = pass === 1;
    for (let rr = 0; rr < rows; rr++) for (let cc = 0; cc < cols; cc++) {
      const r = back ? rows - 1 - rr : rr, c = back ? cols - 1 - cc : cc, at = r * cols + c;
      const x0 = px(c), y0 = py(r);
      let mx = 0, my = 0;
      for (let j = 0, k = 0; j < PATCH; j++) { const row = (y0 + j) * w + x0; for (let i = 0; i < PATCH; i++, k++) { TA[k] = p[row + i]; mx += TX[k] = gx[row + i]; my += TY[k] = gy[row + i]; } }
      mx /= n; my /= n;
      let hxx = 0, hxy = 0, hyy = 0;
      for (let k = 0; k < n; k++) { const x = TX[k] - mx, y = TY[k] - my; hxx += x * x; hxy += x * y; hyy += y * y; }
      /* a flat patch says nothing: it stays where it was taken to lie */
      hxx += 24; hyy += 24;
      const det = hxx * hyy - hxy * hxy;

      let u, v, e;
      if (!back) {
        u = 0; v = 0;
        if (coarse) {
          const gx0 = Math.min(coarse.w - 1, (x0 + PATCH / 2) >> 1), gy0 = Math.min(coarse.h - 1, (y0 + PATCH / 2) >> 1), g = gy0 * coarse.w + gx0;
          u = coarse.u[g] * 2; v = coarse.v[g] * 2;
        }
        e = unlike(x0, y0, u, v);
      } else { u = U[at]; v = V[at]; e = E[at]; }
      /* what the patches beside it found, tried here */
      const from = e;
      const beside = (/** @type {number} */ k) => { if (Math.abs(U[k] - u) + Math.abs(V[k] - v) < 0.1) return; const d = unlike(x0, y0, U[k], V[k]); if (d < e * 0.98) { e = d; u = U[k]; v = V[k]; } };
      if (!back) { if (c > 0) beside(at - 1); if (r > 0) beside(at - cols); if (!coarse && e > n * 4) search(x0, y0); }
      else { if (c < cols - 1) beside(at + 1); if (r < rows - 1) beside(at + cols); if (e === from) continue; }

      /* moved by its gradient until it lies still */
      const bu = u, bv = v;
      for (let s = 0; s < STEPS; s++) {
        let sum = 0, bx = 0, by = 0;
        for (let j = 0, k = 0; j < PATCH; j++) {
          let sy = y0 + j + v; sy = sy < 0 ? 0 : sy > foot ? foot : sy;
          const iy = sy | 0, fy = sy - iy, row = iy * w;
          for (let i = 0; i < PATCH; i++, k++) {
            let sx = x0 + i + u; sx = sx < 0 ? 0 : sx > right ? right : sx;
            const ix = sx | 0, fx = sx - ix, o = row + ix;
            const top = q[o] + (q[o + 1] - q[o]) * fx, low = q[o + w] + (q[o + w + 1] - q[o + w]) * fx;
            const d = top + (low - top) * fy - TA[k];
            sum += d; bx += d * TX[k]; by += d * TY[k];
          }
        }
        bx -= sum * mx; by -= sum * my;
        const du = (hyy * bx - hxy * by) / det, dv = (hxx * by - hxy * bx) / det;
        const nu = u - du, nv = v - dv;
        if (Math.abs(nu - bu) > PATCH || Math.abs(nv - bv) > PATCH) break;
        const d = unlike(x0, y0, nu, nv);
        if (d >= e) break;
        u = nu; v = nv; e = d;
        if (Math.abs(du) + Math.abs(dv) < 0.03) break;
      }
      U[at] = u; V[at] = v; E[at] = e;

      /** At the smallest picture, where nothing is known yet: every place within reach, two pixels apart. @param {number} x @param {number} y */
      function search(x, y) {
        for (let dy = -6; dy <= 6; dy += 2) for (let dx = -6; dx <= 6; dx += 2) { const d = unlike(x, y, dx, dy); if (d < e * 0.9) { e = d; u = dx; v = dy; } }
      }
    }
  }

  middling(U, V, cols, rows);

  /* each pixel: the patches over it, the better one lies there the more it counts */
  const du = new Float32Array(w * h), dv = new Float32Array(w * h), dw = new Float32Array(w * h);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const at = r * cols + c, x0 = px(c), y0 = py(r), u = U[at], v = V[at];
    let sum = 0;
    for (let j = 0, k = 0; j < PATCH; j++) {
      let sy = y0 + j + v; sy = sy < 0 ? 0 : sy > foot ? foot : sy;
      const iy = sy | 0, fy = sy - iy, row = iy * w;
      for (let i = 0; i < PATCH; i++, k++) {
        let sx = x0 + i + u; sx = sx < 0 ? 0 : sx > right ? right : sx;
        const ix = sx | 0, fx = sx - ix, o = row + ix;
        const top = q[o] + (q[o + 1] - q[o]) * fx, low = q[o + w] + (q[o + w + 1] - q[o + w]) * fx;
        sum += TX[k] = top + (low - top) * fy - p[(y0 + j) * w + x0 + i];
      }
    }
    const mean = sum / n;
    for (let j = 0, k = 0; j < PATCH; j++) for (let i = 0; i < PATCH; i++, k++) {
      const o = (y0 + j) * w + x0 + i, d = TX[k] - mean, weight = 1 / (1 + d * d);
      du[o] += u * weight; dv[o] += v * weight; dw[o] += weight;
    }
  }
  for (let i = 0; i < dw.length; i++) { du[i] /= dw[i]; dv[i] /= dw[i]; }
  return { w, h, u: du, v: dv };
}

/** A patch that went where none beside it did takes the middle of them (its eight and itself). @param {Float32Array} U @param {Float32Array} V @param {number} cols @param {number} rows */
function middling(U, V, cols, rows) {
  const u = U.slice(), v = V.slice(), a = new Float32Array(9), b = new Float32Array(9);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let n = 0;
    for (let j = Math.max(0, r - 1); j <= Math.min(rows - 1, r + 1); j++) for (let i = Math.max(0, c - 1); i <= Math.min(cols - 1, c + 1); i++, n++) { a[n] = u[j * cols + i]; b[n] = v[j * cols + i]; }
    U[r * cols + c] = middle(a, n); V[r * cols + c] = middle(b, n);
  }
}
/** @param {Float32Array} a @param {number} n */
function middle(a, n) {
  for (let i = 1; i < n; i++) { const x = a[i]; let j = i - 1; while (j >= 0 && a[j] > x) { a[j + 1] = a[j]; j--; } a[j + 1] = x; }
  return n & 1 ? a[n >> 1] : (a[(n >> 1) - 1] + a[n >> 1]) / 2;
}

/**
 * How unlike two frames are once one is moved onto the other: the mean difference of their light, 0–255. High where the
 * picture is another one (a cut), whatever the motion. @param {Level[]} a @param {Level[]} b @param {Flow} flow
 */
export function unlikeness(a, b, flow) {
  const { w, h, p } = a[0], q = b[0].p;
  let sum = 0, n = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const at = y * w + x, sx = Math.round(x + flow.u[at]), sy = Math.round(y + flow.v[at]);
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
    sum += Math.abs(q[sy * w + sx] - p[at]); n++;
  }
  return n ? sum / n : 0;
}

/**
 * The motion at a moment `t` (0–1) between two frames, by the motion from each to the other: at each place of that
 * moment's picture, which way it goes from the first to the second, and how far to believe each frame there (one of
 * them may not show it: it is behind something, or has just come out).
 * @param {Flow} ab @param {Flow} ba @param {number} t
 */
export function flowAt(ab, ba, t) {
  const { w, h, scale } = ab, n = w * h;
  const u = new Float32Array(n), v = new Float32Array(n), best = new Float32Array(n).fill(1e9);
  /* how far each frame's motion is from what the other says of the same thing */
  const bad = (/** @type {Flow} */ f, /** @type {Flow} */ g, /** @type {number} */ at, /** @type {number} */ x, /** @type {number} */ y) => {
    const sx = Math.min(w - 1, Math.max(0, Math.round(x + f.u[at]))), sy = Math.min(h - 1, Math.max(0, Math.round(y + f.v[at]))), o = sy * w + sx;
    return Math.abs(f.u[at] + g.u[o]) + Math.abs(f.v[at] + g.v[o]);
  };
  const lay = (/** @type {Flow} */ f, /** @type {Flow} */ g, /** @type {number} */ part, /** @type {number} */ sign) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const at = y * w + x, fu = f.u[at], fv = f.v[at], tx = x + fu * part, ty = y + fv * part, x0 = Math.floor(tx), y0 = Math.floor(ty);
      if (x0 < -1 || y0 < -1 || x0 >= w || y0 >= h) continue;
      const off = bad(f, g, at, x, y);
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const ox = x0 + i, oy = y0 + j;
        if (ox < 0 || oy < 0 || ox >= w || oy >= h) continue;
        const o = oy * w + ox, far = off + (Math.abs(tx - ox) + Math.abs(ty - oy)) * 0.25;
        if (far < best[o]) { best[o] = far; u[o] = fu * sign; v[o] = fv * sign; }
      }
    }
  };
  lay(ab, ba, t, 1);
  lay(ba, ab, 1 - t, -1);
  filled(u, v, best, w, h);
  const wa = new Float32Array(n), wb = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const at = y * w + x, fu = u[at], fv = v[at];
    const ax = Math.round(x - fu * t), ay = Math.round(y - fv * t), bx = Math.round(x + fu * (1 - t)), by = Math.round(y + fv * (1 - t));
    const inA = ax >= 0 && ay >= 0 && ax < w && ay < h, inB = bx >= 0 && by >= 0 && bx < w && by < h;
    const da = inA ? Math.abs(ab.u[ay * w + ax] - fu) + Math.abs(ab.v[ay * w + ax] - fv) : 1e3;
    const db = inB ? Math.abs(ba.u[by * w + bx] + fu) + Math.abs(ba.v[by * w + bx] + fv) : 1e3;
    wa[at] = (1 - t) / (0.05 + da * da); wb[at] = t / (0.05 + db * db);
    const sum = wa[at] + wb[at];
    wa[at] /= sum; wb[at] = 1 - wa[at];
  }
  return { w, h, scale, u: softened(u, w, h), v: softened(v, w, h), wa: softened(wa, w, h) };
}

/** Places nothing came to take the nearest thing's motion on their row and column. @param {Float32Array} u @param {Float32Array} v @param {Float32Array} best @param {number} w @param {number} h */
function filled(u, v, best, w, h) {
  const pull = (/** @type {number} */ at, /** @type {number} */ from) => { if (best[from] + 2 < best[at]) { best[at] = best[from] + 2; u[at] = u[from]; v[at] = v[from]; } };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const at = y * w + x; if (x) pull(at, at - 1); if (y) pull(at, at - w); }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const at = y * w + x; if (x < w - 1) pull(at, at + 1); if (y < h - 1) pull(at, at + w); }
}

/** Each value with the eight around it. @param {Float32Array} a @param {number} w @param {number} h */
function softened(a, w, h) {
  const mid = new Float32Array(a.length), out = new Float32Array(a.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const at = y * w + x; mid[at] = (a[x ? at - 1 : at] + 2 * a[at] + a[x < w - 1 ? at + 1 : at]) / 4; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const at = y * w + x; out[at] = (mid[y ? at - w : at] + 2 * mid[at] + mid[y < h - 1 ? at + w : at]) / 4; }
  return out;
}

/* ── pictures ───────────────────────────────────────────────────────────── */

/** A small picture's row at height `y` of a plane `sub` times as large as one of its pixels, read into `row`, with one more value past its end. @param {Float32Array} a @param {number} w @param {number} h @param {number} y @param {Float32Array} row */
function rowAt(a, w, h, y, row) {
  const fy = Math.min(h - 1, Math.max(0, y)), y0 = Math.min(h - 2, Math.floor(fy)), k = fy - y0, at = Math.max(0, y0) * w;
  for (let x = 0; x < w; x++) row[x] = a[at + x] + (a[at + w + x] - a[at + x]) * k;
  row[w] = row[w - 1];
}

/**
 * A plane of the picture between two others, by the motion at that moment (flowAt): each frame's thing taken from where
 * it was and from where it goes, the two mixed. `div`: how much smaller the plane is than the frame's light (2 for the
 * colors of 4:2:0).
 * @param {Plane} a @param {Plane} b @param {number} w @param {number} h @param {ReturnType<typeof flowAt>} m @param {number} t @param {number} div @param {Plane} out
 */
export function tween(a, b, w, h, m, t, div, out) {
  const s = m.scale / div, near = 1 / s;
  const ru = new Float32Array(m.w + 1), rv = new Float32Array(m.w + 1), rw = new Float32Array(m.w + 1);
  const right = w - 1.001, foot = h - 1.001;
  for (let y = 0; y < h; y++) {
    const my = (y + 0.5) * near - 0.5;
    rowAt(m.u, m.w, m.h, my, ru); rowAt(m.v, m.w, m.h, my, rv); rowAt(m.wa, m.w, m.h, my, rw);
    for (let x = 0, at = y * w; x < w; x++, at++) {
      let mx = (x + 0.5) * near - 0.5; mx = mx < 0 ? 0 : mx > m.w - 1 ? m.w - 1 : mx;
      const i = mx | 0, f = mx - i;
      const u = (ru[i] + (ru[i + 1] - ru[i]) * f) * s, v = (rv[i] + (rv[i + 1] - rv[i]) * f) * s, wa = rw[i] + (rw[i + 1] - rw[i]) * f;
      let ax = x - u * t, ay = y - v * t, bx = x + u * (1 - t), by = y + v * (1 - t);
      ax = ax < 0 ? 0 : ax > right ? right : ax; ay = ay < 0 ? 0 : ay > foot ? foot : ay;
      bx = bx < 0 ? 0 : bx > right ? right : bx; by = by < 0 ? 0 : by > foot ? foot : by;
      const aix = ax | 0, aiy = ay | 0, afx = ax - aix, afy = ay - aiy, ao = aiy * w + aix;
      const bix = bx | 0, biy = by | 0, bfx = bx - bix, bfy = by - biy, bo = biy * w + bix;
      const at0 = a[ao] + (a[ao + 1] - a[ao]) * afx, at1 = a[ao + w] + (a[ao + w + 1] - a[ao + w]) * afx;
      const bt0 = b[bo] + (b[bo + 1] - b[bo]) * bfx, bt1 = b[bo + w] + (b[bo + w + 1] - b[bo + w]) * bfx;
      out[at] = (at0 + (at1 - at0) * afy) * wa + (bt0 + (bt1 - bt0) * bfy) * (1 - wa) + 0.5;
    }
  }
}

/** Two planes mixed, `t` of the second. @param {Plane} a @param {Plane} b @param {number} t @param {Plane} out */
export function mixed(a, b, t, out) {
  const k = Math.round(t * 256), r = 256 - k;
  for (let i = 0; i < out.length; i++) out[i] = (a[i] * r + b[i] * k + 128) >> 8;
}

/**
 * The motion a frame's shutter sees, by which it is smeared: that to the next frame and from the one before, over
 * `reach` frames in all, and round a moving thing as far as its smear goes past its own edge.
 * @param {Flow | null} next @param {Flow | null} before @param {number} reach in frames
 */
export function shutterFlow(next, before, reach) {
  const one = /** @type {Flow} */ (next ?? before), { w, h, scale } = one, n = w * h;
  let u = new Float32Array(n), v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const fu = next ? next.u[i] : 0, fv = next ? next.v[i] : 0, bu = before ? -before.u[i] : fu, bv = before ? -before.v[i] : fv;
    u[i] = ((next ? fu : bu) + bu) / 2 * reach; v[i] = ((next ? fv : bv) + bv) / 2 * reach;
  }
  /* round each thing as far as half its smear: the longest smear that comes over a place is that place's */
  const cell = 8, cw = Math.ceil(w / cell), ch = Math.ceil(h / cell), cu = new Float32Array(cw * ch), cv = new Float32Array(cw * ch);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, o = (y / cell | 0) * cw + (x / cell | 0);
    if (u[i] * u[i] + v[i] * v[i] > cu[o] * cu[o] + cv[o] * cv[o]) { cu[o] = u[i]; cv[o] = v[i]; }
  }
  const su = u.slice(), sv = v.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, cx = x / cell | 0, cy = y / cell | 0;
    let far = u[i] * u[i] + v[i] * v[i];
    for (let j = Math.max(0, cy - 2); j <= Math.min(ch - 1, cy + 2); j++) for (let k = Math.max(0, cx - 2); k <= Math.min(cw - 1, cx + 2); k++) {
      const o = j * cw + k, ou = cu[o], ov = cv[o], long = ou * ou + ov * ov;
      if (long <= far * 1.2 + 0.5) continue;
      /* the cell's smear, half its length each way, comes over this place */
      const dx = x - (k + 0.5) * cell, dy = y - (j + 0.5) * cell, along = (dx * ou + dy * ov) / Math.sqrt(long), across = Math.abs(dx * ov - dy * ou) / Math.sqrt(long);
      if (Math.abs(along) > Math.sqrt(long) / 2 + cell / 2 || across > cell * 0.75) continue;
      far = long; su[i] = ou; sv[i] = ov;
    }
  }
  return { w, h, scale, u: softened(su, w, h), v: softened(sv, w, h) };
}

/**
 * A plane smeared along the motion (shutterFlow), added to `sum` with weight `k`: the mean of what lies along each
 * pixel's way, half before it and half after. @param {Plane} a @param {number} w @param {number} h
 * @param {{ w: number, h: number, scale: number, u: Float32Array, v: Float32Array }} m @param {number} div @param {Float32Array} sum @param {number} k
 */
export function smear(a, w, h, m, div, sum, k) {
  const s = m.scale / div, near = 1 / s, ru = new Float32Array(m.w + 1), rv = new Float32Array(m.w + 1);
  for (let y = 0; y < h; y++) {
    const my = (y + 0.5) * near - 0.5;
    rowAt(m.u, m.w, m.h, my, ru); rowAt(m.v, m.w, m.h, my, rv);
    for (let x = 0, at = y * w; x < w; x++, at++) {
      let mx = (x + 0.5) * near - 0.5; mx = mx < 0 ? 0 : mx > m.w - 1 ? m.w - 1 : mx;
      const i = mx | 0, f = mx - i, u = (ru[i] + (ru[i + 1] - ru[i]) * f) * s, v = (rv[i] + (rv[i + 1] - rv[i]) * f) * s;
      const long = Math.max(Math.abs(u), Math.abs(v));
      if (long < 0.75) { sum[at] += a[at] * k; continue; }
      const n = Math.min(32, Math.ceil(long) + 1), du = u / n, dv = v / n;
      let px = x - u / 2 + du / 2 + 0.5, py = y - v / 2 + dv / 2 + 0.5, got = 0;
      for (let j = 0; j < n; j++, px += du, py += dv) {
        const sx = px < 0 ? 0 : px >= w ? w - 1 : px | 0, sy = py < 0 ? 0 : py >= h ? h - 1 : py | 0;
        got += a[sy * w + sx];
      }
      sum[at] += (got / n) * k;
    }
  }
}
