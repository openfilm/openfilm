// @ts-check
/**
 * A version put back in the project's folder (history.mjs `checkoutVersion`, `discardChanges`): the folder then holds the
 * files that version holds, and no other of those the version it was holds.
 *
 * Nothing is ever lost by it. What the folder holds is in the history before the first file is touched (history.mjs
 * saves it as a version when it is not); a file is removed, or written over, only once the history surely has it, and
 * goes to the trash otherwise. Files no version holds (renders, other takes) are not touched, nor is anything a link
 * leads to.
 *
 * Footage stays in the folder: a video, a sound or a picture is the person's own material, there whether a version uses
 * it or not, and the copy in the folder may be the only one they know of. Only this is taken away: what going back had
 * put there where there was none (`brought`, history-records.mjs), so going back and on again leaves the folder as it
 * was; a take the version has under another name, which it gets again; and what cannot be beside the version's files
 * (clashing).
 *
 * What goes, goes first, and what differs is asked after that: a file renamed only by the case of its letters, or a file
 * where a folder was, is then put back as it should be. A file that cannot be written (another program has it open)
 * is said, and the rest is there all the same.
 *
 * A computer that stops half way leaves a folder that is neither version. So what is being done is noted first
 * (`restoring.json`), and done to the end the next time the project's history is opened: only to files that are still as
 * one of the two versions has them; one changed since is the person's, and stays.
 */
import { lstat, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tellGone, tempPath, whenFree } from './atomic.mjs';
import { isMediaFile } from './folder-files.mjs';
import { dropRecord, readBrought, readRecord, writeBrought, writeRecord } from './history-records.mjs';
import { dropEmpty, keptOrTrashed, lookAt, lookBefore, readVersion, removeFiles, safePath, sameAs, toWrite, writeFiles } from './history-store.mjs';
import { historyHooks } from './plugin-hooks.mjs';
import { moveToTrash } from './trash.mjs';

/** @typedef {import('./history-store.mjs').Repo} Repo @typedef {import('./history-store.mjs').Version} Version @typedef {import('./history-store.mjs').HistoryError} HistoryError */

const RESTORING = 'restoring.json';
/** How many times an unfinished restore is taken up again: one that cannot be done is left as it is, not tried for ever. */
const TRIES = 3;

/**
 * A file of the folder the trash would not take: its path, the error's words, and the Recycle Bin's own answer when
 * that is what refused (trash.mjs: `why`, the drive, the sizes), for Studio to say in its language.
 * @typedef {{ path: string, error: string, recycle?: Record<string, unknown> }} Kept
 */

/**
 * A file of the folder to the trash, as a delete in Studio does. One the trash will not take (Windows' Recycle Bin
 * refusing it, a trash on another disk) stays where it is and is named in `kept`, with why.
 * @param {string} root @param {string} path @param {Kept[]} kept @returns {Promise<boolean>} whether it went
 */
export async function toTrash(root, path, kept) {
  try { await tellGone(join(root, path)); await moveToTrash(join(root, path)); return true; } catch (e) {
    const { message, extra } = /** @type {Error & { extra?: Record<string, unknown> }} */ (e);
    kept.push({ path, error: message, ...(extra?.code === 'recycle' ? { recycle: extra } : {}) });
    return false;
  }
}

/**
 * What came of putting a version back: the media it holds that could not be found, the files that could not be written or
 * taken away (they are as they were), and those the trash would not take.
 * @typedef {{ missing: string[], failed: import('./history-store.mjs').Failed[], kept: Kept[] }} Restored
 */

/**
 * The folder made to hold `target`'s files. `was`: what it holds now, as far as a version has it; `goes`: the files to
 * take away; `only`: the files set aside to be put in their place in `target` (history-store.mjs lookBefore); `note`: told,
 * before they are, of those (their name meanwhile → their own).
 * @param {Repo} repo @param {Version} target @param {Version} was @param {Set<string>} goes @param {Map<string, string>} only
 * @param {{ note: (aside: Record<string, string>) => Promise<void>, progress?: import('./history-store.mjs').Progress }} o
 * @returns {Promise<Restored>}
 */
