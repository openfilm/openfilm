// @ts-check
/**
 * A video steadied (#674; the film's SPEC.md `--of-stabilize`): how its camera moves from frame to frame is measured on
 * small grey frames (motionOf), that path smoothed by the strength asked (steadyPlan), and each frame turned and moved
 * back onto the smooth path by ffmpeg's own `rotate` and `crop`, told each frame's values by `sendcmd` (steadyFilter).
 * Cropped (the default), the picture is enlarged just enough that no frame shows an edge; else it keeps its size and an
 * edge moved in shows black. It runs on any ffmpeg: no library of its own (vid.stab) is needed, so every machine makes
 * the same copy.
 */
import { spawn } from 'node:child_process';
import { kill } from './media-tools.mjs';

/** Changed when a copy steadied the same way would come out otherwise: in the copy's key (seekable.mjs gradeKey). */
export const STEADY_VERSION = 1;
/** The long side of the frames the motion is measured on. */
const SIDE = 192;
/** How far a frame may move from the one before, in the measured frames' pixels at half their size (each way). */
const REACH = 8;
/** How much larger a steadied picture may be made to hide the edges moved in: more and its frame is let move a little. */
export const MAX_ZOOM = 1.25;

/**
 * How steady a clip is asked to be: `strength` 1–100 (how much of the camera's motion is taken out: its path smoothed
 * over about 0.1 s at 1, 1.7 s at 100), `crop` (enlarged so no edge shows; else edges moved in show black).
 * @typedef {{ strength: number, crop: boolean }} Steady
 */

/** A steadying said in a copy's key or a request: `50`, `50 uncropped`. @param {Steady} steady */
export const steadyName = (steady) => `${steady.strength}${steady.crop ? '' : ' uncropped'}`;

/** A steadying as `steadyName` says it, or null. @param {string | null | undefined} name @returns {Steady | null} */
export function readSteady(name) {
  const m = /^\s*(\d{1,3})(\s+uncropped)?\s*$/.exec(name ?? '');
  const strength = m ? Number(m[1]) : 0;
  return strength >= 1 && strength <= 100 ? { strength, crop: !m?.[2] } : null;
}

/**
 * How the camera moves in a video, frame by frame: each frame's size as decoded (`w`, `h`), its time (`times`, as the
 * filters see it with the same input options), and for each frame its move from the one before (`moves`: across and
 * down, as parts of the picture's width and height, and its turn, in radians, clockwise as the picture shows; the
 * first frame's is none). `input`: the options before `-i` (the part of the file, `-ss` and `-t`), the copy's own.
 * @param {string} file @param {{ input?: string[], signal?: AbortSignal, onFrame?: (n: number) => void }} [options]
 * @returns {Promise<{ w: number, h: number, times: number[], moves: [number, number, number][] }>}
 */
