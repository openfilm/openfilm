/**
 * How a clip's sound is changed, its file untouched: noise taken down, a voice made clear, another voice, the tone,
 * a place it is heard in. film.html keeps it as `audio` in the clip's own entry of its `overrides` (the one without
 * `at`, beside its fades and its volume over its time; SPEC §1), only what differs from the sound as it is:
 *
 *   channels         which of its two sides are heard: 'left', 'right' (that one on both), 'mono' (both together, on
 *                    both), 'swap'
 *   balance          -1 (left alone) … 1 (right alone)
 *   denoise          0 … 1, steady noise taken down
 *   dereverb         0 … 1, a room's echo taken down
 *   enhance          0 … 1, speech made clear and even
 *   eq               [low, mid, high] in dB, -12 … 12
 *   voice            a voice of AUDIO_VOICES
 *   pitch, formant   semitones, -24 … 24: how much higher the voice is, and how much smaller the mouth it comes from;
 *                    not written, the ones its `voice` has
 *   place            a place it is heard in or a device it comes out of (AUDIO_PLACES), `wet` 0 … 1 how much of it
 *   preservesPitch   false: its pitch goes with its speed, as a tape's (not written, it is kept, as a media element does)
 *   duck             0 … 30, how many dB it goes down while someone speaks in the film's other sounds (ducking.mjs)
 *
 * What its sound goes through for that is `audioSteps`: the sound engine's processors (openfilm's sound-effects.mjs),
 * the same ones in the preview and in an export. Plain JavaScript that imports nothing, so a page takes it as it is.
 */

/** Its fields, in the order they are written. */
export const AUDIO_FIELDS = Object.freeze(['channels', 'balance', 'denoise', 'dereverb', 'enhance', 'eq', 'voice', 'pitch', 'formant', 'place', 'wet', 'preservesPitch', 'duck']);
/** @type {Readonly<Record<string, 'left' | 'right' | 'both' | 'swap'>>} what `channels` is to the engine */
const TAKES = Object.freeze({ left: 'left', right: 'right', mono: 'both', swap: 'swap' });
export const AUDIO_CHANNELS = Object.freeze(/** @type {const} */ (['left', 'right', 'mono', 'swap']));
/** How far a tone goes up and down (dB), and a voice (semitones). */
export const AUDIO_EQ_MAX = 12;
export const AUDIO_PITCH_MAX = 24;
/** How far a sound can go down while someone speaks (dB), and how far it does when it is first told to. */
export const AUDIO_DUCK_MAX = 30;
export const AUDIO_DUCK = 10;
/** How much of a place there is where a clip does not say. */
export const AUDIO_WET = 0.5;

/** @typedef {{ name: string } & Record<string, unknown>} AudioStep a processor of the sound engine, by name, with its settings */
/**
 * The voices there are: how much higher and how much smaller each is than the one speaking (semitones), which a clip's
 * own `pitch` and `formant` take the place of, and what else is done to it. `note`: spoken on one note, a machine's
 * (its pitch moves that note); `breath`: on none, whispered (no pitch to move).
 * @type {Readonly<Record<string, { pitch: number, formant: number, note?: number, breath?: true, after?: AudioStep[] }>>}
 */
