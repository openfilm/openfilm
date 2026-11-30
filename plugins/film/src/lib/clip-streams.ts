/**
 * A file's several sounds. A recording may hold more than one, kept apart (OBS's tracks: the microphone on one, the
 * computer's sound on another). A video's own sound is its file's first; each of the others is a sound clip of its own,
 * `<audio src="rec.mp4#track=2">` in film.html, on a sound track under the picture and linked to it (`data-link`):
 * as Premiere and Resolve put each stream of a clip on an audio track of its own, linked to the picture, and Final Cut
 * shows each of a clip's audio components. They move, trim, split and delete together; each is muted, turned up or
 * down, faded and cut on its own, and a one-sound video is as it always was.
 *
 * A video put on the timeline (dragged in, its "+", the source viewer's keys, files dropped from the computer) brings
 * its other sounds with it, in the same edit (`withStreams`). One already on it without them (put there before, or by
 * an agent) gets them from its menu (`missingStreams`, timeline-edit planAddStreams). Pure: `node --test` runs
 * clip-streams.test.ts.
 */
import type { Clip, Op } from './records.ts';
import { filmClipKind, filmSrcKind } from './film.ts';
import { freshLink, soundTrackFor, type EditClip, type EditModel, type EditTrack, type TrackDest } from './timeline-edit.ts';
import { trimEnds } from '../../lib/text-scan.mjs';

/** What probing a file told of its sounds (workspace-resources MediaFacts): how many, and its length. */
export type FileSounds = (src: string) => { sounds?: number | undefined; durationMs?: number | undefined } | undefined;

/** The numbers of a file's sounds after its first (film.html's #track=): none for a file of one sound or none. */
export function otherStreams(sounds: number | undefined): number[] {
  return sounds && sounds > 1 ? Array.from({ length: sounds - 1 }, (_, i) => i + 2) : [];
}

/** Which of its file's sounds a clip plays: 1, its first, without a `stream`. */
export const streamOf = (clip: { stream?: number | undefined }): number => (clip.stream && clip.stream > 1 ? clip.stream : 1);

/**
 * The sounds of a video's file after its first that have no clip linked to it (`data-link`): what its menu's "Add
 * its other sounds" puts in. A video not linked to anything has none of them.
 */
export function missingStreams(tracks: readonly { clips: readonly Clip[] }[], video: Clip, sounds: number | undefined): number[] {
  const others = otherStreams(sounds);
  if (!others.length) return [];
  const link = video.attrs?.['data-link'];
  const there = new Set(link ? tracks.flatMap((t) => t.clips.filter((c) => c.id !== video.id && c.src === video.src
    && c.sound && c.attrs?.['data-link'] === link).map(streamOf)) : []);
  return others.filter((n) => !there.has(n));
}

const isVideo = (clip: Partial<Clip> & { src?: unknown }): clip is Clip => typeof clip.src === 'string' && filmSrcKind(clip.src) === 'video' && !clip.sound;

/** A name for a link, from a file's: its name without folders or ending, as a clip's id is (`rec`). */
const stemOf = (src: string) => trimEnds(src.slice(src.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-'), (c) => c === '-') || 'clip';

/**
 * The ops of a placement (clips put in: `insert`, and what makes room for them) with each video's other sounds put in
 * too: every video inserted whose file holds more than one sound (`facts`) linked to a sound clip of each of the
 * others, at its seconds and speed, on a sound track with room for it over the video's time (under the video first,
 * else a new track under the sound tracks: timeline-edit soundTrackFor), after the rest of the ops. `added`: how many
 * sounds were put in. A video whose length is not known yet is left as it is.
 */
export function withStreams(model: EditModel, ops: readonly Op[], facts: FileSounds): { ops: Op[]; added: number } {
  let tracks: EditTrack[] = model.map((t) => ({ ...t, clips: [...t.clips] }));
  const links = new Set<string>();
  const out: Op[] = [];
  const streams: Op[] = [];
  let added = 0;
  /* the clips as the next placement sees them: on their track, or on one opened for them (those after it one down) */
  const put = (clip: EditClip, track: TrackDest | undefined, role: EditTrack['role']): number => {
    if (typeof track === 'number') {
      const there = tracks.find((t) => t.index === track);
      if (there) there.clips.push(clip);
      else tracks = [...tracks, { index: track, role, clips: [clip] }].sort((a, b) => a.index - b.index);
      return track;
    }
    const last = Math.max(-1, ...tracks.map((t) => t.index));
    /* no track named: the last of its kind (ops.mjs insert), else a new one at the end */
    const same = track == null ? [...tracks].reverse().find((t) => t.clips.length && t.role === role) : undefined;
    if (same) { same.clips.push(clip); return same.index; }
    const at = typeof track === 'object' && track ? Math.max(0, Math.min(last + 1, track.insert)) : last + 1;
    tracks = tracks.map((t) => (t.index >= at ? { ...t, index: t.index + 1 } : t));
    tracks.push({ index: at, role, clips: [clip] });
    tracks.sort((a, b) => a.index - b.index);
    return at;
  };
  for (const op of ops) {
    if (op.op !== 'insert' || !op.clip || op.from != null) { out.push(op); continue; }
    const clip = op.clip as Partial<Clip> & { src: string };
    const time = Array.isArray(clip.time) ? clip.time : null;
    const speed = typeof clip.speed === 'number' && clip.speed > 0 ? clip.speed : 1;
    const startMs = Math.round((op.at ?? clip.at ?? 0) * 1000);
    const told = facts(clip.src);
    const fromMs = (time?.[0] ?? 0) * 1000;
    const lengthMs = time?.length === 2 ? (time[1]! - time[0]!) * 1000 / speed
      : told?.durationMs != null ? (told.durationMs - fromMs) / speed : null;
    const video = isVideo(clip);
    const role: EditTrack['role'] = filmClipKind({ src: clip.src, ...(clip.sound ? { sound: true } : {}) });
    const others = video ? otherStreams(told?.sounds) : [];
    const placedMs = { startMs, endMs: startMs + Math.max(1, Math.round(lengthMs ?? 1)) };
    const at = put({ id: `~placed${out.length}`, ...placedMs, inMs: fromMs, speed, sourceMs: Infinity }, op.after != null ? undefined : op.track, role);
    if (!others.length || lengthMs == null || !(lengthMs > 0)) { out.push(op); continue; }
    const link = op.link ?? clip.attrs?.['data-link'] ?? freshLink(model, stemOf(clip.src), links);
    links.add(link);
    out.push({ ...op, link });
    for (const stream of others) {
      const track = soundTrackFor(tracks, placedMs, at);
      streams.push({
        op: 'insert',
        clip: { src: clip.src, sound: true, stream, ...(time ? { time } : {}), ...(speed !== 1 ? { speed } : {}) } as never,
        at: startMs / 1000,
        track,
        link,
      });
      put({ id: `~stream${streams.length}`, ...placedMs, inMs: fromMs, speed, sourceMs: Infinity, link }, track, 'audio');
      added += 1;
    }
  }
  return { ops: [...out, ...streams], added };
}
