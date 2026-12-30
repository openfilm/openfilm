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
 * speed is decoded and scheduled on the audio clock, in small windows for long WAV beds. So are short cuts at
 * another speed: Studio applies the same pitch-preserving tempo as export ahead of time. Starting a new media
 * element on a timer for every sentence lost whole words when the main thread was busy.
 * Long recordings, those whose length is not known or that do not fit the page's decode budget, unsupported
 * speeds and failed decodes still stream through a media element with its pitch kept. Its place is checked against the film as it plays.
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
 * before, as the export had it there. A clip with a chain (`chain`: what its sound goes through, lib/clip-audio.mjs)
 * goes through it, in a worklet of its own, before its volume and fades: the page gives the chain what it holds of the
 * sound before where it is heard from, and what it hears ahead, both on past the clip's cut in its file, so it comes in
 * at its own sample, as the export has it.
 * How a sound is heard (its chain, volume and fades) changed while the film plays is changed under it: that sound
 * alone goes over to the new one, within SWAP, the others and the picture play on. The bus is metered (`levels`: the
 * audio meters read it while the film plays, nothing reads it paused) before the person's volume. Solo (`setHeard`)
 * leaves the clips of the other tracks out of what plays here only: the film and its exports are as they are.
 */

import { SPEED_MAX, SPEED_MIN } from '../lib/playback-speed.ts';
import { MEDIA_RATE_MAX, MEDIA_RATE_MIN, clipLevels, levelAt, mediaPlays, type VolumePoint } from '../../lib/film-doc.mjs';
import { curveClock, curveText } from '../../lib/speed-curve.mjs';
import { RATE, chainReach, clipChain, limiterHistory, limiterLatency, packChain, type ClipChain, type Step } from 'openfilm/kernel/sound-engine';
import type { BusMessage, ClipStart } from './sound-worklet.ts';

/** Long beds decoding after a seek must leave room for short tempo copies. */
type FetchQueue = { free: number; waiting: { src: string; go: () => void }[] };
/** Prepare the next few cuts beyond the scheduling window. Keep a short trail for replay and the mix's warm-up. */
const PREFETCH = 20;
const BEHIND = 8;
/** Let a jump settle before doing work for it. Play always prepares its target immediately. */
const SEEK_MS = 80;
/** The first word gets a bounded head start alongside the picture's cue, even on a cold seek. */
const CUE_MS = 350;
const CUE_AHEAD = 0.75;
/** How far ahead of the film sounds are started (wall seconds); the rest are started as the film gets near them. */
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
/** How long a sound takes to go over to how it is heard now, changed while it plays (s); and how often it may (ms). */
const SWAP = 0.03;
const SWAP_EVERY = 90;
/** A clip's chain is given its sound so many frames at a time while it is warmed. */
const WARM_BLOCK = 4096;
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
// A parked player may retain a small cue, still charged against the page limit.
const IDLE_CUE_BYTES = PCM_BUDGET / 16;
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
 * through before its volume and fades (src/sound-engine.mjs clipChain), `joined` how many film seconds of the same sound
 * go on right before it and after it, heard the same way (a clip cut in two). `preservesPitch: false`: its pitch goes
 * with its speed, as a tape's does. `curve`: its clip's speed curve (speed-curve.mjs), its `speed` the average. `bent`:
 * what it was made from, for one played as the server made it (asMade).
 */
export type Sound = { src: string; stream?: number; at: number; from: number; to: number; volume: number; speed: number; curve?: [number, number][]; bent?: string; reverse?: true; preservesPitch?: false; clip?: string; fade?: [number, number]; levels?: VolumePoint[]; chain?: Step[]; joined?: readonly [number, number] };

/**
 * A sound as it is played: one whose speed changes is the server's copy of its part laid over its curve
 * (`?sound-curve`), as long as its clip and from its start, at its own speed. Any other is as it is.
 */
export function asMade(s: Sound): Sound {
  if (!s.curve) return s;
  const { curve, reverse, preservesPitch, ...rest } = s;
  return { ...rest, from: 0, to: (s.to - s.from) / s.speed, speed: 1, bent: `${reverseBounds(s)},${s.speed}${reverse ? ',r' : ''}${preservesPitch === false ? ',p' : ''};${curveText(curve)}` };
}

/** What a sound goes through, from its first frame on: null for none, and where a step is unknown here (it is heard as it is). */
function chainFor(s: Sound): ClipChain | null {
  try { return clipChain(s.chain, RATE); } catch { return null; }
}

/**
 * What a sound's chain is to be given beside it (sound-engine.mjs chainReach), in frames as it plays at the viewer's
 * `rate`: for it to be heard from its frame `from` on, `had` of them there before it; or, neither said, in the copy made
 * of a sound at another speed. Null for a sound that goes through nothing.
 */
function reachOf(s: Sound, rate: number, heard?: { from: number; had: number }) {
  const frames = (filmS: number) => Math.round((filmS / rate) * RATE);
  const place = s.reverse ? 0 : Math.round((s.from / (s.speed * rate)) * RATE);
  try {
    return s.chain?.length ? chainReach(s.chain, { place, ...(heard ?? { stretched: true }), length: frames(lengthOf(s)), joined: [frames(s.joined?.[0] ?? 0), frames(s.joined?.[1] ?? 0)] }) : null;
  } catch { return null; }
}

/** How a sound is heard, which changes nothing of when: what can be changed under it while it plays. */
const HEARD = new Set(['volume', 'fade', 'levels', 'chain', 'joined']);
const timed = (sounds: readonly Sound[]) => JSON.stringify(sounds, (key, value) => (HEARD.has(key) ? undefined : value));

/** Uncommitted clip properties. The volume line is in source seconds, as it is in film.html. */
export type SoundDraft = { volume?: number; volumeKeys?: readonly VolumePoint[] | null; voiceClean?: number };

/** A slider for another clip can produce a fresh copy of a long music envelope. Keep its scheduled ramps. */
function sameKeys(a: SoundDraft['volumeKeys'], b: SoundDraft['volumeKeys']): boolean {
  return a === b || Boolean(a && b && a.length === b.length && a.every(([t, v, ease], i) =>
    t === b[i][0] && v === b[i][1] && ease === b[i][2]));
}

function audition(s: Sound, draft: ReadonlyMap<string, SoundDraft> | null, original = s): Sound {
  const change = s.clip && draft?.get(s.clip);
  if (!change) return s;
  const next = { ...s };
  if (change.volume !== undefined) next.volume = change.volume;
  if (change.volumeKeys !== undefined) {
    const span = original.curve
      ? { ...original, clock: curveClock(original.curve, original.from, original.to, original.speed) } : original;
    next.levels = clipLevels({ overrides: [{ volume: change.volumeKeys }], reverse: original.reverse }, span) ?? undefined;
  }
  if (change.voiceClean !== undefined) {
    next.chain = s.chain?.filter((step) => step.name !== 'voice-clean') ?? [];
    if (change.voiceClean > 0) next.chain.unshift({ name: 'voice-clean', amount: change.voiceClean });
  }
  return next;
}

