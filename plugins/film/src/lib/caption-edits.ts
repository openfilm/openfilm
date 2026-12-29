/**
 * A caption track's edits (SPEC §1 Captions), worked out on its WebVTT as read (src/captions.mjs) and written back
 * whole by the editor (lib/caption-tracks). Times are film seconds. A cue is known by its id: one without gets one
 * (`c1`, `c2`…) as the file is read for editing, so the timeline, the selection and its style rule can name it.
 *
 * Cues on one track never overlap after an edit: a cue moved or stretched into its neighbor cuts that one short, to
 * MIN_CUE_S at least.
 *
 * Its look is the CSS of the file's STYLE: the whole track's in `::cue`, one cue's in `::cue(#id)`.
 *
 * Plain TypeScript, no React: the editor's tests import it as it is.
 */
import {
  CAPTION_LINE_PCT, cssRules, cueEscape, cueFrameSpan, cueLayout, cuePlain, regionBox, regionSettings, vttTime, withSettings, wordSeparator, type Vtt, type VttCue,
} from '../../lib/captions.mjs';

export type { Vtt, VttCue };

/** The shortest a cue can be made (s). */
export const MIN_CUE_S = 0.1;
/** How long a cue added is, room allowing (s). */
export const NEW_CUE_S = 2;

const round = (s: number) => Math.round(s * 1000) / 1000;
const byStart = (a: VttCue, b: VttCue) => a.start - b.start || a.end - b.end;

/* ── words: where a text is cut in two, how two are joined ── */

/** Chinese, Japanese and Korean: a text with no space in it can be cut between any two characters. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}　-〿＀-￯]/u;
/** Marks that never start a line (Chinese and Japanese typesetting): a cut is moved past them. */
const NO_START = /[\s，。、；：！？,.;:!?)）」』》〉”’…]/u;

/** What goes between two subtitles' words joined: a space between words, none next to Chinese, Japanese or a space. */
function joiner(a: string, b: string): string {
  return /[　-〿＀-￯]$/u.test(a) || /^[　-〿＀-￯]/u.test(b) ? '' : wordSeparator(a, b);
}

/** Two subtitles' texts as one: a space between words, none next to Chinese or Japanese. */
export function joinText(a: string, b: string): string {
  return `${a}${joiner(a, b)}${b}`;
}

/**
 * Where to cut a text `fraction` of the way through: at the nearest space for words, else between characters (CJK),
 * never before a closing mark nor inside a character. 0 when it cannot be cut (one word, one character).
 */
export function cutIndex(text: string, fraction: number): number {
  const want = Math.round(Math.min(1, Math.max(0, fraction)) * text.length);
  const ok = (k: number) => k > 0 && k < text.length && !NO_START.test(text[k]!) && !/[\uDC00-\uDFFF]/.test(text[k]!)
    && text.slice(0, k).trim().length > 0 && text.slice(k).trim().length > 0;
  /* words: right after the nearest space */
  if (/\s/.test(text.trim())) {
    let best = 0;
    for (let k = 1; k < text.length; k += 1) {
      if (/\s/.test(text[k - 1]!) && ok(k) && (!best || Math.abs(k - want) < Math.abs(best - want))) best = k;
    }
    return best;
  }
  /* no spaces: between characters, where either side is CJK (a Latin word is never cut) */
  const between = (k: number) => ok(k) && (CJK.test(text[k - 1]!) || CJK.test(text[k]!));
  for (let d = 0; d < text.length; d += 1) {
    if (between(want + d)) return want + d;
    if (between(want - d)) return want - d;
  }
  return 0;
}

/* ── a cue's text cut where its words are, its tags kept ── */

/** The spans a cue's text has (webvtt.mjs cueNodes): closed before a cut and opened again after it. */
const SPANS = new Set(['c', 'i', 'b', 'u', 'ruby', 'rt', 'v', 'lang']);

/**
 * A cue's text in pieces as cueNodes reads it (a tag, or text up to the next '<'; a '<' with no '>' after it passed
 * over), each with where it is in the words: `at`, how much of cuePlain comes before it; `text` its words, null for a tag.
 */
function piecesOf(payload: string): { index: number; raw: string; text: string | null; at: number }[] {
  const out: { index: number; raw: string; text: string | null; at: number }[] = [];
  let at = 0;
  for (const m of payload.matchAll(/<[^<>]*>|([^<]+)/g)) {
    const text = m[1] == null ? null : cuePlain(m[1]);
    out.push({ index: m.index!, raw: m[0], text, at });
    if (text) at += text.length;
  }
  return out;
}

