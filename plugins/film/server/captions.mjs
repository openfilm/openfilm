// @ts-check
/**
 * A film's subtitles: what is said in it, line by line, at the film's own times, made from film.html and the
 * transcripts of its media (a WebVTT beside each file, transcripts.mjs). An agent places voices and footage, the person
 * styles the lines (`.openfilm/subtitles.json`) and corrects their words, and Studio draws them over the picture and into
 * exports.
 *
 * Which clips speak: sound and video clips that have a transcript, when they can be heard (not on a muted track,
 * volume above 0). A clip says the part of its source it plays: a line belongs to a clip when one of its words starts
 * inside the clip's trim, a line cut by the trim keeps only the words inside it, and everything is moved to where the
 * clip sits on the film and scaled by its speed. A cut inside a line, its two sides one after the other on the film (a
 * recording parted to be framed anew, an "um" taken out), leaves the line one subtitle (joinedCues). So subtitles follow every cut, trim, move and speed change with
 * nothing to keep in sync. Speech with no transcript yet is listed as `untranscribed`: Studio transcribes it on the
 * person's word (POST subtitles/transcribe).
 *
 * A transcript keeps whole spoken lines; each is cut into subtitles here, as it becomes cues (subtitle-segments.mjs: one
 * clause per subtitle, one line each, on screen long enough to read). A cue says which piece of which line it is
 * (`line`, `part`), so a correction goes back into those words of that line, and keeps its piece's timed words.
 *
 * Translations: `name.<language>.vtt` beside the transcript, the same lines at the same times; each line carries them
 * (`alt`), cut to follow the original's pieces, and the person's style picks one.
 */
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { clipKind, clipSpan, declarations, filmSecondOf, kindOf, readFilmFile, soundRole } from '../lib/film-doc.mjs';
import { clockFilm } from '../lib/speed-curve.mjs';
import { probe } from 'openfilm/kernel/server/derived';
import { heardWords } from './caption-lines.mjs';
import { readProjectFilm } from './film.mjs';
import { HttpError, json, readJson } from 'openfilm/kernel/server/http';
import { TOOL_DIR } from 'openfilm/kernel/server/projects';
import { filmSubtitleLanguageOf, filmSubtitleLanguagesIn, isFilmSubtitleLanguage, parseFilmSubtitleStyle, sameFilmSubtitleLanguage } from './film-subtitle.mjs';
import { writeAtomic } from 'openfilm/kernel/server/atomic';
import { inProject } from 'openfilm/kernel/server/files';
import { alignTranslation, segmentLine, subtitleEnd, umIsWord } from 'openfilm/kernel/server/subtitle-segments';
import { readTranscript, setLine, transcriptIsCurrent, translationsOf, writeTranscript } from 'openfilm/kernel/server/transcripts';
import { KEYWORD, keywordSpans } from '../lib/caption-keywords.mjs';
import { cssRules, cuePlain, cueSettings, readVtt, regionBox } from '../lib/captions.mjs';

export { spokenLines, stripAudioTags } from 'openfilm/kernel/server/transcripts';
export { SUBTITLE_SEGMENT_RULES } from 'openfilm/kernel/server/subtitle-segments';

/** @typedef {import('./film-subtitle.mjs').FilmSubtitleCue} FilmSubtitleCue @typedef {import('./film-subtitle.mjs').FilmSubtitleStyle} FilmSubtitleStyle */
/** @typedef {{ token: string, startSec: number, endSec?: number }} Word */
/** @typedef {import('openfilm/kernel/server/transcripts').SpokenLine} SpokenLine */

export const SUBTITLE_STYLE_FILE = `${TOOL_DIR}/subtitles.json`;

/** A visible, explicitly declared subtitle file required by the export. */
export class CaptionSourceError extends Error {
  /** @param {string} source @param {number} track @param {'location' | 'missing' | 'unreadable'} reason */
  constructor(source, track, reason) {
    super(`Caption track ${track}: ${source} (${reason})`);
    this.detail = { source, track, reason };
  }
}

