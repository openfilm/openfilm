/**
 * What a clip's sound can go through before it is mixed (sound-engine.mjs clipChain), each a processor by its name:
 *
 *   channels   { take?: 'left' | 'right' | 'both' | 'swap', balance?: -1 … 1 }   which side is heard, and where from
 *   voice-clean { amount: 0 … 1 }                rumble and quiet sounds between phrases reduced
 *   clean      { noise?: 0 … 1, echo?: 0 … 1 }     steady noise and a room's echo taken down
 *   voice      { amount: 0 … 1 }                   speech made clear and even
 *   shift      { pitch?, timbre?: semitones }      a voice higher or lower, its mouth smaller or larger
 *   spoken     { hz?, timbre? }                    a voice on one note, a machine's, or on none, a whisper
 *   ring       { hz, depth: 0 … 1 }                a tone multiplied into it
 *   copies     { copies, own?, shake?, shakeHz? }  copies of it a little late, swaying: a tremble, a crowd
 *   equalizer  { low?, mid?, high?: dB }
 *   place      { place: a name of PLACE_NAMES, amount: 0 … 1 }   a room it is in, or a device it comes out of
 *   only       { from, to: frames }                nothing but what is between them; the engine's own, before what rings on
 *
 * As the rest of the engine it is pure JavaScript over blocks of samples, the same in the preview's worklet and in the
 * export. A processor may look ahead (`latency`: the frames between a sample going in and coming out) and may hold on
 * to what it heard (`memory`: how many frames back it matters); who runs the chain feeds it that much before, and takes
 * what comes out that much later (clipChain). Whatever goes by the clock (a window's place, an oscillator's turn)
 * goes by the clip's own frames, `at` the first one given, so a chain started in the middle of a clip is where one
 * started at its beginning is there.
 */
import { fourier } from './sound-fourier.mjs';

/** The remainder of `a` by `b`, never below 0. @param {number} a @param {number} b */
const mod = (a, b) => ((a % b) + b) % b;
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => (v < lo ? lo : v > hi ? hi : v);

/* ── windows ─────────────────────────────────────────────────────────────── */

/**
 * A sound taken in overlapping windows of `size` frames, one every `hop`, worked on (`window`) and put back together:
 * what comes out of a window that is not changed is the sound itself, `size` frames later.
 */
class Windowed {
  /** @param {number} size @param {number} hop @param {number} at */
  constructor(size, hop, at) {
    this.size = size;
    this.hop = hop;
    /** the frames of the hop being taken in that are here, and which hop of the clip it is */
    this.filled = mod(at, hop);
    this.turn = Math.floor(at / hop);
    /** the last frames in and the next ones out, each round and round in whole hops: at least a window of them */
    this.round = hop * Math.ceil(size / hop);
    this.inL = new Float64Array(this.round);
    this.inR = new Float64Array(this.round);
    this.outL = new Float64Array(this.round);
    this.outR = new Float64Array(this.round);
    this.w = 0;
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
  }

  /** The window's shape, over `size` frames, going in and coming out: their product is a Hann's. */
  shape() { return halfSine(this.size); }

  /** @param {Float32Array} inL @param {Float32Array} inR @param {Float32Array} outL @param {Float32Array} outR */
  process(inL, inR, outL, outR) {
    const { hop } = this;
    for (let i = 0; i < inL.length;) {
      const n = Math.min(inL.length - i, hop - this.filled);
      for (let j = i, w = this.w + this.filled; j < i + n; j++, w++) {
        const l = inL[j], r = inR[j];
        outL[j] = this.outL[w];
        outR[j] = this.outR[w];
        this.outL[w] = 0;
        this.outR[w] = 0;
        this.inL[w] = l;
        this.inR[w] = r;
      }
      this.filled += n;
      i += n;
      if (this.filled === hop) {
        this.filled = 0;
        this.turn += 1;
        this.w = (this.w + hop) % this.round;
        this.window();
      }
    }
  }

  /** The last `size` frames, shaped, into `re` (left) and `im` (right). */
  take() {
    const { size, round, re, im, inL, inR } = this, shape = this.shape();
    for (let i = 0, w = (this.w + round - size) % round; i < size; i++, w = w + 1 === round ? 0 : w + 1) {
      re[i] = inL[w] * shape[i];
      im[i] = inR[w] * shape[i];
    }
  }

  /** `re`, `im` shaped and added to what comes out, `gain` as loud. @param {number} gain */
  give(gain) {
    const { size, round, re, im, outL, outR } = this, shape = this.shape();
    for (let i = 0, w = this.w; i < size; i++, w = w + 1 === round ? 0 : w + 1) {
      const g = shape[i] * gain;
      outL[w] += re[i] * g;
      outR[w] += im[i] * g;
    }
  }

  /** One window, `size` frames ending with the last one taken in. */
  window() {}
}

/** @type {Map<number, Float64Array>} */
const shapes = new Map();
/** Half a sine over `size` frames. @param {number} size */
function halfSine(size) {
  let s = shapes.get(size);
  if (!s) shapes.set(size, s = Float64Array.from({ length: size }, (_, i) => Math.sin((Math.PI * i) / size)));
  return s;
}

/* ── noise and echo ──────────────────────────────────────────────────────── */

/** Windows of 43 ms, one every 11 ms. */
const CLEAN_SIZE = 2048, CLEAN_HOP = 512;
/** How many windows a frequency's level is the mean of when its quietest is looked for, and how many of those a stretch has. */
const FLOOR_MEAN = 8, FLOOR_STRETCH = 8;
/** The noise is what a frequency never falls under over this many stretches: 0.85 s, half before the sound cleaned, half after. */
const FLOOR_STRETCHES = 10;
/** The windows after it a window waits for, to be cleaned of a noise heard on both sides of it. */
const CLEAN_AHEAD = 40;
/** The quietest of so many means of a steady noise is this much under its level: one noise of its own on each side, and the same one on both. */
const FLOOR_UNDER = 2.34, FLOOR_UNDER_MONO = 3.5;
/** A frequency holds a sound when what is around it, so many windows on both sides, is this much over its noise: not under the first, surely over the second. */
const PRESENT = 4, PRESENT_FROM = 1.4, PRESENT_SURE = 2.2;
/** The windows of a room's echo: from 5 (its first reflections are part of a voice) to 29 before, each this much under the one after. */
const ECHO_FROM = 5, ECHO_WINDOWS = 24, ECHO_FALL = 0.72;
/** Samples of nothing at all, so many in a row at an edge of a hop: no sound was there (a clip's end), not a very quiet one. */
const NOTHING = 64;

class Clean extends Windowed {
  /** @param {{ noise?: number, echo?: number }} step @param {number} rate @param {number} at */
  constructor({ noise = 0, echo = 0 }, rate, at) {
    super(CLEAN_SIZE, CLEAN_HOP, at);
    this.noise = clamp(noise, 0, 1);
    this.echo = clamp(echo, 0, 1);
    const bins = CLEAN_SIZE / 2 + 1;
    this.bins = bins;
    this.latency = CLEAN_SIZE + CLEAN_AHEAD * CLEAN_HOP;
    /* what a window's noise is told by goes back this many hops from the last one taken in, which is `latency` after */
    this.memory = (FLOOR_STRETCHES * FLOOR_STRETCH + FLOOR_STRETCH + FLOOR_MEAN + CLEAN_SIZE / CLEAN_HOP) * CLEAN_HOP - this.latency;
    /** the windows taken in and not given back yet, and each one's power by frequency (both sides) */
    this.held = CLEAN_AHEAD + 1;
    this.res = new Float32Array(this.held * CLEAN_SIZE);
    this.ims = new Float32Array(this.held * CLEAN_SIZE);
    this.kept = CLEAN_AHEAD + ECHO_FROM + ECHO_WINDOWS + 1;
    this.power = new Float64Array(this.kept * bins);
    /** how alike each window's two sides were, 0 to 1 (at every frequency as much, however quiet) */
    this.alike = new Float64Array(this.kept);
    /** how many hops in a row had a sound in them, up to this one */
    this.alive = 0;
    /** the lowest mean of each stretch of windows, by frequency: Infinity for a stretch without a sound */
    this.lows = new Float64Array(FLOOR_STRETCHES * bins).fill(Infinity);
    this.low = new Float64Array(bins).fill(Infinity);
    this.floor = new Float64Array(bins);
    this.mean = new Float64Array(bins);
    this.tail = new Float64Array(bins);
    this.sum = new Float64Array(bins + 1);
    this.around = new Float64Array(bins + 1);
    this.noises = new Float64Array(bins + 1);
    this.gain = new Float64Array(bins);
  }

  /** Whether the hop just taken in has a sound all along: nothing at all at one of its ends is where there is none. */
  sounds() {
    const { round, hop, inL, inR } = this;
    const from = (this.w + round - hop) % round;
    let a = 0, b = 0;
    while (a < NOTHING && inL[from + a] === 0 && inR[from + a] === 0) a++;
    while (b < NOTHING && inL[from + hop - 1 - b] === 0 && inR[from + hop - 1 - b] === 0) b++;
    return a < NOTHING && b < NOTHING;
  }

  window() {
    const { size, bins, power, res, ims, re, im } = this;
    const n = this.turn;
    this.take();
    fourier(size).forward(re, im);
    const slot = mod(n, this.held) * size, p = mod(n, this.kept) * bins;
    res.set(re, slot);
    ims.set(im, slot);
    for (let k = 0; k < bins; k++) {
      const m = k ? size - k : 0;
      power[p + k] = (re[k] * re[k] + im[k] * im[k] + re[m] * re[m] + im[m] * im[m]) / 2;
    }
    this.alive = this.sounds() ? this.alive + 1 : 0;
    if (this.noise > 0) {
      this.alike[mod(n, this.kept)] = this.likeness();
      this.listen(n);
    }
    const o = n - CLEAN_AHEAD;
    this.weigh(o);
    const back = mod(o, this.held) * size, g = this.gain;
    for (let k = 0; k < bins; k++) {
      const m = k ? size - k : 0, v = g[k];
      re[k] = res[back + k] * v;
      im[k] = ims[back + k] * v;
      if (m !== k) { re[m] = res[back + m] * v; im[m] = ims[back + m] * v; }
    }
    fourier(size).inverse(re, im);
    this.give(0.5 * 10 ** ((1.7 * this.echo) / 20));
  }

