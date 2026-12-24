// @ts-check
/**
 * Whether a film opens for anyone who makes it their own as it does here: the floor of sharing one (River,
 * 2026-12-14: what anyone shares must open for whoever makes it their own; that is the line that always holds).
 *
 * What a film is made of is read from its files (closure.mjs), and a page can build a file's name as it runs, in ways
 * no reading sees (`'art/' + f + '.png'` in a helper, a name from a list): shared without that file, the page could
 * not open for the person who made the film their own, and their timeline was empty. So each page clip of film.html is
 * opened as the film plays it, in the browser its pictures are drawn in, and drawn at moments through what the film
 * plays of it (pageframes.mjs pageLoads): every file of the project it loads then goes with the film's edit
 * (community-film.mjs filmParts), a file it asks for that is not there stops the share, and what it loads from other
 * sites is said by name (web-libraries.mjs), for whoever makes it their own to know what it needs the network for.
 *
 * A film can also reach out of its folder: a timeline, a cover or a compound clip's film is a project of its own in the
 * project around it (its plugins' `parts`), served within it, so `../../assets/a.wav` from it plays the outer project's
 * file. Shared as a film, only its own folder goes, and one who made it their own would not have that file: whatever
 * the film or a page of it reaches out of its folder stops the share too (`outside`), named as it is written.
 *
 * Kept in the project (LOADS_FILE) with the files it was learnt from, as a page's frames are: learnt again once one of
 * them changes. It is begun as Publish opens and runs while the person writes, so sharing seldom waits on it.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { FILM_FILE, kindOf, readFilmFile } from '../lib/film-doc.mjs';
import { clipFile } from './closure.mjs';
import { PageFactsError, pageLoads } from './pageframes.mjs';
import { networkOf } from './web-libraries.mjs';
import { writeAtomic } from 'openfilm/kernel/server/atomic';
import { inProject } from 'openfilm/kernel/server/files';
import { TOOL_DIR } from 'openfilm/kernel/server/projects';

/** Where what a film was seen to load is kept in its project. */
export const LOADS_FILE = `${TOOL_DIR}/cache/film-loads.json`;

/** @typedef {{ host: string, name?: string, version?: string }} WebLibrary */
/**
 * What a film was seen to load: `files`, the project's files its pages loaded; `missing`, files the film or a page of it
 * asks for that are not there (`page`, which; film.html for a clip's own file); `outside`, what the film or a page of it
 * reaches out of its folder (`file` as a path from the page's folder: `../../assets/a.wav`); `failed`, pages that could
 * not be opened or drawn, and why; `network`, what it loads from other sites; `partial`, pages drawn at fewer moments
 * than asked for the time they took.
 * @typedef {{ files: string[], missing: { page: string, file: string }[], outside: { page: string, file: string }[],
 *   failed: { page: string, error: string }[], network: WebLibrary[], partial: string[] }} FilmLoads
 */

/** @type {FilmLoads} */
const NOTHING = { files: [], missing: [], outside: [], failed: [], network: [], partial: [] };

/**
 * A clip's src (as film-doc reads it) that leads out of the film's folder, as it is written (`../../assets/a.wav`);
 * null for one in it, or another site's. @param {unknown} src
 */
export function srcOutside(src) {
  if (typeof src !== 'string' || src.includes('\\') || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) return null;
  const path = posix.normalize(src.replace(/^\/+/, ''));
  return path === '..' || path.startsWith('../') ? src : null;
}

/** What `files` (project relative) are now: each one's change time and size (a file gone says so), as one text. */
async function stampOf(/** @type {string} */ root, /** @type {string[]} */ files) {
  const parts = await Promise.all([...new Set(files)].sort().map((f) => stat(join(root, f)).then((s) => `${f}:${s.mtimeMs}:${s.size}`, () => `${f}:-`)));
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 24);
}

/**
 * What a project kept of what its film was seen to load, while every file it was learnt from is as it was (null:
 * none kept, or one of them changed). @param {string} root @returns {Promise<FilmLoads | null>}
 */
