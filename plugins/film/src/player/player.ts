/**
 * The film's sound, played with Web Audio, and the clock the picture follows. The picture is drawn in the preview
 * (another origin, see Preview), which runs its own frames from this clock's anchor (`anchor`, told on each change
 * through `onAnchor`): a straight line from a film second at a moment of the page's clock, at the playing rate. While
 * the sound plays, that line is where the sound is heard: the audio context says when the sample it plays now reaches
 * the ears (its output timestamp, the device's latency included), and the line follows it, eased so the picture never
 * jumps. A browser that will not start the sound yet (no click on the page so far, an embedding app's stricter rules)
 * does not stop the film: the line is then the page's clock alone, the picture plays silent, and the sound joins where
 * the film is as soon as the browser lets it start.
 *
 * `sounds` is the timeline's own list (plugins/film/lib/timeline.mjs `__filmSounds`): each sound clip's sound and each video's own,
 * already placed and cut to its clip, with its volume and speed. Each file's sound is fetched small (`?sound`, see
 * studio/server/pages.mjs): a video's is a copy of its sound alone, never the whole video. A sound heard at its own
 * speed (its clip's speed by the viewer's is 1) is decoded and played sample-accurate if its length is known and
 * it fits the page's decode budget. Otherwise it streams, as below. One heard faster or
 * slower is played by the browser's own media element with its pitch kept (`preservesPitch`), in the same mix:
 * another speed is heard at once, with nothing made for it, and its place is checked against the film as it plays.
 * One whose rate is beyond what a browser plays (faster than 16×, slower than 1/16×) is not heard: its picture goes
 * on alone, by its frames (plugins/film/lib/timeline.mjs), and the export mixes it from the file. A sound not decoded
 * yet (a video just put on: its copy still being made, then fetched and decoded whole, seconds for a long one) is
 * streamed by a media element meanwhile, heard at once, and handed to its decoded sound as soon as that is ready
 * (handOver); one that cannot be decoded is streamed every time. Sounds are started a few seconds ahead of the film,
 * not all at once: a film of hundreds of sounds starts as quickly as one of a few.
 *
 * Every sound goes through one mix, then the film's bus (the delivery gain and the limiter) as the export has them:
 * the sound engine's own code (src/sound-engine.mjs), run in an AudioWorklet (sound-worklet.ts) at the export's rate,
 * so what is heard of a mix is what is delivered of it; played from the middle, the bus is first fed the second
 * before, as the export had it there. A clip with a chain (`chain`, none today) goes through it, in a worklet of its
 * own, before its volume and fades. The bus is metered (`levels`: the audio meters read it while the film plays,
 * nothing reads it paused) before the person's volume. Solo (`setHeard`) leaves the clips of the other tracks out of
 * what plays here only: the film and its exports are as they are.
 */

import { SPEED_MAX, SPEED_MIN } from '../lib/playback-speed.ts';
import { MEDIA_RATE_MAX, MEDIA_RATE_MIN, levelAt, mediaPlays, type VolumePoint } from '../../lib/film-doc.mjs';
import { RATE, limiterLatency, type Step } from 'openfilm/kernel/sound-engine';
import type { BusMessage } from './sound-worklet.ts';

/** Sounds fetched at once; the others wait, the ones nearest to where the film is first. */
const FETCHES = 3;
/** How far ahead of the film sounds are started (film seconds); the rest are started as the film gets near them. */
const AHEAD = 8;
/** How often, while playing, sounds coming up are started and the line is checked against the sound (ms). */
const CHECK_MS = 250;
/** How long after now a sound can be started at the soonest (s): sooner, its start is cut. */
const LEAD = 0.03;
/**
 * While playing, the sound's clock moving less than this share of the page's over a check has stopped (the device
 * gives it no time); STALLED checks in a row of it, and the film plays on by the page's clock alone, silent, until
 * the sound's clock moves again for as many checks (see watch).
 */
const MOVING = 0.5;
const STALLED = 2;
/** A sound played by a media element further than this from where the film is (s) is put back in its place. */
const DRIFT = 0.12;
/** After a sound is put back in its place, how long it is left to settle before it is checked again (ms). */
const SETTLE_MS = 1000;
/** How much of the film before where it plays from the sound engine is fed first, unheard (s). */
const WARM = 1;
/** How long a change of the delivery gain takes while the film plays (s), so it does not click. */
const GAIN_RAMP = 0.02;
/** How long a sound streamed while it was decoded fades out once its decoded sound has taken over (s), so it does not click. */
const HANDOVER = 0.03;
/**
 * Sounds longer than this (s) are not decoded: a media element plays them as they stream (see voice). Decoded, a
 * sound is held whole at the context's rate, 32-bit, each channel: a 3-hour recording would be some 5 GB. Up to
 * 30 minutes (about 690 MB in stereo at 48 kHz) it can still be decoded, so a talking head of that length stays in
 * sync sample for sample.
 */
export const LONG_SOUND = 30 * 60;
// Timelines kept open and version previews share one renderer. Charge pending reads, decodes and retained buffers
// together, even before any player has opened the audio device.
const PCM_BUDGET = 768 * 1024 * 1024;
let pageSoundBytes = 0;
/** The header the projects' origin tells a sound's length in (s), see studio/server/pages.mjs SOUND_LENGTH. */
const SOUND_LENGTH = 'x-sound-length';

/** A missing probe cannot bound a whole-file decode. The browser can still play the stream. */
export function decodes(length: number | null): boolean {
  return length != null && length > 0 && length <= LONG_SOUND;
}

/**
 * `fade`: its fades in and out, film seconds, already fitted to its length (plugins/film/lib/timeline.mjs). `levels`: its
 * volume over its time, `[seconds into it on the film, level, curve to the next?]` (film-doc clipLevels). `chain`: what its sound goes
 * through before its volume and fades (src/sound-engine.mjs clipChain); no clip has one yet.
 */
export type Sound = { src: string; stream?: number; at: number; from: number; to: number; volume: number; speed: number; reverse?: true; clip?: string; fade?: [number, number]; levels?: VolumePoint[]; chain?: Step[] };

/** The cache reverses only the trimmed interval, in source seconds, rounded to the film's time precision. */
const reverseBounds = (s: Pick<Sound, 'from' | 'to'>): string => `${s.from.toFixed(3)},${s.to.toFixed(3)}`;

/**
 * What a sound is fetched and kept by: its file, and which of the file's sounds (`stream`, film.html's #track=; the
 * first is the file's own name).
 */
