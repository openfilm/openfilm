/** What can be done to one's own files from any page of the Library: named, moved, thrown away, brought in. */
import { lookup } from '@/i18n';
import { studioHost } from '@/lib/host';
import { firstTime } from '@/lib/first-time';
import { letGo } from '@/lib/library-picked';
import { say, sayError } from '@/lib/library-undo';
import { diskOf } from '@/lib/library-away';
import { relOf } from '@/lib/library-places';
import { throwOut, UNDO_MS, type Bin, type Thrown } from '@/lib/library-bin';
import { recycleRefusalOf, recycleRefusalWords } from '@/lib/recycle';
import { inOwnPacks } from '@/lib/own-packs';
import { libraryWall, type OwnFile } from '@/lib/library-wall';
import { spaceRoot } from '@/lib/file-spaces';
import { importIntoSaved, pickFromComputer, savedActions, type Bringing, type CameIn, type MovedMany, type NotIn } from '@/lib/saved';
import { renameChangesKind, renamedPath, safeName } from '@/lib/workspace-resources';
import { askCell } from './ask';
import { cell } from './cell';
import { nameHere, type Naming } from './naming';
import { arrived } from './reveal';
import { stretchWent } from './stretch';
import { bareName } from './things';
import { awaySaid, fillIn, Told } from './words';