  /** How alike the window's two sides are (still in `re` and `im`): each frequency's agreement, all counted the same. */
  likeness() {
    const { size, bins, re, im } = this;
    let a = 0, b = 0, count = 0;
    for (let k = 1; k < bins - 1; k++) {
      const m = size - k;
      const lr = re[k] + re[m], li = im[k] - im[m], rr = im[k] + im[m], ri = re[m] - re[k];
      const each = Math.sqrt((lr * lr + li * li) * (rr * rr + ri * ri));
      if (!(each > 0)) continue;
      a += (lr * rr + li * ri) / each;
      b += (li * rr - lr * ri) / each;
      count += 1;
    }
    /* a sound on one side only is one noise, as the same on both is */
    return count ? Math.sqrt(a * a + b * b) / count : 1;
  }

  /** The window `n` heard for its noise: each frequency's mean over the last few, and the lowest of those lately. @param {number} n */
  listen(n) {
    const { bins, power, low, lows, mean, floor, kept } = this;
    const turn = mod(n, FLOOR_STRETCH);
    if (turn === 0) low.fill(Infinity);
    if (this.alive >= FLOOR_MEAN + CLEAN_SIZE / CLEAN_HOP - 1) {
      mean.fill(0);
      for (let j = 0; j < FLOOR_MEAN; j++) {
        const at = mod(n - j, kept) * bins;
        for (let k = 0; k < bins; k++) mean[k] += power[at + k];
      }
      for (let k = 0; k < bins; k++) if (mean[k] < low[k]) low[k] = mean[k];
    }
    if (turn === FLOOR_STRETCH - 1) lows.set(low, mod(Math.floor(n / FLOOR_STRETCH), FLOOR_STRETCHES) * bins);
    /* the noise: the lowest of the stretches there are, and of the one going on, a little evened out between frequencies */
    mean.set(low);
    for (let at = 0; at < lows.length; at += bins) for (let k = 0; k < bins; k++) if (lows[at + k] < mean[k]) mean[k] = lows[at + k];
    let alike = 0;
    for (let j = 0; j < FLOOR_MEAN; j++) alike += this.alike[mod(n - j, kept)];
    const up = (FLOOR_UNDER + (FLOOR_UNDER_MONO - FLOOR_UNDER) * (alike / FLOOR_MEAN)) / FLOOR_MEAN;
    for (let k = 0; k < bins; k++) mean[k] = mean[k] === Infinity ? 0 : mean[k] * up;
    floor[0] = mean[0];
    floor[bins - 1] = mean[bins - 1];
    for (let k = 1; k < bins - 1; k++) floor[k] = (mean[k - 1] + 2 * mean[k] + mean[k + 1]) / 4;
  }

  /** How much of each frequency of window `o` is let through. @param {number} o */
  weigh(o) {
    const { bins, power, floor, sum, gain, tail, noise, echo, kept } = this;
    gain.fill(1);
    if (!(noise > 0 || echo > 0)) return;
    /* a frequency's level: over five windows, itself in the middle, and over more of its neighbours the higher it is */
    const [a2, a1, a0, b1, b2] = [-2, -1, 0, 1, 2].map((j) => mod(o + j, kept) * bins);
    let total = 0;
    for (let k = 0; k < bins; k++) {
      total += (power[a2 + k] + 2 * power[a1 + k] + 3 * power[a0 + k] + 2 * power[b1 + k] + power[b2 + k]) / 9;
      sum[k + 1] = total;
    }
    const level = this.mean;
    for (let k = 0; k < bins; k++) {
      const wide = 1 + (k >> 6), a = k < wide ? 0 : k - wide, b = k + wide >= bins ? bins : k + wide + 1;
      level[k] = (sum[b] - sum[a]) / (b - a);
    }
    if (noise > 0) {
      const over = 1 + 1.1 * noise, least = 10 ** ((-30 * noise) / 20);
      /* whether anything but the noise is there at all: over nine windows and a wider stretch of frequencies, where a
         noise's own ups and downs even out (let through one by one, they are the chirps a noise is taken down to) */
      const { around, noises } = this;
      around.fill(0);
      for (let j = -PRESENT; j <= PRESENT; j++) {
        const at = mod(o + j, kept) * bins;
        for (let k = 0; k < bins; k++) around[k + 1] += power[at + k];
      }
      for (let k = 0; k < bins; k++) {
        around[k + 1] = around[k] + around[k + 1] / (2 * PRESENT + 1);
        noises[k + 1] = noises[k] + floor[k];
      }
      for (let k = 0; k < bins; k++) {
        const clear = level[k] > 0 ? 1 - (over * floor[k]) / level[k] : 1;
        const wide = 4 + (k >> 5), a = k < wide ? 0 : k - wide, b = k + wide >= bins ? bins : k + wide + 1;
        const under = noises[b] - noises[a], there = under > 0 ? ((around[b] - around[a]) / under - PRESENT_FROM) / (PRESENT_SURE - PRESENT_FROM) : 1;
        gain[k] = clear > least && there > 0 ? least + (clear - least) * (there < 1 ? there : 1) : least;
      }
    }
    if (echo > 0) {
      const share = 0.45 * echo * (1 - ECHO_FALL), least = 10 ** ((-20 * echo) / 20);
      tail.fill(0);
      for (let j = ECHO_WINDOWS - 1; j >= 0; j--) {
        const at = mod(o - ECHO_FROM - j, kept) * bins;
        for (let k = 0; k < bins; k++) tail[k] = tail[k] * ECHO_FALL + power[at + k];
      }
      for (let k = 0; k < bins; k++) {
        const clear = level[k] > 0 ? 1 - (share * tail[k]) / level[k] : 1;
        gain[k] *= clear > least ? clear : least;
      }
    }
  }
}

/**
 * Speech cleanup. A gentle high pass removes rumble, and a linked soft expander lowers the room between phrases.
 * Keep all filter state on the instance so the preview can transfer a warmed chain to the audio thread.
 */
export class VoiceClean {
  /** @param {{ amount?: unknown }} step @param {number} rate */
  constructor({ amount }, rate) {
    this.latency = 0;
    this.memory = Math.round(rate);
    this.wet = this.target = this.left = 0;
    this.setAmount(amount, 0);
    const k = Math.tan(Math.PI * 75 / rate);
    this.b = 1 / (1 + Math.SQRT2 * k + k * k);
    this.a1 = 2 * (k * k - 1) * this.b;
    this.a2 = (1 - Math.SQRT2 * k + k * k) * this.b;
    this.attack = 1 - Math.exp(-1 / (rate * .0015));
    this.release = 1 - Math.exp(-1 / (rate * .060));
    this.smooth = 1 - Math.exp(-1 / (rate * .003));
    this.l1 = this.l2 = this.r1 = this.r2 = this.env = 0;
    this.level = 1;
  }

  /** @param {unknown} amount @param {number} frames */
  setAmount(amount, frames) {
    this.target = typeof amount === 'number' && Number.isFinite(amount) ? clamp(amount, 0, 1) : 0;
    this.left = frames;
    if (!frames) this.wet = this.target;
  }

  /** @param {Float32Array} left @param {Float32Array} right @param {Float32Array} outL @param {Float32Array} outR */
  process(left, right, outL, outR) {
    const { b, a1, a2, attack, release, smooth } = this;
    for (let i = 0; i < left.length; i++) {
      const x = left[i], y = right[i], l = b * x + this.l1, r = b * y + this.r1;
      this.l1 = -2 * b * x - a1 * l + this.l2; this.l2 = b * x - a2 * l;
      this.r1 = -2 * b * y - a1 * r + this.r2; this.r2 = b * y - a2 * r;
      const peak = Math.max(Math.abs(l), Math.abs(r));
      this.env += (peak - this.env) * (peak > this.env ? attack : release);
      const t = clamp((this.env - .002) / .016, 0, 1);
      this.level += (.20 + .80 * t * t * (3 - 2 * t) - this.level) * smooth;
      if (this.left) this.wet += (this.target - this.wet) / this.left--;
      outL[i] = x + this.wet * (this.level * l - x);
      outR[i] = y + this.wet * (this.level * r - y);
    }
  }
}

/* ── channels ────────────────────────────────────────────────────────────── */

/** Which of its two sides a sound is heard from, then how it leans: the far side turned down, the near one as it is. */
class Channels {
  /** @param {{ take?: string, balance?: number }} step */
  constructor({ take, balance = 0 }) {
    this.latency = 0;
    this.memory = 0;
    /* each side out of the two: [left of left, left of right, right of left, right of right] */
    this.of = /** @type {Record<string, number[]>} */ ({ left: [1, 0, 1, 0], right: [0, 1, 0, 1], both: [0.5, 0.5, 0.5, 0.5], swap: [0, 1, 1, 0] })[take ?? ''] ?? [1, 0, 0, 1];
    const lean = clamp(balance, -1, 1);
    this.l = lean > 0 ? 1 - lean : 1;
    this.r = lean < 0 ? 1 + lean : 1;
  }

  /** @param {Float32Array} inL @param {Float32Array} inR @param {Float32Array} outL @param {Float32Array} outR */
  process(inL, inR, outL, outR) {
    const [ll, lr, rl, rr] = this.of, gl = this.l, gr = this.r;
    for (let i = 0; i < inL.length; i++) {
      const l = inL[i], r = inR[i];
      outL[i] = (l * ll + r * lr) * gl;
      outR[i] = (l * rl + r * rr) * gr;
    }
  }
}

