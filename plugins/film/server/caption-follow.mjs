// @ts-check
/**
 * The captions of what is said once the person has changed their words (caption-tracks.mjs syncSpeechCaptions): the
 * words are theirs, the times are the speech's. When what is said moves (a voice cut, trimmed, moved, sped up, put in
 * another order), each caption goes where the speech it shows is now, with its words, its place on the picture and its
 * own look: words cut out of a line go out of its caption, a line cut into pieces apart shows on each piece the
 * person's words of it, and a line made again with other words gets Studio's captions of them. A caption whose speech is
 * cut out goes with it, and speech new to the film gets Studio's captions. A caption the person took out stays out, and
 * one they added stays where they put it.
 *
 * What a caption shows is known from the file's note of what Studio wrote each cue of (saidNote): the person's captions
 * are laid on those by their words (a word corrected, a caption cut in two, two joined still line up) or, rewritten
 * whole, by where they are, and those on what is said now by the line of the file they show. A file written before that
 * note has its captions laid on what is said now by their words alone, once; then it has the note.
 */
import { SAID_NOTE, SPEECH_NOTE, SUBTITLE_LAYOUT_NOTE, cssRules, cueEscape, cueNodes, cuePlain, saidLines, speechNote, vttSeconds, vttTime } from '../lib/captions.mjs';

/** @typedef {import('../lib/captions.mjs').Vtt} Vtt @typedef {import('../lib/captions.mjs').VttCue} VttCue @typedef {import('../lib/captions.mjs').SaidLine} SaidLine */
/**
 * A caption or a line said, as they are laid on each other: its words as compared (a character of Chinese, Japanese or
 * Korean, else a word; no marks), its words as printed, and where it is (ms).
 * @typedef {{ units: string[], text: string, startMs: number, endMs: number }} Laid
 */
/** A caption of the file made: `id` '' for a new one; `look`, the caption whose own look it takes; `settings` null: as the caption before it. @typedef {{ cue: VttCue, look?: string, settings?: string | null }} Placed */

/** Within this much (ms) two times are one: a frame, give or take. */
const NEAR_MS = 60;
/** Pieces of one line further apart than this (ms) are not one caption's: the line was cut and a part moved away. */
const APART_MS = 500;
/** The runs of captions laid on runs of lines: one on one, one cut into two or three, two or three joined into one. */
const RUNS = /** @type {const} */ ([[1, 1], [2, 1], [1, 2], [3, 1], [1, 3]]);
/** At most this many places are searched to lay captions on lines in order, so a sync stays quick however long the film. */
const LAY_MAX = 1_000_000;
/** A word in more lines than this tells nothing of which line a caption left over is (it is weighed against those). */
const FEW = 64;
/** At most this many captions and lines left over are laid on each other by where they are (layByPlace). */
const LEFT_MAX = 250_000;
/** At most this many pairs of words are weighed to tell which of one text's words are which of another's. */
const COMMON_MAX = 1_000_000;

const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}';
const UNIT = new RegExp(`[${CJK}]|(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}])+`, 'gu');
/** The words of a text as they are compared: no marks, no case, a CJK character each. @param {string} words */
const unitsOf = (words) => words.normalize('NFKC').toLowerCase().match(UNIT) ?? [];
const ms = (/** @type {number} */ s) => Math.round(s * 1000);
const r3 = (/** @type {number} */ s) => Math.round(s * 1000) / 1000;
const byStart = (/** @type {VttCue} */ a, /** @type {VttCue} */ b) => a.start - b.start || a.end - b.end;
const keyOf = (/** @type {SaidLine} */ l) => `${l.src}\n${l.line}\n${l.part}`;
/** A text's words as printed, its spaces made one. @param {string} t */
const printed = (t) => t.replace(/\s+/g, ' ').trim();
/** Writing with no spaces between its words (Chinese, Japanese, their marks): a line joined to the next as it is. */
const SPACELESS = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u3000-\\u303f\\uff00-\\uffef';
const SPACELESS_END = new RegExp(`[${SPACELESS}]$`, 'u'), SPACELESS_START = new RegExp(`^[${SPACELESS}]`, 'u');
/** Two texts one after the other, a space between unless either side is written without. @param {string} a @param {string} b */
const joined = (a, b) => (!a || !b || SPACELESS_END.test(a) || SPACELESS_START.test(b) ? a + b : `${a} ${b}`);
/** What is left between two words when words between them are cut out: one space, none before a mark, a mark once. @param {string} gap */
const tidied = (gap) => gap.replace(/\s+/g, ' ').replace(/ (?=[,.!?;:，。！？、；：)）」』”’])/gu, '').replace(/([，。、,.])\1+/gu, '$1');
/** A word's time in a cue's text (a timestamp). */
const STAMP = /<\d[\d:.]*>/;
/** Whether runs say the same words, marks aside (what is said: a line's words as Studio prints them may change their marks). */
const wordsOf = (/** @type {readonly Laid[]} */ list) => list.flatMap((x) => x.units).join(' ');
/** Whether runs read the same, marks and all (what the person wrote: a comma put in is a change). */
const textOf = (/** @type {readonly Laid[]} */ list) => list.map((x) => x.text).join('\n');
/** @param {readonly { startMs: number, endMs: number }[]} list @returns {{ startMs: number, endMs: number }} */
const spanOf = (list) => ({ startMs: Math.min(...list.map((x) => x.startMs)), endMs: Math.max(...list.map((x) => x.endMs)) });
const near = (/** @type {{ startMs: number, endMs: number }} */ a, /** @type {{ startMs: number, endMs: number }} */ b) => Math.abs(a.startMs - b.startMs) <= NEAR_MS && Math.abs(a.endMs - b.endMs) <= NEAR_MS;

