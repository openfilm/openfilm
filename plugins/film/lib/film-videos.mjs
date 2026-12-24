// @ts-check
/**
 * The film's videos as a render, a look or a still of it plays them (src/seekable.mjs makes their copies): which files
 * its video clips play, what of each, and which are graded by LUTs. Read from film.html at `film` (a path in `root`, as
 * a URL says it), or a timeline given whole.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { clipOutsideRanges, clipSpan, clipSpeed, kindOf, readFilmFile, sourceAt, srcHref, treatOf } from './film-doc.mjs';
import { copyLutsOf } from './color-motion.mjs';
import { fileOf } from 'openfilm/kernel/media-links';
import { gradeRange } from 'openfilm/kernel/seekable';

// One synchronous scan, one link resolution for each distinct asset. Never
// retain the resolution across requests, where a link may have changed.
/** @param {string} root @param {string} film */
export function resolveClips(root, film) {
  /** @type {Map<string, string>} */
  const files = new Map();
  return (/** @type {string} */ src) => {
    const href = srcHref(src);
    const file = files.get(href) ?? fileOf(root, film, href);
    files.set(href, file);
    return file;
  };
}

/**
 * The files of a film's video clips: film.html at `film` (a path in `root`, as a URL says it), as a render, a look or
 * a still of it plays them. `ungraded`: only those of clips not graded by LUTs (a graded one plays its graded copy).
 * @param {string} root @param {string} film @param {{ ungraded?: boolean, timeline?: string, renderRanges?: [number, number][] }} [options]
 */
export function filmVideos(root, film, { ungraded = false, timeline, renderRanges } = {}) {
  let doc;
  try { doc = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(film)), 'utf8')).doc; } catch { return []; }
  const files = new Set();
  const resolveClip = resolveClips(root, film);
  for (const track of doc?.tracks ?? []) {
    if (renderRanges && track.hidden) continue;
    for (const clip of track.clips) {
      if (kindOf(clip) !== 'video' || (ungraded && (copyLutsOf(clip, doc?.keyframes).length || treatOf(clip))) || (renderRanges && clip.disabled) || clipOutsideRanges(clip, renderRanges)) continue;
      try { files.add(resolveClip(clip.src)); } catch { /* a source out of the folder: not served either */ }
    }
  }
  return [...files];
}

/**
 * What the film's video clips play of each of their files, as filmVideos finds them (its clips that are on): the
 * source seconds needed by the selection, or null when a required source span has no known end.
 * @param {string} root @param {string} film @param {{ timeline?: string, renderRanges?: [number, number][], firstUse?: Map<string, number> }} [options]
 * @returns {Map<string, [number, number][] | null>}
 */
export function filmVideoParts(root, film, { timeline, renderRanges, firstUse } = {}) {
  /** @type {Map<string, [number, number][] | null>} */
  const played = new Map();
  const resolveClip = resolveClips(root, film);
  let doc;
  try { doc = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(film)), 'utf8')).doc; } catch { return played; }
  for (const track of doc?.tracks ?? []) {
    if (renderRanges && track.hidden) continue;
    for (const clip of track.clips) {
      if (kindOf(clip) !== 'video' || clip.disabled || clipOutsideRanges(clip, renderRanges)) continue;
      let file;
      try { file = resolveClip(clip.src); } catch { continue; }
      if (firstUse) firstUse.set(file, Math.min(clip.at ?? 0, firstUse.get(file) ?? Infinity));
      let time = clip.time?.length === 2 && clip.time.every(Number.isFinite) ? /** @type {[number, number]} */ ([clip.time[0], clip.time[1]]) : null;
      const before = played.get(file);
      if (before === null) continue;
      // An ordinary forward selection bounds the source even when the clip has no out point.
      // Intersect with the selection here. The proxy planner clamps the result to the actual file duration.
      if (process.platform === 'darwin' && renderRanges?.length && !clip.reverse && clipSpeed(clip) === 1
          && (clip.time?.length ?? 0) < 2 && renderRanges.every(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)) {
        time = [clip.time?.[0] ?? 0, Infinity];
      }
      if (!time) { played.set(file, null); continue; }
      // The array belongs to this scan. Append repeated cuts without copying all earlier intervals.
      const parts = before ?? [];
      // On Mac, map selected timeline intervals through the same trim, rate, speed curve and reverse clock as playback.
      // The proxy planner pads and joins these source intervals after all uses of the file are collected.
      if (process.platform === 'darwin' && renderRanges?.length && (clip.reverse || clip.speedCurve || clipSpeed(clip) !== 1)
          && time[0] >= 0 && time[1] > time[0]) {
        const at = clip.at ?? 0;
        const span = clipSpan(clip, undefined);
        for (const [start, end] of renderRanges) {
          const first = Math.max(0, start - at);
          const last = Math.min(span.length, end - at);
          if (last <= first) continue;
          const a = sourceAt(span, first, clip);
          const b = sourceAt(span, last, clip);
          parts.push([Math.min(a, b), Math.min(span.to, Math.max(a, b))]);
        }
      } else if (renderRanges?.length && !clip.reverse && !clip.speedCurve && clipSpeed(clip) === 1) {
        const at = clip.at ?? 0;
        for (const [start, end] of renderRanges) {
          const from = Math.max(time[0], time[0] + (start - at));
          const to = Math.min(time[1], time[0] + (end - at));
          if (to > from) parts.push([from, to]);
        }
      } else parts.push(time);
      played.set(file, parts);
    }
  }
  return played;
}

