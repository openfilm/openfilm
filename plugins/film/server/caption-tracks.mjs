// @ts-check
/**
 * Caption tracks (SPEC §1 Captions): a track's `<track kind="captions" src="captions/….vtt">`, its file standard
 * WebVTT on the film's time. Studio reads and writes the file whole for the timeline's caption rows; the agent reads
 * and writes the same file as it is, nothing taught. A project's subtitles from before (its voices' transcripts, shown
 * by the style in `.openfilm/subtitles.json`) become one here: the lines as the film plays them, the style as CSS.
 */
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CLIPS_NOTE, SAID_NOTE, SPEECH_NOTE, SUBTITLE_LAYOUT_NOTE, subtitleLayout, subtitleLayoutNote, clipsNote, cueEscape, cuePlain, madeOfSpeech, readVtt, saidNote, speechClips, speechNote, timedText, untouchedSpeech, vttSeconds, vttTime, writeVtt } from '../lib/captions.mjs';
import { carryLooks } from '../lib/caption-keywords.mjs';
import { followSpeech } from './caption-follow.mjs';
import { holding, readStore, writeAtomic } from 'openfilm/kernel/server/atomic';
import { CONNECT_TRANSLATOR, filmCaptions, readSubtitleStyle } from './captions.mjs';
import { isTextClipSrc } from './draft-texts.mjs';
import { editProjectFilm, readProjectFilm } from './film.mjs';
import { FILM_SUBTITLE_DEFAULT, filmSubtitlePieces, filmSubtitleShown, isFilmSubtitleLanguage, subtitleStyleVtt } from './film-subtitle.mjs';

export { subtitleStyleVtt };
import { FileError, inside } from 'openfilm/kernel/server/files';
import { HttpError, json, readJson } from 'openfilm/kernel/server/http';
import { studioWrote } from './person-edits.mjs';

/** Where Studio puts a caption track's file it makes. */
export const CAPTIONS_FOLDER = 'captions';

/** The file of a caption track, inside the project: a WebVTT file (`.vtt`), never in Studio's own folder. */
function captionFile(/** @type {string} */ root, /** @type {unknown} */ src, { read = false } = {}) {
  if (typeof src !== 'string' || !/\.vtt$/i.test(src)) throw new HttpError(400, 'a caption track is a WebVTT file: captions/….vtt');
  try { return inside(root, src, { read }); } catch (e) { throw e instanceof FileError ? new HttpError(e.status, e.message) : e; }
}

/**
 * A caption track's file from subtitles as the film plays them (film ms, word times when known, the speaker when
 * there are several): one cue for each, `c1`, `c2`…, in the region the style places them; noted as made of what is
 * said, with a print of its cues (speechNote), of `clips` when only theirs (clipsNote), and of the line each cue shows
 * (saidNote: what a caption whose words the person changes still follows).
 * @param {readonly import('./film-subtitle.mjs').FilmSubtitleCue[]} cues
 * @param {import('./film-subtitle.mjs').FilmSubtitleStyle} style
 * @param {readonly string[] | null} [clips]
 */
export function subtitlesVtt(cues, style, clips = null) {
  const look = subtitleStyleVtt(style);
  const text = (/** @type {import('./film-subtitle.mjs').FilmSubtitleCue} */ c) => {
    const said = c.words?.length ? timedWords(c.text, c.words) : cueEscape(c.text);
    return c.speaker ? `<v ${c.speaker.replace(/>/g, '')}>${said}</v>` : said;
  };
  const out = cues.map((c, i) => ({ id: `c${i + 1}`, start: c.startMs / 1000, end: (c.startMs + c.durMs) / 1000, settings: `region:main align:${look.align}`, text: text(c) }));
  const said = cues.length && cues.every((c) => c.src !== undefined && c.line !== undefined)
    ? [saidNote(cues.map((c, i) => ({ src: /** @type {string} */ (c.src), line: /** @type {number} */ (c.line), part: c.part ?? 0, startMs: c.startMs, endMs: c.startMs + c.durMs, words: cuePlain(out[i].text) })))]
    : [];
  return writeVtt({ header: 'WEBVTT', notes: [speechNote(out), ...(clips ? [clipsNote(clips)] : []), ...said], regions: [look.region], styles: [look.css], cues: out });
}

