// @ts-check
/**
 * A film shared with the Community (community-share.mjs shares the rest the same way): a whole project others open as
 * their own. The person picks what of it goes: its edit always (film.html and what it plays, its description and the
 * pictures that shows, its render, the film's own state), what another plugin keeps of it (its part: a board and what
 * it shows, the canvas's), its other media. Moved out of community-share.mjs as it was; the film library's routes
 * answer it (plugins/film/server.mjs).
 */
import { randomUUID } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { filmPlayback } from './community-playback.mjs';
import { filmClosure, folderView } from './closure.mjs';
import { kindOf, readFilmFile } from '../lib/film-doc.mjs';
import { MARKERS_FILE, parseMarkers } from '../markers.mjs';
import { projectFiles } from './exports.mjs';
import { sharedParts, sharesOf } from 'openfilm/kernel/project-folder';
import { HttpError } from 'openfilm/kernel/server/http';
import { forgetIndex } from 'openfilm/kernel/server/examples';
import {
  JOB_KEPT_MS, LANGUAGES, MIB, README, PICTURE_MAX_BYTES, SLUG, accountKey, ask, failed, jobs, pictureOf, put, sha256Of, sha256OfFile, signInFirst, text, wrong,
} from 'openfilm/kernel/server/community-share';

/** @typedef {import('openfilm/kernel/server/community-share').Submission} Submission @typedef {import('openfilm/kernel/server/community-share').ShareJob} ShareJob @typedef {import('openfilm/kernel/server/community-share').Options} Options */

/** Where a project keeps the name it was shared under (in Studio's own folder of it, never shared itself). */
const FILM_SHARED_AS = '.openfilm/community.json';

/** The film library's name (its manifest's): what it shares of Studio's folder goes with the edit. */
const OWN = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')).name;
/** A part's name: `edit`, `media`, or the plugin's whose it is. */
const PART = /^[a-z][a-z0-9-]{0,39}$/;
/**
 * What the Community takes as a film (@openfilm/core communityFilmProblem): how many files, how much in all besides its
 * render, each, and its render (River 2026-11-28: "a finished film up to 1 GB, its files up to 1 GB").
 */
export const FILM_LIMITS = { files: 1500, bytes: 1024 * MIB, fileBytes: 1024 * MIB, renderBytes: 1024 * MIB };
/** Its render: `<folder>.mp4` beside film.html, as `openfilm render` and Publish write it. */
const isRenderOf = (/** @type {string} */ root, /** @type {string} */ name) => !name.includes('/') && /\.(mp4|webm|mov|m4v)$/i.test(name) && name.replace(/\.[^.]+$/, '') === basename(root);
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
 * the film's own render (`<folder>.mp4` beside film.html, as `openfilm render` writes it), which its page in the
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
  /* its render (`<folder>.mp4` beside film.html, as `openfilm render` and Publish write it), the film its page plays:
     when it was made, and whether the film changed since (what it plays, made after it) */
  const own = basename(root);
  const made = parts.edit.find((f) => !f.name.includes('/') && /\.(mp4|webm|mov|m4v)$/i.test(f.name) && f.name.replace(/\.[^.]+$/, '') === own);
  const at = made ? (await stat(made.file).catch(() => null))?.mtimeMs ?? 0 : 0;
  const newest = Math.max(0, ...(await Promise.all(parts.edit.filter((f) => f !== made && !f.name.startsWith('.openfilm/') && !README.test(f.name) && !README_IN.test(f.name)).map((f) => stat(f.file).then((s) => s.mtimeMs, () => 0)))));
  const render = made ? { name: made.name, bytes: made.size, at: new Date(at).toISOString(), stale: newest > at + 1000 } : null;
  /* the name it was shared under before, kept in the project (FILM_SHARED_AS): shared again, its next version */
  const before = await readFile(join(root, FILM_SHARED_AS), 'utf8').then((text) => JSON.parse(text)?.name, () => null);
  const shared = typeof before === 'string' && SLUG.test(before) && before.length <= 40 ? { name: before } : null;
  /* each part that holds something, in its order (the edit always), with how much it holds */
  const held = Object.entries(byPart).flatMap(([id, files]) => (id === 'edit' ? [{ id, ...sum(files), always: true }] : files.length ? [{ id, ...sum(files) }] : []));
  /* the chapters its timeline gives (filmChapters), for Publish to show and change; none while its length is not known */
  const chapters = seconds ? await filmChapters(root, seconds).catch(() => []) : [];
  /** @type {{ parts: { id: string, files: number, bytes: number, always?: true }[], limits: typeof FILM_LIMITS, left: { path: string, why: string, part: string }[], render: { name: string, bytes: number, at: string, stale: boolean } | null, shared: { name: string } | null, chapters: { title: string, from: number, to: number }[], problem?: string, file?: string }} */
  const out = { parts: held, limits: FILM_LIMITS, left, render, shared, chapters };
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
    } catch {
      sent(-moved);
      if (attempt >= PART_TRIES.length) throw new HttpError(502, 'A part of a file could not be uploaded. Check your connection and share it again.', { code: 'network' });
      await new Promise((r) => setTimeout(r, PART_TRIES[attempt]));
    }
  }
}

