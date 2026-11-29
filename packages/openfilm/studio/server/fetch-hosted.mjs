// @ts-check
/**
 * A film someone shared in the Community from OpenFilm, fetched into a new project folder. Such a film is in no
 * repository: OpenFilm's service keeps its files and, once a maintainer of the Community merged its listing, tells
 * anyone what they are (each file's path, size and SHA-256) and where to fetch each for a while.
 *
 * Nothing the service says is taken on trust. The Community's index carries the digest of the film's files as its
 * maintainers reviewed them (`manifest`): the list the service gives must have that digest, and every file fetched
 * must have the size and SHA-256 the list says, or nothing is kept. A path that leaves the folder, or names one of
 * Studio's own files that is not part of a film, is refused.
 */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { requireOutsideInstallation } from '../../src/locations.mjs';
import { PROJECT_DIR, namesPath, projectMarks, projectShares } from '../../src/project-folder.mjs';
import { FetchError } from './fetch-error.mjs';
import { serviceUrl } from './providers/common.mjs';

/** `text` without the runs at its ends of the characters `edge` takes, one pass each way (an end-anchored regex such as `-+$` scans every run again: quadratic on a long one) */
const trimEnds = (/** @type {string} */ text, /** @type {(c: string) => boolean} */ edge) => {
  let a = 0, b = text.length;
  while (a < b && edge(text[a])) a += 1;
  while (b > a && edge(text[b - 1])) b -= 1;
  return text.slice(a, b);
};

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/* a maker: a name in the Community (underscores), or one from before it (dashes) */
const OWNER = /^(?=[a-z0-9_-]*[a-z])[a-z0-9](?:[a-z0-9_-]{0,37}[a-z0-9])?$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_FILES = 1500;

const service = () => serviceUrl('API', 'https://openfilm.dev');

/** Where OpenFilm's service answers for a listed film; with `manifest`, the digest its files must have. */
export function hostedAddress(/** @type {string} */ owner, /** @type {string} */ name, /** @type {string} */ manifest = '') {
  return `${service()}/v1/community/films/${owner}/${name}${manifest ? `#${manifest}` : ''}`;
}

/** Where OpenFilm's service gives a listed article's cover, without the article (a 302 to where anyone fetches it). */
export function tutorialCoverAddress(/** @type {string} */ owner, /** @type {string} */ name) {
  return `${service()}/v1/community/tutorials/${owner}/${name}/cover`;
}

/**
 * A listed film's address as its parts, or null when it is not one: only an address of OpenFilm's own service is.
 * @param {unknown} url @returns {{ owner: string, name: string, manifest: string | null } | null}
 */
