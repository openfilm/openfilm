// @ts-check
/**
 * A grade baked under the hand that is changing it: asked for again at every move, one file of it other than before.
 * A table of 33³ points takes longer to work out than the hand takes to its next move (the output transform alone is
 * most of it), so it is made in two steps. The points two apart (17³ of them, an eighth of the whole) come first, a
 * table of their own the picture is drawn through at once; the others follow a part at a time, for as long as nothing
 * newer is asked, and with them the table is the one ops.mjs `bake` makes.
 *
 * What the files ahead of the one that changes do to the points (footage's input transform, the layers under it) is
 * worked out once and kept, and so is each file as read.
 *
 * Pure: no files, no DOM; the page's worker (live-worker.mjs) and Node use it.
 */
import { roleOf } from './chain.mjs';
import { parseColorTransform } from './ctf.mjs';
import { compile } from './ops.mjs';
import { intoWorking, leftOut, outOfWorking } from './page-grade.mjs';

/** Points on each side of the whole table, and of the first one: every other of its points. */
const SIZE = 33, ROUGH = (SIZE + 1) / 2;
/** How many parts the points after the first are made in, each a few milliseconds. */
const PARTS = 8;
/** How many files are kept as read, and how many times the points after some of a grade's files. */
const READ = 16, POINTS = 12;

/** Each part's points, by their places in the whole table (red fastest): first those of the rough one, then the rest. */
const PLACES = (() => {
  const rough = new Uint32Array(ROUGH ** 3), rest = new Uint32Array(SIZE ** 3 - ROUGH ** 3);
  let a = 0, z = 0, n = 0;
  for (let b = 0; b < SIZE; b++) for (let g = 0; g < SIZE; g++) for (let r = 0; r < SIZE; r++, n++) { if (r % 2 || g % 2 || b % 2) rest[z++] = n; else rough[a++] = n; }
  const each = Math.ceil(rest.length / PARTS);
  return [rough, ...Array.from({ length: PARTS }, (_, i) => rest.subarray(i * each, (i + 1) * each))];
})();
/** A part's points of a picture nothing is done to. @param {number} part */
function plain(part) {
  const places = PLACES[part], at = new Float64Array(places.length * 3);
  places.forEach((n, i) => { at[3 * i] = (n % SIZE) / (SIZE - 1); at[3 * i + 1] = (Math.floor(n / SIZE) % SIZE) / (SIZE - 1); at[3 * i + 2] = Math.floor(n / SIZE ** 2) / (SIZE - 1); });
  return at;
}

/** @typedef {{ name: string, text: string }} DraftFile a file of a grade: its path (or url) and its text */
/** What a file does to a list of points, in place; null when nothing. @typedef {((at: Float64Array) => void) | null} Change */
/** @typedef {{ files: readonly DraftFile[], picture: boolean, at: (Float64Array | undefined)[] }} Kept the points after some of a grade's files, a part of them each */

const same = (/** @type {readonly DraftFile[]} */ a, /** @type {readonly DraftFile[]} */ b, n = a.length) => {
  for (let i = 0; i < n; i++) if (a[i]?.name !== b[i]?.name || a[i]?.text !== b[i]?.text) return false;
  return true;
};
const clamp01 = (/** @type {number} */ v) => (v > 0 ? (v < 1 ? v : 1) : 0);
/** @param {(v: Float64Array) => void} change @returns {Change} */
const each = (change) => {
  const v = new Float64Array(3);
  return (at) => {
    for (let n = 0; n < at.length; n += 3) {
      v[0] = at[n]; v[1] = at[n + 1]; v[2] = at[n + 2];
      change(v);
      at[n] = v[0]; at[n + 1] = v[1]; at[n + 2] = v[2];
    }
  };
};
const into = each((v) => { const out = [0, 0, 0]; intoWorking(v[0], v[1], v[2], out); v[0] = out[0]; v[1] = out[1]; v[2] = out[2]; });
const outOf = each(outOfWorking);