/** Nothing but what is between two frames: what comes after it does not hear the rest (sound-engine.mjs clipChain). */
class Only {
  /** @param {{ from: number, to: number }} step @param {number} at */
  constructor({ from, to }, at) {
    this.latency = 0;
    this.memory = 0;
    this.from = from;
    this.to = to;
    this.at = at;
  }

  /** @param {Float32Array} inL @param {Float32Array} inR @param {Float32Array} outL @param {Float32Array} outR */
  process(inL, inR, outL, outR) {
    const n = inL.length, a = clamp(this.from - this.at, 0, n), b = clamp(this.to - this.at, a, n);
    if (outL !== inL) outL.set(inL);
    if (outR !== inR) outR.set(inR);
    outL.fill(0, 0, a); outR.fill(0, 0, a);
    outL.fill(0, b); outR.fill(0, b);
    this.at += n;
  }
}

/* ── filters of two poles ────────────────────────────────────────────────── */

/** So quiet that it is nothing (-400 dB): written as 0, so a filter's memory of a sound does not run on in tiny numbers. */
const NONE = 1e-20;

/** A filter's five numbers: a shelf, a bell or a cut (the Audio EQ Cookbook's). @param {number} rate @param {{ low?: number, high?: number, bell?: number, under?: number, over?: number, db?: number, q?: number }} what */
function twoPoles(rate, { low, high, bell, under, over, db = 0, q = Math.SQRT1_2 }) {
  const f = low ?? high ?? bell ?? under ?? over ?? 1000;
  const w = (2 * Math.PI * f) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q), A = 10 ** (db / 40), k = 2 * Math.sqrt(A) * al;
  /** @type {number[]} */
  let n;
  if (low != null) n = [A * (A + 1 - (A - 1) * c + k), 2 * A * (A - 1 - (A + 1) * c), A * (A + 1 - (A - 1) * c - k), A + 1 + (A - 1) * c + k, -2 * (A - 1 + (A + 1) * c), A + 1 + (A - 1) * c - k];
  else if (high != null) n = [A * (A + 1 + (A - 1) * c + k), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - k), A + 1 - (A - 1) * c + k, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - k];
  else if (bell != null) n = [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A];
  else if (over != null) n = [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al];
  else n = [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al];
  return [n[0] / n[3], n[1] / n[3], n[2] / n[3], n[4] / n[3], n[5] / n[3]];
}

/** Filters one after another on both sides of a sound. */
class Filters {
  /** @param {number[][]} filters */
  constructor(filters) {
    this.latency = 0;
    /* the lowest of them (60 Hz) has let go of a sound to the last bit of a float well within this */
    this.memory = filters.length ? 9600 : 0;
    this.f = filters;
    this.held = filters.map(() => new Float64Array(4));
  }

  /** @param {Float32Array} inL @param {Float32Array} inR @param {Float32Array} outL @param {Float32Array} outR */
  process(inL, inR, outL, outR) {
    if (!this.f.length) { if (outL !== inL) outL.set(inL); if (outR !== inR) outR.set(inR); return; }
    for (let f = 0; f < this.f.length; f++) {
      const [b0, b1, b2, a1, a2] = this.f[f], held = this.held[f];
      const xl = f ? outL : inL, xr = f ? outR : inR;
      let l1 = held[0], l2 = held[1], r1 = held[2], r2 = held[3];
      for (let i = 0; i < xl.length; i++) {
        const l = xl[i], r = xr[i];
        const yl = b0 * l + l1, yr = b0 * r + r1;
        l1 = b1 * l - a1 * yl + l2; l2 = b2 * l - a2 * yl;
        r1 = b1 * r - a1 * yr + r2; r2 = b2 * r - a2 * yr;
        outL[i] = yl > NONE || yl < -NONE ? yl : 0;
        outR[i] = yr > NONE || yr < -NONE ? yr : 0;
      }
      held[0] = l1 * l1 > 1e-60 ? l1 : 0; held[1] = l2 * l2 > 1e-60 ? l2 : 0;
      held[2] = r1 * r1 > 1e-60 ? r1 : 0; held[3] = r2 * r2 > 1e-60 ? r2 : 0;
    }
  }
}

/** Lows, middle and highs turned up or down. @param {{ low?: number, mid?: number, high?: number }} step @param {number} rate */
function equalizer({ low = 0, mid = 0, high = 0 }, rate) {
  const dB = (/** @type {number} */ v) => clamp(v, -24, 24);
  return new Filters([
    ...(low ? [twoPoles(rate, { low: 180, db: dB(low), q: 0.65 })] : []),
    ...(mid ? [twoPoles(rate, { bell: 1100, db: dB(mid), q: 0.55 })] : []),
    ...(high ? [twoPoles(rate, { high: 5000, db: dB(high), q: 0.65 })] : []),
  ]);
}

/* ── speech made clear and even ──────────────────────────────────────────── */

/** The voice is listened to in pieces of 5 ms. */
const PIECE = 240;
/** A piece's level: over so many around it. What it is evened out to: the level of the voice over so many before it and after. */
const LEVEL_AROUND = 7, VOICE_BEFORE = 150, VOICE_AFTER = 20;

/**
 * A voice as a good microphone and a steady hand would have it: its rumble and mud taken out, what makes words clear
 * brought up, its loud words brought down toward the rest, its hiss of an s held back. As loud, all in all, as it was;
 * how loud is loud is told by the voice itself, so a quiet recording is worked on as a loud one is.
 */
class Voice {
  /** @param {{ amount?: number }} step @param {number} rate @param {number} at */
  constructor({ amount = 0.5 }, rate, at) {
    const a = clamp(amount, 0, 1);
    this.amount = a;
    this.tone = new Filters([
      twoPoles(rate, { over: 45 + 40 * a }),
      twoPoles(rate, { bell: 270, db: -3.2 * a, q: 0.9 }),
      twoPoles(rate, { bell: 3000, db: 4 * a, q: 0.7 }),
      twoPoles(rate, { high: 9000, db: 3.5 * a, q: 0.7 }),
    ]);
    this.hiss = new Filters([twoPoles(rate, { over: 5500 })]);
    this.filled = mod(at, PIECE);
    this.turn = Math.floor(at / PIECE);
    /** a piece waits for those its level and the voice's are told by, and for the next one's gain */
    this.ahead = VOICE_AFTER + 1;
    this.latency = (this.ahead + 1) * PIECE;
    this.memory = (VOICE_BEFORE + 2) * PIECE + this.tone.memory;
    this.held = this.ahead + 2;
    this.l = new Float32Array(this.held * PIECE);
    this.r = new Float32Array(this.held * PIECE);
    this.hl = new Float32Array(this.held * PIECE);
    this.hr = new Float32Array(this.held * PIECE);
    this.kept = VOICE_BEFORE + VOICE_AFTER + 2;
    this.level = new Float64Array(this.kept);
    this.high = new Float64Array(this.kept);
    /** the gains of the piece going out, at its start and its end: all of it, and its hiss's */
    this.g0 = 1; this.g1 = 1; this.h0 = 1; this.h1 = 1;
  }

  /** @param {Float32Array} inL @param {Float32Array} inR @param {Float32Array} outL @param {Float32Array} outR */
  process(inL, inR, outL, outR) {
    const { l, r, hl, hr, held } = this;
    for (let i = 0; i < inL.length;) {
      const n = Math.min(inL.length - i, PIECE - this.filled);
      const at = mod(this.turn, held) * PIECE + this.filled;
      const tl = l.subarray(at, at + n), tr = r.subarray(at, at + n);
      this.tone.process(inL.subarray(i, i + n), inR.subarray(i, i + n), tl, tr);
      this.hiss.process(tl, tr, hl.subarray(at, at + n), hr.subarray(at, at + n));
      let from = mod(this.turn - this.ahead - 1, held) * PIECE + this.filled;
      for (let j = i; j < i + n; j++, from++) {
        const u = (this.filled + j - i) / PIECE;
        const g = this.g0 + (this.g1 - this.g0) * u, h = 1 - (this.h0 + (this.h1 - this.h0) * u);
        outL[j] = (l[from] - hl[from] * h) * g;
        outR[j] = (r[from] - hr[from] * h) * g;
      }
      this.filled += n;
      i += n;
      if (this.filled === PIECE) {
        this.piece();
        this.filled = 0;
        this.turn += 1;
      }
    }
  }

  /** The piece just taken in listened to, and the gains of the one going out next. */
  piece() {
    const { l, r, hl, hr, kept, level, high } = this;
    const at = mod(this.turn, this.held) * PIECE;
    let p = 0, q = 0;
    for (let i = at; i < at + PIECE; i++) {
      p += l[i] * l[i] + r[i] * r[i];
      q += hl[i] * hl[i] + hr[i] * hr[i];
    }
    level[mod(this.turn, kept)] = p / (2 * PIECE);
    high[mod(this.turn, kept)] = q / (2 * PIECE);
    /* the piece that starts to go out now ends where the next one's gain is */
    this.g0 = this.g1;
    this.h0 = this.h1;
    const o = this.turn - this.ahead + 1;
    /* how loud the voice is here: the pieces it speaks in, those near the mean of all */
    let sum = 0, count = 0;
    for (let j = o - VOICE_BEFORE; j <= this.turn; j++) { const v = level[mod(j, kept)]; if (v > 1e-9) { sum += v; count++; } }
    const gate = count ? (sum / count) * 0.1 : 0;
    sum = 0; count = 0;
    for (let j = o - VOICE_BEFORE; j <= this.turn; j++) { const v = level[mod(j, kept)]; if (v > 1e-9 && v >= gate) { sum += v; count++; } }
    const voice = count ? sum / count : 0;
    let now = 0, hiss = 0, weight = 0;
    for (let j = -LEVEL_AROUND; j <= LEVEL_AROUND; j++) {
      const w = LEVEL_AROUND + 1 - (j < 0 ? -j : j);
      now += w * level[mod(o + j, kept)];
      weight += w;
      if (j >= -2 && j <= 2) hiss += high[mod(o + j, kept)] / 5;
    }
    now /= weight;
    this.g1 = 1; this.h1 = 1;
    if (voice > 0 && now > 0) {
      /* over a quarter of the voice's own level, half of what is over it is taken away at the most */
      const over = now / (voice * 0.25);
      const down = over > 1 ? over ** (-0.25 * this.amount) : 1;
      this.g1 = down * 10 ** ((4.1 * this.amount) / 20);
      /* an s louder than the voice's own level less 10 dB is brought back toward it */
      const sharp = hiss / (voice * 0.1);
      if (sharp > 1) this.h1 = Math.max(0.35, sharp ** (-0.4 * this.amount));
    }
  }
}

