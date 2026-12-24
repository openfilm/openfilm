// @ts-check
/**
 * What the film library adds to Saved (studio/server/saved.mjs): a clip of the film saved with every file it needs, as
 * the film has it (its place, its look, the changes made in its page, the properties it offers; no time, no id), clips
 * saved together as they are laid out, and the film's @keyframes they play kept with them; taken into a film, those
 * get names free there; a clip of another project brought in with what it loads. What a clip needs is read as the film
 * would read it (closure.mjs), from a film holding that clip alone.
 */
import { posix, join } from 'node:path';
import { animationsOf, withAnimations } from '../lib/clip-motion.mjs';
import { FILM_FILE, filmHtml, isAudioRepair, mapClipSources } from '../lib/film-doc.mjs';
import { clipKind } from 'openfilm/kernel/media-kind';
import { STUDIO_STATE, filmClosure, folderView } from './closure.mjs';
import { compoundFolder, playedBy, srcOutOf } from './compound.mjs';
import { readProjectFilm } from './film.mjs';
import { readPartFilm } from './parts.mjs';
import { cleanName } from 'openfilm/kernel/server/files';
import { LIBRARY, SavedError, bundleSizes, copyIn, keepBundle, libraryRel, placeName } from 'openfilm/kernel/server/saved';

/** @typedef {import('openfilm/kernel/server/saved').SaveOptions} SaveOptions */

/**
 * The files a clip needs in project `root`: its own and what it loads, read as the film would (closure.mjs) from a film
 * holding that clip alone; a page beside it only when it is named (another clip's page beside it is not its).
 * @param {string} root @param {Record<string, unknown> & { src: string }} clip
 */
export async function clipFiles(root, clip) {
  const folder = folderView(root);
  const film = filmHtml({ tracks: [{ clips: [{ ...clip, id: 'saved' }] }] });
  const held = await filmClosure({
    ...folder,
    size: (path) => (path === FILM_FILE ? Promise.resolve(Buffer.byteLength(film)) : folder.size(path)),
    text: (path) => (path === FILM_FILE ? Promise.resolve(film) : folder.text(path)),
  });
  const files = [...held.keys()].filter((path) => path !== FILM_FILE && !STUDIO_STATE.includes(path));
  /* a version of a project keeps every page beside a page, in case one loads it; a saved clip needs only the pages it
     names */
  const texts = new Map();
  for (const path of files) if (/\.(html?|css|m?js|json|svg)$/i.test(path)) texts.set(path, await folder.text(path) ?? '');
  const named = (/** @type {string} */ page) => [...texts].some(([path, text]) => path !== page && text.includes(posix.basename(page)));
  return files.filter((path) => !/\.html?$/i.test(path) || path === clip.src || named(path));
}

/** The film's @keyframes the clips play, by name; nothing when they play none. */
function keptKeyframes(/** @type {any} */ value, /** @type {any[]} */ clips) {
  /** @type {Record<string, string>} */
  const kept = {};
  for (const clip of clips) for (const name of playedBy(clip)) if (typeof value?.keyframes?.[name] === 'string') kept[name] = value.keyframes[name];
  return Object.keys(kept).length ? { keyframes: kept } : {};
}

/**
 * A bundle's @keyframes as a film takes them, and its clips playing them: a name the film has for other keyframes gets
 * another (`pop-2`), so what the film's own clips play stays as it is.
 */
export function fittedKeyframes(/** @type {Record<string, string>} */ keyframes, /** @type {Record<string, string> | undefined} */ film) {
  /** @type {Record<string, string>} */
  const set = {};
  /** @type {Map<string, string>} */
  const renamed = new Map();
  for (const [name, body] of Object.entries(keyframes)) {
    /* a clip's own motion (`<id>--scale`) keeps its shape, `<id>-2--scale`, so it is still read as a clip's own */
    const own = /^(.+)(--(?:translate|scale|rotate|opacity))$/.exec(name);
    let free = name;
    for (let n = 2; film?.[free] != null && film[free] !== body; n++) free = own ? `${own[1]}-${n}${own[2]}` : `${name}-${n}`;
    set[free] = body;
    if (free !== name) renamed.set(name, free);
  }
  /* only the name each `animation` entry plays changes: a property or a url that reads the same is left alone */
  const named = (/** @type {any} */ clip) => {
    if (!renamed.size || typeof clip.style !== 'string') return clip;
    const entries = animationsOf(clip.style);
    if (!entries.some((e) => renamed.has(e.split(/\s+/)[0]))) return clip;
    return { ...clip, style: withAnimations(clip.style, entries.map((e) => {
      const [name, ...rest] = e.split(/\s+/);
      return renamed.has(name) ? [renamed.get(name), ...rest].join(' ') : e;
    })) };
  };
  return { keyframes: set, named };
}

