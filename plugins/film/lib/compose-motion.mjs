// @ts-check
/**
 * Evaluates simple CSS `@keyframes` animations (`opacity`, `scale`, `translate`) extracted from Chromium's Web
 * Animations API (`el.getAnimations()`), so `compose.mjs` can render animated footage clips (fades, zooms, shakes)
 * directly in FFmpeg/CUDA instead of falling back to Chromium screenshots.
 */
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * @typedef {{ offset: number, easing: string, opacity?: number, scale?: [number, number], translate?: [{ kind: 'px' | 'pct', v: number }, { kind: 'px' | 'pct', v: number }] }} MotionFrame
 * @typedef {{ duration: number, delay: number, fill: string, keyframes: MotionFrame[] }} MotionTrack
 * @typedef {{ opacity: number, sx: number, sy: number, tx: number, ty: number }} MotionSample
 */

const NAMED_BEZIER = /** @type {Record<string, [number, number, number, number]>} */ ({
  ease: [0.25, 0.1, 0.25, 1.0],
  'ease-in': [0.42, 0.0, 1.0, 1.0],
  'ease-out': [0.0, 0.0, 0.58, 1.0],
  'ease-in-out': [0.42, 0.0, 0.58, 1.0],
});

/**
 * Evaluates a CSS timing function at progress `x` in [0, 1].
 * Supports `linear`, named keywords (`ease`, `ease-in`, `ease-out`, `ease-in-out`) and `cubic-bezier(x1,y1,x2,y2)`.
 * @param {string} easing @param {number} x
 */
export function evalEasing(easing, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const e = String(easing || 'linear').trim().toLowerCase();
  if (e === 'linear') return x;
  let pts = NAMED_BEZIER[e];
  if (!pts) {
    const m = /^cubic-bezier\(\s*([\d.e+-]+)\s*,\s*([\d.e+-]+)\s*,\s*([\d.e+-]+)\s*,\s*([\d.e+-]+)\s*\)$/.exec(e);
    if (!m) return x;
    pts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  }
  const [x1, y1, x2, y2] = pts;
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sampleX = (/** @type {number} */ t) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (/** @type {number} */ t) => ((ay * t + by) * t + cy) * t;
  const derivX = (/** @type {number} */ t) => (3 * ax * t + 2 * bx) * t + cx;
  /* Newton-Raphson with bisection fallback */
  let t = x;
  for (let i = 0; i < 8; i++) {
    const err = sampleX(t) - x;
    if (Math.abs(err) < 1e-6) return sampleY(t);
    const d = derivX(t);
    if (Math.abs(d) < 1e-6) break;
    t -= err / d;
  }
  let lo = 0, hi = 1;
  t = x;
  for (let i = 0; i < 20; i++) {
    const v = sampleX(t);
    if (Math.abs(v - x) < 1e-6) break;
    if (v < x) lo = t; else hi = t;
    t = (lo + hi) * 0.5;
  }
  return sampleY(t);
}

/**
 * Evaluates a clip's extracted CSS animation tracks at `localSec` (seconds since clip start), returning opacity, scale,
 * and translation in output pixels (`box` in CSS stage pixels, multiplied by `scale` for output pixels).
 * @param {MotionTrack[] | null | undefined} tracks @param {number} localSec
 * @param {{ w: number, h: number }} box @param {number} outScale
 * @returns {MotionSample}
 */
