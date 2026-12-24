// @ts-check
/**
 * What a new project begins with (`POST /api/projects`), when the page asks for more than an empty one: the person's
 * files (`files`, paths on this computer), brought into its assets/ as media comes in anywhere; and a template of the
 * library (`begin: { template, music?, shape? }`, by their names there: `template/birthday-party`), taken into the
 * project with its music. What a template is a film of is for the plugin that plays it to say: its clips, the files, the
 * music and the shape asked for (`tall`, `wide`) go to the plugins' `created` (plugin-hooks.mjs), which the film library
 * answers with a film.
 *
 * What could stop it is asked before there is a project (`beginning`): a file that is gone, a template the library does
 * not have or could not fetch. So nothing is left behind of one that did not begin.
 *
 * Some of the person's files have no path here (a picture pasted, one dragged out of another app): the page sends those
 * up once there is a project. Its template then waits for them (`begin.later`) and is asked for again when they are in
 * (`POST /api/projects/:id/begin`, `files` where each landed), so they are in its places like the rest.
 */
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { bringIn } from './files.mjs';
import { HttpError } from './http.mjs';
import { BUILT_IN, fetchItem, libraryIndex, resolveLibraryId } from './library.mjs';
import { takeSaved } from './saved.mjs';

/** The most files a project begins with: what one message can point at. */
const MOST_FILES = 60;

/**
 * @typedef {'tall' | 'wide' | null} Shape   the film's, as it was asked for; null: for the plugin to say
 * @typedef {{ files: string[], fileModes?: ('copy' | 'link' | 'auto')[], template: string | null, music: string | null, shape: Shape }} Beginning   ready to go in:
 *   paths on this computer, and the template's and its music's places in the library, their files here
 * @typedef {{ clips: { track: number, at: number, clip: Record<string, unknown> & { src: string } }[], keyframes?: Record<string, string>, files: string[], music: string | null, shape: Shape }} Begun
 *   a template as it landed: its clips (their files under saved/), the person's files and the music, by their paths in the project
 */

/** @param {unknown} body what the page asked @returns {Promise<Beginning>} */
export async function beginning(body) {
  const { files, fileModes, begin } = /** @type {{ files?: unknown, fileModes?: unknown, begin?: { template?: unknown, music?: unknown, shape?: unknown, later?: unknown } | null }} */ (body ?? {});
  const paths = Array.isArray(files) ? files.map(String) : [];
  if (paths.length > MOST_FILES) throw new HttpError(400, `At most ${MOST_FILES} files at once.`, { code: 'too-many-files' });
  const gone = paths.find((path) => !isAbsolute(path) || !existsSync(path));
  if (gone) throw new HttpError(400, `${gone} is not there any more.`, { code: 'file-gone' });
  const imports = { files: paths, ...(Array.isArray(fileModes) ? {
    fileModes: paths.map((_, i) => fileModes[i] === 'copy' || fileModes[i] === 'link' ? fileModes[i] : 'auto'),
  } : {}) };
  const shape = begin?.shape === 'tall' || begin?.shape === 'wide' ? begin.shape : null;
  if (!begin?.template) return { ...imports, template: null, music: null, shape };
  const there = async (/** @type {unknown} */ name) => {
    const known = resolveLibraryId(name);
    /* one the catalog read before does not list yet: read again first (fetchItem) */
    if (!known) await fetchItem(`community/v1/${String(name)}`).catch(() => false);
    const id = known ?? resolveLibraryId(name);
    return id && (await fetchItem(id)) ? id : null;
  };
  const template = await there(begin.template);
  if (!template) throw new HttpError(503, 'That template could not be fetched. Check the connection and try again.', { code: 'template-unavailable' });
  const own = /** @type {{ items: { id: string, kind: string, music?: string }[] }} */ (libraryIndex()).items.find((it) => it.id === template);
  if (own?.kind !== 'group') throw new HttpError(400, 'A project begins with a template.', { code: 'not-a-template' });
  if (begin.later === true) return { ...imports, template: null, music: null, shape };
  /* a film without its music still is one: the music that could not be fetched is left out */
  const music = begin.music ? await there(begin.music).catch(() => null) : own.music ?? null;
  return { ...imports, template, music, shape };
}

/**
 * Put it in the project just made.
 * @param {string} root @param {Beginning} ready @param {string[]} [sent] files of theirs the page sent up before
 * @returns {Promise<{ files: string[], begun: Begun | null }>} where the files landed, in the order they were given, and
 *   the template for the plugins
 */
export async function beginIn(root, { files, fileModes, template, music, shape }, sent = []) {
  const landed = [...sent];
  /* Keep each choice paired with its path and the returned paths in template slot order. */
  for (let i = 0; i < files.length;) {
    const mode = fileModes?.[i] ?? 'auto';
    let end = i + 1;
    while (end < files.length && (fileModes?.[end] ?? 'auto') === mode) end++;
    landed.push(...await bringIn(root, 'assets', files.slice(i, end), mode));
    i = end;
  }
  if (!template) return { files: landed, begun: null };
  const taken = await takeSaved(root, `${BUILT_IN}/${template}`);
  if (!('clips' in taken)) return { files: landed, begun: null };
  const tune = music ? await takeSaved(root, `${BUILT_IN}/${music}`).catch(() => null) : null;
  return { files: landed, begun: { clips: taken.clips, ...(taken.keyframes ? { keyframes: taken.keyframes } : {}), files: landed, music: tune && 'path' in tune ? tune.path : null, shape } };
}
