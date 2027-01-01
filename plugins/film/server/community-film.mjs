// @ts-check
/**
 * A film shared with the Community (community-share.mjs shares the rest the same way): a whole project others open as
 * their own. The person picks what of it goes: its edit always (film.html and what it plays, its description and the
 * pictures that shows, its render, the film's own state), what another plugin keeps of it (its part: a board and what
 * it shows, the canvas's), its other media. Moved out of community-share.mjs as it was; the film library's routes
 * answer it (plugins/film/server.mjs).
 */
import { constants, existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join, relative } from 'node:path';
import { filmPlayback, probe, smallerRender } from './community-playback.mjs';
import { rememberPreview } from './review-preview.mjs';
import { filmClosure, folderView, lookFiles } from './closure.mjs';
import { inspectEdit } from './remix-project.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { writeAtomic } from 'openfilm/kernel/server/atomic';
import { eachLimited } from 'openfilm/kernel/server/clone';
import { publicationPlan } from './publication.mjs';
import { inspectPages, keptLoads, remixProblem } from './remix-check.mjs';
import { kindOf, readFilmFile } from '../lib/film-doc.mjs';
import { cuePlain, readVtt } from '../lib/captions.mjs';
import { MARKERS_FILE, parseMarkers } from '../markers.mjs';
import { projectFiles } from './exports.mjs';
import { sharedParts, sharesOf } from 'openfilm/kernel/project-folder';
import { HttpError } from 'openfilm/kernel/server/http';
import { inside } from 'openfilm/kernel/server/files';
import { forgetIndex } from 'openfilm/kernel/server/examples';
import {
  FILM_RENDER_MAX_BYTES, LANGUAGES, MIB, README, RESUME_WITHIN_MS, publicationHome, remixOrigin, PICTURE_MAX_BYTES, SLUG, accountKey, ask, failed, goOn, jobDone, newJob, pictureOf, placesIn, put, sha256Of, sha256OfFile, signInFirst, takePlacesOut, text, unlessCancelled, withoutPlaces, wrong,
} from 'openfilm/kernel/server/community-share';

/** @typedef {import('openfilm/kernel/server/community-share').Submission} Submission @typedef {import('openfilm/kernel/server/community-share').ShareJob} ShareJob @typedef {import('openfilm/kernel/server/community-share').Options} Options */

/**
 * Which film of the Community a project is (in Studio's own folder of it, never shared itself): the name it went out
 * under, whose it is, when, and the project's id then (sharedFilmOf).
 */
const FILM_SHARED_AS = '.openfilm/community.json';
/** Where a project keeps its id (projects.mjs): a copy of it gets its own. */
const PROJECT_ID = '.openfilm/id';
/** A name in the Community, as its owner's (@openfilm/core COMMUNITY_OWNER). */
const OWNER = /^(?=[a-z0-9_-]*[a-z])[a-z0-9](?:[a-z0-9_-]{0,37}[a-z0-9])?$/;

/**
 * The film of the Community a project is, as kept in it (FILM_SHARED_AS): its name, whose it is and when it went out,
 * for this project alone: kept with the project's id, a copy of it (which has an id of its own: projects.mjs) is not
 * that film too, and sharing it shares a film of its own rather than writing over this one (River, 2026-12-10: "should
 * a film be bound to its local project... all of these mechanisms have to be thought through"). One kept before the
 * owner and the id were (only its name) is taken as this project's. null: it is none.
 * @param {string} root @returns {Promise<{ name: string, owner?: string, at?: string } | null>}
 */
export async function sharedFilmOf(root) {
  const kept = await readFile(join(root, FILM_SHARED_AS), 'utf8').then((text) => /** @type {unknown} */ (JSON.parse(text)), () => null);
  const record = /** @type {Record<string, unknown>} */ (kept && typeof kept === 'object' ? kept : {});
  const name = record.name;
  if (typeof name !== 'string' || !SLUG.test(name) || name.length > 40) return null;
  if (typeof record.project === 'string') {
    const id = (await readFile(join(root, PROJECT_ID), 'utf8').catch(() => '')).trim();
    if (id && record.project !== id) return null;
  }
  const at = typeof record.at === 'string' && Number.isFinite(Date.parse(record.at)) ? new Date(record.at).toISOString()
    : (await stat(join(root, FILM_SHARED_AS)).catch(() => null))?.mtime.toISOString();
  return { name, ...(typeof record.owner === 'string' && OWNER.test(record.owner) ? { owner: record.owner } : {}), ...(at ? { at } : {}) };
}

/* whether any of these files was changed after `at` (ms): what the film is, changed since it went out */
async function changedAfter(/** @type {FilmFile[]} */ files, /** @type {number} */ at) {
  for (const file of files) if (((await stat(file.file).catch(() => null))?.mtimeMs ?? 0) > at + 2000) return true;
  return false;
}

/** One SHA-256 of a film's files, each by its path and its own SHA-256, whatever order they are given in. @param {{ path: string, sha256: string }[]} files */
const filesDigest = (files) => sha256Of(Buffer.from(files.map((f) => `${f.path}\0${f.sha256}\n`).sort().join('')));

/**
 * What a film shared with the parts `asked` holds now, as its share would send it (startFilmShare): the parts that hold
 * something, in their own order, and filesDigest of their files, its render aside, to be compared with its listing
 * (listedContents). Each file as it is sent, without where it was taken, read once a run while it is as it was
 * (sha256OfFile); `read` told how many are read.
 * @param {FilmParts} found filmParts' answer @param {string[]} asked
 * @param {(read: number, files: number) => void} [read]
 */
async function contentsOf(/** @type {FilmParts} */ found, asked, read) {
  const byPart = found.parts;
  const order = Object.keys(byPart).filter((part) => asked.includes(part));
  const parts = order.filter((part) => part === 'edit' || byPart[part]?.length);
  const chosen = order.flatMap((part) => byPart[part] ?? []).filter((file) => file.name !== found.render);
  const files = [];
  for (const file of chosen) {
    files.push({ path: file.name, sha256: await sha256OfFile(file.file, { sent: true }) });
    read?.(files.length, chosen.length);
  }
  return { parts, files: filesDigest(files) };
}

/**
 * What the Community lists of a film now (`GET films/:owner/:name`, anyone's to ask): the parts it holds, and
 * filesDigest of its files, its render aside; null when it lists none by that name (in review, declined, withdrawn) or
 * cannot be asked. @param {string} owner @param {string} name @param {typeof fetch} send @param {number} [timeoutMs]
 * @returns {Promise<{ parts: string[], files: string } | null>}
 */
async function listedContents(owner, name, send, timeoutMs = 30_000) {
  const answer = await ask('GET', `/v1/community/films/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`, { fetch: send, timeoutMs }).catch(() => null);
  const film = /** @type {{ parts?: unknown, files?: unknown, render?: unknown } | undefined} */ (answer?.film);
  const files = /** @type {unknown[]} */ (Array.isArray(film?.files) ? film.files : []);
  const parts = /** @type {unknown[]} */ (Array.isArray(film?.parts) ? film.parts : []);
  const well = files.length > 0 && files.every((f) => f && typeof f === 'object' && typeof (/** @type {{ path?: unknown }} */ (f)).path === 'string' && /^[a-f0-9]{64}$/.test(String((/** @type {{ sha256?: unknown }} */ (f)).sha256)))
    && parts.every((part) => typeof part === 'string');
  if (!well) return null;
  const listed = /** @type {{ path: string, sha256: string }[]} */ (files);
  return { parts: /** @type {string[]} */ (parts), files: filesDigest(listed.filter((f) => f.path !== film?.render).map((f) => ({ path: f.path, sha256: f.sha256 }))) };
}

/** Whether two lists of parts are the same parts, whatever their order. @param {string[]} a @param {string[]} b */
const sameParts = (a, b) => a.length === b.length && a.every((part) => b.includes(part));

