// @ts-check
/**
 * A film shared with the Community (community-share.mjs shares the rest the same way): a whole project others open as
 * their own. The person picks what of it goes: its edit always (film.html and what it plays, its description and the
 * pictures that shows, its render), its boards, its other media. Moved out of community-share.mjs as it was; the film
 * library's routes answer it (plugins/film/server.mjs).
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { filmClosure, folderView } from './closure.mjs';
import { projectFiles } from './exports.mjs';
import { HttpError } from 'openfilm/kernel/server/http';
import {
  JOB_KEPT_MS, LANGUAGES, MIB, README, PICTURE_MAX_BYTES, SLUG, accountKey, ask, failed, jobs, pictureOf, put, sha256Of, sha256OfFile, signInFirst, text, wrong,
} from 'openfilm/kernel/server/community-share';

/** @typedef {import('openfilm/kernel/server/community-share').Submission} Submission @typedef {import('openfilm/kernel/server/community-share').ShareJob} ShareJob @typedef {import('openfilm/kernel/server/community-share').Options} Options */

/** Where a project keeps the name it was shared under (in Studio's own folder of it, never shared itself). */
const FILM_SHARED_AS = '.openfilm/community.json';

/** What of a project a shared film can hold. */
export const FILM_PARTS = /** @type {const} */ (['edit', 'canvas', 'media']);
/** What the Community takes as a film (its scripts/check.mjs): how many files, how much in all and each. */
export const FILM_LIMITS = { files: 1500, bytes: 500 * MIB, fileBytes: 200 * MIB };
/* Studio's own files that go with a film's edit; its boards go with its canvas */
const EDIT_STATE = new Set(['.openfilm/subtitles.json', '.openfilm/settings.json']);
const BOARD = /^\.openfilm\/(?:canvas\.json|canvases\/[\w-]{1,64}\.json)$/;
/* text a person may have left a key in: read before it is sent anywhere */
const TEXT = /\.(?:html?|m?js|cjs|css|json|svg|md|txt|vtt|srt|csv)$/i;
const SECRETS = [/\bofk_[A-Za-z0-9_-]{16,}/, /\bsk-[A-Za-z0-9_-]{20,}/, /\bAKIA[0-9A-Z]{16}\b/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bgh[pousr]_[A-Za-z0-9]{36,}/, /\bxox[baprs]-[A-Za-z0-9-]{10,}/, /\bAIza[0-9A-Za-z_-]{35}\b/];