export const AUDIO_VOICES = Object.freeze({
  deep: { pitch: -3, formant: -2 },
  man: { pitch: -5, formant: -3 },
  woman: { pitch: 5, formant: 2.5 },
  child: { pitch: 7, formant: 4 },
  elder: { pitch: -1.5, formant: -1, after: [{ name: 'copies', own: 0, copies: [{ ms: 4, hz: 4.6, sway: 0.7 }], shake: 0.25, shakeHz: 4.6 }] },
  chipmunk: { pitch: 12, formant: 8 },
  giant: { pitch: -8, formant: -6 },
  monster: { pitch: -9, formant: -6, after: [{ name: 'ring', hz: 30, depth: 0.35 }] },
  robot: { pitch: 0, formant: 0, note: 110 },
  mecha: { pitch: 0, formant: -5, note: 65, after: [{ name: 'ring', hz: 32.5, depth: 0.2 }] },
  alien: { pitch: 3, formant: 4, after: [{ name: 'ring', hz: 60, depth: 0.5 }] },
  ghost: { pitch: 0, formant: 2, breath: true, after: [{ name: 'copies', own: 0.7, copies: [{ ms: 45, hz: 0.4, sway: 9, side: 0.4, gain: 0.7 }] }, { name: 'place', place: 'church', amount: 0.9 }] },
  whisper: { pitch: 0, formant: 0, breath: true },
  tremble: { pitch: 0, formant: 0, after: [{ name: 'copies', own: 0, copies: [{ ms: 4, hz: 6.2, sway: 1.1 }], shake: 0.35, shakeHz: 6.2 }] },
  crowd: { pitch: 0, formant: 0, after: [{ name: 'copies', own: 0.8, copies: [
    { ms: 17, hz: 0.7, sway: 2.5, side: -0.7, gain: 0.7 }, { ms: 26, hz: 0.9, sway: 3, side: 0.7, gain: 0.7, from: 0.4 }, { ms: 34, hz: 0.5, sway: 3.5, side: 0.2, gain: 0.55, from: 0.8 }] }] },
});
/** The places a sound can be heard in, and the devices it can come out of (the engine's, by the same names). */
export const AUDIO_PLACES = Object.freeze(/** @type {const} */ (['room', 'bathroom', 'corridor', 'hall', 'church', 'cave', 'valley', 'stadium', 'phone', 'intercom', 'radio', 'megaphone', 'announcement', 'underwater', 'wall']));

/**
 * @typedef {{ channels?: 'left' | 'right' | 'mono' | 'swap', balance?: number, denoise?: number, dereverb?: number, enhance?: number,
 *   eq?: [number, number, number], voice?: string, pitch?: number, formant?: number, place?: string, wet?: number, preservesPitch?: false, duck?: number }} ClipAudio
 */