export function motionOf(file, { input = [], signal, onFrame } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'info', ...input, '-i', file, '-map', '0:v:0', '-an', '-sn', '-dn',
      '-fps_mode', 'passthrough', '-vf', `showinfo=checksum=0,scale=w='if(gte(iw,ih),${SIDE},-2)':h='if(gte(iw,ih),-2,${SIDE})':flags=area,format=gray,showinfo=checksum=0`,
      '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const stop = () => kill(proc);
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    /** @type {number[]} */
    const times = [];
    /** @type {[number, number, number][]} */
    const moves = [];
    let w = 0, h = 0, aw = 0, ah = 0, size = 0, errText = '', lines = '';
    /** @type {Buffer[]} */
    let held = [];
    let heldBytes = 0;
    /** @type {Uint8Array | null} */
    let previous = null;
    const frame = (/** @type {Uint8Array} */ now) => {
      moves.push(previous ? moveBetween(previous, now, aw, ah) : [0, 0, 0]);
      previous = now;
      onFrame?.(moves.length);
    };
    const take = () => {
      if (!size) return;
      while (heldBytes >= size) {
        const all = held.length === 1 ? held[0] : Buffer.concat(held);
        frame(new Uint8Array(all.subarray(0, size)));
        const rest = all.subarray(size);
        held = rest.length ? [rest] : [];
        heldBytes = rest.length;
      }
    };
    proc.stdout.on('data', (/** @type {Buffer} */ d) => { held.push(d); heldBytes += d.length; take(); });
    proc.stderr.on('data', (d) => {
      const text = lines + d;
      const all = text.split('\n');
      lines = all.pop() ?? '';
      for (const line of all) {
        /* each frame told twice (its sums not worked out: a 4K frame's take time): as decoded (the first filter: its
           time and size) and as measured (its size) */
        const shown = /Parsed_showinfo_(\d+).*\bpts_time:\s*(-?[\d.]+(?:e-?\d+)?)/.exec(line);
        if (shown) {
          const decoded = shown[1] === '0';
          if (decoded) times.push(Number(shown[2]));
          const s = /\bs:(\d+)x(\d+)/.exec(line);
          if (s && decoded && !w) { w = Number(s[1]); h = Number(s[2]); }
          if (s && !decoded && !size) { aw = Number(s[1]); ah = Number(s[2]); size = aw * ah; take(); }
        } else if (!/^\s*\[Parsed_|^\s*(Input|Output|Stream|Duration|Metadata|Press|frame=|\s)/.test(line) && errText.length < 2000) errText += `${line}\n`;
      }
    });
    proc.on('error', (e) => { signal?.removeEventListener('abort', stop); reject(e); });
    proc.on('close', (code) => {
      signal?.removeEventListener('abort', stop);
      if (signal?.aborted) { reject(new Error('cancelled')); return; }
      take();
      if (code !== 0 || !w || !moves.length) { reject(new Error(`ffmpeg could not read the video's frames${errText ? `: ${errText.trim().split('\n').pop()}` : ''}`)); return; }
      /* a frame told and not written (the last, as the pipe closed): its time left out */
      times.length = Math.min(times.length, moves.length);
      resolve({ w, h, times, moves: moves.slice(0, times.length) });
    });
  });
}

/* ── one frame's move from the one before ────────────────────────────────── */

/** A grey frame at half its size. @param {Uint8Array} f @param {number} w @param {number} h */
function half(f, w, h) {
  const hw = w >> 1, hh = h >> 1, out = new Uint8Array(hw * hh);
  for (let y = 0; y < hh; y++) {
    for (let x = 0; x < hw; x++) {
      const i = 2 * y * w + 2 * x;
      out[y * hw + x] = (f[i] + f[i + 1] + f[i + w] + f[i + w + 1] + 2) >> 2;
    }
  }
  return out;
}

/**
 * How unlike two frames are where `a`'s part [x0, x1) × [y0, y1) lies over `b` moved by (dx, dy): the mean of their
 * pixels' differences. @param {Uint8Array} a @param {Uint8Array} b @param {number} w @param {number} x0 @param {number} x1
 * @param {number} y0 @param {number} y1 @param {number} dx @param {number} dy
 */
function unlike(a, b, w, x0, x1, y0, y1, dx, dy) {
  let sum = 0;
  for (let y = y0; y < y1; y++) {
    const ra = y * w, rb = (y + dy) * w + dx;
    for (let x = x0; x < x1; x++) sum += Math.abs(a[ra + x] - b[rb + x]);
  }
  return sum / ((x1 - x0) * (y1 - y0));
}

/** Where a curve through three values at -1, 0, 1 is lowest, between -0.5 and 0.5. @param {number} left @param {number} mid @param {number} right */
function between(left, mid, right) {
  const d = left - 2 * mid + right;
  return d > 1e-9 ? Math.max(-0.5, Math.min(0.5, (left - right) / (2 * d))) : 0;
}

/**
 * Frame `b`'s move from frame `a` (each `w` × `h` grey pixels): across and down as parts of the frame, and its turn:
 * found over the whole frame at half its size, then in each of twelve parts of it, the turn and the move fitted to
 * those that agree (one thing moving across the picture is not the camera).
 * @param {Uint8Array} a @param {Uint8Array} b @param {number} w @param {number} h @returns {[number, number, number]}
 */
