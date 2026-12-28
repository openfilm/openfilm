// @ts-check
/**
 * All of the person's Assets in one folder: what OpenFilm kept of them in the shared home until 0.6.0 is brought into
 * the library's own (src/locations.mjs ASSET_FOLDERS), each time Studio starts, as an older OpenFilm on this computer
 * may have made some there since. Subjects, brands and mood boards first, then the materials that came from the
 * Community, one after another.
 *
 * On one disk a folder is only renamed. Onto another it is copied whole beside its place, then takes it, and only then
 * is the old one put away: until that moment everything is read where it was (assetFolder, library.mjs), and what can
 * not be brought (a file held open, a disk short of room) stays there and goes on working. Nothing of the person's that is in
 * both places is touched.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, rename, rm, rmdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { walkRoom } from '../../src/folder-room.mjs';
import { ASSET_FOLDERS, assetsRoot, freeSpace, sharedHome } from '../../src/locations.mjs';
import { communityCache, materialsFolder } from './library.mjs';
import { moveToTrash } from './trash.mjs';

/** A copy on its way in, beside where it goes: hidden, as nothing of the library's lists it. */
const COMING = '.openfilm-coming-';
/** Left free on the disk they come to: the person's room is not filled up with them. */
const ROOM = 1 << 30;
const names = (/** @type {string} */ dir) => readdir(dir).catch(() => /** @type {string[]} */ ([]));

/**
 * A folder to its new place, where there is none yet. `putAway`: what becomes of the old one once a copy of it is whole.
 * @param {string} from @param {string} to @param {(from: string) => Promise<unknown>} putAway
 */
async function bring(from, to, putAway) {
  await mkdir(dirname(to), { recursive: true });
  try { await rename(from, to); return; }
  catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EXDEV') throw error; }
  let bytes = 0;
  await walkRoom(from, (_, n) => { bytes += n; });
  if ((freeSpace(dirname(to)) ?? Infinity) < bytes + ROOM) throw new Error('there is not enough room on its disk');
  const part = join(dirname(to), `${COMING}${randomUUID()}`);
  try {
    await cp(from, part, { recursive: true, force: false, errorOnExist: true, preserveTimestamps: true });
    await rename(part, to);
  } catch (error) { await rm(part, { recursive: true, force: true }).catch(() => {}); throw error; }
  await putAway(from);
}

/** What `from` has and `to` has not, one level down. @param {string} from @param {string} to @param {(from: string) => Promise<unknown>} putAway */
async function bringMissing(from, to, putAway) {
  for (const name of await names(from)) if (!existsSync(join(to, name))) await bring(join(from, name), join(to, name), putAway);
}

/** Copies cut off a day ago or more (a computer turned off): what they were of is still where it was. @param {string} dir */
async function dropHalves(dir) {
  for (const name of await names(dir)) {
    if (!name.startsWith(COMING)) continue;
    const info = await stat(join(dir, name)).catch(() => null);
    if (info && Date.now() - info.mtimeMs > 864e5) await rm(join(dir, name), { recursive: true, force: true }).catch(() => {});
  }
}

/** The person's subjects, brands and mood boards, those deleted with a way back too (kept-things.mjs). @param {(what: string, error: unknown) => void} failed */
export async function bringKept(failed = () => {}) {
  const root = assetsRoot();
  if (!root) return;
  const home = sharedHome();
  await dropHalves(root);
  /* the old one may hold what is nowhere else: the system's trash, or, refused there, it stays */
  const putAway = (/** @type {string} */ from) => moveToTrash(from).catch(() => {});
  for (const { name, before } of [ASSET_FOLDERS.subjects, ASSET_FOLDERS.brands, ASSET_FOLDERS.boards]) {
    const [from, to] = [join(home, before), join(root, name)];
    if (!existsSync(from)) continue;
    try {
      if (!existsSync(to)) { await bring(from, to, putAway); continue; }
      await bringMissing(from, to, putAway);
      await bringMissing(join(from, '.aside'), join(to, '.aside'), putAway);
      await rmdir(join(from, '.aside')).catch(() => {});
      await rmdir(from).catch(() => {});
    } catch (error) { failed(name, error); }
  }
}

/** The materials that came from the Community, each a folder of its kind's; one that is in both places is the same one. @param {(what: string, error: unknown) => void} failed */
export async function bringMaterials(failed = () => {}) {
  const to = materialsFolder();
  if (!to) return;
  const from = communityCache();
  const putAway = (/** @type {string} */ old) => rm(old, { recursive: true, force: true }).catch(() => {});
  for (const kind of await readdir(from, { withFileTypes: true }).catch(() => [])) {
    if (!kind.isDirectory()) continue;
    await dropHalves(join(to, kind.name));
    for (const name of await names(join(from, kind.name))) {
      const [old, place] = [join(from, kind.name, name), join(to, kind.name, name)];
      try {
        if (!existsSync(place)) { await bring(old, place, putAway); continue; }
        await cp(old, place, { recursive: true, force: false, errorOnExist: false });
        await putAway(old);
      } catch (error) { failed(`${ASSET_FOLDERS.materials.name}/${kind.name}/${name}`, error); }
    }
    await rmdir(join(from, kind.name)).catch(() => {});
  }
}
