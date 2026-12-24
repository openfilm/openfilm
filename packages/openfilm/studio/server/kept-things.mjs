// @ts-check
/**
 * What things of the person's own that are a folder each need, whatever they are (roles.mjs, brands.mjs): changed one
 * change after another, deleted with a way back, and rid of the files they no longer name once there is no way back to
 * those either. Besides, a picture of this computer brought in as one a page can draw.
 */
import { constants, createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, join } from 'node:path';
import { HttpError } from './http.mjs';
import { pagePicture } from './page-picture.mjs';
import { moveToTrash } from './trash.mjs';

/** A picture's type as it is sent, by its ending. */
export const PICTURE_TYPES = /** @type {Readonly<Record<string, string>>} */ ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' });

/** Text as it is kept: on lines, with nothing in it that is not seen. @param {unknown} v @param {number} max */
export const cleanText = (v, max) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f]+/g, ' ').trim().slice(0, max);
/** A name in the letters of an address; none of them in it: ''. @param {string} name */
export const slug = (name) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

/* a file taken out goes for good once there is no way back to it any more */
const KEEP_OUT_MS = 10 * 60_000;

/**
 * The folder these are kept in. `dir`: where that is now; `id` and `file`, what one is called there and what a file of
 * it is; `named`: the files one names, null when there is no such one.
 * @param {{ dir: () => string, id: RegExp, file: RegExp, what: string, named: (dir: string) => Promise<readonly string[] | null> }} kind
 */
export function keptThings({ dir, id: ID, file: FILE, what, named }) {
  /** One deleted waits here for its way back; the next deletion sends those from before to the system's trash. */
  const asideDir = () => join(dir(), '.aside');
  const none = () => new HttpError(404, `no such ${what}`);
  /* one change of a thing after another: two made at the same moment are both kept */
  /** @type {Map<string, Promise<unknown>>} */
  const turns = new Map();
  /** @template T @param {string} id @param {() => Promise<T>} work @returns {Promise<T>} */
  function inTurn(id, work) {
    const next = (turns.get(id) ?? Promise.resolve()).then(work, work);
    const ends = next.catch(() => {}).finally(() => { if (turns.get(id) === ends) turns.delete(id); });
    turns.set(id, ends);
    return next;
  }
  /** @type {Map<string, NodeJS.Timeout>} */
  const sweeping = new Map();
  return {
    inTurn,
    /** One put aside, with a way back; those put aside before it go to the system's trash. @param {string} id */
    drop: (id) => inTurn(id, async () => {
      if (!ID.test(id) || !(await named(join(dir(), id)))) throw none();
      const aside = asideDir();
      await mkdir(aside, { recursive: true });
      for (const before of await readdir(aside)) if (ID.test(before)) await moveToTrash(join(aside, before)).catch(() => {});
      await rename(join(dir(), id), join(aside, id));
    }),
    /** @param {string} id */
    back: (id) => inTurn(id, async () => {
      if (!ID.test(id) || !(await named(join(asideDir(), id)))) throw none();
      await rename(join(asideDir(), id), join(dir(), id));
    }),
    /** Its files that it no longer names go, a while from now. @param {string} id */
    sweepLater(id) {
      clearTimeout(sweeping.get(id));
      sweeping.set(id, setTimeout(() => {
        sweeping.delete(id);
        void inTurn(id, async () => {
          const files = await named(join(dir(), id));
          if (files) for (const file of await readdir(join(dir(), id, 'files'))) if (FILE.test(file) && !files.includes(file)) await rm(join(dir(), id, 'files', file), { force: true });
        }).catch(() => {});
      }, KEEP_OUT_MS).unref());
    },
  };
}

/** The number of a thing's next file: one no file of it had, so an address never comes to mean another. @param {string} files */
export async function nextNumber(files) {
  const had = (await readdir(files).catch(() => /** @type {string[]} */ ([]))).map((file) => Number(/-(\d+)\.[a-z0-9]+$/.exec(file)?.[1] ?? 0));
  return Math.max(0, ...had) + 1;
}

/** The same bytes: by size first, and only then read. @param {string} a @param {string} b */
export async function sameFile(a, b) {
  const [one, other] = await Promise.all([stat(a).catch(() => null), stat(b).catch(() => null)]);
  if (!one?.isFile() || !other?.isFile() || one.size !== other.size) return false;
  const [x, y] = await Promise.all([readFile(a), readFile(b)]);
  return x.equals(y);
}

/** A photo larger than this, or not one a page draws, is made again: the right way up, this long on its longest side. */
const LARGE = 5 << 20;
const SIDE = 2048;
const OTHERS = /\.(heic|heif|tiff?|avif|bmp|gif|dng|cr2|cr3|nef|arw|raf)$/i;

/**
 * A picture of this computer brought in as `<name>.<ending>`: as it is, or as a JPEG where it is a phone's or a
 * camera's own (where this system can read those). Its file's name, or null when it is none.
 * @param {string} from @param {string} dir @param {string} name @param {{ svg?: boolean }} [also] a drawing is one too
 */
export async function bringPicture(from, dir, name, { svg = false } = {}) {
  const info = isAbsolute(from) ? await stat(from).catch(() => null) : null;
  if (!info?.isFile() || !info.size) return null;
  const ext = extname(from).toLowerCase();
  const plain = Boolean(PICTURE_TYPES[ext]) || (svg && ext === '.svg');
  if (!plain && !OTHERS.test(ext)) return null;
  if (!plain || ((ext === '.jpg' || ext === '.jpeg') && info.size > LARGE)) {
    const made = await pagePicture(createReadStream(from), { side: SIDE }).catch(() => null);
    if (made) { await writeFile(join(dir, `${name}.jpg`), made); return `${name}.jpg`; }
    if (!plain) return null;
  }
  const file = `${name}${ext === '.jpeg' && svg ? '.jpg' : ext}`;
  await copyFile(from, join(dir, file), constants.COPYFILE_FICLONE);
  return file;
}