/* ── a voice's pitch ─────────────────────────────────────────────────────── */

/** A voice is put together anew of grains of 24 ms, one every 12. */
const GRAIN = 576;
/** Where a grain may be taken from: up to 10 ms from its place, so a voice down to 50 Hz finds the same turn of its wave. */
const REACH = 480;
/** How much of the wave is compared to find it: 11 ms on both sides. */
const MATCH = 528;
/** What a grain needs of the sound after its place. */
const NEED = 1536;
/** The sound held for the grains: a power of two past all they look back at. */
const HELD = 8192, HELD_MASK = HELD - 1;
/** The wave is compared one frame out of 8, without what is over 2.4 kHz. */
const COARSE = 8;
const COARSE_TAPS = 49;
/** The turns a voice's wave may take, one out of 8 frames each: 500 Hz to 62 Hz. */
const TURN_LOW = 12, TURN_HIGH = 96;
/** A wave this much like itself a turn later is a voice's (or a note's); less, a breath, an s, a knock. */
const VOICED = 0.4;
/**
 * A wave that goes on without a break is brought back to its own place every so many grains (1.15 s), by so much of a
 * turn a grain, over so many grains at the most: a grain's place is never told by more than twice that before it.
 */
const LONG = 96, HOME_BY = 0.0125, HOME_WITHIN = 41;
/** Frames between two samples: how many of the sound's a value between them is told by, and at how many places. */
const TAPS = 16, PLACES = 256;

/** A low pass of `taps` under `cut` (a share of the rate), as wide as a Hann window lets it. */
function lowPass(/** @type {number} */ taps, /** @type {number} */ cut, /** @type {number} */ middle) {
  const h = new Float64Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const x = i - middle, u = (x + taps / 2) / taps;
    h[i] = u <= 0 || u >= 1 ? 0 : (x === 0 ? 2 * cut : Math.sin(2 * Math.PI * cut * x) / (Math.PI * x)) * (0.5 - 0.5 * Math.cos(2 * Math.PI * u));
    sum += h[i];
  }
  for (let i = 0; i < taps; i++) h[i] /= sum;
  return h;
}

/**
 * A sound higher or lower and as long as it was: short grains of it, each read `ratio` times as fast, laid over one
 * another where they were. A grain is taken from where its wave goes on from the grain's before it (the same place of
 * a turn of the voice), so the turns run through; where there is no such wave (a breath, a pause) it is taken from its
 * own place, and what comes after goes by nothing before: from there on a sound started in the middle is the same as
 * one started at its beginning.
 */
class Grains {
  /** @param {number} ratio @param {number} at */
  constructor(ratio, at) {
    this.ratio = ratio;
    this.latency = GRAIN + NEED;
    this.memory = (2 * LONG + HOME_WITHIN + 2) * GRAIN + HELD / 2;
    this.at = at;
    this.l = new Float32Array(HELD);
    this.r = new Float32Array(HELD);
    this.outL = new Float32Array(GRAIN);
    this.outR = new Float32Array(GRAIN);
    /** the grain before: the middle it was taken from, whether its wave goes on, and its second half */
    this.from = 0;
    this.voiced = false;
    /** the grains since the last one at its own place, and those left to bring the wave there */
    this.since = 0;
    this.homing = 0;
    this.lastL = new Float64Array(GRAIN);
    this.lastR = new Float64Array(GRAIN);
    this.nowL = new Float64Array(GRAIN);
    this.nowR = new Float64Array(GRAIN);
    this.between = new Float64Array(PLACES * TAPS);
    const cut = 0.5 * Math.min(0.96, 0.96 / ratio);
    for (let p = 0; p < PLACES; p++) this.between.set(lowPass(TAPS, cut, TAPS / 2 - 1 + p / PLACES), p * TAPS);
    this.taps = lowPass(COARSE_TAPS, 0.05, (COARSE_TAPS - 1) / 2);
    this.span = Math.ceil((REACH + MATCH + TURN_HIGH * COARSE + GRAIN * Math.abs(ratio - 1)) / COARSE) + 4;
    this.wave = new Float64Array(2 * this.span + 1);
    this.middle = 0;
    this.alike = new Float64Array(TURN_HIGH + 2);
  }

  /** @param {Float32Array} inL @param {Float32Array} inR @param {Float32Array} outL @param {Float32Array} outR */
  process(inL, inR, outL, outR) {
    for (let i = 0; i < inL.length;) {
      /* a grain's turn comes when the sound it needs is here */
      const into = mod(this.at - NEED, GRAIN);
      const n = Math.min(inL.length - i, GRAIN - into);
      for (let j = 0; j < n; j++) {
        const at = (this.at + j) & HELD_MASK, l = inL[i + j], r = inR[i + j];
        outL[i + j] = this.outL[into + j];
        outR[i + j] = this.outR[into + j];
        this.l[at] = l;
        this.r[at] = r;
      }
      this.at += n;
      i += n;
      if (into + n === GRAIN) this.grain(this.at - NEED);
    }
  }

  /** The grain whose middle is the clip's frame `t`: what is heard from the middle of the one before to there. @param {number} t */
  grain(t) {
    const { ratio, wave, span, nowL, nowR, lastL, lastR } = this;
    this.listen(t);
    const turn = this.turn(), voiced = turn > 0;
    let from = t;
    if (voiced && this.voiced) {
      from = this.near(t, this.from + ratio * GRAIN, REACH, 0.08);
      this.since += 1;
      if (this.since >= LONG && mod(t / GRAIN, LONG) === 0) this.homing = HOME_WITHIN;
      if (this.homing > 0) {
        this.homing -= 1;
        /* how far the wave is from its own place (less than half a turn), and by how much more each grain; it is home
           at the first grain where so little a grain has brought it there */
        const off = from - this.near(from, t, turn / 2, 0), more = (ratio - 1) * GRAIN, by = HOME_BY * turn;
        let k = 0, all = off;
        while (k < this.homing && Math.abs(all) > (k + 1) * by) { k += 1; all = off + k * more; all -= turn * Math.round(all / turn); }
        if (k === 0 || !this.homing) { from = t; this.since = 0; this.homing = 0; }
        else from -= clamp(all / (k + 1), -by, by);
      }
    } else { this.since = 0; this.homing = 0; }
    this.half(from, -GRAIN, nowL, nowR);
    /* two grains that are alike add up to one; two that are not are as loud together as each is */
    let ab = 0, aa = 0, bb = 0;
    for (let i = 0; i < GRAIN; i += 3) {
      const a = lastL[i] + lastR[i], b = nowL[i] + nowR[i];
      ab += a * b; aa += a * a; bb += b * b;
    }
    const like = aa > 0 && bb > 0 && ab > 0 ? ab / Math.sqrt(aa * bb) : 0;
    const { outL, outR } = this;
    for (let i = 0; i < GRAIN; i++) {
      const v = 0.5 - 0.5 * Math.cos((Math.PI * i) / GRAIN), u = 1 - v;
      const k = 1 / Math.sqrt(u * u + v * v + 2 * like * u * v);
      outL[i] = (lastL[i] * u + nowL[i] * v) * k;
      outR[i] = (lastR[i] * u + nowR[i] * v) * k;
    }
    this.half(from, 0, lastL, lastR);
    this.from = from;
    this.voiced = voiced;
  }

  /** The wave around `t`, both sides together, one frame out of 8. @param {number} t */
  listen(t) {
    const { wave, span, taps, l, r } = this, back = (COARSE_TAPS - 1) / 2;
    this.middle = t;
    for (let i = -span; i <= span; i++) {
      let v = 0;
      const at = t + i * COARSE - back;
      if (t + i * COARSE + back < this.at) for (let j = 0; j < COARSE_TAPS; j++) { const k = (at + j) & HELD_MASK; v += taps[j] * (l[k] + r[k]); }
      wave[i + span] = v;
    }
  }

  /** The frames after which the wave around the grain's place is like itself again: 0 for none, where it does not go on. */
  turn() {
    const { wave, span, alike } = this, half = MATCH / COARSE;
    let best = 0;
    for (let lag = TURN_LOW; lag <= TURN_HIGH; lag++) {
      /* half a turn before, half after */
      const a = span - half - (lag >> 1), b = a + lag;
      let ab = 0, aa = 1e-9, bb = 1e-9;
      for (let i = 0; i <= 2 * half; i++) { const x = wave[a + i], y = wave[b + i]; ab += x * y; aa += x * x; bb += y * y; }
      const v = ab / Math.sqrt(aa * bb);
      alike[lag] = v;
      if (v > best) best = v;
    }
    if (!(best > VOICED)) return 0;
    /* one turn, not two or three of them, which are as alike */
    for (let lag = TURN_LOW + 1; lag < TURN_HIGH; lag++) {
      const before = alike[lag - 1], v = alike[lag], after = alike[lag + 1];
      if (!(v > 0.9 * best && v >= before && v >= after)) continue;
      const bend = before - 2 * v + after;
      return (lag + (bend < 0 ? (before - after) / (2 * bend) : 0)) * COARSE;
    }
    return TURN_HIGH * COARSE;
  }

