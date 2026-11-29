// @ts-check
/**
 * The film's videos as a render, a look or a still of it plays them (src/seekable.mjs makes their copies): which files
 * its video clips play, what of each, and which are graded by LUTs. Read from film.html at `film` (a path in `root`, as
 * a URL says it), or a timeline given whole.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { clipOutsideRanges, kindOf, lutsOf, readFilmFile, srcHref } from './film-doc.mjs';
import { fileOf } from 'openfilm/kernel/media-links';
import { gradeRange } from 'openfilm/kernel/seekable';

/**
 * The files of a film's video clips: film.html at `film` (a path in `root`, as a URL says it), as a render, a look or
 * a still of it plays them. `ungraded`: only those of clips not graded by LUTs (a graded one plays its graded copy).
 * @param {string} root @param {string} film @param {{ ungraded?: boolean, timeline?: string, renderRanges?: [number, number][] }} [options]
 */
export function filmVideos(root, film, { ungraded = false, timeline, renderRanges } = {}) {
  let doc;
  try { doc = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(film)), 'utf8')).doc; } catch { return []; }
  const files = new Set();
  for (const track of doc?.tracks ?? []) {
    if (renderRanges && track.hidden) continue;
    for (const clip of track.clips) {
      if (kindOf(clip) !== 'video' || (ungraded && lutsOf(clip).length) || (renderRanges && clip.disabled) || clipOutsideRanges(clip, renderRanges)) continue;
      try { files.add(fileOf(root, film, srcHref(clip.src))); } catch { /* a source out of the folder: not served either */ }
    }
  }
  return [...files];
}

/**
 * What the film's video clips play of each of their files, as filmVideos finds them (its clips that are on): the
 * source seconds of each clip (`#t=`), or null for a file a clip plays all of (no `#t=` end).
 * @param {string} root @param {string} film @param {{ timeline?: string, renderRanges?: [number, number][] }} [options]
 * @returns {Map<string, [number, number][] | null>}
 */
export function filmVideoParts(root, film, { timeline, renderRanges } = {}) {
  /** @type {Map<string, [number, number][] | null>} */
  const played = new Map();
  let doc;
  try { doc = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(film)), 'utf8')).doc; } catch { return played; }
  for (const track of doc?.tracks ?? []) {
    if (renderRanges && track.hidden) continue;
    for (const clip of track.clips) {
      if (kindOf(clip) !== 'video' || clip.disabled || clipOutsideRanges(clip, renderRanges)) continue;
      let file;
      try { file = fileOf(root, film, srcHref(clip.src)); } catch { continue; }
      const time = clip.time?.length === 2 && clip.time.every(Number.isFinite) ? /** @type {[number, number]} */ ([clip.time[0], clip.time[1]]) : null;
      const before = played.get(file);
      if (before === null) continue;
      played.set(file, time ? [...(before ?? []), time] : null);
    }
  }
  return played;
}

/**
 * The film's video clips graded by LUTs (lutsOf): film.html at `film` (a path in `root`, as a URL says it), each one's
 * file, LUT files and the part of the file it plays (gradeRange), once each.
 * @param {string} root @param {string} film @param {{ timeline?: string, renderRanges?: [number, number][] }} [options]
 * @returns {{ file: string, luts: string[], range: { from: number, to: number } | null }[]}
 */
export function filmGrades(root, film, { timeline, renderRanges } = {}) {
  let doc;
  try { doc = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(film)), 'utf8')).doc; } catch { return []; }
  const grades = new Map();
  for (const track of doc?.tracks ?? []) {
    if (renderRanges && track.hidden) continue;
    for (const clip of track.clips) {
      const luts = lutsOf(clip);
      if (!luts.length || (renderRanges && clip.disabled) || clipOutsideRanges(clip, renderRanges)) continue;
      try {
        const range = gradeRange(clip.time);
        const grade = { file: fileOf(root, film, srcHref(clip.src)), luts: luts.map((lut) => fileOf(root, film, srcHref(lut))), range };
        grades.set([grade.file, range ? `${range.from}-${range.to}` : '', ...grade.luts].join('\0'), grade);
      } catch { /* a source or a LUT out of the folder: not served either */ }
    }
  }
  return [...grades.values()];
}