/** A run of captions or lines as weighed: its words counted, how many, and where it is (ms). @typedef {{ count: Map<string, number>, n: number, startMs: number, endMs: number }} Run */

/** Every run of one to three of `list` (`[k][i]`: the k from i), its words counted once for all the weighing. @param {readonly Laid[]} list */
function runsOf(list) {
  /** @type {Run[][]} */
  const runs = [[], [], [], []];
  for (let k = 1; k <= 3; k += 1) {
    for (let i = 0; i + k <= list.length; i += 1) {
      /** @type {Map<string, number>} */
      const count = new Map();
      let n = 0, startMs = Infinity, endMs = -Infinity;
      for (const x of list.slice(i, i + k)) {
        for (const u of x.units) count.set(u, (count.get(u) ?? 0) + 1);
        n += x.units.length;
        startMs = Math.min(startMs, x.startMs);
        endMs = Math.max(endMs, x.endMs);
      }
      runs[k].push({ count, n, startMs, endMs });
    }
  }
  return runs;
}

/**
 * How well captions `x` stand for lines `y`, in words: each word they share counts, each only one of them has counts
 * against, half as much; null when that comes to nothing (two lines that share a few words are not one). Being where
 * the other is only tells two alike apart. So a caption cut in two is laid on its line whole, and a caption of one line
 * is not laid on that line and the next.
 * @param {Run} x @param {Run} y
 */
function runScore(x, y) {
  if (!x.n || !y.n) return null;
  const [few, many] = x.count.size <= y.count.size ? [x.count, y.count] : [y.count, x.count];
  let same = 0;
  for (const [u, k] of few) { const m = many.get(u); if (m) same += Math.min(k, m); }
  /* how much they overlap, of the longer */
  const shared = Math.min(x.endMs, y.endMs) - Math.max(x.startMs, y.startMs);
  const longer = Math.max(x.endMs - x.startMs, y.endMs - y.startMs);
  const overlap = shared > 0 && longer > 0 ? Math.min(1, shared / longer) : 0;
  const s = 2 * same - (x.n + y.n) / 2 + (Math.min(x.n, y.n) * overlap) / 100;
  return s > 0 ? s : null;
}

/**
 * Captions `xs` laid on lines `ys` (both in time order): which run of one goes with which run of the other, as many and
 * as alike as can be, in order; then those left of either one on one, by their words, whatever their order (voices put
 * in another order); those on nothing are left out. A band about the diagonal is searched, wide enough for every caption
 * added or taken out, so a long film's thousands of captions are quick; `wide`, as wide as LAY_MAX lets (captions laid
 * on what is said now, where whole stretches of lines may have moved).
 * @param {readonly Laid[]} xs @param {readonly Laid[]} ys @param {boolean} [wide] @returns {{ x: number[], y: number[] }[]}
 */