export function moveBetween(a, b, w, h) {
  const hw = w >> 1, hh = h >> 1;
  const ha = half(a, w, h), hb = half(b, w, h);
  let best = Infinity, gx = 0, gy = 0;
  for (let dy = -REACH; dy <= REACH; dy++) {
    for (let dx = -REACH; dx <= REACH; dx++) {
      const d = unlike(ha, hb, hw, REACH, hw - REACH, REACH, hh - REACH, dx, dy);
      if (d < best) { best = d; gx = dx; gy = dy; }
    }
  }
  /* another picture (a cut, a flash): no move */
  if (best > 40) return [0, 0, 0];
  const cx = 2 * gx, cy = 2 * gy, edge = 2 * REACH + 4;
  const cols = w >= h ? 4 : 3, rows = w >= h ? 3 : 4;
  const bw = Math.floor((w - 2 * edge) / cols), bh = Math.floor((h - 2 * edge) / rows);
  /** @type {{ x: number, y: number, u: number, v: number, weight: number }[]} */
  const parts = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = edge + c * bw, y0 = edge + r * bh, x1 = x0 + bw, y1 = y0 + bh;
      /** @type {number[][]} */
      const seen = [];
      let low = Infinity, ux = 0, uy = 0;
      for (let dy = -3; dy <= 3; dy++) {
        const row = [];
        for (let dx = -3; dx <= 3; dx++) {
          const d = unlike(a, b, w, x0, x1, y0, y1, cx + dx, cy + dy);
          row.push(d);
          if (d < low) { low = d; ux = dx; uy = dy; }
        }
        seen.push(row);
      }
      /* at the edge of where it looked, or flat (a sky, a wall): it says nothing of the camera */
      if (Math.abs(ux) === 3 || Math.abs(uy) === 3) continue;
      const at = (/** @type {number} */ dx, /** @type {number} */ dy) => seen[dy + 3][dx + 3];
      const curve = Math.min(at(ux - 1, uy) + at(ux + 1, uy), at(ux, uy - 1) + at(ux, uy + 1)) - 2 * low;
      if (curve < 0.5) continue;
      parts.push({
        x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2,
        u: cx + ux + between(at(ux - 1, uy), low, at(ux + 1, uy)),
        v: cy + uy + between(at(ux, uy - 1), low, at(ux, uy + 1)),
        weight: curve,
      });
    }
  }
  if (parts.length < 3) return [gx * 2 / w, gy * 2 / h, 0];
  /* the camera's move and turn: what the parts agree on, those far from it left out once */
  const fit = (/** @type {typeof parts} */ ps) => {
    let sw = 0, su = 0, sv = 0, sx = 0, sy = 0;
    for (const p of ps) { sw += p.weight; su += p.weight * p.u; sv += p.weight * p.v; sx += p.weight * p.x; sy += p.weight * p.y; }
    const mx = sx / sw, my = sy / sw, mu = su / sw, mv = sv / sw;
    let num = 0, den = 0;
    for (const p of ps) {
      const x = p.x - mx, y = p.y - my, u = p.u - mu, v = p.v - mv;
      num += p.weight * (x * v - y * u);
      den += p.weight * (x * x + y * y);
    }
    const turn = den > 0 ? num / den : 0;
    /* the move of the frame's middle: what the parts' middle moved, less what the turn moved it */
    return { dx: mu + turn * my, dy: mv - turn * mx, turn };
  };
  let m = fit(parts);
  const near = parts.filter((p) => Math.hypot(p.u - (m.dx - m.turn * p.y), p.v - (m.dy + m.turn * p.x)) < 1.5);
  if (near.length >= 3 && near.length < parts.length) m = fit(near);
  return [m.dx / w, m.dy / h, m.turn];
}

/* ── the path smoothed, each frame's correction ──────────────────────────── */

/** How long the camera's path is smoothed over at `strength` (1–100): a Gaussian's sigma, in seconds. @param {number} strength */
export const smoothSeconds = (strength) => 0.08 + 1.6 * Math.pow(Math.max(1, Math.min(100, strength)) / 100, 1.6);

