// @ts-check
/**
 * A film shared with the Community (community-share.mjs shares the rest the same way): a whole project others open as
 * their own. The person picks what of it goes: its edit always (film.html and what it plays, its description and the
 * pictures that shows, its render, the film's own state), what another plugin keeps of it (its part: a board and what
 * it shows, the canvas's), its other media. Moved out of community-share.mjs as it was; the film library's routes
 * answer it (plugins/film/server.mjs).
 */
import { constants, createReadStream, createWriteStream, existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { PLAYBACK_CAPTIONS_DIR, filmPlayback, playbackCaptions, playbackMade, playbackMaking, probe } from './community-playback.mjs';
import { filmClosure, folderView } from './closure.mjs';
import { kindOf, readFilmFile } from '../lib/film-doc.mjs';
import { MARKERS_FILE, parseMarkers } from '../markers.mjs';
import { projectFiles } from './exports.mjs';
import { sharedParts, sharesOf } from 'openfilm/kernel/project-folder';
import { HttpError } from 'openfilm/kernel/server/http';
import { forgetIndex } from 'openfilm/kernel/server/examples';
import {
  LANGUAGES, MIB, README, PICTURE_MAX_BYTES, SLUG, accountKey, ask, failed, goOn, isCancelled, jobDone, newJob, pictureOf, put, sha256Of, sha256OfFile, signInFirst, text, unlessCancelled, wrong,
} from 'openfilm/kernel/server/community-share';

/** @typedef {import('openfilm/kernel/server/community-share').Submission} Submission @typedef {import('openfilm/kernel/server/community-share').ShareJob} ShareJob @typedef {import('openfilm/kernel/server/community-share').Options} Options */

/** Where a project keeps the name it was shared under (in Studio's own folder of it, never shared itself). */
const FILM_SHARED_AS = '.openfilm/community.json';
/**
 * Where Studio notes that the film's render was made with its caption tracks out of its picture (Publish's: an export
 * with `captions: false`), so its playback carries them for a player to draw (community-playback.mjs playbackCaptions).
 */
const RENDER_NOTE = '.openfilm/community/render.json';

/** The film library's name (its manifest's): what it shares of Studio's folder goes with the edit. */
const OWN = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')).name;
/** A part's name: `edit`, `media`, or the plugin's whose it is. */
const PART = /^[a-z][a-z0-9-]{0,39}$/;
/**
 * What the Community takes as a film (@openfilm/core communityFilmProblem): how many files, how much in all besides its
 * render, each, and its render (River 2026-11-28: "a finished film up to 1 GB, its files up to 1 GB").
 */
export const FILM_LIMITS = { files: 1500, bytes: 1024 * MIB, fileBytes: 1024 * MIB, renderBytes: 1024 * MIB };
/** Its render: `<folder>.mp4` beside film.html, as `openfilm film render` and Publish write it. */
const isRenderOf = (/** @type {string} */ root, /** @type {string} */ name) => !name.includes('/') && /\.(mp4|webm|mov|m4v)$/i.test(name) && name.replace(/\.[^.]+$/, '') === basename(root);
/** The kinds of video a render may be. */
const RENDER_KINDS = ['mp4', 'webm', 'mov', 'm4v'];

/** How long each render plays, by where it is and what it is now (its change time and size): read once. */
const lengths = new Map();
/**
 * How long a render plays (seconds), as ffprobe reads it; null when it cannot be read. A render that is the film as it
 * is now is how long the film is, whether or not Studio drew the film since it changed (a person who picked a cover
 * of their own, or never opened the film after an edit, has had nothing drawn: River, 2026-12-04, forwarding a
 * person's screenshot of Publish saying there was no film yet, on a film made and played).
 * @param {string} file @returns {Promise<number | null>}
 */
export async function renderLength(file) {
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return null;
  const key = `${file}\0${info.mtimeMs}:${info.size}`;
  if (!lengths.has(key)) {
    if (lengths.size > 200) lengths.clear();
    lengths.set(key, probe(file).then((p) => (p.seconds > 0 ? p.seconds : null), () => null));
  }
  return lengths.get(key);
}

/**
 * Notes that `file`, the film's render just made, has its caption tracks out of its picture: by its name, size, change
 * time and SHA-256, so a render put in its place after (an export, a video of one's own, `openfilm film render`, each
 * with them drawn in) is never taken for it. @param {string} root @param {string} file
 */
export async function noteCaptionsApart(root, file) {
  const info = await stat(file);
  const sha256 = await sha256OfFile(file);
  await mkdir(join(root, '.openfilm', 'community'), { recursive: true });
  await writeFile(join(root, ...RENDER_NOTE.split('/')), `${JSON.stringify({ render: basename(file), bytes: info.size, mtimeMs: info.mtimeMs, sha256, captions: 'apart' }, null, 2)}\n`);
}

/**
 * Whether the render `file` is the one noted with its caption tracks apart: by its SHA-256 when it is known (a share),
 * else by its size and change time (what Publish shows). @param {string} root @param {string} file @param {string | null} [sha256]
 */
async function captionsApartIn(root, file, sha256 = null) {
  const note = await readFile(join(root, ...RENDER_NOTE.split('/')), 'utf8').then((t) => JSON.parse(t), () => null);
  if (!note || note.captions !== 'apart' || note.render !== basename(file)) return false;
  if (sha256) return note.sha256 === sha256;
  const info = await stat(file).catch(() => null);
  return Boolean(info && info.size === note.bytes && Math.abs(info.mtimeMs - note.mtimeMs) < 1);
}

/**
 * The caption tracks the film shows (film.html's, not hidden), in its order, as a player draws them over a render made
 * without them: each one's file in the project (`src`), its language and name when it says them. Those whose file is
 * not there are left out. @param {string} root
 * @returns {Promise<{ src: string, srclang?: string, label?: string }[]>}
 */
export async function shownCaptions(root) {
  const { doc } = readFilmFile(await readFile(join(root, 'film.html'), 'utf8').catch(() => ''));
  const out = [];
  for (const track of doc?.tracks ?? []) {
    const c = /** @type {{ src?: unknown, srclang?: unknown, label?: unknown } | undefined} */ (track.captions);
    if (!c || track.hidden || typeof c.src !== 'string') continue;
    const src = c.src.split(/[?#]/, 1)[0] ?? '';
    if (!src || src.split('/').includes('..') || !existsSync(join(root, ...src.split('/')))) continue;
    out.push({ src, ...(typeof c.srclang === 'string' && c.srclang ? { srclang: c.srclang } : {}), ...(typeof c.label === 'string' && c.label ? { label: c.label } : {}) });
  }
  return out;
}

/** A project's render as it is now: its file, and whether the film changed since it was made. @param {string} root */
export async function currentRender(root) {
  const { render, file } = await renderOf(root);
  return render && !render.stale ? file : null;
}

/**
 * A project's render and when it was made, read as filmShareable reads it: `stale` when a file the film plays changed
 * after it. @param {string} root
 */
async function renderOf(root, /** @type {FilmFile[] | null} */ edit = null) {
  const files = edit ?? (await filmParts(root)).parts.edit ?? [];
  const own = basename(root);
  const made = files.find((f) => !f.name.includes('/') && /\.(mp4|webm|mov|m4v)$/i.test(f.name) && f.name.replace(/\.[^.]+$/, '') === own);
  const at = made ? (await stat(made.file).catch(() => null))?.mtimeMs ?? 0 : 0;
  const newest = await newestOf(files.filter((f) => f !== made));
  const render = made ? { name: made.name, bytes: made.size, at: new Date(at).toISOString(), stale: newest > at + 1000 } : null;
  return { render, file: made?.file ?? null, newest };
}

/** When a file the film plays last changed (its render, Studio's own folder and its descriptions aside). @param {FilmFile[]} files */
async function newestOf(files) {
  const played = files.filter((f) => !f.name.startsWith('.openfilm/') && !README.test(f.name) && !README_IN.test(f.name));
  return Math.max(0, ...(await Promise.all(played.map((f) => stat(f.file).then((s) => s.mtimeMs, () => 0)))));
}

/**
 * A video made elsewhere put in as the film's render (`<folder>.<ext>` beside film.html), the render it had moved to the
 * trash first (`trash`): an export of it the person made before (`from.file`, made from the film as it was at
 * `from.madeAt`, which its render is then dated, so a film changed since is said so), or a video of their own sent
 * (`from.body`, named `from.name`). The Community plays it, so it must be a video ffprobe reads, of at most a render's
 * size (FILM_LIMITS.renderBytes). River, 2026-12-04, forwarding a person who had exported
 * their film, found no way to upload the video, and had to export it again.
 * @param {string} root
 * @param {{ file: string, madeAt?: number } | { body: NodeJS.ReadableStream, name: string }} from
 * @param {(root: string, name: string) => Promise<unknown>} trash
 * @returns {Promise<{ name: string, bytes: number }>}
 */
export async function putRender(root, from, trash) {
  const asked = 'file' in from ? from.file : from.name;
  const ext = extname(String(asked)).slice(1).toLowerCase();
  if (!RENDER_KINDS.includes(ext)) throw new HttpError(415, 'A film plays from an MP4, MOV, WebM or M4V video.', { code: 'not-video' });
  const name = `${basename(root)}.${ext}`;
  const into = join(root, `.${name}.${process.pid}.${Date.now()}.putting`);
  try {
    if ('file' in from) {
      const info = await stat(from.file).catch(() => null);
      if (!info?.isFile()) throw new HttpError(404, 'That video is not there any more.', { code: 'gone' });
      if (info.size > FILM_LIMITS.renderBytes) throw new HttpError(413, 'The video is more than a film\'s render may be.', { code: 'too-big' });
      /* cloned where the disk can (at once, no more room taken), else copied */
      await copyFile(from.file, into, constants.COPYFILE_FICLONE);
    } else {
      let bytes = 0;
      const out = createWriteStream(into, { flags: 'wx' });
      await pipeline(from.body, async function* count(chunks) {
        for await (const chunk of chunks) {
          bytes += chunk.length;
          if (bytes > FILM_LIMITS.renderBytes) throw new HttpError(413, 'The video is more than a film\'s render may be.', { code: 'too-big' });
          yield chunk;
        }
      }, out);
      if (!bytes) throw new HttpError(400, 'The video is empty.', { code: 'not-video' });
    }
    const seconds = await probe(into).then((p) => p.seconds, () => 0);
    if (!(seconds > 0)) throw new HttpError(415, 'That file is no video a film plays from.', { code: 'not-video' });
    for (const kind of RENDER_KINDS) if (existsSync(join(root, `${basename(root)}.${kind}`))) await trash(root, `${basename(root)}.${kind}`);
    await rename(into, join(root, name));
    /* an export is the film as it was when it began: dated so, a film changed after it says so */
    if ('file' in from && from.madeAt) await utimes(join(root, name), new Date(), new Date(from.madeAt)).catch(() => {});
    const made = await stat(join(root, name));
    return { name, bytes: made.size };
  } finally {
    await rm(into, { force: true }).catch(() => {});
  }
}

/**
 * The videos of a film exported before that could be its render (each export as `exports.list` gives it: a video,
 * done, its file still there, not the render itself), newest first, each with whether the film changed after it began.
 * @param {string} root @param {Array<{ id: string, kind: string, status: string, outputs: string[], startedAt: number | null, at: number, finishedAt: number | null }>} jobs
 */
export async function exportedVideos(root, jobs) {
  const { newest } = await renderOf(root);
  const own = new Set(RENDER_KINDS.map((kind) => join(root, `${basename(root)}.${kind}`)));
  const out = [];
  for (const job of jobs) {
    const file = job.outputs[0];
    if (job.kind !== 'video' || job.status !== 'done' || !file || own.has(file) || !RENDER_KINDS.includes(extname(file).slice(1).toLowerCase())) continue;
    const info = await stat(file).catch(() => null);
    if (!info?.isFile() || info.size > FILM_LIMITS.renderBytes) continue;
    const began = job.startedAt ?? job.at;
    out.push({ id: job.id, name: basename(file), bytes: info.size, at: new Date(job.finishedAt ?? info.mtimeMs).toISOString(), stale: newest > began + 1000 });
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
/**
 * What says whose a film's files are and on what terms, by its name: a licence (`LICENSE`, `OFL.txt`,
 * `LICENSE-pdoom-video.txt`, `COPYING.LESSER`), its credits, a notice; a text file or one with no extension, never a
 * video or page called `credits`. A folder's README says it too (whose its code is, where it came from).
 */
const NOTICE = /^(?:licen[cs]e|copying|notice|credits|authors|attribution|ofl)(?:[-_. ][^/]*)?$/i;
const isNotice = (/** @type {string} */ name) => NOTICE.test(name) && (!name.includes('.') || /\.(?:txt|md|markdown|rst|text)$/i.test(name) || /^(?:LICEN[CS]E|COPYING)\.[A-Z0-9-]+$/.test(name));
const FOLDER_README = /^readme(?:\.(?:md|markdown|txt|rst))?$/i;
/** Its 说明 written in another language beside README.md, as GitHub's projects write them: README.zh-CN.md. */
const README_IN = /^readme\.[a-z]{2,3}(?:-[a-z0-9]{2,8})?\.md$/i;
/** A part of a large file, and how many go at once. */
const PART_TRIES = [1000, 3000, 8000, 15000, 30000];
const PARTS_AT_ONCE = 3;
/* text a person may have left a key in: read before it is sent anywhere */
const TEXT = /\.(?:html?|m?js|cjs|css|json|svg|md|txt|vtt|srt|csv)$/i;
const SECRETS = [/\bofk_[A-Za-z0-9_-]{16,}/, /\bsk-[A-Za-z0-9_-]{20,}/, /\bAKIA[0-9A-Z]{16}\b/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bgh[pousr]_[A-Za-z0-9]{36,}/, /\bxox[baprs]-[A-Za-z0-9-]{10,}/, /\bAIza[0-9A-Za-z_-]{35}\b/];

/**
 * Whether a path is one a shared film may hold: a name any system keeps (the Community's check has the same rule); of
 * Studio's folder, only what a plugin shares of it (`shared`).
 */
function filmPath(/** @type {string} */ path, /** @type {Set<string>} */ shared) {
  if (!path || path.length > 400) return false;
  const parts = path.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || /[\\:*?"<>|\u0000-\u001f]/.test(part) || /[. ]$/.test(part))) return false;
  if (parts[0] === '.git' || parts.includes('node_modules')) return false;
  return parts[0] === '.openfilm' ? shared.has(path) : true;
}

/** @typedef {{ name: string, file: string, size: number }} FilmFile a file by its path in the film, where it is on disk, and its size */


/**
 * The pictures a description shows that are files of its project, by their paths there: `![…](pictures/a.jpg)`, its
 * path as written (`./`, `<…>` and %-escapes undone); one from elsewhere (a link, data, a path out of the project) is
 * not among them. @param {string} text @returns {string[]}
 */
export function readmePictures(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/!\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g)) {
    let path = (m[1] ?? '').replace(/^<|>$/g, '').replace(/^\.\//, '');
    try { path = decodeURI(path); } catch { /* written plain */ }
    if (!path || /^[a-z][\w+.-]*:/i.test(path) || path.startsWith('/') || path.split('/').includes('..')) continue;
    out.add(path);
  }
  return [...out];
}

/** @typedef {{ parts: Record<string, FilmFile[]>, left: { path: string, why: 'empty' | 'name' | 'too-big', part: string }[] }} FilmParts */

/**
 * A project's files by the part of a shared film each belongs to, in that order: `edit`, then each plugin's that keeps
 * something of it (by its name: the canvas's boards and the files only they show), then `media`. A file the film plays
 * is its edit's, even when a board shows it too, and so are its description (README.md) and the pictures that shows,
 * the film's own render (`<folder>.mp4` beside film.html, as `openfilm film render` writes it), which its page in the
 * Community plays, and what the film library shares of Studio's folder; so are the licences, credits and notices at its
 * top and in each folder that holds a file of its edit or above one, and those folders' READMEs (the fonts' OFL.txt
 * beside them, the LICENSE of code it plays), which go wherever what they speak for goes; what another plugin shares of that folder and
 * the files that names (project-folder.mjs sharedParts) are that plugin's part; the rest is other media. `left`: what
 * cannot go and why (`empty`: nothing in it; `name`: a name the Community does not take; `too-big`: larger than one
 * file may be), with the part it would have gone in (one the film plays stops it being shared: filmShareable).
 * @param {string} root @returns {Promise<FilmParts>}
 */
export async function filmParts(root) {
  /* everything an exported project takes (links followed to the media itself, what the plugins share of Studio's
     folder), without its history or conversations */
  const all = new Map((await projectFiles(root, [])).map((file) => [file.name, file]));
  const played = await filmClosure(folderView(root));
  /* its description and the pictures it shows go with its edit, always: its page in the Community reads them there */
  const readme = [...all.keys()].find((name) => README.test(name));
  const described = new Set(readme ? [readme] : []);
  if (readme) for (const path of readmePictures(await readFile(/** @type {FilmFile} */ (all.get(readme)).file, 'utf8').catch(() => ''))) if (all.has(path)) described.add(path);
  /* and its 说明 in other languages beside it (README.zh-CN.md), with the pictures each shows: its page shows the person's */
  for (const written of [...all.keys()].filter((name) => README_IN.test(name))) {
    described.add(written);
    for (const path of readmePictures(await readFile(/** @type {FilmFile} */ (all.get(written)).file, 'utf8').catch(() => ''))) if (all.has(path)) described.add(path);
  }
  /* what each plugin keeps of it: the film library's own state goes with the edit, another's is its part */
  const byPlugin = await sharedParts(root);
  const shared = new Set(byPlugin.flatMap((p) => p.files.filter((f) => f.startsWith('.openfilm/'))));
  const ownState = new Set(byPlugin.find((p) => p.plugin === OWN)?.files.filter((f) => f.startsWith('.openfilm/')) ?? []);
  /** @type {Map<string, string>} path → the plugin whose part it is */
  const theirs = new Map();
  for (const { plugin, files } of byPlugin) if (plugin !== OWN) for (const f of files) if (!theirs.has(f)) theirs.set(f, plugin);
  /** @type {FilmParts} */
  const out = { parts: { edit: [] }, left: [] };
  for (const { plugin } of byPlugin) if (plugin !== OWN && PART.test(plugin) && plugin !== 'edit' && plugin !== 'media') out.parts[plugin] = [];
  out.parts.media = [];
  const own = basename(root);
  const isRender = (/** @type {string} */ name) => !name.includes('/') && /\.(mp4|webm|mov|m4v)$/i.test(name) && name.replace(/\.[^.]+$/, '') === own;
  const files = [...all.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  /** @type {Map<string, string | null>} path → its part, or null when it is not shared */
  const partOf = new Map(files.map((file) => {
    const plugin = theirs.get(file.name);
    return [file.name, file.name === 'film.html' || played.has(file.name) || described.has(file.name) || ownState.has(file.name) || isRender(file.name) ? 'edit'
      : plugin && out.parts[plugin] ? plugin
        : file.name.startsWith('.openfilm/') ? null : 'media'];
  }));
  /* the folders that hold a file of its edit, and every folder above one, its top among them */
  const folderOf = (/** @type {string} */ name) => (name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '');
  const editFolders = new Set(['']);
  for (const [name, part] of partOf) {
    if (part !== 'edit') continue;
    for (let dir = folderOf(name); dir && !editFolders.has(dir); dir = folderOf(dir)) editFolders.add(dir);
  }
  for (const file of files) {
    const name = file.name.slice(file.name.lastIndexOf('/') + 1);
    if (partOf.get(file.name) === 'media' && editFolders.has(folderOf(file.name)) && (isNotice(name) || FOLDER_README.test(name))) partOf.set(file.name, 'edit');
  }
  for (const file of files) {
    const part = partOf.get(file.name);
    if (!part) continue;
    if (!filmPath(file.name, shared)) out.left.push({ path: file.name, why: 'name', part });
    else if (!file.size) out.left.push({ path: file.name, why: 'empty', part });
    else if (file.size > FILM_LIMITS.fileBytes) out.left.push({ path: file.name, why: 'too-big', part });
    else out.parts[part]?.push(file);
  }
  return out;
}

/** What is spoken in a film: a language (`en`, `zh-CN`, `fr`…), or `none`, no words (@openfilm/core COMMUNITY_FILM_SPOKEN). */
const SPOKEN = /^(?:none|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?)$/;
/** A name as a person reads it: an id or a file's name of words joined by dashes (`final-chorus`) said as words. */
const asWords = (/** @type {string} */ name) => (/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/i.test(name) ? name.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase()) : name);

/**
 * A film's chapters, as its page in the Community marks them on its bar: its markers that have a name (set in the
 * timeline with M), else the clips of its picture track (the one with the most pictures: pages, videos, stills), each
 * by its title, its id or its file's name. Each runs to the next, the last to its end; the first starts at 0, one of
 * the same name as the one before is one with it, one shorter than a second is the one before's. Fewer than two: none.
 * @param {string} root @param {number} seconds its length @returns {Promise<{ title: string, from: number, to: number }[]>}
 */
export async function filmChapters(root, seconds) {
  if (!(seconds > 1)) return [];
  /** @type {{ title: string, from: number }[]} */
  let starts = [];
  const markers = parseMarkers(JSON.parse(await readFile(join(root, MARKERS_FILE), 'utf8').catch(() => '[]')));
  const named = markers.filter((m) => !m.clip && m.name?.trim() && m.t >= 0 && m.t < seconds).sort((a, b) => a.t - b.t);
  if (named.length >= 2) starts = named.map((m) => ({ title: /** @type {string} */ (m.name).trim(), from: m.t }));
  else {
    const film = /** @type {{ tracks?: Array<{ hidden?: boolean, clips?: Array<Record<string, any>> }> }} */ (readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).value ?? {});
    const pictures = (film.tracks ?? []).filter((t) => !t.hidden).map((t) => (t.clips ?? []).filter((c) => !c.disabled && ['page', 'video', 'still'].includes(kindOf(c) ?? '')));
    const track = pictures.reduce((best, clips) => (clips.length > best.length ? clips : best), /** @type {Array<Record<string, any>>} */ ([]));
    starts = track.map((c) => {
      const file = String(c.src ?? '').split(/[?#]/)[0]?.split('/').pop()?.replace(/\.[^.]+$/, '') ?? '';
      const title = String(c.attrs?.title ?? '').trim() || asWords(String(c.id ?? '').trim() || file);
      return { title, from: Number(c.at) || 0 };
    }).sort((a, b) => a.from - b.from);
  }
  /** @type {{ title: string, from: number }[]} */
  const kept = [];
  for (const start of starts) {
    const from = Math.round(Math.max(0, start.from) * 1000) / 1000;
    const title = start.title.slice(0, 80);
    if (!title || from >= seconds - 1) continue;
    /* the one before, shorter than a second, goes (the one before it runs on to this one); one named as the one before is one with it */
    if (kept.length && from - /** @type {{ from: number }} */ (kept.at(-1)).from < 1) kept.pop();
    if (kept.at(-1)?.title === title) continue;
    kept.push({ title, from });
  }
  if (kept[0]) kept[0].from = 0;
  const end = Math.round(seconds * 1000) / 1000;
  return kept.length < 2 ? [] : kept.map((c, i) => ({ title: c.title, from: c.from, to: kept[i + 1]?.from ?? end }));
}

/** Chapters as the editor sent them: each a stretch of the film, in order. @param {unknown} raw */
function chaptersOf(raw) {
  if (!Array.isArray(raw) || raw.length > 200) throw wrong('chapters: at most 200, each a title and where it starts and ends');
  let end = 0;
  return raw.map((c) => {
    const title = text(c?.title, 1, 80);
    const from = Number(c?.from), to = Number(c?.to);
    if (!title || !Number.isFinite(from) || !Number.isFinite(to) || from < end - 0.001 || to <= from) throw wrong('chapters: each a title and a stretch of the film after the one before it');
    end = to;
    return { title, from: Math.round(from * 1000) / 1000, to: Math.round(to * 1000) / 1000 };
  });
}

/** The first file among these that holds what looks like a key, or null: text files only, each read once. */
async function secretIn(/** @type {FilmFile[]} */ files) {
  for (const file of files) {
    if (!TEXT.test(file.name) || file.size > 4 * MIB) continue;
    const text = await readFile(file.file, 'utf8').catch(() => '');
    if (SECRETS.some((re) => re.test(text))) return file.name;
  }
  return null;
}

const sum = (/** @type {FilmFile[]} */ files) => ({ files: files.length, bytes: files.reduce((n, file) => n + file.size, 0) });

/**
 * A project as a film to share: what each part holds, and what stands in the way of sharing its edit (`problem`:
 * `no-film`, there is no film.html or it plays nothing; `too-big` or `too-many`, the edit alone is more than a shared
 * film may be; `secret`, a file of the edit holds what looks like a key, named in `file`). `parts`: each that holds
 * something, in its order, the edit always first. `left`: files that cannot go.
 * @param {string} root
 */
export async function filmShareable(root, /** @type {number | null | undefined} */ seconds = null) {
  const { parts: byPart, left } = await filmParts(root);
  const parts = { edit: byPart.edit ?? [] };
  const edit = sum(parts.edit);
  /* its render (`<folder>.mp4` beside film.html, as `openfilm film render` and Publish write it), the film its page plays:
     when it was made, and whether the film changed since (what it plays, made after it) */
  const { render: rendered, file: renderFile } = await renderOf(root, parts.edit);
  /* made in Publish with its caption tracks apart: they are drawn over it, as the Community's player will */
  const captions = rendered && renderFile && await captionsApartIn(root, renderFile) ? await shownCaptions(root) : [];
  const render = rendered && captions.length ? { ...rendered, captions } : rendered;
  const made = renderFile ? parts.edit.find((f) => f.file === renderFile) : undefined;
  /* how long it is: as Studio learnt it drawing the film, else as its render, the film as it is now, plays */
  const length = seconds ?? (render && !render.stale && renderFile ? await renderLength(renderFile) : null);
  /* the name it was shared under before, kept in the project (FILM_SHARED_AS): shared again, its next version */
  const before = await readFile(join(root, FILM_SHARED_AS), 'utf8').then((text) => JSON.parse(text)?.name, () => null);
  const shared = typeof before === 'string' && SLUG.test(before) && before.length <= 40 ? { name: before } : null;
  /* each part that holds something, in its order (the edit always), with how much it holds */
  const held = Object.entries(byPart).flatMap(([id, files]) => (id === 'edit' ? [{ id, ...sum(files), always: true }] : files.length ? [{ id, ...sum(files) }] : []));
  /* the chapters its timeline gives (filmChapters), for Publish to show and change; none while its length is not known */
  const chapters = length ? await filmChapters(root, length).catch(() => []) : [];
  /** @type {{ parts: { id: string, files: number, bytes: number, always?: true }[], limits: typeof FILM_LIMITS, left: { path: string, why: string, part: string }[], render: { name: string, bytes: number, at: string, stale: boolean, captions?: { src: string, srclang?: string, label?: string }[] } | null, shared: { name: string } | null, chapters: { title: string, from: number, to: number }[], duration?: number, problem?: string, file?: string }} */
  const out = { parts: held, limits: FILM_LIMITS, left, render, shared, chapters, ...(length ? { duration: length } : {}) };
  /* a film.html alone plays nothing: what it plays is what is shared */
  if (!parts.edit.some((file) => file.name === 'film.html') || parts.edit.filter((file) => !file.name.startsWith('.openfilm/')).length < 2) return { ...out, problem: 'no-film' };
  /* a file the film plays that cannot go (empty, a name the Community does not take, too large): shared without it,
     the film would not play, so it is said before anything is sent, with the file */
  const played = left.find((file) => file.part === 'edit');
  if (played) return { ...out, problem: `left-${played.why}`, file: played.path };
  if (edit.bytes - (made?.size ?? 0) > FILM_LIMITS.bytes || (made?.size ?? 0) > FILM_LIMITS.renderBytes) return { ...out, problem: 'too-big' };
  if (edit.files > FILM_LIMITS.files) return { ...out, problem: 'too-many' };
  const secret = await secretIn(parts.edit);
  return secret ? { ...out, problem: 'secret', file: secret } : out;
}

/** What the editor asked to share of a film, read strictly. */
function readFilmRequest(/** @type {unknown} */ raw) {
  const r = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' ? raw : {});
  if (r.agreed !== true) throw wrong('Say first that this film is yours to share.');
  if (!LANGUAGES.includes(r.language)) throw wrong('language: the language the words are written in');
  if (typeof r.name !== 'string' || !SLUG.test(r.name) || r.name.length > 40) throw wrong('The film needs a short name of lowercase letters, digits and dashes.');
  const title = text(r.title, 1, 80), about = text(r.about, 10, 300);
  if (!title) throw wrong('The film needs a title of at most 80 characters.');
  if (!about) throw wrong('The film needs a description of 10 to 300 characters.');
  if (r.category !== undefined && r.category !== null && (typeof r.category !== 'string' || !/^[\w-]{1,30}$/.test(r.category))) throw wrong('category: a short word, as music-video or launch');
  const parts = Array.isArray(r.parts) ? [...new Set(r.parts)] : [];
  /* a part is the edit, the rest of the media, or a plugin's that shares something of a project */
  const isPart = (/** @type {unknown} */ part) => part === 'edit' || part === 'media' || (typeof part === 'string' && PART.test(part) && sharesOf(part).length > 0);
  if (!parts.includes('edit') || !parts.every(isPart)) throw wrong('parts: edit, and the others chosen (a plugin\'s, media)');
  const notes = text(r.notes, 1, 500);
  const chapters = r.chapters === undefined ? undefined : chaptersOf(r.chapters);
  if (r.tags !== undefined && (!Array.isArray(r.tags) || r.tags.length > 8 || !r.tags.every((tag) => typeof tag === 'string' && tag.trim() && tag.trim().length <= 24))) throw wrong('tags: at most 8 words of at most 24 characters');
  const tags = Array.isArray(r.tags) ? [...new Set(r.tags.map((tag) => String(tag).trim()))] : [];
  if (r.spoken !== undefined && (typeof r.spoken !== 'string' || !SPOKEN.test(r.spoken))) throw wrong('spoken: the language spoken in it (en, zh-CN…), or none');
  return {
    language: /** @type {string} */ (r.language), name: /** @type {string} */ (r.name), title, about, ...(r.category ? { category: /** @type {string} */ (r.category) } : {}), parts: /** @type {string[]} */ (parts), ...(notes ? { notes } : {}),
    ...(chapters ? { chapters } : {}), ...(tags.length ? { tags } : {}), ...(r.spoken ? { spoken: /** @type {string} */ (r.spoken) } : {}),
  };
}

/**
 * One part of a large file PUT to its address (signed for its size): read from `abs` at `start`; tried again a few
 * times when it breaks off, alone. Resolves to what the storage answered for it (its ETag).
 * @param {{ url: string, headers: Record<string, string> }} part @param {string} abs @param {number} start
 * @param {typeof fetch} get @param {(n: number) => void} sent
 */
async function putPart(part, abs, start, get, sent) {
  const length = Number(part.headers['content-length']);
  for (let attempt = 0; ; attempt += 1) {
    let moved = 0;
    try {
      const source = /** @type {ReadableStream<Uint8Array>} */ (Readable.toWeb(createReadStream(abs, { start, end: start + length - 1 })));
      const body = source.pipeThrough(new TransformStream({ transform(chunk, controller) { moved += chunk.byteLength; sent(chunk.byteLength); controller.enqueue(chunk); } }));
      const res = await get(part.url, /** @type {RequestInit} */ ({ method: 'PUT', headers: part.headers, body, duplex: 'half', signal: AbortSignal.timeout(20 * 60_000) }));
      await res.body?.cancel();
      const etag = res.headers.get('etag');
      if (!res.ok || !etag) throw new Error(`The upload answered ${res.status}.`);
      return etag.replace(/"/g, '');
    } catch (e) {
      sent(-moved);
      if (isCancelled(e)) throw e;
      if (attempt >= PART_TRIES.length) throw new HttpError(502, 'A part of a file could not be uploaded. Check your connection and share it again.', { code: 'network' });
      await new Promise((r) => setTimeout(r, PART_TRIES[attempt]));
    }
  }
}

/**
 * Its playback begun ahead (Publish opened on a project whose render is made, as a video site begins its upload while
 * the details are written): sharing it then finds it made, or waits for the one being made. Nothing is waited for
 * here. Answers its render's name (null: none to make it from) and how far it is (1: made before).
 * @param {string} root the project's folder
 */
export async function prepareFilmPlayback(root) {
  const own = basename(root);
  for (const ext of ['mp4', 'webm', 'mov', 'm4v']) {
    const file = join(root, `${own}.${ext}`);
    if (!existsSync(file)) continue;
    const sha256 = await sha256OfFile(file);
    if (await playbackMade(root, sha256)) return { render: `${own}.${ext}`, progress: 1 };
    void filmPlayback(root, file, sha256).catch(() => {});
    return { render: `${own}.${ext}`, progress: playbackMaking(root, sha256) ?? 0 };
  }
  return { render: null, progress: null };
}

/**
 * Shares a project as a film, in the background, as startShare does: `shareJob(id)` says how far it is. `how.poster`
 * gives the film's poster (a picture's file, or its bytes); `how.duration` its length in milliseconds, asked before
 * anything is read (null: it could not be learnt, and nothing is sent). `how.render`, when the film has no render that
 * is current: its render made first, as part of the share (the person need not wait on the page for it; River,
 * 2026-12-06: upload in the background), told how far it is and stopped with the share.
 * @param {string} root the project's folder @param {unknown} raw what the editor asked (readFilmRequest)
 * @param {Options & { poster: () => Promise<{ file: string } | { bytes: Uint8Array } | null>, duration: () => Promise<number | null> | number | null,
 *   render?: (progress: (share: number) => void, signal: AbortSignal) => Promise<void> }} how
 * @returns {Promise<{ job: string }>}
 */
export async function startFilmShare(root, raw, { fetch: get = fetch, poster, duration, render }) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  const asked = readFilmRequest(raw);
  const { id, job, signal, get: send } = newJob('film', asked.title, () => startFilmShare(root, raw, { fetch: get, poster, duration, ...(render ? { render } : {}) }), get);
  void (async () => {
    /* its render, made first when it has none that is current (shared again after a failure: made already) */
    if (render && !(await currentRender(root))) {
      Object.assign(job, { doing: 'rendering', rendering: 0 });
      await render((share) => { if (job.state === 'preparing') job.rendering = share; }, signal);
      goOn(signal);
      delete job.rendering;
    }
    const { parts } = await filmParts(root);
    /* in the parts' own order, whatever order they were asked in */
    const order = Object.keys(parts).filter((part) => asked.parts.includes(part));
    const chosen = order.flatMap((part) => parts[part] ?? []);
    if (!chosen.some((file) => file.name === 'film.html')) throw new HttpError(422, 'There is no film here to share.', { code: 'no-film' });
    /* its render, held apart: the film its Community page plays, cut there for streaming */
    const rendered = chosen.find((file) => isRenderOf(root, file.name)) ?? null;
    const bytes = chosen.reduce((n, file) => n + file.size, 0) - (rendered?.size ?? 0);
    if (bytes > FILM_LIMITS.bytes || (rendered?.size ?? 0) > FILM_LIMITS.renderBytes) throw new HttpError(422, 'It is more than a shared film may be. Share less of it.', { code: 'too-big' });
    if (chosen.length > FILM_LIMITS.files) throw new HttpError(422, 'It has more files than a shared film may have. Share less of it.', { code: 'too-many' });
    const secret = await secretIn(chosen);
    if (secret) throw new HttpError(422, `${secret} holds what looks like a key. Take it out, then share the film.`, { code: 'secret', item: secret });
    /* how long it is, known before anything is read or cut: a film whose length cannot be had stops here, not after */
    const durationMs = Math.round((await duration()) ?? 0);
    if (!(durationMs >= 1)) throw new HttpError(422, 'How long the film is could not be learnt: make its render, or open the film once, then share it.', { code: 'no-length' });
    /* each file as it is on disk now, by its SHA-256; two files of one content are sent once */
    const local = new Map();
    const files = [];
    Object.assign(job, { doing: 'reading', read: 0, files: chosen.length });
    for (const file of chosen) {
      goOn(signal);
      const sha256 = await sha256OfFile(file.file);
      local.set(sha256, { abs: file.file, bytes: file.size });
      files.push({ path: file.name, bytes: file.size, sha256 });
      job.read = files.length;
    }
    /* what it is played from in the Community, made here from its render (kept, so sharing it again makes nothing anew) */
    /** @type {Record<string, unknown> | null} */
    let playback = null;
    if (rendered) {
      const renderSha = files.find((f) => f.path === rendered.name)?.sha256;
      if (renderSha) {
        Object.assign(job, { doing: 'encoding', encoding: 0 });
        /* its cut goes on when the share is cancelled (it is kept for the next share): only the waiting stops */
        const made = await unlessCancelled(filmPlayback(root, rendered.file, renderSha, { onProgress: (p) => { if (job.state === 'preparing') Object.assign(job, { encoding: p }); } }), signal);
        /* its caption tracks beside it, when it was made without them (Publish's render): a player draws them */
        const shown = await captionsApartIn(root, rendered.file, renderSha) ? await shownCaptions(root) : [];
        const captioned = shown.length
          ? await playbackCaptions(join(root, ...PLAYBACK_CAPTIONS_DIR.split('/'), renderSha.slice(0, 32)), made, shown.map((c) => ({ ...c, abs: join(root, ...c.src.split('/')) })), durationMs / 1000)
          : null;
        const played = [];
        for (const file of [...made.files, ...(captioned?.files ?? [])]) {
          const sha256 = await sha256OfFile(file.abs);
          local.set(sha256, { abs: file.abs, bytes: file.bytes });
          played.push({ path: file.path, bytes: file.bytes, sha256 });
        }
        playback = { files: played, master: captioned?.master ?? made.master, preview: made.preview, frames: made.frames };
        Object.assign(job, { encoding: undefined });
      }
    }
    const picture = await unlessCancelled(poster(), signal);
    if (!picture) throw new HttpError(422, 'The film\'s poster could not be drawn. Open the film, then share it again.', { code: 'poster' });
    /* a cover the person chose may be any picture: sent as a JPEG small enough to be a poster */
    const jpeg = 'file' in picture ? await pictureOf(picture.file, 'image', 0) : Buffer.from(picture.bytes);
    if (jpeg.length > PICTURE_MAX_BYTES) throw new HttpError(422, 'The film\'s poster is too large.', { code: 'poster' });
    const posterFile = { bytes: jpeg.length, sha256: sha256Of(jpeg) };
    local.set(posterFile.sha256, { bytes: jpeg.length, data: jpeg });
    /* a part with nothing chosen from it is not said: a film that holds no board says no canvas */
    const held = order.filter((part) => part === 'edit' || parts[part]?.length);
    /* its chapters: as the editor named them, else as its markers or its picture track give them */
    const chapters = (asked.chapters ?? await filmChapters(root, durationMs / 1000).catch(() => [])).filter((c) => c.to <= durationMs / 1000 + 1);
    const body = { ...asked, ...(chapters.length ? { chapters } : {}), parts: held, agreed: true, durationMs, poster: posterFile, files, ...(rendered ? { render: rendered.name } : {}), ...(playback ? { playback } : {}), multipart: true };
    job.doing = 'asking';
    const made = await ask('POST', '/v1/community/films', { key, body, fetch: send, timeoutMs: 120_000 });
    job.submission = made.submission;
    /** @type {{ sha256: string, url: string, headers: Record<string, string> }[]} */
    const uploads = Array.isArray(made.uploads) ? made.uploads : [];
    /** @type {{ sha256: string, uploadId: string, partBytes: number, parts: { n: number, url: string, headers: Record<string, string> }[] }[]} */
    const multipart = Array.isArray(made.multipart) ? made.multipart : [];
    job.state = 'uploading';
    delete job.doing;
    job.total = [...uploads, ...multipart].reduce((n, u) => n + (local.get(u.sha256)?.bytes ?? 0), 0);
    const pending = [...uploads];
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
      for (let to = pending.shift(); to; to = pending.shift()) {
        const file = local.get(to.sha256);
        if (!file) throw new HttpError(502, 'OpenFilm\'s service asked for a file that is not part of this film.', { code: 'failed' });
        await put(to, file.data ? { bytes: file.data } : { abs: file.abs }, send, (n) => { job.sent += n; });
      }
    }));
    /* large files in parts: a part that breaks off is sent again alone, then the whole said done */
    for (const large of multipart) {
      const file = local.get(large.sha256);
      if (!file?.abs) throw new HttpError(502, 'OpenFilm\'s service asked for a file that is not part of this film.', { code: 'failed' });
      const abs = file.abs;
      /** @type {{ n: number, etag: string }[]} */
      const done = [];
      const parts = [...large.parts];
      await Promise.all(Array.from({ length: Math.min(PARTS_AT_ONCE, parts.length) }, async () => {
        for (let part = parts.shift(); part; part = parts.shift()) {
          goOn(signal);
          done.push({ n: part.n, etag: await putPart(part, abs, (part.n - 1) * large.partBytes, send, (n) => { job.sent += n; }) });
        }
      }));
      await ask('POST', `/v1/community/uploads/${large.sha256}/complete`, { key, body: { uploadId: large.uploadId, parts: done.sort((a, b) => a.n - b.n) }, fetch: send, timeoutMs: 180_000 });
    }
    goOn(signal);
    job.state = 'handing';
    job.submission = (await ask('POST', `/v1/community/submissions/${made.submission.id}/commit`, { key, fetch: send, timeoutMs: 180_000 })).submission;
    /* the name it went out under, kept in the project (its next share, from any computer, is its next version) */
    await mkdir(join(root, '.openfilm'), { recursive: true }).then(() => writeFile(join(root, FILM_SHARED_AS), `${JSON.stringify({ name: asked.name }, null, 2)}\n`)).catch(() => {});
    jobDone(job);
    /* the Community's index read anew: what went out shows in the next list once it is listed (examples.mjs) */
    forgetIndex();
  })().catch((e) => failed(job, e));
  return { job: id };
}