export function layCaptions(xs, ys, wide = false) {
  const n = xs.length, m = ys.length;
  if (!n || !m) return [];
  const rx = runsOf(xs), ry = runsOf(ys);
  const most = Math.max(40, Math.floor(LAY_MAX / (n + 1) / 2));
  const band = wide ? most : Math.min(Math.abs(n - m) + 40, most);
  const lo = (/** @type {number} */ i) => Math.max(0, Math.floor((i * m) / n) - band);
  const hi = (/** @type {number} */ i) => Math.min(m, Math.ceil((i * m) / n) + band);
  /** @type {Float64Array[]} */
  const best = [];
  /** @type {Int8Array[]} */
  const way = [];
  for (let i = 0; i <= n; i += 1) {
    best.push(new Float64Array(hi(i) - lo(i) + 1).fill(-Infinity));
    way.push(new Int8Array(hi(i) - lo(i) + 1));
  }
  const at = (/** @type {number} */ i, /** @type {number} */ j) => (j < lo(i) || j > hi(i) ? -Infinity : best[i][j - lo(i)]);
  best[0][0] = 0;
  for (let i = 0; i <= n; i += 1) {
    for (let j = Math.max(lo(i), i ? 0 : 1); j <= hi(i); j += 1) {
      /* 0: a caption on nothing, 1: a line under none, 2 + k: the run RUNS[k] */
      let top = -Infinity, how = -1;
      if (i > 0 && at(i - 1, j) > top) { top = at(i - 1, j); how = 0; }
      if (j > 0 && at(i, j - 1) > top) { top = at(i, j - 1); how = 1; }
      RUNS.forEach(([a, b], k) => {
        if (i < a || j < b) return;
        const before = at(i - a, j - b);
        if (before === -Infinity) return;
        const s = runScore(rx[a][i - a], ry[b][j - b]);
        if (s !== null && before + s > top + 1e-9) { top = before + s; how = 2 + k; }
      });
      best[i][j - lo(i)] = top;
      way[i][j - lo(i)] = how;
    }
  }
  /** @type {{ x: number[], y: number[] }[]} */
  const out = [];
  for (let i = n, j = m; i > 0 || j > 0;) {
    const how = way[i][j - lo(i)];
    if (how === 0) { i -= 1; continue; }
    if (how === 1) { j -= 1; continue; }
    const [a, b] = RUNS[how - 2];
    out.push({ x: Array.from({ length: a }, (_, k) => i - a + k), y: Array.from({ length: b }, (_, k) => j - b + k) });
    i -= a;
    j -= b;
  }
  out.reverse();
  const xLeft = new Set(xs.keys()), yLeft = new Set(ys.keys());
  for (const g of out) { for (const i of g.x) xLeft.delete(i); for (const j of g.y) yLeft.delete(j); }
  /* each caption left weighed against the lines left that share with it a word few of them have */
  /** @type {Map<string, number[]>} */
  const having = new Map();
  for (const j of yLeft) for (const u of ry[1][j].count.keys()) { const list = having.get(u); if (list) list.push(j); else having.set(u, [j]); }
  /** @type {{ i: number, j: number, s: number }[]} */
  const pairs = [];
  for (const i of xLeft) {
    const weighed = new Set();
    for (const u of rx[1][i].count.keys()) {
      const list = having.get(u);
      if (!list || list.length > FEW) continue;
      for (const j of list) {
        if (weighed.has(j)) continue;
        weighed.add(j);
        const s = runScore(rx[1][i], ry[1][j]);
        if (s !== null) pairs.push({ i, j, s });
      }
    }
  }
  pairs.sort((p, q) => q.s - p.s || p.i - q.i || p.j - q.j);
  for (const { i, j } of pairs) {
    if (!xLeft.has(i) || !yLeft.has(j)) continue;
    xLeft.delete(i);
    yLeft.delete(j);
    out.push({ x: [i], y: [j] });
  }
  return out;
}

/**
 * Captions left by layCaptions that are just where lines left were when written (their words rewritten whole, in
 * another language), laid on them by that: one on one, a line cut into pieces, or lines joined.
 * @param {readonly Laid[]} xs @param {readonly Laid[]} ys @param {readonly { x: number[], y: number[] }[]} groups
 * @returns {{ x: number[], y: number[] }[]}
 */
function layByPlace(xs, ys, groups) {
  const xLeft = new Set(xs.keys()), yLeft = new Set(ys.keys());
  for (const g of groups) { for (const i of g.x) xLeft.delete(i); for (const j of g.y) yLeft.delete(j); }
  if (xLeft.size * yLeft.size > LEFT_MAX) return [];
  const within = (/** @type {Laid} */ inner, /** @type {Laid} */ outer) => inner.startMs >= outer.startMs - NEAR_MS && inner.endMs <= outer.endMs + NEAR_MS;
  /** @type {{ x: number[], y: number[] }[]} */
  const out = [];
  for (const j of yLeft) {
    const x = [...xLeft].filter((i) => within(xs[i], ys[j]));
    if (!x.length || !near(spanOf(x.map((i) => xs[i])), ys[j])) continue;
    out.push({ x, y: [j] });
    for (const i of x) xLeft.delete(i);
    yLeft.delete(j);
  }
  for (const i of xLeft) {
    const y = [...yLeft].filter((j) => within(ys[j], xs[i]));
    if (y.length < 2 || !near(spanOf(y.map((j) => ys[j])), xs[i])) continue;
    out.push({ x: [i], y });
    for (const j of y) yLeft.delete(j);
    xLeft.delete(i);
  }
  return out;
}

