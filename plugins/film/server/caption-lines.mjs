// @ts-check
/**
 * Captions written as plain lines (`openfilm film captions`): what was heard in a recording read as text, and the lines
 * someone made of it, one a caption, timed by the words heard. Whoever corrects a transcript changes words and where
 * the lines end, never a time: each written character takes the time of the heard one it stands for, and a name put
 * right the time of what was misheard in its place. The lines become the recording's transcript, each one a caption as
 * it is (transcripts.mjs CUT_NOTE), so the film's caption track is made of them and still goes with its clips.
 *
 * The lines may be of a part of the recording: what none of them is of, when it is long, stays as it was heard.
 *
 * The two texts are lined up in full (alignment): first on the runs both have once, then character by character
 * between them, so an hour of speech takes no longer than its length.
 */
import { segmentLine, umIsWord } from 'openfilm/kernel/server/subtitle-segments';

/** @typedef {import('openfilm/kernel/server/transcripts').SpokenLine} SpokenLine */
/** One letter, digit or CJK character, as compared; the word of the text it is in; when it is said (ms). @typedef {{ key: string, word: number, startMs: number, endMs: number }} Said */
/** @typedef {{ text: string, from: number, to: number }} Word */

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3005\u30fc]/u;
const OTHER = '(?:(?![\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\u3005\\u30fc])[\\p{L}\\p{M}\\p{N}])+';
const WORDS = new RegExp(`${CJK.source}|${OTHER}(?:['’.\\-&/]${OTHER})*`, 'gu');
/** Sounds and particles a caption may leave out: they are no change of words. */
const FILLER = /^(?:[呃嗯额啊呢嘛哎诶唉哦噢呀吧哈]|uh+|um+|erm|hmm+|mhm|mm+)$/iu;
/** Words a full stop follows without ending the sentence. */
const SHORT = /^(?:mr|mrs|ms|dr|prof|st|vs|no|sr|jr|[a-z])$/i;

export const CAPTION_LINE_RULES = Object.freeze({
  /** A pause this much longer than the word before it takes to say ends a row of what was heard. */
  pauseMs: 300,
  /** A row of what was heard is at most about this wide (a full-width character is 1, any other half). */
  rowCells: 60,
  /** How long a full-width character takes to say, at most: the rest of a longer gap is a pause. */
  msPerCell: 380,
  /** A caption stays this long after its last word, and up to the next one when that starts within closeMs. */
  holdMs: 400, closeMs: 600,
  /** Shorter than this cannot be read. */
  minMs: 700,
  /** Faster than this (full-width characters a second) cannot be read. */
  cellsPerSecond: 10,
  /** Speech this long that no line is of is a part of the recording the lines were not made for: it stays as heard. */
  apartMs: 20_000,
  /** The most a line holds and still reads at a glance, by the frame's shape. */
  wideCells: 21, tallCells: 14,
});
const R = CAPTION_LINE_RULES;

/** A text's width: a full-width character is one, anything else half. @param {string} text */
export const cellsOf = (text) => [...text].reduce((n, ch) => n + (CJK.test(ch) || /[\u3000-\u303f\uff01-\uff60]/u.test(ch) ? 1 : 0.5), 0);

/** A text's words: a Latin word whole, a CJK character alone. @param {string} text @returns {Word[]} */
const wordsOf = (text) => [...text.matchAll(WORDS)].map((m) => ({ text: m[0], from: m.index, to: m.index + m[0].length }));
const keysOf = (/** @type {string} */ word) => [...word.normalize('NFKC').toLowerCase()].filter((ch) => /[\p{L}\p{N}]/u.test(ch));

/** `0:07.4`, `1:02:07.4`. @param {number} ms */
export function clock(ms) {
  const tenths = Math.round(ms / 100);
  const h = Math.floor(tenths / 36000), m = Math.floor(tenths / 600) % 60, s = Math.floor(tenths / 10) % 60;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}