/**
 * Saves the clip `clipId` of the project at `root` into the library (`o.into`, a `saved/` path; its top by default): the
 * clip as the film has it, without its place in time or its id (it gets a new one where it is put), and every file it
 * needs. A link to clips left behind is not kept. Returns its path.
 * @param {string} root @param {string} clipId @param {SaveOptions} [o]
 */
export async function saveClip(root, clipId, o = {}) {
  const { value } = await readProjectFilm(root);
  const found = value?.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
  if (!found) throw new SavedError('That clip is not in the film any more.', 404);
  const clip = /** @type {Record<string, unknown> & { src: string, attrs?: Record<string, string> }} */ (structuredClone(found));
  delete clip.at;
  delete clip.id;
  if (clip.attrs) {
    delete clip.attrs['data-link'];
    if (!Object.keys(clip.attrs).length) delete clip.attrs;
  }
  const files = await clipFiles(root, clip);
  if (!files.includes(clip.src)) throw new SavedError('That clip’s file is not in the project.', 409);
  const name = o.name?.trim() || clip.src.split('/').pop()?.replace(/\.[^.]+$/, '') || clipId;
  return keepBundle(root, files, { kind: 'clip', clip, ...keptKeyframes(value, [clip]), ...bundleSizes(o) }, name, libraryRel(o.into ?? LIBRARY), o.poster ? () => /** @type {NonNullable<typeof o.poster>} */ (o.poster)(clip) : null);
}

/**
 * Saves the clips `clipIds` of the project at `root` together, as they are laid out: each one's track counted from the
 * top one among them, its time from the first of them. Links among them are kept (they are made anew where they go),
 * links to clips left out are not. The picture is the top one's that draws one. Returns its path.
 *
 * `o.whole` (a preset: what goes in as one where it is taken): a compound clip alone is saved as the clips of its film,
 * named as this film names them, so it goes in as one again and its clips stay what they are (its words, its looks).
 * @param {string} root @param {string[]} clipIds @param {SaveOptions} [o]
 */
export async function saveGroup(root, clipIds, o = {}) {
  let { value } = await readProjectFilm(root);
  /** @type {{ track: number, clip: Record<string, unknown> & { src: string, at?: number, attrs?: Record<string, string> } }[]} */
  let found = [];
  value?.tracks.forEach((track, t) => track.clips.forEach((clip) => { if (clipIds.includes(clip.id)) found.push({ track: t, clip: structuredClone(clip) }); }));
  if (!found.length || found.length !== new Set(clipIds).size) throw new SavedError('Those clips are not all in the film any more.', 404);
  const folder = o.whole && found.length === 1 ? compoundFolder(found[0].clip.src) : null;
  if (folder) {
    const inner = await readPartFilm(root, folder).catch(() => null);
    if (!inner?.tracks.some((t) => t.clips.length)) throw new SavedError('That compound clip has nothing in it.', 404);
    found = [];
    inner.tracks.forEach((track, t) => track.clips.forEach((clip) => {
      const own = /** @type {Record<string, unknown> & { src: string, at?: number, attrs?: Record<string, string> }} */ (structuredClone(clip));
      found.push({ track: t, clip: mapClipSources(own, src => srcOutOf(src, folder)) });
    }));
    value = /** @type {any} */ (inner);
  }
  const tracks = [...new Set(found.map((f) => f.track))].sort((a, b) => a - b);
  const first = Math.min(...found.map((f) => f.clip.at ?? 0));
  const links = new Map();
  for (const { clip } of found) { const l = clip.attrs?.['data-link']; if (l) links.set(l, (links.get(l) ?? 0) + 1); }
  const clips = found
    .map(({ track, clip }) => {
      const at = Math.round(((clip.at ?? 0) - first) * 1000) / 1000;
      delete clip.at;
      delete clip.id;
      if (clip.attrs?.['data-link'] && (links.get(clip.attrs['data-link']) ?? 0) < 2) delete clip.attrs['data-link'];
      if (clip.attrs && !Object.keys(clip.attrs).length) delete clip.attrs;
      return { track: tracks.indexOf(track), at, clip };
    })
    .sort((a, b) => a.track - b.track || a.at - b.at);
  const files = new Set();
  for (const { clip } of clips) {
    const need = await clipFiles(root, clip);
    if (!need.includes(clip.src)) throw new SavedError('A clip’s file is not in the project.', 409);
    for (const f of need) files.add(f);
  }
  const top = clips.find(({ clip }) => clipKind(clip.src) !== 'sound' && clip.sound !== true)?.clip ?? null;
  const name = o.name?.trim() || `${clips.length} clips`;
  return keepBundle(root, [...files], { kind: 'group', clips, ...keptKeyframes(value, clips.map((c) => c.clip)), ...bundleSizes(o), ...(o.whole ? { whole: true } : {}) }, name, libraryRel(o.into ?? LIBRARY), top && o.poster ? () => /** @type {NonNullable<typeof o.poster>} */ (o.poster)(top) : null);
}

