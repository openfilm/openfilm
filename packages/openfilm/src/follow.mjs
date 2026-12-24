// @ts-check
/**
 * Where something in a picture goes: given the gray pictures of some footage one after another, and the part of the first
 * that is meant, where that part is in each of the next: how far it moved, how much larger it is, how far it turned.
 *
 * It is found by what is in it. Points that stand out (a corner, a speck: what can be told from its surroundings both
 * across and down) are looked for in the part, each is found again in the next picture (Lucas and Kanade's way, from a
 * coarse picture to the fine one, and back again to see that it was the same), and the one move, size and turn that most
 * of them made is the part's. A point that went another way is something else (what is behind it, a hand before it) and is
 * let go. Each is then compared with what it was where it was first found, not with the picture just before: small errors
 * do not add up over a long shot. New ones are looked for as they become few.
 *
 * Pure: numbers in, numbers out, the same every time.
 */

/** @typedef {{ w: number, h: number, v: Float32Array }} Gray */
/** Where the part is: its middle (px), its size and its turn (degrees) against the first picture's, and how many of its points said so (0 to 1). */
/** @typedef {{ x: number, y: number, size: number, turn: number, sure: number }} Place */
/** A move, a size and a turn as one: x' = a·x − b·y + c, y' = b·x + a·y + d. */
/** @typedef {[a: number, b: number, c: number, d: number]} Turn */
/** @typedef {{ x: number, y: number, bx: number, by: number, birth: { gray: Gray, at: Turn } }} Point where it is now, and where it was in the picture it was found in */

const LEVELS = 4;
/** Half the side of the little picture around a point that is compared (px). */
const HALF = 7;
/** So many points are followed, and new ones looked for when fewer than half are left. */
const MOST = 90;
/** Fewer points than this that agree say nothing. */
const LEAST = 6;

/** The picture and smaller ones of it, each half the one before. @param {Gray} gray @returns {Gray[]} */
function smaller(gray) {
  const all = [gray];
  for (let n = 1; n < LEVELS; n += 1) {
    const from = all[n - 1], w = from.w >> 1, h = from.h >> 1;
    if (w < 4 * HALF || h < 4 * HALF) break;
    const v = new Float32Array(w * h), f = from.v, fw = from.w;
    for (let y = 0; y < h; y += 1) {
      const y0 = 2 * y, ym = Math.max(0, y0 - 1) * fw, y1 = y0 * fw, y2 = Math.min(from.h - 1, y0 + 1) * fw, y3 = Math.min(from.h - 1, y0 + 2) * fw;
      for (let x = 0; x < w; x += 1) {
        const x0 = 2 * x, xm = x0 ? x0 - 1 : 0, x2 = x0 + 1 < fw ? x0 + 1 : fw - 1, x3 = x0 + 2 < fw ? x0 + 2 : fw - 1;
        /* 1 3 3 1 across and down: what is finer than the smaller picture can hold is gone before it is made */
        v[y * w + x] = (f[ym + xm] + f[ym + x3] + f[y3 + xm] + f[y3 + x3]
          + 3 * (f[ym + x0] + f[ym + x2] + f[y1 + xm] + f[y1 + x3] + f[y2 + xm] + f[y2 + x3] + f[y3 + x0] + f[y3 + x2])
          + 9 * (f[y1 + x0] + f[y1 + x2] + f[y2 + x0] + f[y2 + x2])) / 64;
      }
    }
    all.push({ w, h, v });
  }
  return all;
}

const SIDE = 2 * HALF + 1, AREA = SIDE * SIDE;
const was = new Float32Array(AREA), across = new Float32Array(AREA), down = new Float32Array(AREA);

/** `gray` between its pixels; its edge goes on past it. @param {Gray} gray @param {number} x @param {number} y */
function at(gray, x, y) {
  const { w, h, v } = gray;
  const cx = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x, cy = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y;
  const x0 = cx | 0, y0 = cy | 0, fx = cx - x0, fy = cy - y0, i = y0 * w + x0;
  return (v[i] * (1 - fx) + v[i + 1] * fx) * (1 - fy) + (v[i + w] * (1 - fx) + v[i + w + 1] * fx) * fy;
}