/** @typedef {{ text: string, tail: string, startMs: number, endMs: number }} HeardWord a word, and what stands between it and the next */

/** Every word of a transcript with its time, and its line's end after the last. @param {readonly SpokenLine[]} lines */
export function heardWords(lines) {
  /** @type {HeardWord[]} */
  const out = [];
  for (const line of lines) {
    const marks = line.marks?.length ? line.marks : [{ index: 0, startMs: line.startMs }];
    const words = wordsOf(line.text);
    const total = Math.max(1, cellsOf(line.text));
    words.forEach((w, i) => {
      /* the last mark at or before the word, and how far past it the word is, at a speaking pace */
      let k = 0;
      while (k + 1 < marks.length && marks[k + 1].index <= w.from) k += 1;
      const next = marks[k + 1];
      const from = marks[k].startMs, to = next?.startMs ?? line.endMs;
      const inside = Math.max(0.5, cellsOf(line.text.slice(marks[k].index, next?.index ?? line.text.length)));
      const past = cellsOf(line.text.slice(marks[k].index, w.from));
      const pace = line.marks?.length ? Math.min((to - from) / inside, R.msPerCell) : (line.endMs - line.startMs) / total;
      const startMs = Math.round(from + past * pace);
      out.push({ text: w.text, tail: line.text.slice(w.to, words[i + 1]?.from) + (i + 1 === words.length && !CJK.test(w.text) ? ' ' : ''), startMs, endMs: Math.round(Math.min(to, startMs + Math.max(120, cellsOf(w.text) * pace))) });
    });
  }
  return out;
}

/**
 * What was heard as rows to read: one for each breath or sentence, with when it starts. @param {readonly SpokenLine[]} lines
 * @returns {{ startMs: number, text: string }[]}
 */
export const heardRows = (lines) => wordRows(heardWords(lines)).map(({ startMs, text }) => ({ startMs, text }));

/** Words in order as those rows, each with when it ends too. @param {readonly HeardWord[]} words */
export function wordRows(words) {
  /** @type {{ startMs: number, endMs: number, text: string }[]} */
  const rows = [];
  let row = '';
  let at = 0;
  words.forEach((w, i) => {
    if (!row) at = w.startMs;
    const next = words[i + 1];
    row += w.text + w.tail;
    const pause = next ? next.startMs - w.endMs : Infinity;
    const sentence = /[。！？!?]\s*$/u.test(w.tail) || (/^\.\s*$/.test(w.tail) && !SHORT.test(w.text));
    if (!next || pause >= R.pauseMs || sentence || (cellsOf(row) >= R.rowCells && (pause > 60 || w.tail.trim()))) {
      rows.push({ startMs: at, endMs: w.endMs, text: row.trim() });
      row = '';
    }
  });
  return rows;
}

