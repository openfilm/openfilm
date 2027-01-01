// @ts-check
/**
 * WebVTT, read and written for everyone who touches a file of it (a transcript of a file's speech, a caption track a
 * plugin keeps): the header, NOTE, REGION and STYLE blocks, and each cue's id, times, settings and text. What is
 * written is the same file, laid out one way: the header, the notes, the regions, the styles, then the cues, a blank
 * line between blocks. A cue's text is kept as written (its tags and timestamps); `cueNodes` reads it as a tree. How a
 * page draws a file's cues on a picture: its STYLE for the elements drawn (`cueCss`, over `CAPTION_BASE_CSS`), where
 * each cue sits (`cueLayout`), its regions' boxes (`regionBox`), as a film draws its caption tracks and the Community's
 * player draws a film's captions over its stream. And a voice-over's transcript made clean of the voice generator's
 * controls (`voiceTranscriptText`).
 *
 * Plain JavaScript with no dependencies: a page imports it as it is.
 */

/** @typedef {{ id: string, start: number, end: number, settings: string, text: string }} VttCue */
/** @typedef {{ header: string, notes: string[], regions: string[], styles: string[], cues: VttCue[] }} Vtt */

/**
 * The gap between two separately timed words or stretches of speech. Keep Korean word spaces, skip them
 * beside Han or kana, after opening punctuation and before closing punctuation.
 * @param {string} left @param {string} right
 */
export function wordSeparator(left, right) {
  if (!left || !right || /[\s\p{Ps}\p{Pi}]$/u.test(left) || /^[\s\p{Pe}\p{Pf},.!?:;…，。、；：！？]/u.test(right)) return '';
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(left)
    || /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(right)) return '';
  return ' ';
}

const TIME = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/;

/** Seconds from a WebVTT timestamp (`01:02.500`, `1:01:02.500`); NaN when it is not one. */
export function vttSeconds(/** @type {string} */ text) {
  const m = TIME.exec(text.trim());
  if (!m) return NaN;
  const seconds = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  const milliseconds = Number((m[4] ?? '0').padEnd(3, '0'));
  return (seconds * 1000 + milliseconds) / 1000;
}

/** A WebVTT timestamp, to the millisecond: `00:01:02.500`. */
export function vttTime(/** @type {number} */ seconds) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000), m = Math.floor(ms / 60_000) % 60, s = Math.floor(ms / 1000) % 60;
  const pad = (/** @type {number} */ n, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
}

/** The caller has found an arrow. Use the same clock for a cue and a possible missing separator. @param {string} line */
function cueTiming(line) {
  const [from, rest] = line.split('-->');
  const [to, ...settings] = rest.trim().split(/[ \t]+/);
  const start = vttSeconds(from), end = vttSeconds(to);
  return Number.isFinite(start) && Number.isFinite(end) ? { start, end, settings: settings.join(' ') } : null;
}

/**
 * A WebVTT file read: its blocks as they are. Lenient as players are: a block that is not a cue, a note, a region or
 * a style is passed over; a cue without an id gets none (`''`).
 * A format check can ask where a timing line would be skipped or shown as words. Reading stays lenient.
 * @param {string} text
 * @param {(line: number, issue: 'separator' | 'metadata' | 'timing' | 'duration') => void} [report]
 * @returns {Vtt}
 */