/**
 * `values` smoothed by a Gaussian of `sigma` samples. Past each end the path goes on as it went (mirrored about its
 * end): a pan keeps its speed to the clip's first and last frames, where holding the end still would slow it.
 * @param {number[]} values @param {number} sigma
 */
function smooth(values, sigma) {
  if (!(sigma > 0.01)) return [...values];
  const reach = Math.ceil(3 * sigma);
  /** @type {number[]} */
  const weights = [];
  for (let k = -reach; k <= reach; k++) weights.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  const n = values.length;
  const at = (/** @type {number} */ i) => {
    if (n === 1) return values[0];
    if (i < 0) return 2 * values[0] - values[Math.min(n - 1, -i)];
    if (i >= n) return 2 * values[n - 1] - values[Math.max(0, 2 * (n - 1) - i)];
    return values[i];
  };
  return values.map((_, i) => {
    let s = 0, sw = 0;
    for (let k = -reach; k <= reach; k++) { s += weights[k + reach] * at(i + k); sw += weights[k + reach]; }
    return s / sw;
  });
}

/**
 * Each frame's correction (`x`, `y`: how far its picture is moved, as parts of its width and height, `turn`: radians
 * turned, clockwise as the picture shows) taking it from the path it was shot on to the path smoothed by `steady`'s
 * strength; with `zoom`, how much it is enlarged so no edge shows (`steady.crop`), or `pad`, how much room is made
 * around it so none of it is cut (`!steady.crop`). A correction that would need it enlarged past MAX_ZOOM is made less.
 * @param {{ w: number, h: number, times: number[], moves: [number, number, number][] }} motion @param {Steady} steady
 * @returns {{ zoom: number, pad: number, x: number[], y: number[], turn: number[] }}
 */
export function steadyPlan(motion, steady) {
  const { w, h, times, moves } = motion;
  const n = moves.length;
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g > 0).sort((p, q) => p - q);
  const frame = gaps.length ? gaps[gaps.length >> 1] : 1 / 30;
  const sigma = smoothSeconds(steady.strength) / frame;
  /* the path, in pixels of the frame (a turn moves a part as far across as down), then smoothed */
  const path = [[0], [0], [0]];
  for (let i = 1; i < n; i++) {
    path[0].push(path[0][i - 1] + moves[i][0] * w);
    path[1].push(path[1][i - 1] + moves[i][1] * h);
    path[2].push(path[2][i - 1] + moves[i][2]);
  }
  const even = path.map((p) => smooth(p, sigma));
  /* how far each frame is from the smooth path: its picture moved and turned back by that */
  let x = path[0].map((p, i) => p - even[0][i]);
  let y = path[1].map((p, i) => p - even[1][i]);
  let turn = path[2].map((p, i) => p - even[2][i]);
  /**
   * Whether frame `i`'s window (w/z × h/z, moved by its correction times `f`) lies within its picture turned back by
   * its correction: each corner of it, where it was in the picture before the turn, inside the picture.
   */
  const fits = (/** @type {number} */ i, /** @type {number} */ z, /** @type {number} */ f) => {
    const ox = x[i] * f, oy = y[i] * f, cos = Math.cos(turn[i] * f), sin = Math.sin(turn[i] * f);
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const qx = (sx * w) / (2 * z) + ox, qy = (sy * h) / (2 * z) + oy;
      if (Math.abs(cos * qx - sin * qy) > w / 2 + 1e-6 || Math.abs(sin * qx + cos * qy) > h / 2 + 1e-6) return false;
    }
    return true;
  };
  /** The least enlargement frame `i` needs with its correction times `f` (Infinity past 4). */
  const need = (/** @type {number} */ i, f = 1) => {
    if (fits(i, 1, f)) return 1;
    if (!fits(i, 4, f)) return Infinity;
    let lo = 1, hi = 4;
    for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (fits(i, mid, f)) hi = mid; else lo = mid; }
    return hi;
  };
  if (steady.crop) {
    /* one that needs more than MAX_ZOOM is corrected less, as much as fits */
    for (let i = 0; i < n; i++) {
      if (need(i) <= MAX_ZOOM) continue;
      let lo = 0, hi = 1;
      for (let k = 0; k < 20; k++) { const mid = (lo + hi) / 2; if (need(i, mid) <= MAX_ZOOM) lo = mid; else hi = mid; }
      x[i] *= lo; y[i] *= lo; turn[i] *= lo;
    }
  }
  let zoom = 1;
  for (let i = 0; i < n; i++) zoom = Math.max(zoom, need(i));
  let pad = 1;
  if (!steady.crop) {
    for (let i = 0; i < n; i++) {
      const spread = Math.abs(Math.sin(turn[i])) * (w + h) / 2;
      pad = Math.max(pad, 1 + 2 * (Math.abs(x[i]) + spread) / w, 1 + 2 * (Math.abs(y[i]) + spread) / h);
    }
    zoom = 1;
  }
  x = x.map((v) => v / w);
  y = y.map((v) => v / h);
  return { zoom: steady.crop ? Math.min(MAX_ZOOM, zoom) : 1, pad: steady.crop ? 1 : pad, x, y, turn };
}