/** The rows of a lines file: one caption a line; empty lines, `#` lines and a time it starts with are left out. @param {string} body */
export const writtenRows = (body) => body.replace(/^\uFEFF/, '').split(/\r?\n/)
  .map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  .map((l) => l.replace(/^\[?(?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?\]?\s+/, '').trim()).filter((l) => keysOf(l).length > 0);

/** Pairs [i, j] of the characters that line up, both rising: equal, or one said in another's place. @param {readonly string[]} a @param {readonly string[]} b */
export function lineUp(a, b) {
  /** @type {[number, number][]} */
  const out = [];
  /* the runs of `size` characters each text has once, in the longest order both keep */
  const once = (/** @type {readonly string[]} */ s, /** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ size) => {
    /** @type {Map<string, number>} */
    const seen = new Map();
    for (let i = from; i + size <= to; i += 1) { const k = s.slice(i, i + size).join(''); seen.set(k, seen.has(k) ? -1 : i); }
    return seen;
  };
  const between = (/** @type {number} */ a0, /** @type {number} */ a1, /** @type {number} */ b0, /** @type {number} */ b1, /** @type {number} */ size) => {
    const n = a1 - a0, m = b1 - b0;
    if (!n || !m) return;
    if (n * m > 250_000 && size >= 2) {
      const mine = once(a, a0, a1, size), theirs = once(b, b0, b1, size);
      /** @type {[number, number][]} */
      const pairs = [];
      for (const [k, i] of mine) { const j = theirs.get(k); if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]); }
      pairs.sort((x, y) => x[0] - y[0]);
      const kept = rising(pairs);
      if (kept.length) {
        let i0 = a0, j0 = b0;
        for (const [i, j] of kept) {
          if (i < i0 || j < j0) continue;
          between(i0, i, j0, j, size);
          out.push([i, j]);
          i0 = i + 1; j0 = j + 1;
        }
        between(i0, a1, j0, b1, size);
        return;
      }
      between(a0, a1, b0, b1, size - 2);
      return;
    }
    /* few enough: the cheapest way from one to the other, a character in another's place a little dearer than half of
       leaving one out and putting the other in, so a word misheard keeps the time of what was said. Beginning to leave
       out, or to put in, costs a little too: of two ways as good, the one with its characters side by side */
    const width = m + 1, OPEN = 0.1;
    /* how each place was come to, for each of three ways to end there: 0 one over the other, 1 left out, 2 put in */
    const way = new Uint8Array((n + 1) * width);
    let over = new Float64Array(width).fill(Infinity), drop = new Float64Array(width).fill(Infinity), put = Float64Array.from({ length: width }, (_, k) => (k ? OPEN + k : Infinity));
    over[0] = 0;
    for (let k = 2; k <= m; k += 1) way[k] = 2 << 4;
    const least = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => (x <= y && x <= z ? 0 : y <= z ? 1 : 2);
    for (let i = 1; i <= n; i += 1) {
      const nextOver = new Float64Array(width).fill(Infinity), nextDrop = new Float64Array(width), nextPut = new Float64Array(width).fill(Infinity);
      for (let j = 0; j <= m; j += 1) {
        let how = 0;
        if (j) {
          const same = a[a0 + i - 1] === b[b0 + j - 1];
          const from = least(over[j - 1], drop[j - 1], put[j - 1]);
          nextOver[j] = [over, drop, put][from][j - 1] + (same ? 0 : CJK.test(a[a0 + i - 1]) === CJK.test(b[b0 + j - 1]) ? 1.1 : 1.6);
          const into = least(nextOver[j - 1] + OPEN, nextDrop[j - 1] + OPEN, nextPut[j - 1]);
          nextPut[j] = [nextOver[j - 1] + OPEN, nextDrop[j - 1] + OPEN, nextPut[j - 1]][into] + 1;
          how = from | (into << 4);
        }
        const out = least(over[j] + OPEN, drop[j], put[j] + OPEN);
        nextDrop[j] = [over[j] + OPEN, drop[j], put[j] + OPEN][out] + 1;
        way[i * width + j] = how | (out << 2);
      }
      over = nextOver; drop = nextDrop; put = nextPut;
    }
    /** @type {[number, number][]} */
    const back = [];
    for (let i = n, j = m, now = least(over[m], drop[m], put[m]); i > 0 || j > 0;) {
      const how = way[i * width + j];
      if (now === 0) { back.push([a0 + i - 1, b0 + j - 1]); i -= 1; j -= 1; now = how & 3; }
      else if (now === 1) { i -= 1; now = (how >> 2) & 3; }
      else { j -= 1; now = (how >> 4) & 3; }
    }
    out.push(...back.reverse());
  };
  between(0, a.length, 0, b.length, 8);
  return out.sort((x, y) => x[0] - y[0]);
}

/** This many characters said between two of one caption's: they are not both of it. */
const FAR = 20;
/**
 * Each caption's characters in one place: one put right at its edge finds its like minutes away, where nothing of the
 * caption was said. It takes the time of what was said beside the rest.
 * @param {[number, number][]} pairs @param {readonly { row: number }[]} b @param {number} most how many characters were heard
 */
