// @ts-check
/**
 * A sound whose speed changes over its time (speed-curve.mjs), its pitch kept (or gone with it: CurvedTape), as a file of its own: as long as its clip on
 * the film, to be played and mixed as it is. The clip's clock says which second of the source each moment has, so its
 * sound stays with its picture to within a period of the sound however long the clip is.
 *
 * The source is taken in short windows laid over one another by half: each is found near the place the clock says, where
 * its waveform goes on best from the window before it (a voice is not cut across its periods).
 */
import { spawn } from 'node:child_process';
import { open } from 'node:fs/promises';
import { clockSource } from './speed-curve.mjs';
import { RATE } from './sound-engine.mjs';

/** @typedef {import('./speed-curve.mjs').ClockPoint} ClockPoint */

/** A window, and how far from the clock's place it may be taken: a little more than the period of a low voice (75 Hz). */
const WINDOW = 2048;
const HOP = WINDOW / 2;
const REACH = 640;
/** The search is done on every fourth sample (four made one), then on all of them round the best. */
const COARSE = 4;

const FADE_IN = Float32Array.from({ length: HOP }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / HOP));

/** How alike `n` samples of `a` from `i` are to those of `b` from `j`, every `step`th: -1 to 1. */
function alike(/** @type {Float32Array} */ a, /** @type {number} */ i, /** @type {Float32Array} */ b, /** @type {number} */ j, /** @type {number} */ n) {
  let ab = 0, bb = 1e-9;
  for (let k = 0; k < n; k++) { const y = b[j + k]; ab += a[i + k] * y; bb += y * y; }
  return ab / Math.sqrt(bb);
}

/**
 * Lays a stereo source over a clock, a block at a time: `push` the source's frames as they come (interleaved, at RATE),
 * and take what is ready. It keeps only what the next windows can still ask for.
 */
export class CurvedStretch {
  /** @param {readonly ClockPoint[]} clock @param {number} from the second of the file the first pushed frame is @param {number} frames how many to give */
  constructor(clock, from, frames) {
    this.clock = clock;
    this.from = from;
    this.frames = frames;
    this.given = 0;
    /* the source kept: `base` the frame its first one is */
    this.base = 0;
    this.kept = 0;
    this.pcm = new Float32Array(2 * 65536);
    this.mono = new Float32Array(65536);
    this.ended = false;
    /** the frame the window before this one goes on at, or null before the first */
    this.goesOn = /** @type {number | null} */ (null);
    /** the second half of the window before, still to be laid under the next */
    this.tail = new Float32Array(2 * HOP);
  }

  /** @param {Float32Array} frames interleaved */
  push(frames) {
    const n = frames.length / 2;
    if (this.kept + n > this.mono.length) {
      let size = this.mono.length;
      while (size < this.kept + n) size *= 2;
      const pcm = new Float32Array(2 * size), mono = new Float32Array(size);
      pcm.set(this.pcm.subarray(0, 2 * this.kept)); mono.set(this.mono.subarray(0, this.kept));
      this.pcm = pcm; this.mono = mono;
    }
    this.pcm.set(frames, 2 * this.kept);
    for (let i = 0; i < n; i++) this.mono[this.kept + i] = (frames[2 * i] + frames[2 * i + 1]) / 2;
    this.kept += n;
  }

  /** The place in the source of the window that starts at frame `at` of what is given: its middle, where it is heard most, is where the clock says. */
  place(/** @type {number} */ at) {
    const place = Math.max(0, Math.round((clockSource(this.clock, (at + HOP) / RATE) - this.from) * RATE) - HOP);
    /* the source's last frames are the last ones given */
    return this.ended ? Math.max(0, Math.min(place, this.base + this.kept - Math.min(HOP, this.frames - at))) : place;
  }

  /** The next stretch of what is given, interleaved, or null when the source has not come so far. @returns {Float32Array | null} */
  take() {
    if (this.given >= this.frames) return null;
    const want = this.place(this.given);
    if (!this.ended && want + REACH + WINDOW > this.base + this.kept) return null;
    const at = this.goesOn == null ? want : this.near(want, this.goesOn);
    const out = new Float32Array(2 * Math.min(HOP, this.frames - this.given));
    const from = at - this.base;
    const read = (/** @type {number} */ i) => (i >= 0 && i < 2 * this.kept ? this.pcm[i] : 0);
    for (let i = 0; i < out.length / 2; i++) {
      const w = this.goesOn == null ? 1 : FADE_IN[i];
      out[2 * i] = this.tail[2 * i] + w * read(2 * (from + i));
      out[2 * i + 1] = this.tail[2 * i + 1] + w * read(2 * (from + i) + 1);
    }
    for (let i = 0; i < HOP; i++) {
      const w = 1 - FADE_IN[i];
      this.tail[2 * i] = w * read(2 * (from + HOP + i));
      this.tail[2 * i + 1] = w * read(2 * (from + HOP + i) + 1);
    }
    this.goesOn = at + HOP;
    this.given += out.length / 2;
    this.forget(Math.min(this.goesOn, this.place(this.given) - REACH));
    return out;
  }

