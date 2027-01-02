// @ts-check
/**
 * A page of a project read and written as text, for what Studio writes into a page (layers pasted, the edit's
 * plugins/edit/src/lib/layer-paste), and a color file the same way (a clip's grade set in the inspector, its
 * lib/clip-color). Each read says the page's `rev`; a write names the rev it was made from and is refused when the page
 * changed since (the agent wrote it meanwhile), so nothing written by someone else is written over. A page written
 * where there was none (`expect: null`) is a new one; `text: null` takes a page away (to the trash). A page is written
 * back in the encoding it has.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { FileError, inside, trashFile } from './files.mjs';
import { removeFile, replaceFile, tempPath, tellGone } from './atomic.mjs';
import { fromPlugins, wroteForPerson } from './plugin-hooks.mjs';

/* a page, a color transform file (src/color), and the film's description (README.md at the project's top, its 说明
   in the Community, written in Publish's Details): what Studio writes as text into a project */
const PAGE = /\.(html?|ctf|clf|cube)$|^readme\.md$/i;

/** A page's rev: what a write names to say which page it was made from (its bytes, whatever they say). */
export const revOf = (/** @type {string | Buffer} */ bytes) => createHash('sha1').update(bytes).digest('hex');

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * A page's text: UTF-8 (a mark at its start kept), else one byte a character (an older page's own encoding, read and
 * written back byte for byte, so what is not changed stays what it was).
 * @param {Buffer} bytes
 */
function decode(bytes) {
  try { return { text: UTF8.decode(bytes), bytewise: false }; } catch { return { text: bytes.toString('latin1'), bytewise: true }; }
}

/** @param {string} text @param {boolean} bytewise @param {string} rel */
function encode(text, bytewise, rel) {
  if (!bytewise) return Buffer.from(text, 'utf8');
  if (/[^\u0000-\u00ff]/.test(text)) {
    throw new FileError(`${rel} is not written in UTF-8, and what goes in it has characters its encoding cannot hold`, 415);
  }
  return Buffer.from(text, 'latin1');
}

/** @param {string} root @param {unknown} rel */
function pagePath(root, rel) {
  if (typeof rel !== 'string' || !PAGE.test(rel)) throw new FileError('a page (.html), a color file (.ctf, .clf, .cube) or the README.md of the project, please');
  return inside(root, rel);
}

/**
 * The page `rel` of the project at `root`, as text, with its rev.
 * @param {string} root @param {unknown} rel
 */
export async function readPage(root, rel) {
  const abs = pagePath(root, rel);
  if (!existsSync(abs)) throw new FileError(`${rel} is not there`, 404);
  const bytes = await readFile(abs);
  return { text: decode(bytes).text, rev: revOf(bytes) };
}

/** @type {Map<string, Promise<void>>} writes waiting to check the same file's rev */
const pageQueues = new Map();

/** Follow links even when the file or some of its folders are still to be made. @param {string} abs */
function pageKey(abs) {
  let at = resolve(abs);
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  const path = join(realpathSync.native(at), relative(at, abs));
  return process.platform === 'darwin' || process.platform === 'win32' ? path.normalize().toLowerCase() : path;
}

/**
 * The page `rel` written as `text` (null: taken away), when it is still the page of rev `expect` (null: when there is
 * no page there yet), in the encoding it has. Its new rev (null once taken away). `undo`: the write takes back one of
 * Studio's own (a paste undone), for what keeps track of Studio's writes.
 * @param {string} root @param {unknown} rel @param {string | null} text @param {string | null} expect
 * @param {{ undo?: boolean }} [how]
 */
export async function writePage(root, rel, text, expect, { undo = false } = {}) {
  const key = pageKey(pagePath(root, rel));
  const next = (pageQueues.get(key) ?? Promise.resolve()).then(() => replacePage(root, rel, text, expect, undo));
  const settled = next.then(() => {}, () => {});
  pageQueues.set(key, settled);
  settled.then(() => { if (pageQueues.get(key) === settled) pageQueues.delete(key); });
  return next;
}

/** The revision now, without an event-loop gap between this check and a following rename. @param {string} abs */
function revisionNow(abs) {
  try { return revOf(readFileSync(abs)); }
  catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return null;
    throw e;
  }
}

/** @param {unknown} rel @param {string | null} expect */
const changed = (rel, expect) => new FileError(expect == null ? `${rel} is there already` : `${rel} was changed since (by the agent, or in another window)`, 409);

/** Check the path and revision after earlier writes have settled, including failed ones.
 * @param {string} root @param {unknown} rel @param {string | null} text @param {string | null} expect @param {boolean} undo
 */
async function replacePage(root, rel, text, expect, undo) {
  const abs = pagePath(root, rel);
  const cleanRel = relative(root, abs).split(sep).join('/');
  const bytes = existsSync(abs) ? await readFile(abs) : null;
  const now = bytes ? revOf(bytes) : null;
  if (now !== expect) throw changed(rel, expect);
  if (text == null) {
    if (bytes) {
      await tellGone(abs);
      if (revisionNow(abs) !== expect) throw changed(rel, expect);
      await trashFile(root, cleanRel, () => {
        if (revisionNow(abs) !== expect) throw changed(rel, expect);
      });
      if (revisionNow(abs) !== null) throw changed(rel, expect);
    }
    wroteForPerson(root, { [cleanRel]: bytes }, { [cleanRel]: null }, { undo });
    return { rev: null };
  }
  if (typeof text !== 'string') throw new FileError('the page\'s text, please');
  const bytewise = bytes ? decode(bytes).bytewise : false;
  /* what a library refuses as a whole text write (the film library checks film.html with readFilmFile and UTF-8) is refused before anything is written */
  for (const { value } of await fromPlugins('validateTextFile')) {
    if (typeof value !== 'function') continue;
    const refused = await value(cleanRel, text, { bytewise });
    if (refused) throw new FileError(refused.message ?? String(refused), refused.status ?? 422);
  }
  const out = encode(text, bytewise, cleanRel), rev = revOf(out);
  await mkdir(dirname(abs), { recursive: true });
  const tmp = tempPath(abs);
  try {
    await writeFile(tmp, out);
    await replaceFile(tmp, abs, { beforeRename: () => {
      if (revisionNow(abs) !== expect) throw changed(rel, expect);
    } });
  } catch (e) {
    await removeFile(tmp, { force: true });
    throw e;
  }
  if (revisionNow(abs) !== rev) throw changed(rel, expect);
  /* kept over an agent's write of the page from an older copy (person-edits.mjs), as the bytes written */
  wroteForPerson(root, { [cleanRel]: bytes }, { [cleanRel]: out }, { undo });
  return { rev };
}