async function readKept(root) {
  const kept = await readFile(join(root, LOADS_FILE), 'utf8').then((t) => JSON.parse(t), () => null);
  if (!kept || !Array.isArray(kept.deps) || !kept.deps.every((/** @type {unknown} */ f) => typeof f === 'string') || !kept.loads) return null;
  /* learnt before what reaches out of the folder was looked for: learnt again */
  if (!Array.isArray(kept.loads.outside)) return null;
  return kept.stamp === await stampOf(root, kept.deps) ? /** @type {FilmLoads} */ ({ ...NOTHING, ...kept.loads }) : null;
}

/**
 * The project's files its film was last seen to load (keptLoads), whether or not they changed since: what filmParts
 * shares with the film's edit. Only files that are there, in the project, outside Studio's folder.
 * @param {string} root @returns {Promise<string[]>}
 */
export async function keptLoads(root) {
  const kept = await readFile(join(root, LOADS_FILE), 'utf8').then((t) => JSON.parse(t), () => null);
  const files = Array.isArray(kept?.loads?.files) ? kept.loads.files : [];
  return files.filter((/** @type {unknown} */ f) => typeof f === 'string' && !f.startsWith('.') && inProject(root, f) && existsSync(join(root, f)));
}

/** @type {Map<string, Promise<FilmLoads>>} checks at work, by project */
const atWork = new Map();
/** @type {Map<string, FilmLoads>} the last check of each project here, as it ended */
const ended = new Map();

/**
 * Where a check of a project stands: `checking`, at work; else what it found when it ended (`problem` when the film
 * would not open made one's own); null when none was begun here.
 * @param {string} root
 * @returns {{ state: 'checking' } | ({ state: 'done' } & FilmLoads) | null}
 */
export function remixCheckState(root) {
  if (atWork.has(root)) return { state: 'checking' };
  const done = ended.get(root);
  return done ? { state: 'done', ...done } : null;
}

/**
 * What a film loads as it plays, as anyone who makes it their own will open it: what was kept, while it holds; else
 * each page clip of film.html drawn through what the film plays of it (pageLoads), and kept. One check of a project at
 * a time: asked again meanwhile, the one at work answers.
 * @param {string} root the project's folder @param {string} base where its files are served (its film-origin URL)
 * @returns {Promise<FilmLoads>}
 */