/** Grades baked one after another as they are changed. */
export function draftBaker() {
  /** @type {Map<string, Change>} */
  const read = new Map();
  /** @type {Kept[]} the last used last */
  const kept = [];
  /** @type {{ files: readonly DraftFile[], picture: boolean } | null} */
  let last = null;

  /** @param {DraftFile} file @returns {Change} */
  function changeOf({ name, text }) {
    const key = `${/\.\w+$/.exec(name)?.[0] ?? ''}\0${text}`;
    let change = read.get(key);
    if (change === undefined) {
      const ops = parseColorTransform(text, name), run = compile(ops), out = [0, 0, 0];
      change = ops.length ? each((v) => { run(v[0], v[1], v[2], out); v[0] = out[0]; v[1] = out[1]; v[2] = out[2]; }) : null;
    }
    read.delete(key);
    read.set(key, change);
    if (read.size > READ) read.delete(/** @type {string} */ (read.keys().next().value));
    return change;
  }
  /** The points kept after `files`, a place for them made when there is none. @param {readonly DraftFile[]} files @param {boolean} picture */
  function after(files, picture) {
    const i = kept.findIndex((k) => k.picture === picture && k.files.length === files.length && same(k.files, files));
    const one = i < 0 ? { files, picture, at: [] } : kept.splice(i, 1)[0];
    kept.push(one);
    if (kept.length > POINTS) kept.shift();
    return one;
  }

  return {
    /**
     * A grade to bake: `files` in order. `picture`: a still's (what the screen shows already, page-grade.mjs: no input
     * and output, its layers reached by the sRGB curve).
     * @param {readonly DraftFile[]} files @param {{ picture?: boolean }} [how]
     */
    grade(files, { picture = false } = {}) {
      const used = picture ? files.filter((f) => !leftOut(f.name)) : [...files], changes = used.map(changeOf);
      /* what changes is one file mostly: the points are kept up to the first that is not as it was last time */
      let first = 0;
      if (last && last.picture === picture) while (first < used.length && last.files[first] && same([used[first]], [last.files[first]])) first++;
      const points = Array.from({ length: Math.min(first || used.length, used.length - 1) }, (_, i) => after(used.slice(0, i + 1), picture));
      last = { files: used, picture };
      const layer = used.map((f) => roleOf(f.name) === 'layer');

      /** The points of `part` through all of it, as the table has them. @param {number} part */
      const through = (part) => {
        let from = points.length;
        while (from > 0 && !points[from - 1].at[part]) from--;
        let at = from ? Float64Array.from(/** @type {Float64Array} */ (points[from - 1].at[part])) : plain(part);
        /* what is in the working space there: as the last of the files before that does anything left it */
        let inside = false;
        for (let i = 0; i < from; i++) if (changes[i]) inside = layer[i];
        for (let i = from; i < used.length; i++) {
          const change = changes[i];
          if (change) {
            if (picture && layer[i] !== inside) (layer[i] ? into : outOf)?.(at);
            inside = layer[i];
            change(at);
          }
          if (i < points.length) { points[i].at[part] = at; at = Float64Array.from(at); }
        }
        if (picture && inside) outOf?.(at);
        const out = new Float32Array(at.length);
        for (let n = 0; n < at.length; n++) out[n] = picture ? clamp01(at[n]) : at[n];
        return out;
      };

      const rough = through(0);
      const whole = new Float32Array(SIZE ** 3 * 3);
      const put = (/** @type {number} */ part, /** @type {Float32Array} */ made) => PLACES[part].forEach((n, i) => { whole[3 * n] = made[3 * i]; whole[3 * n + 1] = made[3 * i + 1]; whole[3 * n + 2] = made[3 * i + 2]; });
      put(0, rough);
      let part = 1;
      return {
        /** The table of the points two apart. */
        rough: { size: ROUGH, data: rough },
        /** One part more of the others made: null until they all are, then the whole table. @returns {{ size: number, data: Float32Array<ArrayBuffer> } | null} */
        more() {
          if (part < PLACES.length) { put(part, through(part)); part++; }
          return part < PLACES.length ? null : { size: SIZE, data: whole };
        },
      };
    },
  };
}