export function readVtt(text, report) {
  const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  /* the header ends at a blank line, or at the times of a cue written straight after it, as browsers read it */
  if (lines[0].startsWith('WEBVTT')) {
    while (i < lines.length && lines[i].trim() !== '' && !lines[i].includes('-->')) {
      if (report && /^(STYLE|REGION)\s*$/.test(lines[i])) report(i + 1, 'metadata');
      i++;
    }
  }
  const header = lines.slice(0, i).join('\n') || 'WEBVTT';
  /** @type {Vtt} */
  const out = { header, notes: [], regions: [], styles: [], cues: [] };
  while (i < lines.length) {
    while (i < lines.length && lines[i].trim() === '') i++;
    if (i >= lines.length) break;
    const line = i + 1;
    const block = [];
    while (i < lines.length && lines[i].trim() !== '') block.push(lines[i++]);
    const first = block[0];
    const meta = /^(NOTE|STYLE|REGION)(?:\s|$)/.exec(first)?.[1];
    // Only a timing line at the start, optionally after an ID, can become a cue.
    const at = meta ? -1 : block.findIndex(l => l.includes('-->'));
    if (report) {
      for (let j = at > 1 ? at : at + 1; j < block.length; j++) {
        if (block[j].includes('-->') && cueTiming(block[j])) report(line + j, 'separator');
        if (meta && j > 0 && /^(STYLE|REGION)\s*$/.test(block[j])) report(line + j, 'metadata');
      }
    }
    if (meta === 'NOTE') { out.notes.push(block.join('\n')); continue; }
    if (meta === 'STYLE') { out.styles.push(block.slice(1).join('\n')); continue; }
    if (meta === 'REGION') { out.regions.push(block.slice(1).join('\n')); continue; }
    if (at < 0) report?.(line, 'timing');
    if (at < 0 || at > 1) continue;
    const timing = cueTiming(block[at]);
    if (!timing) { report?.(line + at, 'timing'); continue; }
    if (timing.end <= timing.start) report?.(line + at, 'duration');
    out.cues.push({ id: at === 1 ? block[0].trim() : '', ...timing, text: block.slice(at + 1).join('\n') });
  }
  return out;
}

/** The file that says `vtt`: header, notes, regions, styles, cues. @param {Vtt} vtt */
export function writeVtt(vtt) {
  const blocks = [
    vtt.header || 'WEBVTT',
    ...vtt.notes,
    ...vtt.regions.map((r) => `REGION\n${r}`),
    ...vtt.styles.filter((css) => css.trim()).map((css) => `STYLE\n${css.trim()}`),
    ...vtt.cues.map((c) => `${c.id ? `${c.id}\n` : ''}${vttTime(c.start)} --> ${vttTime(c.end)}${c.settings ? ` ${c.settings}` : ''}\n${c.text || ' '}`),
  ];
  return `${blocks.join('\n\n')}\n`;
}

/* ── a cue's settings ───────────────────────────────────────────────────── */

/** A cue's settings as name → value (`line:40% align:center` → { line: '40%', align: 'center' }). */
export function cueSettings(/** @type {string} */ settings) {
  return settingsOf(settings, false);
}

function settingsOf(/** @type {string} */ settings, /** @type {boolean} */ layout) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const part of settings.split(/[ \t]+/)) {
    const k = part.indexOf(':');
    if (k <= 0) continue;
    const name = part.slice(0, k), value = part.slice(k + 1);
    /* Keep raw settings for editing. In layout a malformed position is ignored, even after a valid one. */
    if (layout && name === 'position') {
      const position = /^(\d+(?:\.\d+)?)%(?:,(?:line-left|center|line-right))?$/.exec(value);
      if (!position || Number(position[1]) > 100) continue;
    }
    out[name] = value;
  }
  return out;
}

/** Settings written back, in the order WebVTT lists them; a null value takes one out. */
export function withSettings(/** @type {string} */ settings, /** @type {Record<string, string | null>} */ set) {
  const now = { ...cueSettings(settings), ...set };
  const order = ['region', 'vertical', 'line', 'position', 'size', 'align'];
  const names = [...order.filter((k) => k in now), ...Object.keys(now).filter((k) => !order.includes(k))];
  return names.filter((k) => now[k] != null && now[k] !== '').map((k) => `${k}:${now[k]}`).join(' ');
}

/** A REGION block's settings (`id:bottom`, `width:80%`…) as name → value. */
export function regionSettings(/** @type {string} */ block) {
  return cueSettings(block.replace(/\n/g, ' '));
}