/**
 * The same for captions the editor has moved with their clips already: laid by what is said where they are now (`is`),
 * each on a line left of the same place of the same file. None when more of the captions are where the lines
 * were, or as many and none of them went with a clip.
 * @param {readonly Laid[]} xs @param {readonly (Laid & { key: string })[]} ys @param {readonly { x: number[], y: number[] }[]} groups
 * @param {readonly (Laid & { key: string })[]} is @returns {{ x: number[], y: number[] }[]}
 */
function layMoved(xs, ys, groups, is) {
  const on = (/** @type {readonly Laid[]} */ list) => xs.filter((x) => list.some((l) => near(x, l))).length;
  const moved = on(is) - on(ys);
  if (moved < 0 || (!moved && xs.length >= ys.length)) return [];
  const left = new Set(ys.keys());
  for (const g of groups) for (const j of g.y) left.delete(j);
  return layByPlace(xs, is, groups.map((g) => ({ x: g.x, y: [] }))).flatMap(({ x, y }) => {
    const lines = y.flatMap((s) => {
      const j = [...left].find((k) => ys[k].key === is[s].key);
      if (j === undefined) return [];
      left.delete(j);
      return [j];
    });
    return lines.length === y.length ? [{ x, y: lines.sort((a, b) => a - b) }] : [];
  });
}

/** A cue's words' timestamps, each moved by `map` (seconds to seconds). @param {string} text @param {(s: number) => number} map */
const retimed = (text, map) => text.replace(/<(\d[\d:.]*)>/g, (all, at) => {
  const s = vttSeconds(at);
  return Number.isFinite(s) ? `<${vttTime(map(s))}>` : all;
});

/**
 * The file's STYLE with the own looks of captions `gone` taken out, and those of `copies` (new id → the caption whose
 * look it takes) put in. A rule for one caption is `::cue(#id)`; any other is left as it is.
 * @param {readonly string[]} styles @param {ReadonlySet<string>} gone @param {readonly [string, string][]} copies
 */
function restyled(styles, gone, copies) {
  if (!gone.size && !copies.length) return [...styles];
  const rules = cssRules(styles.join('\n'));
  const own = (/** @type {{ prelude: string }} */ r) => /^::cue\(#([^)\s]+)\)$/.exec(r.prelude.replace(/\s+/g, ''))?.[1] ?? null;
  const kept = rules.filter((r) => { const id = own(r); return id === null || !gone.has(id); });
  for (const [id, from] of copies) for (const r of rules) if (own(r) === from) kept.push({ prelude: `::cue(#${id})`, block: r.block });
  const css = kept.map((r) => `${r.prelude.replace(/\s+/g, ' ').trim()} {${r.block.includes('\n') ? r.block : ` ${r.block.trim()} `}}`).join('\n');
  return css.trim() ? [css] : [];
}

/**
 * The most words two lists have in the same order, as pairs of their places; null when they are too long to weigh.
 * @param {readonly string[]} a @param {readonly string[]} b @returns {[number, number][] | null}
 */
function common(a, b) {
  const n = a.length, m = b.length, w = m + 1;
  if (n * m > COMMON_MAX) return null;
  const most = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) most[i * w + j] = a[i] === b[j] ? most[(i + 1) * w + j + 1] + 1 : Math.max(most[(i + 1) * w + j], most[i * w + j + 1]);
  }
  /** @type {[number, number][]} */
  const pairs = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[i] === b[j]) { pairs.push([i, j]); i += 1; j += 1; } else if (most[(i + 1) * w + j] >= most[i * w + j + 1]) i += 1; else j += 1;
  }
  return pairs;
}

/** A cue's words as compared, each with when it is said: the time of its word (a timestamp before it), else the cue's start. @param {VttCue} cue */
function timedUnits(cue) {
  /** @type {{ u: string, at: number }[]} */
  const out = [];
  /** @param {import('openfilm/kernel/webvtt').CueNode[]} nodes */
  const walk = (nodes) => {
    for (const node of nodes) {
      if (node.type !== 'text') walk(node.children);
      else for (const u of unitsOf(node.text)) out.push({ u, at: node.t ?? cue.start });
    }
  };
  walk(cueNodes(cue.text));
  return out;
}

/**
 * Where each word Studio wrote of a run of lines (`base`) is said now, in `pieces`: its piece (-1: cut out) and when.
 * Null when the pieces say words that were not said then (the voice made again).
 * @param {readonly string[]} base @param {readonly VttCue[]} pieces @returns {{ piece: Int32Array, time: number[] } | null}
 */