  /** The place within `reach` of `x` where the wave is most like it is around `like`: of two as good, the nearer by `bias`. @param {number} x @param {number} like @param {number} reach @param {number} bias */
  near(x, like, reach, bias) {
    const { wave, span, l, r, middle: mid } = this, half = MATCH / COARSE;
    const to = Math.round((like - mid) / COARSE), from = Math.round((x - mid) / COARSE), far = Math.ceil(reach / COARSE);
    let best = -Infinity, at = 0;
    for (let d = -far; d <= far; d++) {
      let ab = 0, aa = 1e-9, bb = 1e-9;
      for (let i = -half; i <= half; i++) { const p = wave[span + to + i], q = wave[span + from + d + i]; ab += p * q; aa += p * p; bb += q * q; }
      const v = ab / Math.sqrt(aa * bb) - (bias * Math.abs(d)) / far;
      if (v > best) { best = v; at = d; }
    }
    /* closer: the same over the sound itself, frame by frame, and between two frames by how it rises and falls there */
    const near = Math.round(like), middle = mid + (from + at) * COARSE;
    let before = 0, now = 0, close = 0;
    best = -Infinity;
    for (let d = -COARSE; d <= COARSE + 1; d++) {
      const c = middle + d;
      let ab = 0, bb = 1e-9;
      for (let i = -MATCH; i <= MATCH; i += 3) {
        const x = l[(near + i) & HELD_MASK] + r[(near + i) & HELD_MASK], y = l[(c + i) & HELD_MASK] + r[(c + i) & HELD_MASK];
        ab += x * y; bb += y * y;
      }
      const v = ab / Math.sqrt(bb), bend = before - 2 * now + v;
      /* the frame before this one, now that both beside it are known */
      if (d > -COARSE + 1 && now > best) { best = now; close = d - 1 + (bend < 0 && now >= before && now >= v ? (before - v) / (2 * bend) : 0); }
      before = now;
      now = v;
    }
    return middle + close + (like - near);
  }

  /** Half a grain, `start` from its middle at `from` on, read `ratio` times as fast. @param {number} from @param {number} start @param {Float64Array} toL @param {Float64Array} toR */
  half(from, start, toL, toR) {
    const { ratio, l, r, between } = this;
    for (let i = 0; i < GRAIN; i++) {
      const x = from + ratio * (start + i);
      let whole = Math.floor(x), place = Math.round((x - whole) * PLACES);
      if (place === PLACES) { place = 0; whole += 1; }
      const h = place * TAPS, at = whole - (TAPS / 2 - 1);
      let a = 0, b = 0;
      for (let j = 0; j < TAPS; j++) { const k = (at + j) & HELD_MASK, g = between[h + j]; a += g * l[k]; b += g * r[k]; }
      toL[i] = a;
      toR[i] = b;
    }
  }
}

/* ── a voice's timbre ────────────────────────────────────────────────────── */

const TIMBRE_SIZE = 1024, TIMBRE_HOP = 256;

/** A window's pitch is looked for in one frame of eight, from 80 to 600 Hz at 48 kHz; without one its spectrum is evened over so many bins. */
const APART_STEP = 8, APART_LOW = 10, APART_HIGH = 75, APART_NONE = 11;
const coarse = new Float64Array(TIMBRE_SIZE / APART_STEP), alikes = new Float64Array(APART_HIGH + 1);

/** How far apart the harmonics are in the spectrum of a window's sound, in bins: APART_NONE where it has no pitch. @param {Float64Array} l @param {Float64Array} r */
function apart(l, r) {
  const n = coarse.length;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * APART_STEP; j < (i + 1) * APART_STEP; j++) s += l[j] + r[j];
    coarse[i] = s;
  }
  let best = 0;
  for (let lag = APART_LOW; lag <= APART_HIGH; lag++) {
    let ab = 0, aa = 1e-12, bb = 1e-12;
    for (let i = 0; i + lag < n; i++) { const a = coarse[i], b = coarse[i + lag]; ab += a * b; aa += a * a; bb += b * b; }
    alikes[lag] = ab / Math.sqrt(aa * bb);
    if (alikes[lag] > best) best = alikes[lag];
  }
  if (best < 0.6) return APART_NONE;
  for (let lag = APART_LOW + 1; lag < APART_HIGH; lag++) {
    const y = alikes[lag], a = alikes[lag - 1], b = alikes[lag + 1];
    if (y > 0.85 * best && y >= a && y >= b) return n / (lag + (a - b) / (2 * (a - 2 * y + b) - 1e-9));
  }
  return APART_NONE;
}

/**
 * The shape of a spectrum without its harmonics: its logarithm evened out twice over `wide` bins, as far as they are
 * apart. `power` in, `shape` out (natural logarithms), `sum` to work in.
 * @param {Float64Array} power @param {Float64Array} shape @param {Float64Array} sum @param {number} wide
 */
function evened(power, shape, sum, wide) {
  const bins = shape.length;
  let top = 0;
  for (let k = 0; k < bins; k++) if (power[k] > top) top = power[k];
  /* 80 dB under the loudest is as quiet as it gets */
  const least = top * 1e-8 + 1e-30;
  for (let k = 0; k < bins; k++) shape[k] = Math.log(power[k] + least);
  /* the sum of the bins up to `x`, a bin from its number to the next */
  const upTo = (/** @type {number} */ x) => { const i = Math.floor(x); return i >= bins ? sum[bins] : sum[i] + (x - i) * (sum[i + 1] - sum[i]); };
  for (let turn = 0; turn < 2; turn++) {
    sum[0] = 0;
    for (let k = 0; k < bins; k++) sum[k + 1] = sum[k] + shape[k];
    for (let k = 0; k < bins; k++) {
      const a = Math.max(0, k + 0.5 - wide / 2), b = Math.min(bins, k + 0.5 + wide / 2);
      shape[k] = (upTo(b) - upTo(a)) / (b - a);
    }
  }
}

/**
 * A voice's timbre moved, its pitch where it is: the shape of its spectrum (a mouth's size and form) drawn out or
 * pushed together by `ratio`, each window as loud as it was.
 */
class Timbre extends Windowed {
  /** @param {number} ratio @param {number} rate @param {number} at */
  constructor(ratio, rate, at) {
    super(TIMBRE_SIZE, TIMBRE_HOP, at);
    this.ratio = ratio;
    this.latency = TIMBRE_SIZE;
    this.memory = TIMBRE_SIZE;
    const bins = TIMBRE_SIZE / 2 + 1;
    this.bins = bins;
    this.power = new Float64Array(bins);
    this.form = new Float64Array(bins);
    this.sum = new Float64Array(bins + 1);
    /* how loud each frequency is to the ear, about */
    this.ear = Float64Array.from({ length: bins }, (_, k) => { const f = (k * rate) / TIMBRE_SIZE; return ((f * f) / (f * f + 14400)) ** 2 * (1 + (1.5 * f * f) / (f * f + 2250000)); });
  }

  window() {
    const { size, bins, re, im, power, form, sum, ear, ratio } = this;
    this.take();
    const wide = apart(re, im);
    fourier(size).forward(re, im);
    for (let k = 0; k < bins; k++) {
      const m = k ? size - k : 0;
      power[k] = (re[k] * re[k] + im[k] * im[k] + re[m] * re[m] + im[m] * im[m]) / 2;
    }
    evened(power, form, sum, wide);
    let was = 0, is = 0;
    for (let k = 0; k < bins; k++) {
      const x = k / ratio, i = Math.floor(x);
      const want = i >= bins - 1 ? form[bins - 1] : form[i] + (form[i + 1] - form[i]) * (x - i);
      const g = Math.exp(clamp((want - form[k]) / 2, -3.5, 2.3));
      sum[k] = g;
      was += power[k] * ear[k];
      is += power[k] * ear[k] * g * g;
    }
    const even = is > 0 ? Math.sqrt(was / is) : 1;
    for (let k = 0; k < bins; k++) {
      const m = k ? size - k : 0, g = sum[k] * even;
      re[k] *= g; im[k] *= g;
      if (m !== k) { re[m] *= g; im[m] *= g; }
    }
    fourier(size).inverse(re, im);
    this.give(0.5);
  }
}

const semitones = (/** @type {number} */ n) => 2 ** (n / 12);

/** Processors one after another, as one. */
class Chain {
  /** @param {any[]} stages */
  constructor(stages) {
    this.stages = stages;
    this.latency = stages.reduce((n, s) => n + (s.latency ?? 0), 0);
    this.memory = stages.reduce((n, s) => n + (s.memory ?? 0), 0);
  }

  /** @param {Float32Array} inL @param {Float32Array} inR @param {Float32Array} outL @param {Float32Array} outR */
  process(inL, inR, outL, outR) {
    let l = inL, r = inR;
    for (const stage of this.stages) { stage.process(l, r, outL, outR); l = outL; r = outR; }
    if (!this.stages.length) { outL.set(inL); outR.set(inR); }
  }
}

/** A voice's pitch and its timbre moved by semitones, each on its own. @param {{ pitch?: number, timbre?: number }} step @param {number} rate @param {number} at */
function shift({ pitch = 0, timbre = 0 }, rate, at) {
  const p = clamp(pitch, -24, 24), t = clamp(timbre, -24, 24);
  /* grains read faster move the timbre as well as the pitch: it is moved from there */
  return new Chain([...(p ? [new Grains(semitones(p), at)] : []), ...(Math.abs(t - p) > 0.01 ? [new Timbre(semitones(t - p), rate, at)] : [])]);
}

/* ── voices that are no one's ────────────────────────────────────────────── */

/** Numbers between 0 and 1 told by two whole numbers, the same wherever they are asked for. @param {number} a @param {number} b */
function chance(a, b) {
  let t = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x6d2b79f5, 0xc2b2ae35);
  t = Math.imul(t ^ (t >>> 15), 0x2c1b3c6d);
  t = Math.imul(t ^ (t >>> 12), 0x297a2d39);
  return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
}

