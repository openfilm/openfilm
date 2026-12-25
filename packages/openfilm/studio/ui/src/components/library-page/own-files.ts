/** What can be done to one's own files from any page of the Library: named, moved, thrown away, brought in. */
import { lookup } from '@/i18n';
import { studioHost } from '@/lib/host';
import { firstTime } from '@/lib/first-time';
import { letGo } from '@/lib/library-picked';
import { say, sayError } from '@/lib/library-undo';
import { LIKED } from '@/lib/library-kept';
import { folderPlace, showLibrarySpot } from '@/lib/library-kinds';
import { throwOut, type Bin } from '@/lib/library-bin';
import { leaveBin, type Gone } from '@/lib/library-binned';
import { relOf } from '@/lib/library-places';
import { libraryWall, type OwnFile } from '@/lib/library-wall';
import { importIntoSaved, pickFromComputer, SAVED, savedActions, type MovedMany, type NotIn } from '@/lib/saved';
import { renameChangesKind, renamedPath, safeName } from '@/lib/workspace-resources';
import { askCell } from './ask';
import { cell } from './cell';
import { arrived, showInFolder } from './reveal';
import { stretchWent } from './stretch';
import { awaySaid, fillIn, Told } from './words';

const t = lookup;
const nameIn = (path: string) => path.split('/').at(-1) ?? path;
const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
/** What files are picked under, whether as one's own footage or as something saved to look at (things.ts). */
const keysOf = (paths: readonly string[]) => new Set(paths.flatMap((path) => [`f:${path}`, `r:${path}`]));

/** What takes longer than this (footage to another disk) is said while it is done (ms). */
const SLOW = 600;
async function saying<T>(words: string, work: () => Promise<T>): Promise<T> {
  let hush = () => {};
  const slow = setTimeout(() => { hush = say(words, { busy: true }); }, SLOW);
  try { return await work(); } finally { clearTimeout(slow); hush(); }
}

type Moves = readonly (readonly [from: string, to: string])[];
/** All at once; what was taken of a clip, and what has one picked that was only named anew, have it where it is now. */
async function goMany(moves: Moves, empties?: readonly string[]): Promise<MovedMany> {
  const done = await savedActions.moveMany(moves, empties);
  for (const { from, path, copied } of done.moved) {
    if (copied) continue;
    if (parentOf(from) === parentOf(path)) goesBy(from, path); else stretchWent(from, path);
  }
  return done;
}
/**
 * Many moved or named anew; `said`: what is said of it, with a way back, and `undone` hears when it was taken. `made`:
 * folders that are there only for them, and go again with them. To another disk they are copied, as the server does it (library-files.mjs): the originals are
 * still where they were, and the way back throws the copies away.
 */
export async function moveAll(moves: Moves, busy: string, said: (done: MovedMany) => string, { made = [], undone }: { made?: readonly string[]; undone?: () => void } = {}): Promise<MovedMany> {
  const done = await saying(busy, () => goMany(moves)).catch((): MovedMany => ({ moved: [], failed: moves.map(([from]) => ({ from, taken: false })) }));
  const { moved } = done;
  letGo(keysOf(moved.filter((one) => !one.copied && parentOf(one.from) !== parentOf(one.path)).map((one) => one.from)));
  if (!moved.length) { if (done.failed.length) sayError(said(done)); return done; }
  say(said(done), {
    undo: async () => {
      for (const one of moved) if (one.copied && await savedActions.unmake(one.path) !== 'ok') throw new Error('move');
      const back = moved.filter((one) => !one.copied).map((one) => [one.path, one.from] as const).reverse();
      if ((back.length || made.length) && (await goMany(back, made)).failed.length) throw new Error('move');
      undone?.();
    },
  });
  return done;
}
/** What is said of files that went to one place, of those that could not, and why. */
export function saidOfMove({ moved, failed }: MovedMany, name: string): string {
  if (!moved.length) return fillIn(t(failed.some((one) => one.taken) ? 'libraryPage.moveTaken' : 'libraryPage.moveFailed'), { name });
  const many = moved.length > 1;
  const words = failed.length ? 'movedSome' : moved.some((one) => one.copied) ? (many ? 'copiedMany' : 'copied') : many ? 'movedMany' : 'moved';
  return fillIn(t(`libraryPage.${words}`), { name, n: moved.length, failed: failed.length });
}
export async function moveFiles(files: readonly OwnFile[], into: string, name: string): Promise<void> {
  const moves = files.map((file) => [file.path, `${into}/${nameIn(file.path)}`] as const).filter(([from, to]) => from !== to);
  if (moves.length) await moveAll(moves, fillIn(t('libraryPage.moving'), { name }), (done) => saidOfMove(done, name));
}

