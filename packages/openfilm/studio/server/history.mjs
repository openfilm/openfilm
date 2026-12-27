// @ts-check
/**
 * A project's version history: a git repository of its own in `.openfilm/history`, read and written here in git's own
 * format (git-store.mjs), so it needs no git on the computer and a person's git reads it all the same. It never touches
 * a `.git` the folder may have (the person's or the agent's own repository).
 *
 * A version holds the project: every file of the folder that is not a video, a sound or a picture, nor larger than
 * UNUSED_MAX, the plugins' state in Studio's folder (a board), and what the plugins on keep (plugin-hooks.mjs `kept`:
 * the film library's film.html and every file it uses, media too) (history-files.mjs). So the pages, their code, data
 * and fonts, Studio's settings and markers of the film, and the agent's notes and scripts are all kept, however a page
 * names them; renders, frames and other takes are not, and history leaves them alone. Media is kept by its content
 * outside git, taking no room where that can be helped (history-store.mjs).
 *
 * It is git, shown plainly: the folder's changes against the version checked out, committed as a version when the person
 * saves, and every version drawn as a graph. Going back to one makes the folder hold its files (the footage it does not
 * use stays in the folder all the same: history-restore.mjs). What the folder held is a version first (`before-restore`,
 * on a line of its own), so nothing asks the person to save, and nothing is lost by going back, or by discarding the
 * changes. A version saved after going back goes on main from there; main's later versions stay, on a line of their own. What a version changed is also told in the film's terms (scenes and sounds
 * added, removed, edited: `summary`).
 *
 * Each version is a commit. Its message is the person's (or what kind of version it is) and trailers saying its kind:
 * `Openfilm-Version: named` and so on (Kind), and what it changed (`Openfilm-Summary`, JSON). A name given to one later
 * is beside the history (history-records.mjs), as a commit never changes. Histories of earlier editions had branches,
 * names as tags and changes parked on branches: their versions are listed too, and any of them can be gone back to.
 *
 * A version deleted can be recovered for a while; then its media goes for good (history-tidy.mjs).
 *
 * Every action takes an optional `onProgress` (history-store.mjs Progress) to say how far it is. How the history is
 * opened, put right and used by one action at a time is history-open.mjs.
 */
import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eachLimited } from './clone.mjs';
import { versionFiles } from './history-files.mjs';
import { acting, historyDir, reading } from './history-open.mjs';
import { readDeletedVersions, readNames, writeDeletedVersions, writeNames } from './history-records.mjs';
import { bringBack, broughtHere, heldIn, toTrash } from './history-restore.mjs';
import {
  HistoryError, disk, isFull, keepFiles, keptOrTrashed, lookAt, lookBefore, noRoom, openRepo, readVersion, removeFiles, safePath, sameAs, textOf, toWrite, writeFiles,
  writeTree,
} from './history-store.mjs';
import { historyHooks } from './plugin-hooks.mjs';

export { HistoryError };
export { UNUSED_MAX, versionFiles, workbenchState } from './history-files.mjs';

/** @typedef {import('./history-store.mjs').Repo} Repo @typedef {import('./history-store.mjs').Progress} Progress */
/** @typedef {import('./history-restore.mjs').Kept} Kept @typedef {import('./history-restore.mjs').Restored} Restored */
/** @typedef {{ onProgress?: Progress }} Options */
/**
 * Of an action that puts files back in the folder: `replacing` is called right before the first of them is touched, so by
 * none that is refused (what the plugins kept of those files is let go then: plugin-hooks.mjs `replaced`).
 * @typedef {{ replacing?: () => void }} Replacing
 */

/* ── what is there ───────────────────────────────────────────────────────── */

/** The version checked out (null: none yet), and the branch it is on (null: on its own, as git's detached HEAD). @param {Repo} repo */
async function headOf(repo) {
  const { ref, commit } = await repo.store.head();
  return { ref, commit: commit && await repo.store.commit(commit) ? commit : null };
}

/** @typedef {{ path: string, change: 'added' | 'modified' | 'deleted' }} Change */

/**
 * The folder now: the files a version made of it would hold (`holds`), and what of them the version `head` does not:
 * those added, changed, or gone (from the folder, or no longer used by the film). A file linked from a disk that is not
 * there now is neither; nor is one the film did not use when the version was made (inTheWay): nothing else changed, and
 * the folder has it as the version does.
 * @param {Repo} repo @param {string | null} head @param {Progress} [progress] @returns {Promise<{ holds: Map<string, number>, changes: Change[] }>}
 */