/* ── a cue's text ───────────────────────────────────────────────────────── */

/**
 * @typedef {{ type: 'text', text: string, t: number | null }} CueText
 * @typedef {{ type: 'tag', tag: string, classes: string[], annotation: string, t: number | null, children: CueNode[] }} CueTag
 * @typedef {CueText | CueTag} CueNode
 */

const TAGS = new Set(['c', 'i', 'b', 'u', 'ruby', 'rt', 'v', 'lang']);
const ENTITIES = /** @type {Record<string, string>} */ (Object.assign(Object.create(null), { amp: '&', lt: '<', gt: '>', nbsp: ' ', lrm: '‎', rlm: '‏', quot: '"', apos: "'" }));
const unescape = (/** @type {string} */ s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
  if (e[0] === '#') {
    const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : all;
  }
  return ENTITIES[e.toLowerCase()] ?? all;
});

/**
 * A cue's text as WebVTT reads it: text, and the spans `c`, `i`, `b`, `u`, `ruby`, `rt`, `v` and `lang` with their
 * classes and annotation (a voice's name, a language). Each node has the time of the timestamp before it (`t`, null
 * before the first): what `:past` and `:future` look at. Any other tag is passed over, its text kept.
 * @param {string} text @returns {CueNode[]}
 */
export function cueNodes(text) {
  /** @type {CueNode[]} */
  const root = [];
  /** @type {CueTag[]} */
  const open = [];
  let t = /** @type {number | null} */ (null);
  const here = () => (open.length ? open[open.length - 1].children : root);
  /* a tag's inside stops at the next '<' too, so text with many '<' and no '>' is read once, not again from each '<' */
  const re = /<([^<>]*)>|([^<]+)/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[2] != null) { here().push({ type: 'text', text: unescape(m[2]), t }); continue; }
    const inner = m[1].trim();
    if (/^\d/.test(inner)) { const s = vttSeconds(inner); if (Number.isFinite(s)) t = s; continue; }
    if (inner.startsWith('/')) {
      const name = inner.slice(1).trim();
      const k = open.map((o) => o.tag).lastIndexOf(name);
      if (k >= 0) open.length = k;
      continue;
    }
    const [head, ...rest] = inner.split(/[ \t]+/);
    const [tag, ...classes] = head.split('.');
    if (!TAGS.has(tag)) continue;
    /** @type {CueTag} */
    const node = { type: 'tag', tag, classes: classes.filter(Boolean), annotation: unescape(rest.join(' ')), t, children: [] };
    here().push(node);
    open.push(node);
  }
  return root;
}

/** A cue's text without its tags and timestamps: what it says. */
export function cuePlain(/** @type {string} */ text) {
  /** @type {(nodes: CueNode[]) => string} */
  const walk = (nodes) => nodes.map((n) => (n.type === 'text' ? n.text : walk(n.children))).join('');
  return walk(cueNodes(text));
}

/** Text for a cue's payload, escaped (`<`, `&` as entities; a blank line, which would end the cue, closed up). */
export function cueEscape(/** @type {string} */ text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n\s*\n/g, '\n');
}

/* The inline controls offered in Studio's voice generator. Other angle-bracket text can be dialogue. */
const VOICE_CONTROL = String.raw`\s*(?:break\s+time|(?:speed|volume)\s+ratio|emotion\s+value)\s*=\s*(?:"[^"<>]*"|'[^'<>]*')\s*\/\s*`;
const AUDIO_TAG = new RegExp(String.raw`\[[a-z][a-z '-]{1,30}\]|<${VOICE_CONTROL}>`, 'g');
const ESCAPED_VOICE_CONTROL = new RegExp(`&lt;${VOICE_CONTROL}&gt;`, 'g');

/**
 * Remove performance tags spanning multiple tokens while keeping each fragment in its original part.
 * @param {readonly string[]} parts @param {string} [separator] @param {RegExp} [pattern]
 */
