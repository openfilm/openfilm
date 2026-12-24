// @ts-check
/** Read the verified copy before downloading the media. Only the new project is ever rewritten. */
import { readFile, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { FILM_FILE, filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { probe } from './community-playback.mjs';

/** @param {string} src */
export function portableSource(src) {
  if (!src || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(src) || src.includes('\\')) return null;
  const path = posix.normalize(src);
  return path.split('/').some((part) => !part || part.startsWith('.') || part === 'node_modules') ? null : path;
}

/** @param {string} text @param {Iterable<string>} paths @param {boolean} [repair]
 * @returns {{ problem: string, file: string, detail?: string } | { problem?: undefined, edited: string, used: Set<string> }}
 */
export function inspectEdit(text, paths, repair = false) {
  let read = readFilmFile(text);
  let edited = text;
  // Early single-video uploads used a browser player attribute on a timeline clip.
  if (repair && !read.value && read.problems.every((p) => p.includes('controls is not an attribute of a clip'))) {
    edited = text.replace(/<video\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, (tag) =>
      tag.replace(/"[^"]*"|'[^']*'|(\s+controls\s*=\s*(?:"false"|'false'))(?=[\s/>])/gi, (m, controls) => controls ? '' : m));
    read = readFilmFile(edited);
  }
  const { value } = read;
  if (!value) return { problem: 'unreadable', file: FILM_FILE, detail: read.problems[0] };
  const names = new Set(paths);
  const key = (/** @type {string} */ name) => name.normalize('NFC').toLowerCase();
  const aliases = new Map([...names].map((name) => [key(name), name]));
  let changed = false;
  /** @type {Set<string>} */ const used = new Set();
  for (const track of value.tracks) {
    for (const clip of [...(track.clips ?? []), ...(track.captions ? [track.captions] : [])]) {
      const src = clip.src;
      if (!src) continue;
      const path = portableSource(src);
      if (!path) return { problem: 'remix-outside', file: src, detail: FILM_FILE };
      const match = names.has(path) ? path : repair ? aliases.get(key(path)) : null;
      if (!match) return { problem: 'remix-missing', file: path, detail: FILM_FILE };
      if (match !== path) { clip.src = match; changed = true; }
      used.add(match);
    }
  }
  if (!value.tracks.some((t) => t.clips?.length)) return { problem: 'no-film', file: FILM_FILE };
  if (changed) {
    edited = filmHtml(value, edited);
    const verified = inspectEdit(edited, names);
    if (verified.problem) return verified;
  }
  return { edited, used };
}

/**
 * A library hook. The source must stand alone, including its caption tracks. When explicitly requested,
 * a project from the finished video has just one clip and no state from the broken edit.
 * @param {string} root @param {{ paths: string[], render: string | null, videoOnly: boolean }} options
 */
export async function prepareRemix(root, { paths, render, videoOnly }) {
  if (!paths.includes(FILM_FILE) || (videoOnly && !render)) return null;
  const file = join(root, FILM_FILE);
  if (videoOnly && render) {
    const src = 'assets/video' + posix.extname(render).toLowerCase();
    return { video: src, finish: async () => {
      const info = await probe(join(root, src), true).catch(() => null);
      if (!info || !(info.seconds > 0)) return render;
      const { width: w, height: h } = info;
      await writeFile(file, filmHtml({ stage: { w, h }, tracks: [{ clips: [{ id: 'video', src, at: 0 }] }] }));
      return null;
    } };
  }
  const text = await readFile(file, 'utf8');
  const result = inspectEdit(text, paths, true);
  if ('file' in result) return { issue: result.file };
  if (result.edited !== text) await writeFile(file, result.edited);
  return { useRender: !!render && result.used.has(render) };
}
