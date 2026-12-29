// @ts-check
/**
 * The keywords of a caption track (SPEC §1 Captions): some of a caption's words in a look of their own, as WebVTT says
 * it: a class on them (`<c.em>`), its look in the file's STYLE (`::cue(.em)`). Which words those are, them changed with
 * the words' times and the other spans kept, words named (by a person's agent) found in their lines, and the looks on
 * words carried onto the same words written again (captions made again of the speech after a cut).
 *
 * Plain JavaScript: Studio's server and its editor both take it.
 */
import { cueEscape, cueNodes, cuePlain, vttTime } from './captions.mjs';

/** @typedef {import('./captions.mjs').VttCue} VttCue @typedef {import('openfilm/kernel/webvtt').CueNode} CueNode */

/** The class a keyword has. */
export const KEYWORD = 'em';

/* spans that say how words look, not who says them or in what language */
const LOOKS = new Set(['c', 'b', 'i', 'u']);

/**
 * A stretch of a cue's words: its time (the timestamp before it), and the spans it is in, from the outside in.
 * @typedef {{ text: string, t: number | null, spans: string[] }} Run
 */

/** A span's tag as written. @param {{ tag: string, classes: string[], annotation: string }} n */
const tagOf = (n) => `${[n.tag, ...n.classes].join('.')}${n.annotation ? ` ${cueEscape(n.annotation)}` : ''}`;
/** @param {string} span */
const nameOf = (span) => span.split(/[. ]/)[0];

/** @param {string} payload @returns {Run[]} */
function runsOf(payload) {
  /** @type {Run[]} */
  const out = [];
  const walk = (/** @type {readonly CueNode[]} */ nodes, /** @type {string[]} */ spans) => {
    for (const n of nodes) {
      if (n.type === 'text') { if (n.text) out.push({ text: n.text, t: n.t, spans }); } else walk(n.children, [...spans, tagOf(n)]);
    }
  };
  walk(cueNodes(payload), []);
  return out;
}

/**
 * Stretches as a cue's text: a span closed only where the next words are not in it, a time said once. A timed word in a
 * look has it to itself, opened after its time (`<00:00:01.200><c.em>word</c>`): the look then comes with the word and
 * not with the one before it (webvtt.mjs cueNodes: a span has the time in effect where it opens).
 * @param {readonly Run[]} runs
 */
function written(runs) {
  let out = '';
  /** @type {string[]} */
  let open = [];
  /** @type {number | null} */
  let time = null;
  for (const r of runs) {
    const stamp = r.t !== null && r.t !== time;
    let same = 0;
    while (same < open.length && same < r.spans.length && open[same] === r.spans[same] && !(stamp && LOOKS.has(nameOf(open[same])))) same += 1;
    for (const span of open.slice(same).reverse()) out += `</${nameOf(span)}>`;
    /* who says it is around its time, how it looks after it */
    const looks = r.spans.findIndex((s, i) => i >= same && LOOKS.has(nameOf(s)));
    const before = looks < 0 ? r.spans.length : looks;
    for (const span of r.spans.slice(same, before)) out += `<${span}>`;
    if (stamp && r.t !== null) { out += `<${vttTime(r.t)}>`; time = r.t; }
    for (const span of r.spans.slice(Math.max(same, before))) out += `<${span}>`;
    open = r.spans;
    out += cueEscape(r.text);
  }
  for (const span of [...open].reverse()) out += `</${nameOf(span)}>`;
  return out;
}

const isKeyword = (/** @type {string} */ span) => { const [tag, ...classes] = span.split(' ')[0].split('.'); return tag === 'c' && classes.includes(KEYWORD); };
/** A span without the keyword's class; '' when it was nothing else. @param {string} span */
const without = (span) => {
  if (!isKeyword(span)) return span;
  const [tag, ...classes] = span.split('.');
  const kept = classes.filter((c) => c !== KEYWORD);
  return kept.length ? [tag, ...kept].join('.') : '';
};

/** Which of a cue's words (each UTF-16 unit of cuePlain) are keywords. @param {string} payload @returns {boolean[]} */
export const keywordsOf = (payload) => runsOf(payload).flatMap((r) => Array.from({ length: r.text.length }, () => r.spans.some(isKeyword)));

/**
 * A cue's text with exactly these of its words (as keywordsOf has them) as keywords, its times and other spans kept.
 * @param {string} payload @param {readonly boolean[]} on
 */