/** What a tag is: a timestamp (its time), a span opened or closed (its name); nothing for any other. */
function tagOf(raw: string): { stamp?: number; open?: string; close?: string } {
  const inner = raw.slice(1, -1).trim();
  if (/^\d/.test(inner)) { const s = timeOf(inner); return Number.isFinite(s) ? { stamp: s } : {}; }
  if (inner.startsWith('/')) return { close: inner.slice(1).trim() };
  const name = inner.split(/[ \t]+/)[0]!.split('.')[0]!;
  return SPANS.has(name) ? { open: name } : {};
}

/** The timestamps of a cue's text: each one's time and where it is in the words. */
const stampsOf = (payload: string) => piecesOf(payload).flatMap((p) => {
  const s = p.text == null ? tagOf(p.raw).stamp : undefined;
  return s == null ? [] : [{ at: p.at, s }];
});

/**
 * The part of a cue's text from `from` to `to`, places in its words: the spans open at `from` (a look on some of the
 * words, `<c.em>`; a voice) opened again before it, those still open at `to` closed after it; the timestamp in effect
 * at its start kept where it stands at `stamps` or after it (a cut's, which times the words after the cut), before or
 * inside the spans as it was.
 */
function textBetween(payload: string, from: number, to: number, stamps = 0): string {
  if (from >= to) return '';
  const open: { name: string; raw: string }[] = [];
  let out = '', stamp = '', depth = 0, copied = -1, skipped = false;
  for (const p of piecesOf(payload)) {
    if (p.text == null) {
      const tag = tagOf(p.raw);
      if (tag.open) open.push({ name: tag.open, raw: p.raw });
      else if (tag.close) { const k = open.map((o) => o.name).lastIndexOf(tag.close); if (k >= 0) { open.length = k; depth = Math.min(depth, k); } }
      else if (copied < 0 && tag.stamp != null && p.at >= stamps) { stamp = p.raw; depth = open.length; }
      continue;
    }
    const end = p.at + p.text.length;
    if (end <= from) { skipped = true; continue; }
    /* its start: as written where nothing came before it, else its spans and time said again; then what lies between */
    if (copied >= 0) out += payload.slice(copied, p.index);
    else out = !skipped && p.at >= from ? payload.slice(0, p.index) : [...open.slice(0, depth).map((o) => o.raw), stamp, ...open.slice(depth).map((o) => o.raw)].join('');
    out += p.at < from || end > to ? cueEscape(p.text.slice(Math.max(0, from - p.at), to - p.at)) : p.raw;
    copied = p.index + p.raw.length;
    if (end >= to) break;
  }
  return out + open.map((o) => `</${o.name}>`).reverse().join('');
}

/**
 * A cue's text cut in two at `at`, a place in its words, the space at the cut and around the words left out. Every
 * span open at the cut is closed before it and opened again after it, so a look on some of the words (`<c.em>`, `<b>`,
 * a voice) stays on them on either side; a timestamp at the cut goes with the words after it. With where the words
 * before it end (`end`) and those after it start (`start`). A side with no words is ''.
 */
export function cutCueText(payload: string, at: number): { left: string; right: string; end: number; start: number } {
  const plain = cuePlain(payload);
  const first = plain.length - plain.trimStart().length, last = plain.trimEnd().length;
  const end = plain.slice(0, at).trimEnd().length, start = plain.length - plain.slice(at).trimStart().length;
  return { left: textBetween(payload, first, end), right: textBetween(payload, start, last, end), end, start };
}

/**
 * When the words of a cue cut in two (those before the cut ending at `end`, those after starting at `start`) part:
 * at the timestamp at the cut; else between the last word timed before it and the first after it (the cue's start and
 * end where there is none), as their characters share that time.
 */
function cutTime(payload: string, cue: VttCue, end: number, start: number): number {
  const plain = cuePlain(payload);
  const stamps = stampsOf(payload);
  const here = stamps.filter((t) => t.at >= end && t.at <= start).at(-1);
  if (here) return here.s;
  const prev = stamps.filter((t) => t.at < end).at(-1), next = stamps.find((t) => t.at > start);
  const lo = Math.max(cue.start, prev?.s ?? cue.start), hi = Math.min(cue.end, next?.s ?? cue.end);
  const a = [...plain.slice(prev?.at ?? 0, end).trim()].length, b = [...plain.slice(start, next?.at ?? plain.length).trim()].length;
  if (hi > lo && a + b > 0) return lo + (hi - lo) * (a / (a + b));
  const n = [...plain.slice(0, end).trim()].length;
  return cue.start + (cue.end - cue.start) * (n / Math.max(1, n + [...plain.slice(start).trim()].length));
}