/** The cache reverses only the trimmed interval, in source seconds, rounded to the film's time precision. */
const reverseBounds = (s: Pick<Sound, 'from' | 'to'>): string => `${s.from.toFixed(3)},${s.to.toFixed(3)}`;

/**
 * What a sound is fetched and kept by: its file, and which of the file's sounds (`stream`, film.html's #track=; the
 * first is the file's own name).
 */
export const soundKey = (s: Pick<Sound, 'src' | 'stream'> & Partial<Pick<Sound, 'reverse' | 'from' | 'to' | 'bent'>>): string => {
  const key = s.stream && s.stream > 1 ? `${s.src}#track=${s.stream}` : s.src;
  if (s.bent) return `${key}|curve=${s.bent}`;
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
 * browser plays (MEDIA_RATE_MIN to _MAX; a sound beyond them is not heard, see startDue). Null at unity.
 */
export function stretchRate(speed: number, rate: number): number | null {
  const v = Math.round(speed * rate * 1e4) / 1e4;
  return v === 1 ? null : Math.max(MEDIA_RATE_MIN, Math.min(MEDIA_RATE_MAX, v));
}

/** `head`: where in its file a copy starts (s), for the ones that hold a cut of it. */
type DecodePlan = { key: string; tempo?: string; pitch?: string; head?: number };
type PlaybackSound = Sound & { bed?: Sound };

/** WAV beds are often several minutes long and stacked. Keep just the nearby windows, cut on exact
 * sample boundaries. The original clip still owns the gain envelope, solo and edit identity. Never
 * split a processor's history, a time stretch, or a recording intended for continuous streaming. */
const BED_WINDOW = 12;
export function playbackParts(s: Sound, rate: number): PlaybackSound[] {
  const span = s.to - s.from;
  if (s.speed !== 1 || rate !== 1 || s.reverse || s.bent || s.chain?.length || !/\.wav$/i.test(s.src) ||
      !(span >= 60 && s.to <= LONG_SOUND)) return [s];
  const parts: PlaybackSound[] = [];
  for (let offset = 0; offset < span; offset += BED_WINDOW) {
    parts.push({ ...s, bed: s, at: s.at + offset, from: s.from + offset, to: Math.min(s.to, s.from + offset + BED_WINDOW) });
  }
  return parts;
}

/** A tempo copy holds just this cut, already in playback seconds, and what its chain is given beside it. Distinct cuts
 * of one recording must never share such a buffer. Keep the source URL unchanged for streaming, including when a server
 * cannot make this copy. */
export function decodePlan(s: PlaybackSound, rate: number): DecodePlan | null {
  const speed = s.speed * rate;
  if (asRecorded(s, rate)) return { key: soundKey(s) };
  const span = s.to - s.from;
  if (s.reverse || s.bent || !(speed >= 0.125 && speed <= 8 && span > 0 && span <= 30 && span / speed <= 30)) return null;
  const reach = reachOf(s, rate);
  const from = Math.max(0, s.from - ((reach?.before ?? 0) / RATE) * speed), to = s.to + ((reach?.after ?? 0) / RATE) * speed;
  const tempo = [from, to, speed].map((v) => v.toFixed(6)).join(',');
  /* how much of that speed its pitch goes with: the clip's own, never the viewer's */
  const pitch = retuned(s) ? s.speed.toFixed(6) : undefined;
  return { key: soundKey(s) + '|tempo=' + tempo + (pitch ? '|pitch=' + pitch : ''), tempo, ...(pitch ? { pitch } : {}), head: from };
}

/** Whether a sound's pitch is another than its recording's, gone with its speed. */
const retuned = (s: Sound) => s.preservesPitch === false && s.speed !== 1;
/** Whether what plays is the file's own sound, neither stretched nor cut to this clip. */
const asRecorded = (s: PlaybackSound, rate: number) => s.speed * rate === 1 && !s.bed && !retuned(s);

/** An offset in a prepared cut is in real seconds from its start (`head`: where in its file that is, when not where the
 * sound is cut). An unprocessed file keeps its own offset. */
export function bufferTime(s: PlaybackSound, rate: number, t: number, head = s.from): number {
  return asRecorded(s, rate) ? fileTime(s, t) : (s.from - head) / (s.speed * rate) + (t - s.at) / rate;
}

/** Where in its playback file a sound is at film second `t`. Reversed copies start at zero. */
export function fileTime(s: Sound, t: number): number {
  return (s.reverse ? 0 : s.from) + (t - s.at) * s.speed;
}

/**
 * A sound played by a media element: the element, what it goes through in the mix, how far ahead of the film it plays
 * (`ahead`, film seconds: its chain gives it back that much later), when it was last put back, and what starts it once
 * its file is ready (`ready`, listened for until then).
 */
type Voice = { el: HTMLAudioElement; source: MediaElementAudioSourceNode; gain: GainNode; chain: AudioWorkletNode | null; sound: PlaybackSound; ahead: number; when: number; fading?: boolean; timer: number; settled: number; ready?: () => void };
/** A decoded sound playing, or about to from audio time `when` on: which of the parts it is, and what it goes through. */
type Playing = { part: PlaybackSound; source: AudioBufferSourceNode | null; gain: GainNode; chain: AudioWorkletNode | null; when: number; fading?: boolean };
/** A clip's chain that was given its sound up to a frame of it (`given`, as it plays), ready to be heard from its latency before that. */
type Warmed = { chain: ClipChain; given: number };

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
export function nextSoundFetch(sounds: readonly Sound[], queued: readonly { src: string }[], t: number, plans?: ReadonlyMap<Sound, DecodePlan>): number {
  if (queued.length <= 1) return queued.length - 1;
  const nearest = new Map<string, number>();
  for (const sound of sounds) {
    const key = plans ? plans.get(sound)?.key : soundKey(sound);
    if (!key) continue;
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

type Decoded = AudioBuffer | 'stream' | null;
type SoundEntry = { key: string; users: number; version?: number; buffer: Promise<Decoded>; decoded?: Decoded; controller: AbortController; bytes: number };
/* A decode belongs to its consumers on this page. Nothing is retained solely for reuse. */
const pageSounds = new Map<string, SoundEntry>();
/** Where a shared decoded copy starts in its file (DecodePlan head). */
const heads = new WeakMap<AudioBuffer, number>();
type ReservePcm = (bytes: number) => boolean;

/**
 * A file's sound from the film's origin: its bytes to decode, 'stream' when it is too long to decode (LONG_SOUND: its
 * bytes are left unread, a media element streams it), null when there is no sound in it (204).
 */
async function soundOf(url: string, signal: AbortSignal, reserve: ReservePcm, tempo?: string): Promise<ArrayBuffer | 'stream' | null> {
  let r = await fetch(url, { signal });
  /* A fast series of seeks can temporarily fill Studio's preparation queue. A transient refusal
     should not demote a whole sentence to a timer-driven stream for the rest of this visit. */
  if (tempo && (r.status === 429 || r.status >= 500)) {
    void r.body?.cancel().catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 60));
    signal.throwIfAborted();
    r = await fetch(url, { signal });
  }
  if (r.status === 204) return null;
  /* An older server might have ignored the tempo parameter and sent the whole original. */
  if (!r.ok || (tempo && r.headers.get('x-sound-tempo') !== '1')) {
    void r.body?.cancel().catch(() => {});
    throw new Error('Preview sound unavailable');
  }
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

function releaseSound(entry: SoundEntry) {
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
  private buffers = new Map<string, SoundEntry>();
  /** One batch of removed sounds for immediate undo. A weak reference leaves the samples free to be collected. */
  private recent?: Map<string, WeakRef<AudioBuffer>>;
  private plans = new Map<PlaybackSound, DecodePlan>();
  private pendingSeek = 0;
  private origin = '';
  private versionOf: (src: string) => number | undefined = () => undefined;
  private sounds: Sound[] = [];
  /** the same, as they are played (asMade) */
  private played: Sound[] = [];
  private parts: PlaybackSound[] = [];
  private draft: ReadonlyMap<string, SoundDraft> | null = null;
  /** A rendered speed curve still takes draft keyframes on the original source clock. */
  private originals = new WeakMap<Sound, Sound>();
  private foreground = true;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private live: Playing[] = [];
  /** the clips' chains playing (see clipNode), and those warmed for a sound that is about to be */
  private chainNodes: AudioWorkletNode[] = [];
  private warmed = new Map<PlaybackSound, Warmed>();
  /** how the sounds are heard changed again before the last change had its time: what they are to be, and when */
  private swap: { sounds: Sound[]; timer: number } | null = null;
  private swapped = { at: -Infinity, every: SWAP_EVERY };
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
  /** A decoder still has time to finish before a backup stream needs opening. */
  private waiting = new Set<number>();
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
  private files: FetchQueue = { free: 3, waiting: [] };
  private tempo: FetchQueue = { free: 2, waiting: [] };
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

  /**
   * Repainting a page can report the same mix again. Keep the scheduled nodes and clock intact in that case, and where
   * only how sounds are heard changed, all but those.
   */
  load(origin: string, sounds: Sound[], duration: number) {
    const same = this.playing && this.origin === origin;
    this.duration = duration;
    if (this.swap) { window.clearTimeout(this.swap.timer); this.swap = null; }
    if (same && JSON.stringify(this.sounds) === JSON.stringify(sounds)) return;
    if (same && this.heardLine && timed(this.sounds) === timed(sounds)) {
      const wait = this.swapped.at + this.swapped.every - performance.now();
      if (wait <= 0) this.retune(sounds);
      else this.swap = { sounds, timer: window.setTimeout(() => { this.swap = null; if (this.playing) this.load(origin, sounds, duration); }, wait) };
      return;
    }
    if (this.origin !== origin) {
      if (this.origin) this.draft = null;
      this.forgetSounds();
    }
    this.origin = origin;
    this.sounds = sounds;
    this.planSounds();
    this.fetchSounds();
    if (this.playing) this.restart();
  }

  /**
   * The same sounds at the same times, heard another way (a chain, a volume, a fade changed): the ones playing go over
   * to it where they are, the rest of the mix and the picture play on. One that is played from its file in windows
   * while it has no chain, and whole with one, starts anew with everything.
   */
  private retune(sounds: Sound[]) {
    const began = performance.now(), heard = this.heardLine;
    const before = this.parts;
    this.sounds = sounds;
    this.planSounds();
    this.fetchSounds();
    this.warmed.clear();
    if (!heard || before.length !== this.parts.length || before.some((p, i) => p.at !== this.parts[i].at || p.to !== this.parts[i].to || !p.bed !== !this.parts[i].bed)) {
      if (this.playing) this.restart();
      return;
    }
    before.forEach((was, i) => {
      const now = this.parts[i];
      const same = JSON.stringify(was) === JSON.stringify(now);
      const playing = this.live.filter((p) => p.part === was), voices = this.voices.filter((v) => v.sound === was);
      if (same) { for (const p of playing) p.part = now; for (const v of voices) v.sound = now; return; }
      for (const v of voices) { this.dropVoice(v); this.voice(now, heard); }
      if (!playing.length) return;
      const buffer = playing[playing.length - 1].source?.buffer ?? this.buffers.get(this.plans.get(now)?.key ?? '')?.decoded;
      const next = buffer && buffer !== 'stream' ? this.schedule(buffer, now, heard, true) : null;
      /* one about to end is let end as it was */
      for (const p of playing) if (next) this.fadeOut(p, next.when); else p.part = now;
    });
    /* a change that takes long (a long chain, a slow machine) is made less often while a slider is dragged */
    this.swapped = { at: performance.now(), every: Math.max(SWAP_EVERY, 3 * (performance.now() - began)) };
  }

  /** A sound that another takes over from at audio time `when`: gone SWAP later, or at once when it was not heard yet. */
  private fadeOut(p: Playing, when: number) {
    if (p.when >= when) { this.drop(p); return; }
    p.fading = true;
    const g = p.gain.gain;
    if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(when);
    else { g.cancelScheduledValues(when); g.setValueAtTime(g.value, when); }
    g.linearRampToValueAtTime(0, when + SWAP);
    p.part = { ...p.part };
    window.setTimeout(() => this.drop(p), Math.max(0, when + SWAP - this.context().currentTime) * 1000 + 50);
  }

  /** A decoded sound let go of. */
  private drop(p: Playing) {
    const i = this.live.indexOf(p);
    if (i < 0) return;
    this.live.splice(i, 1);
    if (p.source) { p.source.onended = null; try { p.source.stop(); } catch { /* already stopped */ } }
    try { p.gain.disconnect(); } catch { /* already apart */ }
    this.dropChain(p.chain);
  }

  /**
   * Which version of each file is on disk (its modified time). A sound made again under the same name (a voice-over
   * regenerated in place) is fetched again, and heard from where the film is; without this the old one played on.
   */
  setVersions(versionOf: (src: string) => number | undefined) {
    this.versionOf = versionOf;
    if (this.fetchSounds() && this.playing) this.restart();
  }

  private planSounds() {
    this.plans.clear();
    this.warmed.clear();
    this.played = this.sounds.map((sound) => {
      const made = asMade(sound);
      if (made !== sound) this.originals.set(made, sound);
      return made;
    });
    this.parts = this.played.flatMap((s) => playbackParts(s, this.rate));
    for (const s of this.parts) {
      const plan = decodePlan(s, this.rate);
      if (plan) this.plans.set(s, plan);
    }
  }

  /** A hidden timeline keeps its edit and playhead. Keep ready sound for a quick switch back, never pending work. */
  setForeground(on: boolean) {
    if (this.closed || on === this.foreground) return;
    this.foreground = on;
    clearTimeout(this.idleTimer);
    if (on) { this.fetchSounds(); return; }
    this.recent = undefined;
    for (const [key, entry] of this.buffers) if (entry.decoded === undefined) this.forgetSound(key, entry);
    if (this.buffers.size) this.idleTimer = setTimeout(() => {
      // Keep only sound that cue() would wait for. Reopening a small mix should not decode it all again.
      const t = this.time();
      const keep = new Set<string>();
      let left = IDLE_CUE_BYTES;
      for (const [s, plan] of this.plans) {
        if (s.at >= t + CUE_AHEAD * this.rate || s.at + lengthOf(s) <= t || keep.has(plan.key)) continue;
        const entry = this.buffers.get(plan.key);
        if (!entry?.decoded || entry.decoded === 'stream' || entry.bytes > left) continue;
        left -= entry.bytes;
        keep.add(plan.key);
      }
      this.forgetSounds(keep);
    }, 30_000);
  }

  private forgetSound(key: string, entry: SoundEntry) {
    this.buffers.delete(key);
    if (--entry.users) return;
    if (pageSounds.get(entry.key) === entry) pageSounds.delete(entry.key);
    entry.controller.abort();
    // Aborting fetch does not interrupt decodeAudioData. Pending entries return their bytes on settlement.
    if (entry.decoded !== undefined) releaseSound(entry);
  }

  private forgetSounds(keep?: ReadonlySet<string>) {
    let removed: Map<string, WeakRef<AudioBuffer>> | undefined;
    for (const [key, entry] of this.buffers) if (!keep?.has(key)) {
      if (keep && this.foreground && entry.version !== undefined && entry.decoded && entry.decoded !== 'stream') {
        (removed ??= new Map()).set(entry.key, new WeakRef(entry.decoded));
      }
      this.forgetSound(key, entry);
    }
    if (removed || !keep) this.recent = removed;
  }

  /** Limit decoded memory and pending work to the playhead's neighbourhood. A long timeline otherwise decodes
   * every bed and effect in the film at once. Only a changed version calls for restarting an existing mix. */
  private fetchSounds(t = this.time()): boolean {
    if (this.closed || !this.foreground || !this.origin) return false;
    const keep = new Set<string>();
    const due = new Map<string, PlaybackSound>();
    let changed = false;
    for (const [s, plan] of this.plans) {
      if (s.at > t + PREFETCH * this.rate || s.at + lengthOf(s) < t - BEHIND) continue;
      keep.add(plan.key);
      const had = this.buffers.get(plan.key);
      const version = this.versionOf(s.src);
      if (had) {
        if (had.version === version || had.version === undefined || version === undefined) {
          if (had.version === undefined && version !== undefined) {
            // Stop advertising a previously unversioned read under its old URL.
            if (pageSounds.get(had.key) === had) pageSounds.delete(had.key);
            had.version = version;
          }
          continue;
        }
        this.forgetSound(plan.key, had);
        changed = true;
      }
      if (s.at + lengthOf(s) <= t - WARM) continue;
      const first = due.get(plan.key);
      if (!first || awayFrom(s, t) < awayFrom(first, t)) {
        // Sort shared recordings by the nearest cut, keeping timeline order for ties.
        if (first) due.delete(plan.key);
        due.set(plan.key, s);
      }
    }
    this.forgetSounds(keep);
    for (const s of [...due.values()].sort((a, b) => awayFrom(a, t) - awayFrom(b, t))) {
      const plan = this.plans.get(s)!;
      const url = new URL(this.soundUrl(s));
      if (plan.tempo) url.searchParams.set('sound-tempo', plan.tempo);
      if (plan.pitch) url.searchParams.set('sound-pitch', plan.pitch);
      const key = JSON.stringify([url.href, plan.key, plan.head]);
      const shared = pageSounds.get(key);
      if (shared) {
        shared.users++;
        this.buffers.set(plan.key, shared);
        continue;
      }
      const controller = new AbortController();
      // The compatible copy and the final AudioBuffer each replace this entry's previous reservation.
      const reserve: ReservePcm = (bytes) => {
        if (controller.signal.aborted || pageSoundBytes - entry.bytes + bytes > PCM_BUDGET) return false;
        pageSoundBytes += bytes - entry.bytes;
        entry.bytes = bytes;
        return true;
      };
      const version = this.versionOf(s.src);
      // An undo can reclaim the exact version, with the same budget check as a fresh decode.
      const recent = version === undefined ? undefined : this.recent?.get(key)?.deref();
      const entry: SoundEntry = {
        key, users: 1, version, controller, bytes: 0,
        buffer: (recent ? Promise.resolve<Decoded>(recent)
          : this.decode(s, plan, url, controller.signal, reserve).catch((): 'stream' => 'stream'))
          .then((got) => {
            const actual = got && got !== 'stream' ? got.length * got.numberOfChannels * Float32Array.BYTES_PER_ELEMENT : 0;
            if (!reserve(actual)) {
              releaseSound(entry);
              got = 'stream';
            }
            if (got && got !== 'stream' && plan.head !== undefined) heads.set(got, plan.head);
            // A transient fallback or a versionless read must not pin a later player's choice.
            if ((entry.version === undefined || !got || got === 'stream') && pageSounds.get(key) === entry) pageSounds.delete(key);
            entry.decoded = got;
            return got;
          }),
      };
      pageSounds.set(key, entry);
      this.buffers.set(plan.key, entry);
    }
    return changed;
  }

  /** Limit concurrent decodes as well as reads. Skip the fallback copy after an obsolete seek. */
  private async decode(s: PlaybackSound, plan: DecodePlan, url: URL, signal: AbortSignal, reserve: ReservePcm): Promise<Decoded> {
    const ctx = this.decoding();
    const done = await this.slot(plan.tempo && !s.bed ? this.tempo : this.files, plan.key, signal);
    try {
      signal.throwIfAborted();
      const got = await soundOf(url.href, signal, reserve, plan.tempo);
      if (!(got instanceof ArrayBuffer)) return got;
      signal.throwIfAborted();
      try {
        return await ctx.decodeAudioData(got);
      } catch (error) {
        if (signal.aborted || plan.tempo) throw error;
        const copy = await soundOf(copyOf(url.href), signal, reserve);
        signal.throwIfAborted();
        return copy instanceof ArrayBuffer ? await ctx.decodeAudioData(copy) : copy;
      }
    } finally { done(); }
  }

  /** Run beside the still-frame cue. Don't let an unavailable sound hold up the transport. */
  cue(t: number): Promise<void> | undefined {
    if (this.closed || !this.sounds.length) return;
    window.clearTimeout(this.pendingSeek);
    this.context();
    this.wake();
    this.fetchSounds(t);
    const waiting = new Set<Promise<Decoded>>();
    for (const [s, plan] of this.plans) {
      if (s.at >= t + CUE_AHEAD * this.rate || s.at + lengthOf(s) <= t) continue;
      if (this.heard && !(s.clip && this.heard.has(s.clip))) continue;
      const entry = this.buffers.get(plan.key);
      if (entry && entry.decoded === undefined) waiting.add(entry.buffer);
    }
    if (!waiting.size) return;
    return new Promise((resolve) => {
      const timer = window.setTimeout(resolve, CUE_MS);
      void Promise.all(waiting).then(() => { window.clearTimeout(timer); resolve(); });
    });
  }

  /**
   * The address of a file's sound, small (`?sound`, its number in the file: `=2` its second), past the browser's
   * cache when the file was made again.
   */
  private soundUrl(s: Sound): string {
    const url = new URL(s.src, this.origin);
    url.searchParams.set('sound', String(s.stream && s.stream > 1 ? s.stream : 1));
    if (s.reverse) url.searchParams.set('sound-reverse', reverseBounds(s));
    if (s.bent) url.searchParams.set('sound-curve', s.bent);
    const version = this.versionOf(s.src);
    if (version !== undefined) url.searchParams.set('v', String(version));
    return url.href;
  }

  /** Fetch nearest first within each queue. Remove cancelled requests now, even if all slots are busy. */
  private slot(queue: FetchQueue, src: string, signal: AbortSignal): Promise<() => void> {
    return new Promise((resolve, reject) => {
      const cancel = () => {
        const i = queue.waiting.indexOf(item);
        if (i >= 0) queue.waiting.splice(i, 1);
        reject(signal.reason);
      };
      const item = { src, go: () => {
        signal.removeEventListener('abort', cancel);
        queue.free--;
        resolve(() => {
          queue.free++;
          if (!queue.waiting.length) return;
          const best = nextSoundFetch(this.parts, queue.waiting, this.time(), this.plans);
          queue.waiting.splice(best, 1)[0].go();
        });
      } };
      if (queue.free) item.go();
      else {
        queue.waiting.push(item);
        signal.addEventListener('abort', cancel, { once: true });
      }
    });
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
      const make = () => { if (!this.closed && this.foreground) this.context(); };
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
      this.onState = () => {
        if (!this.playing) return;
        if (ctx.state !== 'running' && this.heardLine) this.restart();
        else if (ctx.state === 'running' && !this.heardLine) this.join();
      };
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
      if (this.ctx !== ctx || !this.mix || !this.master || !this.delivery) return;
      const delivery = this.delivery;
      const bus = new AudioWorkletNode(ctx, 'openfilm-bus', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2,
        channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: { gainDb: this.deliveryDb } });
      this.mix.disconnect();
      fallback.disconnect();
      this.mix.connect(bus);
      bus.connect(this.master);
      bus.connect(split);
      this.bus = bus;
      this.delivery = null;
      /* A processor that throws stays silent for its lifetime. Keep the original limiter available
         so even an audio-thread fault need not lose the rest of the film or restart its sources. */
      bus.addEventListener('processorerror', () => {
        if (this.bus !== bus || !this.mix || !this.master) return;
        bus.disconnect();
        this.mix.disconnect();
        this.bus = null;
        this.delivery = delivery;
        delivery.gain.cancelScheduledValues(ctx.currentTime);
        delivery.gain.value = 10 ** (this.deliveryDb / 20);
        this.mix.connect(delivery);
        fallback.connect(this.master);
        fallback.connect(split);
      }, { once: true });
      /* Playback can start before the worklet module resolves. Attach any chains missed during that first cue. */
      for (const node of [...this.live, ...this.voices]) {
        if (!node.chain && !node.fading) this.updateChain(node, this.envelope('part' in node ? node.part : node.sound));
      }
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
  private warmBus(heard: { t: number; at: number }, history: ReturnType<typeof limiterHistory> | null) {
    const ctx = this.ctx;
    if (!this.bus || !ctx) return;
    const message: BusMessage = { start: Math.round(heard.at * ctx.sampleRate), history };
    this.bus.port.postMessage(message, history ? [history.l.buffer, history.r.buffer, history.peak.buffer, history.need.buffer] : []);
  }

  /**
   * The mix of the WARM seconds before film second `t` (fewer at the film's start), as it plays here: the sounds
   * decoded (at the film's own speed; the others, those not decoded yet and those with a chain, whose processors run
   * on the audio thread, left out), at their volume and fades. Null when there is nothing before `t`, or the film
   * plays at another speed.
   */
  private warmMix(t: number, rate: number) {
    const n = Math.round(Math.min(t, WARM) * rate);
    if (!n || this.rate !== 1) return null;
    const from = t - n / rate;
    let mix: MixSamples | null = null;
    let channels: MixSamples | null = null;
    for (const [s, plan] of this.plans) {
      if (s.at >= t || s.at + lengthOf(s) <= from || (this.heard && !(s.clip && this.heard.has(s.clip)))) continue;
      const buffer = this.buffers.get(plan.key)?.decoded;
      if (!buffer || buffer === 'stream') continue;
      const envelope = this.envelope(s);
      if (envelope.chain?.length) continue;
      const length = lengthOf(envelope);
      const a = Math.max(0, Math.ceil((s.at - from) * rate));
      /* All decoded buffers are on the mix clock. Request only this second: getChannelData can
         materialize an entire recording again once a source node has acquired the buffer. */
      const start = Math.max(0, Math.round(bufferTime(s, 1, from + a / rate, heads.get(buffer)) * rate));
      const b = Math.min(n, Math.ceil((s.at + lengthOf(s) - from) * rate), a + buffer.length - start);
      if (b <= a) continue;
      const [l, r] = mix ??= [new Float32Array(n), new Float32Array(n)];
      const [left, right] = channels ??= [new Float32Array(n), new Float32Array(n)];
      buffer.copyFromChannel(left, 0, start);
      const other = buffer.numberOfChannels > 1 ? right : left;
      if (buffer.numberOfChannels > 1) buffer.copyFromChannel(right, 1, start);
      for (let i = a; i < b; i++) {
        const u = from + i / rate - envelope.at;
        const g = envelope.volume * fadeAt(u, length, envelope.fade) * (envelope.levels?.length ? levelAt(envelope.levels, u) : 1);
        l[i] += left[i - a] * g;
        r[i] += other[i - a] * g;
      }
    }
    return mix && limiterHistory(mix[0], mix[1], this.deliveryDb, rate);
  }

  /** The frames of a clip as it plays (at the context's rate), and where its first one is in its decoded sound. */
  private framesOf(s: PlaybackSound, buffer: AudioBuffer) {
    return { all: Math.round((lengthOf(s) / this.rate) * RATE), first: Math.round(bufferTime(s, this.rate, s.at, heads.get(buffer)) * RATE) };
  }

  /**
   * A clip's chain as it is when the clip is heard from its frame `from` on: given what it holds of the sound before,
   * and what it hears ahead, past the clip's cut as far as its file goes. That is work (a few seconds of sound through
   * it), done here where there is time for it: one made ready a moment ago (`warmed`) only goes on from there.
   */
  private warm(s: PlaybackSound, buffer: AudioBuffer, from: number): Warmed | null {
    const { first } = this.framesOf(s, buffer);
    let ready = this.warmed.get(s) ?? null;
    this.warmed.delete(s);
    if (ready && ready.given - ready.chain.latency > from) ready = null;
    if (!ready) {
      const chain = this.envelope(s).chain;
      const reach = reachOf({ ...s, chain }, this.rate, { from, had: first });
      if (!reach) return null;
      ready = { chain: clipChain(chain, RATE, reach.at, reach.film) as ClipChain, given: from - reach.before };
    }
    const l = new Float32Array(WARM_BLOCK), r = new Float32Array(WARM_BLOCK);
    for (const to = from + ready.chain.latency; ready.given < to;) {
      const n = Math.min(WARM_BLOCK, to - ready.given);
      const left = l.subarray(0, n), right = r.subarray(0, n);
      left.fill(0);
      right.fill(0);
      const here = Math.min(n, buffer.length - first - ready.given);
      if (here > 0) {
        buffer.copyFromChannel(left.subarray(0, here) as Float32Array<ArrayBuffer>, 0, first + ready.given);
        buffer.copyFromChannel(right.subarray(0, here) as Float32Array<ArrayBuffer>, Math.min(1, buffer.numberOfChannels - 1), first + ready.given);
      }
      ready.chain.process(left, right, left, right);
      ready.given += n;
    }
    return ready;
  }

  /** The chains of the clips heard at film second `t` made ready, before the moment the film plays from is chosen. */
  private warmChains(t: number) {
    if (!this.bus) return;
    for (const [s, plan] of this.plans) {
      if (!this.envelope(s).chain?.length || s.at >= t || s.at + lengthOf(s) <= t || (this.heard && !(s.clip && this.heard.has(s.clip)))) continue;
      const buffer = this.buffers.get(plan.key)?.decoded;
      if (!buffer || buffer === 'stream') continue;
      const ready = this.warm(s, buffer, Math.round(((t - s.at) / this.rate) * RATE));
      if (ready) this.warmed.set(s, ready);
    }
  }

  /**
   * A clip's chain as a node its sound goes through before its gain (sound-worklet.ts `openfilm-clip`), as `start` says.
   * It lets go of itself where the clip ends.
   */
  private clipNode(start: ClipStart): AudioWorkletNode {
    const node = new AudioWorkletNode(this.context(), 'openfilm-clip', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2,
      channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: start });
    this.chainNodes.push(node);
    return node;
  }

  /** A clip's chain let go of (its sound ended, or stopped). */
  private dropChain(node: AudioWorkletNode | null) {
    if (!node) return;
    node.port.onmessage = null;
    node.port.postMessage('end');
    try { node.disconnect(); } catch { /* already apart */ }
    const i = this.chainNodes.indexOf(node);
    if (i >= 0) this.chainNodes.splice(i, 1);
  }

  /** The whole clip owns the envelope, including when playback uses small decoded windows. */
  private envelope(part: PlaybackSound) {
    const s = part.bed ?? part;
    return audition(s, this.draft, this.originals.get(s));
  }

  /** Insert cleanup on demand. A change to it leaves the other processors running at the same sample. */
  private updateChain(node: Playing | Voice, sound: Sound) {
    if (node.chain) {
      const clean = sound.chain?.find((step) => step.name === 'voice-clean');
      node.chain.port.postMessage({ voiceClean: Number(clean?.amount ?? 0) });
      return;
    }
    if (!this.bus || !node.source || !sound.chain?.length || !chainFor(sound)) return;
    const start = Math.ceil(Math.max(this.context().currentTime, node.when) * RATE);
    const chain = this.clipNode({ chain: null, steps: sound.chain, start, end: null, fadeIn: true });
    node.source.disconnect(node.gain);
    node.source.connect(chain).connect(node.gain);
    node.chain = chain;
  }

  /** Listen without seeking or replacing the timeline. Gain ramps follow the same clock.
   * Sounds still loading take the current draft when they connect. */
  previewAudio(draft: ReadonlyMap<string, SoundDraft> | null) {
    const previous = this.draft;
    this.draft = draft;
    const ctx = this.ctx, heard = this.heardLine;
    if (!ctx || !heard || previous === draft) return;
    const ctxAt = (filmT: number) => heard.at + (filmT - heard.t) / this.rate;
    for (const node of [...this.live, ...this.voices]) {
      const { gain, when } = node;
      const sound = 'part' in node ? node.part : node.sound;
      if (node.fading || !sound.clip) continue;
      const before = previous?.get(sound.clip), after = draft?.get(sound.clip);
      if (before === after) continue;
      const levelsChanged = before?.volume !== after?.volume || !sameKeys(before?.volumeKeys, after?.volumeKeys);
      const chainChanged = before?.voiceClean !== after?.voiceClean;
      if (!chainChanged && !levelsChanged) continue;
      const next = this.envelope(sound);
      if (chainChanged) this.updateChain(node, next);
      if (!levelsChanged) continue;
      const now = ctx.currentTime, end = ctxAt(sound.at + lengthOf(sound));
      if (end <= now) continue;
      const live = when <= now;
      const at = live ? Math.min(end, now + GAIN_RAMP) : when;
      const from = Math.max(sound.at, heard.t + (at - heard.at) * this.rate);
      const param = gain.gain;
      /* Anchor at the current value even if the last automation event was several seconds ago. */
      const level = param.value;
      param.cancelScheduledValues(now);
      if (live) param.setValueAtTime(level, now);
      this.ramps(param, next, from, at, ctxAt, live, sound);
      if ('el' in node) param.setValueAtTime(0, end);
    }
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
    this.planSounds();
    this.fetchSounds(t);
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
    window.clearTimeout(this.pendingSeek);
    this.stopNodes();
    if (t >= this.duration - 1e-3) t = 0;
    const go = ++this.starts;
    this.playing = true;
    const ctx = this.context();
    /* Prepare the limiter's history, and the clips' chains, before choosing the start sample. Otherwise a heavy mix
       can eat the entire lead and the first part of a word on every seek. */
    const warm = this.bus && ctx.state === 'running' ? this.warmMix(t, ctx.sampleRate) : null;
    if (ctx.state === 'running') this.warmChains(t);
    const lead = ctx.state === 'running' ? this.measuredLead() : null;
    if (lead != null) {
      this.lead = easedLead(null, lead);
      /* heard from t at audio time `at`: the picture is at t when that is heard */
      const at = ctx.currentTime + LEAD;
      this.heardLine = { t, at };
      this.line = { t, at: (at - this.lead) * 1000, rate: this.rate };
      this.warmBus(this.heardLine, warm);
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
    const warm = this.bus && this.ctx ? this.warmMix(this.time(), this.ctx.sampleRate) : null;
    this.warmChains(this.time());
    const lead = this.measuredLead();
    if (lead == null || !this.playing) return;
    this.lead = easedLead(null, lead);
    /* where the line puts the film when a sound started now is heard */
    const at = this.ctx!.currentTime + LEAD;
    this.heardLine = { t: anchorTime(this.line, (at - this.lead) * 1000), at };
    this.started.clear();
    this.waiting.clear();
    this.warmBus(this.heardLine, warm);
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
    const now = anchorTime({ t: heard.t, at: heard.at * 1000, rate: this.rate }, this.ctx.currentTime * 1000);
    this.fetchSounds(now);
    for (const i of soundsDue(this.parts, now, now + AHEAD * this.rate, this.started, this.heard)) {
      const s = this.parts[i];
      if (!mediaPlays(s.speed * this.rate)) { this.started.add(i); continue; }
      const plan = this.plans.get(s);
      const entry = plan && this.buffers.get(plan.key);
      /* Schedule on completion, even if a busy picture delays the next watch tick. If the decoder
         is still pending a second before the cut, the regular early-stream path below takes over. */
      if (entry && entry.decoded === undefined && s.at > now + this.rate) {
        if (!this.waiting.has(i)) {
          this.waiting.add(i);
          void entry.buffer.then((buffer) => {
            if (this.heardLine !== heard || !this.waiting.delete(i)) return;
            this.started.add(i);
            if (buffer === 'stream') this.voice(this.parts[i], heard);
            else if (buffer) this.schedule(buffer, this.parts[i], heard);
          });
        }
        continue;
      }
      this.waiting.delete(i);
      this.started.add(i);
      if (!entry || entry.decoded === 'stream') { this.voice(s, heard); continue; }
      if (entry.decoded === null) continue;
      if (entry.decoded) { this.schedule(entry.decoded, s, heard); continue; }
      this.voice(s, heard);
      void entry.buffer.then((buffer) => {
        if (!this.playing || this.heardLine !== heard) return;
        /* how it is heard may have changed since: the stream there is now, the sound as it is now */
        const now = this.parts[i], early = this.voices.find((v) => v.sound === now);
        if (buffer === 'stream') { if (!early) this.voice(now, heard); return; }
        if (!buffer) { if (early) this.dropVoice(early); return; }
        if (early) this.handOver(early, buffer, now, heard);
        else this.schedule(buffer, now, heard);
      });
    }
  }

  /**
   * One sound, heard where `heard` puts it: from its start, or from where the film is when it starts late. `over`: it
   * takes over from itself as it was heard before, coming up as that one goes (see fadeOut).
   */
  private schedule(buffer: AudioBuffer, s: PlaybackSound, heard: { t: number; at: number }, over = false): Playing | null {
    const ctx = this.context();
    const r = this.rate;
    /* film seconds → audio seconds: a film second lasts 1 / rate */
    const ctxAt = (filmT: number) => heard.at + (filmT - heard.t) / r;
    const end = s.at + lengthOf(s);
    /* a chain takes its time to be made ready: before the moment it is heard from is chosen */
    if (this.bus && this.envelope(s).chain?.length && !this.warmed.has(s)) {
      const film = Math.max(s.at, heard.t + (Math.max(heard.at, ctx.currentTime + LEAD) - heard.at) * r);
      const ready = film < end ? this.warm(s, buffer, Math.round(((film - s.at) / r) * RATE)) : null;
      if (ready) this.warmed.set(s, ready);
    }
    /* All the clips of a new mix share one lead, even if the clock ticks while building their nodes.
       Only a late join needs a fresh lead. */
    const now = ctx.currentTime;
    const soonest = heard.at > now ? heard.at : now + LEAD;
    const startFilm = Math.max(s.at, heard.t + Math.max(0, soonest - heard.at) * r);
    if (startFilm >= end) { this.warmed.delete(s); return null; }
    const when = Math.max(soonest, ctxAt(startFilm));
    const gain = this.fades(s, startFilm, when, ctxAt);
    let out: AudioNode = gain;
    if (over && when - now < 2 * LEAD) {
      const up = ctx.createGain();
      up.gain.setValueAtTime(0, when);
      up.gain.linearRampToValueAtTime(1, when + SWAP);
      out = gain.connect(up);
    }
    out.connect(this.mix ?? ctx.destination);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const playing: Playing = { part: s, source, gain, chain: null, when };
    this.live.push(playing);
    if (this.warmed.has(s)) {
      /* from a whole frame of the clip, at a whole frame of the clock: the chain was given the sound up to `given`, and
         gives back the frame `from` first, so the sound goes on from `given` there */
      const { all, first } = this.framesOf(s, buffer);
      const start = Math.ceil(when * RATE - 1e-3), from = Math.min(all, Math.max(0, Math.round(((startFilm - s.at) / r - when) * RATE + start)));
      const ready = this.warm(s, buffer, from);
      if (ready) {
        playing.chain = this.clipNode({ chain: packChain(ready.chain), steps: this.envelope(s).chain ?? [], start, end: start + all - from });
        /* it gives back the last of the sound after its file has ended, and says when it is done */
        playing.chain.port.onmessage = () => this.drop(playing);
        playing.chain.connect(gain);
        const rest = Math.min(all + ready.chain.latency, buffer.length - first) - ready.given;
        if (rest > 0) {
          source.connect(playing.chain);
          source.start(start / RATE, (first + ready.given) / RATE, rest / RATE);
        } else playing.source = null;
        return playing;
      }
    }
    source.connect(gain);
    source.start(when, bufferTime(s, r, startFilm, heads.get(buffer)), (end - startFilm) / r);
    source.onended = () => this.drop(playing);
    return playing;
  }

  private fades(sound: PlaybackSound, startFilm: number, when: number, ctxAt: (filmT: number) => number) {
    const gain = this.context().createGain();
    const s = this.envelope(sound), u = startFilm - s.at;
    /* A source starts at the nearest sample, possibly just before its first automation event. */
    gain.gain.value = s.volume * fadeAt(u, lengthOf(s), s.fade) * (s.levels?.length ? levelAt(s.levels, u) : 1);
    this.ramps(gain.gain, s, startFilm, when, ctxAt, false, sound);
    return gain;
  }

  /** Fades and volume on the audio clock, with a short ramp into a new level during an A/B switch. */
  private ramps(param: AudioParam, s: Sound, startFilm: number, when: number, ctxAt: (filmT: number) => number, live: boolean, part: PlaybackSound) {
    const [[, first], ...rest] = fadeSteps(startFilm - s.at, lengthOf(s), s.fade, s.levels);
    if (live) param.linearRampToValueAtTime(s.volume * first, when);
    else param.setValueAtTime(s.volume * first, when);
    /* Each decoded window follows the original clip's curve up to its own last sample. */
    const end = part.at + lengthOf(part) - s.at;
    for (const [u, g] of rest) {
      if (part.bed && u > end) {
        const last = fadeAt(end, lengthOf(s), s.fade) * (s.levels?.length ? levelAt(s.levels, end) : 1);
        param.linearRampToValueAtTime(s.volume * last, Math.max(when, ctxAt(s.at + end)));
        break;
      }
      param.linearRampToValueAtTime(s.volume * g, Math.max(when, ctxAt(s.at + u)));
    }
  }

  /**
   * One sound heard faster or slower, too long to decode, or not decoded yet: its file played by a media element at its
   * rate, the pitch kept, through the mix.
   * It is put where the film will be when it starts and started then; keepVoices keeps it there. Null when the sound
   * has ended by then.
   */
  private voice(s: PlaybackSound, heard: { t: number; at: number }): Voice | null {
    const ctx = this.context();
    const r = this.rate;
    const ctxAt = (filmT: number) => heard.at + (filmT - heard.t) / r;
    const end = s.at + lengthOf(s);
    const soonest = ctx.currentTime + LEAD;
    const startFilm = Math.max(s.at, heard.t + Math.max(0, soonest - heard.at) * r);
    if (startFilm >= end) return null;
    const when = Math.max(soonest, ctxAt(startFilm));
    /* through a chain it is heard a little later than it plays: it plays that much ahead of the film, and starts that
       much before where there is time to */
    const envelope = this.envelope(s);
    const steps = this.bus ? chainFor(envelope) : null;
    const ahead = steps ? (steps.latency / RATE) * r : 0;
    const early = Math.min(ahead / r, Math.max(0, when - soonest));
    const el = new Audio();
    /* the film's origin is not the editor's: read across, so the mix hears it (its server says the editor may) */
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    el.preservesPitch = !retuned(s);
    el.src = this.soundUrl(s);
    el.defaultPlaybackRate = el.playbackRate = stretchRate(s.speed, r) ?? 1;
    el.currentTime = fileTime(s, startFilm + ahead - early * r);
    const source = ctx.createMediaElementSource(el);
    const gain = this.fades(s, startFilm, when, ctxAt);
    gain.gain.setValueAtTime(0, ctxAt(end));
    const chain = steps ? this.clipNode({ chain: null, steps: envelope.chain ?? [], start: null, end: null }) : null;
    (chain ? source.connect(chain) : source).connect(gain).connect(this.mix ?? ctx.destination);
    const voice: Voice = { el, source, gain, chain, sound: s, ahead, when, settled: 0, timer: 0 };
    /* started once its file is ready, where the film is then (a file not ready in time joins late, in step). Ready
       now, or on whichever of its events comes first; never twice; let go of with the voice (dropVoice) */
    const start = () => {
      if (!this.voices.includes(voice) || voice.ready !== start) return;
      el.removeEventListener('loadeddata', start);
      el.removeEventListener('canplay', start);
      voice.ready = undefined;
      const now = joinAt(s, heard, ctx.currentTime + early, r, startFilm);
      if (now == null) { this.dropVoice(voice); return; }
      const want = fileTime(s, now + ahead - early * r);
      if (Math.abs(el.currentTime - want) > DRIFT) el.currentTime = want;
      el.playbackRate = stretchRate(s.speed, this.rate) ?? 1;
      void el.play().catch(() => {});
    };
    voice.timer = window.setTimeout(() => {
      if (!this.voices.includes(voice)) return;
      voice.ready = start;
      if (el.readyState >= 2) { start(); return; }
      el.addEventListener('loadeddata', start);
      el.addEventListener('canplay', start);
    }, Math.max(0, (when - early - ctx.currentTime) * 1000));
    this.voices.push(voice);
    return voice;
  }

  /**
   * A sound streamed while it was decoded (`v`, see startDue), handed to its decoded sound: that one starts a moment
   * from now where the film is then, sample-accurate as every decoded sound, and the stream fades out over HANDOVER
   * from then. One not heard yet (its file not ready) is let go of at once.
   */
  private handOver(v: Voice, buffer: AudioBuffer, s: PlaybackSound, heard: { t: number; at: number }) {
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
    v.fading = true;
    /* its level at `when` held there (its fades and volume over time are ramps; without, its volume), then down */
    if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(when);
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
      const want = fileTime(s, film + v.ahead);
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
    else {
      this.pausedT = clamped;
      window.clearTimeout(this.pendingSeek);
      this.pendingSeek = window.setTimeout(() => this.fetchSounds(), SEEK_MS);
    }
  }

  private stopNodes() {
    for (const p of [...this.live]) this.drop(p);
    for (const node of [...this.chainNodes]) this.dropChain(node);
    for (const v of [...this.voices]) this.dropVoice(v);
    this.started.clear();
    this.waiting.clear();
    this.warmed.clear();
    if (this.swap) {
      window.clearTimeout(this.swap.timer);
      /* what they were to be next is what they are from the next start on */
      const { sounds } = this.swap;
      this.swap = null;
      this.sounds = sounds;
      this.planSounds();
    }
  }

  close() {
    this.closed = true;
    clearTimeout(this.idleTimer);
    window.clearTimeout(this.pendingSeek);
    this.forgetSounds();
    this.plans.clear();
    this.pause();
    this.origin = '';
    this.sounds = [];
    this.played = [];
    this.parts = [];
    this.draft = null;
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
