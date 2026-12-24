/** All times are timeline milliseconds except speech (source milliseconds) and film.html keys (source seconds). */
export type SoundRole = 'voice' | 'music' | 'other';
export type Key = readonly [number, number, ('ease-in' | 'ease-out' | 'ease-in-out')?];
type Span = readonly [number, number];

export interface PlanClip {
  id: string;
  role: SoundRole;
  startMs: number;
  endMs: number;
  inMs?: number;
  speed?: number;
  reverse?: boolean;
  muted?: boolean;
  locked?: boolean;
  volume?: number;
  keys?: readonly Key[] | null;
  speech?: readonly Span[];
  /** Active RMS and peak of the source, before the clip's gain, in dBFS. */
  activeDb?: number | null;
  peakDb?: number | null;
}

export interface PlanOptions {
  match?: boolean;
  targetDb?: number;
  /** Positive reduction in dB. Zero leaves music alone. */
  duckDb?: number;
  releaseMs?: number;
  range?: Span;
}

export interface SoundChange {
  id: string;
  kind: 'match' | 'duck';
  /** Signed change relative to the clip as heard. */
  db: number;
  /** Write just this property. Keys multiply the clip's existing volume. */
  volume?: number;
  keys?: Key[];
}

export interface SoundPlan {
  changes: SoundChange[];
  previewMs: number | null;
  protectedIds: string[];
}

const ATTACK_MS = 180;
const MAX_SPANS = 1000 / 4; // attack, two ends of the phrase, release
const gain = (db: number) => 10 ** (db / 20);
const dbOf = (factor: number) => 20 * Math.log10(factor);
const level = (factor: number) => Math.round(factor * 1e4) / 1e4;
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));

function windowOf(c: PlanClip, range: Span): Span | null {
  const volume = c.volume ?? 1, speed = c.speed ?? 1, offset = c.inMs ?? 0;
  if (c.muted || volume <= 0 || speed <= 0 || offset < 0 || c.startMs < 0 ||
      ![volume, speed, offset, c.startMs, c.endMs].every(Number.isFinite)) return null;
  const from = Math.max(c.startMs, range[0]), to = Math.min(c.endMs, range[1]);
  return from < to ? [from, to] : null;
}

/** A hand-muted sentence must not cue a dip on another track. Between two volume points
 * the line is audible if either end is above zero. The first and last levels extend outward. */
function audibleSpeech(c: PlanClip): readonly Span[] {
  const words = c.speech ?? [], keys = c.keys;
  if (!keys?.some(k => k[1] === 0)) return words;
  const open: Span[] = [];
  for (let i = 0; i < keys.length; i++) {
    if (!keys[i][1]) continue;
    const a = (keys[i - 1]?.[0] ?? 0) * 1000, b = (keys[i + 1]?.[0] ?? Infinity) * 1000;
    const prev = open.at(-1);
    if (prev && prev[1] >= a) open[open.length - 1] = [prev[0], b];
    else open.push([a, b]);
  }
  const heard: Span[] = [];
  let i = 0;
  for (const [a, b] of [...words].sort((x, y) => x[0] - y[0])) {
    while (i < open.length && open[i][1] <= a) i++;
    for (let j = i; j < open.length && open[j][0] < b; j++) {
      heard.push([Math.max(a, open[j][0]), Math.min(b, open[j][1])]);
    }
  }
  return heard;
}

/** A word remains attached to the same samples through a trim, speed change or reversal. */
function phrases(c: PlanClip, [from, to]: Span): Span[] {
  const time = (source: number) => {
    const local = (source - (c.inMs ?? 0)) / (c.speed ?? 1);
    return c.reverse ? c.endMs - local : c.startMs + local;
  };
  const spans: Span[] = [];
  for (const [a, b] of audibleSpeech(c)) {
    if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) continue;
    const start = Math.max(from, time(c.reverse ? b : a)), end = Math.min(to, time(c.reverse ? a : b));
    if (start < end) spans.push([start, end]);
  }
  return spans.sort((a, b) => a[0] - b[0]);
}

/** Keep the bed down through breaths. On long programmes spend the film's point budget on the longest gaps. */
function duckSpans(words: Span[], releaseMs: number): Span[] {
  const joined: Span[] = [];
  for (const [a, b] of words.sort((x, y) => x[0] - y[0])) {
    const prev = joined.at(-1);
    if (prev && a - prev[1] < Math.max(800, releaseMs + ATTACK_MS + 150)) {
      joined[joined.length - 1] = [prev[0], Math.max(prev[1], b)];
    } else joined.push([a, b]);
  }
  if (joined.length <= MAX_SPANS) return joined;
  const gaps = joined.slice(1).map(([a], i) => ({ i, duration: a - joined[i][1] }));
  const keep = new Set(gaps.sort((a, b) => b.duration - a.duration).slice(0, MAX_SPANS - 1).map(g => g.i));
  const result: Span[] = [];
  let start = joined[0][0];
  for (let i = 0; i < joined.length; i++) {
    if (keep.has(i) || i === joined.length - 1) {
      result.push([start, joined[i][1]]);
      if (i + 1 < joined.length) start = joined[i + 1][0];
    }
  }
  return result;
}

/** A partial selection must meet the unchanged gain on both sides, even in the middle of a sentence.
 * Film stores source times to one millisecond. Round the selection edges inward and coalesce coincident points. */