/** The file with every cue named (`c<n>`, the lowest free), its cues in time order. */
export function withIds(vtt: Vtt): Vtt {
  const taken = new Set(vtt.cues.map((c) => c.id).filter(Boolean));
  let n = 0;
  const next = () => { do n += 1; while (taken.has(`c${n}`)); taken.add(`c${n}`); return `c${n}`; };
  return { ...vtt, cues: vtt.cues.map((c) => (c.id ? c : { ...c, id: next() })).sort(byStart) };
}

/** An id no cue of the file has. */
export function freshId(vtt: Vtt): string {
  const taken = new Set(vtt.cues.map((c) => c.id));
  let n = vtt.cues.length + 1;
  while (taken.has(`c${n}`)) n += 1;
  return `c${n}`;
}

/** The room a cue has: up to MIN_CUE_S into its neighbors (they are cut short), never before 0. */
function room(cues: readonly VttCue[], i: number, skip: ReadonlySet<string> = new Set()): { lo: number; hi: number } {
  const cue = cues[i]!;
  let lo = 0, hi = Infinity;
  cues.forEach((c, j) => {
    if (j === i || skip.has(c.id)) return;
    if (c.start < cue.start) lo = Math.max(lo, Math.min(c.end, c.start + MIN_CUE_S));
    else hi = Math.min(hi, Math.max(c.start, c.end - MIN_CUE_S));
  });
  return { lo: Math.min(lo, cue.start), hi: Math.max(hi, cue.end) };
}

/** Neighbors a cue now at [start, end) reaches, cut short (the ones in `skip` move with it). */
function cutAround(cues: VttCue[], moved: ReadonlySet<string>): VttCue[] {
  const spans = cues.filter((c) => moved.has(c.id));
  return cues.map((c) => {
    if (moved.has(c.id)) return c;
    let { start, end } = c;
    for (const m of spans) {
      if (end <= m.start || start >= m.end) continue;
      if (start < m.start) end = Math.min(end, m.start);
      else start = Math.max(start, m.end);
    }
    return start === c.start && end === c.end ? c : { ...c, start: round(start), end: round(end) };
  });
}

/** The words' timestamps of a cue, moved with it. */
export function shifted(text: string, by: number): string {
  if (!by) return text;
  return text.replace(/<(\d[\d:.]*)>/g, (all, at: string) => {
    const s = timeOf(at);
    return Number.isFinite(s) ? `<${vttTime(Math.max(0, s + by))}>` : all;
  });
}
const timeOf = (text: string) => {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/.exec(text.trim());
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number((m[4] ?? '0').padEnd(3, '0')) / 1000 : NaN;
};

/** One edge of a cue dragged to `at` (s): kept inside its room and at least MIN_CUE_S long; neighbors reached cut short. */
export function retimeCue(vtt: Vtt, id: string, edge: 'start' | 'end', at: number): Vtt {
  const cues = [...vtt.cues].sort(byStart);
  const i = cues.findIndex((c) => c.id === id);
  if (i < 0) return vtt;
  const cue = cues[i]!;
  const { lo, hi } = room(cues, i);
  const next = edge === 'start'
    ? { ...cue, start: round(Math.min(Math.max(at, lo), Math.max(lo, cue.end - MIN_CUE_S))) }
    : { ...cue, end: round(Math.max(Math.min(at, hi), Math.min(hi, cue.start + MIN_CUE_S))) };
  cues[i] = next;
  return { ...vtt, cues: cutAround(cues, new Set([id])).sort(byStart) };
}

/**
 * The cues `ids` moved together by `by` seconds: none before 0, none past what keeps a neighbor MIN_CUE_S long (the
 * whole group stops there); neighbors reached cut short, words moved with their cues.
 */
export function moveCues(vtt: Vtt, ids: ReadonlySet<string>, by: number): Vtt {
  const cues = [...vtt.cues].sort(byStart);
  const moving = cues.filter((c) => ids.has(c.id));
  if (!moving.length || !by) return vtt;
  let lo = -Infinity, hi = Infinity;
  for (const c of moving) {
    const r = room(cues, cues.indexOf(c), ids);
    lo = Math.max(lo, r.lo - c.start);
    hi = Math.min(hi, r.hi - c.end);
  }
  const d = round(Math.min(Math.max(by, lo), hi));
  if (!d) return vtt;
  const moved = cues.map((c) => (ids.has(c.id) ? { ...c, start: round(c.start + d), end: round(c.end + d), text: shifted(c.text, d) } : c));
  return { ...vtt, cues: cutAround(moved, ids).sort(byStart) };
}