export function stripAudioTagParts(parts, separator = ' ', pattern = AUDIO_TAG) {
  const matches = parts.join(separator).matchAll(pattern);
  let tag = matches.next().value;
  if (!tag) return parts;
  let offset = 0;
  return parts.map((part) => {
    const end = offset + part.length;
    let from = offset;
    let kept = '';
    while (tag && tag.index < end) {
      if (tag.index > from) kept += part.slice(from - offset, tag.index - offset);
      const tagEnd = tag.index + tag[0].length;
      from = Math.max(from, tagEnd);
      if (tagEnd > end) break;
      tag = matches.next().value;
    }
    kept += part.slice(from - offset);
    offset = end + separator.length;
    return kept;
  });
}

/**
 * Older voice-over sidecars escaped the controls as dialogue and could split them across cues. Clean the payload
 * as one stream, keeping WebVTT tags and timestamps outside the text used to match the controls.
 * @param {string} path @param {string} body
 */
export function voiceTranscriptText(path, body) {
  if (!path.startsWith('assets/audio/vo/') || !body.includes('&lt;')) return body;
  const vtt = readVtt(body);
  const payloads = vtt.cues.map((cue) => cue.text.split(/(<[^>]*>)/g));
  const parts = payloads.flatMap((payload) => [...payload.filter((_, i) => i % 2 === 0), '\n']);
  const cleaned = stripAudioTagParts(parts, '', ESCAPED_VOICE_CONTROL);
  if (cleaned === parts) return body;
  let at = 0;
  vtt.cues = vtt.cues.flatMap((cue, i) => {
    const text = payloads[i].map((part, j) => j % 2 === 0 ? cleaned[at++] : part).join('');
    at += 1; // cue separator
    if (text === cue.text) return [cue];
    return cuePlain(text).trim() ? [{ ...cue, text }] : [];
  });
  return writeVtt(vtt);
}

/* ── its CSS ────────────────────────────────────────────────────────────── */

/** Last index of a quoted string or escaped character. Punctuation inside is never CSS syntax.
 * @param {string} text @param {number} i */
function literalEnd(text, i) {
  const quote = text[i];
  if (quote === '\\') return i + 1;
  if (quote !== '"' && quote !== "'") return i;
  while (++i < text.length) {
    if (text[i] === quote || /[\r\n\f]/.test(text[i])) break;
    if (text[i] === '\\') i++;
  }
  return i;
}

/**
 * Drop comments in one pass, leaving strings and an unterminated comment intact.
 * @param {string} css
 */
function withoutComments(css) {
  if (!css.includes('/*')) return css;
  let out = '', from = 0;
  for (let i = 0; i < css.length; i++) {
    if (!css.startsWith('/*', i)) { i = literalEnd(css, i); continue; }
    const close = css.indexOf('*/', i + 2);
    if (close < 0) break;
    out += css.slice(from, i);
    from = close + 2;
    i = close + 1;
  }
  return out + css.slice(from);
}

/**
 * The top-level pieces of a style sheet: each rule's prelude and block, an at-rule's too (`@keyframes`, `@media`,
 * `@font-face`), comments dropped.
 * @param {string} css @returns {{ prelude: string, block: string }[]}
 */
export function cssRules(css) {
  const out = [];
  const text = withoutComments(css);
  let i = 0;
  while (i < text.length) {
    let open = i;
    while (open < text.length && text[open] !== '{') open = literalEnd(text, open) + 1;
    if (open >= text.length) break;
    const prelude = text.slice(i, open).trim();
    let depth = 1, j = open + 1;
    for (; j < text.length && depth; j++) {
      if (text[j] === '{') depth++;
      else if (text[j] === '}') depth--;
      else j = literalEnd(text, j);
    }
    out.push({ prelude, block: text.slice(open + 1, j - 1) });
    i = j;
  }
  return out;
}