export function checkFilm(root, base) {
  const running = atWork.get(root);
  if (running) return running;
  const work = (async () => {
    const kept = await readKept(root);
    if (kept) return kept;
    const text = await readFile(join(root, FILM_FILE), 'utf8').catch(() => null);
    if (text == null) return NOTHING;
    const read = readFilmFile(text);
    if (!read.value) return { ...NOTHING, failed: [{ page: FILM_FILE, error: read.problems[0] ?? 'film.html cannot be read.' }] };
    /** @type {FilmLoads['missing']} */
    const missing = [];
    /** @type {FilmLoads['outside']} */
    const outside = [];
    /** @type {Map<string, { rel: string, size: { w: number, h: number } | null, spans: [number, number | null][] }>} */
    const pages = new Map();
    const there = (/** @type {string} */ rel) => Boolean(inProject(root, rel)) && existsSync(join(root, rel));
    for (const track of /** @type {{ captions?: { src?: unknown }, clips?: Record<string, any>[] }[]} */ (read.value.tracks ?? [])) {
      const away = srcOutside(track.captions?.src);
      if (away) outside.push({ page: FILM_FILE, file: away });
      const captions = typeof track.captions?.src === 'string' ? clipFile(track.captions.src) : null;
      if (captions && !there(captions)) missing.push({ page: FILM_FILE, file: captions });
      for (const clip of track.clips ?? []) {
        const out = srcOutside(clip?.src);
        if (out) { outside.push({ page: FILM_FILE, file: out }); continue; }
        const rel = typeof clip?.src === 'string' && !clip.src.includes('\\') ? clipFile(clip.src) : null;
        if (!rel) continue;
        if (!there(rel)) { missing.push({ page: FILM_FILE, file: rel }); continue; }
        if (kindOf(clip) !== 'page') continue;
        const size = clip.size?.w > 0 && clip.size?.h > 0 ? { w: Number(clip.size.w), h: Number(clip.size.h) } : null;
        const key = `${rel}\0${size ? `${size.w}x${size.h}` : ''}`;
        const page = pages.get(key) ?? { rel, size, spans: [] };
        const time = Array.isArray(clip.time) ? clip.time : [];
        page.spans.push([Number(time[0]) || 0, typeof time[1] === 'number' ? time[1] : null]);
        pages.set(key, page);
      }
    }
    /** @type {Set<string>} */ const files = new Set();
    /** @type {Set<string>} */ const external = new Set();
    /** @type {FilmLoads['failed']} */ const failed = [];
    /** @type {string[]} */ const partial = [];
    await Promise.all([...pages.values()].map(async ({ rel, size, spans }) => {
      try {
        const seen = await pageLoads(root, base, rel, spans, size);
        for (const f of seen.loaded) files.add(f);
        for (const f of seen.missing) missing.push({ page: rel, file: f });
        for (const f of seen.outside) outside.push({ page: rel, file: f });
        for (const a of seen.external) external.add(a);
        if (seen.partial) partial.push(rel);
      } catch (e) {
        /* a page that did not open for a file not there: that file is what is missing */
        const lacks = e instanceof PageFactsError ? /** @type {string[]} */ (/** @type {any} */ (e).missing ?? []) : [];
        if (lacks.length) for (const f of lacks) missing.push({ page: rel, file: f });
        else failed.push({ page: rel, error: String(/** @type {Error} */ (e)?.message ?? e) });
      }
    }));
    const once = (/** @type {{ page: string, file: string }[]} */ list) => [...new Map(list.map((m) => [`${m.page}\0${m.file}`, m])).values()];
    const unique = once(missing);
    /** @type {FilmLoads} */
    const loads = { files: [...files].filter((f) => there(f)).sort(), missing: unique, outside: once(outside), failed, network: networkOf(external), partial: partial.sort() };
    /* kept with what it was learnt from: film.html, its pages, what they loaded, and what they missed (put there, it is
       learnt again). A page that failed for another reason (the network, a page too slow) is not kept: asked again */
    if (!failed.length && existsSync(root)) {
      const deps = [FILM_FILE, ...[...pages.values()].map((p) => p.rel), ...loads.files, ...unique.map((m) => m.file)];
      await mkdir(dirname(join(root, LOADS_FILE)), { recursive: true }).catch(() => {});
      await writeAtomic(join(root, LOADS_FILE), JSON.stringify({ stamp: await stampOf(root, deps), deps: [...new Set(deps)].sort(), loads })).catch(() => {});
    }
    return loads;
  })();
  atWork.set(root, work);
  work.then((loads) => { ended.set(root, loads); }, () => {}).finally(() => atWork.delete(root));
  return work;
}

/**
 * Why a film would not open for one who makes it their own (checkFilm), as a refusal's words, its code and the file or
 * page it names; null when nothing stands in the way. @param {FilmLoads} loads
 */
export function remixProblem(loads) {
  const away = loads.outside?.[0];
  if (away) return { code: 'remix-outside', item: away.file, detail: away.page, message: `${away.page === FILM_FILE ? 'The film' : away.page} asks for ${away.file}, which is out of the film's folder. Copy it into the folder and use the copy, or take it out of the film, then share it.` };
  const lack = loads.missing[0];
  if (lack) return { code: 'remix-missing', item: lack.file, detail: lack.page, message: `${lack.page === FILM_FILE ? 'The film' : lack.page} asks for ${lack.file}, which is not in the project. Put it back, or take it out of the film, then share it.` };
  const fail = loads.failed[0];
  if (fail) return { code: 'remix-page', item: fail.page, detail: fail.error, message: `${fail.page} could not be opened as the film plays it: ${fail.error}` };
  return null;
}