/**
 * A folder put into another, or taken out of one, with all that is in it. `into`: that one's path, the library's top
 * SAVED; `done` hears where it was and where it is, when it is undone too. To another disk it is copied, as files are.
 */
export async function moveFolder(path: string, into: string, name: string, done?: (from: string, to: string) => void): Promise<boolean> {
  const to = `${into}/${nameIn(path)}`;
  if (to === path || into === path || into.startsWith(`${path}/`)) return false;
  const moved = await saying(fillIn(t('libraryPage.moving'), { name }), () => savedActions.moveTo(path, to).catch(() => ({ answer: 'failed' as const, path: to, copied: false })));
  if (moved.answer !== 'ok') { sayError(fillIn(t(moved.answer === 'taken' ? 'libraryPage.folderTaken' : 'libraryPage.moveFailed'), { name, folder: nameIn(path) })); return false; }
  if (!moved.copied) { stretchWent(path, moved.path); done?.(path, moved.path); }
  say(fillIn(t(moved.copied ? 'libraryPage.copied' : 'libraryPage.folderInto'), { name, folder: nameIn(path) }), {
    undo: async () => {
      if (await (moved.copied ? savedActions.unmake(moved.path) : savedActions.move(moved.path, path)) !== 'ok') throw new Error('move');
      if (!moved.copied) { stretchWent(moved.path, path); done?.(moved.path, path); }
    },
  });
  return true;
}

/** A folder made, and these put in it. `within`: the folder it is made in, the library's top when none is said; `done` hears where it is. */
export function newFolderFor(files: readonly OwnFile[], within: string = SAVED, done?: (path: string) => void): void {
  askCell.set({
    title: t('libraryPage.newFolder'), placeholder: t('libraryPage.folderName'), action: t(files.length ? 'libraryPage.makeAndMove' : 'libraryPage.make'),
    run: async (value) => {
      const name = safeName(value);
      const made = await savedActions.newFolder(`${within}/${name}`);
      if (made !== 'ok') throw new Told(t(made === 'taken' ? 'libraryPage.nameTaken' : 'libraryPage.failed'));
      done?.(`${within}/${name}`);
      if (files.length) await moveFiles(files, `${within}/${name}`, name);
    },
  });
}