/**
 * A cue's line with each word's time before it, the line's own spaces and marks kept between them (`Comfortable,
 * right?`, not `Comfortable,right?`).
 * @param {string} line @param {readonly { text: string, startMs: number }[]} words
 */
function timedWords(line, words) {
  return filmSubtitlePieces(line, words).map(({ text, word }) => (word ? `<${vttTime(word.startMs / 1000)}>` : '') + cueEscape(text)).join('');
}

/**
 * The caption track routes under /api/projects/:id/ (`rest` is the part after it). Returns whether it answered.
 *   GET  caption-tracks/file?src=…   → { text } (404 when there is no such file)
 *   PUT  caption-tracks/file         { src, text, expected? } → { ok }: 409 if the file changed since expected
 *   POST caption-tracks/from-subtitles { name?, clips? } → { src, text }: what is said (by `clips` alone when given: the
 *                                    files they play, not their ids) as a new caption track's file (captions/<name>.vtt,
 *                                    a number added when taken)
 *   GET  caption-tracks/speech?clips=a,b → { text }: the same, written nowhere (a caption track made again of it)
 *   POST caption-tracks/sync         { name?, label? } → { made?, updated? }: the captions of what is said kept in step
 *                                    with the film (syncSpeechCaptions): the track's file made, or written again
 *   POST caption-tracks/new          { name?, text? } → { src, text }: a new caption track's file, of a WebVTT or SRT
 *                                    file's text (importedVtt) or none; put in the film by the caller
 *   POST caption-tracks/translate    { src | text, language, name? } → { src, text }: a caption track's cues (or a
 *                                    WebVTT file's, `text`) translated, as a new file at the same times and places; 409 { code: 'no-translator' } when nothing can
 * @param {import('openfilm/kernel/server/http').Req} req @param {import('openfilm/kernel/server/http').Res} res @param {string} root @param {string} rest
 * @param {URL} url @param {{ translate?: (root: string) => Promise<import('./captions.mjs').TranslateLines | null> }} [options]
 */