/** Splits a selector list at its top-level commas (not those inside `::cue(…)` or `:is(…)`). */
function selectorList(/** @type {string} */ list) {
  const out = [];
  let depth = 0, from = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === '(') depth++;
    else if (list[i] === ')') depth--;
    else if (list[i] === ',' && !depth) { out.push(list.slice(from, i).trim()); from = i + 1; }
    else i = literalEnd(list, i);
  }
  out.push(list.slice(from).trim());
  return out.filter(Boolean);
}

/** A selector inside `::cue(…)`, for the elements the page draws: an id is the cue's, `:past`/`:future` classes. */
function inner(/** @type {string} */ sel) {
  // CSS strings and identifiers share escape syntax. Keep it intact, including the optional space
  // after up to six hex digits. The browser resolves it once, when matching the attribute.
  const token = /#((?:[\w\P{ASCII}-]|\\(?:[\da-fA-F]{1,6}[ \t\r\n\f]?|[^\r\n\f]))+)|:(past|future)(?![\w\P{ASCII}\\-])/uy;
  let out = '', from = 0;
  for (let i = 0; i < sel.length; i++) {
    if (sel[i] !== '#' && sel[i] !== ':') { i = literalEnd(sel, i); continue; }
    token.lastIndex = i;
    const match = token.exec(sel);
    if (!match) continue;
    out += sel.slice(from, i) + (match[1] ? '[data-cue-id="' + match[1] + '"]' : '.' + match[2]);
    from = token.lastIndex;
    i = from - 1;
  }
  return out + sel.slice(from);
}

/**
 * A caption track's STYLE (all its blocks' CSS) for the page that draws it, inside `scope` (a selector of the
 * track's layer): `::cue` is each cue's text, `::cue(X)` the cue whose id X names or the spans inside it that X
 * matches. Rules without `::cue` (`@keyframes`, `@font-face`) are kept as they are; `@media` is read inside.
 * @param {string} css @param {string} scope @returns {string}
 */
export function cueCss(css, scope) {
  const out = [];
  for (const { prelude, block } of cssRules(css)) {
    if (/^@media\b/i.test(prelude) || /^@supports\b/i.test(prelude)) { out.push(`${prelude} {\n${cueCss(block, scope)}\n}`); continue; }
    if (prelude.startsWith('@')) { out.push(`${prelude} {${block}}`); continue; }
    const selectors = selectorList(prelude).flatMap((sel) => {
      const m = /^(.*?)::cue(?:\((.*)\))?(.*)$/s.exec(sel);
      if (!m) return [];
      const [, before, arg, after] = m;
      const lead = `${scope} ${before.trim()}`.trim();
      if (arg == null) return [`${lead} .cue-text${after}`];
      const x = inner(arg.trim());
      return [`${lead} .cue-text:is(${x})${after}`, `${lead} .cue-text :is(${x})${after}`];
    });
    if (selectors.length) out.push(`${selectors.join(',\n')} {${block}}`);
  }
  return out.join('\n');
}

/**
 * How every caption is drawn before its file's STYLE says otherwise: WebVTT's own default (white on black, 5% of the
 * frame's height), laid over the picture without taking clicks. A cue's text (`.cue-text`, what `::cue` styles) holds
 * its words (`.cue-words`). The library text's variables style them as they style a text (library/text/text): font,
 * size, weight, color, fill, outline, shadow, glow, box, spacing, and how they come in, move and go out (its motions,
 * `__film/caption-text.css`), on the cue's own time (`--clip-length` its length). Plain CSS in `::cue` overrides them.
 * An outline and a shadow are drawn over a fill under the same letters: with either, the page that draws them writes the
 * words twice (`data-layers`), once with those (`.cue-under`) and once over it with the fill (`.cue-over`). It also says
 * how far slanted letters lean out of the words' box, for the fill to reach them (`--lean`), and what lines set closer
 * or wider than these lack or have over the first and under the last (`--tight`, `--loose`): space between lines only.
 * Words in a font the browser does not slant when they are to lean are slanted by it (`.cue-lean`).
 */