export function evalMotion(tracks, localSec, box, outScale) {
  let opacity = 1, sx = 1, sy = 1, tx = 0, ty = 0;
  if (!tracks?.length) return { opacity, sx, sy, tx, ty };
  const tMs = localSec * 1000;
  const toPx = (/** @type {{ kind: 'px' | 'pct', v: number }} */ o, /** @type {number} */ dim) => (o.kind === 'pct' ? o.v * dim * outScale : o.v * outScale);
  for (const track of tracks) {
    const { duration, delay, fill, keyframes } = track;
    if (!keyframes.length) continue;
    let p;
    if (tMs < delay) {
      if (fill !== 'backwards' && fill !== 'both') continue;
      p = 0;
    } else if (duration <= 0 || tMs >= delay + duration) {
      if (fill !== 'forwards' && fill !== 'both') continue;
      p = 1;
    } else {
      p = (tMs - delay) / duration;
    }
    const sampleProp = (/** @type {'opacity' | 'scale' | 'translate'} */ prop) => {
      const ks = keyframes.filter((k) => k[prop] !== undefined);
      if (!ks.length) return undefined;
      /* Find bracketing keyframes */
      let a = ks[0], b = ks[ks.length - 1];
      if (p <= a.offset) return a[prop];
      if (p >= b.offset) return b[prop];
      for (let i = 0; i < ks.length - 1; i++) {
        if (p >= ks[i].offset && p <= ks[i + 1].offset) { a = ks[i]; b = ks[i + 1]; break; }
      }
      const span = b.offset - a.offset;
      const frac = span > 0 ? evalEasing(a.easing, (p - a.offset) / span) : 1;
      if (prop === 'opacity') {
        const va = /** @type {number} */ (a.opacity), vb = /** @type {number} */ (b.opacity);
        return va + (vb - va) * frac;
      }
      if (prop === 'scale') {
        const va = /** @type {[number, number]} */ (a.scale), vb = /** @type {[number, number]} */ (b.scale);
        return [va[0] + (vb[0] - va[0]) * frac, va[1] + (vb[1] - va[1]) * frac];
      }
      const va = /** @type {[{ kind: 'px' | 'pct', v: number }, { kind: 'px' | 'pct', v: number }]} */ (a.translate);
      const vb = /** @type {[{ kind: 'px' | 'pct', v: number }, { kind: 'px' | 'pct', v: number }]} */ (b.translate);
      const ax = toPx(va[0], box.w), bx = toPx(vb[0], box.w);
      const ay = toPx(va[1], box.h), by = toPx(vb[1], box.h);
      return [ax + (bx - ax) * frac, ay + (by - ay) * frac];
    };
    const op = /** @type {number | undefined} */ (sampleProp('opacity'));
    if (op !== undefined) opacity = Math.max(0, Math.min(1, op));
    const sc = /** @type {[number, number] | undefined} */ (sampleProp('scale'));
    if (sc !== undefined) { sx = sc[0]; sy = sc[1]; }
    const tr = /** @type {[number, number] | undefined} */ (sampleProp('translate'));
    if (tr !== undefined) { tx = tr[0]; ty = tr[1]; }
  }
  return { opacity, sx, sy, tx, ty };
}

/**
 * Samples a layer's motion across `frames` starting at `localStartSec` (in steps of `1 / fps`) and classifies whether
 * this chunk is completely static, fades only, and/or zooms/translates.
 * @param {MotionTrack[] | null | undefined} tracks @param {number} localStartSec @param {number} frames @param {number} fps
 * @param {{ w: number, h: number }} box @param {number} outScale
 */
export function samplePieceMotion(tracks, localStartSec, frames, fps, box, outScale) {
  if (!tracks?.length) return null;
  /** @type {MotionSample[]} */
  const samples = new Array(frames);
  let hasFade = false, hasSpatial = false, maxTx = 0, maxTy = 0;
  for (let i = 0; i < frames; i++) {
    const s = evalMotion(tracks, localStartSec + i / fps, box, outScale);
    samples[i] = s;
    if (Math.abs(s.opacity - 1) > 1e-3) hasFade = true;
    if (Math.abs(s.sx - 1) > 1e-4 || Math.abs(s.sy - 1) > 1e-4 || Math.abs(s.tx) > 0.25 || Math.abs(s.ty) > 0.25) hasSpatial = true;
    if (Math.abs(s.tx) > maxTx) maxTx = Math.abs(s.tx);
    if (Math.abs(s.ty) > maxTy) maxTy = Math.abs(s.ty);
  }
  if (!hasFade && !hasSpatial) return null;
  return { samples, hasFade, hasSpatial, maxTx, maxTy };
}

/**
 * Builds the FFmpeg filter fragment (and optional `sendcmd` temp file) to apply per-frame zoom/shake (`pad` + `crop` +
 * `scale`) and/or opacity (`colorchannelmixer`) to a piece of size `w × h` (its working pixel resolution).
 * When `frames === 1`, emits inline static filters with no temp file.
 * @param {{ samples: MotionSample[], hasFade: boolean, hasSpatial: boolean, maxTx: number, maxTy: number }} motion
 * @param {{ w: number, h: number, fps: number, ground: string, alphaFade: boolean, tag: string }} opts
 * @returns {{ filters: string, tempFile?: string, hasAlpha: boolean }}
 */
