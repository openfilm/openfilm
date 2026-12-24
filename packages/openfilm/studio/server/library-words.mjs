// @ts-check
/**
 * What the person's files show and say, as far as it is known without asking anyone: what is in a picture this computer
 * sees by itself (library-seen.mjs), and of what colour it is (library-colours.mjs); one a service made is known by the
 * words it was asked with too, and what is said in a recording is known once one of the films it is in has its captions,
 * or a transcript lies beside it. So a photo is found by what is in it, and a clip by the moment it is seen or said
 * (studio/ui components/library-page Search).
 *
 * A file is the same one in the library and in a project by its fingerprint (library-looks.mjs keeps it).
 */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { catalogListing } from './asset-library.mjs';
import { coloursOfFile, libraryColours } from './library-colours.mjs';
import { keptFacts } from './library-facts.mjs';
import { printOf } from './library-looks.mjs';
import { knownMedia } from './media-index.mjs';
import { howMade, madeByFingerprint } from './media-made.mjs';
import { seenIn, seenOf } from './library-seen.mjs';
import { libraryRel, libraryRoot } from './saved.mjs';
import { readTranscript, transcriptPath } from './transcripts.mjs';

/** @typedef {{ path: string, at: number, until: number, text: string }} Said  a line, with its times in the file (ms) */

/** How many things are told of one picture: the surest of them. */
const SHOWS = 8;
/** Lines answered at the most, and of one file. */
const MOST = 60;
const OF_ONE = 6;

/** @type {Map<string, { stamp: number, lines: { text: string, startMs: number, endMs: number }[] | null }>} */
const read = new Map();
/** The lines of a media file's transcript in the folder it is in, read again when it changes. @param {string} root @param {string} src */
async function linesOf(root, src) {
  const file = join(root, ...transcriptPath(src).split('/'));
  const stamp = (await stat(file).catch(() => null))?.mtimeMs;
  if (stamp === undefined) { read.delete(file); return null; }
  const had = read.get(file);
  if (had?.stamp === stamp) return had.lines;
  const lines = (await readTranscript(root, src).catch(() => null))?.lines.map(({ text, startMs, endMs }) => ({ text, startMs, endMs })) ?? null;
  if (read.size > 2000) read.delete(/** @type {string} */ (read.keys().next().value));
  read.set(file, { stamp, lines });
  return lines;
}

/** Where a file lies in the films it is in, by its fingerprint. @typedef {Map<string, { root: string, path: string }[]>} Places */
/** @returns {Promise<Places>} */
async function placesInFilms() {
  /** @type {Places} */
  const places = new Map();
  for (const one of await knownMedia()) if (one.kind !== 'image') places.set(one.fp, [...(places.get(one.fp) ?? []), { root: one.place, path: one.path }]);
  return places;
}
/** What is said in one of the library's files: its own transcript, else that of a film it is in. @param {string} root @param {string} path @param {string | undefined} print @param {Places} places */
async function saidBy(root, path, print, places) {
  let lines = await linesOf(root, libraryRel(path));
  if (!lines) for (const at of (print && places.get(print)) || []) { lines = await linesOf(at.root, at.path); if (lines) break; }
  return lines;
}
/**
 * What is known of one of them beside what its file says: what it shows (`left`: that is still being looked at), the
 * colours it is made of, all that is said in it, and of one a model made the words it was asked with.
 *   GET /api/saved/about?path=saved/…&lang=
 * @param {string} path @param {string} lang
 */
export async function aboutFile(path, lang) {
  const { files } = await catalogListing('saved', 'all');
  const file = files.find((one) => one.path === path);
  if (!file) return { shows: [], left: false, made: [], lines: [], how: null };
  const print = await printOf(file);
  const heard = file.kind === 'video' || file.kind === 'audio';
  const [seen, colours, lines, how] = await Promise.all([
    seenOf(files, path, lang), coloursOfFile(file),
    heard ? placesInFilms().then(async (places) => saidBy(await libraryRoot(), path, print, places)) : null,
    print ? howMade(print) : null,
  ]);
  return { shows: seen.things.slice(0, SHOWS), left: seen.left, made: colours?.made ?? [], lines: (lines ?? []).map(({ text, startMs, endMs }) => ({ at: startMs, until: endMs, text })), how };
}

const fold = (/** @type {string} */ text) => text.toLowerCase().normalize('NFKC');

/**
 * Files that show what these words name (`shown`), a clip with the moments it does, and lines that say them (`said`), the
 * file's own first. `left` of `of`: pictures and clips not looked at yet.
 * `lang`: the language of the app they were typed in.
 * @param {string} q @param {string} [lang] @returns {Promise<{ shown: import('./library-seen.mjs').Shown[], said: Said[], left: number, of: number }>}
 */
export async function librarySays(q, lang) {
  const words = fold(q).split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return { shown: [], said: [], left: 0, of: 0 };
  const has = (/** @type {string} */ text) => { const all = fold(text); return words.every((word) => all.includes(word)); };
  const listing = await catalogListing('saved', 'all');
  const files = listing.files.filter((file) => ['video', 'image', 'audio'].includes(file.kind));
  const known = await keptFacts(files);
  const [root, made, places] = [await libraryRoot(), await madeByFingerprint(), await placesInFilms()];
  const { shown, left, of } = await seenIn(q, files, lang, () => libraryColours(files));
  const seen = new Set(shown.map((one) => one.path));
  /** @type {Said[]} */
  const said = [];
  for (const file of files) {
    const print = known.get(file.path)?.f;
    const how = print ? made.get(print) : undefined;
    if (how?.words && file.kind !== 'audio' && !seen.has(file.path) && has(how.words)) shown.push({ path: file.path });
    if (file.kind === 'image' || said.length >= MOST) continue;
    /* a voice made from words says them; its transcript, when there is one, says when */
    const lines = await saidBy(root, file.path, print, places);
    for (const line of (lines ?? []).filter((one) => has(one.text)).slice(0, OF_ONE)) said.push({ path: file.path, at: line.startMs, until: line.endMs, text: line.text });
  }
  return { shown, said: said.slice(0, MOST), left, of };
}
/** The files a model made, by their place: the one mark of it kept (nothing is written into a file). @param {readonly import('./library-facts.mjs').Listed[]} files @returns {Promise<string[]>} */
export async function madeAmong(files) {
  const made = await madeByFingerprint();
  if (!made.size) return [];
  const known = await keptFacts(files);
  return files.filter((file) => { const print = known.get(file.path)?.f; return Boolean(print && made.get(print)?.made); }).map((file) => file.path);
}