  /** Where near `want` the source goes on best from `goesOn`: there itself when it is as near as that. */
  near(/** @type {number} */ want, /** @type {number} */ goesOn) {
    if (Math.abs(goesOn - want) <= HOP / 32) return goesOn;
    const model = goesOn - this.base;
    /* past either end there is nothing to compare with */
    if (model < 0 || model + HOP > this.kept) return want;
    const lo = Math.max(want - REACH, this.base), hi = Math.min(want + REACH, this.base + this.kept - HOP);
    if (!(hi > lo)) return want;
    const n = HOP / COARSE;
    const few = (/** @type {number} */ from, /** @type {number} */ count) => {
      const a = new Float32Array(count);
      for (let i = 0; i < count; i++) { const k = from + COARSE * i; a[i] = (this.mono[k] + this.mono[k + 1] + this.mono[k + 2] + this.mono[k + 3]) / COARSE; }
      return a;
    };
    const wantFew = few(model, n), places = few(lo - this.base, Math.floor((hi - lo) / COARSE) + n);
    let best = want, score = -Infinity;
    for (let k = 0; k + n <= places.length; k++) {
      const s = alike(wantFew, 0, places, k, n);
      if (s > score) { score = s; best = lo + COARSE * k; }
    }
    score = -Infinity;
    const round = best;
    for (let at = Math.max(lo, round - COARSE); at <= Math.min(hi, round + COARSE); at++) {
      const s = alike(this.mono, model, this.mono, at - this.base, HOP);
      if (s > score) { score = s; best = at; }
    }
    return best;
  }

  /** Lets go of what is before frame `at` of the source. */
  forget(/** @type {number} */ at) {
    const drop = Math.min(at - this.base, this.kept);
    if (drop < 32768) return;
    this.pcm.copyWithin(0, 2 * drop, 2 * this.kept);
    this.mono.copyWithin(0, drop, this.kept);
    this.base += drop;
    this.kept -= drop;
  }
}

/** A tape's playing: how many of a wave's zero crossings are read on each side of a moment, and at most how many samples. */
const CROSSINGS = 12, WIDEST = 240;
/** sin(πx)/(πx) for x from 0 to CROSSINGS, and the window over it (0 its middle, 1 its end), by steps. */
const FINE = 512;
const WAVE = Float32Array.from({ length: CROSSINGS * FINE + 2 }, (_, i) => (i ? Math.sin((Math.PI * i) / FINE) / ((Math.PI * i) / FINE) : 1));
const OVER = Float32Array.from({ length: FINE + 2 }, (_, i) => 0.5 + 0.5 * Math.cos((Math.PI * Math.min(i, FINE)) / FINE));

/**
 * A stereo source laid over a clock as a tape is played: its pitch goes up and down with its speed. What would be too
 * high to be heard at the speed it is played at is left out, so it does not come back as another sound. Fed and taken
 * from as CurvedStretch is.
 */
export class CurvedTape extends CurvedStretch {
  /** Where in the source, in frames, what is given at frame `at` is. @param {number} at */
  read(at) { return (clockSource(this.clock, at / RATE) - this.from) * RATE; }

  /** @returns {Float32Array | null} */
  take() {
    if (this.given >= this.frames) return null;
    const n = Math.min(HOP, this.frames - this.given), last = this.read(this.given + n);
    if (!this.ended && last + WIDEST + 2 > this.base + this.kept) return null;
    const out = new Float32Array(2 * n), step = 16;
    for (let i = 0; i < n; i += step) {
      const a = this.read(this.given + i), v = Math.max(1e-6, (this.read(this.given + i + step) - a) / step);
      const k = Math.min(1, 1 / v), half = Math.min(WIDEST, CROSSINGS / k);
      for (let j = i; j < Math.min(n, i + step); j++) {
        const x = a + (j - i) * v - this.base;
        let l = 0, r = 0, whole = 0;
        for (let m = Math.ceil(x - half); m <= x + half; m++) {
          const d = Math.abs(m - x), u = d * k * FINE, w = (d / half) * FINE;
          const g = WAVE[u | 0] * OVER[w | 0];
          whole += g;
          if (m >= 0 && m < this.kept) { l += g * this.pcm[2 * m]; r += g * this.pcm[2 * m + 1]; }
        }
        out[2 * j] = l / whole; out[2 * j + 1] = r / whole;
      }
    }
    this.given += n;
    this.forget(Math.floor(last) - WIDEST - 2);
    return out;
  }
}