/**
 * The filter that steadies a video as `plan` says (steadyPlan), its frames `w` × `h` at `times`, and the commands it is
 * told each frame (`commands`, a sendcmd file's text, read from `file` in ffmpeg's folder): the picture made larger
 * (cropped) or given room (uncropped), turned, the window of its size moved over it, and made its own size again.
 * `alpha`: what is turned in is clear, not black.
 * @param {{ w: number, h: number, times: number[] }} motion @param {ReturnType<typeof steadyPlan>} plan
 * @param {{ file: string, alpha?: boolean }} options @returns {{ filter: string, commands: string }}
 */
export function steadyFilter({ w, h, times }, plan, { file, alpha = false }) {
  const even = (/** @type {number} */ v) => Math.max(2, Math.round(v / 2) * 2);
  /* the picture the window is moved over: the frame as it is (cropped: the window smaller), or with room around it */
  const iw = plan.pad > 1 ? even(w * plan.pad) : w, ih = plan.pad > 1 ? even(h * plan.pad) : h;
  const ow = plan.pad > 1 ? w : even(w / plan.zoom), oh = plan.pad > 1 ? h : even(h / plan.zoom);
  const turned = plan.turn.some((a) => Math.abs(a) > 2e-4);
  const at = (/** @type {number} */ i) => ({
    x: Math.round((iw - ow) / 2 + plan.x[i] * w),
    y: Math.round((ih - oh) / 2 + plan.y[i] * h),
    a: -plan.turn[i],
  });
  const first = at(0);
  const fill = alpha ? 'black@0' : 'black';
  /* sendcmd before the filters it tells: a frame's command reaches them as that frame does. The first frame's values
     are the filters' own (a frame before any command's time, too) */
  const filter = [
    ...(plan.pad > 1 ? [`pad=w=${iw}:h=${ih}:x=${(iw - w) >> 1}:y=${(ih - h) >> 1}:color=${fill}`] : []),
    `sendcmd=f=${file}`,
    ...(turned ? [`rotate@steady=a=${first.a.toFixed(6)}:c=${fill}`] : []),
    `crop@steady=w=${ow}:h=${oh}:x=${first.x}:y=${first.y}:exact=1`,
    ...(ow !== w || oh !== h ? [`scale=${w}:${h}:flags=bicubic`] : []),
  ];
  /* each frame's command at half the way from the one before, so a time read a hair off still finds its own */
  const lines = times.slice(1).map((t, k) => {
    const { x, y, a } = at(k + 1);
    return `${((times[k] + t) / 2).toFixed(6)} ${turned ? `rotate@steady a ${a.toFixed(6)}, ` : ''}crop@steady x ${x}, crop@steady y ${y};`;
  });
  return { filter: filter.join(','), commands: `${lines.join('\n')}\n` };
}
