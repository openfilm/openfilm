/**
 * The film's sound engine: what is done to the sound of the film once it is mixed (the bus: the delivery gain, then
 * the limiter), and to a clip's sound before it is mixed (its chain, sound-effects.mjs), as plain functions over blocks
 * of samples. It is pure JavaScript, with nothing of a browser's or of Node's, so the very same code runs in the preview
 * (an AudioWorklet, plugins/film/src/player/sound-worklet.ts), in the export (src/sound-render.mjs: in Node, between
 * ffmpeg decoding the mix and ffmpeg encoding it) and in tests. Given the same samples it gives the same samples: the
 * bus only adds, subtracts, multiplies, divides and compares, which IEEE 754 rounds the same everywhere (`**` is used
 * once per setting); a clip's processors take a sine or a logarithm too, the same in every V8.
 *
 * Sound here is stereo at 48 kHz, in blocks of any length (a worklet's 128 frames, an export's thousands): a block
 * is a left and a right Float32Array, the right one the left one itself for a mono block. What is processed in blocks
 * of one length is the same as in blocks of another.
 *
 * State is short. Whatever the bus holds is decided by the last second of what it was given, and what a clip's chain
 * holds by the last few (it says how many frames: `memory`), so a process started that long before a point (fed that,
 * its output thrown away) gives from that point on the samples a process started at the very beginning gives: the
 * preview starts there when the film is played from the middle, and a part of a film sounds as it does in the whole.
 */
import { PASSING, PLACE_NAMES, PROCESSORS, VoiceClean, packed, unpacked } from './sound-effects.mjs';

export { PLACE_NAMES };

/** The rate the film's sound is processed at (Hz): the mix's (plugins/film/lib/shared.mjs mixGraph). */
export const RATE = 48000;
/** How far the limiter keeps the film's peaks under full scale (dBFS): -1 dBTP, as delivery asks, less 1 dB the
    encoder adds (src/loudness.mjs TRUE_PEAK, HEADROOM). */
export const CEILING_DB = -2;
/** How long the limiter takes to come down to a peak, the time it looks ahead (s). */
const ATTACK = 0.003;
/** How long the limiter holds its gain after a peak (s): a low note's peaks come again before it lets go. */
const HOLD = 0.02;
/** How fast the limiter lets go once it has held (dB per second). */
const RELEASE_DB = 60;

/**
 * The four points between two samples that the true-peak filter of ITU-R BS.1770-4 (Annex 2) finds, as four FIR
 * filters of 12 taps each: tap j is x[n - j], and the four points are between x[n - 6] and x[n - 5].
 */
const PHASES = [
  [0.001708984375, 0.010986328125, -0.0196533203125, 0.033203125, -0.0594482421875, 0.1373291015625, 0.97216796875, -0.102294921875, 0.047607421875, -0.0266113281250, 0.014892578125, -0.00830078125],
  [-0.0291748046875, 0.029296875, -0.0517578125, 0.089111328125, -0.16650390625, 0.465087890625, 0.77978515625, -0.2003173828125, 0.1015625, -0.0582275390625, 0.0330810546875, -0.0189208984375],
  [-0.0189208984375, 0.0330810546875, -0.0582275390625, 0.1015625, -0.2003173828125, 0.77978515625, 0.465087890625, -0.16650390625, 0.089111328125, -0.0517578125, 0.029296875, -0.0291748046875],
  [-0.00830078125, 0.014892578125, -0.0266113281250, 0.047607421875, -0.102294921875, 0.97216796875, 0.1373291015625, -0.0594482421875, 0.033203125, -0.0196533203125, 0.010986328125, 0.001708984375],
].flat();
const TAPS = 12;
/** The frames the true-peak filter needs after a sample to have seen the sound on both sides of it. */
const PEAK_DELAY = 6;
/** The limiter's memory of frames, a power of two past what it looks back at (its delay and the filter's taps). */
const SIZE = 512;
const MASK = SIZE - 1;

/** A level in dB as a gain. @param {number} db */
export const dbGain = (db) => 10 ** (db / 20);

