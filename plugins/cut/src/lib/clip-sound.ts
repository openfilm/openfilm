/**
 * How a clip's sound is changed, as the inspector's Sound tab changes it: film.html's `audio` in the clip's own entry
 * (SPEC §1; `@openfilm/film`'s clip-audio). What several clips share of it, the edits that change it in each of them,
 * the tones there are ready, the film's sounds with one tried on them, and what is measured of a clip to bring it to a
 * loudness (lib/loudness).
 *
 * Pure: the inspector (ClipSoundSections) and the clip's menu (use-editor-tools) ask it, and Studio measures.
 */
import { audioRepairOf, audioSteps, clipAudio, clipKind, clipLevels, clipMix, clockOfClip, joinSounds, soundSays, tidyAudio, voiceOf, AUDIO_VOICES, type AudioStep, type ClipAudio, type SpeedCurve } from '@openfilm/film/page';
import { volumeKeysOf } from './clip-volume.ts';
import type { ClipEdit } from './film-clip-edits.ts';
import { measuredSpan } from './loudness.ts';
import { MIXED, type Mixed } from './mixed.ts';
import { stretchOf, wholeShot, type ShotPiece } from './whole-shot.ts';

/** The timeline reports URL pathnames. The listing names files from the film's folder, including a part's shared assets. */
export function soundVersions(folder: string, mtimeOf: ReadonlyMap<string, number>, assets = 'assets') {
  const own = folder && new URL(folder).pathname;
  const shared = folder && assets.startsWith('../') && new URL(`${assets}/`, folder).pathname;
  return (src: string) => {
    if (!src.startsWith('/')) return mtimeOf.get(src);
    try {
      if (own && src.startsWith(own)) return mtimeOf.get(decodeURIComponent(src.slice(own.length)));
      if (shared && src.startsWith(shared)) return mtimeOf.get(`${assets}/${decodeURIComponent(src.slice(shared.length))}`);
    } catch { /* malformed URL escape: no known version */ }
    return undefined;
  };
}

/** A clip in hand: where film.html has it, and how its sound is changed (null: as its file has it). */
export interface SoundClip { loc: string; id: string; audio: ClipAudio | null }

/** What the clips have of `read`, or MIXED where they differ. */
export function sharedOf<T extends string | number | boolean | null>(clips: readonly SoundClip[], read: (audio: ClipAudio) => T): T | Mixed {
  const first = read(clips[0]?.audio ?? {});
  return clips.every((c) => read(c.audio ?? {}) === first) ? first : MIXED;
}

const same = (a: ClipAudio | null, b: ClipAudio | null) => JSON.stringify(tidyAudio(a)) === JSON.stringify(tidyAudio(b));

/** The edits that change each clip's sound by `change`; none for a clip it changes nothing of. */
export function soundEdits(clips: readonly SoundClip[], change: (audio: ClipAudio) => ClipAudio): ClipEdit[] {
  return clips.flatMap((c) => {
    const next = tidyAudio(change(c.audio ?? {}));
    return same(next, c.audio) ? [] : [{ loc: c.loc, prop: 'audio', value: next as Record<string, unknown> | null }];
  });
}

/** What can be music under someone's voice: a sound by itself, unless it is an effect or its file says it is a voice. */
export const mayGiveWay = (clip: { kind?: string; src?: string | null }): boolean => clip.kind === 'music'
  || (clip.kind === 'voice' && !!clip.src && clipKind(clip.src) === 'sound' && soundSays(clip.src) === null);

/** Another voice (null: its own): the pitch and the timbre it had are the ones of the voice it had, and go with it. */
export function withVoice(audio: ClipAudio, voice: string | null): ClipAudio {
  const { voice: _was, pitch: _pitch, formant: _formant, ...rest } = audio;
  return voice ? { ...rest, voice } : rest;
}

/** Another place (null: none); how much of it there is stays, as for the one before it. */
export function withPlace(audio: ClipAudio, place: string | null): ClipAudio {
  const { place: _was, wet, ...rest } = audio;
  return place ? { ...rest, place, ...(wet ? { wet } : {}) } : rest;
}