function saidNowOf(base, pieces) {
  const now = pieces.flatMap((cue, k) => timedUnits(cue).map((x) => ({ ...x, k })));
  const kept = common(base, now.map((x) => x.u));
  if (!kept || kept.length !== now.length) return null;
  const piece = new Int32Array(base.length).fill(-1);
  /** @type {number[]} */
  const time = [];
  for (const [b, n] of kept) { piece[b] = now[n].k; time[b] = now[n].at; }
  return { piece, time };
}

/**
 * Lines of one place of one file (`ones`, each where its captions are now) and what is said of it now (`is`), both in
 * time order, paired in that order: as many as there are of the fewer, those saying the same words first, then those
 * nearest in time. So of a file placed twice, the one still there is known when the other is deleted.
 * @param {readonly Laid[]} ones @param {readonly Laid[]} is @returns {[number, number][]} places in the two lists
 */
function inOrder(ones, is) {
  const few = Math.min(ones.length, is.length);
  /** @returns {[number, number][]} */
  const first = () => Array.from({ length: few }, (_, k) => [k, k]);
  if (ones.length === is.length || !few || ones.length * is.length > COMMON_MAX) return first();
  const turned = ones.length > is.length;
  const [a, b] = turned ? [is, ones] : [ones, is];
  const cost = (/** @type {Laid} */ x, /** @type {Laid} */ y) => Math.abs(x.startMs - y.startMs) + (wordsOf([x]) === wordsOf([y]) ? 0 : 1e9);
  const w = b.length + 1;
  const best = new Float64Array((a.length + 1) * w).fill(Infinity);
  best.fill(0, 0, w);
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = i; j <= b.length; j += 1) best[i * w + j] = Math.min(best[i * w + j - 1], best[(i - 1) * w + j - 1] + cost(a[i - 1], b[j - 1]));
  }
  /** @type {[number, number][]} */
  const pairs = [];
  for (let i = a.length, j = b.length; i > 0; j -= 1) {
    if (j > i && best[i * w + j] === best[i * w + j - 1]) continue;
    pairs.push(turned ? [j - 1, i - 1] : [i - 1, j - 1]);
    i -= 1;
  }
  return pairs.reverse();
}

/**
 * The person's words of a run of lines spread over the pieces they are said in now (a clip cut in them, a piece moved
 * off, words cut out): each word of theirs goes where Studio's word it stands for is said now (`where`, saidNowOf), or
 * out with it; a word they rewrote goes with those it took the place of, one they put in with the words about it. Their
 * marks are kept, and their words timed as Studio's are now when theirs were. `base`: the words Studio wrote of the
 * lines. Null when their words are too unlike Studio's to tell which is which.
 * @param {readonly VttCue[]} mine @param {readonly string[]} base @param {{ piece: Int32Array, time: number[] }} where
 * @param {readonly VttCue[]} pieces @returns {string[] | null} each piece's cue text; '' for one none of their words is
 * in (they took its words out)
 */