/**
 * Shares a project as a film, in the background, as startShare does: `shareJob(id)` says how far it is. `how.poster`
 * gives the film's poster (a picture's file, or its bytes); `how.duration` its length in milliseconds, asked once the
 * poster is had (drawing the film is how Studio learns how long it is).
 * @param {string} root the project's folder @param {unknown} raw what the editor asked (readFilmRequest)
 * @param {Options & { poster: () => Promise<{ file: string } | { bytes: Uint8Array } | null>, duration: () => Promise<number | null> | number | null }} how
 * @returns {Promise<{ job: string }>}
 */
export async function startFilmShare(root, raw, { fetch: get = fetch, poster, duration }) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  const asked = readFilmRequest(raw);
  const now = Date.now();
  for (const [id, job] of jobs) if (now - job.at > JOB_KEPT_MS) jobs.delete(id);
  const id = randomUUID();
  /** @type {ShareJob & { at: number }} */
  const job = { state: 'preparing', sent: 0, total: 0, at: now };
  jobs.set(id, job);
  void (async () => {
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
    /* each file as it is on disk now, by its SHA-256; two files of one content are sent once */
    const local = new Map();
    const files = [];
    for (const file of chosen) {
      const sha256 = await sha256OfFile(file.file);
      local.set(sha256, { abs: file.file, bytes: file.size });
      files.push({ path: file.name, bytes: file.size, sha256 });
    }
    /* what it is played from in the Community, made here from its render (kept, so sharing it again makes nothing anew) */
    /** @type {Record<string, unknown> | null} */
    let playback = null;
    if (rendered) {
      const renderSha = files.find((f) => f.path === rendered.name)?.sha256;
      if (renderSha) {
        Object.assign(job, { encoding: 0 });
        const made = await filmPlayback(root, rendered.file, renderSha, { onProgress: (p) => { Object.assign(job, { encoding: p }); } });
        const played = [];
        for (const file of made.files) {
          const sha256 = await sha256OfFile(file.abs);
          local.set(sha256, { abs: file.abs, bytes: file.bytes });
          played.push({ path: file.path, bytes: file.bytes, sha256 });
        }
        playback = { files: played, master: made.master, preview: made.preview, frames: made.frames };
        Object.assign(job, { encoding: undefined });
      }
    }
    const picture = await poster();
    if (!picture) throw new HttpError(422, 'The film\'s poster could not be drawn. Open the film, then share it again.', { code: 'poster' });
    /* a cover the person chose may be any picture: sent as a JPEG small enough to be a poster */
    const jpeg = 'file' in picture ? await pictureOf(picture.file, 'image', 0) : Buffer.from(picture.bytes);
    if (jpeg.length > PICTURE_MAX_BYTES) throw new HttpError(422, 'The film\'s poster is too large.', { code: 'poster' });
    const posterFile = { bytes: jpeg.length, sha256: sha256Of(jpeg) };
    local.set(posterFile.sha256, { bytes: jpeg.length, data: jpeg });
    const durationMs = Math.round((await duration()) ?? 0);
    if (!(durationMs >= 1)) throw new HttpError(422, 'The film has no length yet: play it once, then share it.', { code: 'no-film' });
    /* a part with nothing chosen from it is not said: a film that holds no board says no canvas */
    const held = order.filter((part) => part === 'edit' || parts[part]?.length);
    /* its chapters: as the editor named them, else as its markers or its picture track give them */
    const chapters = (asked.chapters ?? await filmChapters(root, durationMs / 1000).catch(() => [])).filter((c) => c.to <= durationMs / 1000 + 1);
    const body = { ...asked, ...(chapters.length ? { chapters } : {}), parts: held, agreed: true, durationMs, poster: posterFile, files, ...(rendered ? { render: rendered.name } : {}), ...(playback ? { playback } : {}), multipart: true };
    const made = await ask('POST', '/v1/community/films', { key, body, fetch: get, timeoutMs: 120_000 });
    job.submission = made.submission;
    /** @type {{ sha256: string, url: string, headers: Record<string, string> }[]} */
    const uploads = Array.isArray(made.uploads) ? made.uploads : [];
    /** @type {{ sha256: string, uploadId: string, partBytes: number, parts: { n: number, url: string, headers: Record<string, string> }[] }[]} */
    const multipart = Array.isArray(made.multipart) ? made.multipart : [];
    job.state = 'uploading';
    job.total = [...uploads, ...multipart].reduce((n, u) => n + (local.get(u.sha256)?.bytes ?? 0), 0);
    const pending = [...uploads];
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
      for (let to = pending.shift(); to; to = pending.shift()) {
        const file = local.get(to.sha256);
        if (!file) throw new HttpError(502, 'OpenFilm\'s service asked for a file that is not part of this film.', { code: 'failed' });
        await put(to, file.data ? { bytes: file.data } : { abs: file.abs }, get, (n) => { job.sent += n; });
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
          done.push({ n: part.n, etag: await putPart(part, abs, (part.n - 1) * large.partBytes, get, (n) => { job.sent += n; }) });
        }
      }));
      await ask('POST', `/v1/community/uploads/${large.sha256}/complete`, { key, body: { uploadId: large.uploadId, parts: done.sort((a, b) => a.n - b.n) }, fetch: get, timeoutMs: 180_000 });
    }
    job.state = 'handing';
    job.submission = (await ask('POST', `/v1/community/submissions/${made.submission.id}/commit`, { key, fetch: get, timeoutMs: 180_000 })).submission;
    /* the name it went out under, kept in the project (its next share, from any computer, is its next version) */
    await mkdir(join(root, '.openfilm'), { recursive: true }).then(() => writeFile(join(root, FILM_SHARED_AS), `${JSON.stringify({ name: asked.name }, null, 2)}\n`)).catch(() => {});
    job.state = 'done';
    /* the Community's index read anew: what went out shows in the next list once it is listed (examples.mjs) */
    forgetIndex();
  })().catch((e) => {
    job.state = 'failed';
    job.error = e instanceof Error ? e.message : String(e);
    const extra = e instanceof HttpError ? /** @type {Record<string, unknown> | undefined} */ (e.extra) : undefined;
    if (typeof extra?.code === 'string') job.code = extra.code;
    if (typeof extra?.item === 'string') job.item = extra.item;
    if (extra?.submission && typeof extra.submission === 'object') job.submission = /** @type {Submission} */ (extra.submission);
  });
  return { job: id };
}

