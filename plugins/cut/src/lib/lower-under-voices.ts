import { VOLUME_KEYS_MAX } from '@openfilm/film/page';
import { dbToVolume } from './loudness.ts';
import { keyMs, keySec, type KeyedClip, type VolumeKeys } from './clip-volume.ts';

/**
 * Music lowered while someone speaks: volume points on the music's clip, found from the waveforms Studio already has.
 * They are the points a person sets by hand (clip-volume), so they can be dragged, copied and exported like any other.
 *
 * Pure: use-editor-tools reads the waveforms and writes the points.
 */

/** How far the music goes down under a voice, in dB. */
export const LOWER_BY = [
  { id: 'light', db: -6 },
  { id: 'medium', db: -12 },
  { id: 'strong', db: -18 },
] as const;

/** From and to, ms. */
export type Span = readonly [number, number];

/** The music is down when the first word starts, and comes back slower, a moment after the last. */
const DOWN_MS = 250, HOLD_MS = 200, BACK_MS = 600;
/** A pause shorter than this keeps the music down: coming back for less is heard as pumping. */
const PAUSE_MS = 1500;
/** A knock or a click is shorter than this, any word longer. */
const WORD_MS = 120;
/** Quieter than this is never speech, however quiet the rest of the file is. */
const FLOOR = 0.015;
/** How loud a file speaks is told from its loudest second: a line in a long clip is as loud as one in a short clip. */
const LOUDEST_MS = 1000;
/** The room is as loud as the quietest tenth of what is played; a word is well over it (about 8 dB). */
const OVER_ROOM = 2.5;

/** Spans in order, those less than `gap` apart made one. */
function joined(spans: readonly Span[], gap: number): Span[] {
  const out: [number, number][] = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && from - last[1] < gap) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/**
 * Where a file is heard speaking between two moments of it (ms of the file). How loud its speech is, and its room, set
 * the level that counts: a voice recorded low is found, and the room behind one is not, however little is said in it.
 */
export function speechSpans(peaks: readonly number[], peakMs: number, fromMs: number, toMs: number): Span[] {
  if (!(peakMs > 0) || !(toMs > fromMs)) return [];
  const first = Math.max(0, Math.floor(fromMs / peakMs)), end = Math.min(peaks.length, Math.ceil(toMs / peakMs));
  const played = peaks.slice(first, end).sort((a, b) => a - b);
  const heard = played.filter((p) => p > FLOOR);
  if (!heard.length) return [];
  const loud = heard[heard.length - 1 - Math.min(Math.floor(heard.length * 0.1), Math.round(LOUDEST_MS / peakMs))]!;
  const room = played[Math.floor(played.length * 0.1)]!;
  const level = Math.max(FLOOR, loud * 0.12, room * OVER_ROOM);
  const spans: Span[] = [];
  for (let i = first; i < end; i += 1) {
    if (peaks[i]! > level) spans.push([Math.max(fromMs, i * peakMs), Math.min(toMs, (i + 1) * peakMs)]);
  }
  /* the short dips between syllables are part of a word */
  return joined(spans, 150).filter(([from, to]) => to - from >= WORD_MS);
}

/** Spans of a clip's file as the film plays them, ms of the film. */
export function onFilm(clip: KeyedClip, spans: readonly Span[]): Span[] {
  return spans.map(([from, to]) => {
    const a = clip.startMs + keyMs(clip, from / 1000), b = clip.startMs + keyMs(clip, to / 1000);
    return a < b ? [a, b] : [b, a];
  });
}

/**
 * The points that lower `music` by `db` while `speech` (ms of the film) is heard, `level` the rest of the time; null
 * when nobody speaks over it. Points can lie outside the part the clip plays, so it still fits when it is made longer.
 * A clip with more pauses than it can have points for comes back only in the longer ones.
 */
export function loweredKeys(music: KeyedClip, speech: readonly Span[], db: number, level = 1): { keys: [number, number][]; places: number } | null {
  const over = speech.filter(([from, to]) => to > music.startMs && from < music.endMs);
  if (!over.length) return null;
  const low = Math.round(level * dbToVolume(db) * 1e4) / 1e4;
  for (let pause = PAUSE_MS; ; pause *= 1.5) {
    const places = joined(over, pause);
    if (places.length * 4 > VOLUME_KEYS_MAX) continue;
    const at = new Map<number, number>();
    for (const [from, to] of places) {
      for (const [ms, v] of [[from - DOWN_MS, level], [from, low], [to + HOLD_MS, low], [to + HOLD_MS + BACK_MS, level]] as const) {
        const s = keySec(music, ms - music.startMs);
        /* before the file's first second there is nothing: the point after it holds from the start */
        if (s >= 0) at.set(s, v);
      }
    }
    return { keys: [...at].sort((a, b) => a[0] - b[0]), places: places.length };
  }
}

/** The level a clip's points keep it at when it is not lowered: their highest (1 without any). */
export const restLevel = (keys: VolumeKeys | null | undefined): number => (keys?.length ? Math.max(...keys.map((k) => k[1])) : 1);
