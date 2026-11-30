// @ts-check
/**
 * Texts merged three ways by their lines, as diff3 does, and how far two texts are apart: the kernel's way with any text
 * file no plugin merges in its own terms (studio/server/plugin-hooks.mjs `merge`). Studio's merge of an agent's write
 * over the person's edits uses it for the files it writes for the person (person-merge.mjs), and an agent's turn
 * undone for a text it changed (history-turns.mjs).
 */
/** Past this many differences between two texts, they are not compared line by line. */
const EDITS_MAX = 4000;

/**
 * `ours` (the person's, from `base`) and `theirs` (the writer's) merged by lines, as diff3 does: each side's changes are
 * its hunks (base lines replaced, lines added), and a hunk only one side has is taken; so are hunks of both that touch
 * without overlapping (one side's line changed right after a line the other changed, removed or added). Where both
 * changed the same base lines, the stretch is merged as closely as it can be (one side only added lines around what
 * the other changed, both only added lines: ours first, line by line when both kept the count), else `prefer` says
 * whose stand. Null when the texts differ too much to compare.
 * @param {string} base @param {string} ours @param {string} theirs @param {'ours' | 'theirs'} prefer
 */
export function mergeLines(base, ours, theirs, prefer) {
  if (theirs === base || theirs === ours) return ours;
  if (ours === base) return theirs;
  const [B, O, T] = [base, ours, theirs].map(lines);
  const mo = matches(B, O), mt = matches(B, T);
  if (!mo || !mt) return null;
  /* both sides' hunks, by where they start; those that overlap make one region */
  const all = [...hunks(B, O, mo).map((h) => ({ ...h, ours: true })), ...hunks(B, T, mt).map((h) => ({ ...h, ours: false }))]
    .sort((x, y) => x.start - y.start || (x.end - x.start) - (y.end - y.start));
  /** @type {{ start: number, end: number, hunks: typeof all }[]} */
  const regions = [];
  for (const h of all) {
    const r = regions.at(-1);
    const overlaps = r && ((h.start < r.end && h.end > r.start) || (h.start === h.end && r.start === r.end && h.start === r.start));
    if (r && overlaps) { r.end = Math.max(r.end, h.end); r.hunks.push(h); }
    else regions.push({ start: h.start, end: h.end, hunks: [h] });
  }
  /** @type {string[]} */
  const out = [];
  let at = 0;
  for (const r of regions) {
    out.push(...B.slice(at, r.start));
    /* a side's lines for the region: its hunks, and the base lines between them */
    const side = (/** @type {boolean} */ ours) => {
      /** @type {string[]} */
      const got = [];
      let p = r.start;
      for (const h of r.hunks.filter((x) => x.ours === ours)) { got.push(...B.slice(p, h.start), ...h.lines); p = h.end; }
      return [...got, ...B.slice(p, r.end)];
    };
    const both = r.hunks.some((h) => h.ours) && r.hunks.some((h) => !h.ours);
    out.push(...(both ? stretch(B.slice(r.start, r.end), side(true), side(false), prefer) : side(r.hunks[0].ours)));
    at = r.end;
  }
  out.push(...B.slice(at));
  return out.join('');
}

/** A side's changes of `base` (`b`), from the lines matched (`m`): each the base lines it replaces, and its lines for them. */
function hunks(/** @type {string[]} */ b, /** @type {string[]} */ x, /** @type {number[]} */ m) {
  /** @type {{ start: number, end: number, lines: string[] }[]} */
  const out = [];
  let i = 0, k = 0;
  while (i < b.length || k < x.length) {
    if (i < b.length && m[i] === k) { i++; k++; continue; }
    const start = i, from = k;
    while (i < b.length && m[i] < 0) i++;
    k = i < b.length ? m[i] : x.length;
    out.push({ start, end: i, lines: x.slice(from, k) });
  }
  return out;
}

/**
 * How far a write (`b`) is from a version (`a`): the lines it has that the version lacks, not those it lacks (it may
 * have removed them from any version), as `distance` counts a film; Infinity past EDITS_MAX.
 */
export function linesNew(/** @type {string} */ a, /** @type {string} */ b) {
  const A = lines(a), Bl = lines(b);
  const m = matches(A, Bl);
  if (!m) return Infinity;
  return Bl.length - m.filter((x) => x >= 0).length;
}