export const CAPTION_BASE_CSS = `
[data-film-captions] { position: absolute; inset: 0; pointer-events: none; overflow: hidden; container-type: size; }
[data-film-captions] .cue { position: absolute; box-sizing: border-box; text-align: center; white-space: pre-line; }
[data-film-captions] .cue-auto { position: absolute; left: 0; right: 0; bottom: 4%; display: flex; flex-direction: column; align-items: center; gap: .2em; }
[data-film-captions] .cue-auto > .cue { position: relative; width: 100%; }
[data-film-captions] .cue-region { position: absolute; display: flex; flex-direction: column; justify-content: flex-end; overflow: hidden; }
[data-film-captions] .cue-region > .cue { position: relative; width: 100%; }
/* a caption taller than its region's lines (large type, a box around the words) is shown whole: the page that draws it says so */
[data-film-captions] .cue-region[data-tall] { overflow: visible; }
/* The words wrap inside their own animation box. Give the background its full height even on a multi-line cue. */
[data-film-captions] .cue-text { display: inline-block; box-sizing: border-box; max-width: 100%; overflow-wrap: anywhere;
  color: var(--color, #fff); background: var(--box, rgba(0, 0, 0, .8)); padding: var(--box-pad, 0 .25em);
  border-radius: var(--box-radius, 0); font-family: var(--font, sans-serif); font-size: var(--size, 5cqh); font-weight: var(--weight, normal);
  font-style: var(--italic, normal); letter-spacing: var(--spacing, normal); line-height: 1.25;
  -webkit-text-stroke: var(--stroke, 0) var(--stroke-color, transparent); paint-order: stroke fill; text-shadow: var(--shadow, none);
  -webkit-box-decoration-break: clone; box-decoration-break: clone; }
[data-film-captions] .cue-words, [data-film-captions] .cue-over { display: inline-block;
  background: var(--fill, none) center / 100% calc(100% - 2 * var(--loose, 0px)) no-repeat; -webkit-background-clip: text; background-clip: text;
  padding: var(--tight, 0) var(--lean, 0); margin: calc(-1 * var(--loose, 0px)) calc(-1 * var(--lean, 0px)); }
[data-film-captions] .cue-lean { display: inline-block; transform: skewX(-14deg); }
[data-film-captions] :is(.cue-lean, .cue-words, .cue-words [data-t], .cue-over, .cue-under) { text-decoration: inherit; }
[data-film-captions] .cue-words[data-layers] { position: relative; isolation: isolate; background: none; }
[data-film-captions] .cue-over { margin: calc(-1 * var(--tight, 0px)) calc(-1 * var(--lean, 0px)); -webkit-text-stroke: 0; text-shadow: none; }
[data-film-captions] .cue-under { position: absolute; inset: 0; padding: inherit; z-index: -1; }
[data-film-captions] .cue-words { filter: var(--glow, none);
  animation: var(--in, none) var(--in-time, .5s) cubic-bezier(.2, .8, .2, 1) both,
    var(--loop, none) var(--loop-time, 1.6s) ease-in-out var(--in-time, .5s) infinite,
    var(--out, none) var(--out-time, .4s) cubic-bezier(.6, 0, .8, .2) calc(var(--clip-length, 3600s) - var(--out-time, .4s)) forwards; }
`;

/* ── where a cue sits ───────────────────────────────────────────────────── */

/** How high one line is, % of the frame: the base font (5% of its height) at its line height. */
export const CAPTION_LINE_PCT = 6.25;

const pct = (/** @type {string | undefined} */ v) => { const n = Number(String(v ?? '').replace(/%$/, '')); return String(v ?? '').endsWith('%') && Number.isFinite(n) ? n : null; };