async function replace(repo, target, was, goes, only, { note, progress }) {
  /** @type {Kept[]} */
  const kept = [];
  const trash = (/** @type {string} */ rel) => toTrash(repo.root, rel, kept);
  /** @type {Map<string, string>} */
  const aside = new Map(), from = new Map();
  const wanted = [...only].map(([sha, rel]) => ({ sha, rel, tmp: tempPath(rel) }));
  if (wanted.length) await note(Object.fromEntries(wanted.map(({ rel, tmp }) => [tmp, rel])));
  try {
    // These are the only copies. Until all of them are safe, nothing in goes may be removed.
    for (const { sha, rel, tmp } of wanted) {
      await tellGone(join(repo.root, rel));
      await whenFree(() => rename(join(repo.root, rel), join(repo.root, tmp)));
      aside.set(sha, join(repo.root, tmp));
      from.set(tmp, rel);
      goes.delete(rel);
    }
    const stuck = await removeFiles(repo, goes, was, trash);
    const { missing, failed } = await writeFiles(repo, target, { progress, aside, over: keptOrTrashed(repo, was, trash) });
    return { missing, failed: [...stuck, ...failed], kept };
  } finally {
    await backFromAside(repo.root, from);
    await dropEmpty(repo, from.values());
  }
}

/** The plugins' own state in the folder (the film's markers, settings, subtitle style) that a version did not have: it had none. @param {Repo} repo @param {Version} target */
async function stateBeyond(repo, target) {
  return (await historyHooks()).flatMap((hooks) => hooks.state ?? []).filter((path) => !target.has(path) && existsSync(join(repo.root, path)));
}

/**
 * Whether a file of the folder cannot be beside those of `target`: its name is one of theirs but for the case of its
 * letters, or a folder where it has a file, or the other way round.
 * @param {Version} target @returns {(path: string) => boolean}
 */