function together(pairs, b, most) {
  /** @type {[number, number][]} */
  const out = [];
  for (let from = 0; from < pairs.length;) {
    let to = from;
    while (to < pairs.length && b[pairs[to][1]].row === b[pairs[from][1]].row) to += 1;
    /* the caption's stretches, and the longest of them */
    let [first, last] = [from, from];
    for (let k = from, start = from; k < to; k += 1) {
      if (k > from && pairs[k][0] - pairs[k - 1][0] > FAR) start = k;
      if (k - start > last - first) [first, last] = [start, k];
    }
    const low = out.at(-1)?.[0] ?? -1, high = pairs[to]?.[0] ?? most;
    for (let k = from; k < to; k += 1) {
      const [i, j] = pairs[k];
      const beside = k < first ? pairs[first][0] - (pairs[first][1] - j) : k > last ? pairs[last][0] + (j - pairs[last][1]) : i;
      if (k >= first && k <= last) out.push([i, j]);
      else if (beside > low && beside < high) out.push([beside, j]);
    }
    from = to;
  }
  return out;
}

/** The longest run of pairs whose second rises with the first. @param {readonly [number, number][]} pairs */
function rising(pairs) {
  /** @type {number[]} */
  const ends = [], before = new Array(pairs.length).fill(-1);
  pairs.forEach(([, j], i) => {
    let lo = 0, hi = ends.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pairs[ends[mid]][1] < j) lo = mid + 1; else hi = mid; }
    if (lo > 0) before[i] = ends[lo - 1];
    ends[lo] = i;
  });
  /** @type {[number, number][]} */
  const kept = [];
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i]) kept.push(/** @type {[number, number]} */ (pairs[i]));
  return kept.reverse();
}

/**
 * Lines timed by what was heard, and what to look at again. The lines may be of a part of the recording alone: a long
 * stretch none of them is of stays as it was heard, and is told.
 * @param {readonly SpokenLine[]} heard the recording's transcript
 * @param {readonly string[]} rows one caption each
 * @param {{ tall?: boolean, durMs?: number, cut?: boolean }} [frame] `cut`: each heard line is a caption as it is
 */