export const soundKey = (s: Pick<Sound, 'src' | 'stream'> & Partial<Pick<Sound, 'reverse' | 'from' | 'to'>>): string => {
  const key = s.stream && s.stream > 1 ? `${s.src}#track=${s.stream}` : s.src;
  return s.reverse && s.from !== undefined && s.to !== undefined ? `${key}|reverse=${reverseBounds({ from: s.from, to: s.to })}` : key;
};

/**
 * Where the film is while it plays: film second `t` at `at` (ms on the page's clock, performance.now()), moving on
 * `rate` film seconds a second.
 */
export type Anchor = { t: number; at: number; rate: number };

/** The film second an anchor puts at `now` (ms on the page's clock): `t` until its moment comes, then on from there. */
export function anchorTime(a: Anchor, now: number): number {
  return a.t + (Math.max(0, now - a.at) / 1000) * a.rate;
}

/** A change of the sound's lead over the page's clock eased in at most this much per check (s): 0.2% of a second. */
export const EASE_STEP = 0.0005;
/** A change larger than this is taken at once (s): another output device, a stall of the sound. */
export const JUMP = 0.05;

/**
 * How far the audio clock is ahead of the page's (s), as last taken (`current`, null before the first), moved toward
 * what the output timestamp says now (`measured`): eased by EASE_STEP a check so the picture following it never jumps,
 * at once when it is far off or nothing was taken yet.
 */
export function easedLead(current: number | null, measured: number): number {
  if (current == null || Math.abs(measured - current) > JUMP) return measured;
  return current + Math.max(-EASE_STEP, Math.min(EASE_STEP, measured - current));
}

/** How many straight steps a stretch between two of a sound's volume points is heard as (its level's cube root is straight, or its curve's). */
const LEVEL_STEPS = 32;

/**
 * A sound's gain as its fades and its volume over its time have it: where it is at `local` seconds into its `length`,
 * then each corner of its fades' ramps after that (the ramp up's end, the ramp down's start, its end), each of its
 * volume's points, and LEVEL_STEPS steps between two of those, each as [local seconds, gain]. Straight lines between,
 * as the film's mix and its picture have them (plugins/film/lib/film-doc.mjs fadeGain, levelAt): a stretch between two
 * volume points is a curve, heard as steps close enough (a hundredth of a dB off it on a fall of 18 dB).
 */
export function fadeSteps(local: number, length: number, fade: readonly [number, number] | undefined, levels?: readonly (readonly [number, number, string?])[]): [number, number][] {
  const gain = (u: number) => fadeAt(u, length, fade) * (levels?.length ? levelAt(levels, u) : 1);
  const at = new Set<number>();
  if (fade) for (const u of [fade[0], length - fade[1], length]) at.add(u);
  if (levels?.length) {
    at.add(length);
    for (let i = 0; i < levels.length; i++) {
      at.add(levels[i][0]);
      const next = levels[i + 1];
      if (!next || next[1] === levels[i][1]) continue;
      for (let k = 1; k < LEVEL_STEPS; k++) at.add(levels[i][0] + ((next[0] - levels[i][0]) * k) / LEVEL_STEPS);
    }
  }
  const steps: [number, number][] = [[local, gain(local)]];
  for (const u of [...at].sort((a, b) => a - b)) if (u > local + 1e-6 && u <= length) steps.push([u, gain(u)]);
  return steps;
}

/** A sound's gain from its fades `u` seconds into its `length` (see fadeSteps). */
function fadeAt(u: number, length: number, fade: readonly [number, number] | undefined): number {
  if (!fade) return 1;
  let g = 1;
  if (fade[0] > 0) g = Math.min(g, u / fade[0]);
  if (fade[1] > 0) g = Math.min(g, (length - u) / fade[1]);
  return Math.max(0, Math.min(1, g));
}

/** The mix's level now, by channel (left, right): its latest samples, as the audio meters read them. */
export type MixSamples = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];

/** A sound's length on the film (s). */
const lengthOf = (s: Sound) => (s.to - s.from) / s.speed;

/**
 * The rate a sound's media element plays its file at, its pitch kept: its clip's speed by the viewer's, within what a
 * browser plays (MEDIA_RATE_MIN to _MAX; a sound beyond them is not heard, see startDue). Null when that is 1: the
 * sound is decoded and played as it is.
 */
export function stretchRate(speed: number, rate: number): number | null {
  const v = Math.round(speed * rate * 1e4) / 1e4;
  return v === 1 ? null : Math.max(MEDIA_RATE_MIN, Math.min(MEDIA_RATE_MAX, v));
}

/** Where in its playback file a sound is at film second `t`. Reversed copies start at zero. */
export function fileTime(s: Sound, t: number): number {
  return (s.reverse ? 0 : s.from) + (t - s.at) * s.speed;
}

/**
 * A sound played by a media element: the element, what it goes through in the mix, when it was last put back, and
 * what starts it once its file is ready (`ready`, listened for until then).
 */
type Voice = { el: HTMLAudioElement; source: MediaElementAudioSourceNode; gain: GainNode; chain: AudioWorkletNode | null; sound: Sound; timer: number; settled: number; ready?: () => void };

/**
 * Where a sound joins the film when its file is ready only now (its copy was still being made, the file slow to read):
 * the film second the mix plays at audio-clock time `ctxNow`, not where it was when loading began; null when the
 * sound has ended by then.
 */
export function joinAt(s: Sound, heard: { t: number; at: number }, ctxNow: number, rate: number, from: number): number | null {
  const now = Math.max(from, heard.t + (ctxNow - heard.at) * rate);
  return now >= s.at + lengthOf(s) ? null : now;
}

/** How far film time `t` is from a sound: 0 while it plays, else until it starts; one already past after all those. */
function awayFrom(s: Sound, t: number) {
  const end = s.at + lengthOf(s);
  return t < s.at ? s.at - t : t < end ? 0 : 1e6 + t - end;
}

/** Rank each file's sound by its nearest clip in one pass. A fetch left over from an edit comes last.
 * Equal distances keep their queue order. */
export function nextSoundFetch(sounds: readonly Sound[], queued: readonly { src: string }[], t: number): number {
  if (queued.length <= 1) return queued.length - 1;
  const nearest = new Map<string, number>();
  for (const sound of sounds) {
    const key = soundKey(sound);
    nearest.set(key, Math.min(nearest.get(key) ?? Infinity, awayFrom(sound, t)));
  }
  let best = 0;
  let distance = nearest.get(queued[0].src) ?? Infinity;
  for (let i = 1; i < queued.length; i++) {
    const away = nearest.get(queued[i].src) ?? Infinity;
    if (away < distance) { best = i; distance = away; }
  }
  return best;
}