function clashing(target) {
  const plain = lowered;
  const above = (/** @type {string} */ path) => { const parts = path.split('/'); return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/')); };
  const files = new Set(), folders = new Set();
  for (const path of target.keys()) { const name = plain(path); files.add(name); for (const dir of above(name)) folders.add(dir); }
  return (path) => { const name = plain(path); return files.has(name) || folders.has(name) || above(name).some((dir) => files.has(dir)); };
}

const lowered = (/** @type {string} */ path) => path.normalize('NFC').toLowerCase();

/**
 * `todo` with the files of `target` that are in the folder only as one that goes, its name another by the case of its
 * letters alone (a disk that takes both for one says it is there): they have to be written once that one is gone.
 * @param {Repo} repo @param {Version} target @param {Set<string>} goes @param {import('./history-store.mjs').Todo[]} todo
 */
async function underOtherCase(repo, target, goes, todo) {
  const going = new Map([...goes].map((path) => [lowered(path), path])), there = new Set(todo.map((t) => t.rel));
  const out = [...todo];
  for (const [rel, entry] of target) {
    const other = going.get(lowered(rel));
    /* footage kept elsewhere is linked, not written */
    if (entry.place || !other || other === rel || there.has(rel)) continue;
    const [a, b] = [await repo.hashes.stat(rel), await repo.hashes.stat(other)];
    if (a && b && a.ino === b.ino && a.dev === b.dev) out.push({ rel, entry });
  }
  return out;
}

/** What was set aside and not needed after all, or that something stopped: back under its name. @param {string} root @param {Iterable<[string, string]>} aside */
async function backFromAside(root, aside) {
  for (const [tmp, rel] of aside) {
    if (!(await lstat(join(root, tmp)).catch(() => null))) continue;
    /* another file is there meanwhile: the only one there may be of this goes to the trash, not away */
    if (await lstat(join(root, rel)).catch(() => null)) await moveToTrash(join(root, tmp)).catch(() => {});
    else await whenFree(() => rename(join(root, tmp), join(root, rel))).catch(() => {});
  }
}

/** The files several versions hold, as the first of them that has each does. @param {Repo} repo @param {string[]} commits @returns {Promise<Version>} */
export async function heldIn(repo, commits) {
  /** @type {Version} */
  const out = new Map();
  for (const commit of commits) for (const [path, entry] of await readVersion(repo, commit)) if (!out.has(path)) out.set(path, entry);
  return out;
}

/** The footage going back put in the folder that is there still, as it was put. @param {Repo} repo @returns {Promise<string[]>} */
export async function broughtHere(repo) {
  const out = [];
  for (const [path, entry] of await readBrought(repo.gitDir)) if (await sameAs(repo, path, entry)) out.push(path);
  return out;
}

/** What `was` has that is not in `target` and does not go: it stays, also when this is done to its end later. @param {Version} was @param {Version} target @param {Set<string>} goes */
const staying = (was, target, goes) => [...was.keys()].filter((path) => !target.has(path) && !goes.has(path));

/**
 * What of the folder goes for `target` to be put there (see the header), and the footage noted from then on as put there
 * by going back (`brings`): that of `todo` that is not the person's own, there before or a take of theirs that only
 * changes its name, and the links to what is kept elsewhere; and what was noted already (`brought`), as long as the
 * film uses it.
 * @param {Repo} repo @param {{ target: Version, was: Version, holds: Iterable<string>, todo: import('./history-store.mjs').Todo[], brought: Version }} o
 * @returns {Promise<{ goes: Set<string>, brings: Version }>}
 */
async function leaving(repo, { target, was, holds, todo, brought }) {
  const putThere = (/** @type {string} */ path) => sameAs(repo, path, brought.get(path));
  const clashes = clashing(target), again = new Set(todo.map((t) => t.entry.media?.sha256));
  const goes = new Set(await stateBeyond(repo, target));
  /** @type {Version} */
  const brings = new Map();
  /** the contents of the person's own takes that go */
  const own = new Set();
  for (const path of holds) {
    const entry = was.get(path), wanted = target.get(path);
    if (wanted) { if (brought.get(path)?.oid === wanted.oid) brings.set(path, wanted); continue; }
    if (!isMediaFile(path)) { goes.add(path); continue; }
    const put = await putThere(path);
    const sha = entry?.media?.sha256;
    if (!put && !clashes(path) && !(sha && again.has(sha) && await sameAs(repo, path, entry))) continue;
    goes.add(path);
    if (!put && sha) own.add(sha);
  }
  for (const { rel, entry } of todo) {
    if (!isMediaFile(rel)) continue;
    const theirs = (await lookAt(repo, rel)).st ? !(await putThere(rel)) : own.has(entry.media?.sha256);
    if (theirs) brings.delete(rel); else brings.set(rel, entry);
  }
  for (const [path, entry] of target) if (entry.place && !(await lookAt(repo, path)).link) brings.set(path, entry);
  return { goes, brings };
}

/**
 * Put the version `to` in the folder, and check it out (`head`; null: what is checked out stays). `from`: the versions that
 * hold the folder as it is now (`exact`: the first of them holds all of it); `holds`: the files of the folder a version
 * made of it now would hold, those `to` does not have being taken away. It is done, or it is not: what would stop it is
 * looked at before the first file is touched, and when something stops it half way all the same (another program filled
 * the disk), the folder is put back as it was. `replacing`: called right before the first file is.
 * @param {Repo} repo
 * @param {{ from: string[], to: string, holds: Iterable<string>, head: { ref: string } | { commit: string } | null, exact?: boolean, replacing?: () => void, progress?: import('./history-store.mjs').Progress }} o
 * @returns {Promise<Restored>}
 */
export async function bringBack(repo, { from, to, holds, head, exact = false, replacing, progress }) {
  const target = await readVersion(repo, to);
  const was = await heldIn(repo, from);
  const brought = await readBrought(repo.gitDir);
  const missing = await toWrite(repo, target);
  const { goes, brings } = await leaving(repo, { target, was, holds, todo: missing, brought });
  const todo = await underOtherCase(repo, target, goes, missing);
  const only = await lookBefore(repo, todo, { was, goes });
  const doing = { v: 1, from, to, head, tries: 0, stays: staying(was, target, goes), brings: Object.fromEntries(brings) };
  await writeRecord(repo.gitDir, RESTORING, doing);
  try {
    if (brings.size || brought.size) await writeBrought(repo.gitDir, brings);
    replacing?.();
    const out = await replace(repo, target, was, goes, only, { progress, note: (aside) => writeRecord(repo.gitDir, RESTORING, { ...doing, aside }) });
    if (head) await repo.store.setHead(head, 'checkout');
    /* one that cannot be taken away now is found done, and goes, the next time */
    await dropRecord(repo.gitDir, RESTORING).catch(() => {});
    return out;
  } catch (e) {
    /* what cannot be put back now either is, the next time the project is opened */
    if (exact) await asItWas(repo, { from, to, todo, brought }).catch(() => {});
    throw e;
  }
}

/**
 * The folder as the first of `from` holds it again, after going to `to` stopped half way: of the files that had to be
 * written for it (`todo`), those there now that were not go again. `brought`: as it was noted before.
 * @param {Repo} repo @param {{ from: string[], to: string, todo: import('./history-store.mjs').Todo[], brought: Version }} o
 */
async function asItWas(repo, { from, to, todo, brought }) {
  const own = await readVersion(repo, from[0]);
  const was = await heldIn(repo, [to, ...from]);
  /** @type {Set<string>} */
  const goes = new Set();
  for (const { rel, entry } of todo) if (!own.has(rel) && await sameAs(repo, rel, entry)) goes.add(rel);
  const doing = { v: 1, from: [to, ...from], to: from[0], head: null, tries: 0, stays: staying(was, own, goes), brings: Object.fromEntries(brought) };
  await writeRecord(repo.gitDir, RESTORING, doing).catch(() => {});
  await writeBrought(repo.gitDir, brought).catch(() => {});
  const only = await lookBefore(repo, await underOtherCase(repo, own, goes, await toWrite(repo, own)), { was, goes, damagedToo: true });
  const { failed } = await replace(repo, own, was, goes, only, { note: (aside) => writeRecord(repo.gitDir, RESTORING, { ...doing, aside }) });
  if (!failed.length) await dropRecord(repo.gitDir, RESTORING);
}

/** Whether a version was being put back when Studio, or the computer, stopped. */
export const restoreUnfinished = (/** @type {string} */ gitDir) => existsSync(join(gitDir, RESTORING));

/** Do what is left of it (see the header). @param {Repo} repo @param {import('./history-store.mjs').Progress} [progress] */
export async function finishRestore(repo, progress) {
  const said = await readRecord(repo.gitDir, RESTORING, (raw) => {
    if (raw?.v !== 1 || typeof raw.to !== 'string' || !Array.isArray(raw.from)) throw new Error('restoring');
    return /** @type {{ from: string[], to: string, head: { ref: string } | { commit: string } | null, tries: number, stays?: string[], brings?: Record<string, import('./history-store.mjs').Entry>, aside?: Record<string, string> }} */ (raw);
  });
  await backFromAside(repo.root, Object.entries(said?.aside ?? {}).filter((pair) => pair.every((path) => typeof path === 'string' && safePath(path))));
  const commit = said && said.tries < TRIES ? await repo.store.commit(said.to) : null;
  if (!said || !commit) { await dropRecord(repo.gitDir, RESTORING); return; }
  const stays = new Set(Array.isArray(said.stays) ? said.stays : []);
  const doing = { v: 1, from: said.from, to: said.to, head: said.head, tries: said.tries + 1, stays: [...stays], brings: said.brings };
  await writeRecord(repo.gitDir, RESTORING, doing);
  const target = await readVersion(repo, said.to);
  const was = await heldIn(repo, said.from).catch(() => /** @type {Version} */ (new Map()));
  /** @type {Version} */
  const left = new Map();
  /** @type {Set<string>} */
  const goes = new Set();
  const stillAsWas = async (/** @type {string} */ path) => {
    const { st, link } = await lookAt(repo, path);
    return !st && !link ? true : sameAs(repo, path, was.get(path));
  };
  for (const [path, entry] of target) if (!(await sameAs(repo, path, entry)) && await stillAsWas(path)) left.set(path, entry);
  for (const path of was.keys()) if (!target.has(path) && !stays.has(path) && await stillAsWas(path)) goes.add(path);
  const todo = await underOtherCase(repo, target, goes, await toWrite(repo, left));
  for (const { rel, entry } of todo) left.set(rel, entry);
  /** @type {Map<string, string>} */
  let only;
  try { only = await lookBefore(repo, todo, { was, goes, damagedToo: true }); }
  catch (e) {
    /* a disk still full is no try: it goes on once there is room */
    if (/** @type {HistoryError} */ (e).code === 'room') await writeRecord(repo.gitDir, RESTORING, { ...doing, tries: said.tries }).catch(() => {});
    throw e;
  }
  if (said.brings) await writeBrought(repo.gitDir, new Map(Object.entries(said.brings)));
  await replace(repo, left, was, goes, only, { progress, note: (aside) => writeRecord(repo.gitDir, RESTORING, { ...doing, aside }) });
  if (said.head) await repo.store.setHead(said.head, 'checkout');
  await dropRecord(repo.gitDir, RESTORING);
}