/* files given another name here: where each went, for what still has it by the old one */
const went = new Map<string, string>();
/** Where a file is that was picked before it was given another name; itself, when it was not. */
export function nowAt(path: string, files: ReadonlyMap<string, OwnFile>): OwnFile | undefined {
  let at: string | undefined = path;
  for (let times = 0; at !== undefined && times < 20; times += 1) { const file = files.get(at); if (file) return file; at = went.get(at); }
  return undefined;
}
function goesBy(from: string, to: string): void { went.delete(to); went.set(from, to); stretchWent(from, to); }
async function goes(from: string, to: string): Promise<Awaited<ReturnType<typeof savedActions.move>>> {
  const answer = await savedActions.move(from, to);
  if (answer === 'ok') goesBy(from, to);
  return answer;
}
/** Another name for a file, its ending kept when none is given; what it is of can not be changed by it. */
export async function nameFile(file: OwnFile, value: string): Promise<void> {
  const to = renamedPath(file.path, value, false);
  if (!to) return;
  if (renameChangesKind(file.path, to)) throw new Told(t('libraryPage.keepEnding'));
  const answer = await goes(file.path, to);
  if (answer !== 'ok') throw new Told(t(answer === 'taken' ? 'libraryPage.nameTaken' : 'libraryPage.failed'));
  say(fillIn(t('libraryPage.renamed'), { name: nameIn(to) }), { undo: async () => { if (await goes(to, file.path) !== 'ok') throw new Error('move'); } });
}
export function renameFile(file: OwnFile): void {
  askCell.set({
    title: t('libraryPage.rename'), value: file.name, action: t('libraryPage.save'), stem: true,
    check: (value) => { const to = renamedPath(file.path, value, false); return to && renameChangesKind(file.path, to) ? t('libraryPage.keepEnding') : null; },
    run: (value) => nameFile(file, value),
  });
}

/** Another name for one of one's folders; `done` hears where it was and where it is, when it is undone too. */
export async function nameFolder(path: string, value: string, done?: (from: string, to: string) => void): Promise<void> {
  const to = renamedPath(path, value, true);
  if (!to) return;
  const answer = await savedActions.move(path, to);
  if (answer !== 'ok') throw new Told(t(answer === 'taken' ? 'libraryPage.nameTaken' : 'libraryPage.failed'));
  stretchWent(path, to);
  done?.(path, to);
  say(fillIn(t('libraryPage.renamed'), { name: nameIn(to) }), { undo: async () => { if (await savedActions.move(to, path) !== 'ok') throw new Error('move'); stretchWent(to, path); done?.(to, path); } });
}
export function renameFolder(path: string, done?: (from: string, to: string) => void): void {
  askCell.set({ title: t('libraryPage.renameFolder'), value: nameIn(path), action: t('libraryPage.save'), run: (value) => nameFolder(path, value, done) });
}

/** Into the Library's bin from here, and out of it again as this is undone (studio/server library-bin.mjs). */
const BIN: Bin = {
  send: (paths) => savedActions.throwAway(paths),
  back: async (ids) => {
    const stay = leaveBin(ids);
    const failed = await savedActions.putBack(ids).then((answer) => answer.failed.map((one) => one.id), () => ids);
    stay(failed);
    if (failed.length) throw new Error('bin');
  },
};
/** These are shown nowhere any more but in the bin, which keeps them for a month. */
function out(paths: readonly string[], words: string): void {
  const back = throwOut(paths, BIN, (failed) => {
    if (!failed) return;
    forget();
    if (failed < paths.length) say(fillIn(t('libraryPage.trashedSome'), { n: paths.length - failed, failed }), { undo: back });
    else sayError(t('libraryPage.trashFailed'));
  });
  const forget = say(words, { undo: back });
}
/** One's own files into the bin. The words said in a recording go with it. */
export function trashFiles(files: readonly OwnFile[]): void {
  if (!files.length) return;
  const paths = files.map((file) => file.path);
  letGo(keysOf(paths));
  out(paths, fillIn(t(files.length > 1 ? 'libraryPage.trashedMany' : 'libraryPage.trashed'), { n: files.length, name: nameIn(files[0]!.path) }));
}
/** A folder with all that is in it; one only pointed at is let go of, and stays where it is kept. */
export function trashFolder(path: string): void {
  const { links, byPath } = libraryWall();
  const inside = [...byPath.values()].filter((file) => file.path.startsWith(`${path}/`));
  letGo(keysOf(inside.map((file) => file.path)));
  out([path], fillIn(t(links[path] ? 'libraryPage.folderLetGo' : inside.length > 1 ? 'libraryPage.trashedFolder' : 'libraryPage.trashed'), { name: nameIn(path), n: inside.length }));
}
/** Something pointed at that is nowhere any more: no longer listed. */
export const letLost = (one: { path: string; name: string }): void => out([one.path], fillIn(t('libraryPage.letLostSaid'), { name: one.name }));