export function buildMotionFilter(motion, { w, h, fps, ground, alphaFade, tag }) {
  const { samples, hasFade, hasSpatial, maxTx, maxTy } = motion;
  const padX = hasSpatial ? Math.ceil(maxTx) + 4 : 0;
  const padY = hasSpatial ? Math.ceil(maxTy) + 4 : 0;
  const pw = w + 2 * padX, ph = h + 2 * padY;
  const cropRect = (/** @type {MotionSample} */ s) => {
    const sx = Math.max(1, s.sx), sy = Math.max(1, s.sy);
    const cw = Math.max(2, Math.min(pw, Math.round(w / sx)));
    const ch = Math.max(2, Math.min(ph, Math.round(h / sy)));
    const cx = Math.max(0, Math.min(pw - cw, Math.round(padX + w / 2 - (w / 2 + s.tx) / sx)));
    const cy = Math.max(0, Math.min(ph - ch, Math.round(padY + h / 2 - (h / 2 + s.ty) / sy)));
    return { cw, ch, cx, cy };
  };
  const parts = [];
  const hasAlpha = hasFade && alphaFade;
  if (samples.length === 1) {
    const s = samples[0];
    if (hasSpatial) {
      const r = cropRect(s);
      parts.push(`pad=${pw}:${ph}:${padX}:${padY}:color=${ground}`, `crop=${r.cw}:${r.ch}:${r.cx}:${r.cy}`, `scale=${w}:${h}:flags=bilinear`);
    }
    if (hasFade) {
      const op = s.opacity.toFixed(5);
      if (alphaFade) parts.push('format=gbrap', `colorchannelmixer=aa=${op}`);
      else parts.push(`colorchannelmixer=rr=${op}:gg=${op}:bb=${op}`);
    }
    return { filters: parts.join(','), hasAlpha };
  }
  const zName = `crop@z${tag}`;
  const fName = `colorchannelmixer@f${tag}`;
  const lines = [];
  let prevKey = '';
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const cmds = [];
    if (hasSpatial) {
      const r = cropRect(s);
      cmds.push(`${zName} w ${r.cw}`, `${zName} h ${r.ch}`, `${zName} x ${r.cx}`, `${zName} y ${r.cy}`);
    }
    if (hasFade) {
      const op = s.opacity.toFixed(4);
      if (alphaFade) cmds.push(`${fName} aa ${op}`);
      else cmds.push(`${fName} rr ${op}`, `${fName} gg ${op}`, `${fName} bb ${op}`);
    }
    const key = cmds.join(', ');
    if (key === prevKey) continue;
    prevKey = key;
    /* Trigger slightly before frame i's PTS so floating-point rounding never delays a frame's update */
    const at = i === 0 ? '0' : Math.max(0, (i - 0.5) / fps).toFixed(6);
    lines.push(`${at} ${key};`);
  }
  const tempFile = join(tmpdir(), `of-motion-${process.pid}-${randomBytes(6).toString('hex')}.txt`);
  writeFileSync(tempFile, `${lines.join('\n')}\n`);
  const escaped = tempFile.replace(/\\/g, '/').replace(/:/g, '\\:');
  if (hasSpatial) parts.push(`pad=${pw}:${ph}:${padX}:${padY}:color=${ground}`);
  if (hasAlpha) parts.push('format=gbrap');
  parts.push(`sendcmd=f='${escaped}'`);
  if (hasSpatial) {
    const r0 = cropRect(samples[0]);
    parts.push(`${zName}=${r0.cw}:${r0.ch}:${r0.cx}:${r0.cy}`, `scale=${w}:${h}:flags=bilinear`);
  }
  if (hasFade) {
    const op0 = samples[0].opacity.toFixed(4);
    if (alphaFade) parts.push(`${fName}=aa=${op0}`);
    else parts.push(`${fName}=rr=${op0}:gg=${op0}:bb=${op0}`);
  }
  return { filters: parts.join(','), tempFile, hasAlpha };
}
