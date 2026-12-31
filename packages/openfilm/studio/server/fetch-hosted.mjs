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
 *
 * Asked over Studio's one kept connection to the service (service-fetch.mjs serviceFetch: its listing and its files,
 * on the service's own address), not a new one each time: through a proxy a new connection cost 1–1.5 s before the
 * first byte, and a film's page waited about 10 s for its 说明 (2026-12-11).
 */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { requireOutsideInstallation } from '../../src/locations.mjs';
import { PROJECT_DIR, namesPath, projectMarks, projectShares } from '../../src/project-folder.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { FetchError } from './fetch-error.mjs';
import { steersAgents } from './agent-files.mjs';
import { serviceFetch } from './service-fetch.mjs';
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
const destination = (/** @type {string} */ path) => path.replace(/^\.film\//, `${PROJECT_DIR}/`);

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
  return !parts.some((part) => /^(?:\.git|node_modules)$/i.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) || Buffer.byteLength(part) > 255);
}

/**
 * Whether a file of a film is one this OpenFilm takes: of Studio's folder, only what an installed plugin shares
 * (projectShares; a film shared before it was `.openfilm` has it in `.film`). One it does not take is left out, not the
 * film: a later OpenFilm may share more of that folder (the film's markers), and a film shared from it still opens here.
 * Nor is anything taken that tells an agent what to do or run (agent-files.mjs).
 */