/* ── out of the bin again ── */

const goneKeys = (gone: readonly Gone[]) => new Set(gone.map((one) => `g:${one.id}`));
/** Each back where it was, or all of them `into` another folder. What can not go is still in the bin. */
export async function putBack(gone: readonly Gone[], into?: { path: string; name: string }): Promise<void> {
  if (!gone.length) return;
  const ids = gone.map((one) => one.id);
  const stay = leaveBin(ids);
  letGo(goneKeys(gone));
  const { back, failed } = await saying(t('libraryPage.puttingBack'), () => savedActions.putBack(ids, into?.path)).catch(() => ({ back: [], failed: ids.map((id) => ({ id })) }));
  stay(failed.map((one) => one.id));
  const [first] = back;
  if (!first) { sayError(t('libraryPage.putBackFailed')); return; }
  const { from, folder } = gone.find((one) => one.id === first.id)!;
  const home = parentOf(first.path);
  /* where it was can not be reached: it is said where it is */
  const words = failed.length ? 'putBackSome' : into ? (back.length > 1 ? 'movedMany' : 'moved') : back.length > 1 ? 'putBackMany' : home === parentOf(from) ? 'putBackOne' : 'putBackIn';
  say(fillIn(t(`libraryPage.${words}`), { name: into?.name ?? nameIn(first.path), n: back.length, failed: failed.length, folder: nameIn(home) }), {
    undo: async () => { if ((await savedActions.throwAway(back.map((one) => one.path))).failed.length) throw new Error('bin'); },
    also: { label: t('libraryPage.look'), run: () => { if (folder) showLibrarySpot({ kind: 'files', at: folderPlace(relOf(first.path)) }); else showInFolder(first.path); } },
  });
}

/** Asked before anything is deleted for good (Bin.tsx). `all`: it is all there is in the bin. */
export const deletingCell = cell<{ gone: readonly Gone[]; all: boolean } | null>(null);
export const askToDelete = (gone: readonly Gone[], all = false): void => { if (gone.length) deletingCell.set({ gone, all }); };
export async function deleteForGood({ gone, all }: { gone: readonly Gone[]; all: boolean }): Promise<void> {
  const ids = gone.map((one) => one.id);
  const stay = leaveBin(ids);
  letGo(goneKeys(gone));
  const { failed } = await saying(t('libraryPage.deleting'), () => savedActions.deleteForGood(ids)).catch(() => ({ failed: ids.map((id) => ({ id })) }));
  stay(failed.map((one) => one.id));
  if (failed.length) sayError(t('libraryPage.deleteFailed')); else say(t(all ? 'libraryPage.emptied' : 'libraryPage.deleted'));
}

/* ── bringing things in ── */

/** Why something could not come in, by the server's words (server/files.mjs) or the system's. What is not listed is only said not to have come. */
const WHY: readonly (readonly [why: string, words: RegExp])[] = [
  ['empty', /^the file is empty$/], ['room', /^(ENOSPC|EDQUOT)\b/], ['locked', /^(EACCES|EPERM)\b/], ['gone', /^(ENOENT|EIO|ENXIO|ENOTCONN|ESTALE)\b|cannot be reached/],
  ['inside', /^a folder cannot go inside itself$/], ['link', /^Windows could not create a link to /],
];
const whyNot = (error: string): string => {
  /* the library itself is not there to take it */
  const away = /^The asset library is unavailable at (.+)\. Reconnect its disk/.exec(error)?.[1];
  if (away) return awaySaid(t, away);
  const [why] = WHY.find(([, words]) => words.test(error)) ?? []; return why ? t(`libraryPage.why_${why}`) : '';
};

