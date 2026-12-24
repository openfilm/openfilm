/**
 * The film's sound engine (src/sound-engine.mjs) on the preview's audio thread: an AudioWorklet module the player adds
 * to its audio context (player.ts). The code that processes the samples is the engine's, the export's own, so what
 * the preview hears of a mix is what the export delivers of it, sample for sample.
 *
 * - `openfilm-bus`: the film's mix through its bus (the delivery gain, then the limiter): what is heard and metered.
 *   Its sound comes out `limiterLatency` frames after it went in. Told `{ gainDb, frames }`: turned there over that
 *   many frames. Told `{ start, history }`: at the exact start frame swap to a bus primed off the audio
 *   thread with the previous second of the mix, as an export would have heard it.
 * - `openfilm-clip`: a clip's sound through its chain, `processorOptions` a ClipStart: the chain as the page left it
 *   (warmed there, where there is time for it), or its steps; the frame of the context it is heard from, before which it
 *   is silent, and the one it ends at. A voiceClean message ramps the cleanup strength in place.
 *   It says 'end' there, and is told 'end' when it is let go of before.
 */
import { Bus, clipChain, rampVoiceClean, unpackChain, type ClipChain, type limiterHistory, type packChain, type Step } from 'openfilm/kernel/sound-engine';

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

/** What a clip's processor starts with: `start` null, from when it runs on; `end` null, until it is told. */
export type ClipStart = { chain: ReturnType<typeof packChain>; steps: Step[]; start: number | null; end: number | null; fadeIn?: boolean };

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
  private chain: ClipChain | null;
  /** the context's frame its chain takes in next, and the one it ends at */
  private at: number;
  private end: number;
  private ended = false;
  private silence = new Float32Array(128);
  private right = new Float32Array(128);

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const { chain, steps, start, end, fadeIn } = options.processorOptions as ClipStart;
    const clean = fadeIn && steps[0]?.name === 'voice-clean' ? steps[0] : null;
    this.chain = chain ? unpackChain(chain) : clipChain(clean ? steps.slice(1) : steps, sampleRate);
    if (clean) this.chain = rampVoiceClean(this.chain, Number(clean.amount), sampleRate);
    this.at = start ?? currentFrame;
    this.end = end ?? Infinity;
    this.port.onmessage = (e: MessageEvent<'end' | { voiceClean: number }>) => {
      if (e.data === 'end') this.ended = true;
      else this.chain = rampVoiceClean(this.chain, e.data.voiceClean, sampleRate);
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.ended) return false;
    if (currentFrame >= this.end) { this.port.postMessage('end'); return false; }
    const out = outputs[0];
    const n = out[0].length;
    if (this.at >= currentFrame + n) return true;
    if (this.silence.length < n) { this.silence = new Float32Array(n); this.right = new Float32Array(n); }
    const silence = this.silence.length === n ? this.silence : this.silence.subarray(0, n);
    const right = this.right.length === n ? this.right : this.right.subarray(0, n);
    /* made a moment too late: what went by unheard is silence to it, so what comes after is in its place */
    for (; this.at < currentFrame; this.at += n) {
      const missed = Math.min(n, currentFrame - this.at);
      this.chain?.process(silence.subarray(0, missed), silence.subarray(0, missed), out[0].subarray(0, missed), right.subarray(0, missed));
      if (missed < n) { this.at = currentFrame; break; }
    }
    out[0].fill(0);
    const from = this.at - currentFrame;
    const l = inputs[0]?.[0] ?? silence;
    const r = inputs[0]?.[1] ?? l;
    const outL = out[0], outR = out[1] ?? right;
    if (this.chain) this.chain.process(l.subarray(from), r.subarray(from), outL.subarray(from), outR.subarray(from));
    else { outL.set(l); outR.set(r); }
    const past = this.end - currentFrame;
    if (past < n) { outL.fill(0, past); outR.fill(0, past); }
    this.at = currentFrame + n;
    return true;
  }
}

registerProcessor('openfilm-bus', BusProcessor);
registerProcessor('openfilm-clip', ClipProcessor);