/** Whether a voice speaks on a note that can be moved (a whisper does not). */
export const hasPitch = (audio: ClipAudio): boolean => !(audio.voice && AUDIO_VOICES[audio.voice]?.breath);
/** Whether it is spoken otherwise than it was: another voice, or its own moved. */
export const voiceChanged = (audio: ClipAudio): boolean => Boolean(audio.voice) || voiceOf(audio).pitch !== 0 || voiceOf(audio).formant !== 0;

/** The tones there are ready: low, mid and high in dB. */
export const TONES: Readonly<Record<string, readonly [number, number, number]>> = {
  bass: [6, 0, 0],
  vocal: [-3, 4, 2],
  bright: [-1, 0, 5],
  warm: [3, 1, -3],
  soft: [0, -2, -5],
};
/** Which of them a clip has: 'flat' for none, 'own' for one set by hand. */
export function toneOf(audio: ClipAudio): string {
  const eq = audio.eq;
  if (!eq?.some(Boolean)) return 'flat';
  return Object.keys(TONES).find((name) => TONES[name]!.every((v, i) => v === eq[i])) ?? 'own';
}

/** A change of a clip's sound tried before it is kept. */
export interface SoundDraft { clip: string; audio?: ClipAudio | null; volume?: number }
interface Heard {
  clip?: string; src: string; stream?: number; at: number; from: number; to: number; volume: number; speed: number; reverse?: boolean;
  chain?: AudioStep[]; preservesPitch?: false; joined?: readonly [number, number];
}

/** The film's sounds as the preview plays them, with what is tried on some of the clips in place of what they have. */
export function soundsWith<S extends Heard>(sounds: readonly S[], drafts: readonly SoundDraft[]): S[] {
  const by = new Map(drafts.map((d) => [d.clip, d]));
  return joinSounds(sounds.map((s) => {
    const draft = s.clip ? by.get(s.clip) : undefined;
    if (!draft) return s;
    const next = { ...s, ...(draft.volume != null ? { volume: draft.volume } : {}) };
    if (draft.audio === undefined) return next;
    /* The mixer's voice cleanup runs before the inspector's effects. */
    const chain = [...(s.chain?.filter((step) => step.name === 'voice-clean') ?? []), ...audioSteps(draft.audio)];
    delete next.chain;
    delete next.preservesPitch;
    if (chain.length) next.chain = chain;
    if (draft.audio?.preservesPitch === false) next.preservesPitch = false;
    return next;
  }));
}

/** A clip on the timeline as it is measured, and in film.html, whose own entry says how its sound is changed. */
export interface MeasuredClip { src?: string; stream?: number; inMs?: number; speed?: number; curve?: SpeedCurve; reverse?: boolean; startMs: number; endMs: number }
type FilmClip = { src?: string; stream?: number; overrides?: readonly unknown[] } | null | undefined;

/** Whether two clips sound the same way, their volumes apart. */
export const soundsAlike = (a: FilmClip, b: FilmClip): boolean => !volumeKeysOf(a ?? {}) && !volumeKeysOf(b ?? {}) && same(clipAudio(a), clipAudio(b))
  && (a?.stream ?? 1) === (b?.stream ?? 1) && audioRepairOf(a)?.src === audioRepairOf(b)?.src
  && clipMix(a ?? {}).chain?.[0]?.amount === clipMix(b ?? {}).chain?.[0]?.amount;

/**
 * What Studio is asked to know how loud a clip is before its own volume, its fades left out: the part of its file it
 * plays; or, where its sound is changed, its volume goes over its time or its speed does (what plays slower is heard for
 * longer), that part as it is heard so, a mix of one.
 */