/** The clock of a clip played backwards, for its source read backwards: both from the far end. */
const mirrored = (/** @type {readonly ClockPoint[]} */ clock, /** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ length) =>
  clock.map(([t, s, v]) => /** @type {ClockPoint} */ ([length - t, from + to - s, v])).reverse();

/** A WAV's head: stereo floats at RATE. @param {number} frames */
function wavHead(frames) {
  const size = frames * 8, head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(Math.min(0xffffffff, 36 + size), 4); head.write('WAVEfmt ', 8, 'latin1');
  head.writeUInt32LE(16, 16); head.writeUInt16LE(3, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 8, 28); head.writeUInt16LE(8, 32); head.writeUInt16LE(32, 34);
  head.write('data', 36, 'latin1'); head.writeUInt32LE(Math.min(0xffffffff, size), 40);
  return head;
}

/**
 * The sound of [from, to) of a file over a clock, `length` seconds long, written as a WAV at `out`. `args`: ffmpeg's input
 * options and filters that decode that part alone (backwards when `reverse`), stereo, at RATE. `tape`: its pitch goes with
 * its speed.
 * @param {{ args: string[], from: number, to: number, clock: readonly ClockPoint[], length: number, reverse?: boolean, tape?: boolean, out: string, signal?: AbortSignal }} job
 */
export async function writeCurvedSound({ args, from, to, clock, length, reverse = false, tape = false, out, signal }) {
  signal?.throwIfAborted();
  const frames = Math.round(length * RATE);
  const stretch = new (tape ? CurvedTape : CurvedStretch)(reverse ? mirrored(clock, from, to, length) : clock, from, frames);
  const proc = spawn('ffmpeg', ['-v', 'error', '-nostdin', ...args, '-f', 'f32le', '-ar', String(RATE), '-ac', '2', 'pipe:1'],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let said = '';
  proc.stderr.on('data', (d) => { said = (said + d).slice(-4000); });
  const ended = new Promise((ok, fail) => {
    proc.on('error', (e) => fail(new Error(`ffmpeg: ${/** @type {any} */ (e).code === 'ENOENT' ? 'not found on the PATH' : e.message}`)));
    proc.on('close', (code) => (code === 0 ? ok(undefined) : fail(new Error(`ffmpeg: ${said.trim() || `exit ${code}`}`))));
  });
  ended.catch(() => {});
  const cancel = () => proc.kill();
  signal?.addEventListener('abort', cancel, { once: true });
  const file = await open(out, 'w');
  try {
    await file.write(wavHead(frames));
    /** @type {Float32Array[]} */
    let ready = [];
    let size = 0;
    const save = async () => {
      if (!size) return;
      const all = new Float32Array(size);
      let at = 0;
      for (const part of ready) { all.set(part, at); at += part.length; }
      await file.write(Buffer.from(all.buffer));
      ready = []; size = 0;
    };
    const drain = async () => {
      for (let part = stretch.take(); part; part = stretch.take()) {
        ready.push(part); size += part.length;
        if (size >= 1 << 18) await save();
      }
    };
    /** bytes of a frame whose rest is still to come */
    let over = Buffer.alloc(0);
    for await (const chunk of proc.stdout) {
      const bytes = over.length ? Buffer.concat([over, chunk]) : chunk;
      const whole = bytes.length - (bytes.length % 8);
      const pcm = new Float32Array(whole / 4);
      Buffer.from(pcm.buffer).set(bytes.subarray(0, whole));
      over = Buffer.from(bytes.subarray(whole));
      stretch.push(pcm);
      await drain();
    }
    signal?.throwIfAborted();
    await ended;
    stretch.ended = true;
    await drain();
    await save();
  } finally {
    signal?.removeEventListener('abort', cancel);
    if (proc.exitCode == null) proc.kill();
    await file.close();
  }
}
