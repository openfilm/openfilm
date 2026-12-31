// @ts-check
/** Check the subtitles the timeline draws. A recording's transcript may be a different file. */
import { isUtf8 } from 'node:buffer';
import { readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileOf } from 'openfilm/kernel/media-links';
import { outerProject } from 'openfilm/kernel/project-folder';
import { cssRules, cuePlain, readVtt } from './captions.mjs';
import { FILM_FILE, rewriteFilmResources, srcHref } from './film-doc.mjs';

/**
 * The middle of the first, middle and last nonempty cues. Stay inside even a one-millisecond cue.
 * @param {import('./captions.mjs').VttCue[]} cues
 * @param {number} end
 */
function sampleTimes(cues, end) {
  const visible = cues.filter(c => c.start < end && cuePlain(c.text).trim()).sort((a, b) => a.start - b.start);
  if (!visible.length) return [];
  const sample = [visible[0], visible[Math.floor(visible.length / 2)], visible[visible.length - 1]];
  return [...new Set(sample.map(c => Number(((c.start + Math.min(end, c.end)) / 2).toFixed(4))))];
}

/**
 * Read only local files visible in this edit, with the same root and link checks as the player.
 * @param {string} project
 * @param {import('./film-doc.mjs').FilmDoc} doc
 * @param {string} html
 * @param {number} end The edit's known end, or Infinity when media would have to be opened.
 */
export async function checkCaptions(project, doc, html, end) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];
  const tracks = new Set(doc.tracks.flatMap(t => t.captions && !t.hidden ? [t.captions.src] : []));
  if (!tracks.size) return { problems, notes };
  const root = outerProject(project);
  const entry = relative(root, join(project, FILM_FILE)).split(sep).map(encodeURIComponent).join('/');
  for (const src of tracks) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) {
      notes.push('Remote caption track skipped. Check its WebVTT file separately.');
      continue;
    }
    let bytes;
    try {
      const path = fileOf(root, entry, srcHref(src));
      if (!(await stat(path)).isFile()) throw new Error();
      bytes = await readFile(path);
    } catch {
      problems.push(`${src}: cannot read this caption file. Check the track's path and access.`);
      continue;
    }
    if (!isUtf8(bytes) || bytes.includes(0)) {
      problems.push(`${src}: save the captions as UTF-8 without NUL bytes.`);
      continue;
    }
    let missing = 0, first = 0;
    const before = problems.length;
    const { cues } = readVtt(bytes.toString(), (line, issue) => {
      if (issue === 'separator') { missing++; first ||= line; }
      else if (problems.length === before) {
        const message = {
          duration: 'the caption must end after it starts.',
          metadata: 'insert a blank line before each STYLE or REGION block.',
          timing: 'invalid caption times. Use 00:00:01.000 --> 00:00:02.000.',
        }[issue];
        problems.push(`${src}:${line}: ${message}`);
      }
    });
    if (missing) {
      const count = cues.length + missing;
      problems.push(`${src}:${first}: ${count} timing line${count === 1 ? '' : 's'} but ${cues.length} cue${cues.length === 1 ? '' : 's'} parsed. Insert a blank line before each cue's ID or start time.`);
    }
    if (problems.length !== before) continue;
    // An empty track, including its notes and styles, can remain after deleting the last caption in Studio.
    const times = sampleTimes(cues, end);
    notes.push(`${src}: ${cues.length} caption cue${cues.length === 1 ? '' : 's'}. ${times.length
      ? `Inspect frames with openfilm film look ${times.join(' ')} --frames` : 'No text to show during this cut.'}`);
  }
  if (html.includes('::cue')) {
    let misplaced = false;
    rewriteFilmResources(html, url => url, css => {
      if (cssRules(css).some(rule => rule.prelude.includes('::cue'))) misplaced = true;
      return css;
    });
    if (misplaced) notes.push('film.html: ::cue rules here have no effect on caption tracks. Put them in a STYLE block in the displayed WebVTT file.');
  }
  return { problems, notes };
}