/**
 * Cues of one file apart again after an edit: one that stayed is cut short where one `moved` reaches it, as a move
 * cuts it; one that would be left shorter than MIN_CUE_S stays whole under it instead (two cues at once, nothing lost).
 */
export function keepApart(cues: readonly VttCue[], moved: ReadonlySet<string>): VttCue[] {
  const list = [...cues];
  return cutAround(list, moved).map((c, i) => (c.end - c.start < MIN_CUE_S - 1e-9 ? list[i]! : c)).sort(byStart);
}

/** Where a cue split at `at` would be (inside it, MIN_CUE_S each side). */
export const canSplit = (cue: VttCue, at: number) => at - cue.start >= MIN_CUE_S && cue.end - at >= MIN_CUE_S;

/* Two separately written Korean words need a space. A cut within one word does not. Keep that distinction
   through a save in an ordinary WebVTT note, without changing the displayed text, its tags or its timings. */
const WORD_CUT = 'NOTE OpenFilm word cut ';
const wordCut = (left: string, right: string) => WORD_CUT + JSON.stringify([left, right]);

/** The part after a split inherits the old end of the word. After a merge the retained cue inherits it. */
export function editWordCuts(vtt: Vtt, removed: ReadonlySet<string>, from?: string, to?: string): string[] {
  return vtt.notes.flatMap((note) => {
    if (!note.startsWith(WORD_CUT)) return [note];
    let pair: unknown;
    try { pair = JSON.parse(note.slice(WORD_CUT.length)); } catch { return [note]; }
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every((v) => typeof v === 'string')) return [note];
    const [left, right] = pair;
    if (removed.has(right)) return [];
    if (left === from && to) return [wordCut(to, right)];
    return removed.has(left) ? [] : [note];
  });
}

/** Cut assigns the right half its final id on placement, which can differ from splitCue's temporary id. */
export function splitNotes(vtt: Vtt, id: string, next: string, original: string, left: string, right: string): string[] {
  const notes = editWordCuts(vtt, new Set(), id, next);
  const a = cuePlain(left), b = cuePlain(right);
  if (/\p{Script=Hangul}$/u.test(a) && /^\p{Script=Hangul}/u.test(b) && original.trim() === a + b) notes.push(wordCut(id, next));
  return notes;
}

/**
 * A cue cut in two at `at` (s): with timed words, the words said before it on the first; else its text cut where the
 * time is through it. Either way the words keep their looks (cutCueText). The second half is a new cue, with the
 * first one's settings.
 */
export function splitCue(vtt: Vtt, id: string, at: number): { vtt: Vtt; id: string | null } {
  const cue = vtt.cues.find((c) => c.id === id);
  if (!cue || !canSplit(cue, at)) return { vtt, id: null };
  const said = stampsOf(cue.text).find((s) => s.s >= at);
  let k: number;
  if (said && said.at > 0) k = said.at;
  else {
    const plain = cuePlain(cue.text);
    k = cutIndex(plain, (at - cue.start) / (cue.end - cue.start)) || Math.ceil(plain.length / 2);
    /* a cut between a surrogate pair's halves would write half a character into each cue */
    if (/[\uD800-\uDBFF]/.test(plain[k - 1] ?? '')) k -= 1;
  }
  const { left, right } = cutCueText(cue.text, k);
  const nid = freshId(vtt);
  const cues = vtt.cues.flatMap((c) => (c.id === id
    ? [{ ...c, end: round(at), text: left || ' ' }, { ...c, id: nid, start: round(at), text: right || ' ' }]
    : [c]));
  return { vtt: { ...vtt, notes: splitNotes(vtt, id, nid, cuePlain(cue.text), left, right), cues: cues.sort(byStart) }, id: nid };
}

/**
 * A cue cut in two where its words are (Enter pressed in them): `words` as the person has them now (corrected,
 * perhaps), cut at `at`, a place in them. What is before stays on the cue, what is after is a new cue with its
 * settings and its own look. The words are the cue's own text corrected as setCueText corrects it, so a look on some
 * of them (`<c.em>`, word art) and their times stay where the correction did not reach (cutCueText). Where a word
 * after the cut is timed, the cut is at its time; else the time between the timed words around it (the cue's start
 * and end) is shared out as the characters are. Null id: nothing on one side of it, or a cue too short to be two.
 */