/** What came in, with a way back, and what did not, with why when that is one and the same. `linked`: folders, which stay where they are; `there`: what of it was in the library before, and stays. */
function sayBrought(landed: readonly string[], missed: readonly NotIn[], linked: boolean, there: ReadonlySet<string>): void {
  const whys = [...new Set(missed.map((one) => whyNot(one.error)))];
  const because = (what: string) => (whys.length === 1 && whys[0] ? fillIn(t('libraryPage.because'), { what, why: whys[0] }) : what);
  if (!landed.length) {
    if (missed.length) sayError(because(fillIn(t(missed.length > 1 ? 'libraryPage.joinFailedMany' : 'libraryPage.joinFailed'), { n: missed.length, name: nameIn(missed[0]!.name) })));
    return;
  }
  const fresh = [...new Set(landed)].filter((path) => !there.has(path));
  const words = missed.length ? 'joinedSome' : landed.length > 1 ? 'joinedMany' : linked ? 'joinedFolder' : 'joined';
  say(because(fillIn(t(`libraryPage.${words}`), { n: landed.length, failed: missed.length, name: nameIn(landed[0]!) })), {
    /* what was only pointed at is let go of; what was kept goes to the system's trash */
    ...(fresh.length ? { undo: async () => { for (const path of fresh) if (await savedActions.unmake(path) !== 'ok') throw new Error('remove'); } } : {}),
  });
}

/**
 * Folders, which stay where they are and are pointed at, and files, which are kept in the library (that takes no room
 * where the disk allows). Each comes for itself: one that can not does not keep the rest out. Answers where the files are.
 */
async function bringIn(folders: { paths: readonly string[]; into: string }, files: { names: readonly string[]; bring: (miss: (one: NotIn) => void, had: (path: string) => void) => Promise<string[]> }): Promise<{ linked: readonly string[]; kept: readonly string[] }> {
  const missed: NotIn[] = [];
  const miss = (one: NotIn) => { missed.push(one); };
  const there = new Set<string>();
  const had = (path: string) => { there.add(path); };
  /* none of them came: the library is not there, or Studio itself did not answer */
  const none = (names: readonly string[]) => (error: unknown) => { for (const name of names) miss({ name, error: error instanceof Error ? error.message : '' }); return [] as string[]; };
  const { linked, kept } = await saying(t('libraryPage.adding'), async () => ({
    linked: folders.paths.length ? await savedActions.bring([...folders.paths], folders.into, 'link', miss, had).catch(none(folders.paths.map(nameIn))) : [],
    kept: files.names.length ? await files.bring(miss, had).catch(none(files.names)) : [],
  }));
  arrived([...linked, ...kept]);
  sayBrought([...linked, ...kept], missed, linked.length > 0, there);
  if (linked.length || kept.length) firstTime.did('put');
  return { linked, kept };
}
/** Files of this computer, or a folder pointed at where it is kept, chosen in the system's dialog. Answers where they are. */
export async function chooseFiles(folder: boolean, into: string): Promise<readonly string[]> {
  const paths = await pickFromComputer(t(folder ? 'libraryPage.pickFolder' : 'libraryPage.pickFiles'), folder).catch(() => []);
  if (paths === 'no-dialog') { sayError(t('media.noDialog')); return []; }
  const { linked, kept } = folder ? await bringIn({ paths, into: SAVED }, { names: [], bring: async () => [] })
    : await bringIn({ paths: [], into: SAVED }, { names: paths.map(nameIn), bring: (miss, had) => savedActions.bring(paths, into, 'auto', miss, had) });
  return [...linked, ...kept];
}
/** What was dropped on the page: folders pointed at, files kept. Answers where the files are. */
export async function dropIn(files: File[], folders: File[], into: string): Promise<readonly string[]> {
  const paths = folders.map((folder) => studioHost?.folders?.pathOf(folder) ?? '').filter(Boolean);
  return (await bringIn({ paths, into: into === LIKED ? LIKED : SAVED }, { names: files.map((file) => file.name), bring: (miss, had) => importIntoSaved(files, into, () => {}, '', 'auto', miss, had) })).kept;
}
export { parentOf, nameIn };