async function folderNow(repo, head, progress) {
  const closure = await versionFiles(repo.root);
  const was = head ? await readVersion(repo, head) : new Map();
  const paths = [...new Set([...closure.keys(), ...was.keys()])].filter(safePath).sort();
  /** @type {(Change['change'] | null)[]} */
  const said = [];
  let done = 0, beside = 0;
  await eachLimited(paths, 8, async (path, i) => {
    const entry = was.get(path);
    if (!entry) said[i] = 'added';
    else if (!closure.has(path)) {
      said[i] = (await lookAt(repo, path)).away ? null : 'deleted';
      if (said[i] && await sameAs(repo, path, entry)) beside += 1;
    } else said[i] = await sameAs(repo, path, entry) ? null : 'modified';
    progress?.({ phase: 'scan', done: ++done, total: paths.length });
  });
  const changes = paths.flatMap((path, i) => { const change = said[i]; return change ? [{ path, change }] : []; });
  return { holds: closure, changes: changes.length === beside ? [] : changes };
}

/**
 * The folder's files that putting `target` back writes over and a version made of the folder now would not hold: another
 * take under the same name, that the film does not use. They, and those that go (`going`), are kept with what the folder
 * holds (`also`), so that going back can itself be taken back; `changes`: what that version changes from `head`, them
 * included. `whole`: all of `target` is put back, so a file under a name of other letters' case goes, and is kept as it is.
 * @param {Repo} repo @param {string | null} head @param {{ holds: Map<string, number>, changes: Change[] }} now
 * @param {import('./history-store.mjs').Version} target @param {string[]} [going] @param {{ whole?: boolean }} [o] @returns {Promise<{ also: string[], changes: Change[] }>}
 */
async function inTheWay(repo, head, { holds, changes }, target, going = [], { whole = false } = {}) {
  const was = head ? await readVersion(repo, head) : new Map();
  const also = [...going];
  const plain = (/** @type {string} */ path) => path.normalize('NFC').toLowerCase();
  const held = new Map(whole ? [...holds.keys()].map((path) => [plain(path), path]) : []);
  for (const [path, entry] of target) {
    if (holds.has(path) || !safePath(path)) continue;
    const { st, link } = await lookAt(repo, path);
    if (!st || link || await sameAs(repo, path, entry)) continue;
    /* the very file the folder holds under a name of other letters' case */
    const other = held.get(plain(path)), its = other ? (await lookAt(repo, other)).st : null;
    if (its && its.ino === st.ino && its.dev === st.dev) continue;
    also.push(path);
  }
  /** @type {Change[]} */
  const more = [];
  for (const path of also) if (!(await sameAs(repo, path, was.get(path)))) more.push({ path, change: was.has(path) ? 'modified' : 'added' });
  return { also, changes: also.length ? [...changes.filter((c) => !also.includes(c.path)), ...more] : changes };
}

/**
 * What changed from `from` (a commit; null: nothing, the start) to `to` (a commit; null: the folder now), `paths` being
 * the files that changed between them, in the terms of the plugins on (plugin-hooks.mjs `summary`: the film's scenes
 * and sounds), and whether any of them says that is worth a version of its own (`changed`); with none to say, any
 * change is.
 * @param {Repo} repo @param {string | null} from @param {string | null} to @param {string[]} paths
 * @returns {Promise<{ summary: Record<string, unknown>, changed: boolean }>}
 */
async function summarize(repo, from, to, paths) {
  const at = (/** @type {string | null} */ rev) => async (/** @type {string} */ path) => {
    if (rev == null) return readFile(join(repo.root, path), 'utf8').catch(() => null);
    return textOf(repo, path, (await readVersion(repo, rev)).get(path));
  };
  const said = [];
  for (const hooks of await historyHooks(undefined, repo.root)) {
    if (!hooks.summary) continue;
    const told = await hooks.summary({ before: from ? at(from) : async () => null, after: at(to), paths });
    if (told) said.push(told);
  }
  /** @type {Record<string, unknown>} */
  const summary = {};
  for (const { changed: _changed, ...told } of said) Object.assign(summary, told);
  return { summary, changed: said.length ? said.some((told) => told.changed === true) : paths.length > 0 };
}

/**
 * @typedef {{ head: string | null, branch: string | null, changes: { count: number, summary: Record<string, unknown>, files: Change[] } | null, lost?: string[] }} Status
 *   `branch`: the branch checked out (null: a version checked out on its own, as git's detached HEAD)
 */