export function splitCueAtWords(vtt: Vtt, id: string, words: string, at: number): { vtt: Vtt; id: string | null } {
  const cue = vtt.cues.find((c) => c.id === id);
  const before = words.slice(0, at).trim(), after = words.slice(at).trim();
  if (!cue || !before || !after) return { vtt, id: null };
  const text = correctedText(cue.text, words);
  let left: string, right: string, time: number;
  if (cuePlain(text) === words) {
    const cut = cutCueText(text, at);
    ({ left, right } = cut);
    time = cutTime(text, cue, cut.end, cut.start);
  } else {
    /* words the correction could not lay on the text as written (a blank line closed up): as typed, untimed */
    left = cueEscape(before);
    right = cueEscape(after);
    const n = [...before].length;
    time = cue.start + (cue.end - cue.start) * (n / (n + [...after].length));
  }
  time = round(Math.min(Math.max(time, cue.start + MIN_CUE_S), cue.end - MIN_CUE_S));
  if (!canSplit(cue, time)) return { vtt, id: null };
  const nid = freshId(vtt);
  const cues = vtt.cues.flatMap((c) => (c.id === id
    ? [{ ...c, end: time, text: left }, { ...c, id: nid, start: time, text: right }]
    : [c]));
  const own = cueRule(vtt, `::cue(#${id})`);
  const out: Vtt = { ...vtt, notes: splitNotes(vtt, id, nid, words, left, right), cues: cues.sort(byStart) };
  return { vtt: Object.keys(own).length ? setCueRule(out, `::cue(#${nid})`, own) : out, id: nid };
}

/**
 * Two cues' texts as one, their tags kept: a space between words, none next to Chinese or Japanese (judged by their
 * words, not a tag at the edge), none for a cue with no words. Where words are timed, the second's first words are
 * timed at its start, not said with the first's last word.
 */
function joinedText(first: VttCue, second: VttCue, withinWord: boolean): string {
  const a = cuePlain(first.text), b = cuePlain(second.text);
  if (!b.trim()) return first.text;
  if (!a.trim()) return second.text;
  const lead = piecesOf(second.text).find((p) => p.text != null || tagOf(p.raw).stamp != null);
  const timed = stampsOf(first.text).length > 0 || stampsOf(second.text).length > 0;
  return `${first.text}${withinWord ? '' : joiner(a, b)}${timed && lead?.text != null ? `<${vttTime(second.start)}>` : ''}${second.text}`;
}

/**
 * Two cues as one: from the first's start to the second's end, their words joined (joinedText), with the first's id,
 * settings and own look; the second's own look goes with it.
 */
export function mergeCues(vtt: Vtt, a: string, b: string): Vtt {
  const one = vtt.cues.find((c) => c.id === a), two = vtt.cues.find((c) => c.id === b);
  if (!one || !two || one === two) return vtt;
  const [first, second] = one.start <= two.start ? [one, two] : [two, one];
  const withinWord = vtt.notes.includes(wordCut(first.id, second.id));
  const notes = editWordCuts(vtt, new Set([second.id]), second.id, first.id);
  const merged = { ...first, start: Math.min(first.start, second.start), end: Math.max(first.end, second.end), text: joinedText(first, second, withinWord) };
  const out = { ...vtt, notes, cues: vtt.cues.filter((c) => c !== second).map((c) => (c === first ? merged : c)) };
  return second.id === first.id ? out : setCueRule(out, `::cue(#${second.id})`, null);
}

/**
 * A cue and the one before it (`previous`: Backspace at the start of its words) or after it (`next`: Delete at
 * their end) as one (mergeCues), the first of them kept. With its id and where the caret goes in its words: where the
 * second one's words now begin (`previous`), or where the first one's end (`next`). Null id: no cue on that side.
 */
export function joinCue(vtt: Vtt, id: string, side: 'previous' | 'next'): { vtt: Vtt; id: string | null; at: number } {
  const cues = [...vtt.cues].sort(byStart);
  const i = cues.findIndex((c) => c.id === id);
  const other = i < 0 ? undefined : cues[side === 'previous' ? i - 1 : i + 1];
  if (!other) return { vtt, id: null, at: 0 };
  const [first, second] = side === 'previous' ? [other, cues[i]!] : [cues[i]!, other];
  const out = mergeCues(vtt, first.id, second.id);
  const words = cuePlain(out.cues.find((c) => c.id === first.id)!.text);
  const head = cuePlain(first.text), tail = cuePlain(second.text);
  const at = side === 'previous'
    ? (tail.trim() ? words.length - tail.length : words.length)
    : (head.trim() ? head.length : 0);
  return { vtt: out, id: first.id, at };
}