export async function captionTrackRoutes(req, res, root, rest, url, { translate = async () => null } = {}) {
  if (rest === 'caption-tracks/file' && req.method === 'GET') {
    // As in playback and export, a linked track can be read only when its location was approved locally.
    const file = captionFile(root, url.searchParams.get('src'), { read: true });
    const text = await readFile(file, 'utf8').catch(() => null);
    if (text == null) throw new HttpError(404, `${url.searchParams.get('src')} is not there`);
    json(res, 200, { text });
    return true;
  }
  if (rest === 'caption-tracks/file' && req.method === 'PUT') {
    // Allow the previous version alongside the edited file for a conditional write.
    const { src, text, expected } = /** @type {{ src?: unknown, text?: unknown, expected?: unknown }} */ (await readJson(req, 8 << 20));
    if (typeof text !== 'string') throw new HttpError(400, 'which text? { src, text }');
    const file = captionFile(root, src);
    await mkdir(dirname(file), { recursive: true });
    await holding(file, async () => {
      if (expected !== undefined && await readStore(file) !== expected) throw new HttpError(409, 'The captions changed. Check the latest version and try again.');
      await writeAtomic(file, text);
    });
    json(res, 200, { ok: true });
    return true;
  }
  if (rest === 'caption-tracks/from-subtitles' && req.method === 'POST') {
    const { name, clips } = /** @type {{ name?: unknown, clips?: unknown }} */ (await readJson(req));
    json(res, 200, await subtitlesTrack(root, name, filesOf(clips)));
    return true;
  }
  if (rest === 'caption-tracks/speech' && req.method === 'GET') {
    const clips = url.searchParams.get('clips');
    json(res, 200, { text: await speechVtt(root, clips ? clips.split(',').filter(Boolean) : null) });
    return true;
  }
  if (rest === 'caption-tracks/new' && req.method === 'POST') {
    const { name, text } = /** @type {{ name?: unknown, text?: unknown }} */ (await readJson(req));
    const made = importedVtt(typeof text === 'string' ? text : '');
    if (made == null) throw new HttpError(400, 'This is not a WebVTT or SRT file with captions in it.');
    const src = await freeSrc(root, name);
    const file = captionFile(root, src);
    await mkdir(dirname(file), { recursive: true });
    await writeAtomic(file, made);
    json(res, 200, { src, text: made });
    return true;
  }
  if (rest === 'caption-tracks/sync' && req.method === 'POST') {
    const { name, label } = /** @type {{ name?: unknown, label?: unknown }} */ (await readJson(req));
    json(res, 200, await syncSpeechCaptions(root, { name, label: typeof label === 'string' && label.trim() ? label.trim() : 'Captions' }));
    return true;
  }
  if (rest === 'caption-tracks/translate' && req.method === 'POST') {
    const { src, text: given, language, name } = /** @type {{ src?: unknown, text?: unknown, language?: unknown, name?: unknown }} */ (await readJson(req));
    if (typeof language !== 'string' || !isFilmSubtitleLanguage(language)) throw new HttpError(400, `captions cannot be translated into "${String(language)}"`);
    /* the captions to translate: a track's file, or captions given whole (what is said, a subtitle file) kept nowhere */
    const text = typeof given === 'string' ? importedVtt(given) : await readFile(captionFile(root, src), 'utf8').catch(() => null);
    if (text == null) throw new HttpError(typeof given === 'string' ? 400 : 404, typeof given === 'string' ? 'This is not a WebVTT or SRT file with captions in it.' : `${String(src)} is not there`);
    const translator = await translate(root);
    if (!translator) throw new HttpError(409, CONNECT_TRANSLATOR, { code: 'no-translator' });
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    const vtt = readVtt(text);
    const lines = vtt.cues.map((c) => cuePlain(c.text).trim());
    let got;
    try {
      got = await translator({
        src: String(src ?? 'captions'), language, lines, times: vtt.cues.map((c) => ({ startSec: c.start, endSec: c.end })), text: lines.join(' '),
        words: [], dur: vtt.cues.at(-1)?.end ?? 0, signal: controller.signal,
      });
    } catch (e) {
      const err = /** @type {{ code?: unknown, status?: unknown }} */ (e);
      if (err?.code === 'not-connected' || err?.status === 401) throw new HttpError(409, CONNECT_TRANSLATOR, { code: 'no-translator' });
      throw new HttpError(502, String(/** @type {Error} */ (e)?.message ?? e));
    }
    if (!Array.isArray(got) || got.length !== lines.length || got.some((x) => typeof x !== 'string')) throw new HttpError(502, 'The translation came back with the wrong number of lines; nothing was kept. Try again.');
    const out = await freeSrc(root, typeof name === 'string' && name.trim() ? name : `${String(src ?? 'captions').replace(/^.*\//, '').replace(/\.vtt$/i, '')}.${language}`);
    /* the same cues, at the same times and places, in the same look: only the words are the other language's, and they
       are no longer Studio's words of what is said (a translation is not made again of the speech) */
    const notes = vtt.notes.filter((n) => !n.startsWith(SPEECH_NOTE) && !n.startsWith(CLIPS_NOTE) && !n.startsWith(SAID_NOTE));
    /* a line whose words were timed as said has its translation's words timed across it, so they light as the others do */
    const timed = (/** @type {string} */ text) => /<\d+:\d{2}/.test(text);
    const made = writeVtt({ ...vtt, notes, cues: vtt.cues.map((c, i) => {
      const words = got[i].trim();
      return { ...c, text: !words ? c.text : timed(c.text) ? timedText(words, c.start, c.end) : cueEscape(words) };
    }) });
    const file = captionFile(root, out);
    await mkdir(dirname(file), { recursive: true });
    await writeAtomic(file, made);
    json(res, 200, { src: out, text: made });
    return true;
  }
  return false;
}