/** How many changed files a status lists (the count says how many there are). */
const LISTED = 500;
const branchName = (/** @type {string} */ ref) => ref.replace(/^refs\/heads\//, '');

/**
 * Where the history is: the version checked out (null: none yet), and what the folder holds that it does not: the
 * files added, modified and deleted, and what that does in the plugins' terms (`summary`: the film's scenes and
 * sounds; null: nothing). A project never saved holds all it has as changes. `lost`: the files a plugin needs that are
 * gone though the version checked out holds it (lostNow: the film library's film.html), and restoreLost is how it
 * comes back; a project with no film yet has none to lose.
 * @param {string} root @param {Options} [o] @returns {Promise<Status>}
 */
export function status(root, o) {
  return reading(root, async (repo) => {
    const { ref, commit: head } = await headOf(repo);
    const { changes: files } = await folderNow(repo, head);
    const changes = files.length
      ? { count: files.length, summary: (await summarize(repo, head, null, files.map((p) => p.path))).summary, files: files.slice(0, LISTED) }
      : null;
    const lost = await lostNow(repo, head);
    return { head, branch: head ? (ref ? branchName(ref) : null) : 'main', changes, ...(lost.length ? { lost } : {}) };
  }, o);
}

/**
 * What a plugin needs that is gone from the folder though the version checked out holds it (plugin-hooks.mjs `lost`:
 * the film library's film.html): a version saved now would lose it. A project with no film yet has none to lose.
 * @param {Repo} repo @param {string | null} head @returns {Promise<string[]>}
 */
async function lostNow(repo, head) {
  const held = async (/** @type {string} */ path) => Boolean(head && (await readVersion(repo, head)).has(path));
  const out = [];
  for (const hooks of await historyHooks()) {
    if (hooks.lost && await hooks.lost(repo.root, { held })) out.push(...(hooks.restorable ?? [hooks.id]));
  }
  return out;
}

/**
 * What a version is, as its trailer says: `named` (saved by the person with a message), `saved` (by the person,
 * without one), `auto` (on its own while they worked), `agent` (on its own before an agent's turn), `before-restore`
 * (what the folder held before the person went back to a version, or discarded the changes), `upgrade` (what an
 * earlier history did not keep, added when it was brought up to date), `parked` (changes an earlier edition left on a
 * branch); `restore` from an edition that saved a version to restore one. A commit with no trailer is the person's, named
 * by its message.
 * @typedef {'named' | 'saved' | 'auto' | 'agent' | 'before-restore' | 'restore' | 'upgrade' | 'parked'} Kind
 */
const KINDS = new Set(['named', 'saved', 'auto', 'agent', 'before-restore', 'restore', 'upgrade', 'parked']);

/** The subject a version of `kind` gets when the person gave it no message (what plain git shows of it). */
const SUBJECT = { saved: 'Saved version', auto: 'Auto-saved', agent: 'Before agent\'s turn', 'before-restore': 'Before going back', upgrade: 'Kept all the project\'s files' };

/** What a version changed, in short: how many files, and in the plugins' terms. @typedef {{ files: number } & Record<string, unknown>} Told */

/** A version's message: its subject, then the trailers saying its kind and what it changed. */
const messageOf = (/** @type {Kind} */ kind, /** @type {string} */ text, /** @type {Told} */ told) =>
  `${text || SUBJECT[/** @type {keyof typeof SUBJECT} */ (kind)] || kind}\n\nOpenfilm-Version: ${kind}\nOpenfilm-Summary: ${JSON.stringify(told)}\n`;

/* a name an earlier edition gave a version: a tag on it, `v-<the name, base64url>[.<the version's first hex>]` */
const decodeName = (/** @type {string} */ tag) => (tag.startsWith('v-') ? Buffer.from(tag.slice(2).split('.')[0], 'base64url').toString('utf8') : tag);

/**
 * A commit's message as it is shown: a commit Studio's earlier editions made says what it was in their words
 * (`studio: named "Final"`), shown as the name the person gave it.
 */
function shownMessage(/** @type {string} */ subject) {
  const named = /^studio: named "(.*)"$/.exec(subject);
  return named ? named[1] : subject;
}

/** What kind of version a commit is, and the name its message gives it. @param {import('./git-store.mjs').Commit} commit @returns {{ kind: Kind, own: string }} */
export function kindOf({ subject, body }) {
  const said = /^Openfilm-Version: (\S+)$/m.exec(body)?.[1] ?? '';
  const parked = /^parked: (.*)$/.exec(subject);
  const kind = /** @type {Kind} */ (KINDS.has(said) ? said : parked ? 'parked' : 'named');
  return { kind, own: kind === 'named' ? shownMessage(subject) : kind === 'parked' ? (parked?.[1] ?? '') : '' };
}

/** @returns {Told | null} */
function toldIn(/** @type {string} */ body) {
  const text = /^Openfilm-Summary: (\{.*\})$/m.exec(body)?.[1];
  try { const told = text ? JSON.parse(text) : null; return typeof told?.files === 'number' ? told : null; } catch { return null; }
}

/** The names versions have: those of an earlier edition's tags, and those given to one after it was saved. @param {Repo} repo @returns {Promise<Map<string, string>>} */
export async function namesOf(repo) {
  /** @type {Map<string, string>} */
  const names = new Map();
  for (const { name, oid } of await repo.store.refs('refs/tags/')) {
    const commit = await repo.store.peel(oid);
    if (commit) names.set(commit, decodeName(name.slice('refs/tags/'.length)));
  }
  for (const [commit, name] of await readNames(repo.gitDir)) names.set(commit, name);
  return names;
}

/**
 * Every version, by id: on any branch, checked out, on a line a later save moved aside (`kept`), or parked by an
 * earlier edition.
 * @param {Repo} repo
 */
export async function everyVersion(repo) {
  const { store } = repo;
  const branches = await store.refs('refs/heads/');
  const refs = [...branches, ...await store.refs('refs/openfilm/kept/'), ...await store.refs('refs/openfilm/parked/')];
  const tips = [(await store.head()).commit, ...refs.map((r) => r.oid)].filter((oid) => oid != null);
  const all = await store.reach(tips);
  /* a version lost on the disk cuts off those before it: found by where the branches were */
  if ([...all.values()].some((c) => c.parents.some((p) => !all.has(p)))) {
    for (const { name } of branches) tips.push(...(await store.reflog(name)).map((m) => m.to));
    return store.reach(tips);
  }
  return all;
}

/**
 * The versions as they are listed: the newest first, none before one made from it (git's date order).
 * @param {Map<string, import('./git-store.mjs').Commit>} all @returns {import('./git-store.mjs').Commit[]}
 */
function inOrder(all) {
  /** @type {Map<string, number>} how many made from each are still to come */
  const waits = new Map();
  for (const c of all.values()) for (const p of c.parents) waits.set(p, (waits.get(p) ?? 0) + 1);
  const later = (/** @type {import('./git-store.mjs').Commit} */ a, /** @type {import('./git-store.mjs').Commit} */ b) => a.at - b.at;
  /* what can come next, the newest last */
  const next = [...all.values()].filter((c) => !waits.get(c.oid)).reverse().sort(later);
  /** @type {import('./git-store.mjs').Commit[]} */
  const out = [];
  for (let c = next.pop(); c; c = next.pop()) {
    out.push(c);
    for (const p of c.parents) {
      const left = (waits.get(p) ?? 1) - 1;
      waits.set(p, left);
      const parent = left ? null : all.get(p);
      if (!parent) continue;
      let low = 0, high = next.length;
      while (low < high) { const mid = (low + high) >> 1; if (next[mid].at <= parent.at) low = mid + 1; else high = mid; }
      next.splice(low, 0, parent);
    }
  }
  return out;
}

/** The versions before `id` that are shown: past those deleted. @param {Map<string, { parents: string[] }>} removed @returns {(id: string) => string[]} */
const shownBefore = (removed) => (id) => {
  const pending = [id], seen = new Set();
  /** @type {string[]} */
  const found = [];
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    const entry = removed.get(next);
    if (entry) pending.push(...[...entry.parents].reverse()); else found.push(next);
  }
  return found;
};