function takes(/** @type {string} */ path) {
  if (steersAgents(path)) return false;
  const top = path.slice(0, path.indexOf('/') + 1);
  if (top !== `${PROJECT_DIR}/` && top !== '.film/') return !/^\.(?:open)?film(?:\/|$)/i.test(path);
  const kept = path.replace(/^\.film\//, `${PROJECT_DIR}/`);
  return projectShares().some((pattern) => namesPath(pattern, kept));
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

/* what the service listed of a film, kept a few minutes (its addresses are good for an hour): its README's pictures
   are fetched one by one as its page shows them, each without asking again */
const LISTED_FOR = 10 * 60 * 1000;
/** @type {Map<string, { at: number, read: Promise<{ listed: any, files: { path: string, bytes: number, sha256: string, url: string }[], render: { path: string, bytes: number, sha256: string, url: string } | null }> }>} */
const listings = new Map();

/**
 * What the service lists of a film, checked as fetchHostedProject checks it: its files but its render, each with its
 * size, SHA-256 and the address to fetch it from, and its render apart.
 * @param {{ owner: string, name: string, manifest: string | null }} film
 * @param {{ signal?: AbortSignal, fetch?: typeof fetch }} [options]
 */
async function listHosted(film, { signal, fetch: get = serviceFetch } = {}) {
  const stopped = () => { if (signal?.aborted) throw new FetchError('Cancelled.', 499, 'cancelled'); };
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
  let files = Array.isArray(listed?.files) ? listed.files : [];
  const well = files.length > 0 && files.length <= MAX_FILES && files.every((f) => filmPath(f?.path) && Number.isSafeInteger(f.bytes) && f.bytes > 0 && SHA256.test(String(f.sha256)) && /^https?:\/\//.test(String(f.url)))
    && new Set(files.map((f) => f.path.normalize('NFC').toLowerCase())).size === files.length;
  if (!well) throw new FetchError('What OpenFilm\'s service answered is not a film.', 502, 'failed');
  /* a film is a project a person opens: a file of theirs an installed plugin opens (film.html for the edit), not only
     Studio's own state in its hidden folder */
  const opens = projectMarks().filter((mark) => !mark.startsWith('.'));
  if (!files.some((f) => opens.includes(f.path))) throw new FetchError('Nothing in it opens in OpenFilm: it is not an OpenFilm project.', 422, 'not-a-project');
  /* the files the Community's maintainers reviewed, and no others */
  if (film.manifest && manifestOf(files) !== film.manifest) throw new FetchError('This film is not the one the Community lists. It was not opened.', 502, 'failed');
  /* what the digest covers is the whole list; what is fetched, the files this OpenFilm takes */
  files = files.filter((f) => takes(f.path));
  const destinations = files.map((f) => destination(f.path).normalize('NFC').toLowerCase());
  const unique = new Set(destinations);
  if (unique.size !== files.length || destinations.some((path) => path.split('/').some((_, i, parts) => i > 0 && unique.has(parts.slice(0, i).join('/'))))) {
    throw new FetchError('This film has conflicting file names.', 422, 'not-a-project');
  }
  /* its render is not fetched: the film plays and renders again in the project, and it is up to a gigabyte more to wait
     for (unless the film plays that file itself: fetchHostedProject) */
  const named = typeof listed.render === 'string' && /^[^/]+\.(mp4|webm|mov|m4v)$/i.test(listed.render) ? listed.render : null;
  const at = named ? files.findIndex((f) => f.path === named) : -1;
  const render = at >= 0 ? files.splice(at, 1)[0] : null;
  return { listed, files, render };
}

/** listHosted, its answer kept a few minutes (only as the service answers it: a `fetch` of one's own asks each time) */
function listHostedKept(/** @type {{ owner: string, name: string, manifest: string | null }} */ film, /** @type {{ signal?: AbortSignal, fetch?: typeof fetch }} */ options = {}) {
  if (options.fetch && options.fetch !== serviceFetch && options.fetch !== fetch) return listHosted(film, options);
  const key = `${film.owner}/${film.name}#${film.manifest ?? ''}`;
  const kept = listings.get(key);
  if (kept && Date.now() - kept.at < LISTED_FOR) return kept.read;
  const read = listHosted(film, { ...options, signal: undefined });
  listings.set(key, { at: Date.now(), read });
  read.catch(() => { if (listings.get(key)?.read === read) listings.delete(key); });
  return read;
}

/**
 * One listed file fetched to `to`, checked against its size and SHA-256 as it comes; `onBytes`, told of each piece.
 * @param {typeof fetch} get @param {{ path: string, bytes: number, sha256: string, url: string }} file @param {string} to
 * @param {AbortSignal | undefined} signal @param {(n: number) => void} onBytes
 */
async function fetchListed(get, file, to, signal, onBytes) {
  const res = await get(file.url, { signal: signal ?? null });
  if (!res.ok || !res.body) {
    await res.body?.cancel().catch(() => {});
    if (res.status === 408 || res.status === 429 || res.status >= 500) throw new Error('Temporary download failure.');
    throw new FetchError(`A file of the film could not be fetched (${res.status}).`, 502, 'network');
  }
  const hash = createHash('sha256');
  let bytes = 0;
  await pipeline(Readable.fromWeb(/** @type {import('node:stream/web').ReadableStream<Uint8Array>} */ (res.body)), async function* check(source) {
    for await (const chunk of source) {
      bytes += chunk.length;
      if (bytes > file.bytes) throw new FetchError('A file of the film is not what the Community lists. It was not opened.', 502, 'failed');
      hash.update(chunk);
      onBytes(chunk.length);
      yield chunk;
    }
  }, createWriteStream(to), { signal });
  if (bytes !== file.bytes || hash.digest('hex') !== file.sha256) throw new FetchError('A file of the film is not what the Community lists. It was not opened.', 502, 'failed');
}

/** A listed film at most, fetched whole: its files (4 GiB in the Community) and its render (4 GiB) when the film plays
 * it, with room to spare. */
const FILM_MOST = (4096 + 4096 + 76) * 1024 * 1024;

/**
 * Fetch a listed film into `library`, as a folder of its own named after its title. Resolves to that folder; a film
 * that cannot be had whole leaves nothing behind. `only`: just the files whose paths it takes (a film's page reads its
 * README, not the whole project), as checked as all of them.
 * @param {{ owner: string, name: string, manifest: string | null }} film
 * @param {{ library: string, onProgress?: (p: { phase: 'lookup' | 'download' | 'verify', percent: number | null, bytes: number, total: number | null }) => void,
 *   signal?: AbortSignal, maxBytes?: number, fetch?: typeof fetch, only?: (file: { path: string, bytes: number }) => boolean,
 *   videoOnly?: boolean, preview?: (folder: string, check: (base: string) => Promise<void>) => Promise<void> }} options
 */
export async function fetchHostedProject(film, { library, onProgress = () => {}, signal, maxBytes = FILM_MOST, fetch: get = serviceFetch, only, videoOnly = false, preview }) {
  try { requireOutsideInstallation(library); }
  catch (e) { throw new FetchError(/** @type {Error} */ (e).message, 400); }
  const control = new AbortController();
  const active = signal ? AbortSignal.any([signal, control.signal]) : control.signal;
  const stopped = () => { if (active.aborted) throw new FetchError('Cancelled.', 499, 'cancelled'); };
  onProgress({ phase: 'lookup', percent: null, bytes: 0, total: null });
  const { listed, files: all, render } = await listHosted(film, { signal, fetch: get });
  // A stale card may predate a server-side quarantine. Reading its article and watching it remain available.
  if (!only && !videoOnly && listed.remixable === false) {
    throw new FetchError(film.name, 422, render ? 'remix-video' : 'remix-incomplete');
  }
  const title = typeof listed.title === 'string' && listed.title.trim() ? listed.title : film.name;
  const opens = projectMarks().filter((mark) => !mark.startsWith('.'));
  const pending = only ? all.filter(only) : videoOnly ? [] : all.filter((f) => !opens.includes(f.path));
  const first = only || videoOnly ? [] : all.filter((f) => opens.includes(f.path));
  let total = [...first, ...pending].reduce((n, f) => n + f.bytes, 0);
  const checkSize = () => {
    if (total > maxBytes) throw new FetchError(`It is bigger than ${Math.max(1, Math.round(maxBytes / 1024 / 1024))} MB, so it was stopped.`, 413, 'too-big');
  };
  checkSize();
  stopped();
  await mkdir(library, { recursive: true });
  const folder = await mkdtemp(join(library, '.fetching-'));
  let got = 0;
  /** @param {typeof all[number]} file @param {string} [path] */
  const fetchOne = async (file, path = destination(file.path)) => {
    stopped();
    const to = join(folder, ...path.split('/'));
    if (!to.startsWith(folder + sep)) throw new FetchError('Invalid file path.', 502, 'failed');
    await mkdir(dirname(to), { recursive: true });
    for (let attempt = 0; ; attempt++) {
      let received = 0;
      const idle = new AbortController();
      const timer = setTimeout(() => idle.abort(), 120_000);
      try {
        await fetchListed(get, file, to, AbortSignal.any([active, idle.signal]), (n) => {
          timer.refresh();
          received += n;
          got += n;
          onProgress({ phase: 'download', percent: Math.min(99, Math.floor(got / total * 100)), bytes: got, total });
        });
        return;
      } catch (e) {
        got -= received;
        if (active.aborted || e instanceof FetchError || /** @type {NodeJS.ErrnoException} */ (e).code === 'ENOSPC' || attempt >= 2) throw e;
        await delay(400 * (attempt + 1), undefined, { signal: active });
      } finally { clearTimeout(timer); }
    }
  };
  try {
    // Resolve the edit against the reviewed manifest before downloading large files.
    for (const file of first) await fetchOne(file);
    const paths = all.map((f) => destination(f.path));
    if (render) paths.push(render.path);
    const incomplete = (/** @type {string} */ issue) => new FetchError(issue, 422, render && !videoOnly ? 'remix-video' : 'remix-incomplete');
    const { fromPlugins } = await import('./plugin-hooks.mjs');
    /** @type {{ issue?: string, video?: string, useRender?: boolean, finish?: () => Promise<string | null> } | null} */
    let plan = null;
    if (!only) {
      for (const { value } of await fromPlugins('prepareRemix')) {
        if (typeof value !== 'function') continue;
        plan = await value(folder, { paths, render: render?.path ?? null, videoOnly });
        if (plan) break;
      }
      if (!plan || (videoOnly && !plan.video)) throw new FetchError('No editor for this project.', 422, 'not-a-project');
      if (plan.issue) throw incomplete(plan.issue);
      if (render && (plan.useRender || plan.video)) {
        total += render.bytes;
        checkSize();
        pending.push(render);
      }
    }
    // Drain the other writers before removing a failed download.
    const workers = Array.from({ length: Math.min(only ? 8 : 3, pending.length) }, async () => {
      for (let file = pending.shift(); file; file = pending.shift()) await fetchOne(file, file === render ? plan?.video : undefined);
    });
    try { await Promise.all(workers); }
    catch (e) { control.abort(); await Promise.allSettled(workers); throw e; }
    stopped();
    if (plan?.finish) {
      const issue = await plan.finish();
      if (issue) throw incomplete(issue);
    }
    if (!only && !videoOnly && preview) {
      onProgress({ phase: 'verify', percent: null, bytes: got, total });
      await preview(folder, async (base) => {
        for (const { value } of await fromPlugins('verifyRemix')) {
          if (typeof value !== 'function') continue;
          const issue = await value(folder, base, active);
          if (issue) throw incomplete(issue);
        }
      });
    }
    stopped();
    let to;
    for (let attempt = 0; ; attempt++) {
      stopped();
      to = freeFolder(library, title);
      try { await rename(folder, to); break; }
      catch (e) {
        if (attempt >= 5 || !['EEXIST', 'ENOTEMPTY'].includes(/** @type {NodeJS.ErrnoException} */ (e).code ?? '')) throw e;
      }
    }
    onProgress({ phase: 'download', percent: 100, bytes: got, total });
    return to;
  } catch (e) {
    await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    if (signal?.aborted) throw new FetchError('Cancelled.', 499, 'cancelled');
    if (e instanceof FetchError) throw e;
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOSPC') throw new FetchError('The disk is full.', 507, 'disk-full');
    throw new FetchError('The film could not be fetched. Check your connection and try again.', 502, 'network');
  }
}

/**
 * One file of a listed film (by its path in the film) fetched into `folder` at that path, checked as fetchHostedProject
 * checks each: a picture its README shows, fetched as its page shows it rather than with the whole project. Resolves
 * to where it is; one the film does not list, or bigger than `maxBytes`, is refused (404, 413).
 * @param {{ owner: string, name: string, manifest: string | null }} film @param {string} path @param {string} folder
 * @param {{ signal?: AbortSignal, fetch?: typeof fetch, maxBytes?: number }} [options]
 */
export async function fetchHostedFile(film, path, folder, { signal, fetch: get = serviceFetch, maxBytes = 64 * 1024 * 1024 } = {}) {
  const { files } = await listHostedKept(film, { signal, fetch: get });
  const file = files.find((f) => f.path === path);
  if (!file) throw new FetchError('The film has no such file.', 404, 'access');
  if (file.bytes > maxBytes) throw new FetchError(`It is bigger than ${Math.max(1, Math.round(maxBytes / 1024 / 1024))} MB.`, 413, 'too-big');
  const to = join(folder, ...file.path.replace(/^\.film\//, `${PROJECT_DIR}/`).split('/'));
  if (!to.startsWith(folder + sep)) throw new FetchError('The film has no such file.', 404, 'access');
  await mkdir(dirname(to), { recursive: true });
  /* written beside it and put in place whole, so a half-fetched file is never read */
  const part = `${to}.part-${process.pid}-${Math.random().toString(36).slice(2)}`;
  try {
    await fetchListed(get, file, part, signal, () => {});
    await rename(part, to);
    return to;
  } catch (e) {
    await rm(part, { force: true }).catch(() => {});
    if (signal?.aborted) throw new FetchError('Cancelled.', 499, 'cancelled');
    if (e instanceof FetchError) throw e;
    throw new FetchError('The file could not be fetched. Check your connection and try again.', 502, 'network');
  }
}