function spread(mine, base, { piece: pieceOfBase, time: timeOfBase }, pieces) {
  const text = mine.map((c) => cuePlain(c.text).split('\n').map((l) => l.trim()).reduce(joined, '')).reduce(joined, '');
  const words = [...text.matchAll(UNIT)];
  const units = words.flatMap((word, t) => unitsOf(word[0]).map((u) => ({ u, t })));
  const same = common(units.map((x) => x.u), base);
  if (!same || !units.length || same.length * 2 < units.length) return null;
  const baseOf = new Int32Array(units.length).fill(-1);
  for (const [p, b] of same) baseOf[p] = b;
  /* each of their words' piece (-1: out) and time, as Studio's word it stands for; words of theirs alone, as those
     they took the place of, else (put in) the piece of those about them */
  const pieceOf = units.map((_, p) => (baseOf[p] >= 0 ? pieceOfBase[baseOf[p]] : -2));
  const timeOf = units.map((_, p) => (baseOf[p] >= 0 ? timeOfBase[baseOf[p]] : undefined));
  for (let p = 0; p < units.length;) {
    if (pieceOf[p] !== -2) { p += 1; continue; }
    let q = p;
    while (q < units.length && pieceOf[q] === -2) q += 1;
    const from = p > 0 ? baseOf[p - 1] : -1, to = q < units.length ? baseOf[q] : base.length;
    let k = -1, time;
    if (to - from > 1) for (let b = from + 1; b < to && k < 0; b += 1) { k = pieceOfBase[b]; time = timeOfBase[b]; }
    else k = from >= 0 && pieceOfBase[from] >= 0 ? pieceOfBase[from] : to < base.length ? pieceOfBase[to] : -1;
    pieceOf.fill(k, p, q);
    timeOf.fill(time, p, q);
    p = q;
  }
  const wordPiece = words.map(() => -1);
  /** @type {(number | undefined)[]} */
  const wordTime = [];
  units.forEach((x, p) => {
    if (wordPiece[x.t] >= 0 || pieceOf[p] < 0) return;
    wordPiece[x.t] = pieceOf[p];
    wordTime[x.t] = timeOf[p];
  });
  /* what follows each word up to the next (its marks, a space), and what is before the first */
  const after = words.map((word, t) => text.slice(/** @type {number} */ (word.index) + word[0].length, t + 1 < words.length ? words[t + 1].index : text.length));
  const first = wordPiece.findIndex((k) => k >= 0), last = wordPiece.findLastIndex((k) => k >= 0);
  const lastPiece = last >= 0 ? wordPiece[last] : -1;
  const timed = mine.some((c) => STAMP.test(c.text));
  const voice = /^<v[.\s][^>]*>/.exec(mine[0].text.trim())?.[0] ?? '';
  return pieces.map((piece, k) => {
    const at = words.flatMap((_, t) => (wordPiece[t] === k ? [t] : []));
    if (!at.length) return '';
    const stamped = timed && STAMP.test(piece.text);
    /* what is before their first word (an opening mark) with the first word kept */
    let said = at[0] === first ? cueEscape(text.slice(0, words[0].index)) : '';
    let when = -Infinity;
    at.forEach((t, i) => {
      if (i) said += cueEscape(tidied(after.slice(at[i - 1], t).join('')));
      const time = wordTime[t];
      if (stamped && time !== undefined && time > when) { said += `<${vttTime(Math.min(piece.end, Math.max(piece.start, time)))}>`; when = time; }
      said += cueEscape(words[t][0]);
    });
    const end = /** @type {number} */ (at.at(-1));
    said += cueEscape(end === last ? after[words.length - 1] : after[end]);
    /* a piece the line goes on after: no comma left at its end */
    said = k === lastPiece ? said.trim() : said.replace(/[\s，、,;；：:]+$/u, '').trim();
    return said && voice ? `${voice}${said}</v>` : said;
  });
}

/**
 * A file of what is said whose words the person changed (`was`), each of its captions moved to where the speech it
 * shows is now. `said` is what is said now as Studio writes it (caption-tracks.mjs speechVtt), its note of the lines
 * with it. Null when that note is missing: nothing can be followed.
 * @param {Vtt} was @param {Vtt} said @returns {Vtt | null}
 */
