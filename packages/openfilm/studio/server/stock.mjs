// @ts-check
/**
 * Free footage, for the Library's page: what the collections and sites that can be looked at first have (`looks` in
 * their plugin's manifest, `look` in its code: providers/contract.mjs). The ones that take no key are asked as they
 * are, nothing to connect first: the person is looking there themselves. One that takes a key is asked once they gave
 * it theirs. Nothing is downloaded by looking; the one thing picked then is, into a project or the person's library,
 * and whose it is and under what goes with it: into the project's record and CREDITS.md as an agent's find does
 * (get.mjs getFound), into the library's catalog, from which a project it is put into later is told.
 *
 *   GET  /api/library/stock             { services: [{ id, name, title, verbs, ready, keysUrl? }] }
 *   GET  /api/library/stock/<id>        ?kind=image|video&q=&page=&lang=  →  { finds, more }
 *   POST /api/library/stock/<id>        { kind, pick, q, name, folder? }  →  { path }   (`?project=`: into that project)
 */
import { createReadStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { noteSource } from './asset-library.mjs';
import { importFile } from './files.mjs';
import { getFound } from './get.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { providerKey } from './keys.mjs';
import { doorFor } from './providers/door.mjs';
import { freshProviders, listProviders, providerSettings, servicesReady, titleOf } from './providers/index.mjs';
import { takesNoKey } from './providers/catalog.mjs';
import { libraryPath } from './saved.mjs';

/** @typedef {import('./providers/contract.mjs').Provider} Provider @typedef {import('./providers/contract.mjs').Find} Find */

/** the best for films first: where several have the same thing to show, theirs comes first */
const ORDER = ['pexels', 'pixabay', 'wikimedia-commons', 'nasa', 'internet-archive'];
const VERB = /** @type {const} */ ({ image: 'image-search', video: 'video-search' });
/** how many a page of one has */
const PAGE = 24;
/** a look is answered from memory for this long: the page's first rows are the same words every time it is opened */
const FRESH_MS = 30 * 60_000;
const MOST_KEPT = 200;
/** @type {Map<string, { at: number, answer: Promise<{ finds: Find[], more: boolean }> }>} */
const looked = new Map();

const canLook = (/** @type {Provider} */ p) => typeof p.look === 'function' && p.verbs.some((v) => v === VERB.image || v === VERB.video);
const place = (/** @type {Provider} */ p) => { const at = ORDER.indexOf(p.id); return at < 0 ? ORDER.length : at; };

async function sources() {
  const settings = await providerSettings();
  return listProviders().filter(canLook).sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name))
    .map((p) => ({ provider: p, ready: takesNoKey(p) || Boolean(providerKey(p, settings)), key: providerKey(p, settings)?.key ?? '' }));
}

const https = (/** @type {unknown} */ v) => { try { const url = new URL(String(v)); return url.protocol === 'https:' || url.hostname === '127.0.0.1' ? url.href : ''; } catch { return ''; } };
const words = (/** @type {unknown} */ v, most = 200) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : '');
const size = (/** @type {unknown} */ v) => (Number(v) > 0 ? Math.round(Number(v)) : null);
/** A find as the page is told it: what a plugin says is only words and https addresses. @param {any} f @returns {Find[]} */
function cleaned(f) {
  const pick = words(f?.pick, 300), thumb = https(f?.thumb), page = https(f?.page);
  if (!pick || !thumb || !page) return [];
  const preview = https(f.preview), license = words(f.license, 300), note = words(f.note, 400);
  return [{ pick, title: words(f.title) || words(f.credit), page, credit: words(f.credit, 300), ...(license ? { license } : {}), ...(note ? { note } : {}), thumb, ...(preview ? { preview } : {}),
    dur: Number(f.dur) > 0 ? Number(f.dur) : null, w: size(f.w), h: size(f.h) }];
}

/** What one of them has for some words. @param {string} id @param {{ kind: 'image' | 'video', q: string, page: number, language: string }} asks */
export async function look(id, asks) {
  const key = JSON.stringify([id, asks.kind, asks.q.toLowerCase(), asks.page, asks.language]);
  const kept = looked.get(key);
  if (kept && Date.now() - kept.at < FRESH_MS) return kept.answer;
  const answer = (async () => {
    const source = (await sources()).find((s) => s.provider.id === id);
    if (!source?.ready || !source.provider.look) throw new HttpError(404, 'There is nothing to look at there.');
    if (!source.provider.verbs.includes(VERB[asks.kind])) return { finds: [], more: false };
    const said = await source.provider.look(VERB[asks.kind], { prompt: asks.q, page: asks.page, n: PAGE, language: asks.language }, {
      door: doorFor(source.provider, source.key), root: '', signal: AbortSignal.timeout(80_000), say: () => {}, read: () => Promise.reject(new Error('nothing is read')),
    }).catch((e) => { throw new HttpError(502, e instanceof Error ? e.message : String(e)); });
    return { finds: (Array.isArray(said?.finds) ? said.finds : []).flatMap(cleaned), more: said?.more === true };
  })();
  looked.delete(key);
  looked.set(key, { at: Date.now(), answer });
  for (const old of looked.keys()) { if (looked.size <= MOST_KEPT) break; looked.delete(old); }
  /* one that failed is asked again the next time */
  answer.catch(() => { if (looked.get(key)?.answer === answer) looked.delete(key); });
  return answer;
}