/* an SRT caption's times, written as loosely as players take them: `00:00:07, 587`, `0:0:7,5` */
const SRT_TIME = String.raw`(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,:]\s*(\d{1,3})\d*)?`;
const SRT_TIMES = new RegExp(String.raw`^\s*${SRT_TIME}\s*-->\s*${SRT_TIME}(?![\d.,:])\s*(.*)$`);
/* times that cannot be read */
const SRT_BAD_TIMES = /^\s*\d+:\d+:\d+(?:[.,:]\s*\d|\s*-->)/;
/* a `<` that begins no tag and no word's time is one of the words: `<<Hello>>`, `an <h2>` */
const SRT_LESS_THAN = /<(?!\s*(?:\/\s*)?(?:(?:[bius]|br|c|ruby|rt)(?:\.[^\s<>]*)?\s*\/?|(?:font|v|lang)(?:[\s.][^<>]*)?)>|[\d:.]+>)/gi;
/** @param {string | undefined} h @param {string} m @param {string} s @param {string | undefined} ms */
const srtSeconds = (h, m, s, ms) => vttSeconds(`${h ?? 0}:${m}:${s.padStart(2, '0')}.${ms ?? 0}`);

/**
 * An SRT file's captions, read as players read them: one's words go on to the next one's times, whether a blank line
 * is before them, among them or missing after them. A cue of WebVTT has no blank line, so the words are closed up.
 * @param {string} text
 */
function srtCues(text) {
  /** @type {import('../lib/captions.mjs').VttCue[]} */
  const cues = [];
  /** The caption being read; null before the first, and after times that cannot be read. @type {import('../lib/captions.mjs').VttCue | null} */
  let cue = null;
  /** The lines since its times. @type {string[]} */
  let lines = [];
  const number = (/** @type {number} */ i) => /^\s*\d+\s*$/.test(lines[i] ?? '');
  /** Whether a block starts after line `i`: a blank one, or the beginning of the file. */
  const starts = (/** @type {number} */ i) => (i < 0 ? !cue : !lines[i].trim());
  /** What the file has over its first times: some number their captions, a few name them, others do neither. @type {'number' | 'name' | 'none' | undefined} */
  let over;
  /** How many times came so far, those that cannot be read too. */
  let count = 0;
  /** Numbers over times in a file with none over its first ones: what another would have in common with each, and the words without it. @type {{ like: string[], cue: import('../lib/captions.mjs').VttCue | null, text: string }[]} */
  const unsure = [];
  /** Ends the caption being read. @param {boolean} [times] whether the next one's times come here; at the end of the file every line is words */
  const close = (times = false) => {
    /* over the times is the next caption's number: right over them or a block of its own. A name is one only in a file
       that names its captions */
    const all = lines, last = all.findLastIndex((l) => l.trim());
    const right = last === all.length - 1, own = starts(last - 1);
    over ??= last < 0 ? 'none' : number(last) ? 'number' : right && own ? 'name' : 'none';
    const id = times && last >= 0 && (number(last) ? right || own : right && own && over === 'name');
    /* a file joined from pieces of WebVTT has their headers and notes among its captions */
    const aside = all.findIndex((l, i) => i > 0 && starts(i - 1) && /^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(l));
    const words = (/** @type {number} */ to) => all.slice(0, aside < 0 ? to : Math.min(aside, to)).join('\n').replace(/\{\\[^}]*\}/g, '')
      .split('\n').filter((l) => l.trim()).join('\n').trim().replace(SRT_LESS_THAN, '&lt;');
    /* how far it is from its caption's place in the file */
    const off = id && over === 'none' ? Number(all[last]) - count - 1 : 0;
    if (off) unsure.push({ like: [`+${off}`, `=${Number(all[last])}`], cue, text: words(last) });
    if (cue) cue.text = words(id && !off ? last : all.length);
    if (times) count++;
    lines = [];
  };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const at = SRT_TIMES.exec(line);
    /* as in WebVTT, a block's first line or the one under its number; among the words, `9:00 --> 10:00` is words */
    const first = starts(lines.length - 1) || starts(lines.length - 2);
    if (at && (at[1] || first)) {
      close(true);
      cue = { id: `c${cues.length + 1}`, start: srtSeconds(at[1], at[2], at[3], at[4]), end: srtSeconds(at[5], at[6], at[7], at[8]), settings: at[9].trim(), text: '' };
      cues.push(cue);
    } else if (first && SRT_BAD_TIMES.test(line)) {
      /* a caption that cannot be read is left out: its words are not those of the one before */
      close(true);
      cue = null;
    } else lines.push(line);
  }
  close();
  /* only the first number is missing, as in a file cut from a longer one, when another is as far from its place (`149`,
     `150`) or the same (some files have `1` over every caption). One alone is words: `1984` */
  const once = new Set(), twice = new Set();
  for (const x of unsure.flatMap((u) => u.like)) (once.has(x) ? twice : once).add(x);
  for (const u of unsure) if (u.cue && u.like.some((x) => twice.has(x))) u.cue.text = u.text;
  return cues;
}