/** How many turns there are to pick from for a breath's waves. */
const PHASES = 1024;
/** @type {Float64Array | null} */
let phases = null;

/**
 * A voice spoken again without its own pitch: by a machine, every sound of it on one note (`hz`), or in a whisper, on
 * none (no `hz`: breath alone). Its words are in the shape of its spectrum, kept, moved by `timbre`; both sides get the
 * same. As loud as the voice was, window by window.
 */
class Spoken extends Windowed {
  /** @param {{ hz?: number, timbre?: number }} step @param {number} rate @param {number} at */
  constructor({ hz = 0, timbre = 0 }, rate, at) {
    super(TIMBRE_SIZE, hz > 0 ? clamp(Math.round(rate / hz), 80, 1024) : TIMBRE_HOP, at);
    this.breath = !(hz > 0);
    this.ratio = semitones(clamp(timbre, -24, 24));
    this.latency = TIMBRE_SIZE;
    this.memory = TIMBRE_SIZE;
    const bins = TIMBRE_SIZE / 2 + 1;
    this.bins = bins;
    this.power = new Float64Array(bins);
    this.form = new Float64Array(bins);
    this.sum = new Float64Array(bins + 1);
    /* a breath has no lows; a machine's note starts softened, its waves a little after one another */
    this.weight = Float64Array.from({ length: bins }, (_, k) => { const f = (k * rate) / TIMBRE_SIZE; return this.breath ? (f * f) / (f * f + 640000) : 1 / (1 + (f / 7000) ** 2); });
    /* each frequency a little after the one under it, a quarter of a turn of the note up to 3 kHz: its waves all at once are a knock */
    const late = 0.275 * this.hop;
    this.spread = Float64Array.from({ length: bins }, (_, k) => { const t = Math.min(k, 64); return -Math.PI * k + ((2 * Math.PI * late) / TIMBRE_SIZE) * ((t * t) / 128 + (k - t)); });
  }

  window() {
    const { size, bins, re, im, power, form, sum, ratio, breath, weight, spread } = this;
    this.take();
    let was = 0;
    for (let i = 0; i < size; i++) { const v = (re[i] + im[i]) / 2; was += v * v; re[i] = v; im[i] = 0; }
    if (!(was > 1e-12)) return;
    const wide = apart(re, im);
    fourier(size).forward(re, im);
    for (let k = 0; k < bins; k++) power[k] = re[k] * re[k] + im[k] * im[k];
    evened(power, form, sum, wide);
    if (breath) phases ??= Float64Array.from({ length: 2 * PHASES }, (_, i) => (i & 1 ? Math.sin : Math.cos)((2 * Math.PI * (i >> 1)) / PHASES));
    let is = 0;
    for (let k = 0; k < bins; k++) {
      const x = k / ratio, i = Math.floor(x);
      const v = Math.exp((i >= bins - 1 ? form[bins - 1] : form[i] + (form[i + 1] - form[i]) * (x - i)) / 2) * weight[k];
      let c, s2;
      if (breath) { const t = Math.floor(chance(this.turn, k) * PHASES); c = /** @type {Float64Array} */ (phases)[2 * t]; s2 = /** @type {Float64Array} */ (phases)[2 * t + 1]; }
      else { c = Math.cos(spread[k]); s2 = Math.sin(spread[k]); }
      const m = k ? size - k : 0;
      re[k] = v * c; im[k] = m === k ? 0 : v * s2;
      if (m !== k) { re[m] = re[k]; im[m] = -im[k]; }
      is += (m === k ? 1 : 2) * v * v;
    }
    /* what a window brings is what the voice had over a hop: its energy is spread over the window by its shape */
    const gain = Math.sqrt((was / 0.5) * (this.hop / size) / (is / size)) * (breath ? 1.25 : 1.1);
    fourier(size).inverse(re, im);
    for (let i = 0; i < size; i++) im[i] = re[i];
    this.give(gain);
  }
}

/** Where a slow wave of `hz` is at the clip's frame `n`, -1 to 1. @param {number} n @param {number} hz @param {number} rate */
const wave = (n, hz, rate) => Math.sin(2 * Math.PI * (((n * hz) / rate) % 1));

/** A sound with a tone in it: its ups and downs multiplied by the tone's, `depth` of it. */
class Ring {
  /** @param {{ hz?: number, depth?: number }} step @param {number} rate @param {number} at */
  constructor({ hz = 50, depth = 0.5 }, rate, at) {
    this.latency = 0; this.memory = 0;
    this.hz = hz; this.depth = clamp(depth, 0, 1); this.rate = rate; this.at = at;
    this.even = 1 / Math.sqrt((1 - this.depth) ** 2 + this.depth ** 2);
  }

  /** @param {Float32Array} inL @param {Float32Array} inR @param {Float32Array} outL @param {Float32Array} outR */
  process(inL, inR, outL, outR) {
    for (let i = 0; i < inL.length; i++) {
      const g = (1 - this.depth + this.depth * Math.SQRT2 * wave(this.at + i, this.hz, this.rate)) * this.even;
      outL[i] = inL[i] * g;
      outR[i] = inR[i] * g;
    }
    this.at += inL.length;
  }
}

/** The frames a sound copied late may be late by, and look back at. */
const LATE = 4096, LATE_MASK = LATE - 1;

/**
 * Copies of a sound on top of it, each late by `ms`, its lateness going to and fro (`hz`, by `sway` ms), on a side
 * (`side`, -1 to 1), as loud as `gain`: one copy alone that sways trembles, several are a crowd. `own`: the sound itself
 * among them.
 */
class Copies {
  /** @param {{ copies?: { ms: number, hz: number, sway: number, side?: number, gain?: number, from?: number }[], own?: number, shake?: number, shakeHz?: number }} step @param {number} rate @param {number} at */
  constructor({ copies = [], own = 1, shake = 0, shakeHz = 6 }, rate, at) {
    this.rate = rate; this.at = at;
    this.own = own; this.shake = clamp(shake, 0, 1); this.shakeHz = shakeHz;
    this.copies = copies.map(({ ms, hz, sway, side = 0, gain = 1, from = 0 }) => ({ late: (ms * rate) / 1000, hz, sway: (sway * rate) / 1000, l: gain * (side > 0 ? 1 - side : 1), r: gain * (side < 0 ? 1 + side : 1), from }));
    /* the sound itself is as late as the copy that never leaves the middle of its way, so what is said stays in its place */
    this.latency = own ? 0 : Math.round(this.copies.reduce((n, c) => n + c.late, 0) / Math.max(1, this.copies.length));
    this.memory = LATE;
    const loud = own * own + this.copies.reduce((n, c) => n + (c.l * c.l + c.r * c.r) / 2, 0);
    const shaken = 1 - this.shake + (3 / 8) * this.shake * this.shake;
    this.even = loud > 0 ? 1 / Math.sqrt(loud * shaken) : 1;
    this.l = new Float32Array(LATE);
    this.r = new Float32Array(LATE);
  }

  /** @param {Float32Array} inL @param {Float32Array} inR @param {Float32Array} outL @param {Float32Array} outR */
  process(inL, inR, outL, outR) {
    const { l, r, copies, rate, own, even, shake } = this;
    for (let i = 0; i < inL.length; i++) {
      const n = this.at + i, x = inL[i], y = inR[i];
      l[n & LATE_MASK] = x;
      r[n & LATE_MASK] = y;
      let a = x * own, b = y * own;
      for (const c of copies) {
        const late = c.late + c.sway * wave(n + c.from * rate, c.hz, rate), whole = Math.floor(late), u = late - whole;
        const i0 = (n - whole + 1) & LATE_MASK, i1 = (n - whole) & LATE_MASK, i2 = (n - whole - 1) & LATE_MASK, i3 = (n - whole - 2) & LATE_MASK;
        /* between two frames: the curve through the four around it */
        const h0 = u * (-0.5 + u * (1 - 0.5 * u)), h1 = 1 + u * u * (1.5 * u - 2.5), h2 = u * (0.5 + u * (2 - 1.5 * u)), h3 = u * u * (0.5 * u - 0.5);
        a += c.l * (h0 * l[i0] + h1 * l[i1] + h2 * l[i2] + h3 * l[i3]);
        b += c.r * (h0 * r[i0] + h1 * r[i1] + h2 * r[i2] + h3 * r[i3]);
      }
      const g = shake ? even * (1 - (shake * (1 - wave(n, this.shakeHz, rate))) / 2) : even;
      outL[i] = a * g;
      outR[i] = b * g;
    }
    this.at += inL.length;
  }
}

/* ── places and devices ──────────────────────────────────────────────────── */

/** A place's answer to a sound is worked out in blocks of so many frames, a device's filter over so many (its middle in the middle). */
const BLOCK = 2048, DEVICE = 1024;

/**
 * The places and the devices there are. A place: how long it rings (`ring`, s, for 60 dB), what of a sound it gives back
 * (`from`, `to`, Hz; `dull`: how much faster its highs die), from when on (`start`, ms), its echoes one by one (`echoes`:
 * ms, level, how dull, on which side), and how loud its answer is beside the sound at full strength (`most`, dB). A
 * device: which of a sound it lets through (`through`: Hz and dB, a line through them), how hard its small cone is
 * driven (`drive`), and the echoes and the ring of where it stands. `loud`: what brings it back to the sound's own
 * loudness at full strength, dB.
 * @typedef {{ ring?: number, start?: number, from?: number, to?: number, dull?: number, echoes?: number[][], most?: number, through?: number[][], drive?: number, loud?: number }} Setting
 */
