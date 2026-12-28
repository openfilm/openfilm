// @ts-check
/**
 * A file space is a first-level directory in Saved. Its stable path keeps links, file metadata
 * and project references valid when the display name changes. Existing files stay in place:
 * the default space is everything outside the registered directories. As with the shelf, the
 * manifest lives beside the files. Absolute paths are computed each time to survive relocation.
 */
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rmdir } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { inAssetFolder } from '../../src/locations.mjs';
import { writeAtomic } from './atomic.mjs';
import { cleanName } from './files.mjs';
import { HttpError } from './http.mjs';

const MANIFEST = '.openfilm-spaces.json';
const DEFAULT = 'default';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** @typedef {{ id: string, name: string }} Entry */
/** @typedef {{ version: 1, active: string, spaces: Entry[] }} Manifest */
const dirFor = (/** @type {string} */ id) => id === DEFAULT ? '' : `Space-${id}`;
const validName = (/** @type {unknown} */ value) => typeof value === 'string' && value.length > 0 && value.length <= 80 && cleanName(value) === value;
const invalid = () => new HttpError(409, 'Cannot read the file space index. Check .openfilm-spaces.json in Saved.');

/** Never overwrite a damaged index or take a directory path from the contents of the file.
 * @param {string} root @returns {Promise<Manifest>} */
async function read(root) {
  const path = join(root, MANIFEST);
  let data;
  try {
    if (!(await lstat(path)).isFile()) throw invalid();
    data = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return { version: 1, active: DEFAULT, spaces: [{ id: DEFAULT, name: '' }] };
    throw invalid();
  }
  if (data?.version !== 1 || !Array.isArray(data.spaces) || data.spaces[0]?.id !== DEFAULT) throw invalid();
  const ids = new Set();
  for (const entry of data.spaces) {
    if (typeof entry?.id !== 'string' || (entry.id !== DEFAULT && !UUID.test(entry.id)) || ids.has(entry.id)) throw invalid();
    if (!validName(entry.name) && !(entry.id === DEFAULT && entry.name === '')) throw invalid();
    ids.add(entry.id);
  }
  if (!ids.has(data.active)) throw invalid();
  return data;
}

/** @param {string} root @param {Manifest} index */
function listing(root, { active, spaces: entries }) {
  const spaces = entries.map(({ id, name }) => {
    const dir = dirFor(id);
    return { id, name, dir, location: resolve(root, dir) };
  });
  return { active, spaces };
}

export async function fileSpaces(/** @type {string} */ root) {
  return listing(root, await read(root));
}

/** Suggestions and saves share the same boundary as the file browser. */
export async function activeFileSpace(/** @type {string} */ root) {
  const { active, spaces } = await read(root);
  const dir = dirFor(active);
  const top = dir ? `saved/${dir}` : 'saved';
  const reserved = new Set(spaces.filter(space => space.id !== DEFAULT).map(space => dirFor(space.id).toLowerCase()));
  const owns = (/** @type {string} */ path) => {
    if (dir) return path === top || path.startsWith(`${top}/`);
    return !reserved.size || !reserved.has(path.split('/', 2)[1]?.toLowerCase());
  };
  return { top, owns, dir };
}

/** A lost directory should never redirect a save to another space or an external link. */
export async function requireSpace(/** @type {string} */ root, /** @type {string} */ dir) {
  if (dir && !(await lstat(join(root, dir)).catch(() => null))?.isDirectory()) throw new HttpError(404, 'The file space directory is unavailable.');
}

/** Guard an entire move or deletion, including its clean-up of empty folders.
 * @param {string} root @param {string[]} rels */
export async function protectSpaces(root, rels) {
  const names = new Set();
  for (const rel of rels) {
    const path = relative(root, resolve(root, rel));
    if (path && !path.includes(sep)) names.add(path.toLowerCase());
  }
  if (!names.size) return;
  if ([...names].some(inAssetFolder)) throw new HttpError(403, 'What OpenFilm keeps of Assets cannot be moved or removed as a folder.');
  if (names.has(MANIFEST) || (await read(root)).spaces.some(space => names.has(dirFor(space.id).toLowerCase()))) {
    throw new HttpError(403, 'A file space cannot be moved or removed as a folder.');
  }
}

/** @param {string} root @param {unknown} body */
async function edit(root, body) {
  const { action, id, name: label } = /** @type {{action?: unknown, id?: unknown, name?: unknown}} */ (body ?? {});
  const index = await read(root);
  const entry = index.spaces.find(space => space.id === id);
  if (action !== 'create' && action !== 'rename' && action !== 'switch') throw new HttpError(400, 'Choose a file space action.');
  if (action !== 'create' && !entry) throw new HttpError(404, 'No such file space.');
  let created;
  if (action === 'switch' && entry) {
    await requireSpace(root, dirFor(entry.id));
    index.active = entry.id;
  } else {
    const name = typeof label === 'string' ? label.trim().normalize() : '';
    if (!validName(name)) throw new HttpError(400, 'Enter a file space name up to 80 characters long.');
    if (index.spaces.some(space => (action === 'create' || space !== entry) && space.name.toLowerCase() === name.toLowerCase())) {
      throw new HttpError(409, 'That file space name is already in use.');
    }
    if (action === 'rename' && entry) entry.name = name;
    else {
      index.active = randomUUID();
      index.spaces.push({ id: index.active, name });
      created = join(root, dirFor(index.active));
      await mkdir(created);
    }
  }
  try {
    await writeAtomic(join(root, MANIFEST), `${JSON.stringify(index, null, 2)}\n`);
  } catch (error) {
    // Never remove imported content if the manifest write fails.
    if (created) await rmdir(created).catch(() => {});
    throw error;
  }
  return listing(root, index);
}

/** Changes requested by different tabs run in order, each starting with the latest committed index. */
let writing = Promise.resolve();
export function editFileSpaces(/** @type {string} */ root, /** @type {unknown} */ body) {
  const result = writing.then(() => edit(root, body));
  writing = result.then(() => {}, () => {});
  return result;
}
