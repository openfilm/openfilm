// @ts-check
/**
 * WebVTT, read and written for everyone who touches a file of it (a transcript of a file's speech, a caption track a
 * plugin keeps): the header, NOTE, REGION and STYLE blocks, and each cue's id, times, settings and text. What is
 * written is the same file, laid out one way: the header, the notes, the regions, the styles, then the cues, a blank
 * line between blocks. A cue's text is kept as written (its tags and timestamps); `cueNodes` reads it as a tree. And a
 * voice-over's transcript made clean of the voice generator's controls (`voiceTranscriptText`).
 *
 * Plain JavaScript with no dependencies: a page imports it as it is.
 */

/** @typedef {{ id: string, start: number, end: number, settings: string, text: string }} VttCue */
/** @typedef {{ header: string, notes: string[], regions: string[], styles: string[], cues: VttCue[] }} Vtt */

const TIME = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/;

/** Seconds from a WebVTT timestamp (`01:02.500`, `1:01:02.500`); NaN when it is not one. */
export function vttSeconds(/** @type {string} */ text) {
  const m = TIME.exec(text.trim());
  if (!m) return NaN;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number((m[4] ?? '0').padEnd(3, '0')) / 1000;
}

/** A WebVTT timestamp, to the millisecond: `00:01:02.500`. */
export function vttTime(/** @type {number} */ seconds) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000), m = Math.floor(ms / 60_000) % 60, s = Math.floor(ms / 1000) % 60;
  const pad = (/** @type {number} */ n, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
}

/**
 * A WebVTT file read: its blocks as they are. Lenient as players are: a block that is not a cue, a note, a region or
 * a style is passed over; a cue without an id gets none (`''`).
 * @param {string} text @returns {Vtt}
 */
export function readVtt(text) {
  const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const header = lines[0]?.startsWith('WEBVTT') ? lines[0] : 'WEBVTT';
  /** @type {Vtt} */
  const out = { header, notes: [], regions: [], styles: [], cues: [] };
  let i = lines[0]?.startsWith('WEBVTT') ? 1 : 0;
  /* the header's own lines, up to the first blank one */
  while (i < lines.length && lines[i].trim() !== '') i++;
  while (i < lines.length) {
    while (i < lines.length && lines[i].trim() === '') i++;
    if (i >= lines.length) break;
    const block = [];
    while (i < lines.length && lines[i].trim() !== '') block.push(lines[i++]);
    const first = block[0];
    if (/^NOTE(\s|$)/.test(first)) { out.notes.push(block.join('\n')); continue; }
    if (first === 'STYLE' || /^STYLE\s/.test(first)) { out.styles.push(block.slice(1).join('\n')); continue; }
    if (first === 'REGION' || /^REGION\s/.test(first)) { out.regions.push(block.slice(1).join('\n')); continue; }
    const at = block.findIndex((l) => l.includes('-->'));
    if (at < 0 || at > 1) continue;
    const [from, rest] = block[at].split('-->');
    const [to, ...settings] = rest.trim().split(/[ \t]+/);
    const start = vttSeconds(from), end = vttSeconds(to);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    out.cues.push({ id: at === 1 ? block[0].trim() : '', start, end, settings: settings.join(' '), text: block.slice(at + 1).join('\n') });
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
  /** @type {Record<string, string>} */
  const out = {};
  for (const part of settings.split(/[ \t]+/)) {
    const k = part.indexOf(':');
    if (k > 0) out[part.slice(0, k)] = part.slice(k + 1);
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