export function timeLines(heard, rows, { tall = false, durMs, cut = false } = {}) {
  const said = heardWords(heard);
  /** @type {Said[]} */
  const a = said.flatMap((w, word) => {
    const keys = keysOf(w.text);
    const each = (w.endMs - w.startMs) / Math.max(1, keys.length);
    return keys.map((key, i) => ({ key, word, startMs: w.startMs + i * each, endMs: w.startMs + (i + 1) * each }));
  });
  const written = rows.map((text) => wordsOf(text));
  /** @type {{ key: string, row: number, word: number }[]} */
  const b = written.flatMap((words, row) => words.flatMap((w, word) => keysOf(w.text).map((key) => ({ key, row, word }))));
  const pairs = together(lineUp(a.map((x) => x.key), b.map((x) => x.key)), b, a.length);

  /* each written character's time: its own, or spread between its neighbours' */
  const starts = new Array(b.length).fill(NaN), ends = new Array(b.length).fill(NaN);
  for (const [i, j] of pairs) { starts[j] = a[i].startMs; ends[j] = a[i].endMs; }
  for (let j = 0; j < b.length; j += 1) {
    if (Number.isFinite(starts[j])) continue;
    let k = j;
    while (k < b.length && !Number.isFinite(starts[k])) k += 1;
    const from = j > 0 ? ends[j - 1] : Math.max(0, (k < b.length ? starts[k] : 0) - (k - j) * 200);
    const to = k < b.length ? Math.max(from, starts[k]) : Math.max(from, Math.min(durMs ?? Infinity, from + (k - j) * 200));
    for (let q = j; q < k; q += 1) { starts[q] = from + ((to - from) * (q - j)) / (k - j); ends[q] = from + ((to - from) * (q - j + 1)) / (k - j); }
    j = k - 1;
  }

  /** @type {SpokenLine[]} */
  const lines = [];
  /** @type {number[]} */
  const lastWord = [];
  let at = 0;
  rows.forEach((text, row) => {
    const from = at;
    while (at < b.length && b[at].row === row) at += 1;
    /** @type {{ index: number, startMs: number }[]} */
    const marks = [];
    for (let j = from; j < at; j += 1) if (j === from || b[j].word !== b[j - 1].word) marks.push({ index: written[row][b[j].word].from, startMs: Math.round(starts[j]) });
    marks.forEach((m, i) => { if (i > 0 && m.startMs <= marks[i - 1].startMs) m.startMs = marks[i - 1].startMs + 1; });
    if (marks.length) marks[0].index = 0;
    lines.push({ text, startMs: Math.round(starts[from]), endMs: Math.round(ends[at - 1]), marks });
    lastWord.push(ends[at - 1]);
  });
  lines.forEach((line, i) => {
    if (i > 0 && line.startMs <= lines[i - 1].startMs) line.startMs = lines[i - 1].startMs + 1;
  });
  lines.forEach((line, i) => {
    const next = lines[i + 1]?.startMs ?? durMs ?? Infinity;
    const until = next - lastWord[i] <= R.closeMs ? next : lastWord[i] + R.holdMs;
    line.endMs = Math.round(Math.max(line.startMs + 1, Math.min(next, Math.max(until, line.startMs + R.minMs))));
  });

  const { apart, ...notes } = notesOf({ said, a, b, written, rows, pairs, lines, tall });
  const asHeard = apart.flatMap(({ fromMs, toMs }) => heardBetween(heard, fromMs, toMs, cut));
  const all = [...lines, ...asHeard].sort((x, y) => x.startMs - y.startMs);
  all.forEach((line, i) => { const next = all[i + 1]; if (next && line.endMs > next.startMs) line.endMs = Math.max(line.startMs + 1, next.startMs); });
  return { lines: all, notes: { ...notes, apart } };
}

/** What was heard from one moment to another, a caption each, as it is shown without lines of its own. @param {readonly SpokenLine[]} heard @param {number} fromMs @param {number} toMs @param {boolean} cut @returns {SpokenLine[]} */
function heardBetween(heard, fromMs, toMs, cut) {
  return heard.filter((line) => line.endMs > fromMs && line.startMs < toMs).flatMap((line) => (cut ? [line] : segmentLine(line))).flatMap((piece) => {
    const marks = piece.marks ?? [];
    if (!marks.length) return piece.startMs >= fromMs && piece.endMs <= toMs ? [{ text: piece.text, startMs: piece.startMs, endMs: piece.endMs }] : [];
    const first = marks.findIndex((m) => m.startMs >= fromMs), after = marks.findIndex((m) => m.startMs >= toMs);
    if (first < 0 || after === 0 || (after > 0 && after <= first)) return [];
    const from = first ? marks[first].index : 0, to = after < 0 ? piece.text.length : marks[after].index;
    const lead = piece.text.slice(from, to).length - piece.text.slice(from, to).trimStart().length, text = piece.text.slice(from, to).trim();
    if (!keysOf(text).length) return [];
    return [{
      text, startMs: Math.round(first ? marks[first].startMs : piece.startMs), endMs: Math.round(after < 0 ? piece.endMs : marks[after].startMs),
      marks: marks.slice(first, after < 0 ? undefined : after).map((m) => ({ index: Math.max(0, m.index - from - lead), startMs: m.startMs })),
    }];
  });
}

/**
 * What changed and what to look at again, as facts.
 * @param {{ said: ReturnType<typeof heardWords>, a: Said[], b: { key: string, row: number, word: number }[], written: Word[][], rows: readonly string[],
 *   pairs: [number, number][], lines: SpokenLine[], tall: boolean }} o
 */