/**
 * The little picture around (x, y) of `gray`, seen turned and sized by (a, b) as the picture it is looked for in has it,
 * with its slopes; false when nothing in it can be told from its surroundings both ways.
 * @param {Gray} gray @param {number} x @param {number} y @param {number} a @param {number} b @returns {{ xx: number, xy: number, yy: number, det: number } | null}
 */
function around(gray, x, y, a, b) {
  let xx = 0, xy = 0, yy = 0, n = 0;
  for (let j = -HALF; j <= HALF; j += 1) {
    for (let i = -HALF; i <= HALF; i += 1) {
      const px = x + a * i - b * j, py = y + b * i + a * j;
      was[n] = at(gray, px, py);
      const gx = (at(gray, px + a, py + b) - at(gray, px - a, py - b)) / 2, gy = (at(gray, px - b, py + a) - at(gray, px + b, py - a)) / 2;
      across[n] = gx; down[n] = gy;
      xx += gx * gx; xy += gx * gy; yy += gy * gy;
      n += 1;
    }
  }
  const det = xx * yy - xy * xy;
  return det > 1e-3 * AREA * AREA ? { xx, xy, yy, det } : null;
}

/** The little picture taken by `around` found in `gray` near (x, y): where, or null. @param {Gray} gray @param {number} x @param {number} y @param {{ xx: number, xy: number, yy: number, det: number }} slopes @param {number} most */
function found(gray, x, y, slopes, most) {
  const x0 = x, y0 = y;
  for (let round = 0; round < most; round += 1) {
    let ex = 0, ey = 0, mean = 0, n = 0;
    /* the light changing on it is not it moving: what is brighter all over is left out */
    for (let j = -HALF; j <= HALF; j += 1) for (let i = -HALF; i <= HALF; i += 1) { mean += at(gray, x + i, y + j) - was[n]; n += 1; }
    mean /= AREA; n = 0;
    for (let j = -HALF; j <= HALF; j += 1) {
      for (let i = -HALF; i <= HALF; i += 1) {
        const off = at(gray, x + i, y + j) - was[n] - mean;
        ex += off * across[n]; ey += off * down[n];
        n += 1;
      }
    }
    const dx = (slopes.yy * ex - slopes.xy * ey) / slopes.det, dy = (slopes.xx * ey - slopes.xy * ex) / slopes.det;
    x -= dx; y -= dy;
    if (Math.abs(x - x0) > 3 * HALF || Math.abs(y - y0) > 3 * HALF) return null;
    if (dx * dx + dy * dy < 1e-4) break;
  }
  return { x, y };
}

/** How alike the little picture is to the one taken, whatever its light: 1 the same, 0 nothing in common. @param {Gray} gray @param {number} x @param {number} y */
function alike(gray, x, y) {
  let a = 0, b = 0, aa = 0, bb = 0, ab = 0, n = 0;
  for (let j = -HALF; j <= HALF; j += 1) {
    for (let i = -HALF; i <= HALF; i += 1) {
      const p = was[n], q = at(gray, x + i, y + j);
      a += p; b += q; aa += p * p; bb += q * q; ab += p * q;
      n += 1;
    }
  }
  const va = aa - (a * a) / AREA, vb = bb - (b * b) / AREA;
  return va > 1e-3 && vb > 1e-3 ? (ab - (a * b) / AREA) / Math.sqrt(va * vb) : 0;
}

/** A point of one picture found in another, from their coarse pictures to the fine ones. @param {Gray[]} from @param {Gray[]} to @param {number} x @param {number} y @param {number} gx @param {number} gy where it is looked for first */
function stepOf(from, to, x, y, gx, gy) {
  let ox = gx - x, oy = gy - y;
  for (let n = Math.min(from.length, to.length) - 1; n >= 0; n -= 1) {
    const k = 1 / 2 ** n, shift = n ? (k - 1) / 2 : 0;
    const lx = x * k + shift, ly = y * k + shift;
    const slopes = around(from[n], lx, ly, 1, 0);
    if (!slopes) { if (n) continue; return null; }
    const there = found(to[n], lx + ox * k, ly + oy * k, slopes, n ? 8 : 14);
    if (!there) { if (n) continue; return null; }
    ox = (there.x - lx) / k; oy = (there.y - ly) / k;
  }
  return { x: x + ox, y: y + oy };
}

