// @ts-check
/**
 * `openfilm film captions` (plugin.json `actions`, actions.mjs): what a recording of the film says, printed to read; or
 * the captions written of it as plain lines, timed (caption-lines.mjs) and put on the film as its caption track.
 */
import { readFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { probe } from 'openfilm/kernel/server/derived';
import { inProject } from 'openfilm/kernel/server/files';
import { readTranscript, transcriptPath, writeTranscript } from 'openfilm/kernel/server/transcripts';
import { clipKind } from '../lib/media-kind.mjs';
import { CAPTION_LINE_RULES, clock, heardRows, timeLines, writtenRows } from './caption-lines.mjs';
import { syncSpeechCaptions } from './caption-tracks.mjs';
import { readProjectFilm } from './film.mjs';

/** At most this many of one kind are listed. */
const LISTED = 40;
/** What Studio calls a caption track, in the language it is in. @param {string} text */
const labelOf = (text) => (/[\u3040-\u30ff]/.test(text) ? '字幕' : /[\uac00-\ud7af]/.test(text) ? '자막' : /[\u4e00-\u9fff]/.test(text) ? '字幕' : 'Captions');

/** @param {string} root @param {Record<string, unknown>} input @param {string} cwd @returns {Promise<{ ok: boolean, lines: string[], data?: unknown, written?: string[] }>} */
export async function captionsOf(root, input, cwd) {
  const no = (/** @type {string[]} */ ...lines) => ({ ok: false, lines });
  const doc = /** @type {import('../lib/film-doc.d.mts').FilmDoc | null} */ ((await readProjectFilm(root).catch(() => null))?.doc ?? null);
  const inFilm = [...new Set((doc?.tracks ?? []).flatMap((t) => t.clips.map((c) => c.src).filter((s) => ['video', 'sound'].includes(String(clipKind(s))))))];
  const named = typeof input.src === 'string' ? relative(root, resolve(isAbsolute(input.src) ? '/' : cwd, input.src)).replaceAll('\\', '/') : null;
  if (named !== null && !inProject(root, named)) return no(`${String(input.src)} is not in this project.`);
  let src = named;
  if (src === null) {
    const speaks = [];
    for (const s of inFilm) if (inProject(root, s) && await readTranscript(root, s)) speaks.push(s);
    if (speaks.length !== 1) {
      return no(speaks.length ? `Several recordings of the film speak; name one: ${speaks.join(', ')}` : 'Nothing in the film has a transcript yet: openfilm media get asr --src <recording>, then name it here.');
    }
    src = speaks[0];
  }
  const heard = await readTranscript(root, src);
  if (!heard) return no(`${src} has no transcript yet: openfilm media get asr --src ${src}, or write ${src.replace(/\.[^./]+$/, '')}.vtt with the words and their times.`);
  if (typeof input.lines !== 'string') {
    const rows = heardRows(heard.lines);
    return { ok: true, lines: [`# ${src}, as heard: a breath a row, with when it starts`, ...rows.map((r) => `${clock(r.startMs)}  ${r.text}`)], data: { src, rows } };
  }
  const body = await readFile(resolve(cwd, input.lines), 'utf8').catch(() => null);
  if (body === null) return no(`${input.lines} cannot be read.`);
  const rows = writtenRows(body);
  if (!rows.length) return no(`${input.lines} has no captions in it: one a line.`);
  const file = await probe(root, src).catch(() => null);
  const tall = Boolean(doc?.stage && doc.stage.h > doc.stage.w);
  const { lines, notes } = timeLines(heard.lines, rows, { tall, ...(heard.cut ? { cut: true } : {}), ...(file?.dur ? { durMs: file.dur * 1000 } : {}) });
  await writeTranscript(root, src, { lines, cut: true, ...(heard.speaker ? { speaker: heard.speaker } : {}) });
  const written = [transcriptPath(src)];
  const label = labelOf(rows.join(''));
  const track = inFilm.includes(src) ? await syncSpeechCaptions(root, { name: label, label }) : null;
  const made = track?.made ?? track?.updated;
  if (made) written.push(made);
  const caption = (await readProjectFilm(root).catch(() => null))?.doc?.tracks.find((/** @type {{ captions?: { src: string } }} */ t) => t.captions)?.captions?.src;
  const list = (/** @type {string} */ title, /** @type {readonly string[]} */ items) => (items.length ? ['', title, ...items.slice(0, LISTED).map((x) => `  ${x}`), ...(items.length > LISTED ? [`  and ${items.length - LISTED} more`] : [])] : []);
  const at = (/** @type {{ atMs: number, text: string }} */ x) => `${clock(x.atMs)}  ${x.text}`;
  const most = tall ? CAPTION_LINE_RULES.tallCells : CAPTION_LINE_RULES.wideCells;
  return {
    ok: true,
    written,
    data: { src, captions: lines.length, track: caption ?? null, notes },
    lines: [
      `${rows.length} captions, timed by the words heard: ${transcriptPath(src)}`,
      !inFilm.includes(src) ? `${src} is not in the film yet: once it is (openfilm cut add ${src}), run this again to put them on the picture.`
        : made ? `On the picture: ${made}. Its STYLE is their look, a cue's settings where it sits.`
          : caption ? `The film's caption track ${caption} is not made of what is said here, or shows it already: it is left as it was.`
            : 'The film shows no captions of it: its caption track was taken out before, or its words are on the picture already.',
      ...list('Words that differ from what was heard:', notes.changed.map((c) => `${clock(c.atMs)}  ${c.from} → ${c.to}${c.times > 1 ? ` (${c.times} times)` : ''}`)),
      ...list('No line was given for these parts: their captions are as they were heard, or as you wrote them before.', notes.apart.map((x) => `${clock(x.fromMs)} – ${Number.isFinite(x.toMs) ? clock(x.toMs) : 'the end'}`)),
      ...list('Heard, and in no caption:', notes.left.map(at)),
      ...list('In the captions, and not heard:', notes.added.map(at)),
      ...list(`Longer than one row reads at a glance (${most} full-width characters, ${most * 2} letters):`, notes.long.map(at)),
      ...list('On screen too briefly to read:', notes.fast.map(at)),
    ],
  };
}
