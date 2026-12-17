/**
 * A file's several sounds. A recording may hold more than one, kept apart (OBS's tracks: the microphone on one, the
 * computer's sound on another). A video's own sound is its file's first, and a video put on the timeline is one clip
 * that plays it, whatever else its file holds. The others come in when asked for, from the video's menu
 * (`missingStreams`, timeline-edit planAddStreams): each a sound clip of its own, `<audio src="rec.mp4#track=2">` in
 * film.html, on a sound track under the picture and linked to it (`data-link`), as Final Cut shows each of a clip's
 * audio components. They move, trim, split and delete together; each is muted, turned up or down, faded and cut on its
 * own. Pure: `node --test` runs clip-streams.test.ts.
 */
import type { Clip } from './records.ts';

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
