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
 *
 * A grade under the hand that is changing it (draft.mjs) is asked `{ id, clip, draft: { files, picture } }`, its files
 * with their texts, and answered twice: at once with a rough table (`rough: true`), then, when nothing else is asked of
 * the same clip meanwhile, with the whole one.
 */
import { parseColorTransform } from './ctf.mjs';
import { bake } from './ops.mjs';
import { draftBaker } from './draft.mjs';
import { movingGrade } from './moving.mjs';
import { pageLut, pictureCube, stillHasHsl } from './page-grade.mjs';
import { placedGrade } from './placed.mjs';

/** The grades that move asked for last, by their keys, and how many are kept (each its first steps' points). @type {Map<string, ReturnType<typeof movingGrade> | ReturnType<typeof placedGrade>>} */
const moved = new Map();
const KEPT = 4;
function gradeOf({ key, files, size, picture, view = null, hsl }) {
  const ck = JSON.stringify([key, size, Boolean(picture), view, hsl ?? null]);
  let grade = moved.get(ck);
  if (!grade) {
    grade = (files.some((f) => f.placed != null) || view != null)
      ? placedGrade(files, { size, picture, view })
      : movingGrade(files, { size, picture, hsl });
    moved.set(ck, grade);
    if (moved.size > KEPT) moved.delete(moved.keys().next().value);
  } else {
    moved.delete(ck);
    moved.set(ck, grade);
  }
  return grade;
}

/** How long nothing is asked before the whole table of a grade being changed is made, ms: a moving hand asks sooner. */
const REST = 40;
const drafts = draftBaker();
/** The grades asked for last whose whole tables are not made yet, by their clips. @type {Map<string, { id: number, grade: ReturnType<typeof drafts.grade> }>} */
const unfinished = new Map();
let resting = 0;
/* a turn between two parts of a table, so that a newer grade is heard */
const turn = new MessageChannel();
turn.port1.onmessage = () => finishDraft();
/** @param {{ id: number, clip: string, draft: { files: { name: string, text: string }[], picture?: boolean } }} asked */
function bakeDraft({ id, clip, draft }) {
  clearTimeout(resting);
  resting = 0;
  unfinished.delete(clip);
  try {
    const grade = drafts.grade(draft.files, { picture: draft.picture });
    self.postMessage({ id, rough: true, ...grade.rough }, [grade.rough.data.buffer]);
    unfinished.set(clip, { id, grade });
  } finally {
    resting = setTimeout(() => { resting = 0; finishDraft(); }, REST);
  }
}
/** One part more of the first unfinished table, and on to the next part. */
function finishDraft() {
  const [clip, next] = unfinished.entries().next().value ?? [];
  if (clip == null || !next || resting) return;
  const whole = next.grade.more();
  if (whole) {
    unfinished.delete(clip);
    self.postMessage({ id: next.id, ...whole }, [whole.data.buffer]);
  }
  turn.port2.postMessage(0);
}

/* `texts`: files as an editor has them and has not written yet, by their url, read in their place */
self.onmessage = async ({ data: { id, files, size = 33, texts: drafts = {}, picture = false, moving = null, now = {}, clip = '', draft = null } }) => {
  try {
    if (draft) { bakeDraft({ id, clip, draft }); return; }
    if (moving) {
      const grade = gradeOf(moving), made = grade.at(now);
      if (made instanceof Float32Array) {
        const { at, ...grid } = grade;
        self.postMessage({ id, ...grid, data: made }, [made.buffer]);
      } else {
        const { data, ...how } = made;
        self.postMessage({ id, ...how, data }, [data.buffer]);
      }
      return;
    }
    const texts = await Promise.all(files.map((url) => drafts[url] ?? fetch(url, { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.text(); })));
    const names = files.map((url) => new URL(url, location.href).pathname);
    if (picture) {
      const grade = texts.map((text, i) => ({ name: names[i], text }));
      const cube = stillHasHsl(grade) ? pageLut(grade, size) : pictureCube(grade, size);
      self.postMessage({ id, ...cube }, [cube.data.buffer]);
      return;
    }
    const ops = texts.flatMap((text, i) => parseColorTransform(text, names[i]));
    const { lut } = bake(ops, { size });
    self.postMessage({ id, size, data: lut }, [lut.buffer]);
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
