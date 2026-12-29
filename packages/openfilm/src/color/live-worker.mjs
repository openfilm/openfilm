// @ts-check
/**
 * A grade baked for the live preview (plugins/film/lib/video-lut.mjs): the files of a clip's `--of-lut`, fetched from the film's
 * folder, evaluated as one transform (ctf.mjs, ops.mjs) and baked into a small 3D LUT, off the page's thread. Asked
 * `{ id, files: [url…], size }`, it answers `{ id, size, data }` (data: size³ RGB, red fastest) or `{ id, error }`.
 * `picture`: the grade of a still, which the screen shows already (page-grade.mjs pictureCube).
 *
 * A grade some numbers of which move (moving.mjs) is asked for a moment at a time, `{ id, moving: { key, files, size,
 * picture }, now }`: its files with their texts, `key` naming them, and what its numbers say then. What is the same at
 * every moment is worked out once. One with layers that have a place in the picture (placed.mjs: files marked `placed`,
 * or a layer to `view`) answers with a table for each part of it, one after another in `data`, and `stages`, what each is.
 */
import { parseColorTransform } from './ctf.mjs';
import { bake } from './ops.mjs';
import { movingGrade } from './moving.mjs';
import { pictureCube } from './page-grade.mjs';
import { placedGrade } from './placed.mjs';

/** The grades that move asked for last, by their keys, and how many are kept (each its first steps' points). @type {Map<string, ReturnType<typeof movingGrade> | ReturnType<typeof placedGrade>>} */
const moved = new Map();
const KEPT = 4;
/** @param {{ key: string, files: Parameters<typeof placedGrade>[0], size: number, picture?: boolean, view?: number | null }} asked */
function gradeOf({ key, files, size, picture, view }) {
  const grade = moved.get(key) ?? (files.some((f) => f.placed != null) ? placedGrade(files, { size, picture, view }) : movingGrade(files, { size, picture }));
  moved.delete(key);
  moved.set(key, grade);
  if (moved.size > KEPT) moved.delete(/** @type {string} */ (moved.keys().next().value));
  return grade;
}

/* `texts`: files as an editor has them and has not written yet, by their url, read in their place */
self.onmessage = async ({ data: { id, files, size = 33, texts: drafts = {}, picture = false, moving = null, now = {} } }) => {
  try {
    if (moving) {
      const made = gradeOf(moving).at(now), { data, ...how } = made instanceof Float32Array ? { data: made } : made;
      self.postMessage({ id, size: moving.size, ...how, data }, [data.buffer]);
      return;
    }
    const texts = await Promise.all(files.map((url) => drafts[url] ?? fetch(url, { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.text(); })));
    const names = files.map((url) => new URL(url, location.href).pathname);
    if (picture) {
      const { data } = pictureCube(texts.map((text, i) => ({ name: names[i], text })), size);
      self.postMessage({ id, size, data }, [data.buffer]);
      return;
    }
    const ops = texts.flatMap((text, i) => parseColorTransform(text, names[i]));
    const { lut } = bake(ops, { size });
    self.postMessage({ id, size, data: lut }, [lut.buffer]);
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
