// @ts-check
/**
 * A caption track's file (SPEC §1 Captions): WebVTT on the film's time (the kernel's reading and writing of it, and
 * how its cues are drawn on a picture, their style sheet, their place, their regions: openfilm/kernel/webvtt, given here
 * too, as the Community's player draws them as well). What the film keeps in one: whether it is made of what is said in
 * the film (its notes) and words timed across their cue: the timeline page draws them (timeline.mjs), the edit changes
 * them, an export writes them out.
 *
 * Plain JavaScript: a film page loads it as it is (host.mjs serves it beside the timeline, and the kernel's WebVTT
 * beside it as ./webvtt.mjs).
 */
import { cueEscape, cuePlain, vttTime } from './webvtt.mjs';

export * from './webvtt.mjs';

/** @typedef {import('./webvtt.mjs').VttCue} VttCue */
/** @typedef {import('./webvtt.mjs').Vtt} Vtt */

/**
 * The note at the top of a caption track's file made of what is said in the film (Studio's library): its captions are
 * made again of the speech once the film is cut, where any other track's are left as they are. A WebVTT comment, so
 * every reader takes the file as it always did.
 */
export const SPEECH_NOTE = 'NOTE Captions of what is said in the film, made again of it after cuts.';
/** Whether a caption track's file is made of what is said (SPEECH_NOTE). @param {Vtt} vtt */
export const madeOfSpeech = (vtt) => vtt.notes.some((n) => n.startsWith(SPEECH_NOTE));
/**
 * A short print of cues' words (FNV-1a), not their times: what they said when Studio wrote them. Captions moved with
 * the film are still Studio's; words changed are the person's. @param {readonly VttCue[]} cues
 */
function cuesPrint(cues) {
  /* the same cues read once are asked again each time an editor draws them: printed once */
  const known = printed.get(cues);
  if (known) return known;
  let h = 0x811c9dc5;
  for (const c of cues) {
    const line = `${cuePlain(c.text)}\n`;
    for (let i = 0; i < line.length; i += 1) { h ^= line.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  }
  const print = h.toString(16).padStart(8, '0');
  printed.set(cues, print);
  return print;
}
/** @type {WeakMap<readonly VttCue[], string>} */
const printed = new WeakMap();
/** The note of a file of what is said with these cues: SPEECH_NOTE and their print. @param {readonly VttCue[]} cues */
export const speechNote = (cues) => `${SPEECH_NOTE} ${cuesPrint(cues)}`;
/** Whether a file of what is said has its words as Studio wrote them, not changed by hand since. @param {Vtt} vtt */
export const untouchedSpeech = (vtt) => vtt.notes.includes(speechNote(vtt.cues));
export const CLIPS_NOTE = 'NOTE Of the files ';
/** The note of a file of what some media say: their files (a clip cut in two still speaks from its file). @param {readonly string[]} srcs */
export const clipsNote = (srcs) => `${CLIPS_NOTE}${JSON.stringify(srcs)}`;
/** The media files a file of what is said is made of (clipsNote); null: all that speak. @param {Vtt} vtt @returns {string[] | null} */
export function speechClips(vtt) {
  const note = vtt.notes.find((n) => n.startsWith(CLIPS_NOTE));
  try { const ids = note ? JSON.parse(note.slice(CLIPS_NOTE.length)) : null; return Array.isArray(ids) ? ids.map(String) : null; } catch { return null; }
}


/* a character written as a word of its own (Chinese, Japanese): each is timed apart */
const CJK = '\\u3040-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff';
const UNITS = new RegExp(`\\s+|[${CJK}][^\\s${CJK}\\p{L}\\p{N}]*|[^\\s${CJK}]+`, 'gu');

/**
 * Words with no times of their own (a translation, a line typed in) timed across their cue, each by its length, as a
 * cue's payload: a timestamp before each word (a Chinese or Japanese character is one), the last ending a little
 * before the cue does. What a cue's words lit as said need, where nothing heard them.
 * @param {string} text plain words @param {number} start @param {number} end seconds
 */
export function timedText(text, start, end) {
  /** @type {{ text: string, w: number }[]} */
  const units = [];
  for (const m of text.trim().match(UNITS) ?? []) {
    if (/^\s+$/u.test(m)) { if (units.length) units[units.length - 1].text += m; continue; }
    units.push({ text: m, w: new RegExp(`^[${CJK}]`, 'u').test(m) ? 1 : Math.max(1, [...m].length * 0.35) });
  }
  const total = units.reduce((n, u) => n + u.w, 0);
  if (!total) return cueEscape(text);
  const span = Math.max(0, end - start) * 0.95;
  let at = 0;
  return units.map((u) => { const t = start + (span * at) / total; at += u.w; return `<${vttTime(t)}>${cueEscape(u.text)}`; }).join('');
}