/**
 * Whether the film a project went out as (`film`, sharedFilmOf) is listed in the Community with the parts `asked` and
 * every file of them as it is here, byte for byte, its render aside: shared again so, what is written of it alone goes
 * (startFilmShare), and Publish says so (GET community/same). Its listing, not what this computer sent last, is what it
 * is compared with: an edit keeps what is listed, and a version still in review is not. false: it lists none by that
 * name, or not as it is here, or could not be asked.
 * @param {string} root @param {{ owner?: string, name: string }} film @param {string[]} asked
 * @param {{ fetch?: typeof fetch, timeoutMs?: number, read?: (read: number, files: number) => void, found?: FilmParts }} [o]
 */
export async function sameAsListed(root, film, asked, { fetch: send = fetch, timeoutMs, read, found } = {}) {
  if (!film.owner) return false;
  const listed = await listedContents(film.owner, film.name, send, timeoutMs);
  if (!listed) return false;
  const now = await contentsOf(found ?? await filmParts(root), asked, read);
  return now.files === listed.files && sameParts(now.parts, listed.parts);
}

/** The film a project went out as, written in it (FILM_SHARED_AS). @param {string} root @param {Record<string, unknown>} record */
const keepShared = (root, record) => mkdir(join(root, '.openfilm'), { recursive: true }).then(() => writeFile(join(root, FILM_SHARED_AS), `${JSON.stringify(record, null, 2)}\n`)).catch(() => {});

/** The film library's name (its manifest's): what it shares of Studio's folder goes with the edit. */
const OWN = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')).name;
/** A part's name: `edit`, `media`, or the plugin's whose it is. */
const PART = /^[a-z][a-z0-9-]{0,39}$/;
/**
 * What the Community takes as a film (@openfilm/core communityFilmProblem): how many files, how much in all besides its
 * render, each besides its render, and its render (River 2026-11-28: "a finished film up to 1 GB, its files up to 1
 * GB"; 2026-12-19: both up to 4 GB).
 */
export const FILM_LIMITS = { files: 1500, bytes: 4096 * MIB, fileBytes: 4096 * MIB, renderBytes: FILM_RENDER_MAX_BYTES };
/**
 * Whether a file has its render's name: `<folder>.mp4` beside film.html, as `openfilm film render` and Publish write
 * it. It is its render only when the film does not play it (filmParts `render`, `clash`).
 */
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

/** A clip of the film named as its render is written (filmParts `clash`), or null: no render is made over it. @param {string} root */
export async function renderClash(root) {
  return (await filmParts(root)).clash;
}

/** A project's render as it is now: its file, and whether the film changed since it was made. @param {string} root */
export async function currentRender(root) {
  const { render, file } = await renderOf(root);
  return render && !render.stale ? file : null;
}

/**
 * A project's render and when it was made, read as filmShareable reads it: `stale` when a file the film plays changed
 * after it. A file of its name that the film plays is no render (filmParts `clash`). @param {string} root
 */