/**
 * Where a cue is drawn, in % of its region when in one, otherwise of the frame: `auto` stacked from the bottom (no
 * `line`), `region` in the region its `region` names, else placed by its `line`. Its width and left edge come from
 * `size` and `position` (no wider than leaves its position where it is), its text's alignment from `align`.
 * @param {string} settings @param {ReadonlySet<string>} [regions] the ids of the file's regions
 * @returns {{ mode: 'auto' | 'region' | 'placed', region?: string, left: number, width: number, align: string, top?: number, bottom?: number, shift?: number }}
 */
export function cueLayout(settings, regions = new Set()) {
  const s = settingsOf(settings, true);
  const align = ['start', 'center', 'end', 'left', 'right'].includes(s.align) ? s.align : 'center';
  const [posValue, posAlignGiven] = (s.position ?? '').split(',');
  const pos = pct(posValue) ?? (align === 'left' || align === 'start' ? 0 : align === 'right' || align === 'end' ? 100 : 50);
  const posAlign = posAlignGiven ?? (align === 'left' || align === 'start' ? 'line-left' : align === 'right' || align === 'end' ? 'line-right' : 'center');
  /* as wide as it can be about its position and stay on the frame: without a `size` too, or a position would say nothing */
  const most = posAlign === 'line-left' ? 100 - pos : posAlign === 'line-right' ? pos : 2 * Math.min(pos, 100 - pos);
  const width = Math.min(most, Math.max(0, pct(s.size) ?? 100));
  const left = posAlign === 'line-left' ? pos : posAlign === 'line-right' ? pos - width : pos - width / 2;
  const textAlign = align === 'start' ? 'left' : align === 'end' ? 'right' : align;
  /* WebVTT takes a cue out of its region for a direction, a line or a size of its own, not for one that says the default */
  const inRegion = !s.vertical && (!s.line || s.line === 'auto') && (pct(s.size) ?? 100) === 100;
  if (s.region && regions.has(s.region) && inRegion) return { mode: 'region', region: s.region, left, width, align: textAlign };
  if (!s.line || s.line === 'auto') return { mode: 'auto', left, width, align: textAlign };
  const [lineValue, lineAlign = 'start'] = s.line.split(',');
  const linePct = pct(lineValue);
  if (linePct != null) {
    if (lineAlign === 'end') return { mode: 'placed', left, width, align: textAlign, bottom: 100 - linePct };
    return { mode: 'placed', left, width, align: textAlign, top: linePct, ...(lineAlign === 'center' ? { shift: -50 } : {}) };
  }
  const n = Math.trunc(Number(lineValue));
  if (!Number.isFinite(n)) return { mode: 'auto', left, width, align: textAlign };
  return n >= 0 ? { mode: 'placed', left, width, align: textAlign, top: n * CAPTION_LINE_PCT } : { mode: 'placed', left, width, align: textAlign, bottom: (-n - 1) * CAPTION_LINE_PCT };
}

/**
 * A REGION block's box, % of the frame: `width`, `lines` tall, its `regionanchor` point put on the frame's
 * `viewportanchor` point (both default to the bottom left).
 * @param {string} block @returns {{ id: string, left: number, top: number, width: number, height: number }}
 */
export function regionBox(block) {
  const s = regionSettings(block);
  const width = pct(s.width) ?? 100;
  const lines = Number.isInteger(Number(s.lines)) ? Number(s.lines) : 3;
  const height = lines * CAPTION_LINE_PCT;
  const point = (/** @type {string | undefined} */ v) => { const [x, y] = String(v ?? '').split(','); return [pct(x) ?? 0, pct(y) ?? 100]; };
  const [rx, ry] = point(s.regionanchor), [vx, vy] = point(s.viewportanchor);
  return { id: s.id ?? '', left: vx - (rx / 100) * width, top: vy - (ry / 100) * height, width, height };
}