/** Points that stand out in `gray` where `inside` says, spread over it, none nearer to `have` than `apart` (px). @param {Gray} gray @param {[number, number, number, number]} box @param {(x: number, y: number) => boolean} inside @param {readonly { x: number, y: number }[]} have @param {number} most */
function standing(gray, box, inside, have, most) {
  const { w, h, v } = gray, edge = 3;
  const x0 = Math.max(edge, Math.floor(box[0])), y0 = Math.max(edge, Math.floor(box[1])), x1 = Math.min(w - 1 - edge, Math.ceil(box[2])), y1 = Math.min(h - 1 - edge, Math.ceil(box[3]));
  if (x1 - x0 < 2 || y1 - y0 < 2) return [];
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const xx = new Float32Array(cw * ch), yy = new Float32Array(cw * ch), xy = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y += 1) {
    for (let x = 0; x < cw; x += 1) {
      const i = (y + y0) * w + x + x0, gx = (v[i + 1] - v[i - 1]) / 2, gy = (v[i + w] - v[i - w]) / 2, k = y * cw + x;
      xx[k] = gx * gx; yy[k] = gy * gy; xy[k] = gx * gy;
    }
  }
  /* how strong the weaker of its two ways is, summed over 5 × 5 */
  /** @type {{ x: number, y: number, much: number }[]} */
  const all = [];
  const cell = Math.max(5, Math.sqrt((cw * ch) / most) * 0.7);
  const cols = Math.ceil(cw / cell), best = new Map();
  for (let y = 2; y < ch - 2; y += 1) {
    for (let x = 2; x < cw - 2; x += 1) {
      let a = 0, b = 0, c = 0;
      for (let j = -2; j <= 2; j += 1) for (let i = -2; i <= 2; i += 1) { const k = (y + j) * cw + x + i; a += xx[k]; b += xy[k]; c += yy[k]; }
      const much = (a + c - Math.sqrt((a - c) * (a - c) + 4 * b * b)) / 2;
      if (much < 25) continue;
      const slot = Math.floor(y / cell) * cols + Math.floor(x / cell), now = best.get(slot);
      if (now && now.much >= much) continue;
      if (!inside(x + x0, y + y0)) continue;
      best.set(slot, { x: x + x0, y: y + y0, much });
    }
  }
  for (const p of best.values()) if (!have.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < cell * cell * 0.5)) all.push(p);
  all.sort((a, b) => b.much - a.much);
  /* a faint one among strong ones is noise */
  const floor = (all[0]?.much ?? 0) * 0.004;
  return all.filter((p) => p.much >= floor).slice(0, most);
}

/** @param {Turn} t @param {number} x @param {number} y */
const moved = (t, x, y) => ({ x: t[0] * x - t[1] * y + t[2], y: t[1] * x + t[0] * y + t[3] });
/** One after the other: `first`, then `then`. @param {Turn} then @param {Turn} first @returns {Turn} */
const after = (then, first) => [
  then[0] * first[0] - then[1] * first[1], then[1] * first[0] + then[0] * first[1],
  then[0] * first[2] - then[1] * first[3] + then[2], then[1] * first[2] + then[0] * first[3] + then[3],
];
/** The way back. @param {Turn} t @returns {Turn} */
const back = (t) => { const k = t[0] * t[0] + t[1] * t[1], a = t[0] / k, b = -t[1] / k; return [a, b, -(a * t[2] - b * t[3]), -(b * t[2] + a * t[3])]; };