/**
 * Saved taken into the project at `root` (saved.mjs takeSaved): the @keyframes a clip or clips play go with them, under
 * names free in this film, and the clips play them by those.
 * @template {{ keyframes?: Record<string, string> }} T @param {string} root @param {T} taken @returns {Promise<T>}
 */
export async function fitTaken(root, taken) {
  if (!taken || typeof taken !== 'object') return taken;
  const fitted = taken.keyframes && fittedKeyframes(taken.keyframes, /** @type {any} */ ((await readProjectFilm(root).catch(() => null))?.value)?.keyframes);
  const keyframes = fitted ? { keyframes: fitted.keyframes } : {};
  const fit = (/** @type {import('../lib/film-doc.mjs').FilmClip} */ clip) => {
    const named = fitted ? fitted.named(clip) : clip;
    // Saved has prefixed the clip's src with its new folder. Its repair is in the same bundle.
    const repair = Array.isArray(clip.overrides) && clip.overrides.find(o => o?.at === undefined)?.audioRepair;
    if (!isAudioRepair(repair) || !clip.src.startsWith('saved/') || !clip.src.endsWith('/' + repair.source)) return named;
    const prefix = clip.src.slice(0, -repair.source.length);
    return mapClipSources({ ...named, src: repair.source }, src => prefix + src);
  };
  const t = /** @type {any} */ (taken);
  if (Array.isArray(t.clips)) return /** @type {T} */ ({ ...t, clips: t.clips.map((/** @type {any} */ c) => ({ ...c, clip: fit(c.clip) })), ...keyframes });
  if (t.clip) return /** @type {T} */ ({ ...t, clip: fit(t.clip), ...keyframes });
  return taken;
}

/**
 * A clip of the project at `fromRoot` brought into the project at `root` (layers pasted from there, lib/layer-clipboard):
 * its file and what it loads copied to `pasted/<name>/` here (`name`: that project's), at the places they had there,
 * so a page's own references still find what they name; copied before, what is there is used. The clip, with its
 * file's place here.
 * @param {string} root @param {string} fromRoot @param {Record<string, unknown> & { src: string }} clip @param {string} name
 */
export async function bringClip(root, fromRoot, clip, name) {
  if (typeof clip?.src !== 'string' || !clip.src) throw new SavedError('a clip with its file, please', 400);
  const files = await clipFiles(fromRoot, clip);
  if (!files.includes(clip.src)) throw new SavedError('That clip’s file is not in its project any more.', 404);
  const base = `pasted/${placeName(cleanName(name) || 'project')}`;
  await copyIn(fromRoot, files, join(root, base));
  return { clip: mapClipSources(clip, src => `${base}/${src}`) };
}
