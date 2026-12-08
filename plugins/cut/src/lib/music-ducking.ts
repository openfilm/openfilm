import type { Clip, Film, Op } from '@openfilm/film/page';
import { clipFade, soundRole } from '@openfilm/film/page';

export const DUCK_LEVELS = [6, 10, 14] as const;
export type DuckLevel = typeof DUCK_LEVELS[number];
const ATTACK = 180, RELEASE = 250, MAX_WINDOWS = 48;
const LOCAL_AUDIO = /^assets\/(?:[^/]+\/)*[^/]+\.(?:wav|mp3|m4a|aac|flac|ogg)$/i;
const NARRATION = /^assets\/(?:[^/]+\/)*(?:vo|voice|voices|voiceover|voice-over|narration)\//i;
type Span = { start: number; end: number };
type Segment = Span & { gain: number; in: number; out: number };
type Window = { start: number; speechStart: number; speechEnd: number; end: number };

const milli = (n: number) => Math.round(n * 1000);
const localAudio = (path: string) => LOCAL_AUDIO.test(path) && !/[?#\\]/.test(path) && !path.split('/').some(p => p === '.' || p === '..');
const spanOf = (clip: Clip): (Span & { in: number }) | null => {
  const speed = clip.speed ?? 1;
  const at = clip.at ?? 0;
  const t = clip.time;
  if (clip.reverse || clip.stream != null || speed !== 1 || !Number.isFinite(at) || at < 0 || t?.length !== 2 || !t.every(Number.isFinite) || t[0] < 0) return null;
  const start = milli(at), length = milli(t[1]) - milli(t[0]);
  if (!Number.isSafeInteger(start + length) || length < 1 || Math.abs(at * 1000 - start) > 0.001 ||
      t.some(s => Math.abs(s * 1000 - milli(s)) > 0.001)) return null;
  return { start, end: start + length, in: milli(t[0]) };
};

/** One native, undoable edit. Crossfades use two aligned copies of the same recording,
 * so their complementary linear ramps interpolate gain without a cut or a second beat. */
export function planMusicDucking(film: Film, id: string, attenuation: DuckLevel) {
  if (!DUCK_LEVELS.includes(attenuation)) return null;
  const found = film.tracks.flatMap((row, track) => row.clips.filter(c => c.id === id).map(clip => ({ row, track, clip })));
  if (found.length !== 1) return null;
  const { row, track, clip } = found[0]!;
  const music = spanOf(clip);
  const base = clip.volume ?? 1;
  if (!music || row.hidden || row.muted || row.locked || row.captions || clip.disabled ||
      !localAudio(clip.src) || soundRole(clip.src) !== 'music' || !Number.isFinite(base) || base <= 0 ||
      clip.sound || clip.class || clip.style || Object.keys(clip.attrs ?? {}).length ||
      clip.overrides?.some(x => !x || typeof x !== 'object' || Object.keys(x).length !== 1 || !('fade' in x)) ||
      row.clips.some(c => c !== clip && c.src === clip.src && (!spanOf(c) || spanOf(c)!.start < music.end && spanOf(c)!.end > music.start))) return null;
  const fade = clipFade(clip) ?? [0, 0];
  const originalIn = milli(fade[0]), originalOut = milli(fade[1]);
  if (originalIn + originalOut >= music.end - music.start) return null;
  const speech = film.tracks.flatMap(row => row.hidden || row.muted || row.captions ? [] : row.clips.flatMap(c => {
    if (c.disabled || (c.volume ?? 1) <= 0 || !localAudio(c.src) || !NARRATION.test(c.src)) return [];
    const at = spanOf(c);
    if (!at || at.start >= music.end || at.end <= music.start) return [];
    return [{ start: Math.max(at.start, music.start), end: Math.min(at.end, music.end) }];
  })).sort((a, b) => a.start - b.start || a.end - b.end);
  const windows: Window[] = [];
  for (const voice of speech) {
    const start = Math.max(music.start, voice.start - ATTACK), end = Math.min(music.end, voice.end + RELEASE);
    const last = windows.at(-1);
    if (last && start <= last.end) {
      last.end = Math.max(end, last.end);
      last.speechEnd = Math.max(voice.end, last.speechEnd);
    } else {
      windows.push({ start, end, speechStart: voice.start, speechEnd: voice.end });
    }
    if (windows.length > MAX_WINDOWS) return null;
  }
  // A product of existing fades and a duck would no longer be a linear ramp. Leave that edit alone.
  if (!windows.length || (originalIn > 0 && windows[0]!.start < music.start + originalIn) ||
      (originalOut > 0 && windows.at(-1)!.end > music.end - originalOut)) return null;
  const lower = base * 10 ** (-attenuation / 20);
  const segments: Segment[] = [];
  let start = music.start, fadeIn = originalIn;
  for (const w of windows) {
    if (w.speechStart > start) segments.push({ start, end: w.speechStart, gain: base, in: fadeIn, out: w.speechStart - w.start });
    segments.push({ start: w.start, end: w.end, gain: lower, in: w.speechStart - w.start, out: w.end - w.speechEnd });
    start = w.speechEnd;
    fadeIn = w.end - w.speechEnd;
  }
  if (music.end > start) segments.push({ start, end: music.end, gain: base, in: fadeIn, out: originalOut });
  if (segments.some(s => s.in + s.out > s.end - s.start)) return null;
  const busy = new Set(film.tracks.flatMap(row => row.clips.map(c => c.id)));
  let index = 1;
  const parts = segments.map((s, i): Clip => {
    let next = clip.id;
    if (i) {
      do { next = `${clip.id}-bed-${index++}`; } while (busy.has(next));
      busy.add(next);
    }
    const trim = (t: number) => (music.in + t - music.start) / 1000;
    return { id: next, src: clip.src, ...(s.start ? { at: s.start / 1000 } : {}),
      ...(clip.speed == null ? {} : { speed: clip.speed }), time: [trim(s.start), trim(s.end)], volume: s.gain,
      ...(s.in || s.out ? { overrides: [{ fade: [s.in / 1000, s.out / 1000] }] } : {}) };
  });
  const first = parts[0]!;
  const ops: Op[] = [{ op: 'fields', clip: id, fields: { at: first.at, time: first.time, volume: first.volume, overrides: first.overrides } },
    ...parts.slice(1).map(part => ({ op: 'insert' as const, track, clip: part }))];
  return { windows, voiceCount: speech.length, parts, ops, attenuation };
}