/** The cues `ids` taken out, and their own style rules with them. */
export function removeCues(vtt: Vtt, ids: ReadonlySet<string>): Vtt {
  let out: Vtt = { ...vtt, notes: editWordCuts(vtt, ids), cues: vtt.cues.filter((c) => !ids.has(c.id)) };
  for (const id of ids) out = setCueRule(out, `::cue(#${id})`, null);
  return out;
}

/**
 * A new cue at `at` (s) for NEW_CUE_S or up to the next cue or `until` (the film's end: a cue past it is never
 * seen); null when one is there or there is no room.
 */
export function addCue(vtt: Vtt, at: number, text: string, until = Infinity): { vtt: Vtt; id: string } | null {
  if (vtt.cues.some((c) => c.start <= at && at < c.end)) return null;
  const next = Math.min(until, ...vtt.cues.filter((c) => c.start > at).map((c) => c.start));
  const end = Math.min(at + NEW_CUE_S, next);
  if (end - at < MIN_CUE_S) return null;
  const id = freshId(vtt);
  /* settings like its neighbor's before it (its region, its place), so it shows where the others do */
  const near = [...vtt.cues].sort(byStart).filter((c) => c.start <= at).at(-1) ?? vtt.cues[0];
  const cue: VttCue = { id, start: round(at), end: round(end), settings: near?.settings ?? '', text: cueEscape(text) };
  return { vtt: { ...vtt, cues: [...vtt.cues, cue].sort(byStart) }, id };
}

/**
 * A correction inside one text span keeps the tags and timestamps around it. Find the changed characters in the
 * plain words, then change only that span in the payload. Work in code points so an emoji is never half replaced.
 * A rewrite across spans becomes plain text as before: its words no longer have known times or inline styles.
 */
function correctedText(payload: string, text: string): string {
  const plain = cuePlain(payload);
  if (plain === text) return payload;
  if (!text) return ' ';
  const before = [...plain], after = [...text];
  let first = 0, last = 0;
  while (first < before.length && first < after.length && before[first] === after[first]) first += 1;
  while (last < before.length - first && last < after.length - first
    && before[before.length - last - 1] === after[after.length - last - 1]) last += 1;
  const from = before.slice(0, first).join('').length;
  const to = plain.length - before.slice(before.length - last).join('').length;
  const replacement = after.slice(first, after.length - last).join('');
  let offset = 0;
  /* Match the same text spans as cueNodes (a tag's inside stops at the next '<' too, so many '<' and no '>' are read
     once); cuePlain decodes their entities before comparing character offsets. */
  for (const m of payload.matchAll(/<[^<>]*>|([^<]+)/g)) {
    if (m[1] == null) continue;
    const span = cuePlain(m[1]), end = offset + span.length;
    /* At a boundary an insertion belongs to the next span, except when appending to the end of the cue. */
    if (from >= offset && to <= end && (from < end || end === plain.length)) {
      const changed = span.slice(0, from - offset) + replacement + span.slice(to - offset);
      return payload.slice(0, m.index!) + cueEscape(changed) + payload.slice(m.index! + m[0].length);
    }
    offset = end;
  }
  return cueEscape(text);
}

/** A cue's words corrected, keeping timing and inline styling when the correction stays inside one text span. */
export function setCueText(vtt: Vtt, id: string, text: string): Vtt {
  const cue = vtt.cues.find((c) => c.id === id);
  if (!cue || cuePlain(cue.text) === text) return vtt;
  const cues = vtt.cues.map((c) => c === cue ? { ...c, text: correctedText(c.text, text) } : c);
  return { ...vtt, notes: editWordCuts(vtt, new Set([id])), cues };
}

/** A cue's settings changed (a null value takes one out). */
export function setCueSettings(vtt: Vtt, ids: ReadonlySet<string>, settings: (s: string) => string): Vtt {
  return { ...vtt, cues: vtt.cues.map((c) => (ids.has(c.id) ? { ...c, settings: settings(c.settings) } : c)) };
}

/* ── where cues sit: moved on the picture ── */

/** A box on the frame, % of it. */
export type CueBox = { left: number; top: number; width: number; height: number };

const r1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Where a cue's box is, % of the frame, as its settings lay it out (its height one line, which drawn it may not be). */
function laidOut(vtt: Vtt, cue: VttCue): CueBox {
  const regions = new Map(vtt.regions.map((b) => regionBox(b)).map((b) => [b.id, b]));
  const at = cueLayout(cue.settings, new Set(regions.keys()));
  const height = CAPTION_LINE_PCT;
  if (at.mode === 'region') {
    const b = regions.get(at.region!)!;
    return { ...cueFrameSpan(at, b), top: b.top + b.height - height, height };
  }
  if (at.mode === 'auto') return { left: at.left, top: 96 - height, width: at.width, height };
  const top = at.top ?? 100 - (at.bottom ?? 0) - height;
  return { left: at.left, top: top + (at.shift ? (at.shift / 100) * height : 0), width: at.width, height };
}

