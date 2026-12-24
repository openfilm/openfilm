// What the preview plays of a film, against what an export delivers of it: the player itself and its worklets (player.ts,
// sound-worklet.ts) over a small audio context made here, which renders when it is told to, sample for sample.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audioClips, mix } from 'openfilm/kernel/media-tools';
import { tempoSound } from 'openfilm/kernel/server/derived';
import { RATE, limiterLatency } from 'openfilm/kernel/sound-engine';
import { audioSteps, joinSounds } from '../../lib/clip-audio.mjs';
import { Player, type Sound } from './player.ts';

const skip = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'needs ffmpeg';
const QUANTUM = 128;
type Sides = [Float32Array, Float32Array];

/* ── a small audio context ───────────────────────────────────────────────── */

/** A value over time, as an AudioParam has it. */
class Param {
  private base: number;
  private events: { time: number; value: number; ramp?: true }[] = [];
  constructor(value: number) { this.base = value; }
  get value() { return this.base; }
  set value(v: number) { this.base = v; }
  setValueAtTime(value: number, time: number) { this.add({ time, value }); }
  linearRampToValueAtTime(value: number, time: number) { this.add({ time, value, ramp: true }); }
  cancelScheduledValues(time: number) { this.events = this.events.filter((e) => e.time < time); }
  cancelAndHoldAtTime(time: number) {
    const value = this.at(time), ramp = this.events.find((e) => e.time > time)?.ramp;
    this.events = [...this.events.filter((e) => e.time <= time), { time, value, ...(ramp ? { ramp } : {}) }];
  }
  private add(e: { time: number; value: number; ramp?: true }) { this.events.push(e); this.events.sort((a, b) => a.time - b.time); }
  at(time: number) {
    let v = this.base, from = 0;
    for (const e of this.events) {
      if (e.time <= time) { v = e.value; from = e.time; } else return e.ramp ? v + ((e.value - v) * (time - from)) / (e.time - from) : v;
    }
    return v;
  }
}