/** A file's name out of a thing's title: what every disk takes, short. */
const nameFor = (/** @type {string} */ title) => title.normalize('NFC').replace(/[^\p{L}\p{M}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim();

/**
 * The one picked, got: into a project (its assets, named as an agent's find is), or into a folder of the library.
 * @param {string} id @param {{ kind: 'image' | 'video', pick: string, q: string, name: string, folder?: string }} asks
 * @param {{ project?: string, library: () => Promise<string>, made?: (root: string) => void, signal: AbortSignal }} to
 */
export async function getStock(id, { kind, pick, q, name, folder = '' }, { project, library, made, signal }) {
  const source = (await sources()).find((s) => s.provider.id === id);
  if (!source?.ready) throw new HttpError(404, 'There is nothing to get there.');
  const title = nameFor(name) || nameFor(q) || kind;
  const args = { prompt: q || title, out: title.replace(/ /g, '-'), n: 1, pick };
  const land = (/** @type {string} */ root) => getFound(root, source.provider, VERB[kind], args, { ...(project && made ? { made } : {}), signal })
    .catch((e) => { throw e instanceof HttpError || signal.aborted ? e : new HttpError(502, e instanceof Error ? e.message : String(e)); });
  if (project) { const [file] = (await land(project)).files; return { path: file }; }
  const aside = await mkdtemp(join(tmpdir(), 'openfilm-stock-'));
  try {
    const { files: [file], index } = await land(aside);
    const root = await library();
    const landed = await importFile(root, [folder, `${title}${extname(file)}`].filter(Boolean).join('/'), createReadStream(join(aside, file)));
    const path = libraryPath(landed.path);
    const from = /** @type {any} */ (index?.[0])?.from ?? {};
    await noteSource(path, { credit: words(from.credit, 300), ...(from.license ? { license: words(from.license, 300) } : {}), ...(https(from.sourceUrl) ? { page: https(from.sourceUrl) } : {}), by: source.provider.name });
    return { path };
  } finally { await rm(aside, { recursive: true, force: true }); }
}

/**
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts after /api/library/stock @param {URL} url
 * @param {{ project?: string, library: () => Promise<string>, folderOf: (folder: unknown) => string, made?: (root: string) => void }} with_
 */
export async function stockRoute(req, res, parts, url, { project, library, folderOf, made }) {
  await servicesReady();
  if (!parts.length && req.method === 'GET') {
    await freshProviders({ here: true });
    return json(res, 200, { services: (await sources()).map(({ provider: p, ready }) => ({ id: p.id, name: p.name, title: titleOf(p) ?? { en: p.name }, verbs: p.verbs.filter((v) => v === VERB.image || v === VERB.video), ready, ...(p.keysUrl ? { keysUrl: p.keysUrl } : {}) })) });
  }
  const id = parts[0] ?? '';
  if (parts.length !== 1) throw new HttpError(404, 'no such API');
  if (req.method === 'GET') {
    const q = words(url.searchParams.get('q'), 120);
    if (!q) throw new HttpError(400, 'What to look for, please.');
    return json(res, 200, await look(id, { kind: url.searchParams.get('kind') === 'video' ? 'video' : 'image', q, page: Math.max(1, Math.min(40, Math.round(Number(url.searchParams.get('page')) || 1))), language: words(url.searchParams.get('lang'), 10) || 'en' }));
  }
  if (req.method === 'POST') {
    const body = /** @type {{ kind?: unknown, pick?: unknown, q?: unknown, name?: unknown, folder?: unknown }} */ (await readJson(req) ?? {});
    const pick = words(body.pick, 300);
    if (!pick) throw new HttpError(400, 'Which one, please.');
    /* the page gone, or it was let go of: the download stops */
    const stop = new AbortController();
    res.once('close', () => { if (!res.writableEnded) stop.abort(); });
    try {
      return json(res, 200, await getStock(id, { kind: body.kind === 'video' ? 'video' : 'image', pick, q: words(body.q, 120), name: words(body.name), folder: folderOf(body.folder ?? '') },
        { ...(project ? { project } : {}), library, ...(made ? { made } : {}), signal: stop.signal }));
    } catch (e) { if (stop.signal.aborted) return undefined; throw e; }
  }
  throw new HttpError(404, 'no such API');
}