/**
 * The film's video clips graded by LUTs (copyLutsOf) or treated (treatOf: steadied, its noise out…): film.html at `film` (a
 * path in `root`, as a URL says it), each one's file, LUT files, treatment and the part of the file it plays
 * (gradeRange), once each.
 * @param {string} root @param {string} film @param {{ timeline?: string, renderRanges?: [number, number][] }} [options]
 * @returns {{ file: string, luts: string[], range: { from: number, to: number } | null, wanted?: { from: number, to: number } | null, treat: ReturnType<typeof treatOf> }[]}
 */
export function filmGrades(root, film, { timeline, renderRanges } = {}) {
  let doc, selected = false;
  try {
    const parsed = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(film)), 'utf8'));
    doc = parsed.doc;
    // Nested pages can ask the same grade endpoint at another source time.
    // Only the frozen, media-only edit enumerates all users of its grades.
    selected = !!timeline && !!renderRanges?.length && !parsed.problems.length && mediaTracks(doc);
  } catch { return []; }
  const grades = new Map();
  const resolveClip = resolveClips(root, film);
  for (const track of doc?.tracks ?? []) {
    if (renderRanges && track.hidden) continue;
    for (const clip of track.clips) {
      const luts = copyLutsOf(clip, doc?.keyframes), treat = treatOf(clip);
      if ((!luts.length && !treat) || (renderRanges && clip.disabled) || clipOutsideRanges(clip, renderRanges)) continue;
      try {
        const range = gradeRange(clip.time);
        const file = resolveClip(clip.src), tables = luts.map(resolveClip);
        const key = [file, range ? `${range.from}-${range.to}` : '', treat ? JSON.stringify(treat) : '', ...tables].join('\0');
        const grade = grades.get(key) ?? { file, luts: tables, range, treat };
        // One request key may be used on several tracks at different times.
        // Union every selected use. A treated picture needs those round it (a camera's
        // motion), and an open-ended reverse has no known source origin yet.
        if (selected && renderRanges && !treat && grade.wanted !== null) {
          const at = clip.at ?? 0;
          const span = clip.time?.length === 2 ? clipSpan(clip, undefined) : null;
          const source = (/** @type {number} */ t) => span
            ? sourceAt(span, Math.min(span.length, Math.max(0, t - at)), clip)
            : (clip.time?.[0] ?? 0) + Math.max(0, t - at) * clipSpeed(clip);
          let lo = grade.wanted?.from ?? Infinity, hi = grade.wanted?.to ?? -Infinity;
          for (const [a,b] of renderRanges) {
            if (b <= at || (span && a >= at + span.length)) continue;
            const x = source(a), y = source(b);
            lo = Math.min(lo, x, y);
            hi = Math.max(hi, x, y);
          }
          grade.wanted = (clip.reverse && !span) || !(hi > lo) ? null : { from: lo, to: hi };
        }
        grades.set(key, grade);
      } catch { /* a source or a LUT out of the folder: not served either */ }
    }
  }
  return [...grades.values()];
}

/**
 * Only a frozen timeline without any pages can skip the separate playback copy
 * for page requests. An unresolved project can still request a different source time.
 * @param {string | undefined} timeline
 */
export function mediaOnlyTimeline(timeline) {
  if (!timeline) return false;
  try {
    const { doc, problems } = readFilmFile(timeline);
    return !problems.length && mediaTracks(doc);
  } catch { return false; }
}

/** @param {ReturnType<typeof readFilmFile>['doc']} doc */
function mediaTracks(doc) {
  return !!doc && doc.tracks.every((track) =>
    track.clips.every((clip) => ['video', 'sound', 'still'].includes(kindOf(clip) ?? '')));
}

/**
 * At a hard cut under a page, the browser has already drawn the overlay onto the footage.
 * An inter frame can carry the previous shot's soft edges several frames into the next one.
 * Use only explicit, on-frame video boundaries with a page visible on both sides.
 * @param {string} root @param {string} film @param {string | undefined} timeline @param {number} fps
 * @returns {number[]}
 */
export function pageCutFrames(root, film, timeline, fps) {
  let doc;
  try { doc = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(film)), 'utf8')).doc; } catch { return []; }
  /** @type {[number, number][]} */
  const pages = [];
  const cuts = new Set();
  for (const track of doc?.tracks ?? []) {
    if (track.hidden) continue;
    const ends = new Set(), starts = [];
    for (const clip of track.clips) {
      if (clip.disabled || clip.time?.length !== 2) continue;
      const kind = kindOf(clip);
      if (kind !== 'video' && kind !== 'page') continue;
      const at = (clip.at ?? 0) * fps;
      let end;
      try { end = at + clipSpan(clip, undefined).length * fps; } catch { continue; }
      if (kind === 'page') pages.push([at, end]);
      else {
        if (Math.abs(at - Math.round(at)) < 1e-6) starts.push(Math.round(at));
        if (Math.abs(end - Math.round(end)) < 1e-6) ends.add(Math.round(end));
      }
    }
    for (const at of starts) if (ends.has(at)) cuts.add(at);
  }
  if (!pages.length || !cuts.size) return [];
  pages.sort((a, b) => a[0] - b[0]);
  let i = 0, until = 0, previous = -Infinity;
  const resets = [];
  for (const at of [...cuts].sort((a, b) => a - b)) {
    while (i < pages.length && pages[i][0] <= at - 1) until = Math.max(until, pages[i++][1]);
    // Limit extra key frames on rapid montages.
    if (until > at + 1e-6 && at - previous >= fps) {
      resets.push(at);
      previous = at;
    }
  }
  return resets;
}