/** A node: what it is given added together, and what it makes of it, once for each quantum. */
class Node {
  inputs = new Set<Node>();
  outs = new Set<Node>();
  private done = -1;
  private last: Sides | null = null;
  ctx: Context;
  constructor(ctx: Context) { this.ctx = ctx; }
  connect(to: Node) { to.inputs.add(this); this.outs.add(to); return to; }
  disconnect() { for (const to of this.outs) to.inputs.delete(this); this.outs.clear(); }
  pull(): Sides | null {
    if (this.done !== this.ctx.frame) { this.done = this.ctx.frame; this.last = this.make(this.given()); }
    return this.last;
  }
  given(): Sides | null {
    let sum: Sides | null = null;
    for (const n of this.inputs) {
      const part = n.pull();
      if (!part) continue;
      sum ??= [new Float32Array(QUANTUM), new Float32Array(QUANTUM)];
      for (const c of [0, 1] as const) for (let i = 0; i < QUANTUM; i++) sum[c][i] += part[c][i];
    }
    return sum;
  }
  make(input: Sides | null): Sides | null { return input; }
}
class Gain extends Node {
  gain = new Param(1);
  override make(input: Sides | null): Sides | null {
    return input && input.map((c) => c.map((v, i) => v * this.gain.at((this.ctx.frame + i) / RATE))) as Sides;
  }
}
class Source extends Node {
  buffer: Buffered | null = null;
  onended: (() => void) | null = null;
  private when = Infinity;
  private from = 0;
  private until = 0;
  start(when: number, offset: number, duration: number) { this.when = Math.round(when * RATE); this.from = Math.round(offset * RATE); this.until = this.when + Math.round(duration * RATE); }
  stop() { this.until = 0; }
  override make(): Sides | null {
    const { frame } = this.ctx;
    if (!this.buffer || frame + QUANTUM <= this.when) return null;
    if (frame >= this.until) { const ended = this.onended; this.onended = null; if (ended) this.ctx.later.push(ended); return null; }
    return this.buffer.sides.map((c) => Float32Array.from({ length: QUANTUM }, (_, i) => {
      const at = frame + i;
      return at < this.when || at >= this.until ? 0 : c[this.from + at - this.when] ?? 0;
    })) as Sides;
  }
}
type Processor = { port: { onmessage?: (e: { data: unknown }) => void; postMessage: (data: unknown) => void }; process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean };
const processors = new Map<string, new (options: unknown) => Processor>();
class Worklet extends Node {
  port: { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
  private it: Processor;
  private over = false;
  constructor(ctx: Context, name: string, options: unknown) {
    super(ctx);
    frameNow = ctx.frame;
    this.it = new (processors.get(name)!)(structuredClone(options));
    this.port = { onmessage: null, postMessage: (data) => this.it.port.onmessage?.({ data: structuredClone(data) }) };
    this.it.port.postMessage = (data) => { ctx.later.push(() => this.port.onmessage?.({ data })); };
    ctx.made.push(name);
  }
  addEventListener() {}
  override make(input: Sides | null): Sides | null {
    if (this.over) return null;
    const out: Sides = [new Float32Array(QUANTUM), new Float32Array(QUANTUM)];
    frameNow = this.ctx.frame;
    if (!this.it.process([input ?? []], [out])) this.over = true;
    return out;
  }
}
class Buffered {
  sides: Sides;
  constructor(sides: Sides) { this.sides = sides; }
  numberOfChannels = 2;
  sampleRate = RATE;
  get length() { return this.sides[0].length; }
  copyFromChannel(to: Float32Array, channel: 0 | 1, start = 0) { to.set(this.sides[channel].subarray(start, start + to.length)); }
}
let frameNow = 0;
let ctx: Context;
class Context extends EventTarget {
  state = 'running';
  sampleRate = RATE;
  frame = 0;
  /** what happens after the quantum being made, and the worklets there were */
  later: (() => void)[] = [];
  made: string[] = [];
  destination = new Node(this);
  audioWorklet = { addModule: async () => {} };
  constructor() { super(); ctx = this; }
  get currentTime() { return this.frame / RATE; }
  createGain = () => new Gain(this);
  createDynamicsCompressor = () => Object.assign(new Node(this), { threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} });
  createAnalyser = () => new Node(this);
  createChannelSplitter = () => new Node(this);
  createBufferSource = () => new Source(this);
  async decodeAudioData(bytes: ArrayBuffer) { return new Buffered(sidesOf(Buffer.from(bytes))); }
  async close() {}
  /** So many seconds of what comes out of it. */
  render(seconds: number): Sides {
    const n = Math.round((seconds * RATE) / QUANTUM) * QUANTUM, out: Sides = [new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i += QUANTUM) {
      const made = this.destination.pull();
      if (made) for (const c of [0, 1] as const) out[c].set(made[c], i);
      this.frame += QUANTUM;
      for (const f of this.later.splice(0)) f();
    }
    return out;
  }
}

/* ── sounds ──────────────────────────────────────────────────────────────── */

/** A WAV of 32-bit floats, two sides. */
function wave([l, r]: Sides): Buffer {
  const data = new Float32Array(l.length * 2);
  for (let i = 0; i < l.length; i++) { data[2 * i] = l[i]; data[2 * i + 1] = r[i]; }
  const h = Buffer.alloc(44);
  h.write('RIFF'); h.writeUInt32LE(36 + data.byteLength, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 8, 28);
  h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(data.byteLength, 40);
  return Buffer.concat([h, Buffer.from(data.buffer)]);
}
function sidesOf(b: Buffer): Sides {
  const from = b.indexOf('data') + 8, one = b.readUInt16LE(22) === 1, step = one ? 4 : 8, n = Math.floor((b.length - from) / step);
  const l = new Float32Array(n), r = new Float32Array(n);
  for (let i = 0; i < n; i++) { l[i] = b.readFloatLE(from + step * i); r[i] = one ? l[i] : b.readFloatLE(from + step * i + 4); }
  return [l, r];
}
/** Ten seconds of syllables on a note that moves, over a little noise. */
function said(): Sides {
  const n = 10 * RATE, l = new Float32Array(n), r = new Float32Array(n);
  let phase = 0, seed = 7, a = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE, u = (t % 0.31) / 0.25, hz = 130 * 2 ** (0.15 * Math.sin(3 * t));
    phase += hz / RATE;
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    a = 0.9 * a + 0.001 * (seed / 0x3fffffff - 1);
    let v = 0;
    if (u < 1 && t % 2.5 < 1.9) for (let h = 1; h <= 20; h++) v += Math.sin(2 * Math.PI * h * phase) / (h * (1 + ((h * hz - 600 - 300 * Math.sin(5 * t)) / 200) ** 2));
    l[i] = 0.3 * v * Math.max(0, Math.sin(Math.PI * Math.min(1, u))) ** 0.6 + a;
    r[i] = 0.6 * l[i] + a;
  }
  return [l, r];
}