/** The frames between a sample going into the limiter and coming out, at `rate`. @param {number} [rate] */
export const limiterLatency = (rate = RATE) => Math.round(rate * ATTACK) + PEAK_DELAY;

/**
 * A limiter: the film's true peaks kept under a ceiling, what is under it not touched at all (the samples are the
 * ones given). Its gain comes down in a straight line over the ATTACK before a peak, so it is at the level the peak
 * needs when the peak comes, holds it for HOLD after, then goes back up at RELEASE_DB; both channels take the same gain. The
 * peaks are those between the samples too (BS.1770's true peak), as a player converting the sound to analog meets
 * them. It looks ahead: what comes out is what went in `latency` frames before (an export drops those first frames, the
 * preview hears the film that much later).
 */
export class Limiter {
  /** @param {number} [ceilingDb] @param {number} [rate] */
  constructor(ceilingDb = CEILING_DB, rate = RATE) {
    this.ceiling = dbGain(ceilingDb);
    this.quietSample = this.ceiling / 2.1;
    this.ahead = Math.round(rate * ATTACK);
    /** The frames between a sample going in and coming out. */
    this.latency = limiterLatency(rate);
    this.hold = Math.round(rate * HOLD);
    this.release = dbGain(RELEASE_DB / rate);
    /* the share of the way back up to 1 the gain is k frames before a peak, k from 0 to `ahead` */
    this.ramp = Float64Array.from({ length: this.ahead + 1 }, (_, k) => k / (this.ahead + 1));
    this.l = new Float64Array(SIZE);
    this.r = new Float64Array(SIZE);
    /* each frame's true peak (both channels), and the gain it needs */
    this.peak = new Float64Array(SIZE);
    this.need = new Float64Array(SIZE);
    this.reset();
  }

  /** Back to how it starts: silence before, the gain at 1. */
  reset() {
    this.l.fill(0);
    this.r.fill(0);
    this.peak.fill(0);
    this.need.fill(1);
    /** frames taken in so far */
    this.n = 0;
    /** the latest frame that needs the gain under 1, and the latest such frame that went out */
    this.filterThrough = -Infinity;
    this.low = -Infinity;
    this.minimum = 1;
    this.held = -Infinity;
    this.gain = 1;
  }

  /**
   * One frame in (`l`, `r`), and the frame `latency` frames before it out, into `outL[i]` and `outR[i]`.
   * @param {number} l @param {number} r @param {Float32Array} outL @param {Float32Array} outR @param {number} i
   */
  frame(l, r, outL, outR, i) {
    const { l: xl, r: xr, peak, need } = this;
    const n = this.n;
    xl[n & MASK] = l;
    xr[n & MASK] = r;
    /* frame n - 5's true peak: its own samples, and the four points between it and the one before */
    const at = (n - 5) & MASK;
    let p = Math.max(Math.abs(xl[at]), Math.abs(xr[at]));
    // Every interpolation phase has an absolute coefficient sum below 2.1 (maximum 2.023).
    // If all 12 input samples fit this bound, no interpolated point can lower the gain.
    if (!(Math.abs(l) <= this.quietSample && Math.abs(r) <= this.quietSample)) this.filterThrough = n + TAPS - 1;
    if (n <= this.filterThrough) {
      // Read each stereo pair once for all four phases. Keep each sum in tap order.
      let aL = 0, aR = 0, bL = 0, bR = 0, cL = 0, cR = 0, dL = 0, dR = 0;
      for (let j = 0; j < TAPS; j++) {
        const back = (n - j) & MASK, x = xl[back], y = xr[back];
        const a = PHASES[j], b = PHASES[TAPS + j], c = PHASES[2 * TAPS + j], d = PHASES[3 * TAPS + j];
        aL += a * x; aR += a * y;
        bL += b * x; bR += b * y;
        cL += c * x; cR += c * y;
        dL += d * x; dR += d * y;
      }
      p = Math.max(p, Math.abs(aL), Math.abs(aR), Math.abs(bL), Math.abs(bR),
        Math.abs(cL), Math.abs(cR), Math.abs(dL), Math.abs(dR));
    }
    peak[at] = p;
    /* frame n - 6's gain needed: under the ceiling at its own sample and at the points on both sides of it */
    const m = n - PEAK_DELAY;
    const top = Math.max(peak[m & MASK], p);
    const v = top > this.ceiling ? this.ceiling / top : 1;
    need[m & MASK] = v;
    if (v < 1) {
      this.low = m;
      if (v < this.minimum) this.minimum = v;
    }
    /* frame o goes out: its gain held a while after a peak, then back up, and down to any peak ahead of it in a
       straight line */
    const o = m - this.ahead;
    let g = this.gain;
    if (o - this.held > this.hold) {
      g *= this.release;
      if (g > 1) g = 1;
    }
    // Each ramp is at least w. While the held gain is already this low, no ramp
    // in the window can reduce it. Expired minima can only cause an extra scan.
    if (this.low >= o && this.minimum < g) {
      let minimum = 1;
      for (let k = 0; k <= this.ahead; k++) {
        const w = need[(o + k) & MASK];
        if (w < 1) {
          if (w < minimum) minimum = w;
          const t = w + (1 - w) * this.ramp[k];
          if (t < g) g = t;
        }
      }
      this.minimum = minimum;
    }
    this.gain = g;
    if (need[o & MASK] < 1) this.held = o;
    outL[i] = xl[o & MASK] * g;
    outR[i] = xr[o & MASK] * g;
    this.n = n + 1;
  }
}