/**
 * @typedef {{ commit: string, parents: string[], at: number, kind: Kind, name: string, restored: string | null, told?: Told, deletedAt?: number }} Version
 *   `name`: the person's message, or the name they gave it later ('' when there is none: it is told by its kind);
 *   `restored`: the version a `restore` of an earlier edition brought back; `told`: what it changed, when it says so;
 *   `deletedAt`: when it was deleted (of the deleted ones)
 */

/**
 * The versions of the project, newest first, `limit` of them (more: there are older ones), each with its parents, so
 * they draw as a graph; or those deleted that can still be recovered.
 * @param {string} root @param {{ limit?: number, deleted?: boolean, includeDeletedCount?: boolean } & Options} [options] @returns {Promise<{ versions: Version[], more: boolean, deletedCount?: number }>}
 */
export function log(root, { limit = 50, deleted = false, includeDeletedCount = false, onProgress } = {}) {
  return reading(root, async (repo) => {
    const { commit: head } = await headOf(repo);
    if (!head) return { versions: [], more: false, ...(includeDeletedCount ? { deletedCount: 0 } : {}) };
    const removed = await readDeletedVersions(repo.gitDir);
    removed.delete(head);
    const recoverable = [...removed].filter(([, r]) => !r.purged).map(([id]) => id);
    const extra = includeDeletedCount ? { deletedCount: recoverable.length } : {};
    if (deleted && !recoverable.length) return { versions: [], more: false, ...extra };
    const names = await namesOf(repo);
    /** @type {import('./git-store.mjs').Commit[]} */
    let list;
    if (deleted) {
      list = (await Promise.all(recoverable.map((id) => repo.store.commit(id)))).filter((c) => c != null).sort((a, b) => b.at - a.at);
    } else list = inOrder(await everyVersion(repo)).filter((c) => !removed.has(c.oid));
    const before = shownBefore(removed);
    const versions = list.slice(0, limit).map((c) => {
      const { kind, own } = kindOf(c);
      const told = toldIn(c.body);
      /** @type {Version} */
      const version = {
        commit: c.oid, parents: deleted ? c.parents : [...new Set(c.parents.flatMap(before))], at: c.at, kind, name: names.get(c.oid) ?? own,
        restored: /^Openfilm-Restored: ([0-9a-f]+)$/m.exec(c.body)?.[1] ?? null, ...(told ? { told } : {}),
      };
      if (deleted) version.deletedAt = removed.get(c.oid)?.at;
      return version;
    });
    return { versions, more: list.length > limit, ...extra };
  }, { onProgress });
}