/** The move, size and turn that takes the points `from` to `to` with the least error. @param {readonly number[]} pick @param {Float64Array} fx @param {Float64Array} fy @param {Float64Array} tx @param {Float64Array} ty @returns {Turn | null} */
function fit(pick, fx, fy, tx, ty) {
  let n = 0, mx = 0, my = 0, ux = 0, uy = 0;
  for (const i of pick) { n += 1; mx += fx[i]; my += fy[i]; ux += tx[i]; uy += ty[i]; }
  if (n < 2) return null;
  mx /= n; my /= n; ux /= n; uy /= n;
  let s = 0, a = 0, b = 0;
  for (const i of pick) {
    const px = fx[i] - mx, py = fy[i] - my, qx = tx[i] - ux, qy = ty[i] - uy;
    s += px * px + py * py; a += px * qx + py * qy; b += px * qy - py * qx;
  }
  if (s < 1e-6) return null;
  a /= s; b /= s;
  return [a, b, ux - a * mx + b * my, uy - b * mx - a * my];
}

/**
 * Follows the part of the first picture `region` is of. `region`: its middle and half its width and height (px), `turn`
 * degrees; `round`: an ellipse's, not a rectangle's. `next(gray)` is where it is in the next picture, null once it cannot
 * be found (it went out of the picture, or behind something): then there is no more to follow.
 * @param {Gray} first
 * @param {{ x: number, y: number, hw: number, hh: number, turn?: number, round?: boolean }} region
 */