/**
 * The film's bus: the mix turned by the delivery gain (`gainDb`: as much as brings it to the loudness it is delivered
 * at, plugins/film/lib/loudness.mjs toLoudness; 0 as mixed), then its peaks caught under `ceilingDb` (Limiter). Every film's sound
 * goes through it as it is delivered and as it is heard in the preview.
 */
export class Bus {
  /** @param {{ gainDb?: number, ceilingDb?: number, rate?: number }} [options] */
  constructor({ gainDb = 0, ceilingDb = CEILING_DB, rate = RATE } = {}) {
    this.limiter = new Limiter(ceilingDb, rate);
    this.gain = dbGain(gainDb);
    /* a change of gain in progress: by `step` a frame, `left` frames more */
    this.step = 0;
    this.left = 0;
    this.target = this.gain;
  }

  /** The frames between a sample going in and coming out (Limiter `latency`). */
  get latency() { return this.limiter.latency; }

  /**
   * Turn the bus to `db`, in a straight line over `frames` frames (the preview's, so a change while it plays does
   * not click; an export's gain is one for the whole film).
   * @param {number} db @param {number} [frames]
   */
  setGain(db, frames = 0) {
    this.target = dbGain(db);
    this.left = Math.max(0, Math.round(frames));
    if (this.left) this.step = (this.target - this.gain) / this.left;
    else this.gain = this.target;
  }

  /** Back to how it starts (the gain kept). */
  reset() {
    this.limiter.reset();
    if (this.left) { this.gain = this.target; this.left = 0; }
  }

  /**
   * A block through the bus: `inL`, `inR` in (the right the left itself for a mono block), what comes out of the
   * limiter into `outL`, `outR` (they may be the arrays given). Sound comes out `latency` frames after it went in.
   * @param {Float32Array} inL @param {Float32Array} inR @param {Float32Array} outL @param {Float32Array} outR
   */
  process(inL, inR, outL, outR) {
    const lim = this.limiter;
    for (let i = 0; i < inL.length; i++) {
      if (this.left) {
        this.left -= 1;
        this.gain = this.left ? this.gain + this.step : this.target;
      }
      const s = this.gain;
      lim.frame(inL[i] * s, inR[i] * s, outL, outR, i);
    }
  }
}

/**
 * Prime a fresh limiter before the audio clock starts. Processing a second of loud samples on the
 * real-time thread itself can take several render quanta. Only the last 512 frames of state need to
 * cross to the worklet. Both input arrays are scratch buffers and may be overwritten.
 * @param {Float32Array} left @param {Float32Array} right @param {number} gainDb @param {number} rate
 */