/**
 * The sounds to start now, by their place in `sounds`: those heard between film seconds `from` and `until` (a sound
 * playing at `from` included), not started already (`started`) and not left out (`heard`: the clips heard, null all).
 */
export function soundsDue(sounds: readonly Sound[], from: number, until: number, started: ReadonlySet<number>, heard: ReadonlySet<string> | null): number[] {
  const due: number[] = [];
  sounds.forEach((s, i) => {
    if (started.has(i) || (heard && !(s.clip && heard.has(s.clip)))) return;
    if (s.at + lengthOf(s) > from && s.at < until) due.push(i);
  });
  return due;
}

/**
 * The limiter heard only where the sound engine's worklet cannot run (no AudioWorklet, or its module did not load),
 * close to the engine's (src/sound-engine.mjs Limiter): peaks over -2 dBFS caught at once, let go over 60 ms, what is
 * under them untouched. The browser's compressor raises everything it passes by a makeup gain of its own
 * ((1 / its gain at full scale)^0.6, as the Web Audio spec has it): taken off after it, so under the ceiling the
 * sound is heard at the level it is exported at.
 */
export const LIMIT_DB = -2;
const LIMIT_RATIO = 20;
export function limiter(ctx: BaseAudioContext): { in: AudioNode; out: AudioNode } {
  const c = ctx.createDynamicsCompressor();
  c.threshold.value = LIMIT_DB;
  c.knee.value = 0;
  c.ratio.value = LIMIT_RATIO;
  c.attack.value = 0.001;
  c.release.value = 0.06;
  const fullScaleDb = LIMIT_DB - LIMIT_DB / LIMIT_RATIO;
  const back = ctx.createGain();
  back.gain.value = 10 ** ((0.6 * fullScaleDb) / 20);
  c.connect(back);
  return { in: c, out: back };
}

/**
 * A file's sound from the film's origin: its bytes to decode, 'stream' when it is too long to decode (LONG_SOUND: its
 * bytes are left unread, a media element streams it), null when there is no sound in it (204).
 */
async function soundOf(url: string, signal: AbortSignal, reserve: (bytes: number) => boolean): Promise<ArrayBuffer | 'stream' | null> {
  const r = await fetch(url, { signal });
  if (r.status === 204) return null;
  if (!r.ok) throw new Error(String(r.status));
  const seconds = Number(r.headers.get(SOUND_LENGTH));
  const encoded = Number(r.headers.get('content-length'));
  const pcm = Math.ceil(seconds * RATE) * 2 * Float32Array.BYTES_PER_ELEMENT;
  // Allow for both the downloaded bytes and a temporary decoded copy during resampling. A large recording
  // that fits by itself can use the whole budget while decoding, but cannot overlap another decode.
  if (decodes(seconds) && encoded >= 0 && pcm + encoded <= PCM_BUDGET
    && reserve(Math.min(PCM_BUDGET, pcm * 2 + encoded))) return r.arrayBuffer();
  void r.body?.cancel().catch(() => {});
  return 'stream';
}

/**
 * Whether the sound's clock moved with the page's: `audioS` seconds of it over `pageMs` ms of the page's clock, at
 * least MOVING of them (a clock stopped, the film following it stood still, pulled back to it at every check).
 */
export function soundClockMoves(audioS: number, pageMs: number): boolean {
  return audioS * 1000 >= pageMs * MOVING;
}

/*
 * The page's one audio context, every player's sound through it (each its own graph, its own volume): a project's
 * timelines are kept in the page together (openfilm/studio lib/navigate keepPages), each with its own player, and a
 * context of each opened the sound device once more for every timeline kept. Closed once the last player lets it go.
 */
let pageAudio: { ctx: AudioContext; users: number } | null = null;
/* the sound engine's module, loaded once into a context */
const engineLoaded = new WeakMap<BaseAudioContext, Promise<void>>();
function takeAudio(): AudioContext {
  if (!pageAudio || pageAudio.ctx.state === 'closed') pageAudio = { ctx: new AudioContext({ latencyHint: 'interactive', sampleRate: RATE }), users: 0 };
  pageAudio.users += 1;
  return pageAudio.ctx;
}
function giveAudio(ctx: AudioContext) {
  if (pageAudio?.ctx !== ctx) return;
  pageAudio.users -= 1;
  if (pageAudio.users > 0) return;
  pageAudio = null;
  void ctx.close().catch(() => {});
}

/** A file's sound asked for as the copy Studio makes to play it, whatever the file is (`sound-copy`). */
function copyOf(url: string): string {
  const copy = new URL(url);
  copy.searchParams.set('sound-copy', '1');
  return copy.href;
}

interface BufferedSound {
  bytes: number;
  version: number | undefined;
  controller: AbortController;
  buffer: Promise<AudioBuffer | 'stream' | null>;
  decoded?: AudioBuffer | null;
}

function releaseSound(entry: BufferedSound) {
  pageSoundBytes -= entry.bytes;
  entry.bytes = 0;
}