export function measureOf(block: MeasuredClip, clip: FilmClip): { part: { from: number; to: number } } | { mix: Record<string, unknown>; duration: number } {
  const { from, to } = measuredSpan(block);
  const speed = block.speed ?? 1, clock = clockOfClip(block);
  const audio = clipAudio(clip), chain = [...(clipMix(clip ?? {}).chain ?? []), ...audioSteps(audio)];
  const levels = clip?.overrides ? clipLevels({ overrides: clip.overrides, ...(block.reverse ? { reverse: true } : {}) }, { from, to, speed, ...(clock ? { clock } : {}) }) : null;
  const retuned = audio?.preservesPitch === false && (speed !== 1 || clock != null);
  if (!chain.length && !levels && !retuned && !clock) return { part: { from, to } };
  return {
    mix: {
      src: block.src, at: 0, from, to, volume: 1, speed, ...(clock ? { curve: block.curve } : {}), ...(block.stream ? { stream: block.stream } : {}), ...(block.reverse ? { reverse: true } : {}),
      ...(retuned ? { preservesPitch: false } : {}), ...(levels ? { levels } : {}), ...(chain.length ? { chain } : {}),
    },
    duration: (block.endMs - block.startMs) / 1000,
  };
}

/** What one volume is set for: a clip, or the pieces of one shot, measured as the stretch of its file they are (`whole`). */
export interface Loud<B> { whole: B; pieces: B[] }

/**
 * Clips as they are brought to a loudness: each by itself, but pieces that follow one another in their file as on the
 * film (a shot cut in two, by hand or by a transition) as one, so that no cut in it is heard. Only where `alike` says
 * two of them sound the same way.
 */
export function loudParts<B extends ShotPiece>(blocks: readonly B[], alike: (a: B, b: B) => boolean): Loud<B>[] {
  const parts: { pieces: B[] }[] = [];
  for (const b of [...blocks].sort((x, y) => x.startMs - y.startMs)) {
    const before = parts.find(({ pieces }) => { const last = pieces[pieces.length - 1]!; return wholeShot([last, b]) && alike(last, b); });
    if (before) before.pieces.push(b); else parts.push({ pieces: [b] });
  }
  return parts.map(({ pieces }) => {
    const shot = wholeShot(pieces);
    return { pieces, whole: shot ? stretchOf(shot) : pieces[0]! };
  });
}

/** What measures: Studio's own routes (`@openfilm/film`'s filmApi). */
export interface LoudnessApi {
  loudness: (id: string, path: string, from: number, to: number, stream?: number) => Promise<{ lufs: number | null }>;
  mixLoudness: (id: string, sounds: readonly unknown[], duration: number) => Promise<{ lufs: number | null }>;
}
/**
 * One clip to be measured: what it is known by, how loud it was found the last time (LUFS; null: silent), asking, and
 * how much work that is, as seconds of a file read through.
 */
export interface LoudnessAsk { key: string; known: number | null | undefined; work: number; ask: () => Promise<number | null> }
/** A sound put through its processors takes about this much longer than one only read. */
const MIX_WORK = 4;

/** How loud clips were found, by what was asked: shown at once the next time one is in hand. */
const found = new Map<string, number | null>();
const FOUND_MOST = 500;

/** How loud a clip is before its own volume, its fades left out: what is known of it, and asking Studio. `version`: of its file. */
export function loudnessOf(api: LoudnessApi, projectId: string, block: MeasuredClip, clip: FilmClip, version?: number): LoudnessAsk {
  const repair = audioRepairOf(clip);
  if (repair) block = { ...block, src: repair.src, stream: 1 };
  const want = measureOf(block, clip);
  const key = JSON.stringify([projectId, block.src, version ?? 0, block.stream ?? 1, want]);
  const { from, to } = measuredSpan(block);
  return {
    key,
    known: found.get(key),
    work: (to - from) * ('mix' in want ? MIX_WORK : 1),
    ask: async () => {
      const { lufs } = 'part' in want
        ? await api.loudness(projectId, block.src!, want.part.from, want.part.to, block.stream)
        /* as an address: the film's own sounds are given so */
        : await api.mixLoudness(projectId, [{ ...want.mix, src: block.src!.split('/').map(encodeURIComponent).join('/') }], want.duration);
      found.delete(key);
      found.set(key, lufs);
      if (found.size > FOUND_MOST) found.delete(found.keys().next().value!);
      return lufs;
    },
  };
}