/** A box moved by (dx, dy) and kept on the frame: centered where it lands, narrowed as an edge comes near. */
function moved(box: CueBox, dx: number, dy: number): CueBox {
  const cx = clamp(box.left + box.width / 2 + dx, 5, 95);
  const width = Math.min(box.width, 2 * Math.min(cx, 100 - cx));
  const top = clamp(box.top + dy, 0, 100 - box.height);
  return { left: cx - width / 2, top, width, height: box.height };
}

/**
 * Cues moved on the picture by (dx, dy), % of the frame: the ones in `ids`, or every cue (null). Every cue in one
 * region, all moving, moves its region; else each is placed where it lands, out of any region, by its bottom edge
 * (`line:…%,end`, so a second line grows upward), its middle (`position:…%,center`) and its width (`size`).
 * `drawn` has the boxes of the cues on the picture now, as drawn; the others are where their settings put them.
 */
export function placeCues(vtt: Vtt, ids: ReadonlySet<string> | null, dx: number, dy: number, drawn: ReadonlyMap<string, CueBox> = new Map()): Vtt {
  const regionIds = new Set(vtt.regions.map((b) => regionSettings(b).id ?? ''));
  const inRegion = vtt.cues.map((c) => cueLayout(c.settings, regionIds)).map((at) => (at.mode === 'region' ? at.region ?? null : null));
  const one = inRegion[0];
  if (!ids && one && inRegion.every((r) => r === one)) {
    return {
      ...vtt,
      regions: vtt.regions.map((block) => {
        const s = regionSettings(block);
        if (s.id !== one) return block;
        const b = regionBox(block);
        const to = moved(b, dx, dy);
        const [rx = 0, ry = 100] = String(s.regionanchor ?? '0%,100%').split(',').map((v) => Number.parseFloat(v));
        const set: Record<string, string> = {
          ...s, width: `${r1(to.width)}%`,
          viewportanchor: `${r1(to.left + (rx / 100) * to.width)}%,${r1(to.top + (ry / 100) * to.height)}%`,
        };
        if (!s.regionanchor) set.regionanchor = '0%,100%';
        return Object.entries(set).map(([k, v]) => `${k}:${v}`).join('\n');
      }),
    };
  }
  return {
    ...vtt,
    cues: vtt.cues.map((c) => {
      if (ids && !ids.has(c.id)) return c;
      const to = moved(drawn.get(c.id) ?? laidOut(vtt, c), dx, dy);
      return { ...c, settings: withSettings(c.settings, { region: null, line: `${r1(to.top + to.height)}%,end`, position: `${r1(to.left + to.width / 2)}%,center`, size: `${r1(to.width)}%` }) };
    }),
  };
}

/**
 * Cues made `width` wide (% of the frame) about their middle, as a frame's side is dragged on the picture: the ones in
 * `ids`, or every cue (null). Every cue in one region, all of them, widens the region; else each is placed as it
 * stands, out of any region, at that width (`size`), its words wrapping to it. `drawn`: as placeCues.
 */
export function resizeCues(vtt: Vtt, ids: ReadonlySet<string> | null, width: number, drawn: ReadonlyMap<string, CueBox> = new Map()): Vtt {
  const w = clamp(width, 5, 100);
  const regionIds = new Set(vtt.regions.map((b) => regionSettings(b).id ?? ''));
  const inRegion = vtt.cues.map((c) => cueLayout(c.settings, regionIds)).map((at) => (at.mode === 'region' ? at.region ?? null : null));
  const one = inRegion[0];
  if (!ids && one && inRegion.every((r) => r === one)) {
    return {
      ...vtt,
      regions: vtt.regions.map((block) => {
        const s = regionSettings(block);
        if (s.id !== one) return block;
        const b = regionBox(block);
        const cx = clamp(b.left + b.width / 2, w / 2, 100 - w / 2);
        const [rx = 0, ry = 100] = String(s.regionanchor ?? '0%,100%').split(',').map((v) => Number.parseFloat(v));
        const set: Record<string, string> = { ...s, width: `${r1(w)}%`, viewportanchor: `${r1(cx - w / 2 + (rx / 100) * w)}%,${r1(b.top + (ry / 100) * b.height)}%` };
        if (!s.regionanchor) set.regionanchor = '0%,100%';
        return Object.entries(set).map(([k, v]) => `${k}:${v}`).join('\n');
      }),
    };
  }
  return {
    ...vtt,
    cues: vtt.cues.map((c) => {
      if (ids && !ids.has(c.id)) return c;
      const box = drawn.get(c.id) ?? laidOut(vtt, c);
      const cx = clamp(box.left + box.width / 2, w / 2, 100 - w / 2);
      return { ...c, settings: withSettings(c.settings, { region: null, line: `${r1(box.top + box.height)}%,end`, position: `${r1(cx)}%,center`, size: `${r1(w)}%` }) };
    }),
  };
}