/** How many lines two texts differ by (lines one has that the other lacks); Infinity past EDITS_MAX. */
export function lineDistance(/** @type {string} */ a, /** @type {string} */ b) {
  const A = lines(a), Bl = lines(b);
  const m = matches(A, Bl);
  if (!m) return Infinity;
  const same = m.filter((x) => x >= 0).length;
  return A.length - same + Bl.length - same;
}

/** One stretch where the sides differ from base `b`: `m` the person's lines for it, `w` the writer's. */
function stretch(/** @type {string[]} */ b, /** @type {string[]} */ m, /** @type {string[]} */ w, /** @type {'ours' | 'theirs'} */ prefer) {
  const eq = (/** @type {string[]} */ x, /** @type {string[]} */ y) => x.length === y.length && x.every((l, k) => l === y[k]);
  if (eq(m, b)) return w;
  if (eq(w, b) || eq(w, m)) return m;
  /* both only added lines here: each side's, ours first, the lines both added once (where both have them in order) */
  if (!b.length) {
    const mw = matches(m, w);
    if (!mw) return [...m, ...w];
    /** @type {string[]} */
    const out = [];
    let k = 0;
    m.forEach((l, i) => {
      if (mw[i] < 0) { out.push(l); return; }
      out.push(...w.slice(k, mw[i]), l);
      k = mw[i] + 1;
    });
    return [...out, ...w.slice(k)];
  }
  /* one side only added lines around the base lines the other changed */
  const around = (/** @type {string[]} */ x) => {
    for (let k = 0; k + b.length <= x.length; k++) if (eq(x.slice(k, k + b.length), b)) return [x.slice(0, k), x.slice(k + b.length)];
    return null;
  };
  const wa = around(w);
  if (wa) return [...wa[0], ...m, ...wa[1]];
  const ma = around(m);
  if (ma) return [...ma[0], ...w, ...ma[1]];
  /* the same number of lines on every side: line by line, each line the side that changed it */
  if (m.length === b.length && w.length === b.length) {
    return b.map((l, k) => (m[k] === l ? w[k] : w[k] === l || w[k] === m[k] ? m[k] : prefer === 'ours' ? m[k] : w[k]));
  }
  return prefer === 'ours' ? m : w;
}

/** A text's lines, each with its line break. */
const lines = (/** @type {string} */ text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/**
 * For each line of `a`, the line of `b` it is matched to in a shortest edit script (Myers), -1 for none; null past
 * EDITS_MAX differences. Lines the texts begin and end with alike are matched first.
 */
function matches(/** @type {string[]} */ a, /** @type {string[]} */ b) {
  const m = new Array(a.length).fill(-1);
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) { m[s] = s; s++; }
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; m[ea] = eb; }
  const n = ea - s, k = eb - s, max = n + k;
  if (!max) return m;
  /* the furthest x on each diagonal after each number of edits, kept for the walk back */
  const v = new Int32Array(2 * max + 2);
  /** @type {Int32Array[]} */
  const trace = [];
  let found = -1;
  for (let d = 0; d <= Math.min(max, EDITS_MAX) && found < 0; d++) {
    trace.push(v.slice(max - d, max + d + 2));
    for (let diag = -d; diag <= d; diag += 2) {
      let x = diag === -d || (diag !== d && v[max + diag - 1] < v[max + diag + 1]) ? v[max + diag + 1] : v[max + diag - 1] + 1;
      let y = x - diag;
      while (x < n && y < k && a[s + x] === b[s + y]) { x++; y++; }
      v[max + diag] = x;
      if (x >= n && y >= k) { found = d; break; }
    }
  }
  if (found < 0) return null;
  /* back from the end: each step's snake is a run of matched lines */
  let x = n, y = k;
  for (let d = found; d > 0; d--) {
    const before = trace[d];
    const at = (/** @type {number} */ diag) => before[diag + d];
    const diag = x - y;
    const up = diag === -d || (diag !== d && at(diag - 1) < at(diag + 1));
    const prev = up ? diag + 1 : diag - 1;
    const px = at(prev), py = px - prev;
    const sx = up ? px : px + 1;
    while (x > sx && y > (sx - diag)) { x--; y--; m[s + x] = s + y; }
    x = px; y = py;
  }
  while (x > 0 && y > 0) { x--; y--; m[s + x] = s + y; }
  return m;
}