export class Player {
  private ctx: AudioContext | null = null;
  /* what decodes the sounds until there is a context (decoding), and whether the player was closed */
  private decoder: BaseAudioContext | null = null;
  private closed = false;
  /**
   * each file's decoded sound (`decoded` once it is), and the version of the file it was decoded from (undefined: not
   * known then); 'stream' for one too long to decode (LONG_SOUND), played by a media element
   */
  private buffers = new Map<string, BufferedSound>();
  private origin = '';
  private versionOf: (src: string) => number | undefined = () => undefined;
  private sounds: Sound[] = [];
  private playingNodes: AudioScheduledSourceNode[] = [];
  /** the clips' chains playing (see clipNode) */
  private chainNodes: AudioWorkletNode[] = [];
  /** the sounds heard faster or slower, each played by a media element (see stretchRate) */
  private voices: Voice[] = [];
  /** where the film is while playing, on the page's clock (see Anchor) */
  private line: Anchor = { t: 0, at: 0, rate: 1 };
  /** the same line on the audio clock while the sound plays: film second `t` is heard at audio time `at` (s); null silent */
  private heardLine: { t: number; at: number } | null = null;
  /** how far the audio clock is ahead of the page's (s), eased (see easedLead); null until taken */
  private lead: number | null = null;
  private pausedT = 0;
  /** the sounds started this time the film plays, by their place in `sounds` */
  private started = new Set<number>();
  /** which call to play is the latest: an earlier one still waiting for the sound gives up */
  private starts = 0;
  private master: GainNode | null = null;
  /** every sound added together, as the film's sound is before it is delivered */
  private mix: GainNode | null = null;
  /** the film's bus (the sound engine in a worklet): the mix turned to the loudness the film is delivered at
      (setDelivery), then its peaks caught as an export catches them; what the meters read, before the person's
      volume. Null until its module has loaded, or where it cannot: `delivery` and the browser's limiter instead */
  private bus: AudioWorkletNode | null = null;
  private delivery: GainNode | null = null;
  private deliveryDb = 0;
  private analysers: [AnalyserNode, AnalyserNode] | null = null;
  private samples: MixSamples | null = null;
  /** the clips heard (solo); null: all of them */
  private heard: ReadonlySet<string> | null = null;
  private fetching = 0;
  private queued: { src: string; signal: AbortSignal; go: () => void; cancel: () => void }[] = [];
  private checks = 0;
  /** the sound's clock and the page's at the last check while playing, and checks in a row it stood still / moved */
  private clock: { audio: number; page: number } | null = null;
  private stalls = 0;
  private moves = 0;
  private onState: (() => void) | null = null;
  playing = false;
  duration = 0;
  /** the person's volume (0–1), muting and playback speed (the fullscreen bar's): the whole film's, not a clip's */
  volume = 1;
  muted = false;
  rate = 1;
  /** Told each time the line the film plays on changes (a play, a seek, another speed, the sound joining or moving). */
  onAnchor: ((a: Anchor) => void) | null = null;

  /** The film's sounds, fetched from `origin` (the film's origin) and decoded once each (once per version). */
  load(origin: string, sounds: Sound[], duration: number) {
    const changed = this.origin !== origin;
    this.origin = origin;
    this.sounds = sounds;
    this.duration = duration;
    this.fetchSounds(changed);
    if (this.playing) this.restart();
  }

  /**
   * Which version of each file is on disk (its modified time). A sound made again under the same name (a voice-over
   * regenerated in place) is fetched again, and heard from where the film is; without this the old one played on.
   */
  setVersions(versionOf: (src: string) => number | undefined) {
    this.versionOf = versionOf;
    if (this.fetchSounds() && this.playing) this.restart();
  }

  /**
   * Fetches the sounds not decoded yet, or decoded from an older version; says whether there were any. A clip at another
   * speed is never decoded: a media element plays it; nor is a file whose sound is longer than LONG_SOUND.
   */
  private fetchSounds(changedOrigin = false): boolean {
    const t = this.time();
    const pending = new Map<string, Sound>();
    for (const s of this.sounds) {
      if (s.speed !== 1) continue;
      const key = soundKey(s);
      const first = pending.get(key);
      if (!first || awayFrom(s, t) < awayFrom(first, t)) {
        // Keep timeline order for recordings at the same distance from the playhead.
        if (first) pending.delete(key);
        pending.set(key, s);
      }
    }
    // Keep shared recordings through trims and moves, but release a decoded file as soon
    // as its last use goes away. An old origin can serve different bytes at the same path.
    for (const [key, had] of this.buffers) {
      const s = pending.get(key);
      const version = s && this.versionOf(s.src);
      /* a version not known on one side is taken as the same: the file was not seen to change */
      if (s && !changedOrigin && (had.version === version || had.version === undefined || version === undefined)) {
        had.version ??= version;
        pending.delete(key);
      } else {
        had.controller.abort();
        // Aborting fetch does not interrupt decodeAudioData. Pending entries return their bytes on settlement.
        if (had.decoded !== undefined) releaseSound(had);
        this.buffers.delete(key);
      }
    }
    this.queued = this.queued.filter((q) => {
      if (!q.signal.aborted) return true;
      q.cancel();
      return false;
    });
    if (!this.origin) return false;
    const ctx = this.decoding();
    for (const [key, s] of [...pending].sort((a, b) => awayFrom(a[1], t) - awayFrom(b[1], t))) {
      const version = this.versionOf(s.src);
      const url = this.soundUrl(s);
      const controller = new AbortController();
      const { signal } = controller;
      // The compatible copy retry and the final AudioBuffer each replace this entry's previous reservation.
      const reserve = (bytes: number) => {
        if (signal.aborted || pageSoundBytes - entry.bytes + bytes > PCM_BUDGET) return false;
        pageSoundBytes += bytes - entry.bytes;
        entry.bytes = bytes;
        return true;
      };
      const entry: BufferedSound = { bytes: 0, version, controller, buffer: (async (): Promise<AudioBuffer | 'stream' | null> => {
        // Bound downloads and decodes together so large files cannot pile up behind a slow decoder.
        const done = await this.slot(key, signal);
        try {
          signal.throwIfAborted();
          const got = await soundOf(url, signal, reserve);
          if (!(got instanceof ArrayBuffer)) return got;
          signal.throwIfAborted();
          try { return await ctx.decodeAudioData(got); }
          catch {
            // One retry with Studio's compatible copy, unless the edit no longer needs it.
            signal.throwIfAborted();
            const copy = await soundOf(copyOf(url), signal, reserve);
            signal.throwIfAborted();
            return copy instanceof ArrayBuffer ? await ctx.decodeAudioData(copy) : copy;
          }
        } finally { done(); }
      })()
        /* not fetched or not decoded whole (a server busy, a sound too big for the memory it was given): streamed
           instead, asked for again each time it plays, never silent for good */
        .catch((): 'stream' => 'stream')
        .then((got) => {
          const actual = got && got !== 'stream' ? got.length * got.numberOfChannels * Float32Array.BYTES_PER_ELEMENT : 0;
          if (!reserve(actual)) {
            releaseSound(entry);
            got = 'stream';
          }
          entry.decoded = got === 'stream' ? null : got;
          return got;
        }) };
      this.buffers.set(key, entry);
    }
    return pending.size > 0;
  }

  /**
   * The address of a file's sound, small (`?sound`, its number in the file: `=2` its second), past the browser's
   * cache when the file was made again.
   */
  private soundUrl(s: Sound): string {
    const url = new URL(s.src, this.origin);
    url.searchParams.set('sound', String(s.stream && s.stream > 1 ? s.stream : 1));
    if (s.reverse) url.searchParams.set('sound-reverse', reverseBounds(s));
    const version = this.versionOf(s.src);
    if (version !== undefined) url.searchParams.set('v', String(version));
    return url.href;
  }