export function limiterHistory(left, right, gainDb, rate) {
  const bus = new Bus({ gainDb, rate });
  bus.process(left, right, left, right);
  const { l, r, peak, need, n, filterThrough, low, held, gain } = bus.limiter;
  return { l, r, peak, need, n, filterThrough, low, held, gain };
}

/**
 * A processor a clip's sound can go through: made for one clip with its step's settings, the rate and the clip's own
 * frame it is given first (0 where the clip starts), then given the clip's sound block after block. It may be given the
 * same arrays in and out. What comes out of it is `latency` frames late, and from a frame on is what a processor started
 * at the clip's start gives there once it was fed the `memory` frames before it (0 for either when it does not say).
 * @typedef {{ process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array): void, latency?: number, memory?: number }} Processor
 * @typedef {Processor & { latency: number, memory: number }} ClipChain
 * @typedef {{ name: string } & Record<string, unknown>} Step one processor in a clip's chain, by name, with its settings
 */

/** The processors there are, by name: one map for this realm, whichever copy of this module defines them. */
const KEY = Symbol.for('openfilm.sound.processors');
/** @typedef {(step: Step, rate: number, at: number) => Processor} Make */
/** @type {Map<string, Make>} */
const processors = /** @type {Record<symbol, Map<string, Make>>} */ (/** @type {unknown} */ (globalThis))[KEY] ??= new Map();
for (const [name, make] of Object.entries(PROCESSORS)) if (!processors.has(name)) processors.set(name, make);

/**
 * Makes a processor known by `name`, for clips' chains, beside the ones there are (sound-effects.mjs). In the preview
 * one is to be defined on the page and in the AudioWorklet's scope (a module added to the audio context that calls
 * this), in the export in Node's. How a clip names what its sound goes through in film.html is the plugin's
 * (plugins/film/lib/clip-audio.mjs).
 * @param {string} name @param {Make} make
 */
export function defineProcessor(name, make) {
  processors.set(name, make);
}

/**
 * A clip's chain: the processors its sound goes through, in order, after its speed and before its volume and fades
 * (its own level, like a fader after the inserts), in the preview (plugins/film/src/player/player.ts, a worklet node per
 * clip) and in the export (plugins/film/lib/shared.mjs mix, in Node) alike. Null for none, the clip mixed as it is. `at`: the
 * frame it will be given first. `film`: from which frame to which the sound it is given is in the film; what is given
 * beside that (chainReach) is heard by the processors that go by what is around a sound, and never by those that carry
 * a sound on. A step whose processor is not defined is an error.
 * @param {readonly Step[] | undefined} steps @param {number} [rate] @param {number} [at] @param {readonly [number, number]} [film] @returns {ClipChain | null}
 */
export function clipChain(steps, rate = RATE, at = 0, film) {
  if (!steps?.length) return null;
  /** @type {Processor[]} */
  const stages = [];
  const make = (/** @type {Step} */ step) => {
    const processor = processors.get(step.name);
    if (!processor) throw new Error(`no sound processor named "${step.name}"`);
    /* what a processor is given comes as late as those before it are */
    stages.push(processor(step, rate, step.name === 'only' ? at - stages.reduce((n, s) => n + (s.latency ?? 0), 0) : at));
  };
  let inside = !film;
  for (const step of steps) {
    if (film && !inside && !PASSING.includes(step.name)) { make({ name: 'only', from: film[0], to: film[1] }); inside = true; }
    make(step);
  }
  return chainOf(stages);
}

/** How many frames back what a chain's processors hold matters: all of them, and those that go by what is around a sound. @type {Map<string, { memory: number, near: number, latency: number }>} */
const reaches = new Map();

/**
 * How much of its file a clip at another speed is given beside it, before and after (s, as it plays): the same whatever
 * it goes through, but for a clip that goes on from the one before it (as much of that, up to JOINED). A stretch depends
 * on where it starts, so the preview's copy of a clip and an export start it at the same place, and other settings need
 * no other copy.
 */
const BESIDE = [1, 0.75], JOINED = 4;