export function followSpeech(was, said) {
  const lines = saidLines(said);
  if (!lines || lines.length !== said.cues.length) return null;
  const laidOf = (/** @type {VttCue} */ cue) => { const text = printed(cuePlain(cue.text)); return { cue, units: unitsOf(text), text, startMs: ms(cue.start), endMs: ms(cue.end) }; };
  const sayings = said.cues.map((cue, i) => ({ ...laidOf(cue), key: keyOf(lines[i]) })).sort((a, b) => byStart(a.cue, b.cue));
  const theirs = [...was.cues].sort(byStart).map(laidOf);
  /** @type {Placed[]} */
  const placed = [];
  /** Those of the person's captions left where they are. @type {Set<Placed>} */
  const stayed = new Set();
  const keep = (/** @type {readonly { cue: VttCue }[]} */ mine) => {
    for (const c of mine) { const p = { cue: c.cue }; placed.push(p); stayed.add(p); }
  };
  /* Studio's captions of the speech now, in the person's place: the first ones with their ids (so their looks), the
     rest new, with the last one's look; every one where they put theirs on the picture */
  const put = (/** @type {readonly { cue: VttCue }[]} */ now, /** @type {readonly { cue: VttCue }[]} */ mine) => now.forEach((s, k) => {
    const own = mine[Math.min(k, mine.length - 1)].cue;
    placed.push(k < mine.length ? { cue: { ...s.cue, id: own.id, settings: own.settings } } : { cue: { ...s.cue, id: '' }, look: own.id, settings: own.settings });
  });
  /* those of them with the person's words in them, as `texts` has them (spread) */
  const putTheirs = (/** @type {readonly { cue: VttCue }[]} */ now, /** @type {readonly { cue: VttCue }[]} */ mine, /** @type {readonly string[]} */ texts) => put(
    now.flatMap((s, k) => (texts[k] ? [{ cue: { ...s.cue, text: texts[k] } }] : [])), mine,
  );
  /* the person's captions moved onto the speech's new stretch, as it moved: where they cut it, in the same proportion */
  const stretch = (/** @type {readonly { cue: VttCue, startMs: number, endMs: number }[]} */ mine, /** @type {{ startMs: number, endMs: number }} */ to, copied = false) => {
    const from = spanOf(mine);
    const k = from.endMs > from.startMs ? (to.endMs - to.startMs) / (from.endMs - from.startMs) : 1;
    const map = (/** @type {number} */ s) => r3((to.startMs + (s * 1000 - from.startMs) * k) / 1000);
    for (const { cue } of mine) {
      const start = map(cue.start), end = map(cue.end);
      const there = { ...cue, start, end, text: retimed(cue.text, (s) => Math.min(end, Math.max(start, map(s)))) };
      placed.push(copied ? { cue: { ...there, id: '' }, look: cue.id, settings: cue.settings } : { cue: there });
    }
  };
  /* what a copy of their clip says: the captions once more, new ones with their look, the person's words in them */
  const copy = (/** @type {typeof sayings[number]} */ s, /** @type {typeof theirs} */ mine, /** @type {readonly Laid[]} */ once) => {
    const own = mine[0].cue;
    const one = (/** @type {string} */ text) => { placed.push({ cue: { ...s.cue, id: '', text }, look: own.id, settings: own.settings }); };
    if (mine.length === 1 && textOf(mine) === textOf(once)) { one(s.cue.text); return; }
    if (wordsOf(once) === wordsOf([s])) { stretch(mine, s, true); return; }
    const written = once.flatMap((l) => l.units), where = saidNowOf(written, [s.cue]);
    const texts = where && spread(mine.map((c) => c.cue), written, where, [s.cue]);
    if (!texts) one(s.cue.text); else if (texts[0]) one(texts[0]);
  };
  /** Speech new to the film: Studio's caption, placed on the picture as the caption before it. @param {{ cue: VttCue }} s */
  const add = (s) => placed.push({ cue: { ...s.cue, id: '' }, settings: null });

  const base = saidLines(was);
  if (base) {
    const then = base.map((l) => ({ key: keyOf(l), units: unitsOf(l.words), text: printed(l.words), startMs: l.startMs, endMs: l.endMs }))
      .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
    /* each line said then, with what it is now: the same piece of the same line of the same file (a clip of it cut in
       two plays it in two pieces; a file placed twice, in order); none when it is no longer heard. `again`: the copies
       of it, when it is said whole and more is said of it besides */
    /** @type {number[][]} */
    const now = then.map(() => []);
    /** @type {number[][]} */
    const again = then.map(() => []);
    const paired = new Set();
    /** @param {readonly { key: string }[]} list */
    const byKey = (list) => {
      /** @type {Map<string, number[]>} */
      const m = new Map();
      list.forEach((x, i) => { const at = m.get(x.key); if (at) at.push(i); else m.set(x.key, [i]); });
      return m;
    };
    const later = byKey(sayings);
    const groups = layCaptions(theirs, then);
    groups.push(...layMoved(theirs, then, groups, sayings));
    groups.push(...layByPlace(theirs, then, groups));
    /* where each line's captions are now: the editor moves those riding on a clip with it, before what is said is read */
    const at = then.map((l) => l.startMs);
    for (const g of groups) {
      const by = spanOf(g.x.map((i) => theirs[i])).startMs - spanOf(g.y.map((i) => then[i])).startMs;
      for (const i of g.y) at[i] += by;
    }
    for (const [key, ones] of byKey(then)) {
      const is = later.get(key) ?? [];
      const whole = (/** @type {number} */ i, /** @type {number} */ j) => wordsOf([then[i]]) === wordsOf([sayings[j]]);
      if (ones.length === 1 && !is.some((j) => whole(ones[0], j))) now[ones[0]] = is;
      else {
        const there = ones.length === is.length ? ones : [...ones].sort((x, y) => at[x] - at[y] || x - y);
        for (const [k, l] of inOrder(there.map((i) => ({ ...then[i], startMs: at[i] })), is.map((j) => sayings[j]))) now[there[k]] = [is[l]];
        const had = new Set(ones.flatMap((i) => now[i]));
        for (const j of is) {
          if (had.has(j)) continue;
          const of = ones.length === 1 ? ones : ones.filter((i) => whole(i, j));
          const away = (/** @type {number} */ i) => Math.abs(at[i] - sayings[j].startMs);
          if (of.length) again[of.reduce((x, i) => (away(i) < away(x) ? i : x))].push(j);
        }
      }
      for (const i of ones) for (const j of [...now[i], ...again[i]]) paired.add(j);
    }
    const laid = new Set(groups.flatMap((g) => g.x));
    for (const g of groups) {
      const mine = g.x.map((i) => theirs[i]);
      const once = g.y.map((i) => then[i]);
      const is = [...new Set(g.y.flatMap((i) => now[i]))].sort((a, b) => a - b).map((j) => sayings[j]);
      for (const j of new Set(g.y.flatMap((i) => again[i]))) copy(sayings[j], mine, once);
      /* its speech cut out: the captions go with it */
      if (!is.length) continue;
      const sameWords = wordsOf(once) === wordsOf(is);
      if (sameWords && near(spanOf(once), spanOf(is))) { keep(mine); continue; }
      /* a caption whose words the person left as Studio wrote them: Studio's, where the speech is now */
      if (mine.length === 1 && once.length === 1 && textOf(mine) === textOf(once)) { put(is, mine); continue; }
      /* the same words in one stretch: already where it is now (moved with the voice in the editor), else moved to it */
      const together = is.every((s, k) => !k || s.startMs - is[k - 1].endMs <= APART_MS);
      if (sameWords && together) {
        if (near(spanOf(mine), spanOf(is))) keep(mine);
        else stretch(mine, spanOf(is));
        continue;
      }
      /* words of the line cut out, or it in pieces apart: the person's words over its pieces, those cut out gone (a
         caption rewritten past telling which word is which: whole, over them, when they are together); a voice made
         again with other words: Studio's captions of it */
      const written = once.flatMap((l) => l.units), pieces = is.map((s) => s.cue);
      const where = saidNowOf(written, pieces);
      const texts = where && spread(mine.map((c) => c.cue), written, where, pieces);
      if (texts) putTheirs(is, mine, texts);
      else if (where && together) stretch(mine, spanOf(is));
      else put(is, mine);
    }
    /* captions of the person's own: where they put them */
    theirs.forEach((c, i) => { if (!laid.has(i)) keep([c]); });
    /* speech no line said then was: new captions (a line said then that no caption shows was taken out by the person) */
    sayings.forEach((s, j) => { if (!paired.has(j)) add(s); });
  } else {
    /* a file from before the note: what each caption shows, by its words, on what is said now. What is said word for
       word as Studio wrote it (the print of its words, speechNote) has had nothing cut out or put in since: speech no
       caption shows was taken out by the person */
    const asWritten = was.notes.includes(speechNote(said.cues));
    const groups = layCaptions(theirs, sayings, true);
    const laid = new Set(groups.flatMap((g) => g.x));
    const heard = new Set(groups.flatMap((g) => g.y));
    for (const g of groups) {
      const mine = g.x.map((i) => theirs[i]);
      const is = g.y.map((j) => sayings[j]);
      if (near(spanOf(mine), spanOf(is))) keep(mine);
      else if (mine.length === 1 && is.length === 1 && textOf(mine) === textOf(is)) put(is, mine);
      else stretch(mine, spanOf(is));
    }
    /* else speech no caption shows gets one where no caption is; a caption on no speech stays, unless a caption of
       speech came where it is (it showed speech cut out) */
    const over = (/** @type {{ startMs: number, endMs: number }} */ x, /** @type {readonly Placed[]} */ list) => list.some((p) => Math.min(x.endMs, ms(p.cue.end)) - Math.max(x.startMs, ms(p.cue.start)) > NEAR_MS);
    const there = [...placed];
    if (!asWritten) sayings.forEach((s, j) => { if (!heard.has(j) && !over(s, there)) add(s); });
    const came = placed.filter((p) => !stayed.has(p));
    theirs.forEach((c, i) => { if (!laid.has(i) && (asWritten || !over(c, came))) keep([c]); });
  }

  /* new ids, none a caption of the file had (its look would come back with it) */
  const taken = new Set(was.cues.map((c) => c.id).filter(Boolean));
  let n = 0;
  const fresh = () => { do n += 1; while (taken.has(`c${n}`)); taken.add(`c${n}`); return `c${n}`; };
  /** @type {[string, string][]} */
  const copies = [];
  let before = was.cues[0]?.settings ?? null;
  const cues = placed.sort((a, b) => byStart(a.cue, b.cue)).map((p) => {
    let cue = p.cue;
    if (!cue.id) {
      const id = fresh();
      if (p.look) copies.push([id, p.look]);
      cue = { ...cue, id, settings: p.settings ?? before ?? cue.settings };
    }
    before = cue.settings;
    return cue;
  });
  const here = new Set(cues.map((c) => c.id));
  const gone = new Set(was.cues.map((c) => c.id).filter((id) => id && !here.has(id)));
  /* noted as what is said now: its print (Studio's words, so the file stays the person's) and its lines */
  const notes = [
    ...said.notes.filter((t) => t.startsWith(SPEECH_NOTE)),
    ...was.notes.filter((t) => !t.startsWith(SPEECH_NOTE) && !t.startsWith(SAID_NOTE) && !t.startsWith(SUBTITLE_LAYOUT_NOTE)),
    ...said.notes.filter((t) => t.startsWith(SAID_NOTE)),
  ];
  return { ...was, notes, styles: restyled(was.styles, gone, copies), cues };
}