const isObject = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const within = (/** @type {unknown} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

/** What is wrong with a clip's `audio`, added to `problems`, each after `where`. @param {unknown} audio @param {string} where @param {string[]} problems */
export function checkAudio(audio, where, problems) {
  if (!isObject(audio)) { problems.push(`${where}audio is how its sound is changed: { "denoise": 0.5, "voice": "robot", … }.`); return; }
  const a = /** @type {Record<string, unknown>} */ (audio);
  const say = (/** @type {string} */ text) => { problems.push(`${where}audio: ${text}`); };
  const extra = Object.keys(a).filter((k) => !AUDIO_FIELDS.includes(k));
  if (extra.length) say(`unrecognised field: ${extra.join(' · ')}`);
  if (!Object.keys(a).length) say(`it holds nothing: ${AUDIO_FIELDS.join(', ')}, or no audio at all.`);
  if (a.channels !== undefined && !AUDIO_CHANNELS.includes(/** @type {never} */ (a.channels))) say(`channels is ${list(AUDIO_CHANNELS)}.`);
  if (a.balance !== undefined && !within(a.balance, -1, 1)) say('balance has to be a number from -1 (left alone) to 1 (right alone).');
  for (const k of ['denoise', 'dereverb', 'enhance', 'wet']) if (a[k] !== undefined && !within(a[k], 0, 1)) say(`${k} has to be a number from 0 to 1.`);
  if (a.eq !== undefined && !(Array.isArray(a.eq) && a.eq.length === 3 && a.eq.every((v) => within(v, -AUDIO_EQ_MAX, AUDIO_EQ_MAX)))) say(`eq has to be [low, mid, high] in dB, each from -${AUDIO_EQ_MAX} to ${AUDIO_EQ_MAX}.`);
  if (a.voice !== undefined && !(typeof a.voice === 'string' && Object.hasOwn(AUDIO_VOICES, a.voice))) say(`voice is ${list(Object.keys(AUDIO_VOICES))}.`);
  for (const k of ['pitch', 'formant']) if (a[k] !== undefined && !within(a[k], -AUDIO_PITCH_MAX, AUDIO_PITCH_MAX)) say(`${k} has to be semitones from -${AUDIO_PITCH_MAX} to ${AUDIO_PITCH_MAX}.`);
  if (a.place !== undefined && !AUDIO_PLACES.includes(/** @type {never} */ (a.place))) say(`place is ${list(AUDIO_PLACES)}.`);
  if (a.wet !== undefined && a.place === undefined) say('wet is how much of its place there is: write the place with it.');
  if (a.preservesPitch !== undefined && a.preservesPitch !== false) say('preservesPitch is false, or not written.');
  if (a.duck !== undefined && !within(a.duck, 0, AUDIO_DUCK_MAX)) say(`duck is how many dB it goes down while someone speaks, from 0 to ${AUDIO_DUCK_MAX}.`);
}
const list = (/** @type {readonly string[]} */ names) => names.map((n) => `"${n}"`).join(', ').replace(/, ([^,]*)$/, ' or $1');

/** The pitch and the formant a clip's voice has: its own, else the ones of the voice it has. @param {ClipAudio | null | undefined} audio */
export function voiceOf(audio) {
  const own = audio?.voice ? AUDIO_VOICES[audio.voice] : undefined;
  return { pitch: audio?.pitch ?? own?.pitch ?? 0, formant: audio?.formant ?? own?.formant ?? 0 };
}

/**
 * A clip's `audio` as film.html writes it: what changes nothing left out, numbers to a hundredth, its fields in one
 * order; null when nothing is left.
 * @param {ClipAudio | null | undefined} audio @returns {ClipAudio | null}
 */
export function tidyAudio(audio) {
  if (!audio) return null;
  const own = audio.voice ? AUDIO_VOICES[audio.voice] : undefined;
  const round = (/** @type {number} */ v) => Math.round(v * 100) / 100 || 0;
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const k of AUDIO_FIELDS) {
    const v = /** @type {Record<string, unknown>} */ (audio)[k];
    if (v == null) continue;
    if (k === 'eq') { const eq = /** @type {number[]} */ (v).map(round); if (eq.some(Boolean)) out.eq = eq; }
    else if (k === 'preservesPitch') { if (v === false) out[k] = false; }
    else if (typeof v !== 'number') out[k] = v;
    else if (k === 'wet') { if (audio.place && round(v) !== AUDIO_WET) out.wet = round(v); }
    else if (round(v) !== (k === 'pitch' || k === 'formant' ? own?.[k] ?? 0 : 0) && !(k === 'pitch' && own?.breath)) out[k] = round(v);
  }
  return Object.keys(out).length ? /** @type {ClipAudio} */ (out) : null;
}

/** A clip's `audio` (its overrides' entry without `at`), or null when its sound is as its file has it. @param {{ overrides?: readonly unknown[] } | null | undefined} clip @returns {ClipAudio | null} */
export function clipAudio(clip) {
  const own = Array.isArray(clip?.overrides) ? clip.overrides.find((o) => isObject(o) && /** @type {{ at?: unknown }} */ (o).at === undefined) : null;
  const audio = /** @type {{ audio?: unknown } | null | undefined} */ (own)?.audio;
  return isObject(audio) ? /** @type {ClipAudio} */ (audio) : null;
}

/**
 * What a sound goes through to be as its clip's `audio` says, in order: its sides taken, what is not wanted in it taken
 * down, speech made clear, its voice changed, its tone, the place it is in, and from which side it comes.
 * @param {ClipAudio | null | undefined} audio @returns {AudioStep[]}
 */