export function withKeywords(payload, on) {
  const was = keywordsOf(payload);
  if (was.every((k, i) => k === Boolean(on[i]))) return payload;
  let at = 0;
  return written(runsOf(payload).flatMap((r) => {
    const spans = r.spans.map(without).filter(Boolean);
    /** @type {Run[]} */
    const parts = [];
    for (let i = 0; i < r.text.length;) {
      const key = Boolean(on[at + i]);
      let j = i;
      while (j < r.text.length && Boolean(on[at + j]) === key) j += 1;
      parts.push({ text: r.text.slice(i, j), t: r.t, spans: key ? [...spans, `c.${KEYWORD}`] : spans });
      i = j;
    }
    at += r.text.length;
    return parts;
  }));
}

/* a character of Chinese, Japanese or Korean with the marks after it apart; any other word whole */
const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}';
const UNITS = new RegExp(`[${CJK}]\\p{M}*|(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}])+(?:['’.,:-](?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}])+)*[%°]?`, 'gu');

/**
 * What of a line can be picked: a Chinese, Japanese or Korean character, any other word; not the marks and spaces
 * between. @param {string} line cuePlain @returns {{ text: string, from: number, to: number }[]}
 */
export const keywordUnits = (line) => [...line.matchAll(UNITS)].map((m) => ({ text: m[0], from: m.index, to: m.index + m[0].length }));

/**
 * The units `picked` of a line as keywords or no more so, the rest as they were; what lies between two keywords side by
 * side (a space, a mark) is one with them. @param {string} payload @param {ReadonlySet<number>} picked @param {boolean} on
 */
export function pickKeywords(payload, picked, on) {
  const line = cuePlain(payload), units = keywordUnits(line), was = keywordsOf(payload);
  const keys = units.map((u, i) => (picked.has(i) ? on : was[u.from]));
  /** @type {boolean[]} */
  const mask = Array.from({ length: line.length }, () => false);
  units.forEach((u, i) => { if (keys[i]) mask.fill(true, u.from, keys[i + 1] ? units[i + 1].from : u.to); });
  return withKeywords(payload, mask);
}

/** The units of a line that `words` name: each place they are said as written, whole words only. @param {string} line @param {readonly string[]} words */
export function unitsNamed(line, words) {
  const units = keywordUnits(line), low = line.toLowerCase();
  /** @type {Set<number>} */
  const out = new Set();
  /* a letter that becomes two in lower case would move the places after it: only as written then */
  const text = low.length === line.length ? low : line;
  for (const word of words) {
    const said = (text === low ? word.toLowerCase() : word).trim();
    for (let at = said ? text.indexOf(said) : -1; at >= 0; at = text.indexOf(said, at + said.length)) {
      const end = at + said.length;
      const inside = units.flatMap((u, i) => (u.to > at && u.from < end ? [i] : []));
      if (inside.every((i) => units[i].from >= at && units[i].to <= end)) for (const i of inside) out.add(i);
    }
  }
  return out;
}

/**
 * The words of a cue that are keywords, as stretches of its characters with no spaces counted (a draft breaks its lines
 * where the film does, so spaces are not where they were). @param {string} payload @returns {{ from: number, to: number }[]}
 */
export function keywordSpans(payload) {
  const on = keywordsOf(payload);
  /** @type {{ from: number, to: number }[]} */
  const out = [];
  let at = 0, n = 0;
  for (const ch of cuePlain(payload)) {
    if (ch.trim()) {
      const last = out.at(-1);
      if (on[at] && last?.to === n) last.to = n + 1; else if (on[at]) out.push({ from: n, to: n + 1 });
      n += 1;
    }
    at += ch.length;
  }
  return out;
}

/* ── carried onto words written again ───────────────────────────────────── */

/** The looks on a cue's words, a list for each UTF-16 unit of cuePlain. @param {string} payload */
const looksOf = (payload) => runsOf(payload).flatMap((r) => { const own = r.spans.filter((s) => LOOKS.has(nameOf(s))); return Array.from({ length: r.text.length }, () => own); });
const hasLooks = (/** @type {string} */ payload) => /<[cbiu][.\s>]/.test(payload) && looksOf(payload).some((l) => l.length > 0);

/** A cue's text with these looks on its words, inside the spans it has. @param {string} payload @param {readonly (readonly string[])[]} looks */
function withLooks(payload, looks) {
  let at = 0;
  return written(runsOf(payload).flatMap((r) => {
    /** @type {Run[]} */
    const parts = [];
    for (let i = 0; i < r.text.length;) {
      const own = looks[at + i] ?? [], key = own.join('\n');
      let j = i;
      while (j < r.text.length && (looks[at + j] ?? []).join('\n') === key) j += 1;
      parts.push({ text: r.text.slice(i, j), t: r.t, spans: [...r.spans, ...own] });
      i = j;
    }
    at += r.text.length;
    return parts;
  }));
}