  /** A turn to fetch a sound (`src`: its soundKey); resolves with what ends it. */
  private slot(src: string, signal: AbortSignal): Promise<() => void> {
    return new Promise((resolve, reject) => {
      const go = () => {
        this.fetching += 1;
        resolve(() => { this.fetching -= 1; this.next(); });
      };
      if (this.fetching < FETCHES) go();
      else this.queued.push({ src, signal, go, cancel: () => reject(signal.reason) });
    });
  }

  /** The waiting fetch whose sound is nearest to where the film is (playing there or next), started. */
  private next() {
    if (!this.queued.length || this.fetching >= FETCHES) return;
    const best = nextSoundFetch(this.sounds, this.queued, this.time());
    const [pick] = this.queued.splice(best, 1);
    pick.go();
  }

  /**
   * What decodes the sounds: the context once there is one, else one that opens no audio device (offline, at the same
   * rate, so a sound decoded there is the same), so opening a film does not open the device on the page's time (about
   * 100 ms of it). The context itself, and the sound engine's module it loads, are made once the page has time, long
   * before anything plays.
   */
  private decoding(): BaseAudioContext {
    if (this.ctx) return this.ctx;
    if (!this.decoder) {
      this.decoder = new OfflineAudioContext(1, 1, RATE);
      const make = () => { if (!this.closed) this.context(); };
      if (typeof requestIdleCallback === 'function') requestIdleCallback(make, { timeout: 3000 });
      else setTimeout(make, 1000);
    }
    return this.decoder;
  }