/** What differs between two versions' files. @param {import('./history-store.mjs').Version} was @param {import('./history-store.mjs').Version} now @returns {Change[]} */
function differences(was, now) {
  /** @type {Change[]} */
  const files = [];
  for (const [path, entry] of now) {
    const before = was.get(path);
    if (!before) files.push({ path, change: 'added' });
    else if (before.oid !== entry.oid) files.push({ path, change: 'modified' });
  }
  for (const path of was.keys()) if (!now.has(path)) files.push({ path, change: 'deleted' });
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** The version shown before `commit`, a deleted one passed over: what it is compared with. @param {Repo} repo @param {string} commit @returns {Promise<string | null>} */
async function idBefore(repo, commit) {
  const removed = await readDeletedVersions(repo.gitDir);
  return ((await repo.store.commit(commit))?.parents ?? []).flatMap(shownBefore(removed))[0] ?? null;
}

/**
 * What a version changed from the one shown before it (none: all it holds is added): its files, and in the plugins'
 * terms.
 * @param {string} root @param {string} commit @returns {Promise<{ files: Change[], summary: Record<string, unknown> }>}
 */
export function versionChanges(root, commit) {
  return reading(root, async (repo) => {
    const full = await resolveCommit(repo, commit);
    const from = await idBefore(repo, full);
    const files = differences(from ? await readVersion(repo, from) : new Map(), await readVersion(repo, full));
    return { files, summary: (await summarize(repo, from, full, files.map((f) => f.path))).summary };
  });
}

/* ── changing it ─────────────────────────────────────────────────────────── */

/** A version the person named, as the history knows it: its full id, or a 404. @param {Repo} repo @param {unknown} rev */
async function resolveCommit(repo, rev) {
  if (typeof rev !== 'string' || !/^[0-9a-f]{7,64}$/.test(rev)) throw new HistoryError('which version?', 400, 'none');
  const full = await repo.store.named(rev);
  if (!full) throw new HistoryError('no such version', 404, 'none');
  const deleted = (await readDeletedVersions(repo.gitDir)).get(full);
  if (deleted && full !== (await headOf(repo)).commit) throw new HistoryError(deleted.purged ? 'this version is gone' : 'this version was deleted; recover it first', 409, deleted.purged ? 'none' : 'deleted');
  return full;
}

/** The versions selected, each with its parents: all of them known, before any record changes. @param {Repo} repo @param {unknown} commits @returns {Promise<Map<string, string[]>>} */
async function selectedCommits(repo, commits) {
  if (!Array.isArray(commits) || !commits.length || commits.length > 1000 || !commits.every((id) => typeof id === 'string' && /^[0-9a-f]{7,64}$/.test(id))) throw new HistoryError('select 1 to 1000 versions', 400, 'selection');
  /** @type {Map<string, string[]>} */
  const found = new Map();
  for (const id of new Set(/** @type {string[]} */ (commits))) {
    const full = await repo.store.named(id);
    const commit = full ? await repo.store.commit(full) : null;
    if (!commit) throw new HistoryError('no such version', 404, 'none');
    found.set(commit.oid, commit.parents);
  }
  return found;
}

/**
 * Move selected versions out of the history shown. They stay recoverable for a while (history-tidy.mjs); no file of the
 * folder and no branch moves.
 * @param {string} root @param {unknown} commits
 */
export function deleteVersions(root, commits) {
  return acting(root, async (repo) => {
    const found = await selectedCommits(repo, commits);
    if (found.has((await headOf(repo)).commit ?? '')) throw new HistoryError('the version currently in use cannot be deleted', 409, 'current');
    const removed = await readDeletedVersions(repo.gitDir);
    for (const [id, parents] of found) if (!removed.has(id)) removed.set(id, { at: Date.now(), parents });
    await writeDeletedVersions(repo.gitDir, removed);
    return { commits: [...found.keys()] };
  });
}

/** Recover deleted versions, without going back to them or changing any file. @param {string} root @param {unknown} commits */
export function recoverVersions(root, commits) {
  return acting(root, async (repo) => {
    const found = await selectedCommits(repo, commits);
    const removed = await readDeletedVersions(repo.gitDir);
    if ([...found.keys()].some((id) => removed.get(id)?.purged)) throw new HistoryError('this version is gone', 409, 'none');
    for (const id of found.keys()) removed.delete(id);
    await writeDeletedVersions(repo.gitDir, removed);
    return { commits: [...found.keys()] };
  });
}

const cleanName = (/** @type {unknown} */ text) => String(text ?? '').trim().replace(/\s+/g, ' ').slice(0, 200);

/** Give a version a name, or another one; '' takes it away. @param {string} root @param {string} commit @param {unknown} name */
export function nameVersion(root, commit, name) {
  return acting(root, async (repo) => {
    const full = await resolveCommit(repo, commit);
    const names = await readNames(repo.gitDir);
    names.set(full, cleanName(name));
    await writeNames(repo.gitDir, names);
    return { commit: full, name: names.get(full) ?? '' };
  });
}

/**
 * Commit the folder as a version. On a branch, it goes on it. On a version checked out on its own (detached), it goes
 * on main from there, as the newest; main's versions after that one stay in the history, on a line of their own
 * (`refs/openfilm/kept/<its tip>`), and main is checked out again. `beside`: on a line of its own from the start, what is
 * checked out staying so; `also`: with these files, that a version does not hold by itself (inTheWay). Null when the
 * folder holds the version checked out.
 * @param {Repo} repo @param {Kind} kind @param {string} text
 * @param {{ changes: Change[], beside?: boolean, also?: string[], progress?: Progress, unkept?: (path: string) => void }} o
 */
async function commitFolder(repo, kind, text, { changes, beside = false, also = [], progress, unkept }) {
  const { store } = repo;
  const { ref, commit: head } = await headOf(repo);
  const was = head ? await readVersion(repo, head) : null;
  const files = new Set([...(await versionFiles(repo.root)).keys(), ...also]);
  /* what is linked from a disk that is not there now stays in the version, as it was */
  for (const path of was?.keys() ?? []) if (!files.has(path) && (await lookAt(repo, path)).away) files.add(path);
  const tree = await writeTree(repo, await keepFiles(repo, files, was, { progress, unkept }));
  if (head && tree === (await store.commit(head))?.tree) return null;
  const { summary } = await summarize(repo, head, null, changes.map((c) => c.path));
  const commit = await store.writeCommit({ tree, parents: head ? [head] : [], message: messageOf(kind, text, { files: changes.length, ...summary }) });
  const message = `${kind}: ${text || kind}`;
  if (beside) await store.setRef(`refs/openfilm/kept/${commit}`, commit);
  else if (ref || !head) await store.setRef(ref ?? 'refs/heads/main', commit, { was: head, message });
  else {
    const main = await store.ref('refs/heads/main');
    if (main && !(await store.isAncestor(main, commit))) await store.setRef(`refs/openfilm/kept/${main}`, main);
    await store.setRef('refs/heads/main', commit, { was: main, message });
    await store.setHead({ ref: 'refs/heads/main' }, message);
  }
  return commit;
}

/**
 * Commit the folder as a version. By the person: `message` is theirs (none: 'saved'); with nothing changed it is
 * refused ('nothing'). On its own (`kind` 'auto' or 'agent'): null unless a plugin says what changed is worth one
 * (summarize `changed`: the film's picture or sound, not notes alone). Returns the version. Without a file a plugin
 * needs that the version checked out holds (lostNow: the film library's film.html), refused ('lost'), and on
 * its own, null: restoreLost brings it back first. A project with no film yet is saved as it is. `unkept`: hears the
 * files the version knows but could not keep (history-store.mjs keepFiles).
 * @param {string} root @param {{ message?: string, kind?: 'auto' | 'agent', unkept?: (path: string) => void } & Options} [o] @returns {Promise<string | null>}
 */
export function saveVersion(root, { message = '', kind, unkept, onProgress } = {}) {
  return acting(root, async (repo, progress) => {
    const { commit: head } = await headOf(repo);
    const lost = await lostNow(repo, head);
    if (lost.length) {
      if (kind) return null;
      throw new HistoryError(`${lost.join(', ')} is missing, so there is nothing to save: restore it first`, 409, 'lost');
    }
    const text = cleanName(message);
    const { changes } = await folderNow(repo, head);
    /* on its own, only when the plugins say it changed what they make (the film's picture or sound): notes, logs and
       scripts an agent writes, or markers, are kept with the next version, not one of their own */
    if (kind && (!changes.length || !(await summarize(repo, head, null, changes.map((c) => c.path))).changed)) return null;
    const saved = head && !changes.length ? null : await commitFolder(repo, kind ?? (text ? 'named' : 'saved'), kind ? '' : text, { changes, progress, unkept });
    if (!saved && !kind) throw new HistoryError('nothing changed since the version checked out', 409, 'nothing');
    return saved;
  }, { onProgress });
}

/**
 * The versions that hold the folder as it is now: the one checked out, and when something differs from it, or is in the
 * way of `to`, before it one saved now, on a line of its own (`exact`: the first of them holds all of it); and the files
 * such a version holds (`holds`). With `discard`, one that cannot be saved (a full disk) stops nothing: what the history
 * does not have goes to the trash (history-restore.mjs).
 * @param {Repo} repo @param {string | null} head @param {string} to @param {{ discard?: boolean, progress?: Progress }} o
 */
async function keptFirst(repo, head, to, { discard, progress }) {
  const now = await folderNow(repo, head);
  const target = await readVersion(repo, to);
  /* footage going back put in the folder goes again, whether the film uses it now or not */
  const going = (await broughtHere(repo)).filter((path) => !now.holds.has(path) && !target.has(path));
  const { also, changes } = await inTheWay(repo, head, now, target, going, { whole: true });
  const own = head ? [head] : [], holds = [...now.holds.keys(), ...going];
  if (!changes.length) return { from: own, exact: own.length > 0, holds, before: null };
  try {
    const before = await commitFolder(repo, 'before-restore', '', { changes, also, beside: true, progress });
    return { from: before ? [before, ...own] : own, exact: true, holds, before };
  } catch (e) {
    if (discard) return { from: own, exact: false, holds, before: null };
    if (!isFull(e)) throw e;
    /* said for what it is: going on without keeping it is the person's to choose (`discard`) */
    const { needs = 0, free = await disk.free(repo.root) } = /** @type {{ needs?: number, free?: number }} */ (/** @type {HistoryError} */ (e).extra ?? {});
    throw noRoom(needs, free, { keeping: true });
  }
}

/**
 * Discard the changes: the folder as the version checked out holds it. They are kept as a version first (`before`), on a
 * line of its own. Returns what could not be found, written or taken away (history-restore.mjs Restored).
 * @param {string} root @param {{ discard?: boolean } & Replacing & Options} [o] @returns {Promise<Restored & { before: string | null }>}
 */
export function discardChanges(root, { discard = false, replacing, onProgress } = {}) {
  return acting(root, async (repo, progress) => {
    const { commit: head } = await headOf(repo);
    if (!head) throw new HistoryError('nothing is saved yet, so there is nothing to go back to', 409, 'nothing');
    const { before, ...now } = await keptFirst(repo, head, head, { discard, progress });
    return { ...await bringBack(repo, { ...now, to: head, head: null, replacing, progress }), before };
  }, { onProgress });
}

/**
 * Go back to `commit`, or on to it: the folder holds its files (history-restore.mjs), and it is where the next version
 * goes on from. The branch whose tip it is is checked out; any other version, on its own (detached). What the folder
 * held that no version did is kept as one first (`before`), on a line of its own; when that cannot be done, refused,
 * unless `discard`. Returns the version, and what could not be found, written or taken away.
 * @param {string} root @param {string} commit @param {{ discard?: boolean } & Replacing & Options} [o] @returns {Promise<Restored & { commit: string, before: string | null }>}
 */
export function checkoutVersion(root, commit, { discard = false, replacing, onProgress } = {}) {
  return acting(root, async (repo, progress) => {
    const full = await resolveCommit(repo, commit);
    const { commit: head } = await headOf(repo);
    const { before, ...now } = await keptFirst(repo, head, full, { discard, progress });
    const tips = (await repo.store.refs('refs/heads/')).filter((r) => r.oid === full).map((r) => r.name);
    const branch = tips.includes('refs/heads/main') ? 'refs/heads/main' : tips[0];
    return { commit: full, before, ...await bringBack(repo, { ...now, to: full, head: branch ? { ref: branch } : { commit: full }, replacing, progress }) };
  }, { onProgress });
}

/** What the last `restoreFiles` put in each project's folder. @type {Map<string, import('./history-store.mjs').Version>} */
const put = new Map();

/**
 * Put files back as version `commit` has them (one it deleted: as the version shown before it has it), and leave every
 * other file, and the version checked out, as they are. What they hold now is kept as a version first, when no version has it. `exact`:
 * as that version has them, so one it does not have goes: what a file put back is taken back with.
 * @param {string} root @param {string} commit @param {string[]} paths @param {{ exact?: boolean } & Replacing & Options} [o]
 * @returns {Promise<Restored & { commit: string, written: string[], before: string | null }>}
 */
export function restoreFiles(root, commit, paths, { exact = false, replacing, onProgress } = {}) {
  return acting(root, async (repo, progress) => {
    if (!Array.isArray(paths) || !paths.length || !paths.every((path) => typeof path === 'string' && safePath(path))) throw new HistoryError('which files?', 400, 'not-in-version');
    const full = await resolveCommit(repo, commit);
    const version = await readVersion(repo, full);
    const parent = exact ? null : await idBefore(repo, full);
    const earlier = parent ? await readVersion(repo, parent) : null;
    /** @type {import('./history-store.mjs').Version} */
    const wanted = new Map();
    /** @type {Set<string>} */
    const goes = new Set();
    for (const path of paths) {
      const entry = version.get(path) ?? earlier?.get(path);
      if (entry) wanted.set(path, entry);
      else if (exact) goes.add(path);
      else throw new HistoryError(`that version has no ${path}`, 409, 'not-in-version');
    }
    const { commit: head } = await headOf(repo);
    const { also, changes } = await inTheWay(repo, head, await folderNow(repo, head), wanted);
    const before = changes.some((c) => wanted.has(c.path) || goes.has(c.path)) ? await commitFolder(repo, 'before-restore', '', { changes, also, beside: true, progress }) : null;
    const was = await heldIn(repo, [before, head].filter((id) => id != null));
    /* footage no version made since holds, that this put there a moment ago: it has it from a version */
    for (const path of goes) { const entry = put.get(repo.gitDir)?.get(path); if (entry && !was.has(path)) was.set(path, entry); }
    await lookBefore(repo, await toWrite(repo, wanted), { was, goes });
    /** @type {Kept[]} */
    const kept = [];
    const trash = (/** @type {string} */ rel) => toTrash(root, rel, kept);
    replacing?.();
    const stuck = await removeFiles(repo, goes, was, trash);
    const done = await writeFiles(repo, wanted, { progress, over: keptOrTrashed(repo, was, trash) });
    put.set(repo.gitDir, new Map([...wanted].filter(([path]) => done.written.includes(path))));
    return { commit: full, before, kept, ...done, failed: [...stuck, ...done.failed] };
  }, { onProgress });
}

/**
 * What a plugin needs is gone (lostNow: the film library's film.html): put back only that, as version `commit` has it.
 * Every other file stays as it is (none written over, none to the trash: an agent's other work is kept), and the
 * version checked out does not change. Refused when nothing such is missing ('dirty': restoring the version is then
 * the way) or the version has none of it ('not-in-version').
 * @param {string} root @param {string} commit @param {Replacing & Options} [o]
 */
export function restoreLost(root, commit, { replacing, onProgress } = {}) {
  return acting(root, async (repo, progress) => {
    const full = await resolveCommit(repo, commit);
    const restorable = (await historyHooks()).flatMap((hooks) => hooks.restorable ?? []);
    const gone = restorable.filter((path) => !statSync(join(root, path), { throwIfNoEntry: false })?.isFile());
    if (!gone.length) throw new HistoryError(`${restorable.join(', ') || 'nothing'} is there: restore the whole version instead`, 409, 'dirty');
    const version = await readVersion(repo, full);
    const back = gone.filter((path) => version.has(path));
    if (!back.length) throw new HistoryError(`that version has no ${gone.join(', ')}`, 409, 'not-in-version');
    replacing?.();
    const { missing, failed } = await writeFiles(repo, version, { paths: back, progress });
    if (missing.length) throw new HistoryError(`${missing.join(', ')} cannot be read in that version: its record on the disk is damaged`, 500, 'damaged');
    if (failed.length) throw new HistoryError(`${failed[0].path} could not be written: ${failed[0].error}`, 500);
    return { commit: full };
  }, { onProgress });
}

/** Where the texts of merges are kept aside, one ref each: no list of versions reads them (everyVersion). */
export const MERGES_REFS = 'refs/openfilm/merges/';
/** How many are kept per project: the oldest go (and their texts, once the history is tidied). */
export const MERGES_KEPT = 50;

/**
 * Keep `files` (a name and its text or bytes each) aside in the history, out of every list of versions: a commit of its own
 * with `message`, under MERGES_REFS by the time it was made, the last MERGES_KEPT kept. What a merge of the person's
 * edits over an agent's write read and wrote (person-edits.mjs), so a merge can always be undone by hand:
 * `git --git-dir .openfilm/history for-each-ref refs/openfilm/merges`, then `git show <ref>:agent.html`. It waits for no
 * history action (objects and refs of its own are written safely beside one); a history not made yet is made first,
 * in turn, as saving a version would.
 * @param {string} root @param {Record<string, string | Buffer>} files @param {string} message
 */
export async function keepAside(root, files, message) {
  if (!existsSync(join(historyDir(root), 'HEAD'))) await acting(root, async () => {});
  const { store } = openRepo(root, historyDir(root));
  const names = Object.keys(files);
  const blobs = await store.writeMany(names.map((name) => ({ type: 'blob', data: Buffer.from(files[name]) })));
  const tree = await store.writeTree(names.map((name, i) => [name, { mode: '100644', oid: blobs[i] }]));
  const commit = await store.writeCommit({ tree, message: message.slice(0, 2000) });
  await store.setRef(`${MERGES_REFS}${String(Date.now()).padStart(15, '0')}-${commit.slice(0, 8)}`, commit);
  const refs = await store.refs(MERGES_REFS);
  if (refs.length > MERGES_KEPT) await store.deleteRefs(refs.slice(0, refs.length - MERGES_KEPT).map((r) => r.name));
  return commit;
}

/**
 * Put `commit`'s files in the folder `into` (a new project's, or a preview: `share`, only ever read): a copy of that
 * version, to try another way from it. Returns the media that could not be found, and what could not be written.
 * @param {string} root @param {string} commit @param {string} into @param {{ share?: boolean } & Options} [o]
 */
export function copyVersion(root, commit, into, { share, onProgress } = {}) {
  return acting(root, async (repo, progress) => {
    const version = await readVersion(repo, await resolveCommit(repo, commit));
    const there = openRepo(into, repo.gitDir);
    there.media = repo.media;
    const { missing, failed } = await writeFiles(there, version, { progress, also: [repo], share, apart: !share });
    await there.hashes.save();
    return { missing, failed };
  }, { onProgress });
}