const PLACES_BY_NAME = /** @type {Record<string, Setting>} */ ({
  room: { ring: 0.4, start: 3, from: 160, to: 8000, dull: 1.4, most: -3, echoes: [[7, 0.5, 0.1, -0.5], [11, 0.42, 0.15, 0.6], [17, 0.34, 0.2, 0.2], [23, 0.26, 0.2, -0.7]] },
  bathroom: { ring: 0.9, start: 2, from: 220, to: 14000, dull: 0.7, most: 0, echoes: [[4, 0.6, 0, 0.5], [6.5, 0.55, 0, -0.6], [9.5, 0.5, 0.05, 0.3], [13, 0.4, 0.05, -0.2]] },
  corridor: { ring: 0.8, start: 9, from: 200, to: 7500, dull: 1.2, most: -1, echoes: [[14, 0.6, 0.1, -0.8], [28, 0.5, 0.15, 0.8], [43, 0.4, 0.2, -0.7], [57, 0.3, 0.25, 0.7], [72, 0.22, 0.3, -0.5]] },
  hall: { ring: 1.6, start: 22, from: 140, to: 7500, dull: 1.8, most: 0, echoes: [[24, 0.3, 0.2, -0.7], [33, 0.28, 0.2, 0.7], [47, 0.22, 0.3, 0.3], [61, 0.18, 0.3, -0.4]] },
  church: { ring: 2.6, start: 35, from: 120, to: 6000, dull: 2, most: 2, echoes: [[41, 0.25, 0.3, 0.6], [58, 0.22, 0.3, -0.6]] },
  cave: { ring: 1.4, start: 30, from: 100, to: 3800, dull: 1.6, most: 1, echoes: [[110, 1, 0.45, -0.5], [235, 0.65, 0.6, 0.6], [370, 0.4, 0.7, -0.3], [520, 0.25, 0.8, 0.4]] },
  valley: { from: 200, to: 6000, most: -1, echoes: [[330, 0.62, 0.35, 0.35], [660, 0.36, 0.55, -0.45], [990, 0.2, 0.7, 0.5]] },
  stadium: { ring: 1.2, start: 60, from: 220, to: 5000, dull: 1.5, most: 0, echoes: [[85, 0.9, 0.25, -0.4], [170, 0.75, 0.35, 0.5], [290, 0.5, 0.5, -0.6], [430, 0.3, 0.6, 0.6]] },
  phone: { through: [[150, -60], [300, -9], [420, 0], [1200, 1], [2400, 5], [3200, 1], [3500, -12], [4000, -60]], drive: 2.2, loud: 1.4 },
  intercom: { through: [[250, -60], [420, -10], [650, 0], [1400, 5], [2300, 4], [2800, -8], [3400, -60]], drive: 4, loud: 3.2 },
  radio: { through: [[100, -50], [230, -8], [420, 0], [1500, 3], [3000, 4], [4400, -3], [5200, -24], [6500, -60]], drive: 1.6, loud: 1.2, ring: 0.18, from: 300, to: 4000, dull: 1, start: 2, most: -14 },
  megaphone: { through: [[250, -60], [450, -10], [800, 2], [1300, 7], [2000, 3], [2800, 7], [3800, 0], [5000, -18], [7000, -60]], drive: 5, loud: 3.2, echoes: [[95, 0.22, 0.4, 0.5], [180, 0.12, 0.6, -0.5]], most: -11 },
  announcement: { through: [[120, -50], [260, -9], [450, 0], [1000, 3], [2500, 4], [4000, 0], [5500, -16], [8000, -60]], drive: 1.8, loud: 1.4, ring: 1.5, start: 40, from: 300, to: 4500, dull: 1.5, echoes: [[120, 0.5, 0.35, -0.6], [240, 0.3, 0.5, 0.6], [380, 0.18, 0.6, -0.3]], most: -4 },
  underwater: { through: [[30, -20], [90, 0], [230, 5], [380, 0], [600, -12], [1000, -26], [2500, -48], [6000, -70]], ring: 0.5, from: 60, to: 700, dull: 0.6, start: 4, most: -6 },
  wall: { through: [[30, -6], [80, 1], [180, 2], [320, -3], [600, -14], [1200, -27], [3000, -46], [8000, -70]], ring: 0.3, from: 60, to: 900, dull: 1, start: 5, most: -8 },
});
export const PLACE_NAMES = Object.freeze(Object.keys(PLACES_BY_NAME));

/** How much of a voice there is at a frequency, and how loud it is to the ear, about (a power). @param {number} f */
const heard = (f) => ((f * f) / (f * f + 4900)) ** 2 / (1 + (f / 450) ** 2) ** 1.45 * (1 + (1.5 * f * f) / (f * f + 2250000));

/** A line through points of [Hz, dB], straight over the logarithm of the frequency. @param {number[][]} points @param {number} f */
function along(points, f) {
  if (f <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [f0, d0] = points[i - 1], [f1, d1] = points[i];
    if (f <= f1) return d0 + (d1 - d0) * (Math.log(f / f0) / Math.log(f1 / f0));
  }
  return points[points.length - 1][1];
}

/** How loud what a place answers with is beside a voice that is in it (a power, the mean of both sides). @param {Float64Array} l @param {Float64Array} r @param {number} rate */
function answered(l, r, rate) {
  const size = 2 * BLOCK, re = new Float64Array(size), im = new Float64Array(size);
  let was = 0, is = 0;
  for (let k = 1; k < BLOCK; k++) was += 2 * heard((k * rate) / size);
  for (let at = 0; at < l.length; at += BLOCK) {
    re.fill(0); im.fill(0);
    re.set(l.subarray(at, at + BLOCK));
    im.set(r.subarray(at, at + BLOCK));
    fourier(size).forward(re, im);
    for (let k = 1; k < BLOCK; k++) { const m = size - k; is += (heard((k * rate) / size) * (re[k] * re[k] + im[k] * im[k] + re[m] * re[m] + im[m] * im[m])) / 2; }
  }
  return is / was;
}

/**
 * What a place answers to one sample of sound: its echoes, then its ring, a noise that dies away, the highs of it sooner,
 * one of its own on each side; both as loud as each other, and together as loud as the sound (a voice, to the ear).
 * @param {Setting} place @param {number} rate @returns {[Float64Array, Float64Array]}
 */
function answerOf({ ring = 0, start = 0, from = 100, to = 8000, dull = 1, echoes = [] }, rate) {
  const last = echoes.length ? echoes[echoes.length - 1][0] / 1000 + 0.01 : 0;
  /* what is left of a long ring after 1.6 s is faded out: a sound goes by no more than that before it */
  const long = Math.min(1.6, ring * 0.9), length = Math.ceil(Math.max(last, ring ? start / 1000 + long : 0) * rate) + 64;
  const l = new Float64Array(length), r = new Float64Array(length);
  if (ring) {
    const size = 1024, hop = 256, f = fourier(size), shape = halfSine(size);
    const re = new Float64Array(size), im = new Float64Array(size), first = Math.round((start / 1000) * rate), end = first + long * rate;
    for (let t = first - size + hop, turn = 0; t < end; t += hop, turn++) {
      const s = Math.max(0, (t + size / 2 - first) / rate);
      re.fill(0); im.fill(0);
      for (let k = 1; k < size / 2; k++) {
        const hz = (k * rate) / size;
        const fall = 10 ** ((-3 * s * (1 + (dull - 0.4) * (hz / 6000))) / ring);
        const v = (fall * (hz / from) ** 2) / (1 + (hz / from) ** 2) / (1 + (hz / to) ** 4);
        const a = 2 * Math.PI * chance(2 * turn, k), b = 2 * Math.PI * chance(2 * turn + 1, k);
        /* both sides in one transform: the left one real, the right one imaginary */
        const lr = v * Math.cos(a), li = v * Math.sin(a), rr = v * Math.cos(b), ri = v * Math.sin(b), m = size - k;
        re[k] = lr - ri; im[k] = li + rr;
        re[m] = lr + ri; im[m] = rr - li;
      }
      f.inverse(re, im);
      for (let i = 0; i < size; i++) {
        const at = t + i;
        if (at < first || at >= length) continue;
        const out = (end - at) / (0.3 * long * rate), g = shape[i] * (out < 1 ? (out > 0 ? out * out * (3 - 2 * out) : 0) : 1);
        l[at] += re[i] * g;
        r[at] += im[i] * g;
      }
    }
  }
  const el = new Float64Array(length), er = new Float64Array(length);
  for (const [ms, level, dim, side] of echoes) {
    const at = Math.round((ms / 1000) * rate), soft = lowPass(65, 0.35 * (1 - dim) ** 2 + 0.02, 32);
    const gl = side > 0 ? 1 - side : 1, gr = side < 0 ? 1 + side : 1, even = level / Math.sqrt((gl * gl + gr * gr) / 2);
    for (let i = 0; i < 65; i++) if (at + i - 32 >= 0) { const v = soft[i] * even; el[at + i - 32] += v * gl; er[at + i - 32] += v * gr; }
  }
  const rung = ring ? 1 / Math.sqrt(2 * answered(l, r, rate)) : 0, echoed = echoes.length ? 1 / Math.sqrt((ring ? 2 : 1) * answered(el, er, rate)) : 0;
  const all = ring && !echoes.length ? Math.SQRT2 : 1;
  for (let i = 0; i < length; i++) { l[i] = (l[i] * rung + el[i] * echoed) * all; r[i] = (r[i] * rung + er[i] * echoed) * all; }
  return [l, r];
}

/** A device's filter, its curve `strength` of the whole one (in dB): `DEVICE` frames, the sound in the middle. @param {number[][]} through @param {number} strength @param {number} rate */
function filterOf(through, strength, rate) {
  const size = DEVICE, re = new Float64Array(size), im = new Float64Array(size), h = new Float64Array(size);
  let was = 0, is = 0;
  for (let k = 0; k <= size / 2; k++) {
    const f = (k * rate) / size, g = 10 ** ((strength * along(through, Math.max(f, 1))) / 20), w = heard(f);
    was += w;
    is += w * g * g;
    re[k] = k & 1 ? -g : g;
    re[(size - k) % size] = re[k];
  }
  fourier(size).inverse(re, im);
  /* as loud as the sound, as far as 9 dB up go: what is behind a wall is quieter too */
  const even = Math.min(2.8, Math.sqrt(was / is));
  for (let i = 0; i < size; i++) h[i] = re[i] * even * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  return h;
}