export function follow(first, region) {
  let gray = first, levels = smaller(first);
  /** @type {Turn} */
  let total = [1, 0, 0, 0];
  /** @type {Point[]} */
  let points = [];
  let lost = false, missed = 0;
  /** @type {Turn} */
  let pace = [1, 0, 0, 0];
  const cos = Math.cos(((region.turn ?? 0) * Math.PI) / 180), sin = Math.sin(((region.turn ?? 0) * Math.PI) / 180);
  /* a very small part has too little in it: what is right around it goes with it */
  const hw = Math.max(region.hw, 10), hh = Math.max(region.hh, 10), reach = Math.hypot(hw, hh);

  /* what stands out in the part as it is now */
  const look = () => {
    const home = back(total), mid = moved(total, region.x, region.y), size = Math.hypot(total[0], total[1]);
    const inside = (/** @type {number} */ x, /** @type {number} */ y) => {
      const p = moved(home, x, y), dx = p.x - region.x, dy = p.y - region.y;
      const u = Math.abs(dx * cos + dy * sin) / hw, v = Math.abs(dy * cos - dx * sin) / hh;
      return region.round ? u * u + v * v <= 1 : u <= 1 && v <= 1;
    };
    const birth = { gray, at: total };
    const more = standing(gray, [mid.x - reach * size, mid.y - reach * size, mid.x + reach * size, mid.y + reach * size], inside, points, MOST - points.length);
    for (const p of more) points.push({ x: p.x, y: p.y, bx: p.x, by: p.y, birth });
  };
  look();

  return {
    /** How many points there are to follow it by: none, and nothing in it stands out. */
    get points() { return points.length; },
    /** @param {Gray} next @returns {Place | null} */
    next(next) {
      if (lost || next.w !== gray.w || next.h !== gray.h) return null;
      const to = smaller(next), n = points.length;
      const fx = new Float64Array(n), fy = new Float64Array(n), tx = new Float64Array(n), ty = new Float64Array(n);
      /** @type {number[]} */
      const seen = [];
      for (let i = 0; i < n; i += 1) {
        const p = points[i], guess = moved(pace, p.x, p.y);
        const there = stepOf(levels, to, p.x, p.y, guess.x, guess.y);
        if (!there || there.x < 1 || there.y < 1 || there.x > next.w - 2 || there.y > next.h - 2) continue;
        const home = stepOf(to, levels, there.x, there.y, p.x, p.y);
        if (!home || (home.x - p.x) ** 2 + (home.y - p.y) ** 2 > 1) continue;
        fx[i] = p.x; fy[i] = p.y; tx[i] = there.x; ty[i] = there.y;
        seen.push(i);
      }
      /** The most of them that made one move, by trying pairs (the same pairs every time). @type {number[]} */
      let agree = [];
      const near = 1.2 ** 2;
      if (seen.length >= LEAST) {
        let seed = 9973;
        const any = () => { seed = (seed * 48271) % 2147483647; return seen[seed % seen.length]; };
        for (let k = 0; k < 160 && agree.length < seen.length * 0.95; k += 1) {
          const a = any(), b = any();
          if ((fx[a] - fx[b]) ** 2 + (fy[a] - fy[b]) ** 2 < 36) continue;
          const t = fit([a, b], fx, fy, tx, ty);
          if (!t) continue;
          const size = Math.hypot(t[0], t[1]);
          if (size < 0.8 || size > 1.25) continue;
          const with_ = seen.filter((i) => { const p = moved(t, fx[i], fy[i]); return (p.x - tx[i]) ** 2 + (p.y - ty[i]) ** 2 < near; });
          if (with_.length > agree.length) agree = with_;
        }
      }
      if (agree.length < LEAST || agree.length < 0.3 * n) {
        /* one picture that says nothing (a flash, a blur) is passed over; several, and it is gone */
        missed += 1;
        if (missed > 6) { lost = true; return null; }
        total = after(pace, total);
        points = points.map((p) => ({ ...p, ...moved(pace, p.x, p.y) }));
        const mid = moved(total, region.x, region.y);
        gray = next; levels = to;
        return { ...mid, size: Math.hypot(total[0], total[1]), turn: (Math.atan2(total[1], total[0]) * 180) / Math.PI, sure: 0 };
      }
      missed = 0;
      let step = /** @type {Turn} */ (fit(agree, fx, fy, tx, ty));
      /* each compared with what it was where it was found, seen as it would be now */
      const guess = after(step, total);
      /** @type {Map<number, { x: number, y: number }>} */
      const sharp = new Map();
      for (const i of agree) {
        const p = points[i], since = after(guess, back(p.birth.at)), k = since[0] ** 2 + since[1] ** 2, there = moved(since, p.bx, p.by);
        const slopes = around(p.birth.gray, p.bx, p.by, since[0] / k, -since[1] / k);
        const on = slopes && found(next, tx[i], ty[i], slopes, 10);
        if (on && (on.x - there.x) ** 2 + (on.y - there.y) ** 2 < 9 && alike(next, on.x, on.y) > 0.75) sharp.set(i, on);
      }
      if (sharp.size >= LEAST && sharp.size >= 0.4 * agree.length) {
        /* the whole way from where each was found: from the first picture, by the total then */
        const list = [...sharp.keys()], gx = new Float64Array(n), gy = new Float64Array(n), hx = new Float64Array(n), hy = new Float64Array(n);
        for (const i of list) { const p = points[i], from = moved(back(p.birth.at), p.bx, p.by), on = /** @type {{ x: number, y: number }} */ (sharp.get(i)); gx[i] = from.x; gy[i] = from.y; hx[i] = on.x; hy[i] = on.y; }
        let whole = fit(list, gx, gy, hx, hy);
        for (let round = 0; whole && round < 3; round += 1) {
          const t = whole, off = list.map((i) => { const p = moved(t, gx[i], gy[i]); return Math.hypot(p.x - hx[i], p.y - hy[i]); }).sort((a, b) => a - b);
          const most = Math.max(0.35, 2.5 * off[off.length >> 1]);
          const close = list.filter((i) => { const p = moved(t, gx[i], gy[i]); return Math.hypot(p.x - hx[i], p.y - hy[i]) <= most; });
          if (close.length < LEAST) break;
          whole = fit(close, gx, gy, hx, hy);
        }
        if (whole) step = after(whole, back(total));
      }
      pace = step;
      total = after(step, total);
      const kept = new Set(agree);
      points = points.flatMap((p, i) => {
        if (!kept.has(i)) return [];
        const on = sharp.get(i) ?? { x: tx[i], y: ty[i] };
        /* one that no longer looks as it did is found anew where it is */
        return [sharp.has(i) || !sharp.size ? { ...p, ...on } : { ...on, bx: on.x, by: on.y, birth: { gray: next, at: total } }];
      });
      gray = next; levels = to;
      if (points.length < MOST / 2) look();
      const mid = moved(total, region.x, region.y);
      return { ...mid, size: Math.hypot(total[0], total[1]), turn: (Math.atan2(total[1], total[0]) * 180) / Math.PI, sure: agree.length / Math.max(1, n) };
    },
  };
}