export class CaptionError extends Error {
  /** @param {string} message @param {number} status @param {string} [code] */
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

/** @param {string} path @returns {Promise<Record<string, unknown> | null>} */
async function jsonObject(path) {
  try {
    const value = JSON.parse(await readFile(path, 'utf8'));
    return isRecord(value) ? value : null;
  } catch { return null; }
}

/* ── lines → the film's subtitles ────────────────────────────────────────── */

/** Shorter than this is the scrap of a line cut by a trim, not speech. */
export const MIN_CAPTION_MS = 300;
/** A word counts as inside a trim within this much. */
const SLACK_MS = 60;
const EDGE_PUNCT = /^[\s，,、。．.；;：:！!？?…]+|[\s，,、；;：:]+$/g;
const HAS_WORD = /[\p{L}\p{N}]/u;
const LEAD_PUNCT = /^[\s，,、。．.；;：:！!？?…]+/;
/* standalone fillers (Chinese e, en, e; uh, um) are not printed; sentence particles that carry meaning are, and so is
   "um" where it is a word (umIsWord: Portuguese, German) */
const FILLER = /(^|[\s\uff0c,\u3001\u3002.\uff01!\uff1f?])(?:\u5443|\u55ef|\u989d|uh|erm|mm+|hmm+|mhm)(?=$|[\s\uff0c,\u3001\u3002.\uff01!\uff1f?])[\uff0c,\u3001]?/giu;
const UM = /(^|[\s\uff0c,\u3001\u3002.\uff01!\uff1f?])um(?=$|[\s\uff0c,\u3001\u3002.\uff01!\uff1f?])[\uff0c,\u3001]?/giu;
/* a word broken off and said again ("a- and", "th- the"): the transcript marks it with a trailing hyphen */
const FALSE_START = /(^|\s)([\p{L}']{1,4})-\s+(?=(\p{L}+))/gu;
/* half-width punctuation after Chinese (common in text typed for TTS): Chinese subtitles set full-width */
const HALF_PUNCT = /(?<=[\u3400-\u9fff])\s*([,;:?!])(?=\s*(?:[\u3400-\u9fff\u201c\u2018\u300a\u300c]|$))/gu;
/** @type {Record<string, string>} */
const FULL_PUNCT = { ',': '\uff0c', ';': '\uff1b', ':': '\uff1a', '?': '\uff1f', '!': '\uff01' };

/**
 * A subtitle as it is printed: no fillers, no false starts, no punctuation it starts with, and its end set by the
 * convention of its script (subtitleEnd: Chinese drops a trailing ，。, Latin keeps its own); '' when nothing is left.
 * `umWord`: "um" is a word here, not a hesitation (umIsWord; by default, as the text itself reads).
 * @param {string} t @param {boolean} [umWord]
 */
export function captionText(t, umWord = umIsWord(t)) {
  return captionPrint(t, umWord).text;
}

/**
 * The same, and where each of its characters is in `t` (`at`, by code unit).
 * @param {string} t @param {boolean} [umWord] @returns {{ text: string, at: number[] }}
 */
function captionPrint(t, umWord = umIsWord(t)) {
  let text = t;
  let at = Array.from({ length: t.length }, (_, i) => i);
  /** Replace as String.replace does; what is put in stands where the match begins (`atEnd`: where it ends). */
  const put = (/** @type {RegExp} */ re, /** @type {(...groups: string[]) => string} */ by, atEnd = false) => {
    /** @type {number[]} */
    let next = [];
    let done = 0;
    text = text.replace(re, (...args) => {
      const offset = /** @type {number} */ (args.find((arg) => typeof arg === 'number'));
      const made = by(...args);
      const from = atEnd ? offset + args[0].length - made.length : offset;
      next = next.concat(at.slice(done, offset), at.slice(from, from + made.length));
      done = offset + args[0].length;
      return made;
    });
    at = next.concat(at.slice(done));
  };
  put(FALSE_START, (all, lead, stub, next) => (next.toLowerCase().startsWith(stub.toLowerCase()) ? lead : all));
  put(HALF_PUNCT, (_all, mark) => FULL_PUNCT[mark] ?? mark, true);
  put(FILLER, (_all, lead) => lead);
  put(UM, (all, lead) => (umWord ? all : lead));
  put(/\s+(?:\.{2,}|…+)\s*$/u, () => '');
  put(/\s{2,}/g, () => ' ');
  put(LEAD_PUNCT, () => '');
  const end = subtitleEnd(text).trim();
  const start = text.indexOf(end);
  return HAS_WORD.test(end) ? { text: end, at: at.slice(start, start + end.length) } : { text: '', at: [] };
}

/**
 * Which of a line's timed words start inside [fromMs, untilMs) (source ms): the first and the last, as places in its
 * `marks`; all of them when the line is inside it, null when none is.
 * @param {SpokenLine} line @param {number} fromMs @param {number} untilMs @returns {[number, number] | null}
 */
function wordsInWindow(line, fromMs, untilMs) {
  const marks = line.marks ?? [];
  if (!marks.length) return null;
  if (line.startMs >= fromMs - SLACK_MS && line.endMs <= untilMs + SLACK_MS) return [0, marks.length - 1];
  const first = marks.findIndex((m) => m.startMs >= fromMs - SLACK_MS);
  if (first < 0) return null;
  let last = marks.length - 1;
  while (last >= first && marks[last].startMs >= untilMs - SLACK_MS) last -= 1;
  return last < first ? null : [first, last];
}

/** The part of a line whose words start inside [fromMs, untilMs) (source ms). @param {SpokenLine} line @param {number} fromMs @param {number} untilMs */
export function trimToWindow(line, fromMs, untilMs) {
  const marks = line.marks;
  if (!marks?.length || (line.startMs >= fromMs - SLACK_MS && line.endMs <= untilMs + SLACK_MS)) return line.text;
  const kept = wordsInWindow(line, fromMs, untilMs);
  if (!kept) return '';
  const [first, last] = kept;
  const begin = first === 0 ? 0 : marks[first].index;
  const end = last === marks.length - 1 ? line.text.length : marks[last + 1].index;
  return line.text.slice(begin, end).replace(EDGE_PUNCT, '');
}

/** Translations of a source's lines, by the line's start (source ms): language → text. @typedef {Map<number, Record<string, string>>} AltLines */

/** A line as one subtitle piece (segmentLine's shape). @param {SpokenLine} line */
export const wholeLine = (line) => ({
  text: line.text, startMs: line.startMs, endMs: line.endMs, ...(line.marks?.length ? { marks: [...line.marks] } : {}), part: 0, from: 0, to: line.text.length,
});

/**
 * A line cut into subtitles, with its translations cut to follow, worked out once a line: a source cut into hundreds of
 * clips (a talk trimmed sentence by sentence) asks the same of every line for each of them.
 * @type {WeakMap<SpokenLine, Map<string, { pieces: ReturnType<typeof segmentLine>, alts: [string, ReturnType<typeof alignTranslation>][] }>>}
 */
const cutLines = new WeakMap();
/** @param {SpokenLine} line @param {{ alt?: AltLines, cut?: boolean }} extra */
function piecesOf(line, extra) {
  const alt = extra.alt?.get(line.startMs) ?? {};
  const key = `${extra.cut ? 1 : 0}\0${JSON.stringify(alt)}`;
  let byKey = cutLines.get(line);
  if (!byKey) cutLines.set(line, byKey = new Map());
  let known = byKey.get(key);
  if (!known) {
    const pieces = extra.cut ? [wholeLine(line)] : segmentLine(line);
    known = { pieces, alts: Object.entries(alt).map(([language, text]) => /** @type {[string, ReturnType<typeof alignTranslation>]} */ ([language, alignTranslation(text, pieces)])) };
    byKey.set(key, known);
  }
  return known;
}

/** The first place in a printed text that comes from `index` of what was said, or later (captionPrint's `at`). @param {readonly number[]} at @param {number} index */
function placeOf(at, index) {
  const i = at.findIndex((from) => from >= index);
  return i < 0 ? at.length : i;
}

/**
 * One clip's subtitles. `span` is where it plays: source ms from `fromMs`, on the film from `startMs` for `durMs`, at
 * `speed` source ms per film ms (its average along `clock`, when its speed changes). Each line is cut into subtitles first (segmentLine), its translations to follow
 * (alignTranslation); each cue says which piece of which line of which source it shows (`src`, `line`: the line's
 * start in the source, `part`: the piece, when the line has more than one), so the person's correction goes back into
 * that transcript.
 * @param {readonly SpokenLine[]} lines
 * @param {{ fromMs: number, startMs: number, durMs: number, speed: number, clock?: [number, number, number][] }} span
 * `cut`: the transcript was cut by hand (transcripts.mjs CUT_NOTE): each line is one subtitle, as it is.
 * `umWord`: "um" is a word in this transcript (umIsWord of all its lines); without it each piece tells by itself.
 * `halves`: what a trim leaves of a subtitle says so (`half`), a scrap of one too: joinedCues puts them together again.
 * @param {{ alt?: AltLines, speaker?: string, clip?: string, src?: string, cut?: boolean, umWord?: boolean, halves?: boolean }} [extra]
 * @returns {(FilmSubtitleCue & { half?: CueHalf })[]}
 */
export function clipCues(lines, span, extra = {}) {
  const speed = span.speed > 0 ? span.speed : 1;
  const until = span.fromMs + span.durMs * speed;
  const { clock } = span;
  /* film ms from the clip's start to a source ms, and between two */
  const into = (/** @type {number} */ sourceMs) => (clock ? clockFilm(clock, sourceMs / 1000) * 1000 : (sourceMs - span.fromMs) / speed);
  const film = (/** @type {number} */ sourceMs) => Math.round(span.startMs + into(sourceMs));
  const lasts = (/** @type {number} */ fromMs, /** @type {number} */ toMs) => (clock ? into(toMs) - into(fromMs) : (toMs - fromMs) / speed);
  /** @type {(FilmSubtitleCue & { half?: CueHalf })[]} */
  const out = [];
  for (const line of lines) {
    const { pieces, alts } = piecesOf(line, extra);
    for (const piece of pieces) {
      const from = Math.max(piece.startMs, span.fromMs);
      const to = Math.min(piece.endMs, until);
      if (to <= from) continue;
      /* a piece belongs to this clip when one of its words starts inside the trim (its text is cut to those words: a
         piece across a cut shows its own half on each side); without word places, when its middle is inside */
      const mine = piece.marks?.length
        ? piece.marks.some((m) => m.startMs >= span.fromMs - SLACK_MS && m.startMs < until - SLACK_MS)
        : (piece.startMs + piece.endMs) / 2 >= span.fromMs && (piece.startMs + piece.endMs) / 2 < until;
      const trimmed = trimToWindow(piece, span.fromMs, until);
      const { text: said, at } = captionPrint(trimmed, extra.umWord);
      /* what a trim leaves of a piece can be a scrap; a piece itself is as long as segmentLine made it */
      const cut = from > piece.startMs || to < piece.endMs;
      const scrap = cut && lasts(from, to) < MIN_CAPTION_MS;
      if (!mine || !said || (scrap && !extra.halves)) continue;
      /* the words printed: those the trim left in the text (trimToWindow), as the subtitle writes them, without the
         fillers and false starts it leaves out (nor a mark one of them leaves behind); each from its mark to the next (the last to the piece's end, or to
         where the trim cuts it), on the film */
      const marks = piece.marks ?? [];
      const [first, last] = wordsInWindow(piece, span.fromMs, until) ?? [0, -1];
      const origin = piece.text.indexOf(trimmed, first > 0 ? marks[first].index : 0);
      const words = marks.slice(first, last + 1).map((m, i) => {
        const next = marks[first + i + 1];
        const startMs = Math.min(to, Math.max(from, m.startMs));
        const endMs = i < last - first ? Math.min(to, next.startMs) : to;
        const text = said.slice(placeOf(at, m.index - origin), next ? placeOf(at, next.index - origin) : undefined).trim();
        const left = HAS_WORD.test(text) || !HAS_WORD.test(piece.text.slice(m.index, next?.index));
        return { text: left ? text : '', startMs: film(startMs), durMs: Math.max(1, Math.round(lasts(startMs, endMs))) };
      }).filter((w) => w.text);
      const alt = Object.fromEntries(alts.map(([language, parts]) => [language, subtitleEnd(parts[piece.part].text)]).filter(([, text]) => text));
      out.push({
        startMs: film(from),
        durMs: Math.round(lasts(from, to)),
        text: said,
        ...((last > first || (extra.halves && cut)) && words.length ? { words } : {}),
        ...(extra.speaker ? { speaker: extra.speaker } : {}),
        ...(Object.keys(alt).length ? { alt } : {}),
        ...(extra.clip ? { clip: extra.clip } : {}),
        ...(extra.src ? { src: extra.src, line: line.startMs, ...(pieces.length > 1 ? { part: piece.part } : {}) } : {}),
        ...(extra.halves && cut ? { half: { line: piece.text, from: origin, to: origin + trimmed.length, scrap } } : {}),
      });
    }
  }
  return out;
}

/** Sound this long with no transcript is said to have none (filmWords). */
const SPEECH_SECONDS = 5;

/** Whether two words side by side stand without a space. @param {string} a @param {string} b */
const cjkEdge = (a, b) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(a) && /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(b);
/** Two clips follow each other on the film when this little is between them. */
const ADJOIN_MS = 50;
/**
 * What a trim left of a subtitle: from where to where in its whole text (what is left is `text` when words between two
 * of its sides are gone), and whether it is too short to be shown alone.
 * @typedef {{ line: string, from: number, to: number, scrap: boolean, text?: string }} CueHalf
 */

/**
 * The subtitles of all clips in the film's order, with the two sides of a cut inside one, played one after the other,
 * made one subtitle again: no word is lost to a side too short to show, and no line is parted by a cut nobody hears.
 * A side alone that is too short is left out.
 * @param {readonly (FilmSubtitleCue & { half?: CueHalf })[]} cues sorted by start @param {(src: string | undefined) => boolean} umWord
 * @returns {FilmSubtitleCue[]}
 */
function joinedCues(cues, umWord) {
  /** @type {(FilmSubtitleCue & { half?: CueHalf })[]} */
  const out = [];
  for (const cue of cues) {
    const { half } = cue;
    const before = half && cue.src !== undefined
      ? out.findLast((c) => c.half && c.src === cue.src && c.line === cue.line && c.part === cue.part && c.half.from < half.from && Math.abs(c.startMs + c.durMs - cue.startMs) <= ADJOIN_MS) : undefined;
    if (!before?.half || !half) { out.push({ ...cue }); continue; }
    const a = before.half, first = a.text ?? a.line.slice(a.from, a.to), second = half.line.slice(half.from, half.to), between = half.line.slice(a.to, half.from);
    /* nothing but a mark between them: it stands there again; words that were cut out do not */
    const both = !HAS_WORD.test(between) ? first + between + second : `${first}${cjkEdge(first, second) ? '' : ' '}${second}`;
    before.durMs = cue.startMs + cue.durMs - before.startMs;
    before.text = captionPrint(both, umWord(cue.src)).text || before.text + cue.text;
    const words = [...(before.words ?? []), ...(cue.words ?? [])];
    if (words.length > 1) before.words = words;
    before.half = { ...a, to: half.to, text: both, scrap: false };
  }
  return out.filter((c) => !c.half?.scrap).map(({ half, words, ...cue }) => ({ ...cue, ...(words && (words.length > 1 || !half) ? { words } : {}) }));
}

/**
 * The clips that can be heard (not on a muted or hidden track, volume above 0), with sound or a video's: those that
 * could speak. Only files inside the project: a film from elsewhere can name `../` sources, whose transcripts are
 * neither read nor written.
 * @param {string} root @param {import('../lib/film-doc.d.mts').FilmDoc} doc
 */
function heardClips(root, doc) {
  /** @type {Map<string, boolean>} */
  const kept = new Map();
  const inside = (/** @type {string} */ src) => {
    if (!kept.has(src)) kept.set(src, inProject(root, src) !== null);
    return kept.get(src);
  };
  const heard = doc.tracks.flatMap((track) => (track.muted || track.hidden ? [] : track.clips.filter((clip) => {
    const kind = kindOf(clip);
    /* A file's forward transcript cannot describe reversed speech. */
    return !clip.disabled && !clip.reverse && (kind === 'sound' || kind === 'video') && !(clip.volume !== undefined && clip.volume <= 0) && inside(clip.src);
  })));
  /* a file's transcript is the file's: its sounds placed together (a recording's microphone and computer sound, each
     a clip of its own, film.html's #track=) say its words once, whichever of them is heard */
  const placed = new Set();
  return heard.filter((clip) => {
    const key = JSON.stringify([clip.src, clip.at ?? 0, clip.time ?? null, clip.speed ?? 1]);
    if (placed.has(key)) return false;
    placed.add(key);
    return true;
  });
}

/**
 * Whether a clip with no transcript is speech that wants one: a voice (not music or an effect, by its folder or
 * name), or a video with sound.
 * @param {string} root @param {string} src
 */
async function wantsTranscript(root, src) {
  if (clipKind(src) === 'sound') return soundRole(src) === 'voice';
  return (await probe(root, src).catch(() => null))?.audio === true;
}

/** How far past its file's end a transcript's last line may run (rounding, a codec's padding) before it is not the file's. */
const OUTLAST_MS = 1000;

/**
 * Whether a transcript runs on past the end of its file (`seconds`; unknown: it cannot tell, so no): then it was made
 * from another version of the file.
 * @param {readonly { endMs: number }[]} lines @param {number | undefined} seconds
 */
export function transcriptOutlasts(lines, seconds) {
  if (!(typeof seconds === 'number' && seconds > 0)) return false;
  const end = lines.reduce((m, line) => Math.max(m, line.endMs), 0);
  return end > seconds * 1000 + OUTLAST_MS;
}

/**
 * The film's subtitles as film.html is now.
 *   cues           every line, sorted by start (film ms), with `alt` translations, the `clip` id it comes from and the
 *                  `src` and `line` it shows
 *   sourceLanguage the voices' language as far as the script tells (null for Latin scripts: "Original")
 *   languages      the languages any line has a translation in
 *   untranscribed  the speech heard in the film that has no transcript yet
 * A film.html that cannot be read has no subtitles (its problems are shown elsewhere).
 * @param {string} root
 * @param {{ duration?: (src: string) => Promise<number | undefined>, timeline?: string, forExport?: boolean }} [options] the length of a source in seconds
 *   when the clip's trim does not say it (ffprobe by default)
 */
export async function filmCaptions(root, options = {}) {
  const film = options.timeline === undefined ? await readProjectFilm(root) : readFilmFile(options.timeline);
  const empty = { cues: /** @type {FilmSubtitleCue[]} */ ([]), sourceLanguage: null, languages: /** @type {string[]} */ ([]), untranscribed: /** @type {string[]} */ ([]) };
  const doc = /** @type {import('../lib/film-doc.d.mts').FilmDoc | null} */ (film.doc);
  if (!doc) return empty;
  const duration = options.duration ?? ((/** @type {string} */ src) => probe(root, src).then((p) => p.duration, () => undefined));
  /** @type {Map<string, { lines: SpokenLine[], speaker?: string, alt: AltLines, cut?: boolean, umWord: boolean } | null>} */
  const known = new Map();
  const transcriptOf = async (/** @type {string} */ src) => {
    if (known.has(src)) return known.get(src) ?? null;
    const read = await readTranscript(root, src);
    /** @type {AltLines} */
    const alt = new Map();
    if (read) {
      for (const language of await translationsOf(root, src)) {
        for (const line of (await readTranscript(root, src, language))?.lines ?? []) alt.set(line.startMs, { ...alt.get(line.startMs), [language]: line.text });
      }
    }
    /* a short line tells its language poorly; the whole transcript does */
    const one = read ? {
      lines: read.lines, ...(read.speaker ? { speaker: read.speaker } : {}), alt, ...(read.cut ? { cut: true } : {}), umWord: umIsWord(read.lines.map((l) => l.text).join(' ')),
    } : null;
    known.set(src, one);
    return one;
  };
  /** @type {Map<string, Promise<number | undefined>>} */
  const lengths = new Map();
  const lengthOf = (/** @type {string} */ src) => {
    if (!lengths.has(src)) lengths.set(src, duration(src));
    return /** @type {Promise<number | undefined>} */ (lengths.get(src));
  };
  /** @type {(FilmSubtitleCue & { half?: CueHalf })[]} */
  const halves = [];
  const untranscribed = new Set();
  const checked = new Set();
  for (const clip of heardClips(root, doc)) {
    const said = await transcriptOf(clip.src);
    /* a transcript that runs on past the end of its file is not this file's any more (it was made again faster, or
       the transcript's times were moved): its lines would drift later and later and the last ones fall off. It is
       still shown, and made again with the rest (the timeline's captions button). Asked once a file: a recording may
       be cut into hundreds of clips */
    if (!options.forExport && !checked.has(clip.src)) {
      checked.add(clip.src);
      if (said ? transcriptOutlasts(said.lines, await lengthOf(clip.src)) : await wantsTranscript(root, clip.src)) untranscribed.add(clip.src);
    }
    if (!said) continue;
    const native = clip.time?.length === 2 ? undefined : await lengthOf(clip.src) ?? (said.lines.at(-1)?.endMs ?? 0) / 1000;
    let span;
    try { span = clipSpan(clip, native ?? NaN); } catch { continue; }
    halves.push(...clipCues(said.lines, {
      fromMs: span.from * 1000, startMs: (clip.at ?? 0) * 1000, durMs: span.length * 1000, speed: span.speed, ...(span.clock ? { clock: span.clock } : {}),
    }, { alt: said.alt, ...(said.speaker ? { speaker: said.speaker } : {}), clip: clip.id, src: clip.src, ...(said.cut ? { cut: true } : {}), umWord: said.umWord, halves: true }));
  }
  halves.sort((a, b) => a.startMs - b.startMs);
  const cues = joinedCues(halves, (src) => known.get(src ?? '')?.umWord ?? false);
  /* a speaker's name tells voices apart; with one voice in the film it tells nothing, and would open every line */
  if (new Set(cues.map((c) => c.speaker).filter(Boolean)).size <= 1) for (const c of cues) delete c.speaker;
  return {
    cues,
    sourceLanguage: filmSubtitleLanguageOf(cues.map((c) => c.text).join(' ')),
    languages: filmSubtitleLanguagesIn(cues),
    untranscribed: [...untranscribed],
  };
}

/** Consecutive words can share a timestamp. The earlier ones then have no duration of their own.
 * Give them the same audible span before trimming, without changing the recording's alignment.
 * @param {readonly SpokenLine[]} lines */
function timelineWords(lines) {
  return lines.flatMap((line) => {
    const words = heardWords([line]);
    for (let i = words.length - 1; i >= 0; i--) {
      const w = words[i], next = words[i + 1];
      if (w.startMs !== w.endMs) continue;
      // Punctuation can also share the mark. It lives in the word's tail, so there is no next word to borrow from.
      w.endMs = next?.startMs === w.startMs ? next.endMs : Math.min(line.endMs, w.startMs + 1);
    }
    return words;
  });
}

/**
 * The words heard in the film as it is cut now, each at its time on the film (ms), in order: of every clip that can be
 * heard, those its trim leaves. Every word that is said, an "um" too (the subtitles, filmCaptions, leave those out):
 * they are read to cut by. `untranscribed`: the speech that has no transcript yet.
 * @param {string} root @param {import('../lib/film-doc.d.mts').FilmDoc} doc
 * @returns {Promise<{ words: (import('./caption-lines.mjs').HeardWord & { src: string, clip: string })[], untranscribed: string[] }>}
 */
export async function filmWords(root, doc) {
  /** @type {Map<string, import('./caption-lines.mjs').HeardWord[] | null>} */
  const said = new Map();
  /** @type {(import('./caption-lines.mjs').HeardWord & { src: string, clip: string })[]} */
  const words = [];
  const untranscribed = new Set();
  for (const clip of heardClips(root, doc)) {
    if (!said.has(clip.src)) {
      const read = await readTranscript(root, clip.src);
      said.set(clip.src, read && timelineWords(read.lines));
      /* a short sound with no transcript is an effect more often than speech, whatever its folder is called */
      if (!read && await wantsTranscript(root, clip.src) && ((await probe(root, clip.src).catch(() => null))?.duration ?? 0) >= SPEECH_SECONDS) untranscribed.add(clip.src);
    }
    const heard = said.get(clip.src);
    if (!heard?.length) continue;
    const native = clip.time?.length === 2 ? undefined : await probe(root, clip.src).then((p) => p.duration, () => undefined) ?? heard[heard.length - 1].endMs / 1000;
    let span;
    try { span = clipSpan(clip, native ?? NaN); } catch { continue; }
    const { from, to } = span;
    const film = (/** @type {number} */ ms) => Math.round(((clip.at ?? 0) + filmSecondOf(span, Math.min(to, Math.max(from, ms / 1000)))) * 1000);
    const fromMs = from * 1000, toMs = to * 1000, limit = film(toMs);
    if (limit <= film(fromMs)) continue;
    /* a word is a clip's when it starts inside the trim, as a subtitle's is (clipCues) */
    for (const w of heard) {
      if (w.startMs < fromMs - SLACK_MS || w.startMs >= toMs - SLACK_MS || w.endMs <= Math.max(fromMs, w.startMs)) continue;
      // Speed changes can round a real interval to zero. Keep one millisecond inside the clip.
      const startMs = Math.min(film(w.startMs), limit - 1);
      const endMs = Math.max(film(w.endMs), startMs + 1);
      words.push({ ...w, startMs, endMs, src: clip.src, clip: clip.id });
    }
  }
  return { words: words.sort((a, b) => a.startMs - b.startMs), untranscribed: [...untranscribed] };
}

/** Whether `src`'s transcript outlasts the file as it is now (see transcriptOutlasts). @param {string} root @param {string} src */
async function outlastsItsFile(root, src) {
  const read = await readTranscript(root, src);
  if (!read) return false;
  return transcriptOutlasts(read.lines, await probe(root, src).then((p) => p.duration, () => undefined));
}

/* ── the person's style ──────────────────────────────────────────────────── */

/**
 * The project's subtitle style (`.openfilm/subtitles.json`), or null when the person never changed it (the editor then
 * starts from the look they used last, or the default). It is the person's look of this project: beside film.html,
 * not in it, so an agent rewriting the film never resets it; each version in the history keeps it (closure.mjs).
 * @param {string} root @returns {Promise<FilmSubtitleStyle | null>}
 */
export async function readSubtitleStyle(root) {
  const raw = await jsonObject(join(root, SUBTITLE_STYLE_FILE));
  return raw ? parseFilmSubtitleStyle(raw) : null;
}

/** Keep a style (checked field by field), written whole. @param {string} root @param {unknown} style */
export async function writeSubtitleStyle(root, style) {
  const parsed = parseFilmSubtitleStyle(style);
  await writeWhole(join(root, SUBTITLE_STYLE_FILE), `${JSON.stringify(parsed, null, 2)}\n`);
  return parsed;
}

/** @param {string} path @param {string} body */
async function writeWhole(path, body) {
  await mkdir(dirname(path), { recursive: true });
  await writeAtomic(path, body, 'utf8');
}

/* ── translation ─────────────────────────────────────────────────────────── */

/** How one voice's lines are translated: the kernel's translator (studio/server/get.mjs TranslateLines). @typedef {import('openfilm/kernel/server/get').TranslateLines} TranslateLines */

/** A transcript's lines as words with their times: a timed word per mark, else the line as one. @param {readonly SpokenLine[]} lines @returns {Word[]} */
function wordsOfLines(lines) {
  return lines.flatMap((line) => {
    const marks = line.marks?.length ? line.marks : [{ index: 0, startMs: line.startMs }];
    return marks.map((m, i) => {
      const next = marks[i + 1];
      return { token: line.text.slice(m.index, next ? next.index : undefined).trim(), startSec: m.startMs / 1000, endSec: (next ? next.startMs : line.endMs) / 1000 };
    }).filter((w) => w.token);
  });
}

export const CONNECT_TRANSLATOR = 'Translating subtitles needs your agent (in the app: Settings → Agents) or a service that translates (Settings → Services); the OpenFilm logo at the top left opens Settings.';

/**
 * Translate the film's voices into `language` (one of FILM_SUBTITLE_LANGUAGES): each source heard in the film that has
 * a transcript, is not in that language already and has no translation into it yet, line by line, each translated
 * line at its original's time, kept as `name.<language>.vtt` beside the transcript.
 * `translated`: sources done now; `already`: had one; `same`: already in that language; `failed`: per source.
 * @param {string} root @param {string} language
 * @param {{ translate: TranslateLines | null, signal?: AbortSignal }} options
 */
export async function translateFilmSubtitles(root, language, options) {
  if (!isFilmSubtitleLanguage(language)) throw new CaptionError(`Subtitles cannot be translated into "${language}".`, 400);
  const film = await readProjectFilm(root);
  const doc = /** @type {import('../lib/film-doc.d.mts').FilmDoc | null} */ (film.doc);
  /** @type {{ language: string, translated: string[], already: number, same: number, failed: { src: string, error: string }[] }} */
  const out = { language, translated: [], already: 0, same: 0, failed: [] };
  /** @type {{ src: string, transcript: import('openfilm/kernel/server/transcripts').Transcript }[]} */
  const todo = [];
  for (const src of new Set((doc ? heardClips(root, doc) : []).map((c) => c.src))) {
    const transcript = await readTranscript(root, src);
    if (!transcript) continue;
    const text = transcript.lines.map((l) => l.text).join(' ');
    if (sameFilmSubtitleLanguage(filmSubtitleLanguageOf(text), language)) out.same += 1;
    else if ((await translationsOf(root, src)).includes(language)) out.already += 1;
    else todo.push({ src, transcript });
  }
  if (!todo.length) return out;
  if (!options.translate) throw new CaptionError(CONNECT_TRANSLATOR, 409, 'no-translator');
  for (const { src, transcript } of todo) {
    options.signal?.throwIfAborted();
    const lines = transcript.lines;
    try {
      const got = await options.translate({ src, language, lines: lines.map((l) => l.text), times: lines.map((l) => ({ startSec: l.startMs / 1000, endSec: l.endMs / 1000 })),
        text: lines.map((l) => l.text).join(' '), words: wordsOfLines(lines), dur: (lines.at(-1)?.endMs ?? 0) / 1000, ...(options.signal ? { signal: options.signal } : {}) });
      if (!Array.isArray(got) || got.length !== lines.length || got.some((x) => typeof x !== 'string')) throw new Error('The translation came back with the wrong number of lines; nothing was kept. Try again.');
      const translated = lines.map((line, i) => ({ text: got[i].trim(), startMs: line.startMs, endMs: line.endMs })).filter((l) => l.text);
      await writeTranscript(root, src, { lines: translated }, language);
      out.translated.push(src);
    } catch (e) {
      if (e instanceof CaptionError) throw e;
      const err = /** @type {{ code?: unknown, status?: unknown, message?: unknown }} */ (e);
      if (err?.code === 'not-connected' || err?.status === 401) throw new CaptionError(CONNECT_TRANSLATOR, 409, 'no-translator');
      if (options.signal?.aborted) throw e;
      out.failed.push({ src, error: String(err?.message ?? e) });
    }
  }
  return out;
}

/* ── routes ──────────────────────────────────────────────────────────────── */

/** How one source of the project is transcribed: the kernel's transcriber (studio/server/get.mjs Transcribe). @typedef {import('openfilm/kernel/server/get').Transcribe} Transcribe */

export const CONNECT_TRANSCRIBER = 'Connect a service that transcribes in Studio: Settings (the OpenFilm logo at the top left) → Services.';

/**
 * The subtitle routes under /api/projects/:id/ (`rest` is the part after it). Returns whether it answered.
 *   GET  captions              → filmCaptions(root)
 *   PUT  captions/line         { src, line, part?, text, language? } → { ok } (the line of `src`'s transcript starting at
 *                              `line` ms reads `text`, or its translation into `language` does; with `part`, only that
 *                              subtitle of the line (a cue's `part`); empty text takes it out)
 *   GET  subtitles             → { style: FilmSubtitleStyle | null } (null: never changed)
 *   PUT  subtitles             { style } → { style } (as kept)
 *   POST subtitles/transcribe  { srcs? } → { transcribed, failed } for the speech heard with no transcript yet (of
 *                              those files alone, when given); 409 { error, code:
 *                              'no-transcriber' } when no service can
 *   POST subtitles/translate   { language } → translateFilmSubtitles' result (502 when every voice failed);
 *                              409 { error, code: 'no-translator' } when no provider can translate
 * @param {import('openfilm/kernel/server/http').Req} req @param {import('openfilm/kernel/server/http').Res} res @param {string} root @param {string} rest
 * @param {{ translate?: (root: string) => Promise<TranslateLines | null>, transcribe?: Transcribe }} [options] where
 *   translation and transcription come from (none: nowhere)
 */
export async function captionRoutes(req, res, root, rest, { translate = async () => null, transcribe } = {}) {
  if (rest === 'captions' && req.method === 'GET') {
    json(res, 200, await filmCaptions(root));
    return true;
  }
  if (rest === 'captions/line' && req.method === 'PUT') {
    const { src, line, part, text, language } = /** @type {{ src?: unknown, line?: unknown, part?: unknown, text?: unknown, language?: unknown }} */ (await readJson(req));
    if (typeof src !== 'string' || typeof line !== 'number' || typeof text !== 'string') throw new HttpError(400, 'which line? { src, line, text }');
    if (part != null && !(typeof part === 'number' && Number.isInteger(part) && part >= 0)) throw new HttpError(400, `no such part of a line: ${String(part)}`);
    if (language != null && (typeof language !== 'string' || !isFilmSubtitleLanguage(language))) throw new HttpError(400, `no such subtitle language: ${String(language)}`);
    if (!inProject(root, src)) throw new HttpError(400, `${src} is not a file inside the project`);
    if (!(await setLine(root, src, line, text, language ?? undefined, part ?? undefined))) throw new HttpError(404, `${src} has no line starting at ${line} ms${part != null ? ` with a part ${part}` : ''}`);
    json(res, 200, { ok: true });
    return true;
  }
  if (rest === 'subtitles') {
    if (req.method === 'GET') { json(res, 200, { style: await readSubtitleStyle(root) }); return true; }
    if (req.method === 'PUT') {
      const body = /** @type {{ style?: unknown }} */ (await readJson(req));
      if (!isRecord(body.style)) throw new HttpError(400, 'which style? { style: { … } }');
      json(res, 200, { style: await writeSubtitleStyle(root, body.style) });
      return true;
    }
  }
  if (rest === 'subtitles/transcribe' && req.method === 'POST') {
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    const { untranscribed } = await filmCaptions(root);
    const { srcs } = /** @type {{ srcs?: unknown }} */ (await readJson(req).catch(() => ({})));
    const only = Array.isArray(srcs) ? new Set(srcs.map(String)) : null;
    /** @type {{ transcribed: string[], failed: { src: string, error: string }[] }} */
    const out = { transcribed: [], failed: [] };
    for (const src of untranscribed.filter((s) => !only || only.has(s))) {
      /* one made since the file changed is kept, unless it outlasts the file (filmCaptions): then it is not its own */
      if (await transcriptIsCurrent(root, src) && !(await outlastsItsFile(root, src))) continue;
      if (!transcribe) throw new HttpError(409, CONNECT_TRANSCRIBER, { code: 'no-transcriber' });
      try {
        await transcribe(root, src, controller.signal);
        out.transcribed.push(src);
      } catch (e) {
        if (/** @type {{ code?: unknown }} */ (e)?.code === 'not-connected') throw new HttpError(409, CONNECT_TRANSCRIBER, { code: 'no-transcriber' });
        if (controller.signal.aborted) throw e;
        out.failed.push({ src, error: String(/** @type {Error} */ (e)?.message ?? e) });
      }
    }
    json(res, out.failed.length && !out.transcribed.length ? 502 : 200, out);
    return true;
  }
  if (rest === 'subtitles/translate' && req.method === 'POST') {
    const { language } = /** @type {{ language?: unknown }} */ (await readJson(req));
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const result = await translateFilmSubtitles(root, String(language ?? ''), { translate: await translate(root), signal: controller.signal });
      json(res, result.failed.length && !result.translated.length && !result.already ? 502 : 200, result);
    } catch (e) {
      if (e instanceof CaptionError) throw new HttpError(e.status, e.message, e.code ? { code: e.code } : undefined);
      throw e;
    }
    return true;
  }
  return false;
}

/**
 * For an export: the project's cues and style in one read (the style as the person left it, or the default). A film
 * with caption tracks (SPEC §1 Captions) has its subtitles there: the first one shown is the subtitle file's, and
 * `tracks` says they are drawn by the film itself (nothing to burn in). @param {string} root
 * @param {{ timelineOnly?: boolean, timeline?: string }} [options] Editing project exports include every visible caption track.
 */
export async function subtitlesForExport(root, { timelineOnly = false, timeline } = {}) {
  const tracked = await captionTrackCues(root, timelineOnly, timeline);
  if (tracked) return { cues: tracked, style: { ...parseFilmSubtitleStyle(null), language: null, bilingual: false }, tracks: true };
  const [{ cues }, style] = await Promise.all([filmCaptions(root, { timeline, forExport: true }), readSubtitleStyle(root)]);
  return { cues, style: style ?? parseFilmSubtitleStyle(null) };
}

/**
 * Subtitle files read the first visible caption track. Editing project exports gather the visible timeline cues,
 * and a project with only hidden caption tracks has no visible cues to export.
 * @param {string} root @param {boolean} timelineOnly @param {string} [timeline]
 */
async function captionTrackCues(root, timelineOnly, timeline) {
  const film = timeline === undefined ? await readProjectFilm(root) : readFilmFile(timeline);
  const tracks = /** @type {import('../lib/film-doc.d.mts').FilmDoc | null} */ (film.doc)?.tracks ?? [];
  const visible = tracks.flatMap((t, index) => t.captions && !t.hidden ? [{ ...t.captions, index }] : []);
  if (timelineOnly) {
    return (await Promise.all(visible.map(async ({ src, index, label, srclang }) => {
      const captionTrack = { index, label, language: srclang };
      return (await captionFileCues(root, src, index + 1, { withLook: true })).map(cue => ({ ...cue, captionTrack }));
    }))).flat()
      .sort((a, b) => a.startMs - b.startMs);
  }
  // Only the absence of a visible track allows the recording's transcript to supply the words.
  const first = visible[0];
  return first ? captionFileCues(root, first.src, first.index + 1) : null;
}

/** The rule of a track's keywords, as Studio and as an agent may write it. */
const KEYWORD_RULE = new RegExp(`^::cue\\(\\s*c?\\.${KEYWORD}\\s*\\)$`);

/** @param {string} root @param {string} src @param {number} track One-based timeline track number.
 * @param {{ withLook?: boolean }} [options] Editing projects also need the track's style. */
async function captionFileCues(root, src, track, { withLook = false } = {}) {
  const file = inProject(root, src);
  if (!file) throw new CaptionSourceError(src, track, 'location');
  let text;
  try { text = await readFile(file, 'utf8'); }
  catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    throw new CaptionSourceError(src, track, code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unreadable');
  }
  const vtt = readVtt(text);
  const base = new Map();
  /* how the keywords in them look (lib/caption-keywords.mjs) */
  const keyword = new Map();
  const regions = new Map(vtt.regions.map(regionBox).map(box => [box.id, box]));
  /** @type {Map<string, Map<string, string>>} */
  const overrides = new Map();
  if (withLook) for (const { prelude, block } of cssRules(vtt.styles.join('\n'))) {
    const selector = prelude.trim();
    if (KEYWORD_RULE.test(selector)) { for (const [key, value] of declarations(block)) keyword.set(key, value); continue; }
    const id = /^::cue\(\s*#((?:\\.|[^\\\s)])+)\s*\)$/.exec(selector)?.[1]?.replace(/\\(.)/g, '$1');
    if (selector !== '::cue' && !id) continue;
    const rule = id ? overrides.get(id) ?? new Map() : base;
    for (const [key, value] of declarations(block)) rule.set(key, value);
    if (id) overrides.set(id, rule);
  }
  /* a cue's place among those with words, as the page that draws them counts them (timeline.mjs captionLayouts) */
  let nth = 0;
  return vtt.cues.map((c) => {
    const own = overrides.get(c.id);
    const settings = cueSettings(c.settings);
    const region = regions.get(settings.region);
    const keywords = withLook && keyword.size ? keywordSpans(c.text) : [];
    return { startMs: Math.round(c.start * 1000), durMs: Math.round((c.end - c.start) * 1000), text: cuePlain(c.text).trim(),
      ...(withLook ? { draftLook: { css: Object.fromEntries([...base, ...(own ?? [])]), align: settings.align,
        settings: c.settings, ...(keywords.length ? { keywords: { css: Object.fromEntries(keyword), spans: keywords } } : {}), ...(region ? { region } : {}), ...(cuePlain(c.text).trim() ? { nth: nth++ } : {}) } } : {}) };
  });
}