/**
 * A caption track's file from a WebVTT or SRT file's text: a WebVTT file as it is; an SRT file's cues at their times,
 * known as `c1`, `c2`… (its numbers are no CSS ids), its position tags (`{\an8}`) dropped. '' gives a file with no
 * cues. Null: text with no cue in it.
 * @param {string} text
 */
export function importedVtt(text) {
  if (!text.trim()) return 'WEBVTT\n';
  const body = text.replace(/^\uFEFF/, '');
  const srt = !body.startsWith('WEBVTT');
  const vtt = readVtt(srt ? `WEBVTT\n\n${body}` : body);
  if (srt) vtt.cues = srtCues(body);
  if (!vtt.cues.length) return null;
  return srt ? writeVtt(vtt) : body;
}

/** A caption track's file not taken yet: captions/<name>.vtt, a number added when that one is. @param {string} root @param {unknown} name */
async function freeSrc(root, name) {
  const base = (typeof name === 'string' && name.trim() ? name.trim() : 'captions').replace(/[\\/:*?"<>|]+|^\.+/g, '-').slice(0, 60);
  let src = `${CAPTIONS_FOLDER}/${base}.vtt`;
  for (let n = 2; await readFile(join(root, src)).then(() => true, () => false); n++) src = `${CAPTIONS_FOLDER}/${base}-${n}.vtt`;
  return src;
}

/** The files asked for, as film.html's clips name them (a clip's id is none): a list of strings, else null (all of them). @param {unknown} v */
const filesOf = (v) => (Array.isArray(v) && v.length ? v.map(String) : null);

/**
 * What is said in the film (by `clips` alone when given), as its subtitle style shows it, as a caption track's file.
 * @param {string} root @param {readonly string[] | null} [clips]
 */
async function speechVtt(root, clips = null) {
  const stored = await readSubtitleStyle(root);
  const style = stored ?? FILM_SUBTITLE_DEFAULT;
  const { cues } = await filmCaptions(root);
  const said = clips ? cues.filter((c) => c.src !== undefined && clips.includes(c.src)) : cues;
  const shown = filmSubtitleShown(said, style);
  const text = subtitlesVtt(shown, style, clips);
  if (!stored || !shown.length) return text;
  const vtt = readVtt(text);
  vtt.notes.push(await subtitleLayoutNote(vtt, style, shown));
  return writeVtt(vtt);
}

/**
 * What is said (by `clips` alone when given), as its style shows it, written as a new caption track's file.
 * @param {string} root @param {unknown} name @param {readonly string[] | null} [clips]
 */
async function subtitlesTrack(root, name, clips = null) {
  const src = await freeSrc(root, name);
  const text = await speechVtt(root, clips);
  const file = captionFile(root, src);
  await mkdir(dirname(file), { recursive: true });
  await writeAtomic(file, text);
  return { src, text };
}

/**
 * What is said now, each caption where the one with its words was put (in order: a line said twice keeps each its
 * own), any other where most of them are.
 * @param {readonly import('../lib/captions.mjs').VttCue[]} was @param {readonly import('../lib/captions.mjs').VttCue[]} said
 */
function placedCues(was, said) {
  /** @type {Map<string, number>} */
  const often = new Map();
  for (const c of was) often.set(c.settings, (often.get(c.settings) ?? 0) + 1);
  const most = [...often].sort((a, b) => b[1] - a[1])[0]?.[0];
  /** @type {Map<string, string[]>} */
  const put = new Map();
  for (const c of was) { const words = cuePlain(c.text); put.set(words, [...(put.get(words) ?? []), c.settings]); }
  return said.map((c) => ({ ...c, settings: put.get(cuePlain(c.text))?.shift() ?? most ?? c.settings }));
}

/** Words as they are compared, whatever marks and spaces they are written with. @param {string} words */
const bare = (words) => words.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/**
 * Whether all that is said is on the picture already as lines of words (a title read aloud): captions of it would show
 * the same words twice.
 * @param {import('../lib/film-doc.d.mts').FilmDoc} doc @param {import('../lib/captions.mjs').Vtt} said
 */
function shownAsWords(doc, said) {
  const shown = doc.tracks.flatMap((t) => (t.hidden ? [] : t.clips)).filter((c) => isTextClipSrc(c.src))
    .flatMap((c) => (Array.isArray(c.overrides) ? /** @type {{ text?: unknown }[]} */ (c.overrides) : []).flatMap((o) => (typeof o?.text === 'string' ? [bare(o.text)] : [])));
  return shown.length > 0 && said.cues.every((c) => shown.some((words) => words.includes(bare(cuePlain(c.text)))));
}

/**
 * The captions of what is said kept in step with the film, from its transcripts as they are (a voice made with its
 * words timed has one; nothing is transcribed here). With no caption track in the film at all, and none made before (a
 * file of them in captions/ the film has no track for is one the person took out), a track of them is put on top once
 * something is said that is not on the picture already (a line of words read aloud). One in the film still as Studio wrote it (untouchedSpeech) is written again when what is said
 * changes, its look kept (a cue's own look goes: the cues are new). One whose words the person changed keeps them, and
 * its captions still go where the speech they show is now (caption-follow.mjs followSpeech): the words are theirs, the
 * times the speech's. Either write is Studio's own, so the agents are told of it (person-edits.mjs studioWrote).
 * @param {string} root @param {{ name?: unknown, label: string }} o
 * @returns {Promise<{ made?: string, updated?: string }>}
 */
export async function syncSpeechCaptions(root, { name, label }) {
  const doc = /** @type {import('../lib/film-doc.d.mts').FilmDoc | null} */ ((await readProjectFilm(root)).doc);
  if (!doc) return {};
  const read = async (/** @type {string} */ src) => {
    const text = await readFile(join(root, src), 'utf8').catch(() => null);
    return text == null ? null : readVtt(text);
  };
  let speech = null;
  for (const t of doc.tracks) {
    const vtt = t.captions ? await read(t.captions.src) : null;
    if (t.captions && vtt && madeOfSpeech(vtt)) { speech = { src: t.captions.src, vtt }; break; }
  }
  const said = readVtt(await speechVtt(root, speech ? speechClips(speech.vtt) : null));
  if (speech) {
    const was = speech.vtt;
    /* the person's words are theirs: written again only when they are Studio's, or when what is said now says them
       all (a cut took out a caption's words with its sound); else each caption, its words kept, goes with its speech */
    const words = (/** @type {import('../lib/captions.mjs').Vtt} */ v) => v.cues.map((c) => cuePlain(c.text)).join('\n');
    if (!untouchedSpeech(was) && words(was) !== words(said)) {
      const there = followSpeech(was, said);
      const followed = there && { ...there, cues: carryLooks(was.cues, there.cues) };
      const next = followed ? writeVtt(followed) : null;
      if (!followed || !next || next === writeVtt(was)) return {};
      await writeAtomic(captionFile(root, speech.src), next);
      /* only the note of what is said written again (the captions are where it is): nothing to tell */
      const captions = (/** @type {import('../lib/captions.mjs').Vtt} */ v) => writeVtt({ ...v, notes: [] });
      if (captions(followed) === captions({ ...was, cues: [...was.cues].sort((a, b) => a.start - b.start || a.end - b.end) })) return {};
      studioWrote(root, `file\0${speech.src}`, `OpenFilm's automatic captions moved the captions in ${speech.src} with what is said in the film now, keeping the words changed by hand.`);
      return { updated: speech.src };
    }
    const ordinary = (/** @type {import('../lib/captions.mjs').Vtt} */ v) => writeVtt({ ...v, notes: v.notes.filter((n) => !n.startsWith(SUBTITLE_LAYOUT_NOTE)) });
    // Upgrade only a proven unedited migration. If somebody changed the track's styling, position or
    // words, keep that WebVTT authoritative; an editor opening it must not reinstate the old look.
    const stamped = was.notes.some((n) => n.startsWith(SUBTITLE_LAYOUT_NOTE));
    if (stamped && !await subtitleLayout(was)) return {};
    const keepLayout = said.notes.some((n) => n.startsWith(SUBTITLE_LAYOUT_NOTE))
      && (stamped || ordinary(was) === ordinary(said));
    if (keepLayout) {
      const next = writeVtt(said);
      if (next === writeVtt(was)) return {};
      await writeAtomic(captionFile(root, speech.src), next);
      studioWrote(root, `file\0${speech.src}`, `OpenFilm's automatic captions wrote ${speech.src} again to match what is said in the film now.`);
      return { updated: speech.src };
    }
    /* the same words at the same times: a caption moved clear of something in the picture stays where it was put; the
       keywords picked in them, and any look on some of a caption's words, stay on those words */
    const spoken = (/** @type {import('../lib/captions.mjs').VttCue} */ c) => JSON.stringify([c.start, c.end, c.text]);
    const again = carryLooks(was.cues, said.cues);
    if (was.cues.map(spoken).join() === again.map(spoken).join()) return {};
    const placed = placedCues(was.cues, again);
    const styles = was.styles.map((b) => b.replace(/::cue\(#[^)]*\)\s*\{[^}]*\}\s*/g, '')).filter((b) => b.replace(/^STYLE\s*/, '').trim());
    const next = writeVtt({ ...was, notes: said.notes.filter((n) => !n.startsWith(SUBTITLE_LAYOUT_NOTE)), styles, cues: placed });
    if (next === writeVtt(was)) return {};
    await writeAtomic(captionFile(root, speech.src), next);
    studioWrote(root, `file\0${speech.src}`, `OpenFilm's automatic captions wrote ${speech.src} again to match what is said in the film now.`);
    return { updated: speech.src };
  }
  if (!said.cues.length) return {};
  /* a film with captions of its own (written by the person, or by another tool from what is said) is theirs: a track of
     Studio's on top would show the same words twice (#646) */
  if (doc.tracks.some((t) => t.captions) || shownAsWords(doc, said)) return {};
  for (const f of await readdir(join(root, CAPTIONS_FOLDER)).catch(() => [])) {
    const vtt = f.endsWith('.vtt') ? await read(`${CAPTIONS_FOLDER}/${f}`) : null;
    if (vtt && madeOfSpeech(vtt)) return {};
  }
  const made = await subtitlesTrack(root, name ?? label);
  /* made by Studio, not asked for: Studio's own edit, not the person's; the agent is told, so a film.html it wrote from
     an earlier copy is not a surprise */
  await editProjectFilm(root, null, [{ op: 'captions', at: 0, captions: { src: made.src, kind: 'captions', label } }], { by: 'studio' });
  studioWrote(root, `track\0${made.src}`, `OpenFilm's automatic captions added a caption track of what is said to film.html: ${made.src}.`);
  return { made: made.src };
}