/* ── the look: the STYLE's rules ── */

const norm = (prelude: string) => prelude.replace(/\s+/g, ' ').trim();
/** A one-line block with one space inside each brace: the spaces at its ends made one, in one pass (no expression going back over them). */
const spacedBlock = (block: string) => { const t = block.trim(); return t ? ` ${t} ` : ' '; };

/** A block's parts between its semicolons, not those inside quotes or parentheses (`url(data:image/png;base64,…)`). */
function declarationParts(block: string): string[] {
  const out: string[] = [];
  let depth = 0, from = 0, quote = '';
  for (let i = 0; i < block.length; i++) {
    const ch = block[i]!;
    if (ch === '\\') i++;
    else if (quote) { if (ch === quote) quote = ''; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && !depth) { out.push(block.slice(from, i)); from = i + 1; }
  }
  out.push(block.slice(from));
  return out;
}

/** A rule's declarations, in order (`color: #fff; font-weight: 800` → [['color', '#fff'], …]). */
export function declarationsOf(block: string): [string, string][] {
  const out: [string, string][] = [];
  for (const part of declarationParts(block)) {
    const k = part.indexOf(':');
    if (k > 0) out.push([part.slice(0, k).trim().toLowerCase(), part.slice(k + 1).trim()]);
  }
  return out;
}

/** What the rule `prelude` says (its last declaration of each property), or {} when there is none. */
export function cueRule(vtt: Vtt, prelude: string): Record<string, string> {
  const want = norm(prelude);
  const out: Record<string, string> = {};
  for (const r of cssRules(vtt.styles.join('\n'))) if (norm(r.prelude) === want) for (const [k, v] of declarationsOf(r.block)) out[k] = v;
  return out;
}

/**
 * The rule `prelude` with `set` (a null value takes the property out; `null` for `set` takes the whole rule out). The
 * STYLE is written back as one block, a rule a line; a rule left empty goes.
 */
export function setCueRule(vtt: Vtt, prelude: string, set: Record<string, string | null> | null): Vtt {
  const want = norm(prelude);
  const rules = cssRules(vtt.styles.join('\n'));
  const found = rules.filter((r) => norm(r.prelude) === want);
  if (!found.length && (!set || Object.values(set).every((v) => v == null))) return vtt;
  const merged = new Map(found.flatMap((r) => declarationsOf(r.block)));
  if (set) for (const [k, v] of Object.entries(set)) { if (v == null) merged.delete(k); else merged.set(k, v); }
  else merged.clear();
  const block = [...merged].map(([k, v]) => `${k}: ${v}`).join('; ');
  const kept = rules.filter((r) => !found.includes(r));
  const at = found.length ? rules.indexOf(found[0]!) : -1;
  const line = block ? { prelude: want, block: ` ${block}; ` } : null;
  /* `::cue` first, then the rules for single cues, each where it was */
  const list = [...kept];
  if (line) list.splice(at >= 0 ? Math.min(at, list.length) : want === '::cue' ? 0 : list.length, 0, line);
  const css = list.map((r) => `${norm(r.prelude)} {${r.block.includes('\n') ? r.block : spacedBlock(r.block)}}`).join('\n');
  return { ...vtt, styles: css ? [css] : [] };
}

/**
 * A rule of the file's STYLE set whole, as written (an at-rule: `@keyframes of-in-fade` and its frames), or taken away
 * (null). Where it was, else after the others.
 */
export function setCueBlock(vtt: Vtt, prelude: string, block: string | null): Vtt {
  const want = norm(prelude);
  const rules = cssRules(vtt.styles.join('\n'));
  const at = rules.findIndex((r) => norm(r.prelude) === want);
  const list = rules.filter((r) => norm(r.prelude) !== want);
  if (block != null) list.splice(at >= 0 ? at : list.length, 0, { prelude: want, block: ` ${block.trim()} ` });
  const css = list.map((r) => `${norm(r.prelude)} {${r.block.includes('\n') ? r.block : spacedBlock(r.block)}}`).join('\n');
  return { ...vtt, styles: css ? [css] : [] };
}