let dir = '';
const saved = new Map<string, PropertyDescriptor | undefined>();
const set = (key: string, value: PropertyDescriptor) => { saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { configurable: true, ...value }); };
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'openfilm-heard-'));
  writeFileSync(join(dir, 'said.wav'), wave(said()));
  set('window', { value: globalThis });
  set('requestIdleCallback', { value: () => {} });
  set('AudioContext', { value: Context });
  set('OfflineAudioContext', { value: Context });
  set('AudioWorkletNode', { value: Worklet });
  set('AudioWorkletProcessor', { value: class { port = { postMessage() {} }; } });
  set('registerProcessor', { value: (name: string, processor: new (options: unknown) => Processor) => { processors.set(name, processor); } });
  set('sampleRate', { value: RATE });
  set('currentFrame', { get: () => frameNow });
  /* what Studio answers, with how long it is: the file, a part of it backwards, or a part of it at another speed */
  const answer = (file: Buffer, more = {}) => new Response(new Uint8Array(file), { headers: { 'x-sound-length': String(sidesOf(file)[0].length / RATE), 'content-length': String(file.length), ...more } });
  set('fetch', { value: async (address: string) => {
    const url = new URL(address), rel = url.pathname.slice(1), tempo = url.searchParams.get('sound-tempo'), back = url.searchParams.get('sound-reverse');
    if (tempo) {
      const [from, to, speed] = tempo.split(',').map(Number);
      const made = await tempoSound(dir, rel, 1, from, to, speed, undefined, Number(url.searchParams.get('sound-pitch') ?? 1));
      return answer(made!, { 'x-sound-tempo': '1' });
    }
    const file = readFileSync(join(dir, rel));
    if (!back) return answer(file);
    const [from, to] = back.split(',').map((s) => Math.round(Number(s) * RATE));
    return answer(wave(sidesOf(file).map((c) => c.slice(from, to).reverse()) as Sides));
  } });
});
after(() => {
  for (const [key, was] of saved) if (was) Object.defineProperty(globalThis, key, was); else Reflect.deleteProperty(globalThis, key);
  rmSync(dir, { recursive: true, force: true });
});