export function parseHosted(url) {
  if (typeof url !== 'string' || !url.startsWith(`${service()}/v1/community/films/`)) return null;
  const m = /^([^/#?]+)\/([^/#?]+)(?:#([a-f0-9]{64}))?$/.exec(url.slice(`${service()}/v1/community/films/`.length));
  return m && OWNER.test(m[1]) && NAME.test(m[2]) && m[2].length <= 40 ? { owner: m[1], name: m[2], manifest: m[3] ?? null } : null;
}

/** Whether a path is one a shared film may hold: inside its folder, a name any system keeps, nothing of a tool's own. */
function filmPath(/** @type {unknown} */ path) {
  if (typeof path !== 'string' || !path || path.length > 400) return false;
  const parts = path.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || /[\\:*?"<>|\u0000-\u001f]/.test(part) || /[. ]$/.test(part))) return false;
  if (parts[0] === '.git' || parts.includes('node_modules')) return false;
  /* Studio's folder: only what a plugin shares of it (projectShares; a film shared before it was `.openfilm` has it in `.film`) */
  const kept = path.replace(/^\.film\//, `${PROJECT_DIR}/`);
  return parts[0] === PROJECT_DIR || parts[0] === '.film' ? projectShares().some((pattern) => namesPath(pattern, kept)) : true;
}

/** The digest of a film's files as the Community's index carries it: of `[path, size, sha256]`, in the order of the paths. */
export function manifestOf(/** @type {{ path: string, bytes: number, sha256: string }[]} */ files) {
  const rows = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((file) => [file.path, file.bytes, file.sha256]);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

/** A folder in `root` named `name`, or `name 2`, `name 3`…: never an existing one. */
function freeFolder(/** @type {string} */ root, /** @type {string} */ name) {
  const clean = trimEnds(name.replace(/[/\\:*?"<>|\u0000-\u001f]+/g, ' '), (c) => c === '.' || /\s/.test(c)).slice(0, 80) || 'Film';
  let candidate = join(root, clean);
  for (let n = 2; existsSync(candidate); n += 1) candidate = join(root, `${clean} ${n}`);
  return candidate;
}

/**
 * Fetch a listed film into `library`, as a folder of its own named after its title. Resolves to that folder; a film
 * that cannot be had whole leaves nothing behind.
 * @param {{ owner: string, name: string, manifest: string | null }} film
 * @param {{ library: string, onProgress?: (p: { phase: 'lookup' | 'download', percent: number | null, bytes: number, total: number | null }) => void,
 *   signal?: AbortSignal, maxBytes?: number, fetch?: typeof fetch }} options
 */
export async function fetchHostedProject(film, { library, onProgress = () => {}, signal, maxBytes = 1100 * 1024 * 1024, fetch: get = fetch }) {
  try { requireOutsideInstallation(library); }
  catch (e) { throw new FetchError(/** @type {Error} */ (e).message, 400); }
  const stopped = () => { if (signal?.aborted) throw new FetchError('Cancelled.', 499, 'cancelled'); };
  onProgress({ phase: 'lookup', percent: null, bytes: 0, total: null });
  let listed;
  try {
    const res = await get(`${service()}/v1/community/films/${film.owner}/${film.name}`, { redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000) });
    if (res.status === 404) throw new FetchError('This film is no longer in the Community.', 404, 'access');
    if (!res.ok) throw new FetchError(`OpenFilm's service answered ${res.status}.`, 502, 'network');
    listed = (await res.json())?.film;
  } catch (e) {
    stopped();
    if (e instanceof FetchError) throw e;
    throw new FetchError('OpenFilm\'s service could not be reached. Check your connection and try again.', 502, 'network');
  }
  /** @type {{ path: string, bytes: number, sha256: string, url: string }[]} */
  const files = Array.isArray(listed?.files) ? listed.files : [];
  const well = files.length > 0 && files.length <= MAX_FILES && files.every((f) => filmPath(f?.path) && Number.isSafeInteger(f.bytes) && f.bytes > 0 && SHA256.test(String(f.sha256)) && /^https?:\/\//.test(String(f.url)))
    && new Set(files.map((f) => f.path.normalize('NFC').toLowerCase())).size === files.length;
  if (!well) throw new FetchError('What OpenFilm\'s service answered is not a film.', 502, 'failed');
  /* a film is a project a person opens: a file of theirs an installed plugin opens (film.html for the edit), not only
     Studio's own state in its hidden folder */
  const opens = projectMarks().filter((mark) => !mark.startsWith('.'));
  if (!files.some((f) => opens.includes(f.path))) throw new FetchError('Nothing in it opens in OpenFilm: it is not an OpenFilm project.', 422, 'not-a-project');
  /* the files the Community's maintainers reviewed, and no others */
  if (film.manifest && manifestOf(files) !== film.manifest) throw new FetchError('This film is not the one the Community lists. It was not opened.', 502, 'failed');
  /* its render is not fetched: the film plays and renders again in the project, and it is up to a gigabyte more to wait for */
  const render = typeof listed.render === 'string' && /^[^/]+\.(mp4|webm|mov|m4v)$/i.test(listed.render) ? listed.render : null;
  if (render) files.splice(files.findIndex((f) => f.path === render) >>> 0, files.some((f) => f.path === render) ? 1 : 0);
  const total = files.reduce((n, f) => n + f.bytes, 0);
  if (total > maxBytes) throw new FetchError(`It is bigger than ${Math.max(1, Math.round(maxBytes / 1024 / 1024))} MB, so it was stopped.`, 413, 'too-big');

  const folder = freeFolder(library, typeof listed.title === 'string' && listed.title.trim() ? listed.title : film.name);
  let got = 0;
  const pending = [...files];
  try {
    await mkdir(folder, { recursive: true });
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
      for (let file = pending.shift(); file; file = pending.shift()) {
        stopped();
        /* a film shared before Studio's folder in a project was `.openfilm` keeps what it holds there in `.film`: put where Studio reads it now */
        const to = join(folder, ...file.path.replace(/^\.film\//, `${PROJECT_DIR}/`).split('/'));
        if (!to.startsWith(folder + sep)) throw new FetchError('What OpenFilm\'s service answered is not a film.', 502, 'failed');
        await mkdir(dirname(to), { recursive: true });
        const res = await get(file.url, { signal: signal ?? null });
        if (!res.ok || !res.body) throw new FetchError(`A file of the film could not be fetched (${res.status}).`, 502, 'network');
        const hash = createHash('sha256');
        let bytes = 0;
        const expected = file;
        await pipeline(Readable.fromWeb(/** @type {import('node:stream/web').ReadableStream<Uint8Array>} */ (res.body)), async function* check(source) {
          for await (const chunk of source) {
            bytes += chunk.length;
            if (bytes > expected.bytes) throw new FetchError('A file of the film is not what the Community lists. It was not opened.', 502, 'failed');
            hash.update(chunk);
            got += chunk.length;
            onProgress({ phase: 'download', percent: Math.min(100, Math.round((got / total) * 100)), bytes: got, total });
            yield chunk;
          }
        }, createWriteStream(to));
        if (bytes !== file.bytes || hash.digest('hex') !== file.sha256) throw new FetchError('A file of the film is not what the Community lists. It was not opened.', 502, 'failed');
      }
    }));
    return folder;
  } catch (e) {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
    if (signal?.aborted) throw new FetchError('Cancelled.', 499, 'cancelled');
    if (e instanceof FetchError) throw e;
    throw new FetchError('The film could not be fetched. Check your connection and try again.', 502, 'network');
  }
}