function notesOf({ said, a, b, written, rows, pairs, lines, tall }) {
  /** @type {{ from: string, to: string, atMs: number, times: number }[]} */
  const changed = [];
  /** @type {{ atMs: number, text: string }[]} */
  const left = [], added = [];
  /** @type {{ fromMs: number, toMs: number }[]} */
  const apart = [];
  /* the words no written one stands for, many in a row: the lines are not of that part */
  const stoodFor = new Set(pairs.map(([i]) => a[i].word)), away = new Set();
  for (let i = 0; i < said.length; i += 1) {
    let k = i;
    while (k < said.length && !stoodFor.has(k)) k += 1;
    if (k > i && said[k - 1].endMs - said[i].startMs >= R.apartMs) {
      apart.push({ fromMs: said[i].startMs, toMs: said[k]?.startMs ?? Infinity });
      for (let w = i; w < k; w += 1) away.add(w);
    }
    i = Math.max(i, k);
  }
  /* the words both have, each of its characters the same: what lies between two of them changed */
  const wordOf = b.map((x) => `${x.row}:${x.word}`);
  /** @type {Map<number, Set<string>>} */
  const metBy = new Map();
  /** @type {Map<number, number>} */
  const equal = new Map();
  for (const [i, j] of pairs) {
    if (a[i].key !== b[j].key) continue;
    equal.set(a[i].word, (equal.get(a[i].word) ?? 0) + 1);
    metBy.set(a[i].word, (metBy.get(a[i].word) ?? new Set()).add(wordOf[j]));
  }
  const flat = written.flatMap((words, row) => words.map((w, word) => ({ text: w.text, id: `${row}:${word}` })));
  const placeOf = new Map(flat.map((w, i) => [w.id, i]));
  /** @type {[number, number][]} */
  const kept = [];
  said.forEach((w, i) => {
    const met = metBy.get(i);
    if (met?.size !== 1) return;
    const j = placeOf.get([...met][0]) ?? -1;
    const n = keysOf(w.text).length;
    if (equal.get(i) === n && keysOf(flat[j].text).length === n) kept.push([i, j]);
  });
  const joined = (/** @type {readonly { text: string }[]} */ words) => words.reduce((t, w) => t + (t && !(CJK.test(t.at(-1) ?? '') && CJK.test(w.text[0])) ? ' ' : '') + w.text, '');
  const umWord = umIsWord(said.map((w) => w.text).join(' '));
  const filler = (/** @type {string} */ t) => FILLER.test(t) && !(umWord && /^um$/i.test(t));
  let i0 = 0, j0 = 0;
  for (const [i, j] of [...kept, /** @type {[number, number]} */ ([said.length, flat.length])]) {
    if (i > i0 || j > j0) {
      const from = joined(said.slice(i0, i).filter((w, k) => !away.has(i0 + k) && !filler(w.text))), to = joined(flat.slice(j0, j).filter((w) => !filler(w.text)));
      let first = i0;
      while (away.has(first) && first < i) first += 1;
      const atMs = said[Math.min(first, said.length - 1)]?.startMs ?? 0;
      if (from && to) {
        const known = changed.find((c) => c.from === from && c.to === to);
        if (known) known.times += 1; else changed.push({ from, to, atMs, times: 1 });
      } else if (from && cellsOf(from) >= 4) left.push({ atMs, text: from });
      else if (to && cellsOf(to) >= 3) added.push({ atMs, text: to });
    }
    i0 = i + 1; j0 = j + 1;
  }
  const most = tall ? R.tallCells : R.wideCells;
  return {
    changed, left, added, apart,
    long: lines.flatMap((l, i) => (cellsOf(rows[i]) > most ? [{ atMs: l.startMs, text: l.text }] : [])),
    fast: lines.flatMap((l) => (cellsOf(l.text) / ((l.endMs - l.startMs) / 1000) > R.cellsPerSecond ? [{ atMs: l.startMs, text: l.text }] : [])),
  };
}