/**
 * What a clip's chain is to be given of its file beside the clip, for the clip to be heard from its frame `from` on:
 * `before` frames ahead of that one, and `after` past its last. A noise is known by the pauses around a word, a voice's
 * pitch goes on from the wave before it: a clip cut close, or cut in two, sounds as it does in the whole recording.
 * `at` and `film` are clipChain's. Frames here are those of the clip's file as it plays, at the clip's speed: `place` is
 * the clip's first one (0 for a sound that has nothing of its file beside it: one played backwards), `had` how many
 * there are to be given before it, `length` the clip's, `joined` how many of them go on in the film right before the
 * clip and right after it, heard the same way (a clip cut in two: a room rings on through the cut). `stretched`: the clip
 * is at another speed, and always given from the same place (BESIDE), however late in it it is heard from.
 * @param {readonly Step[]} steps
 * @param {{ place: number, had?: number, from?: number, length?: number, joined?: readonly [number, number], stretched?: boolean }} clip
 */
export function chainReach(steps, { place, had = place, from = 0, length = Infinity, joined = [0, 0], stretched = false }) {
  const film = /** @type {[number, number]} */ ([place - joined[0], place + length + joined[1]]);
  if (stretched) {
    const beside = Math.min(had, Math.max(BESIDE[0], Math.min(JOINED, joined[0] / RATE)) * RATE);
    return { before: from + beside, after: BESIDE[1] * RATE, at: place - beside, film };
  }
  const key = JSON.stringify(steps);
  let reach = reaches.get(key);
  if (!reach) {
    const chain = /** @type {ClipChain} */ (clipChain(steps)), carries = steps.findIndex((s) => !PASSING.includes(s.name));
    const near = carries < 0 ? chain : clipChain(steps.slice(0, carries));
    if (reaches.size > 500) reaches.clear();
    reaches.set(key, reach = { memory: chain.memory, near: near?.memory ?? 0, latency: chain.latency });
  }
  const before = Math.min(had + from, reach.near + Math.min(reach.memory - reach.near, from + joined[0]));
  return { before, after: reach.latency, at: place + from - before, film };
}

/** @type {WeakMap<object, Processor[]>} */
const stagesOf = new WeakMap();
/** Processors as one. @param {Processor[]} stages @returns {ClipChain} */
function chainOf(stages) {
  /** @type {ClipChain} */
  const chain = {
    latency: stages.reduce((n, s) => n + (s.latency ?? 0), 0),
    memory: stages.reduce((n, s) => n + (s.memory ?? 0), 0),
    process(inL, inR, outL, outR) {
      let l = inL, r = inR;
      for (const stage of stages) {
        stage.process(l, r, outL, outR);
        l = outL;
        r = outR;
      }
    },
  };
  stagesOf.set(chain, stages);
  return chain;
}

/**
 * Change just the first insert while a clip is playing. The other processors keep their history and latency.
 * @param {ClipChain | null} chain @param {number} amount @param {number} [rate] @returns {ClipChain}
 */
export function rampVoiceClean(chain, amount, rate = RATE) {
  const stages = chain && stagesOf.get(chain);
  const first = stages?.[0];
  const clean = first instanceof VoiceClean ? first : new VoiceClean({ amount: 0 }, rate);
  clean.setAmount(amount, Math.max(1, Math.round(rate * 0.02)));
  if (!stages) return chainOf([clean]);
  if (first !== clean) stages.unshift(clean);
  return chainOf(stages);
}

/**
 * A chain as it stands, to go on in another realm (`unpackChain`): plain data a structured clone takes. The preview
 * warms a clip's chain on the page, where there is time for it, and hands it to the audio thread, where there is none.
 * Null for one with a processor that is not the engine's own.
 * @param {ClipChain} chain
 */
export function packChain(chain) {
  const stages = stagesOf.get(chain)?.map(packed);
  return stages?.every(Boolean) ? stages : null;
}

/** The chain packChain took down. @param {NonNullable<ReturnType<typeof packChain>>} stages @returns {ClipChain} */
export const unpackChain = (stages) => chainOf(stages.map((s) => /** @type {Processor} */ (unpacked(s))));