/** The film's sound as an export has it. */
async function exported(sounds: Sound[], seconds: number): Promise<Sides> {
  const out = join(dir, 'out.wav');
  await mix(audioClips(dir, 'film.html', sounds.map((s) => ({ ...s, src: s.src.slice(1) }))), seconds, out, ['-c:a', 'pcm_f32le'], { limit: true });
  return sidesOf(readFileSync(out));
}
/** How long after it was told to play what the player plays comes out (frames). */
const LATE = Math.round(0.03 * RATE) + limiterLatency(RATE);
/** The largest difference between what is heard from frame `a` on and the film from frame `b` on, over `n` frames. */
function apart(heard: Sides, a: number, film: Sides, b: number, n: number) {
  let worst = 0;
  for (const c of [0, 1] as const) for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(heard[c][a + i] - film[c][b + i]));
  return worst;
}
async function playerOf(sounds: Sound[], seconds: number, t = 0) {
  const player = new Player();
  player.load('http://localhost/', sounds, seconds);
  player.seek(t);
  await player.cue(t);
  /* the sound engine's module is a promise or two away, a copy at another speed takes a moment */
  await Promise.all([...player['buffers'].values()].map((entry) => entry.buffer));
  for (let i = 0; i < 200 && !player['bus']; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(player['bus'], 'the sound engine runs');
  return player;
}

const sound: Sound = { src: '/said.wav', clip: 'a', at: 0, from: 0, to: 10, volume: 1, speed: 1 };
const speech = audioSteps({ denoise: 0.5, dereverb: 0.3, enhance: 0.5, voice: 'woman', eq: [3, 0, 2] }), hall = audioSteps({ voice: 'deep', place: 'hall', balance: 0.3 });

test('a film of changed sounds is heard as it is delivered, sample for sample, from its start and from the middle', { skip, timeout: 240_000 }, async () => {
  const sounds = joinSounds<Sound>([
    { ...sound, at: 0.5, from: 1, to: 3.137, volume: 0.6, fade: [0.3, 0], chain: hall },
    { ...sound, clip: 'b', at: 2.637, from: 3.137, to: 7, volume: 0.6, fade: [0, 0.5], chain: hall },
    { ...sound, clip: 'c', at: 1.2, from: 2, to: 8, speed: 1.5, volume: 0.5, chain: speech },
    { ...sound, clip: 'd', at: 3, from: 2.5, to: 5, speed: 0.8, preservesPitch: false, volume: 0.4, chain: speech, levels: [[0.5, 0.2], [2, 1]] },
    { ...sound, clip: 'e', at: 5.5, from: 0.4, to: 2.4, reverse: true, volume: 0.7, chain: speech },
    { ...sound, clip: 'f', at: 4.4, from: 6, to: 7, volume: 0.3 },
    { ...sound, clip: 'g', at: 0.25, from: 1, to: 1.2, volume: 0.5, chain: hall },
  ]);
  assert.ok(sounds[0].joined && sounds[1].joined, 'a clip cut in two');
  const film = await exported(sounds, 8), player = await playerOf(sounds, 8);
  try {
    assert.ok(film[0].some((v) => Math.abs(v) > 0.1));
    /* a volume over time is heard in straight steps, a hundredth of a dB off its curve */
    const least = 3e-5;
    player.play(0);
    const heard = ctx.render(8);
    assert.deepEqual([...new Set(ctx.made)], ['openfilm-bus', 'openfilm-clip']);
    assert.ok(apart(heard, LATE, film, 0, 7.9 * RATE) < least, `from its start: ${apart(heard, LATE, film, 0, 7.9 * RATE)}`);
    for (const t of [1.7, 3.05, 5.9]) {
      player.play(t);
      const from = Math.round(t * RATE), some = ctx.render(1.5);
      assert.ok(apart(some, LATE, film, from, 1.4 * RATE) < least, `from ${t} s: ${apart(some, LATE, film, from, 1.4 * RATE)}`);
    }
  } finally { player.close(); }
});

test('changed while it plays, a clip goes over to its new sound at once, without a click, and is from there on what an export has', { skip, timeout: 240_000 }, async () => {
  const other: Sound = { ...sound, clip: 'b', volume: 0.3, from: 4, to: 10, at: 0 };
  const was = [{ ...sound, chain: audioSteps({ denoise: 0.5 }) }, other], steps: Sound[][] = [
    [{ ...sound, chain: audioSteps({ denoise: 0.5, place: 'hall' }) }, other], [{ ...sound, volume: 0.5, chain: audioSteps({ voice: 'robot' }) }, other], [{ ...sound }, other], [{ ...sound, chain: speech }, other],
  ];
  const player = await playerOf(was, 6);
  /* how far one sample is from the next at most: what a click would go over */
  const steepest = ([l]: Sides, a = 1, b = l.length) => { let most = 0; for (let i = a; i < b; i++) most = Math.max(most, Math.abs(l[i] - l[i - 1])); return most; };
  try {
    const films = [];
    for (const s of [was, ...steps]) films.push(await exported(s, 6));
    player.play(0);
    const before = ctx.render(1);
    assert.ok(apart(before, LATE, films[0], 0, 0.9 * RATE) < 2e-6);
    let at = before[0].length;
    for (const [i, now] of steps.entries()) {
      const clips = ctx.made.length, rest = player['live'].find((p) => p.part.clip === 'b');
      player['swapped'].at = -Infinity;
      player.load('http://localhost/', now, 6);
      assert.equal(player['live'].find((p) => p.part.clip === 'b'), rest, 'the other sound plays on');
      assert.ok(ctx.made.length - clips <= 1, 'one chain made anew, no more');
      const heard = ctx.render(1), film = films[i + 1];
      const over = Math.ceil(0.07 * RATE) + limiterLatency(RATE);
      assert.ok(apart(heard, over, film, at + over - LATE, heard[0].length - over) < 2e-6, `change ${i + 1}: ${apart(heard, over, film, at + over - LATE, heard[0].length - over)}`);
      assert.ok(steepest(heard, 1, over) < 1.5 * Math.max(steepest(film, at, at + RATE), steepest(films[i], at, at + RATE)), `change ${i + 1}: no click`);
      at += heard[0].length;
    }
  } finally { player.close(); }
});