const t = lookup;
const nameIn = (path: string) => path.split('/').at(-1) ?? path;
const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
/** What files are picked under (things.ts). */
const keysOf = (paths: readonly string[]) => new Set(paths.map((path) => `f:${path}`));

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
export function newFolderFor(files: readonly OwnFile[], within: string = spaceRoot(), done?: (path: string) => void): void {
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
/** The same, written where it is read (naming.tsx); `bare`: there it is read without its ending, which stays. */
export function renameFile(file: OwnFile, of: Naming['of'], bare = false): void {
  const value = bare ? bareName(file.name) : file.name;
  const whole = (name: string) => (bare ? name + file.name.slice(value.length) : name);
  const goes = (name: string) => renamedPath(file.path, whole(name), false);
  nameHere({
    of, value, most: 200, stem: true, anew: true,
    check: (name) => { const to = goes(name); return !to ? null : renameChangesKind(file.path, to) ? t('libraryPage.keepEnding') : libraryWall().byPath.has(to) ? t('libraryPage.nameTaken') : null; },
    reads: (name) => { const to = nameIn(goes(name) ?? file.path); return bare ? bareName(to) : to; },
    run: (name) => nameFile(file, whole(name)),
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
export function renameFolder(path: string, of: Naming['of'], done?: (from: string, to: string) => void): void {
  const goes = (name: string) => renamedPath(path, name, true);
  nameHere({
    of, value: nameIn(path), most: 200, anew: true,
    check: (name) => { const to = goes(name); return to && libraryWall().dirs.includes(relOf(to)) ? t('libraryPage.nameTaken') : null; },
    reads: (name) => nameIn(goes(name) ?? path),
    run: (name) => nameFolder(path, name, done),
  });
}

/** Into the system's trash, and back where they were as this is undone (studio/server library-bin.mjs). */
const BIN: Bin = {
  send: (paths) => savedActions.throwAway(paths),
  back: async (ids) => { if ((await savedActions.putBack(ids)).failed.length) throw new Error('bin'); },
};
/** Out of the library, and left where they are on the disk. */
const LEFT: Bin = {
  send: async (paths) => {
    const left = new Set(await savedActions.leaveOut(paths));
    return { thrown: [...left].map((path) => ({ id: path, path })), failed: paths.filter((path) => !left.has(path)).map((path) => ({ path })), at: performance.now() };
  },
  back: (paths) => savedActions.leaveOut(paths, false),
};
/** What the system's trash did not take, and why: one is said by its name. */
function sayStayed(failed: Thrown['failed']): void {
  const refusal = failed.length === 1 ? recycleRefusalOf(failed[0]!.recycle) : null;
  sayError(refusal ? recycleRefusalWords(t, refusal) : t('libraryPage.trashFailed'));
}
/** These are shown nowhere any more. `into`: the system's trash, or left where they are. */
function out(paths: readonly string[], words: string, into: Bin = BIN): void {
  const back = throwOut(paths, into, (failed) => {
    /* after a while the way back is the system's own */
    if (into === BIN) setTimeout(() => forget(), UNDO_MS);
    if (!failed.length) return;
    forget();
    if (failed.length < paths.length) forget = say(fillIn(t('libraryPage.trashedSome'), { n: paths.length - failed.length, failed: failed.length }), { undo: back });
    else sayStayed(failed);
  });
  let forget = say(words, { undo: back });
}
/** What lies in a folder kept elsewhere is the person's own file on their own disk: whether it is only taken out of the library or thrown away as well is theirs to say (Leaving.tsx). */
export interface Leaving { name: string; n: number; /** what is said to be done to them, when only the list is meant and when the files are */ leave: () => void; bin: () => void }
export const leavingCell = cell<Leaving | null>(null);
/** The folder kept elsewhere that something lies in, if it does. */
const keptIn = (path: string): string | undefined => { const { links } = libraryWall(); return Object.keys(links).find((link) => path.startsWith(`${link}/`)); };
/** One's own files into the system's trash; one that is only pointed at (a link to a file elsewhere) is taken out, and stays where it is. The words said in a recording go with it. `sure`: it was asked already. */
export function trashFiles(files: readonly OwnFile[], sure = false): void {
  if (!files.length) return;
  const away = sure ? [] : files.filter((file) => keptIn(file.path));
  if (away.length) {
    const own = files.filter((file) => !away.includes(file));
    const paths = away.map((file) => file.path);
    leavingCell.set({
      name: nameIn(paths[0]!), n: away.length,
      bin: () => trashFiles(files, true),
      leave: () => {
        trashFiles(own, true);
        letGo(keysOf(paths));
        out(paths, fillIn(t(paths.length > 1 ? 'libraryPage.leftMany' : 'libraryPage.left'), { n: paths.length, name: nameIn(paths[0]!) }), LEFT);
      },
    });
    return;
  }
  const paths = files.map((file) => file.path);
  letGo(keysOf(paths));
  const said = files.every((file) => file.link) ? ['left', 'leftMany'] : ['trashed', 'trashedMany'];
  out(paths, fillIn(t(`libraryPage.${said[Number(files.length > 1)]}`), { n: files.length, name: nameIn(files[0]!.path) }));
}
/** A folder with all that is in it; one only pointed at is let go of, and stays where it is kept. */
export function trashFolder(path: string, sure = false): void {
  const { links, byPath } = libraryWall();
  const inside = [...byPath.values()].filter((file) => file.path.startsWith(`${path}/`));
  if (!sure && keptIn(path)) {
    leavingCell.set({ name: nameIn(path), n: 1, bin: () => trashFolder(path, true), leave: () => { letGo(keysOf(inside.map((file) => file.path))); out([path], fillIn(t('libraryPage.left'), { name: nameIn(path) }), LEFT); } });
    return;
  }
  letGo(keysOf(inside.map((file) => file.path)));
  out([path], fillIn(t(links[path] ? 'libraryPage.folderLetGo' : inside.length > 1 ? 'libraryPage.trashedFolder' : 'libraryPage.trashed'), { name: nameIn(path), n: inside.length }));
}
/** Something pointed at that is nowhere any more: no longer listed. */
export const letLost = (one: { path: string; name: string }): void => out([one.path], fillIn(t('libraryPage.letLostSaid'), { name: one.name }));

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

/** Where what came in is now: in the library, or still where it was, or copied from a card, which can then be taken out. */
function saidOfCame(landed: readonly string[], came: readonly CameIn[]): string {
  const words = { n: landed.length, name: nameIn(landed[0]!) };
  const cards = [...new Set(came.flatMap(({ card }) => card ?? []))];
  if (cards.length === 1 && came.every(({ card }) => card)) return fillIn(t('libraryPage.fromCard'), { ...words, card: cards[0]! });
  const stay = came.flatMap(({ stays }) => stays ?? []);
  if (!stay.length) return fillIn(t(landed.length > 1 ? 'libraryPage.joinedMany' : 'libraryPage.joined'), words);
  const disks = [...new Set(stay.map(diskOf))];
  if (stay.length < landed.length) return fillIn(t('libraryPage.joinedStay'), { ...words, stay: stay.length });
  if (landed.length > 1) return fillIn(t('libraryPage.joinedFolders'), words);
  return fillIn(t(disks[0] ? 'libraryPage.joinedOn' : 'libraryPage.joinedFolder'), { ...words, disk: disks[0] ?? '' });
}
/** What came in, with a way back, and what did not, with why when that is one and the same. `there`: what of it was in the library before, and stays. */
function sayBrought(landed: readonly string[], missed: readonly NotIn[], came: readonly CameIn[], there: ReadonlySet<string>): void {
  const whys = [...new Set(missed.map((one) => whyNot(one.error)))];
  const because = (what: string) => (whys.length === 1 && whys[0] ? fillIn(t('libraryPage.because'), { what, why: whys[0] }) : what);
  if (!landed.length) {
    if (missed.length) sayError(because(fillIn(t(missed.length > 1 ? 'libraryPage.joinFailedMany' : 'libraryPage.joinFailed'), { n: missed.length, name: nameIn(missed[0]!.name) })));
    return;
  }
  const fresh = [...new Set(landed)].filter((path) => !there.has(path));
  say(missed.length ? because(fillIn(t('libraryPage.joinedSome'), { n: landed.length, failed: missed.length })) : saidOfCame(landed, came), {
    /* what was only pointed at is let go of; what was kept goes to the system's trash */
    ...(fresh.length ? { undo: async () => { for (const path of fresh) if (await savedActions.unmake(path) !== 'ok') throw new Error('remove'); } } : {}),
  });
}

/**
 * Folders, which stay where they are and are pointed at, and files, which are kept in the library (that takes no room
 * where the disk allows) or stay as well, as the person has it in Settings; what is on a camera's card is copied, and
 * how far that is is said meanwhile. Each comes for itself: one that can not does not keep the rest out. Answers where
 * the files are.
 */
async function bringIn(folders: { paths: readonly string[]; into: string }, files: { names: readonly string[]; bring: (told: Bringing) => Promise<string[]> }, skipped: readonly string[] = []): Promise<{ linked: readonly string[]; kept: readonly string[] }> {
  const missed: NotIn[] = skipped.map(name => ({ name, error: '' }));
  const came: CameIn[] = [];
  const miss = (one: NotIn) => { missed.push(one); };
  const there = new Set<string>();
  const had = (path: string) => { there.add(path); };
  /* none of them came: the library is not there, or Studio itself did not answer */
  const none = (names: readonly string[]) => (error: unknown) => { for (const name of names) miss({ name, error: error instanceof Error ? error.message : '' }); return [] as string[]; };
  let hush = () => {};
  const told: Bringing = { failed: miss, there: had, came: (all) => { came.push(...all); }, card: (done, all) => { hush = say(fillIn(t('libraryPage.cardComing'), { done, all }), { busy: true }); } };
  const { linked, kept } = await saying(t('libraryPage.adding'), async () => ({
    linked: folders.paths.length ? await savedActions.bring([...folders.paths], folders.into, 'link', told).catch(none(folders.paths.map(nameIn))) : [],
    kept: files.names.length ? await files.bring(told).catch(none(files.names)) : [],
  }));
  hush();
  arrived([...linked, ...kept]);
  sayBrought([...linked, ...kept], missed, came, there);
  if (linked.length || kept.length) firstTime.did('put');
  return { linked, kept };
}
/** What is in a pack of one's own is given to others with it, so it is kept there whatever the person has chosen for files. */
const keepAs = (into: string) => (inOwnPacks(`${into}/`) ? 'auto' as const : 'own' as const);
/** Files of this computer, or a folder pointed at where it is kept, chosen in the system's dialog. Answers where they are. */
export async function chooseFiles(folder: boolean, into: string): Promise<readonly string[]> {
  const root = spaceRoot();
  const paths = await pickFromComputer(t(folder ? 'libraryPage.pickFolder' : 'libraryPage.pickFiles'), folder).catch(() => []);
  if (paths === 'no-dialog') { sayError(t('media.noDialog')); return []; }
  const { linked, kept } = folder ? await bringIn({ paths, into: root }, { names: [], bring: async () => [] })
    : await bringIn({ paths: [], into: root }, { names: paths.map(nameIn), bring: (told) => savedActions.bring(paths, into, keepAs(into), told) });
  return [...linked, ...kept];
}
/** What was dropped on the page: folders pointed at, files kept. Answers where the files are. */
export async function dropIn(files: File[], folders: File[], into: string, skipped: readonly string[] = []): Promise<readonly string[]> {
  const paths = folders.map((folder) => studioHost?.folders?.pathOf(folder) ?? '').filter(Boolean);
  return (await bringIn({ paths, into: spaceRoot() }, { names: files.map((file) => file.name), bring: (told) => importIntoSaved(files, into, () => {}, '', keepAs(into), told) }, skipped)).kept;
}
export { parentOf, nameIn };