/** @type {Map<string, [Float64Array, Float64Array]>} */
const answers = new Map();

/**
 * A sound in a place, or out of a device, `amount` of it: the place's answer beside the sound, as loud together as the
 * sound was; the device's own band and bend in place of the sound.
 */
class Place {
  /** @param {{ place?: string, amount?: number }} step @param {number} rate @param {number} at */
  constructor({ place = '', amount = 0.5 }, rate, at) {
    const it = PLACES_BY_NAME[place];
    if (!it) throw new Error(`no place named "${place}"`);
    const a = clamp(amount, 0, 1), device = !!it.through;
    let answer = answers.get(place);
    if (!answer && (it.ring || it.echoes)) answers.set(place, answer = answerOf(it, rate));
    const [al, ar] = answer ?? [new Float64Array(0), new Float64Array(0)];
    const wet = answer ? 10 ** ((it.most ?? 0) / 20) * a : 0;
    /* the sound itself: one sample, or the device's filter; its answer after it goes through the filter as well */
    const own = device ? filterOf(it.through ?? [], a, rate) : new Float64Array([1]);
    this.before = device ? DEVICE / 2 : 0;
    const length = own.length + al.length;
    const together = 1 / Math.sqrt(1 + wet * wet);
    const l = new Float64Array(length), r = new Float64Array(length);
    if (device) {
      l.set(own); r.set(own);
      for (let i = 0; i < al.length; i++) { l[this.before + i] += al[i] * wet; r[this.before + i] += ar[i] * wet; }
    } else for (let i = 0; i < al.length; i++) { l[i] = al[i] * wet; r[i] = ar[i] * wet; }
    for (let i = 0; i < length; i++) { l[i] *= together; r[i] *= together; }
    /** the sound itself beside the answer: none out of a device, whose filter it is in */
    this.dry = device ? 0 : together;
    this.drive = (it.drive ?? 0) * a;
    this.loud = 10 ** (((it.loud ?? 0) * a) / 20);
    /** the answer's transforms, block after block (left real, right imaginary) */
    const size = 2 * BLOCK, count = Math.ceil(length / BLOCK);
    this.parts = count;
    this.hr = new Float32Array(count * size);
    this.hi = new Float32Array(count * size);
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let n = 0; n < count; n++) {
      re.fill(0); im.fill(0);
      re.set(l.subarray(n * BLOCK, (n + 1) * BLOCK));
      im.set(r.subarray(n * BLOCK, (n + 1) * BLOCK));
      fourier(size).forward(re, im);
      this.hr.set(re, n * size);
      this.hi.set(im, n * size);
    }
    this.latency = BLOCK + this.before;
    this.memory = count * BLOCK + BLOCK;
    this.filled = mod(at, BLOCK);
    this.turn = Math.floor(at / BLOCK);
    /** the last two blocks in, both sides together, and the answer to them going out */
    this.last = new Float32Array(size);
    this.outL = new Float32Array(BLOCK);
    this.outR = new Float32Array(BLOCK);
    /** the transforms of the blocks before, half of each (the rest is its mirror), and how many of the last ones had a sound */
    this.res = new Float32Array(count * (BLOCK + 1));
    this.ims = new Float32Array(count * (BLOCK + 1));
    this.sounding = 0;
    /** what the blocks before the one coming in will add to its answer, put together while it comes in */
    this.sumRe = new Float64Array(size);
    this.sumIm = new Float64Array(size);
    this.summed = 1;
    /** the sound itself, as late as the answer */
    this.lateL = new Float32Array(this.latency);
    this.lateR = new Float32Array(this.latency);
    this.late = 0;
    this.re = re;
    this.im = im;
  }

  /** @param {Float32Array} inL @param {Float32Array} inR @param {Float32Array} outL @param {Float32Array} outR */
  process(inL, inR, outL, outR) {
    const { lateL, lateR, last, dry, latency } = this;
    for (let i = 0; i < inL.length;) {
      const n = Math.min(inL.length - i, BLOCK - this.filled);
      for (let j = i, k = this.filled, at = this.late; j < i + n; j++, k++, at = at + 1 === latency ? 0 : at + 1) {
        const l = inL[j], r = inR[j];
        last[BLOCK + k] = (l + r) / 2;
        outL[j] = lateL[at] * dry + this.outL[k];
        outR[j] = lateR[at] * dry + this.outR[k];
        lateL[at] = l;
        lateR[at] = r;
      }
      this.late = (this.late + n) % latency;
      this.filled += n;
      i += n;
      /* the blocks before are added a few at a time, so no moment has all the work */
      const due = 1 + Math.floor(((this.parts - 1) * this.filled) / BLOCK);
      while (this.summed < due) this.add(this.summed++, this.turn + 1);
      if (this.filled === BLOCK) { this.filled = 0; this.block(); }
    }
  }

  /** What the block `p` before block `now` brings to its answer. @param {number} p @param {number} now */
  add(p, now) {
    if (this.sounding < p) return;
    const { hr, hi, res, ims, sumRe, sumIm, parts } = this, size = 2 * BLOCK, h = p * size, at = mod(now - p, parts) * (BLOCK + 1);
    for (let k = 0; k <= BLOCK; k++) {
      const a = res[at + k], b = ims[at + k], c = hr[h + k], d = hi[h + k];
      sumRe[k] += a * c - b * d;
      sumIm[k] += a * d + b * c;
    }
    /* the other half of the sound's transform is this one's mirror */
    for (let k = 1; k < BLOCK; k++) {
      const m = size - k, a = res[at + k], b = ims[at + k], c = hr[h + m], d = hi[h + m];
      sumRe[m] += a * c + b * d;
      sumIm[m] += a * d - b * c;
    }
  }

  /** A block is in: the answer to it, and to those before. */
  block() {
    const { parts, last, re, im, res, ims, outL, outR, sumRe, sumIm, drive, loud } = this, size = 2 * BLOCK;
    this.turn += 1;
    const now = mod(this.turn, parts) * (BLOCK + 1);
    let any = false;
    for (let i = 0; i < size; i++) { re[i] = last[i]; im[i] = 0; any ||= last[i] !== 0; }
    last.copyWithin(0, BLOCK);
    if (any) fourier(size).forward(re, im);
    for (let k = 0; k <= BLOCK; k++) { res[now + k] = re[k]; ims[now + k] = im[k]; }
    /* blocks of nothing at all are passed over: how many before this one there are to go by */
    this.sounding = any ? parts : Math.max(0, this.sounding - 1);
    this.add(0, this.turn);
    fourier(size).inverse(sumRe, sumIm);
    for (let i = 0; i < BLOCK; i++) {
      const l = sumRe[BLOCK + i], r = sumIm[BLOCK + i];
      outL[i] = (drive ? bent(l * drive) / drive : l) * loud;
      outR[i] = (drive ? bent(r * drive) / drive : r) * loud;
    }
    sumRe.fill(0);
    sumIm.fill(0);
    this.summed = 1;
  }
}

/** A value kept within -1 to 1, bent the more the nearer it comes to it. @param {number} x */
function bent(x) {
  if (x > 3) return 1;
  if (x < -3) return -1;
  const s = x * x;
  return (x * (27 + s)) / (27 + 9 * s);
}

/* ── the processors by name, and as they stand ───────────────────────────── */

/** @type {Record<string, (step: any, rate: number, at: number) => { process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array): void, latency: number, memory: number }>} */
export const PROCESSORS = {
  'voice-clean': (step, rate) => new VoiceClean(step, rate),
  channels: (step) => new Channels(step),
  clean: (step, rate, at) => new Clean(step, rate, at),
  voice: (step, rate, at) => new Voice(step, rate, at),
  shift, equalizer,
  spoken: (step, rate, at) => new Spoken(step, rate, at),
  ring: (step, rate, at) => new Ring(step, rate, at),
  copies: (step, rate, at) => new Copies(step, rate, at),
  place: (step, rate, at) => new Place(step, rate, at),
  only: (step, _rate, at) => new Only(step, at),
};
/** Those a sound is over in as soon as it is over: the others carry it on (a room's ring, copies of a voice). */
export const PASSING = Object.freeze(['voice-clean', 'channels', 'clean', 'voice', 'shift', 'spoken', 'ring', 'equalizer']);

/** Everything a processor here is made of: numbers, arrays of them, and one another. @type {Record<string, any>} */
const KINDS = { VoiceClean, Clean, Channels, Only, Filters, Voice, Grains, Timbre, Chain, Spoken, Ring, Copies, Place };

/** A processor as it stands, as plain data: null for one that is not from here. @param {any} it @returns {any} */
export function packed(it) {
  if (it === null || typeof it !== 'object' || ArrayBuffer.isView(it)) return it;
  if (Array.isArray(it)) return it.map(packed);
  const kind = Object.keys(KINDS).find((k) => it.constructor === KINDS[k]);
  if (!kind && it.constructor !== Object) return null;
  return { kind, of: Object.fromEntries(Object.entries(it).map(([k, v]) => [k, packed(v)])) };
}

/** The processor packed took down, to go on from there. @param {any} it @returns {any} */
export function unpacked(it) {
  if (it === null || typeof it !== 'object' || ArrayBuffer.isView(it)) return it;
  if (Array.isArray(it)) return it.map(unpacked);
  const of = Object.fromEntries(Object.entries(it.of).map(([k, v]) => [k, unpacked(v)]));
  return it.kind ? Object.assign(Object.create(KINDS[it.kind].prototype), of) : of;
}