function envelope(c: PlanClip, [from, to]: Span, spans: Span[], factor: number, releaseMs: number): Key[] {
  const source = (ms: number) => (c.inMs ?? 0) + (c.reverse ? c.endMs - ms : ms - c.startMs) * (c.speed ?? 1);
  const lo = Math.ceil(source(c.reverse ? to : from)), hi = Math.floor(source(c.reverse ? from : to));
  if (hi <= lo) return [];
  const points = new Map<number, number>();
  const add = (ms: number, v: number) => points.set(clamp(Math.round(source(ms)), lo, hi), v);
  for (const [start, end] of spans) {
    const edge = Math.min(45, (end - start) / 3);
    const a = Math.max(start, from > c.startMs ? from + edge : from);
    const b = Math.min(end, to < c.endMs ? to - edge : to);
    if (a > from) add(Math.max(from, a - ATTACK_MS), 1);
    add(a, factor);
    add(b, factor);
    if (b < to) add(Math.min(to, b + releaseMs), 1);
  }
  // A ramp shorter than one source millisecond can round onto its boundary.
  if (from > c.startMs && points.has(c.reverse ? hi : lo)) add(from, 1);
  if (to < c.endMs && points.has(c.reverse ? lo : hi)) add(to, 1);
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  if (!sorted.some(([, v]) => v !== 1)) return [];
  // Removing only interior points of a flat stretch keeps both ends of the plateau editable.
  const flat = sorted.filter(([, v], i) => sorted[i - 1]?.[1] !== v || sorted[i + 1]?.[1] !== v);
  return flat.map(([ms, v], i) => i + 1 < flat.length && flat[i + 1][1] !== v
    ? [ms / 1000, v, 'ease-in-out'] : [ms / 1000, v]);
}

function match(c: PlanClip, span: Span, target: number): SoundChange | null {
  if (c.activeDb == null || !Number.isFinite(c.activeDb) || c.activeDb <= -80) return null;
  const before = c.volume ?? 1;
  // Work from the raw measurement on every pass. Without a peak reading, never turn up.
  const ceiling = c.peakDb != null && Number.isFinite(c.peakDb) ? gain(-1 - c.peakDb) : before;
  const wanted = gain(Math.min(9, target - c.activeDb));
  const volume = Math.min(Math.round(wanted * 1000), Math.floor(ceiling * 1000)) / 1000;
  if (!(volume > 0) || Math.abs(dbOf(volume / before)) < 0.25) return null;
  const db = dbOf(volume / before);
  if (span[0] === c.startMs && span[1] === c.endMs) return { id: c.id, kind: 'match', db, volume };
  const keys = envelope(c, span, [span], level(volume / before), 45);
  return keys.length ? { id: c.id, kind: 'match', db, keys } : null;
}

/** Locked and hand-keyed clips can still be heard in the mix. Their dialogue can cue a different track. */
export function planSound(clips: readonly PlanClip[], options: PlanOptions = {}): SoundPlan {
  const range = options.range ?? [0, Infinity];
  const result: SoundPlan = { changes: [], previewMs: null, protectedIds: [] };
  const voices: { clip: PlanClip; words: Span[] }[] = [];
  const music: { clip: PlanClip; span: Span }[] = [];
  let strongest = -Infinity;
  const audition = (time: number, score: number) => {
    const start = Math.max(0, Math.ceil(range[0]), Math.round(time - 800));
    if (score > strongest || (score === strongest && start < (result.previewMs ?? Infinity))) {
      result.previewMs = start;
      strongest = score;
    }
  };

  for (const clip of clips) {
    const span = windowOf(clip, range);
    if (!span || clip.role === 'other') continue;
    const protect = clip.locked || !!clip.keys?.length;
    if (protect) result.protectedIds.push(clip.id);
    if (clip.role === 'music') {
      if (!protect) music.push({ clip, span });
      continue;
    }
    const words = phrases(clip, span);
    if (!words.length) continue;
    voices.push({ clip, words });
    if (protect || options.match === false) continue;
    const change = match(clip, span, options.targetDb ?? -20);
    if (!change) continue;
    result.changes.push(change);
    audition(words[0][0], Math.abs(change.db));
  }

  const duck = clamp(options.duckDb ?? 10, 0, 30);
  const release = clamp(options.releaseMs ?? 650, 150, 1500);
  const factor = level(gain(-duck));
  if (!(factor < 1) || !Number.isFinite(release)) return result;
  // Prefer an actual music conflict to a clip gain change, even on a very quiet bed.
  strongest = -Infinity;
  for (const { clip, span } of music) {
    const overlaps: Span[] = [];
    let priority = -Infinity, at = 0;
    for (const { clip: voice, words } of voices) {
      if (voice.endMs <= span[0] || voice.startMs >= span[1]) continue;
      // Prefer the loudest bed relative to the uncorrected dialogue, with ties going to the earlier phrase.
      const relative = (clip.activeDb ?? -20) - (voice.activeDb ?? -20) + dbOf((clip.volume ?? 1) / (voice.volume ?? 1));
      const score = Number.isFinite(relative) ? relative : 0;
      for (const [a, b] of words) {
        const start = Math.max(a, span[0]), end = Math.min(b, span[1]);
        if (start >= end) continue;
        overlaps.push([start, end]);
        if (score > priority || (score === priority && start < at)) { priority = score; at = start; }
      }
    }
    if (!overlaps.length) continue;
    const keys = envelope(clip, span, duckSpans(overlaps, release), factor, release);
    if (!keys.length) continue;
    result.changes.push({ id: clip.id, kind: 'duck', db: -duck, keys });
    audition(at, priority);
  }
  return result;
}
