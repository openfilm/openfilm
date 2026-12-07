/**
 * A clip's voice changed (换音色, as CapCut calls it): the sound the clip plays spoken in another voice, its words,
 * pace, pauses and feeling kept (`openfilm media get sts`, speech to speech), then put in the clip's place. The new sound
 * is as long as the part of its file the clip plays, to the sample, so nothing on the timeline moves and its words
 * stay where they were: a sound clip plays the new file from its start; a video's own sound is taken off it onto a
 * sound track, linked to it, as Detach audio takes it off, and that sound is the new file. One edit, one step to undo;
 * the original file stays in the project.
 *
 * Pure: ChangeVoiceDialog asks for the sound and ProjectView writes the edit.
 */
import { planDetachAudio, type Clip, type EditModel, type Op, type TimelineBlock } from '@openfilm/film/page';
import type { ProvidersState } from 'openfilm/studio';
import { measuredSpan } from './loudness.ts';

/** The longest part a voice is changed in at once (s), as `get sts` takes it, and the shortest. */
export const VOICE_CHANGE_MOST_S = 20 * 60;
const VOICE_CHANGE_LEAST_S = 0.3;

/** A clip whose sound can be changed: a sound clip, or a video with a sound of its own heard; not played backwards. */
export function canChangeVoice(b: TimelineBlock): boolean {
  if (!b.clipId || !b.loc || !b.src || b.reverse) return false;
  const sound = b.kind === 'voice' || b.kind === 'sfx' || b.kind === 'music';
  if (!sound && !(b.kind === 'video' && b.ownAudio && !b.silent)) return false;
  const { from, to } = measuredSpan(b);
  return to - from >= VOICE_CHANGE_LEAST_S;
}

/** Whether the part a clip plays is longer than a voice is changed in at once. */
export function tooLongToChange(b: Pick<TimelineBlock, 'inMs' | 'speed' | 'startMs' | 'endMs'>): boolean {
  const { from, to } = measuredSpan(b);
  return to - from > VOICE_CHANGE_MOST_S;
}

/**
 * How a voice is changed now: with the person's own key for a service that changes voices (ElevenLabs), else with
 * their OpenFilm credits when OpenFilm's service offers it. `maker`: whose voices it speaks in (the service's id). Null:
 * neither is there.
 */
export function voiceChangeWay(state: Pick<ProvidersState, 'providers'> | null): { via: string; model: string; maker: string } | null {
  if (!state) return null;
  const own = state.providers.find((p) => p.id !== 'openfilm' && p.source && p.verbs.includes('sts') && p.models.sts?.length);
  if (own) return { via: own.id, model: own.models.sts![0]!.id, maker: own.id };
  const credits = state.providers.find((p) => p.id === 'openfilm' && p.source && p.models.sts?.length);
  const model = credits?.models.sts?.[0]?.id;
  return model ? { via: 'openfilm', model, maker: model.slice(0, model.indexOf('/')) } : null;
}

/**
 * A name for the new sound (get's `--out`): the file's own and the voice's, then a short mark of what was changed (the
 * file, the part, the voice and who changes it), so another part or another voice never takes an earlier one's file,
 * and the same asked again is the same file. Only what a name may hold on every system, and no dot (an ending).
 */
export function voiceChangeName(src: string, voiceName: string, what: string): string {
  let h = 2166136261;
  for (let i = 0; i < what.length; i++) h = Math.imul(h ^ what.charCodeAt(i), 16777619);
  const own = src.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
  const name = `${own} ${voiceName}`.replace(/[\\/:*?"<>|.\u0000-\u001f#%]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90).trim();
  return `${name || 'voice'} ${(h >>> 0).toString(36)}`;
}

/** What `get sts` is asked for a clip, as the command line gives it (strings): the part of its file it plays. */
export function voiceChangeArgs(b: TimelineBlock, voice: string, out: string): Record<string, string> {
  const { from, to } = measuredSpan(b);
  const seconds = (n: number) => String(Math.round(n * 1000) / 1000);
  return { src: b.src!, from: seconds(from), to: seconds(to), ...(b.stream && b.stream > 1 ? { track: String(b.stream) } : {}), voice, out };
}

/** How long the part a clip plays is, in its file's seconds (what the new sound plays of itself). */
export function voiceChangeSeconds(b: Pick<TimelineBlock, 'inMs' | 'speed' | 'startMs' | 'endMs'>): number {
  const { from, to } = measuredSpan(b);
  return Math.round((to - from) * 1000) / 1000;
}

/**
 * The new sound in the clip's place (`seconds`: how long the part was, voiceChangeSeconds): a sound clip plays it
 * from its start for as long; a video's own sound is taken off it, linked to it (planDetachAudio), and that sound is
 * the new file. Its place, speed, volume, fades and links stay.
 */
export function voiceChangeOps(model: EditModel, clip: Clip, video: boolean, made: { src: string; seconds: number }): Op[] {
  const time: [number, number] = [0, made.seconds];
  if (!video) {
    return [{ op: 'props', edits: [
      { clip: clip.id, prop: 'src', value: made.src },
      { clip: clip.id, prop: 'time', value: time },
      /* a sound file of its own now: not a video's sound, nor another of its file's */
      { clip: clip.id, prop: 'sound', value: null },
      { clip: clip.id, prop: 'stream', value: null },
    ] }];
  }
  return planDetachAudio(model, [clip]).map((op) => {
    if (op.op !== 'insert' || !op.clip) return op;
    const { sound: _sound, stream: _stream, ...rest } = op.clip;
    return { ...op, clip: { ...rest, src: made.src, time } };
  });
}
