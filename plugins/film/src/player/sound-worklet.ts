/**
 * The film's sound engine (src/sound-engine.mjs) on the preview's audio thread: an AudioWorklet module the player adds
 * to its audio context (player.ts). The code that processes the samples is the engine's, the export's own, so what
 * the preview hears of a mix is what the export delivers of it, sample for sample.
 *
 * - `openfilm-bus`: the film's mix through its bus (the delivery gain, then the limiter): what is heard and metered.
 *   Its sound comes out `limiterLatency` frames after it went in. Told `{ gainDb, frames }`: turned there over that
 *   many frames. Told `{ start, history }`: at the exact start frame swap to a bus primed off the audio
 *   thread with the previous second of the mix, as an export would have heard it.
 * - `openfilm-clip`: a clip's sound through its chain (clipChain), `processorOptions: { chain, warm }`; `warm` is the
 *   clip's own sound of the second before where it starts playing, when it starts inside the clip. Told `{ chain }`:
 *   fade to a new setting, or to the unprocessed sound for an empty chain. Told 'end': done.
 */
import { Bus, clipChain, type limiterHistory, type Processor, type Step } from 'openfilm/kernel/sound-engine';

/* what the audio thread's scope has */
declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new (options: AudioWorkletNodeOptions) => AudioWorkletProcessor & { process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean }): void;

/** A mix and the bus's other messages. */
/** `end`: its player was closed (the page's audio context goes on for the others): the bus stops for good. */
export type BusMessage = { gainDb: number; frames: number } | { start: number; history: ReturnType<typeof limiterHistory> | null } | { end: true };

/** A block of `n` frames thrown away: what a warm-up's output goes into. */
const away = (n: number) => new Float32Array(n);

class BusProcessor extends AudioWorkletProcessor {
  private bus: Bus;
  /** the bus started anew and warmed, taken at frame `start` */
  private next: { bus: Bus; start: number } | null = null;
  private gainDb: number;
  private silence = new Float32Array(128);
  private right = new Float32Array(128);
  private ended = false;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    this.gainDb = Number((options.processorOptions as { gainDb?: number } | undefined)?.gainDb) || 0;
    this.bus = new Bus({ gainDb: this.gainDb, rate: sampleRate });
    this.port.onmessage = (e: MessageEvent<BusMessage>) => this.told(e.data);
  }

  told(m: BusMessage) {
    if ('end' in m) { this.ended = true; return; }
    if ('gainDb' in m) {
      this.gainDb = m.gainDb;
      this.bus.setGain(m.gainDb, m.frames);
      this.next?.bus.setGain(m.gainDb);
      return;
    }
    const bus = new Bus({ gainDb: this.gainDb, rate: sampleRate });
    if (m.history) Object.assign(bus.limiter, m.history);
    this.next = { bus, start: m.start };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.ended) return false;
    const out = outputs[0];
    const n = out[0].length;
    if (this.silence.length < n) { this.silence = new Float32Array(n); this.right = new Float32Array(n); }
    const l = inputs[0]?.[0] ?? (this.silence.length === n ? this.silence : this.silence.subarray(0, n));
    const r = inputs[0]?.[1] ?? l;
    const outL = out[0], outR = out[1] ?? this.right.subarray(0, n);
    const next = this.next;
    /* the bus started anew from its frame on: this block's frames before it go through the one there was */
    if (next && next.start < currentFrame + n) {
      const k = Math.max(0, Math.min(n, next.start - currentFrame));
      if (k) this.bus.process(l.subarray(0, k), r.subarray(0, k), outL.subarray(0, k), outR.subarray(0, k));
      this.bus = next.bus;
      this.next = null;
      this.bus.process(l.subarray(k), r.subarray(k), outL.subarray(k), outR.subarray(k));
    } else this.bus.process(l, r, outL, outR);
    return true;
  }
}

class ClipProcessor extends AudioWorkletProcessor {
  private chain: Processor | null;
  private pending: Step[] | null = null;
  private next: Processor | null = null;
  private fade = 0;
  private readonly frames = Math.max(1, Math.round(sampleRate * 0.02));
  private wetL = new Float32Array(128);
  private wetR = new Float32Array(128);
  private ended = false;
  private silence = new Float32Array(128);
  private right = new Float32Array(128);

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const { chain, warm, fadeIn } = (options.processorOptions ?? {}) as { chain?: Step[]; warm?: [Float32Array, Float32Array] | null; fadeIn?: boolean };
    this.chain = fadeIn ? null : clipChain(chain, sampleRate);
    if (fadeIn && chain) this.pending = chain;
    if (warm && this.chain) this.chain.process(warm[0], warm[1], away(warm[0].length), away(warm[0].length));
    this.port.onmessage = (e: MessageEvent<'end' | { chain: Step[] }>) => {
      if (e.data === 'end') this.ended = true;
      else this.pending = e.data.chain;
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.ended) return false;
    const out = outputs[0];
    const n = out[0].length;
    if (this.silence.length < n) { this.silence = new Float32Array(n); this.right = new Float32Array(n); }
    const l = inputs[0]?.[0] ?? (this.silence.length === n ? this.silence : this.silence.subarray(0, n));
    const r = inputs[0]?.[1] ?? l;
    const outL = out[0], outR = out[1] ?? this.right.subarray(0, n);
    if (this.chain) this.chain.process(l, r, outL, outR);
    else { outL.set(l); outR.set(r); }
    /* Coalesce slider changes during a ramp. The following ramp starts exactly where the previous one ended. */
    if (!this.fade && this.pending) {
      this.next = clipChain(this.pending, sampleRate);
      this.pending = null;
      this.fade = this.frames;
    }
    if (this.fade) {
      if (this.wetL.length !== n) { this.wetL = new Float32Array(n); this.wetR = new Float32Array(n); }
      if (this.next) this.next.process(l, r, this.wetL, this.wetR);
      const left = this.next ? this.wetL : l, right = this.next ? this.wetR : r;
      for (let i = 0; i < n; i++) {
        const k = Math.min(1, (this.frames - this.fade + i + 1) / this.frames);
        outL[i] += (left[i] - outL[i]) * k;
        outR[i] += (right[i] - outR[i]) * k;
      }
      this.fade = Math.max(0, this.fade - n);
      if (!this.fade) { this.chain = this.next; this.next = null; }
    }
    return true;
  }
}

registerProcessor('openfilm-bus', BusProcessor);
registerProcessor('openfilm-clip', ClipProcessor);