/** Whether a path is one a shared film may hold: a name any system keeps (the Community's check has the same rule). */
function filmPath(/** @type {string} */ path) {
  if (!path || path.length > 400) return false;
  const parts = path.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || /[\\:*?"<>|\u0000-\u001f]/.test(part) || /[. ]$/.test(part))) return false;
  if (parts[0] === '.git' || parts.includes('node_modules')) return false;
  return parts[0] === '.openfilm' ? EDIT_STATE.has(path) || BOARD.test(path) : true;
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
 * A project's files by the part of a shared film each belongs to. A file the film plays is its edit's, even when a
 * board shows it too, and so are its description (README.md) and the pictures that shows, and the film's own render (`<folder>.mp4` beside film.html, as `openfilm render` writes
 * it), which its page in the Community plays; a file only a board shows is the canvas's; the rest is other media. `left`: what cannot go and
 * why (`empty`: nothing in it; `name`: a name the Community does not take; `too-big`: larger than one file may be),
 * with the part it would have gone in (one the film plays stops it being shared: filmShareable).
 * @param {string} root
 * @returns {Promise<{ edit: FilmFile[], canvas: FilmFile[], media: FilmFile[], left: { path: string, why: 'empty' | 'name' | 'too-big', part: 'edit' | 'canvas' | 'media' }[] }>}
 */
export async function filmParts(root) {
  /* everything an exported project takes (links followed to the media itself), without its history or conversations */
  const all = new Map((await projectFiles(root, [])).map((file) => [file.name, file]));
  for (const name of await readdir(join(root, '.openfilm', 'canvases')).catch(() => [])) {
    const path = `.openfilm/canvases/${name}`;
    const info = BOARD.test(path) ? await stat(join(root, '.openfilm', 'canvases', name)).catch(() => null) : null;
    if (info?.isFile()) all.set(path, { name: path, file: join(root, '.openfilm', 'canvases', name), size: info.size });
  }
  const played = await filmClosure(folderView(root));
  /* its description and the pictures it shows go with its edit, always: its page in the Community reads them there */
  const readme = [...all.keys()].find((name) => README.test(name));
  const described = new Set(readme ? [readme] : []);
  if (readme) for (const path of readmePictures(await readFile(/** @type {FilmFile} */ (all.get(readme)).file, 'utf8').catch(() => ''))) if (all.has(path)) described.add(path);
  /* what the boards show: a node's file, and the files a node made */
  const shown = new Set();
  for (const [name, board] of all) {
    if (!BOARD.test(name)) continue;
    let nodes = [];
    try { nodes = JSON.parse(await readFile(board.file, 'utf8'))?.nodes ?? []; } catch { /* a board that cannot be read shows nothing */ }
    for (const node of Array.isArray(nodes) ? nodes : []) {
      for (const path of [node?.path, ...(Array.isArray(node?.versions) ? node.versions : [])]) if (typeof path === 'string' && all.has(path)) shown.add(path);
    }
  }
  /** @type {Awaited<ReturnType<typeof filmParts>>} */
  const out = { edit: [], canvas: [], media: [], left: [] };
  const own = basename(root);
  const isRender = (/** @type {string} */ name) => !name.includes('/') && /\.(mp4|webm|mov|m4v)$/i.test(name) && name.replace(/\.[^.]+$/, '') === own;
  for (const file of [...all.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const part = file.name === 'film.html' || played.has(file.name) || described.has(file.name) || EDIT_STATE.has(file.name) || isRender(file.name) ? 'edit'
      : BOARD.test(file.name) || shown.has(file.name) ? 'canvas'
        : file.name.startsWith('.openfilm/') ? null : 'media';
    if (!part) continue;
    if (!filmPath(file.name)) out.left.push({ path: file.name, why: 'name', part });
    else if (!file.size) out.left.push({ path: file.name, why: 'empty', part });
    else if (file.size > FILM_LIMITS.fileBytes) out.left.push({ path: file.name, why: 'too-big', part });
    else out[part].push(file);
  }
  return out;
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
 * film may be; `secret`, a file of the edit holds what looks like a key, named in `file`). A part with nothing in it
 * is null. `left`: files that cannot go.
 * @param {string} root
 */
export async function filmShareable(root) {
  const parts = await filmParts(root);
  const edit = sum(parts.edit), canvas = sum(parts.canvas), media = sum(parts.media);
  /* its render (`<folder>.mp4` beside film.html, as `openfilm render` and Publish write it), the film its page plays:
     when it was made, and whether the film changed since (what it plays, made after it) */
  const own = basename(root);
  const made = parts.edit.find((f) => !f.name.includes('/') && /\.(mp4|webm|mov|m4v)$/i.test(f.name) && f.name.replace(/\.[^.]+$/, '') === own);
  const at = made ? (await stat(made.file).catch(() => null))?.mtimeMs ?? 0 : 0;
  const newest = Math.max(0, ...(await Promise.all(parts.edit.filter((f) => f !== made && !f.name.startsWith('.openfilm/') && !README.test(f.name)).map((f) => stat(f.file).then((s) => s.mtimeMs, () => 0)))));
  const render = made ? { name: made.name, bytes: made.size, at: new Date(at).toISOString(), stale: newest > at + 1000 } : null;
  /* the name it was shared under before, kept in the project (FILM_SHARED_AS): shared again, its next version */
  const before = await readFile(join(root, FILM_SHARED_AS), 'utf8').then((text) => JSON.parse(text)?.name, () => null);
  const shared = typeof before === 'string' && SLUG.test(before) && before.length <= 40 ? { name: before } : null;
  /** @type {{ parts: { edit: { files: number, bytes: number }, canvas: { files: number, bytes: number } | null, media: { files: number, bytes: number } | null }, limits: typeof FILM_LIMITS, left: { path: string, why: string, part: string }[], render: { name: string, bytes: number, at: string, stale: boolean } | null, shared: { name: string } | null, problem?: string, file?: string }} */
  const out = { parts: { edit, canvas: canvas.files ? canvas : null, media: media.files ? media : null }, limits: FILM_LIMITS, left: parts.left, render, shared };
  /* a film.html alone plays nothing: what it plays is what is shared */
  if (!parts.edit.some((file) => file.name === 'film.html') || parts.edit.filter((file) => !file.name.startsWith('.openfilm/')).length < 2) return { ...out, problem: 'no-film' };
  /* a file the film plays that cannot go (empty, a name the Community does not take, too large): shared without it,
     the film would not play, so it is said before anything is sent, with the file */
  const played = parts.left.find((file) => file.part === 'edit');
  if (played) return { ...out, problem: `left-${played.why}`, file: played.path };
  if (edit.bytes > FILM_LIMITS.bytes) return { ...out, problem: 'too-big' };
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
  if (!parts.includes('edit') || parts.some((part) => !(/** @type {readonly unknown[]} */ (FILM_PARTS)).includes(part))) throw wrong('parts: edit, and canvas or media when chosen');
  const notes = text(r.notes, 1, 500);
  return { language: /** @type {string} */ (r.language), name: /** @type {string} */ (r.name), title, about, ...(r.category ? { category: /** @type {string} */ (r.category) } : {}), parts: FILM_PARTS.filter((part) => parts.includes(part)), ...(notes ? { notes } : {}) };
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
    const parts = await filmParts(root);
    const chosen = asked.parts.flatMap((part) => parts[part]);
    if (!chosen.some((file) => file.name === 'film.html')) throw new HttpError(422, 'There is no film here to share.', { code: 'no-film' });
    const bytes = chosen.reduce((n, file) => n + file.size, 0);
    if (bytes > FILM_LIMITS.bytes) throw new HttpError(422, 'It is more than a shared film may be. Share less of it.', { code: 'too-big' });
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
    const held = asked.parts.filter((part) => part === 'edit' || parts[part].length);
    const body = { ...asked, parts: held, agreed: true, durationMs, poster: posterFile, files };
    const made = await ask('POST', '/v1/community/films', { key, body, fetch: get, timeoutMs: 120_000 });
    job.submission = made.submission;
    /** @type {{ sha256: string, url: string, headers: Record<string, string> }[]} */
    const uploads = Array.isArray(made.uploads) ? made.uploads : [];
    job.state = 'uploading';
    job.total = uploads.reduce((n, u) => n + (local.get(u.sha256)?.bytes ?? 0), 0);
    const pending = [...uploads];
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
      for (let to = pending.shift(); to; to = pending.shift()) {
        const file = local.get(to.sha256);
        if (!file) throw new HttpError(502, 'OpenFilm\'s service asked for a file that is not part of this film.', { code: 'failed' });
        await put(to, file.data ? { bytes: file.data } : { abs: file.abs }, get, (n) => { job.sent += n; });
      }
    }));
    job.state = 'handing';
    job.submission = (await ask('POST', `/v1/community/submissions/${made.submission.id}/commit`, { key, fetch: get, timeoutMs: 180_000 })).submission;
    /* the name it went out under, kept in the project (its next share, from any computer, is its next version) */
    await mkdir(join(root, '.openfilm'), { recursive: true }).then(() => writeFile(join(root, FILM_SHARED_AS), `${JSON.stringify({ name: asked.name }, null, 2)}\n`)).catch(() => {});
    job.state = 'done';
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