/** Which of `b`'s units are which of `a`'s, in order, as many as can be. @param {readonly string[]} a @param {readonly string[]} b @returns {[number, number][]} */
function alike(a, b) {
  const w = b.length + 1, most = new Uint16Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) most[i * w + j] = a[i] === b[j] ? most[(i + 1) * w + j + 1] + 1 : Math.max(most[(i + 1) * w + j], most[i * w + j + 1]);
  /** @type {[number, number][]} */
  const out = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { out.push([i, j]); i += 1; j += 1; } else if (most[(i + 1) * w + j] >= most[i * w + j + 1]) i += 1; else j += 1;
  }
  return out;
}

/** A line longer than this (its words) is matched only by all of its words. */
const LONG = 200;

/**
 * Captions written again (`now`: of the speech after a cut) with the looks the words had in `was` (`<c.em>`, `<b>`): a
 * line with the same words has its own, in order when it is said twice; one a cut made of part of a line, or of two,
 * has those of its words. Lines with looks already, and lines of other words, stay as they are.
 * @param {readonly VttCue[]} was @param {readonly VttCue[]} now @returns {VttCue[]}
 */
export function carryLooks(was, now) {
  if (!was.some((c) => hasLooks(c.text))) return [...now];
  /* Only the line breaks changed. Follow the words in order across cue boundaries, including a single
     word split off on its own and repeated words. Keep the new file's times, voices and spacing. */
  const before = was.map((c) => cuePlain(c.text)), after = now.map((c) => cuePlain(c.text));
  if ((before.length !== after.length || before.some((line, i) => line !== after[i]))
    && before.join('').replace(/\s/g, '') === after.join('').replace(/\s/g, '')) {
    const ordered = was.flatMap((c, i) => looksOf(c.text).filter((_, j) => before[i][j].trim()));
    let at = 0;
    return now.map((c, i) => {
      const looks = after[i].split('').map((ch) => ch.trim() ? ordered[at++] : []);
      if (hasLooks(c.text) || !looks.some((l) => l.length)) return c;
      for (const gap of after[i].matchAll(/\s+/g)) {
        const start = gap.index, end = start + gap[0].length;
        const left = looks[start - 1];
        if (left?.length && left.join('\n') === looks[end]?.join('\n')) looks.fill(left, start, end);
      }
      return { ...c, text: withLooks(c.text, looks) };
    });
  }
  /** @type {Map<string, VttCue[]>} */
  const same = new Map();
  for (const [i, c] of was.entries()) { const line = before[i]; same.set(line, [...(same.get(line) ?? []), c]); }
  const left = new Set(was);
  const out = now.map((c, i) => {
    const from = same.get(after[i])?.shift();
    if (from) left.delete(from);
    if (hasLooks(c.text)) return c;
    if (!from) return null;
    return hasLooks(from.text) ? { ...c, text: withLooks(c.text, looksOf(from.text)) } : c;
  });
  /* the lines of other words than any was: those of the line most of its words are of */
  const marked = [...left].filter((c) => hasLooks(c.text)).map((c) => { const line = cuePlain(c.text); return { c, units: keywordUnits(line), looks: looksOf(c.text) }; }).filter((m) => m.units.length <= LONG);
  return now.map((c, i) => {
    const done = out[i];
    if (done) return done;
    const units = keywordUnits(after[i]);
    if (!units.length || units.length > LONG) return c;
    let best = null;
    for (const m of marked) {
      const pairs = alike(m.units.map((u) => u.text), units.map((u) => u.text));
      if (pairs.length * 2 > Math.min(units.length, m.units.length) && pairs.length > (best?.pairs.length ?? 1)) best = { m, pairs };
    }
    if (!best) return c;
    /** @type {string[][]} */
    const looks = Array.from({ length: after[i].length }, () => []);
    const keyOf = (/** @type {readonly string[]} */ l) => l.join('\n');
    best.pairs.forEach(([a, b], k) => {
      const own = best.m.looks[best.m.units[a].from] ?? [];
      const next = best.pairs[k + 1];
      const joined = next && next[1] === b + 1 && keyOf(best.m.looks[best.m.units[next[0]].from] ?? []) === keyOf(own);
      looks.fill(own, units[b].from, joined ? units[b + 1].from : units[b].to);
    });
    return looks.some((l) => l.length) ? { ...c, text: withLooks(c.text, looks) } : c;
  });
}