  private context() {
    if (!this.ctx) {
      /* at the export's rate: the sounds are decoded to it, and the sound engine processes at it */
      this.ctx = takeAudio();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);
      this.mix = this.ctx.createGain();
      /* until the sound engine's module has loaded (it is, long before anything plays: the sounds are fetched first),
         or where it cannot, the browser's own limiter */
      this.delivery = this.ctx.createGain();
      this.delivery.gain.value = 10 ** (this.deliveryDb / 20);
      const caught = limiter(this.ctx);
      this.mix.connect(this.delivery).connect(caught.in);
      caught.out.connect(this.master);
      /* a splitter takes two channels in: a mono mix is heard, and metered, on both */
      const split = this.ctx.createChannelSplitter(2);
      caught.out.connect(split);
      void this.engine(this.ctx, caught.out, split);
      const meter = (channel: number) => {
        const a = this.ctx!.createAnalyser();
        a.fftSize = 2048;
        split.connect(a, channel);
        return a;
      };
      this.analysers = [meter(0), meter(1)];
      /* the sound was not allowed to start when play was pressed; now it is: it joins where the film is */
      const ctx = this.ctx;
      this.onState = () => { if (ctx.state === 'running' && this.playing && !this.heardLine) this.join(); };
      ctx.addEventListener('statechange', this.onState);
    }
    return this.ctx;
  }

  /**
   * The film's bus as the sound engine has it (sound-worklet.ts), in place of the browser's limiter (`fallback`, and
   * the delivery gain before it) once its module has loaded. Where it cannot load, the browser's limiter stays.
   */
  private async engine(ctx: AudioContext, fallback: AudioNode, split: ChannelSplitterNode) {
    try {
      if (!ctx.audioWorklet) return;
      const { default: url } = await import('./sound-worklet.ts?worker&url');
      let loaded = engineLoaded.get(ctx);
      if (!loaded) engineLoaded.set(ctx, loaded = ctx.audioWorklet.addModule(url));
      await loaded;
      if (this.ctx !== ctx || !this.mix || !this.master) return;
      const bus = new AudioWorkletNode(ctx, 'openfilm-bus', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2,
        channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: { gainDb: this.deliveryDb } });
      this.mix.disconnect();
      fallback.disconnect();
      this.mix.connect(bus);
      bus.connect(this.master);
      bus.connect(split);
      this.bus = bus;
      this.delivery = null;
    } catch {
      /* the browser's limiter goes on */
    }
  }

  /**
   * How far the audio clock is ahead of the page's now (s): the output timestamp pairs the audio time being heard with
   * the page time it is heard at. Before the device has said (its first moments), the context's own time less its
   * latencies. The bus's latency is the sound's too: a sound started at an audio time is heard that much later. Null
   * while the sound is not running.
   */
  private measuredLead(): number | null {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return null;
    const late = this.bus ? limiterLatency(ctx.sampleRate) / ctx.sampleRate : 0;
    const stamp = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
    if (stamp && Number(stamp.contextTime) > 0 && Number(stamp.performanceTime) > 0) return stamp.contextTime! - late - stamp.performanceTime! / 1000;
    return ctx.currentTime - late - (ctx.baseLatency || 0) - (ctx.outputLatency || 0) - performance.now() / 1000;
  }

  /**
   * The bus started anew where the film is heard from (`heard`: film second `t` at audio time `at`), fed first the
   * mix of the WARM seconds before (warmMix), so it is where an export of the whole film is there.
   */
  private warmBus(heard: { t: number; at: number }) {
    const ctx = this.ctx;
    if (!this.bus || !ctx) return;
    const message: BusMessage = { start: Math.round(heard.at * ctx.sampleRate), warm: this.warmMix(heard.t, ctx.sampleRate) };
    this.bus.port.postMessage(message, message.warm ? message.warm.map((c) => c.buffer) : []);
  }

  /**
   * The mix of the WARM seconds before film second `t` (fewer at the film's start), as it plays here: the sounds
   * decoded (at the film's own speed; the others, those not decoded yet and those with a chain, whose processors run
   * on the audio thread, left out), at their volume and fades. Null when there is nothing before `t`, or the film
   * plays at another speed.
   */
  private warmMix(t: number, rate: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] | null {
    const n = Math.round(Math.min(t, WARM) * rate);
    if (!n || this.rate !== 1) return null;
    const from = t - n / rate;
    let mix: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] | null = null;
    for (const s of this.sounds) {
      if (s.speed !== 1 || s.chain?.length || (this.heard && !(s.clip && this.heard.has(s.clip)))) continue;
      const length = lengthOf(s);
      const a = Math.max(0, Math.ceil((s.at - from) * rate)), b = Math.min(n, Math.ceil((s.at + length - from) * rate));
      if (a >= b) continue;
      const buffer = this.buffers.get(soundKey(s))?.decoded;
      if (!buffer) continue;
      const [l, r] = mix ??= [new Float32Array(n), new Float32Array(n)];
      const left = buffer.getChannelData(0), right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
      for (let i = a; i < b; i++) {
        const u = from + i / rate - s.at;
        const k = Math.round((s.from + u) * buffer.sampleRate);
        if (k < 0 || k >= left.length) continue;
        const g = s.volume * fadeAt(u, length, s.fade) * (s.levels?.length ? levelAt(s.levels, u) : 1);
        l[i] += left[k] * g;
        r[i] += right[k] * g;
      }
    }
    return mix;
  }

  /**
   * A clip's chain as a node its sound goes through before its gain (sound-worklet.ts `openfilm-clip`), fed first its
   * own sound of the WARM seconds before `startFilm` when it starts inside the clip (from `buffer`, when decoded).
   * Null for a clip without one, or before the sound engine's module has loaded.
   */
  private clipNode(s: Sound, startFilm: number, buffer: AudioBuffer | null): AudioWorkletNode | null {
    const ctx = this.ctx;
    if (!s.chain?.length || !this.bus || !ctx) return null;
    let warm: [Float32Array, Float32Array] | null = null;
    if (buffer && startFilm > s.at) {
      const end = Math.round(fileTime(s, startFilm) * buffer.sampleRate);
      const start = Math.max(0, end - Math.round(WARM * buffer.sampleRate), Math.round(s.from * buffer.sampleRate));
      const part = (c: number) => buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)).slice(start, end);
      if (end > start) warm = [part(0), part(1)];
    }
    const node = new AudioWorkletNode(ctx, 'openfilm-clip', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2,
      channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: { chain: s.chain, warm } });
    this.chainNodes.push(node);
    return node;
  }

  /** A clip's chain let go of (its sound ended, or stopped). */
  private dropChain(node: AudioWorkletNode | null) {
    if (!node) return;
    node.port.postMessage('end');
    try { node.disconnect(); } catch { /* already apart */ }
    const i = this.chainNodes.indexOf(node);
    if (i >= 0) this.chainNodes.splice(i, 1);
  }

  /**
   * The mix's latest samples (about 40 ms), left and right, or null when nothing is playing here (paused, no sound
   * yet): read by the meters once a frame while the film plays.
   */
  levels(): MixSamples | null {
    if (!this.analysers || !this.playing || !this.heardLine) return null;
    const [l, r] = this.analysers;
    this.samples ??= [new Float32Array(l.fftSize), new Float32Array(r.fftSize)];
    l.getFloatTimeDomainData(this.samples[0]);
    r.getFloatTimeDomainData(this.samples[1]);
    return this.samples;
  }

  /** Only these clips are heard (the tracks soloed), or all (null); playing goes on from where it is. */
  setHeard(clips: ReadonlySet<string> | null) {
    const same = clips === this.heard || (clips && this.heard && clips.size === this.heard.size && [...clips].every((c) => this.heard!.has(c)));
    this.heard = clips;
    if (!same && this.playing) this.restart();
  }

  /** Try to start the sound again (a click or key on the page lets a browser that refused it before). */
  wake() {
    if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
  }

  /**
   * How far the mix is turned (dB) to be heard at the loudness the film is delivered at (lib/delivery-loudness): 0 as
   * mixed. Eased over a few milliseconds, so a change while playing does not click.
   */
  setDelivery(db: number) {
    const next = Number.isFinite(db) ? Math.max(-24, Math.min(24, db)) : 0;
    if (next === this.deliveryDb) return;
    this.deliveryDb = next;
    if (this.bus && this.ctx) {
      const message: BusMessage = { gainDb: next, frames: Math.round(GAIN_RAMP * this.ctx.sampleRate) };
      this.bus.port.postMessage(message);
    } else if (this.delivery && this.ctx) this.delivery.gain.setTargetAtTime(10 ** (next / 20), this.ctx.currentTime, 0.02);
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.volume > 0) this.muted = false;
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : this.volume;
  }

  /** Play faster or slower, the pitch kept (see stretchRate); playing goes on from where it is, heard at once. */
  setRate(rate: number) {
    const t = this.time();
    const next = Math.max(SPEED_MIN, Math.min(SPEED_MAX, rate));
    if (next === this.rate) return;
    this.rate = next;
    if (this.playing) this.restart(t);
  }

  /** Where the film is, in seconds. */
  time(): number {
    if (!this.playing) return this.pausedT;
    return Math.max(0, Math.min(anchorTime(this.line, performance.now()), this.duration));
  }

  /** The line the film plays on now, or null while paused. */
  anchor(): Anchor | null {
    return this.playing ? { ...this.line } : null;
  }

  /**
   * Play from `t`. The picture starts with the sound: with the sound running already, both start a moment from now
   * (as long as starting a sound takes, and the device's latency), from `t`. A browser holding the sound back does
   * not hold the film: it plays on the page's clock at once, and the sound joins where it is when it may.
   */
  play(t = this.time()) {
    this.stopNodes();
    if (t >= this.duration - 1e-3) t = 0;
    const go = ++this.starts;
    this.playing = true;
    const ctx = this.context();
    const lead = ctx.state === 'running' ? this.measuredLead() : null;
    if (lead != null) {
      this.lead = easedLead(null, lead);
      /* heard from t at audio time `at`: the picture is at t when that is heard */
      const at = ctx.currentTime + LEAD;
      this.heardLine = { t, at };
      this.line = { t, at: (at - this.lead) * 1000, rate: this.rate };
      this.warmBus(this.heardLine);
      this.startDue();
    } else {
      this.heardLine = null;
      this.line = { t, at: performance.now(), rate: this.rate };
      void ctx.resume().catch(() => {}).then(() => { if (go === this.starts && this.playing && !this.heardLine && ctx.state === 'running') this.join(); });
    }
    this.watch();
    this.onAnchor?.(this.anchor()!);
  }

  /**
   * Playing on from where the film is, its sounds started again (another speed, a solo, the sounds changed): the
   * picture goes on without a jump, the sounds join a moment later.
   */
  private restart(t = this.time()) {
    this.stopNodes();
    this.line = { t, at: performance.now(), rate: this.rate };
    this.heardLine = null;
    if (this.ctx?.state === 'running') this.join();
    this.onAnchor?.(this.anchor()!);
  }

  /** The sound joins the film where it is (it was not running, or it is started again): the picture keeps its line. */
  private join() {
    const lead = this.measuredLead();
    if (lead == null || !this.playing) return;
    this.lead = easedLead(null, lead);
    /* where the line puts the film when a sound started now is heard */
    const at = this.ctx!.currentTime + LEAD;
    this.heardLine = { t: anchorTime(this.line, (at - this.lead) * 1000), at };
    this.started.clear();
    this.warmBus(this.heardLine);
    this.startDue();
  }

  /**
   * While playing: start the sounds coming up, and keep the picture's line on the sound as it is heard. A sound whose
   * clock stopped (the device gives it no time) lets the picture go on by the page's clock, and joins again once it moves.
   */
  private watch() {
    window.clearInterval(this.checks);
    this.clock = null;
    this.stalls = 0;
    this.moves = 0;
    this.checks = window.setInterval(() => {
      if (!this.playing) { window.clearInterval(this.checks); return; }
      if (this.soundStopped()) return;
      if (!this.heardLine) return;
      const measured = this.measuredLead();
      if (measured != null) {
        const lead = easedLead(this.lead, measured);
        if (lead !== this.lead) {
          this.lead = lead;
          /* the picture follows the sound as heard: the same line, on the page's clock by the lead now */
          this.line = { t: this.heardLine.t, at: (this.heardLine.at - lead) * 1000, rate: this.rate };
          this.onAnchor?.(this.anchor()!);
        }
      }
      this.startDue();
      this.keepVoices();
    }, CHECK_MS);
  }

  /**
   * At a check while playing: whether the sound's clock stands still. The picture following it would stand still
   * too, so the film goes on by the page's clock, silent; a clock moving again for STALLED checks joins the sound.
   */
  private soundStopped(): boolean {
    const ctx = this.ctx;
    const page = performance.now();
    const seen = this.clock;
    this.clock = ctx && ctx.state === 'running' ? { audio: ctx.currentTime, page } : null;
    if (!ctx || !seen || !this.clock) { this.stalls = 0; this.moves = 0; return false; }
    const moves = soundClockMoves(this.clock.audio - seen.audio, page - seen.page);
    this.stalls = moves ? 0 : this.stalls + 1;
    this.moves = moves ? this.moves + 1 : 0;
    if (this.heardLine && this.stalls >= STALLED) {
      const t = this.time();
      this.stopNodes();
      this.heardLine = null;
      this.line = { t, at: page, rate: this.rate };
      this.onAnchor?.(this.anchor()!);
      return true;
    }
    if (!this.heardLine && this.moves >= STALLED) this.join();
    return false;
  }

  /** Start the sounds heard from now to AHEAD seconds on that are not started yet. */
  private startDue() {
    const heard = this.heardLine;
    if (!heard || !this.ctx) return;
    const now = anchorTime({ t: heard.t, at: heard.at * 1000, rate: this.rate }, (this.ctx.currentTime + LEAD) * 1000);
    for (const i of soundsDue(this.sounds, now, now + AHEAD * this.rate, this.started, this.heard)) {
      this.started.add(i);
      const s = this.sounds[i];
      /* its clip's speed by the viewer's beyond what a browser plays (MEDIA_RATE_MIN to _MAX): not heard here, the
         picture alone goes on (by its frames); an export mixes it from its file */
      if (!mediaPlays(s.speed * this.rate)) continue;
      if (s.speed !== 1 || stretchRate(s.speed, this.rate) != null) { this.voice(s, heard); continue; }
      const entry = this.buffers.get(soundKey(s));
      if (!entry) continue;
      /* not decoded yet: streamed meanwhile, heard at once, then handed to the decoded sound */
      const early = entry.decoded === undefined ? this.voice(s, heard) : null;
      void entry.buffer.then((buffer) => {
        if (!this.playing || this.heardLine !== heard) return;
        if (buffer === 'stream') { if (!early) this.voice(s, heard); return; }
        if (!buffer) { if (early && this.voices.includes(early)) this.dropVoice(early); return; }
        if (early) this.handOver(early, buffer, s, heard);
        else this.schedule(buffer, s, heard);
      });
    }
  }

  /** One sound, heard where `heard` puts it: from its start, or from where the film is when it starts late. */
  private schedule(buffer: AudioBuffer, s: Sound, heard: { t: number; at: number }) {
    const ctx = this.context();
    const r = this.rate;
    /* film seconds → audio seconds: a film second lasts 1 / rate */
    const ctxAt = (filmT: number) => heard.at + (filmT - heard.t) / r;
    const end = s.at + lengthOf(s);
    /* a sound whose start has passed (decoding took a moment, or the film started inside it) starts where the film is */
    const soonest = ctx.currentTime + LEAD;
    const startFilm = Math.max(s.at, heard.t + Math.max(0, soonest - heard.at) * r);
    if (startFilm >= end) return;
    const when = Math.max(soonest, ctxAt(startFilm));
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = this.fades(s, startFilm, when, ctxAt);
    const chain = this.clipNode(s, startFilm, buffer);
    (chain ? source.connect(chain) : source).connect(gain).connect(this.mix ?? ctx.destination);
    source.start(when, fileTime(s, startFilm), end - startFilm);
    source.onended = () => {
      const i = this.playingNodes.indexOf(source);
      if (i >= 0) this.playingNodes.splice(i, 1);
      this.dropChain(chain);
    };
    this.playingNodes.push(source);
  }

  /**
   * A sound's gain in the mix, its fades and its volume over its time as ramps on the audio clock from `when` (film
   * second `startFilm`) on.
   */
  private fades(s: Sound, startFilm: number, when: number, ctxAt: (filmT: number) => number): GainNode {
    const gain = this.context().createGain();
    if (s.fade || s.levels?.length) {
      /* sample-accurate: from where it starts, each corner at its own moment */
      const [[, first], ...rest] = fadeSteps(startFilm - s.at, lengthOf(s), s.fade, s.levels);
      gain.gain.setValueAtTime(s.volume * first, when);
      for (const [u, g] of rest) gain.gain.linearRampToValueAtTime(s.volume * g, Math.max(when, ctxAt(s.at + u)));
    } else gain.gain.value = s.volume;
    return gain;
  }

  /**
   * One sound heard faster or slower, too long to decode, or not decoded yet: its file played by a media element at its
   * rate, the pitch kept, through the mix.
   * It is put where the film will be when it starts and started then; keepVoices keeps it there. Null when the sound
   * has ended by then.
   */
  private voice(s: Sound, heard: { t: number; at: number }): Voice | null {
    const ctx = this.context();
    const r = this.rate;
    const ctxAt = (filmT: number) => heard.at + (filmT - heard.t) / r;
    const end = s.at + lengthOf(s);
    const soonest = ctx.currentTime + LEAD;
    const startFilm = Math.max(s.at, heard.t + Math.max(0, soonest - heard.at) * r);
    if (startFilm >= end) return null;
    const when = Math.max(soonest, ctxAt(startFilm));
    const el = new Audio();
    /* the film's origin is not the editor's: read across, so the mix hears it (its server says the editor may) */
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    el.preservesPitch = true;
    el.src = this.soundUrl(s);
    el.defaultPlaybackRate = el.playbackRate = stretchRate(s.speed, r) ?? 1;
    el.currentTime = fileTime(s, startFilm);
    const source = ctx.createMediaElementSource(el);
    const gain = this.fades(s, startFilm, when, ctxAt);
    const chain = this.clipNode(s, startFilm, null);
    (chain ? source.connect(chain) : source).connect(gain).connect(this.mix ?? ctx.destination);
    const voice: Voice = { el, source, gain, chain, sound: s, settled: 0, timer: 0 };
    /* started once its file is ready, where the film is then (a file not ready in time joins late, in step). Ready
       now, or on whichever of its events comes first; never twice; let go of with the voice (dropVoice) */
    const start = () => {
      if (!this.voices.includes(voice) || voice.ready !== start) return;
      el.removeEventListener('loadeddata', start);
      el.removeEventListener('canplay', start);
      voice.ready = undefined;
      const now = joinAt(s, heard, ctx.currentTime, r, startFilm);
      if (now == null) { this.dropVoice(voice); return; }
      if (Math.abs(el.currentTime - fileTime(s, now)) > DRIFT) el.currentTime = fileTime(s, now);
      el.playbackRate = stretchRate(s.speed, this.rate) ?? 1;
      void el.play().catch(() => {});
    };
    voice.timer = window.setTimeout(() => {
      if (!this.voices.includes(voice)) return;
      voice.ready = start;
      if (el.readyState >= 2) { start(); return; }
      el.addEventListener('loadeddata', start);
      el.addEventListener('canplay', start);
    }, Math.max(0, (when - ctx.currentTime) * 1000));
    this.voices.push(voice);
    return voice;
  }

  /**
   * A sound streamed while it was decoded (`v`, see startDue), handed to its decoded sound: that one starts a moment
   * from now where the film is then, sample-accurate as every decoded sound, and the stream fades out over HANDOVER
   * from then. One not heard yet (its file not ready) is let go of at once.
   */
  private handOver(v: Voice, buffer: AudioBuffer, s: Sound, heard: { t: number; at: number }) {
    const ctx = this.ctx;
    const heardNow = Boolean(ctx) && this.voices.includes(v) && !v.el.paused;
    if (!heardNow) {
      if (this.voices.includes(v)) this.dropVoice(v);
      this.schedule(buffer, s, heard);
      return;
    }
    this.schedule(buffer, s, heard);
    const when = ctx!.currentTime + LEAD;
    const g = v.gain.gain;
    /* its level at `when` held there (its fades and volume over time are ramps; without, its volume), then down */
    if (!(s.fade || s.levels?.length)) { g.cancelScheduledValues(when); g.setValueAtTime(s.volume, when); }
    else if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(when);
    else { g.cancelScheduledValues(when); g.setValueAtTime(g.value, when); }
    g.linearRampToValueAtTime(0, when + HANDOVER);
    window.clearTimeout(v.timer);
    v.timer = window.setTimeout(() => { if (this.voices.includes(v)) this.dropVoice(v); }, (when + HANDOVER - ctx!.currentTime) * 1000 + 50);
  }

  /** Each sound a media element plays, kept where the film is: put back when it drifts, let go when it has ended. */
  private keepVoices() {
    const heard = this.heardLine;
    const ctx = this.ctx;
    if (!heard || !ctx) return;
    /* the film second the mix plays now */
    const film = heard.t + (ctx.currentTime - heard.at) * this.rate;
    const now = performance.now();
    for (const v of [...this.voices]) {
      const s = v.sound;
      if (film >= s.at + lengthOf(s)) { this.dropVoice(v); continue; }
      if (film < s.at || v.el.paused || v.el.seeking || v.el.readyState < 2 || now - v.settled < SETTLE_MS) continue;
      const want = fileTime(s, film);
      if (Math.abs(v.el.currentTime - want) > DRIFT) { v.el.currentTime = want; v.settled = now; }
    }
  }

  private dropVoice(v: Voice) {
    window.clearTimeout(v.timer);
    if (v.ready) {
      v.el.removeEventListener('loadeddata', v.ready);
      v.el.removeEventListener('canplay', v.ready);
      v.ready = undefined;
    }
    v.el.pause();
    v.el.removeAttribute('src');
    v.el.load();
    try { v.source.disconnect(); v.gain.disconnect(); } catch { /* already apart */ }
    this.dropChain(v.chain);
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
  }

  pause() {
    this.pausedT = this.time();
    this.playing = false;
    this.starts += 1;
    window.clearInterval(this.checks);
    this.heardLine = null;
    this.stopNodes();
  }

  /** Move to `t`; playing goes on from there. */
  seek(t: number) {
    const clamped = Math.max(0, Math.min(t, this.duration));
    if (this.playing) this.play(clamped);
    else this.pausedT = clamped;
  }

  private stopNodes() {
    for (const node of this.playingNodes) { try { node.onended = null; node.stop(); } catch { /* already stopped */ } }
    this.playingNodes = [];
    for (const node of [...this.chainNodes]) this.dropChain(node);
    for (const v of [...this.voices]) this.dropVoice(v);
    this.started.clear();
  }

  close() {
    this.closed = true;
    this.pause();
    this.origin = '';
    this.sounds = [];
    this.fetchSounds();
    const ctx = this.ctx;
    if (ctx) {
      if (this.onState) ctx.removeEventListener('statechange', this.onState);
      /* the page's context goes on for the other players: this one's graph leaves it, its bus stopped for good */
      this.bus?.port.postMessage({ end: true } satisfies BusMessage);
      for (const node of [this.master, this.bus, this.mix, this.delivery]) { try { node?.disconnect(); } catch { /* already apart */ } }
      giveAudio(ctx);
    }
    this.onState = null;
    this.ctx = null;
    this.decoder = null;
    this.master = null;
    this.mix = null;
    this.bus = null;
    this.delivery = null;
    this.analysers = null;
  }
}