async function renderOf(root, /** @type {FilmParts | null} */ found = null) {
  const known = found ?? await filmParts(root);
  const files = known.parts.edit ?? [];
  const made = known.render ? files.find((f) => f.name === known.render) : undefined;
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
 * An export of the film put in as its render (`<folder>.<ext>` beside film.html), the render it had moved to the trash
 * first (`trash`): one the person made before (`from.file`, made from the film as it was at `from.madeAt`, which its
 * render is then dated, so a film changed since is said so). The Community plays it, so it must be a video ffprobe
 * reads; one larger than a render may be (FILM_LIMITS.renderBytes) is sent made smaller (smallerRender, #679). River,
 * 2026-12-04, forwarding a person who had exported
 * their film and had to export it again. Only what OpenFilm exported of the project goes, never a video picked or sent
 * (River, 2026-12-10: "what is uploaded is always the project's export, never a video uploaded by hand, so that it
 * is right").
 * @param {string} root
 * @param {{ file: string, madeAt?: number }} from
 * @param {(root: string, name: string) => Promise<unknown>} trash
 * @returns {Promise<{ name: string, bytes: number }>}
 */
export async function putRender(root, from, trash) {
  const ext = extname(String(from.file)).slice(1).toLowerCase();
  if (!RENDER_KINDS.includes(ext)) throw new HttpError(415, 'A film plays from an MP4, MOV, WebM or M4V video.', { code: 'not-video' });
  /* a clip of the film named as its render: it is not put in the trash for one */
  const clash = (await filmParts(root)).clash;
  if (clash) throw new HttpError(409, `${clash} is a clip of the film named as its render is written. Rename it first.`, { code: 'render-name', item: clash });
  const name = `${basename(root)}.${ext}`;
  const into = join(root, `.${name}.${process.pid}.${Date.now()}.putting`);
  try {
    const info = await stat(from.file).catch(() => null);
    if (!info?.isFile()) throw new HttpError(404, 'That video is not there any more.', { code: 'gone' });
    /* cloned where the disk can (at once, no more room taken), else copied */
    await copyFile(from.file, into, constants.COPYFILE_FICLONE);
    const seconds = await probe(into).then((p) => p.seconds, () => 0);
    if (!(seconds > 0)) throw new HttpError(415, 'That file is no video a film plays from.', { code: 'not-video' });
    for (const kind of RENDER_KINDS) if (existsSync(join(root, `${basename(root)}.${kind}`))) await trash(root, `${basename(root)}.${kind}`);
    await rename(into, join(root, name));
    /* an export is the film as it was when it began: dated so, a film changed after it says so */
    if (from.madeAt) await utimes(join(root, name), new Date(), new Date(from.madeAt)).catch(() => {});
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
    if (!info?.isFile()) continue;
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
  if (parts.some((part) => /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) || Buffer.byteLength(part) > 255)) return false;
  if (parts.some((part) => /^(?:\.git|node_modules)$/i.test(part)) || (/^\.(?:open)?film$/i.test(parts[0]) && parts[0] !== '.openfilm')) return false;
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

/**
 * @typedef {{ parts: Record<string, FilmFile[]>, left: { path: string, why: 'empty' | 'name' | 'too-big', part: string }[],
 *   render: string | null, clash: string | null }} FilmParts
 * `render`: its render's path (in its edit), when it has one; `clash`: a file of the render's name that the film plays,
 * which is a clip of it and so no render
 */

/**
 * A project's files by the part of a shared film each belongs to, in that order: `edit`, then each plugin's that keeps
 * something of it (by its name: the canvas's boards and the files only they show), then `media`. A file the film plays
 * (or one of its pages was seen to load as it plays: remix-check.mjs) is its edit's, even when a board shows it too,
 * and so are its description (README.md) and the pictures that shows, the film's own render (`<folder>.mp4` beside film.html, as `openfilm film render` writes it), which its page in the
 * Community plays, and what the film library shares of Studio's folder; so are the licences, credits and notices at its
 * top and in each folder that holds a file of its edit or above one, and those folders' READMEs (the fonts' OFL.txt
 * beside them, the LICENSE of code it plays), which go wherever what they speak for goes; what another plugin shares of that folder and
 * the files that names (project-folder.mjs sharedParts) are that plugin's part; the rest is other media. A file of
 * Studio's folder that no plugin shares stays here, as its history does, even one the film reads (its markers, before
 * the film library shared them): it is Studio's own, not a file with a bad name. `left`: what cannot go and why
 * (`empty`: nothing in it; `name`: a name the Community does not take; `too-big`: larger than one file may be), with
 * the part it would have gone in (one the film plays stops it being shared: filmShareable).
 * @param {string} root @param {string[]} [loaded] @param {Awaited<ReturnType<typeof publicationPlan>>} [plan] @returns {Promise<FilmParts>}
 */
export async function filmParts(root, loaded, plan) {
  /* everything an exported project takes (links followed to the media itself, what the plugins share of Studio's
     folder), without its history or conversations */
  const all = plan?.all ?? new Map((await projectFiles(root, [])).map((file) => [file.name, file]));
  const played = plan?.played ?? await filmClosure(folderView(root), loaded ?? [], { includeSiblings: false });
  /* and what its pages were seen to load as it plays (remix-check.mjs): a name a page builds as it runs, which no
     reading of its files sees, goes with the film too, or no one who made it their own could open that page */
  for (const path of loaded ?? await keptLoads(root)) if (all.has(path) && !played.has(path)) played.set(path, /** @type {FilmFile} */ (all.get(path)).size);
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
  const out = { parts: { edit: [] }, left: [], render: null, clash: null };
  for (const { plugin } of byPlugin) if (plugin !== OWN && PART.test(plugin) && plugin !== 'edit' && plugin !== 'media') out.parts[plugin] = [];
  out.parts.media = [];
  /* its render is a video made of it: a file of that name the film plays is one of its clips, never its render (taken
     as one, a film made one's own was without it, and making its render moved it aside and wrote over it) */
  const isRender = (/** @type {string} */ name) => isRenderOf(root, name) && !played.has(name);
  const files = [...all.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  out.render = files.find((file) => isRender(file.name))?.name ?? null;
  out.clash = files.find((file) => isRenderOf(root, file.name) && played.has(file.name))?.name ?? null;
  /** @type {Map<string, string | null>} path → its part, or null when it is not shared */
  const partOf = new Map(files.map((file) => {
    const plugin = theirs.get(file.name);
    return [file.name, file.name.startsWith('.openfilm/') && !shared.has(file.name) ? null
      : file.name === 'film.html' || played.has(file.name) || described.has(file.name) || ownState.has(file.name) || isRender(file.name) ? 'edit'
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
    /* its render is held to its own limit, and sent made smaller past it (smallerRender) */
    else if (file.size > FILM_LIMITS.fileBytes && !isRender(file.name)) out.left.push({ path: file.name, why: 'too-big', part });
    else out.parts[part]?.push(file);
  }
  return out;
}

/** What is spoken in a film: a language (`en`, `zh-CN`, `fr`…), or `none`, no words (@openfilm/core COMMUNITY_FILM_SPOKEN). */
const SPOKEN = /^(?:none|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?)$/;
/**
 * The models a film was made with, as its author named them (@openfilm/core communityFilmModelsSchema): at most 8, each a
 * line of at most 40 characters, the same name once whatever its case.
 */
const MODELS_MOST = 8;
/** Where else a film can be watched: at most this many https addresses. */
const ELSEWHERE_MOST = 8;
const isAddress = (/** @type {unknown} */ address) => typeof address === 'string' && address.length <= 500 && /^https:\/\/[^\s<>"'\\]+$/.test(address) && URL.canParse(address);
const MODEL = /^[^\p{Cc}\p{Cf}]{1,40}$/u;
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

/** How much of what its subtitles say Publish is given, to tell their language by. */
const SUBTITLES_MOST = 4000;
/** A subtitle file: WebVTT or SRT. */
const SUBTITLE_FILE = /\.(?:vtt|srt)$/i;
/** A transcript's translation beside it (`1.zh.vtt`, transcripts.mjs): read after what was said in its own words. */
const TRANSLATED = /\.[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*\.(?:vtt|srt)$/;
/** A subtitle file's words, a cue to a line, without its times, voices or tags. @param {string} text */
const subtitleWords = (text) => {
  const body = text.replace(/^\uFEFF/, '');
  return readVtt(body.startsWith('WEBVTT') ? body : `WEBVTT\n\n${body}`).cues.map((c) => cuePlain(c.text).replace(/\{\\[^}]*\}/g, '').trim()).filter(Boolean).join('\n');
};

/**
 * What a film's subtitles say, the first few thousand characters, for Publish to tell the language its words are in
 * (River, 2026-12-11: "the language when publishing had better be told from the subtitles; English when none, or when
 * it cannot be told"): its first caption track that says anything (film.html's `<track>`, captions/….vtt), those shown
 * before those hidden; else the WebVTT and SRT files the project holds (a transcript beside its media, one imported),
 * the edit's first, each before its translations. '' when it has none.
 * @param {string} root @param {FilmFile[]} files the project's, in the order of its parts
 */
export async function filmSubtitles(root, files) {
  const read = (/** @type {string} */ file) => stat(file).then((s) => (s.size <= 4 * MIB ? readFile(file, 'utf8') : ''), () => '').then(subtitleWords, () => '');
  const film = /** @type {{ tracks?: Array<{ hidden?: boolean, captions?: { src?: unknown } }> }} */ (readFilmFile(await readFile(join(root, 'film.html'), 'utf8').catch(() => '')).value ?? {});
  const tracks = (film.tracks ?? []).filter((t) => typeof t.captions?.src === 'string');
  for (const track of [...tracks.filter((t) => !t.hidden), ...tracks.filter((t) => t.hidden)]) {
    let file;
    try { file = inside(root, String(track.captions?.src)); } catch { continue; }
    const words = await read(file);
    if (words) return words.slice(0, SUBTITLES_MOST);
  }
  const subtitles = files.filter((f) => SUBTITLE_FILE.test(f.name) && !f.name.startsWith('.openfilm/'));
  let said = '';
  for (const f of [...subtitles.filter((x) => !TRANSLATED.test(x.name)), ...subtitles.filter((x) => TRANSLATED.test(x.name))].slice(0, 12)) {
    const words = await read(f.file);
    if (words) said += `${said ? '\n' : ''}${words}`;
    if (said.length >= SUBTITLES_MOST) break;
  }
  return said.slice(0, SUBTITLES_MOST);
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
/** The name of the largest of `files` (what to make smaller or leave out first), if any. @param {FilmFile[]} files */
const largest = (files) => files.reduce((/** @type {FilmFile | null} */ big, file) => (!big || file.size > big.size ? file : big), null)?.name;

/** Validate the exact paths another computer will receive, even if the preview cache could not be written.
 * @param {string} root @param {FilmParts} found @param {string[]} loaded
 * @returns {Promise<{ problem: string, file: string, detail?: string } | null>}
 */
async function editProblem(root, found, loaded, replacement = '') {
  if (found.clash) return { problem: 'render-name', file: found.clash };
  const skipped = found.left.find((f) => f.part === 'edit');
  if (skipped) return { problem: `left-${skipped.why}`, file: skipped.path };
  const paths = new Set(found.parts.edit.map((f) => f.name));
  if (found.render) paths.delete(found.render);
  if (!paths.has('film.html')) return { problem: 'no-film', file: 'film.html' };
  const text = replacement || await readFile(join(root, 'film.html'), 'utf8');
  const edit = inspectEdit(text, paths, !!replacement);
  if ('file' in edit) return edit;
  /* a grade without its files plays as the footage was, and nothing on the screen says so */
  for (const track of readFilmFile(edit.edited).value?.tracks ?? []) for (const clip of track.clips ?? []) for (const { look, file } of lookFiles(clip.style)) {
    if (!file || !paths.has(file)) return { problem: 'remix-missing', file: file ?? look, detail: 'film.html' };
  }
  for (const file of loaded) if (!paths.has(file)) return { problem: 'remix-missing', file, detail: 'film.html' };
  return null;
}

/** Keep an edit and its render together even when the editor stays open throughout a long upload.
 * @param {FilmFile[]} files */
async function watchFiles(files) {
  const stamp = (/** @type {FilmFile} */ file) => stat(file.file).then((s) => s.isFile() && s.size === file.size ? `${s.ctimeMs}:${s.mtimeMs}` : null, () => null);
  const initial = await Promise.all(files.map(stamp));
  return async () => {
    const next = await Promise.all(files.map(stamp));
    const changed = files.find((_, i) => !initial[i] || initial[i] !== next[i]);
    if (changed) throw new HttpError(409, 'The project changed during publishing. Check it and retry.', { code: 'project-changed', item: changed.name });
  };
}

/** @param {FilmFile[]} files */
function collision(files) {
  const paths = new Set();
  for (const file of files) {
    const path = file.name.normalize('NFC').toLowerCase();
    if (paths.has(path)) return file.name;
    paths.add(path);
  }
  return null;
}

/**
 * A project as a film to share: what each part holds, and what stands in the way of sharing its edit (`problem`:
 * `no-film`, there is no film.html or it plays nothing; `unreadable`, Studio cannot read its film.html, what is wrong
 * in `detail`; `render-name`, a clip has the name its render is written to, named in `file`; `too-big` or `too-many`,
 * the edit alone is more than a shared film may be; `secret`, a file of the edit holds what looks like a key, named in
 * `file`; `remix-missing`, the film or a page of it asks for a file that is not there, named in `file`, the page in
 * `detail`; `remix-outside`, the film or a page of it reaches out of its folder (a timeline playing the project around
 * it), named in `file` as written, the page in `detail`; `remix-page`, a page that cannot be opened as the film plays it, named in `file`, why in `detail`). `parts`:
 * each that holds something, in its order, the edit always first. `left`: files that cannot go. `check`: whether it
 * opens for one who makes it their own, as remix-check.mjs found (remixCheckState): `checking` while it looks, then
 * what the film loads from other sites (`network`).
 * @param {string} root
 * @param {number | null | undefined} [seconds]
 * @param {ReturnType<typeof import('./remix-check.mjs').remixCheckState>} [check]
 */
export async function filmShareable(root, seconds = null, check = null, portable = false) {
  const loaded = check?.state === 'done' ? check.files : undefined;
  const plan = portable ? await publicationPlan(root, loaded) : undefined;
  const found = await filmParts(root, plan?.observed ?? loaded, plan);
  const { parts: byPart, left } = found;
  const parts = { edit: byPart.edit ?? [] };
  const edit = sum(parts.edit);
  /* its render (`<folder>.mp4` beside film.html, as `openfilm film render` and Publish write it), the film its page plays:
     when it was made, and whether the film changed since (what it plays, made after it) */
  const { render, file: renderFile } = await renderOf(root, found);
  const made = renderFile ? parts.edit.find((f) => f.file === renderFile) : undefined;
  /* how long it is: as Studio learnt it drawing the film, else as its render, the film as it is now, plays */
  const length = seconds ?? (render && !render.stale && renderFile ? await renderLength(renderFile) : null);
  /* the film it was shared as before, kept in the project (sharedFilmOf): shared again, that film's next version;
     `changed`, whether what it plays changed after it went out (film.html, what it plays and shows; not its render,
     nor Studio's folder) */
  const was = await sharedFilmOf(root);
  const shared = was ? { ...was, changed: was.at ? await changedAfter(parts.edit.filter((f) => f.file !== renderFile && !f.name.startsWith('.openfilm/')), Date.parse(was.at)) : false } : null;
  /* each part that holds something, in its order (the edit always), with how much it holds */
  const held = Object.entries(byPart).flatMap(([id, files]) => (id === 'edit' ? [{ id, ...sum(files), always: true }] : files.length ? [{ id, ...sum(files) }] : []));
  /* the chapters its timeline gives (filmChapters), for Publish to show and change; none while its length is not known */
  const chapters = length ? await filmChapters(root, length).catch(() => []) : [];
  /* what its subtitles say (filmSubtitles), for Publish to tell the language its words are in */
  const subtitles = await filmSubtitles(root, Object.values(byPart).flat()).catch(() => '');
  /* whether it opens for one who makes it their own: still looking, or what it loads from other sites */
  const checked = check?.state === 'checking' ? { state: /** @type {const} */ ('checking') }
    : check?.state === 'done' ? { state: /** @type {const} */ ('done'), network: check.network } : null;
  /** @type {{ parts: { id: string, files: number, bytes: number, always?: true }[], limits: typeof FILM_LIMITS, left: { path: string, why: string, part: string }[], render: { name: string, bytes: number, at: string, stale: boolean } | null, shared: { name: string, owner?: string, at?: string, changed: boolean } | null, chapters: { title: string, from: number, to: number }[], subtitles?: string, duration?: number, repairs?: number, check?: { state: 'checking' } | { state: 'done', network: import('./remix-check.mjs').WebLibrary[] }, problem?: string, file?: string, detail?: string }} */
  const out = { parts: held, limits: FILM_LIMITS, left, render, shared, chapters, ...(plan?.rewritten.size ? { repairs: plan.rewritten.size } : {}), ...(subtitles ? { subtitles } : {}), ...(length ? { duration: length } : {}), ...(checked ? { check: checked } : {}) };
  const unopened = check?.state === 'done' ? remixProblem(check) : null;
  if (unopened && !plan?.rewritten.size) return { ...out, problem: unopened.code, file: unopened.item, detail: unopened.detail };
  const problem = await editProblem(root, found, plan?.observed ?? loaded ?? [], plan?.rewritten.get('film.html') ?? (portable ? await readFile(join(root, 'film.html'), 'utf8').catch(() => '') : ''));
  if (problem) return { ...out, ...problem };
  const conflict = collision(parts.edit);
  if (conflict) return { ...out, problem: 'left-name', file: conflict };
  /* more than may go besides its render, said with the largest of it (a render larger than its own may be is sent made
     smaller: smallerRender) */
  if (edit.bytes - (made?.size ?? 0) > FILM_LIMITS.bytes) return { ...out, problem: 'too-big', file: largest(parts.edit.filter((f) => f !== made)) };
  if (edit.files > FILM_LIMITS.files) return { ...out, problem: 'too-many' };
  const secret = await secretIn(parts.edit);
  return secret ? { ...out, problem: 'secret', file: secret } : out;
}

/** What the editor asked to share of a film, read strictly. */
function readFilmRequest(/** @type {unknown} */ raw, videoOnly = false) {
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
  if (videoOnly) {
    if (!Array.isArray(r.parts) || parts.length) throw wrong('A video-only submission cannot include project files.');
  } else if (!parts.includes('edit') || !parts.every(isPart)) throw wrong('parts: edit, and the others chosen (a plugin\'s, media)');
  const notes = text(r.notes, 1, 500);
  const chapters = r.chapters === undefined ? undefined : chaptersOf(r.chapters);
  if (r.tags !== undefined && (!Array.isArray(r.tags) || r.tags.length > 8 || !r.tags.every((tag) => typeof tag === 'string' && tag.trim() && tag.trim().length <= 24))) throw wrong('tags: at most 8 words of at most 24 characters');
  const tags = Array.isArray(r.tags) ? [...new Set(r.tags.map((tag) => String(tag).trim()))] : [];
  if (r.spoken !== undefined && (typeof r.spoken !== 'string' || !SPOKEN.test(r.spoken))) throw wrong('spoken: the language spoken in it (en, zh-CN…), or none');
  const named = Array.isArray(r.models) ? r.models.map((/** @type {unknown} */ m) => (typeof m === 'string' ? m.trim() : '')) : null;
  if (r.models !== undefined && (!named || named.length > MODELS_MOST || !named.every((m) => MODEL.test(m)))) throw wrong('models: at most 8 models it was made with, each a line of at most 40 characters');
  /* where else it can be watched: its address on each platform it was posted on (studio/ui lib/film-elsewhere knows them) */
  const posted = Array.isArray(r.elsewhere) ? [...new Set(r.elsewhere)] : null;
  if (r.elsewhere !== undefined && (!posted || posted.length > ELSEWHERE_MOST || !posted.every(isAddress))) throw wrong('elsewhere: at most 8 https addresses the film can be watched at, each at most 500 characters');
  const elsewhere = /** @type {string[]} */ (posted ?? []);
  const models = (named ?? []).map((m) => m.replace(/\s+/g, ' ')).filter((m, i, all) => all.findIndex((o) => o.toLowerCase() === m.toLowerCase()) === i);
  return {
    language: /** @type {string} */ (r.language), name: /** @type {string} */ (r.name), title, about, ...(r.category ? { category: /** @type {string} */ (r.category) } : {}), parts: /** @type {string[]} */ (parts), ...(notes ? { notes } : {}),
    ...(chapters ? { chapters } : {}), ...(tags.length ? { tags } : {}), ...(r.spoken ? { spoken: /** @type {string} */ (r.spoken) } : {}),
    ...(models.length ? { models } : {}), ...(posted ? { elsewhere } : {}),
  };
}

/**
 * What is written of a film changed with no project (startFilmEdit): its words as a share's (readFilmRequest), and its
 * poster when a new one is given, a JPEG's bytes (base64) no larger than a poster may be (null: kept as it is).
 */
function readFilmWords(/** @type {unknown} */ raw) {
  const r = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' ? raw : {});
  const { parts: _parts, ...words } = readFilmRequest({ ...r, parts: ['edit'] });
  if (r.poster === undefined || r.poster === null) return { ...words, poster: null };
  const poster = typeof r.poster === 'string' ? Buffer.from(r.poster, 'base64') : null;
  if (!poster?.length || poster[0] !== 0xff || poster[1] !== 0xd8 || poster[2] !== 0xff) throw wrong('poster: a JPEG, as base64');
  if (poster.length > PICTURE_MAX_BYTES) throw new HttpError(422, 'The film\'s poster is too large.', { code: 'poster' });
  return { ...words, poster };
}

/**
 * A film the Community lists changed in what is written of it alone (its title, description, chapters, tags, models,
 * languages) with no project to send it from: its files, render and what it is played from stay as they are listed,
 * and its poster too unless a new one is given (`poster`). Its video is changed only by sending it again from a project
 * (startFilmShare; River, 2026-12-11: "editing a film picks a local project on the right to replace it; changing its
 * video means picking a local project and importing it again"). In the background as any share is: `shareJob(id)`.
 * @param {unknown} raw what the editor asked (readFilmWords) @param {Options} [o] @returns {Promise<{ job: string }>}
 */
export async function startFilmEdit(raw, { fetch: get = fetch } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  const { poster: picture, name, ...words } = readFilmWords(raw);
  const { id, job, signal, get: send } = newJob('film', words.title, () => startFilmEdit(raw, { fetch: get }), get);
  sendWords(job, { key, name, words, picture, send, signal }).catch((e) => {
    /* a service from before a film could be changed this way */
    if (e instanceof HttpError && /** @type {{ code?: string }} */ (e.extra ?? {}).code === 'unavailable') e = new HttpError(503, 'OpenFilm\'s service cannot change a film without its project yet. Pick its project on this computer and send it from there.', { code: 'edit-unavailable' });
    failed(job, e);
  });
  return { job: id };
}

// An invalid upload plan cannot be fixed by reconnecting to the same submission.
class UploadPlanError extends HttpError {}
const unexpectedUpload = () => new UploadPlanError(502, 'OpenFilm\'s service asked for a file that is not part of this film.', { code: 'failed' });

/**
 * What is written of a listed film sent as its next version, its files, render and what it is played from kept as
 * listed (`POST films/:name/edit`), with its poster when one is given (sent if the service has it not): the work of a
 * job (startFilmEdit, or startFilmShare of a film nothing of which changed), done when the submission is handed over.
 * @param {ShareJob} job
 * @param {{ key: string, name: string, words: Record<string, unknown>, picture: Buffer | null, send: typeof fetch, signal: AbortSignal }} o
 */
async function sendWords(job, { key, name, words, picture, send, signal }) {
  const poster = picture ? { bytes: picture.length, sha256: sha256Of(picture) } : null;
  job.doing = 'asking';
  const made = await ask('POST', `/v1/community/films/${encodeURIComponent(name)}/edit`, { key, body: { ...words, agreed: true, ...(poster ? { poster } : {}) }, fetch: send, timeoutMs: 120_000 });
  job.submission = made.submission;
  /** @type {{ sha256: string, url: string, headers: Record<string, string> }[]} */
  const uploads = Array.isArray(made.uploads) ? made.uploads : [];
  /* A metadata edit can transfer just one new poster. Check the whole answer before sending it. */
  if (uploads.length > 1 || (Array.isArray(made.multipart) && made.multipart.length)) throw unexpectedUpload();
  job.state = 'uploading';
  delete job.doing;
  job.total = uploads.length && picture ? picture.length : 0;
  for (const to of uploads) {
    goOn(signal);
    if (!picture || !poster || to.sha256 !== poster.sha256) throw unexpectedUpload();
    await put(to, { bytes: picture }, send, (n) => { job.sent += n; });
  }
  goOn(signal);
  job.state = 'handing';
  job.submission = (await ask('POST', `/v1/community/submissions/${made.submission.id}/commit`, { key, fetch: send, timeoutMs: 180_000 })).submission;
  await rememberPreview(key, job.submission, 'listed').catch(() => {});
  jobDone(job);
  forgetIndex();
}

/**
 * Older services need the playlists in the upload. Never start encoding just because Publish opened.
 * @param {typeof fetch} send
 */
async function serverPlayback(send) {
  try {
    const answer = await ask('GET', '/v1/community/film-playback', { fetch: send, timeoutMs: 15_000 });
    return answer?.transcode === true;
  } catch (e) {
    if (e instanceof HttpError && (e.status === 404 || /** @type {any} */ (e.extra)?.code === 'unavailable')) return false;
    throw e;
  }
}

/** @typedef {Map<string,{abs?:string, data?:Uint8Array, bytes:number}>} LocalFiles
 * @typedef {{id:string, multipart:{sha256:string,uploadId:string}[],total:number}} Receipt
 * @typedef {{job:ShareJob, key:string, send:typeof fetch, signal:AbortSignal, home?:string}} Transfer */

/** Retry at the submission boundary, so a lost response, expired PUT or long outage
 * is reconciled with storage. Never keep bearer keys or signed addresses on disk.
 * @template T @param {Transfer} transfer @param {()=>Promise<T>} run */
async function connected({ job, home, signal }, run) {
  const began = Date.now();
  for (let n = 0; ; n++) {
    goOn(signal);
    try { return await run(); }
    catch (error) {
      goOn(signal);
      const code = error instanceof HttpError ? /** @type {any} */ (error.extra)?.code : '';
      const throttled = error instanceof HttpError && error.status === 429 && job.submission?.state === 'uploading';
      const transient = code === 'network' || (error instanceof HttpError && error.status === 502 && code === 'failed');
      if (!home || error instanceof UploadPlanError || (!transient && !throttled) || Date.now() - began > RESUME_WITHIN_MS) throw error;
      job.reconnecting = true;
      try { await delay(throttled ? 120_000 : Math.min(60_000, 1000 * 2 ** n), undefined, { signal }); }
      finally { delete job.reconnecting; }
    }
  }
}

/** @param {Transfer} transfer @param {Record<string,unknown>} body @param {LocalFiles} local
 * @param {()=>Promise<void>} checkUpload @param {Receipt | null} [receipt] */
async function deliver(transfer, body, local, checkUpload, receipt = null) {
  const { job, key, send, signal, home } = transfer;
  job.doing = 'asking';
  const video = body.videoOnly === true;
  const begin = () => ask('POST', video ? '/v1/community/films/video' : '/v1/community/films', {
    key, body, timeoutMs: 120_000,
    /* Map missing video support before ask normalizes 5xx responses to a generic service error. */
    fetch: !video ? send : async (url, init) => {
      const response = await send(url, init);
      if (![404, 405, 501].includes(response.status)) return response;
      await response.body?.cancel();
      return Response.json({ error: 'video-unavailable', message: 'This service does not support video-only submissions yet.' }, { status: 422 });
    },
  });
  await connected(transfer, async () => {
    await checkUpload();
    const made = receipt
      ? await ask('POST', `/v1/community/submissions/${encodeURIComponent(receipt.id)}/resume`, { key, body: receipt.multipart, fetch: send, timeoutMs: 120_000 })
        .catch((error) => {
          // Older self-hosted releases have no resume route. Only an explicit missing route
          // can fall back to the original protocol, never a revoked or withdrawn submission.
          if (error instanceof HttpError && /** @type {any} */ (error.extra)?.code === 'unavailable') return begin();
          throw error;
        })
      : await begin();
    job.submission = made.submission;
    if (made.submission.state !== 'uploading') {
      if (['reviewing', 'approved', 'listed'].includes(made.submission.state)) return;
      throw new HttpError(409, 'This upload is no longer active.', { code: 'failed' });
    }
    /** @type {{ sha256: string, url: string, headers: Record<string, string> }[]} */
    const uploads = made.uploads ?? [];
    /** @type {{ sha256: string, uploadId: string, partBytes: number, received?: {n:number, etag:string}[], parts: { n: number, url: string, headers: Record<string, string> }[] }[]} */
    const multipart = made.multipart ?? [];
    // Resolve the complete plan before the first PUT, including on resume.
    const pending = uploads.map((to) => {
      const file = local.get(to.sha256);
      if (!file) throw unexpectedUpload();
      return { to, file };
    });
    const split = multipart.map((large) => {
      const file = local.get(large.sha256);
      if (!file?.abs) throw unexpectedUpload();
      return { large, file, abs: file.abs };
    });
    const remaining = [...pending, ...split].reduce((n, { file }) => n + file.bytes, 0);
    job.total = Math.max(receipt?.total ?? 0, remaining);
    job.sent = job.total - remaining;
    receipt = { id: made.submission.id, total: job.total, multipart: multipart.map(({ sha256, uploadId }) => ({ sha256, uploadId })) };
    if (home) await writeAtomic(join(home, 'receipt.json'), JSON.stringify(receipt), { mode: 0o600 });
    goOn(signal);
    job.state = 'uploading';
    delete job.doing;
    // Up to three workers can take large files. The other three only take small stream segments.
    const small = pending.filter(({ file }) => file.bytes <= MIB);
    const other = pending.filter(({ file }) => file.bytes > MIB);
    const slots = Array.from({ length: Math.min(6, pending.length) }, (_, i) => i);
    let stopped = false;
    await eachLimited(slots, 6, async (slot) => {
      const next = () => (slot < 3 ? other.shift() : undefined) ?? small.shift();
      try {
        for (let entry = next(); entry && !stopped; entry = next()) {
          goOn(signal);
          const { to, file } = entry;
          await put(to, file.data ? { bytes: file.data } : { abs: file.abs }, send, (n) => { job.sent += n; }, !!home);
        }
      } catch (error) { stopped = true; throw error; }
    });
    for (const { large, file, abs } of split) {
      const done = [...(large.received ?? [])];
      const kept = new Set(done.map((p) => p.n));
      const missing = large.parts.filter((part) => !kept.has(part.n));
      for (const part of large.parts) if (kept.has(part.n)) job.sent += Number(part.headers['content-length']);
      await eachLimited(missing, PARTS_AT_ONCE, async (part) => {
        goOn(signal);
        const start = (part.n - 1) * large.partBytes;
        const end = start + Number(part.headers['content-length']) - 1;
        if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(end) || end < start || end >= file.bytes) throw unexpectedUpload();
        const etag = await put(part, { abs, range: { start, end } }, send, (n) => { job.sent += n; }, !!home);
        done.push({ n: part.n, etag });
      });
      await ask('POST', `/v1/community/uploads/${large.sha256}/complete`, { key, body: { uploadId: large.uploadId, parts: done.sort((a, b) => a.n - b.n) }, fetch: send, timeoutMs: 180_000 });
    }
    await checkUpload();
    goOn(signal);
    job.state = 'handing';
    job.submission = (await ask('POST', `/v1/community/submissions/${made.submission.id}/commit`, { key, fetch: send, timeoutMs: 180_000 })).submission;
  });
}

/** @param {string} home @param {Record<string,unknown>} body @param {LocalFiles} local */
async function saveUpload(home, body, local) {
  const files = [];
  for (const [sha256, file] of local) {
    if (file.data) await writeAtomic(join(home, 'poster.jpg'), file.data, { mode: 0o600 });
    const path = file.abs ? relative(home, file.abs) : 'poster.jpg';
    inside(home, path);
    files.push({ path, sha256, bytes: file.bytes });
  }
  await writeAtomic(join(home, 'upload.json'), JSON.stringify({ body, files }), { mode: 0o600 });
}

/** @param {Transfer & {home:string}} transfer */
async function restoreUpload(transfer) {
  const { home, signal, job } = transfer;
  const path = join(home, 'upload.json');
  if (!existsSync(path)) return false;
  const { body, files } = JSON.parse(await readFile(path, 'utf8'));
  /** @type {LocalFiles} */ const local = new Map();
  /** @type {FilmFile[]} */ const held = files.map((/** @type {{path:string,bytes:number}} */ f) => ({ name: f.path, file: inside(home, f.path), size: f.bytes }));
  /* one an OpenFilm from before clips went without where they were taken had begun: begun anew */
  for (const { file } of held) {
    if (!existsSync(file) || !(await placesIn(file)).length) continue;
    await rm(join(home, 'receipt.json'), { force: true });
    await rm(path, { force: true });
    return false;
  }
  const check = await watchFiles(held);
  Object.assign(job, { doing: 'reading', read: 0, files: held.length });
  for (const [i, item] of held.entries()) {
    goOn(signal);
    if (await sha256OfFile(item.file) !== files[i].sha256) throw new HttpError(409, 'Saved upload changed.', { code: 'project-changed', item: item.name });
    local.set(files[i].sha256, { abs: item.file, bytes: item.size });
    job.read = i + 1;
  }
  const saved = join(home, 'receipt.json');
  await deliver(transfer, body, local, check, existsSync(saved) ? JSON.parse(await readFile(saved, 'utf8')) : null);
  // Recover the exact file that went out, including any compression or location removal.
  const name = body.render;
  if (typeof name !== 'string' || !Array.isArray(body.files)) return null;
  const sha256 = body.files.find((/** @type {{ path: string, sha256: string }} */ item) => item?.path === name)?.sha256;
  const file = local.get(sha256)?.abs;
  return file ? { name, sha256, snapshot: { file, sha256 } } : null;
}

/** @typedef {(root:string, check:(base:string)=>Promise<void>)=>Promise<void>} Preview */

/** @param {string} root @param {Preview} preview @param {AbortSignal} signal */
async function inspectSnapshot(root, preview, signal) {
  /** @type {import('./remix-check.mjs').FilmLoads[]} */ const results = [];
  await preview(root, async (base) => { results.push(await inspectPages(root, base, signal)); });
  if (!results[0]) throw new HttpError(422, 'The film could not be checked.', { code: 'remix-page' });
  return results[0];
}

/** Discover runtime-only requests on the isolated copy. Each pass can add dependencies, never
 * reach into another folder through a page URL. A second read catches edits made during collection.
 * @param {string} source @param {string} root @param {string[]} parts @param {Preview} preview
 * @param {AbortSignal} signal @param {string[]} loaded */
async function snapshot(source, root, parts, preview, signal, loaded) {
  const seen = new Set(loaded);
  const copied = new Set();
  const plan = await publicationPlan(source, loaded);
  const found = await filmParts(source, loaded, plan);

  const skipped = found.left.find((item) => item.part === 'edit');
  if (skipped) throw new HttpError(422, skipped.path, { code: 'left-' + skipped.why, item: skipped.path });
  const selected = Object.entries(found.parts).flatMap(([id, files]) => parts.includes(id) ? files : []);
  if (selected.length > FILM_LIMITS.files) throw new HttpError(422, 'Too many files.', { code: 'too-many' });
  if (sum(selected.filter((f) => f.name !== found.render)).bytes > FILM_LIMITS.bytes) throw new HttpError(422, 'Project too large.', { code: 'too-big' });
  const check = await watchFiles(selected);
  /* the copy names no place a clip was taken; its render is seen to as it is sent (startFilmShare) */
  const copy = async (/** @type {typeof plan} */ from, /** @type {FilmFile[]} */ files) => {
    await from.copy(root, files, signal);
    for (const file of files) {
      goOn(signal);
      if (file.name !== found.render) await takePlacesOut(join(root, file.name));
      copied.add(file.name);
    }
  };
  await copy(plan, selected);
  const edit = join(root, 'film.html');
  if (copied.has('film.html')) {
    const text = await readFile(edit, 'utf8');
    const fixed = inspectEdit(text, copied, true);
    if ('edited' in fixed && fixed.edited !== text) await writeFile(edit, fixed.edited);
  }
  for (let pass = 0; ; pass++) {
    goOn(signal);
    const loads = await inspectSnapshot(root, preview, signal);
    const more = loads.missing.map(({ file }) => file).filter((path) => !copied.has(path) && plan.all.has(path) && !path.split('/').some((s) => s.startsWith('.') || s === 'node_modules'));
    if (!more.length || pass >= 12) {
      await check();
      return loads;
    }
    for (const path of more) seen.add(path);
    const next = await publicationPlan(source, [...seen]);
    const extra = (await filmParts(source, [...seen], next)).parts.edit.filter((f) => !copied.has(f.name));
    if (!extra.length) return loads;
    if (copied.size + extra.length > FILM_LIMITS.files) throw new HttpError(422, 'Too many files.', { code: 'too-many' });
    await copy(next, extra);
  }
}

/**
 * Shares a project as a film, in the background, as startShare does: `shareJob(id)` says how far it is. `how.poster`
 * gives the film's poster (a picture's file, or its bytes); `how.duration` its length in milliseconds, asked before
 * anything is read (null: it could not be learnt, and nothing is sent). `how.render`, when the film has no render that
 * is current: its render made first, as part of the share (the person need not wait on the page for it; River,
 * 2026-12-06: upload in the background), told how far it is and stopped with the share. `how.check`: whether it opens
 * for one who makes it their own (remix-check.mjs checkFilm), asked first: a file it asks for that is not there, or a
 * page that does not open, stops it; what its pages load goes with its edit, and what it loads from other sites is said
 * with it (`remix`). A video-only submission shares just the playback and poster of a current export: no copy of the
 * project is made or checked for it. It never sends a project to a service without video-only support, or changes which
 * listing that project updates.
 * @param {string} source the project's folder @param {unknown} raw what the editor asked (readFilmRequest)
 * @param {Options & { poster: (folder: string) => Promise<{ file: string } | { bytes: Uint8Array } | null>, duration: () => Promise<number | null> | number | null,
 *   preview?: Preview, render?: (progress: (share: number) => void, signal: AbortSignal, folder: string) => Promise<void>,
 *   check?: () => Promise<import('./remix-check.mjs').FilmLoads> }} how
 * @returns {Promise<{ job: string }>}
 */
export async function startFilmShare(source, raw, how) {
  const { fetch: get = fetch, poster, duration, render, check, preview } = how;
  const key = await accountKey();
  if (!key) throw signInFirst();
  const mode = raw && typeof raw === 'object' && 'videoOnly' in raw ? raw.videoOnly : undefined;
  if (mode !== undefined && typeof mode !== 'boolean') throw wrong('videoOnly must be a boolean.');
  const videoOnly = mode === true;
  const asked = readFilmRequest(raw, videoOnly);
  const { id, session, saved, job, signal, get: send } = newJob('film', asked.title, () => startFilmShare(source, raw, how), get);
  const home = preview && !videoOnly ? publicationHome(session, key, JSON.stringify([source, asked])) : undefined;
  const root = home ? join(home, 'project', basename(source)) : source;
  /* the files made to be sent in place of the project's own: kept with the share's copy of it, else gone with the share */
  const copies = home ? join(home, 'sent') : join(tmpdir(), `openfilm-share-${id}`);
  const transfer = { key, job, send, signal, home };
  const finish = async (/** @type {{ name: string, sha256: string, snapshot?: {file:string, sha256:string} } | null} */ movie) => {
    const owner = /^films\/([^/]+)\//.exec(String(job.submission?.film?.id ?? ''))?.[1];
    const project = (await readFile(join(source, PROJECT_ID), 'utf8').catch(() => '')).trim();
    if (movie && (project || movie.snapshot)) {
      await rememberPreview(key, job.submission, { project, name: movie.name, sha256: movie.sha256 }, movie.snapshot).catch(() => {});
    }
    if (!videoOnly && existsSync(source)) await keepShared(source, { name: asked.name, ...(owner && OWNER.test(owner) ? { owner } : {}), ...(project ? { project } : {}), at: new Date().toISOString() });
    jobDone(job);
    forgetIndex();
  };
  /* its poster as a JPEG small enough to be one: a cover the person chose may be any picture */
  const posterJpeg = async () => {
    const picture = await unlessCancelled(poster(root), signal);
    if (!picture) throw new HttpError(422, 'The film\'s poster could not be drawn. Open the film, then share it again.', { code: 'poster' });
    const jpeg = 'file' in picture ? await pictureOf(picture.file, 'image', 0) : Buffer.from(picture.bytes);
    if (jpeg.length > PICTURE_MAX_BYTES) throw new HttpError(422, 'The film\'s poster is too large.', { code: 'poster' });
    return jpeg;
  };
  void (async () => {
    /* whether it opens for one who makes it their own, first: what its pages load is then part of its edit (filmParts),
       compared with its listing below as the rest is; begun as Publish opened, so seldom waited on here */
    /** @type {import('./remix-check.mjs').FilmLoads | null} */
    let loads = null;
    let keepRender = false;
    if (preview && home) {
      job.doing = 'checking';
      await saved;
      await mkdir(home, { recursive: true, mode: 0o700 });
      const restored = await restoreUpload({ ...transfer, home });
      if (restored !== false) return finish(restored);
      const frozen = join(home, 'snapshot.json');
      if (existsSync(frozen)) {
        // A previous run may already have rendered into this snapshot.
        keepRender = true;
        // An interrupted render may have left a partially written MP4. Never credit it as current.
        const previous = JSON.parse(await readFile(frozen, 'utf8'));
        if (previous.rendering) {
          const pending = (await filmParts(root, previous.files)).render;
          if (pending) await rm(join(root, pending), { force: true });
        }
        loads = await inspectSnapshot(root, preview, signal);
      } else {
        await rm(root, { recursive: true, force: true });
        const observed = check ? await unlessCancelled(check(), signal) : null;
        loads = await snapshot(source, root, asked.parts, preview, signal, observed?.files ?? []);
        if (!remixProblem(loads)) await writeAtomic(frozen, JSON.stringify({ files: loads.files }), { mode: 0o600 });
      }
    } else if (check && !videoOnly) {
      job.doing = 'checking';
      loads = await unlessCancelled(check(), signal);
    }
    if (loads) {
      goOn(signal);
      delete job.doing;
      const unopened = remixProblem(loads);
      if (unopened) throw new HttpError(422, unopened.message, { code: unopened.code, item: unopened.item, detail: unopened.detail });
    }
    const checked = await filmParts(root, loads?.files);
    const problem = !videoOnly ? await editProblem(root, checked, loads?.files ?? []) : checked.clash ? { problem: 'render-name', file: checked.clash } : null;
    if (problem) throw new HttpError(422, problem.detail ?? problem.file, { code: problem.problem, item: problem.file, detail: problem.detail });
    /* shared before as this film, and the Community lists it with the parts chosen and every file of them as they are
       here, byte for byte (its render aside, which is the film they play): what is written of it alone goes, with its
       poster, its video, files and what it is played from kept as listed; nothing is rendered, cut or uploaded again
       (River, 2026-12-11: "editing a film's details without touching its video must not upload the video again"). Its
       listing, not what this computer sent last, is what it is compared with: an edit keeps what is listed, and a
       version still in review is not. One it lists not as it is here, lists not at all, whose files it keeps no more,
       or a service from before it could be changed so: sent whole, as before */
    const was = videoOnly ? null : await sharedFilmOf(source);
    if (was?.owner && was.name === asked.name) {
      Object.assign(job, { doing: 'reading', read: 0, files: 0 });
      const same = await sameAsListed(root, was, asked.parts, { fetch: send, found: checked, read: (read, files) => Object.assign(job, { read, files }) });
      goOn(signal);
      if (same) {
        const jpeg = await posterJpeg();
        const { name, parts: _parts, ...words } = asked;
        const chapters = words.chapters ?? (await filmChapters(root, ((await duration()) ?? 0) / 1000).catch(() => []));
        const edited = await sendWords(job, { key, name, words: { ...words, ...(chapters.length ? { chapters } : {}) }, picture: jpeg, send, signal }).then(() => true, (e) => {
          const code = e instanceof HttpError ? /** @type {{ code?: string }} */ (e.extra ?? {}).code : undefined;
          if (e instanceof HttpError && (e.status === 404 || code === 'files_gone' || code === 'unavailable')) return false;
          throw e;
        });
        if (edited) {
          const kept = await readFile(join(source, FILM_SHARED_AS), 'utf8').then((text) => JSON.parse(text), () => ({}));
          await keepShared(source, { ...kept, at: new Date().toISOString() });
          return;
        }
        job.state = 'preparing';
      }
      delete job.doing;
      delete job.read;
      delete job.files;
    }
    const checkEdit = videoOnly ? async () => {} : await watchFiles(checked.parts.edit.filter((file) => file.name !== checked.render));
    /* its render, made first when it has none that is current (shared again after a failure: made already) */
    const existing = render ? (await renderOf(root, checked)).render : null;
    if (render && (!existing || existing.stale)) {
      Object.assign(job, { doing: 'rendering', rendering: 0 });
      if (home) await writeAtomic(join(home, 'snapshot.json'), JSON.stringify({ files: loads?.files, rendering: true }), { mode: 0o600 });
      await render((share) => { if (job.state === 'preparing') job.rendering = share; }, signal, root);
      keepRender = Boolean(home);
      goOn(signal);
      if (home) await writeAtomic(join(home, 'snapshot.json'), JSON.stringify({ files: loads?.files }), { mode: 0o600 });
      delete job.rendering;
    }
    await checkEdit();
    const found = render ? await filmParts(root, loads?.files) : checked;
    const { parts, render: renderName } = found;
    if (render && preview && !renderName) throw new HttpError(422, 'The exported movie was not found.', { code: 'render' });
    if (render && !videoOnly) {
      const issue = await editProblem(root, found, loads?.files ?? []);
      if (issue) throw new HttpError(422, issue.detail ?? issue.file, { code: issue.problem, item: issue.file, detail: issue.detail });
    }
    /* in the parts' own order, whatever order they were asked in */
    const order = Object.keys(parts).filter((part) => asked.parts.includes(part));
    const chosen = order.flatMap((part) => parts[part] ?? []);
    const conflict = collision(chosen);
    if (conflict) throw new HttpError(422, 'File names must be distinct on every system.', { code: 'left-name', item: conflict });
    /* its render, held apart: the film its Community page plays, cut there for streaming */
    let rendered = renderName ? parts.edit?.find((file) => file.name === renderName) ?? null : null;
    if (videoOnly) {
      if (!rendered || (await renderOf(root, found)).render?.stale !== false) {
        throw new HttpError(422, 'Make a current export before publishing the video.', { code: 'render' });
      }
      inside(root, rendered.name);
    }
    const bytes = chosen.reduce((n, file) => n + (file === rendered ? 0 : file.size), 0);
    if (bytes > FILM_LIMITS.bytes) throw new HttpError(422, 'It is more than a shared film may be. Share less of it.', { code: 'too-big', item: largest(chosen.filter((f) => f !== rendered)) });
    /* a render larger than the Community takes goes made smaller, by its name; the person's own is left as it is (#679) */
    let originalSha;
    if (!videoOnly && rendered && rendered.size > FILM_LIMITS.renderBytes) {
      const own = rendered;
      originalSha = await sha256OfFile(own.file);
      Object.assign(job, { doing: 'shrinking', shrinking: 0 });
      const smaller = await unlessCancelled(smallerRender(root, own.file, FILM_LIMITS.renderBytes, { onProgress: (p) => { if (job.state === 'preparing') job.shrinking = p; } }), signal)
        .catch((e) => { throw e?.code === 'render-long' ? new HttpError(422, e.message, { code: 'render-long' }) : e; });
      rendered = { ...own, file: smaller.abs, size: smaller.bytes };
      chosen[chosen.indexOf(own)] = rendered;
      delete job.shrinking;
    }
    if (chosen.length > FILM_LIMITS.files) throw new HttpError(422, 'It has more files than a shared film may have. Share less of it.', { code: 'too-many' });
    /* where a clip or a photo was taken stays with the person: what still says it goes as a copy that does not */
    for (const [i, file] of chosen.entries()) {
      goOn(signal);
      const sent = await withoutPlaces(file.file, copies);
      if (sent === file.file) continue;
      chosen[i] = { ...file, file: sent };
      if (file !== rendered) continue;
      originalSha ??= await sha256OfFile(file.file);
      rendered = chosen[i];
    }
    const checkUpload = await watchFiles(chosen);
    const secret = await secretIn(chosen);
    if (secret) throw new HttpError(422, `${secret} holds what looks like a key. Take it out, then share the film.`, { code: 'secret', item: secret });
    /* how long it is, known before anything is read or cut: a film whose length cannot be had stops here, not after */
    const seconds = (preview || videoOnly) && rendered ? await renderLength(rendered.file) : null;
    const durationMs = Math.round(seconds ? seconds * 1000 : videoOnly ? 0 : (await duration()) ?? 0);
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
    // The service that will accept the upload must explicitly support generating its playback.
    const transcode = !videoOnly && rendered && await connected(transfer, () => serverPlayback(send));
    goOn(signal);
    /** @type {Record<string, unknown> | null} */
    let playback = null;
    /* For video only, the render's digest keys the playback cache, but the render itself is never in the upload map. */
    const renderSha = !rendered ? undefined : videoOnly ? await sha256OfFile(rendered.file) : files.find((f) => f.path === rendered.name)?.sha256;
    if (rendered && !transcode) {
      if (renderSha) {
        Object.assign(job, { doing: 'encoding', encoding: 0 });
        /* its cut goes on when the share is cancelled (it is kept for the next share): only the waiting stops */
        const made = await unlessCancelled(filmPlayback(root, rendered.file, renderSha, { onProgress: (p) => { if (job.state === 'preparing') Object.assign(job, { encoding: p }); } }), signal);
        /* the render as it is, its picture and its sound: whatever it shows (its captions drawn in or not) is what plays */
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
    const jpeg = await posterJpeg();
    const posterFile = { bytes: jpeg.length, sha256: sha256Of(jpeg) };
    local.set(posterFile.sha256, { bytes: jpeg.length, data: jpeg });
    /* a part with nothing chosen from it is not said: a film that holds no board says no canvas */
    const held = order.filter((part) => part === 'edit' || parts[part]?.length);
    /* its chapters: as the editor named them, else as its markers or its picture track give them */
    const chapters = (asked.chapters ?? (videoOnly ? [] : await filmChapters(root, durationMs / 1000).catch(() => []))).filter((c) => c.to <= durationMs / 1000 + 1);
    /* opened as one who makes it their own will open it, every file its pages load among its files: said, with what it
       loads from other sites, so the Community can tell what was checked and say what it needs the network for */
    const remix = loads ? { checked: true, network: loads.network } : null;
    const { parts: _parts, ...words } = asked;
    const remixOf = !videoOnly && await remixOrigin(key, source);
    const body = {
      ...(remixOf ? { remixOf } : {}),
      ...words, ...(chapters.length ? { chapters } : {}), agreed: true, durationMs, poster: posterFile, multipart: true,
      ...(playback ? { playback } : {}),
      ...(videoOnly ? { videoOnly: true } : { parts: held, files, ...(rendered ? { render: rendered.name } : {}), ...(transcode ? { transcode: true } : {}), ...(remix ? { remix } : {}) }),
    };
    await checkEdit();
    await checkUpload();
    goOn(signal);
    if (home) await saveUpload(home, body, local);
    await deliver(transfer, body, local, checkUpload);
    await finish(rendered && renderSha ? {
      name: rendered.name, sha256: originalSha ?? renderSha,
      ...(keepRender ? { snapshot: { file: rendered.file, sha256: renderSha } } : {}),
    } : null);
  })().catch((e) => failed(job, e)).finally(async () => {
    if (!home) await rm(copies, { recursive: true, force: true }).catch(() => {});
    if (home && (job.state === 'done' || job.state === 'cancelled' || !existsSync(join(home, 'upload.json')))) {
      await rm(home, { recursive: true, force: true }).catch(() => {});
    }
  });
  return { job: id };
}