export function audioSteps(audio) {
  if (!audio) return [];
  /** @type {AudioStep[]} */
  const steps = [];
  if (audio.channels) steps.push({ name: 'channels', take: TAKES[audio.channels] });
  if (audio.denoise || audio.dereverb) steps.push({ name: 'clean', noise: audio.denoise ?? 0, echo: audio.dereverb ?? 0 });
  if (audio.enhance) steps.push({ name: 'voice', amount: audio.enhance });
  steps.push(...voiceSteps(audio));
  if (audio.eq?.some(Boolean)) steps.push({ name: 'equalizer', low: audio.eq[0], mid: audio.eq[1], high: audio.eq[2] });
  if (audio.place && audio.wet !== 0) steps.push({ name: 'place', place: audio.place, amount: audio.wet ?? AUDIO_WET });
  if (audio.balance) steps.push({ name: 'channels', balance: audio.balance });
  return steps;
}

/** A sound rings on through a cut for no longer than this (s). */
const JOINED_MAX = 4;

/**
 * The sounds of a film, each that goes through something told how many seconds of the same sound, heard the same way, are
 * right before it on the film and right after it (`joined`; not there for none): a clip cut in two and left where it was
 * rings on through the cut in the room it is in, as if it were one. Not from one that is silent, or fades at the cut, or
 * whose speed changes: its sound is made of the part it plays alone.
 * @template {{ src: string, stream?: number, at: number, from: number, to: number, speed: number, curve?: unknown, reverse?: boolean, preservesPitch?: boolean, volume?: number, fade?: readonly [number, number], chain?: readonly AudioStep[], joined?: readonly [number, number] }} S
 * @param {readonly S[]} sounds @returns {S[]}
 */
export function joinSounds(sounds) {
  const long = (/** @type {S} */ s) => (s.to - s.from) / s.speed;
  /** where a sound starts and ends in its file, as it is played @param {S} s */
  const span = (s) => (s.reverse ? [s.to, s.from] : [s.from, s.to]);
  /** @type {Map<string, S[]>} those that end about there, heard one way */
  const ends = new Map();
  /** @type {Map<S, string>} */
  const ways = new Map();
  for (const s of sounds) {
    if (!s.chain?.length || s.volume === 0 || s.curve) continue;
    const way = JSON.stringify([s.src, s.stream ?? 1, s.speed, s.reverse === true, s.preservesPitch !== false, s.chain]);
    ways.set(s, way);
    const key = `${way}${Math.round(s.at + long(s))}`;
    ends.set(key, [...(ends.get(key) ?? []), s]);
  }
  /** @type {Map<S, S>} */
  const last = new Map(), next = new Map();
  for (const [s, way] of ways) {
    for (const second of [Math.floor(s.at), Math.ceil(s.at)]) {
      const before = ends.get(`${way}${second}`)?.find((b) => b !== s && !b.fade?.[1] && !s.fade?.[0] && Math.abs(b.at + long(b) - s.at) < 1e-4 && Math.abs(span(b)[1] - span(s)[0]) < 1e-4 * s.speed);
      if (before && !last.has(s)) { last.set(s, before); next.set(before, s); }
    }
  }
  /** @param {Map<S, S>} to @param {S} s */
  const along = (to, s) => {
    let sum = 0;
    for (let n = to.get(s); n && n !== s && sum < JOINED_MAX; n = to.get(n)) sum += long(n);
    return Math.min(JOINED_MAX, sum);
  };
  return sounds.map((s) => {
    const joined = last.has(s) || next.has(s) ? /** @type {const} */ ([along(last, s), along(next, s)]) : undefined;
    if (!joined && !s.joined) return s;
    const { joined: _, ...rest } = s;
    return /** @type {S} */ (joined ? { ...rest, joined } : rest);
  });
}

/** @param {ClipAudio} audio @returns {AudioStep[]} */
function voiceSteps(audio) {
  const own = audio.voice ? AUDIO_VOICES[audio.voice] : undefined;
  const { pitch, formant } = voiceOf(audio);
  /** @type {AudioStep[]} */
  const spoken = own?.breath ? [{ name: 'spoken', timbre: formant }]
    : own?.note ? [{ name: 'spoken', hz: Math.round(own.note * 2 ** (pitch / 12) * 100) / 100, timbre: formant }]
      : pitch || formant ? [{ name: 'shift', pitch, timbre: formant }] : [];
  return [...spoken, ...(own?.after ?? [])];
}
