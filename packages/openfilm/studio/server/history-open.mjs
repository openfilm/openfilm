// @ts-check
/**
 * A project's version history (`.openfilm/history`, a git repository of its own), opened: made on first use, brought up to
 * date when an earlier Studio made it, put right when something damaged it, and used by one action at a time.
 *
 * What is put right, each without a word when nothing is lost by it: a file of git's a computer without power left empty
 * (`HEAD`, a branch) or a newest version that does not read, and the branch is back at the last one that does; a
 * folder a copy or a sync left out; a version being put back when the computer stopped (history-restore.mjs); a history
 * whose project moved, or that was left between its two names as it was brought up to date (history-migrate.mjs).
 *
 * A folder a cloud keeps in step brings its files in any order, over hours: a newest version that does not read may only
 * not be here yet. It is noted (`lost-versions.json`), the branch goes on to it once it is, and until then nothing of
 * the history is thrown away (history-tidy.mjs).
 *
 * A folder from elsewhere (a film downloaded or cloned) can bring a `.openfilm/history` of its own, with settings that
 * would have git run commands should a person run it there. One that is not Studio's own making is put aside.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { folderIn, whenFree, writeAtomic } from './atomic.mjs';
import { GitStoreError } from './git-store.mjs';
import { versionFiles } from './history-files.mjs';
import { queued, withHistoryLock } from './history-lock.mjs';
import { FORMAT, betweenNames, formatOf, markFormat, marked, migrateHistory, takePlace, upgradeHistory } from './history-migrate.mjs';
import { LOST_MS, readLostVersions, writeLostVersions } from './history-records.mjs';
import { finishRestore, restoreUnfinished } from './history-restore.mjs';
import { HistoryError, disk, isFull, noRoom, openRepo, settleRepo } from './history-store.mjs';
import { TOOL_DIR } from './projects.mjs';

/** @typedef {import('./history-store.mjs').Repo} Repo @typedef {import('./history-store.mjs').Progress} Progress */
/** @typedef {{ onProgress?: Progress }} Options */

export const historyDir = (/** @type {string} */ root) => join(root, TOOL_DIR, 'history');

/* ── whose it is ─────────────────────────────────────────────────────────── */

/** The settings a history Studio made has: its own, and those `git init` writes. */
const OWN_SETTINGS = new Set(['core.repositoryformatversion', 'core.filemode', 'core.bare', 'core.logallrefupdates', 'core.worktree',
  'core.ignorecase', 'core.precomposeunicode', 'core.symlinks', 'core.autocrlf', 'commit.gpgsign', 'extensions.objectformat', 'extensions.refstorage']);

const configOf = (/** @type {string} */ gitDir) => { try { return readFileSync(join(gitDir, 'config'), 'utf8'); } catch { return null; } };

/** Whether the history in `gitDir` has Studio's settings only (and takes none from elsewhere). None yet counts. */
function ownHistory(/** @type {string} */ gitDir) {
  if (existsSync(join(gitDir, 'commondir'))) return false;
  const text = configOf(gitDir);
  if (text == null) return true;
  let section = '';
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    const header = /^\[([A-Za-z0-9.-]+)\]\s*(.*)$/.exec(line);
    if (header) { section = header[1].toLowerCase(); line = header[2]; }
    else if (line.startsWith('[')) return false;
    if (!line || /^[#;]/.test(line)) continue;
    const key = /^([A-Za-z][A-Za-z0-9-]*)\s*(?:=|$)/.exec(line)?.[1];
    if (!key || line.endsWith('\\') || !OWN_SETTINGS.has(`${section}.${key.toLowerCase()}`)) return false;
  }
  return true;
}

/** A path as git's settings say one. */
const quoted = (/** @type {string} */ path) => `"${path.replace(/(["\\])/g, '\\$1')}"`;

/**
 * The settings of a history made here. They are git's defaults, but that it never changes a file's line endings; so a
 * person's `git --git-dir` works on it. `table`: its refs are in git's table of them (plainRefs).
 */
const settings = (/** @type {string} */ root, /** @type {'sha1' | 'sha256'} */ algo = 'sha1', table = false) => `[core]
\trepositoryformatversion = ${algo === 'sha256' || table ? 1 : 0}
\tfilemode = ${process.platform !== 'win32'}
\tbare = false
\tlogallrefupdates = true
\tworktree = ${quoted(root)}
\tautocrlf = false
[commit]
\tgpgsign = false
${algo === 'sha256' || table ? '[extensions]\n' : ''}${algo === 'sha256' ? '\tobjectformat = sha256\n' : ''}${table ? '\trefstorage = reftable\n' : ''}`;

/** The kind of id a history's objects have, by their files' names: for one whose settings are lost. @returns {'sha1' | 'sha256'} */
function idsOf(/** @type {string} */ gitDir) {
  const names = (/** @type {string[]} */ ...dir) => { try { return readdirSync(join(gitDir, 'objects', ...dir)); } catch { return []; } };
  for (const name of names()) {
    if (name !== 'pack' && !/^[0-9a-f]{2}$/.test(name)) continue;
    for (const file of names(name)) {
      const id = name === 'pack' ? /^pack-([0-9a-f]+)\.idx$/.exec(file)?.[1] : /^[0-9a-f]+$/.test(file) ? name + file : null;
      if (id?.length === 64) return 'sha256';
      if (id?.length === 40) return 'sha1';
    }
  }
  return 'sha1';
}

/** The history's settings as they should be for its folder, when they are not: the project was moved or renamed since, or they were lost. */
function settingsNow(/** @type {string} */ root, /** @type {string} */ gitDir) {
  const text = configOf(gitDir);
  if (!text?.trim()) return settings(root, idsOf(gitDir), existsSync(join(gitDir, 'reftable')));
  const line = /^([ \t]*worktree[ \t]*=[ \t]*)(.*?)[ \t]*$/m.exec(text);
  if (!line || line[2].replace(/^"(.*)"$/, '$1').replace(/\\(["\\])/g, '$1') === root) return null;
  return text.replace(line[0], () => line[1] + quoted(root));
}

/* ── made, brought up to date, put right ─────────────────────────────────── */

async function make(/** @type {string} */ root, /** @type {string} */ gitDir, /** @type {'sha1' | 'sha256'} */ algo = 'sha1') {
  for (const dir of ['info', join('objects', 'info'), join('objects', 'pack'), join('refs', 'heads'), join('refs', 'tags')]) await folderIn(root, join(gitDir, dir));
  await writeFile(join(gitDir, 'config'), settings(root, algo));
  /* should a person run git there, it sees nothing of the folder */
  await writeFile(join(gitDir, 'info', 'exclude'), '*\n');
  await markFormat(gitDir);
  /* last: a folder with this is a history */
  await writeAtomic(join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
}

/** Whether a commit and every folder of its tree read. @param {Repo['store']} store @param {string | null} oid */
async function sound(store, oid) {
  const commit = oid ? await store.commit(oid) : null;
  return Boolean(commit && await store.files(commit.tree));
}

/** The newest version that reads, of those `branch` was at; with no word of that, of all there are. @param {Repo['store']} store @param {string} branch */
async function lastSound(store, branch) {
  for (const { to, from } of (await store.reflog(branch)).reverse()) {
    if (await sound(store, to)) return to;
    if (await sound(store, from)) return from;
  }
  /** @type {import('./git-store.mjs').Commit | null} */
  let last = null;
  for (const oid of await store.objects()) {
    if ((await store.info(oid))?.type !== 'commit') continue;
    const commit = await store.commit(oid);
    if (commit && /^Openfilm-Version: /m.test(commit.body) && !(last && last.at >= commit.at) && await sound(store, oid)) last = commit;
  }
  return last?.oid ?? null;
}

/** Whether what is checked out is not what it should be: see the header. @param {Repo['store']} store */
async function headDamaged(store) {
  const { ref, commit, broken } = await store.head();
  if (broken) return true;
  if (commit) return !(await sound(store, commit));
  /* a branch with no version: a new history's first, or one whose file is lost or says nothing */
  return Boolean(ref && ((await store.refs('refs/heads/')).some((r) => r.name === ref) || (await store.reflog(ref)).length));
}

/** @param {Repo} repo */
async function mend({ store, gitDir }) {
  if (!(await headDamaged(store))) return;
  let head = await store.head();
  const branch = head.ref ?? 'refs/heads/main';
  const at = await store.ref(branch);
  const whole = await sound(store, at);
  const back = whole ? at : await lastSound(store, branch);
  /* noted before the branch leaves them */
  const lost = await readLostVersions(gitDir), noted = lost.size;
  const was = at ?? (await store.reflog(branch)).at(-1)?.to;
  if (was && was !== back && !lost.has(was)) lost.set(was, { at: Date.now(), ref: branch });
  if (!head.ref && head.commit && !lost.has(head.commit) && !(await sound(store, head.commit))) lost.set(head.commit, { at: Date.now(), ref: 'HEAD' });
  if (lost.size > noted) await writeLostVersions(gitDir, lost);
  if (!whole) {
    if (back) await store.setRef(branch, back, { message: 'mended' });
    else await store.deleteRefs([branch]);
  }
  head = await store.head();
  if (head.broken || !(await sound(store, head.commit))) await store.setHead({ ref: branch });
}

/** Whether a version noted as lost is there now, with every one before it; one waited for this long, though some of those are not. @param {Repo['store']} store @param {string} id @param {number} since */
async function cameBack(store, id, since) {
  if (!(await sound(store, id))) return false;
  const line = await store.reach([id]);
  return Date.now() - since > LOST_MS || [...line.values()].every((c) => c.parents.every((p) => line.has(p)));
}

/** @param {Repo} repo */
async function anyCameBack({ store, gitDir }) {
  for (const [id, { at }] of await readLostVersions(gitDir)) if (await cameBack(store, id, at)) return true;
  return false;
}

/**
 * The versions noted as lost that are there now: the branch goes on to them from where it was put back to; when it went
 * another way meanwhile, they are in the list on a line of their own.
 * @param {Repo} repo
 */
async function takeBack({ store, gitDir }) {
  const lost = await readLostVersions(gitDir), noted = lost.size;
  for (const [id, { at, ref }] of lost) {
    if (!(await cameBack(store, id, at))) continue;
    if (/^(HEAD$|refs\/heads\/|refs\/openfilm\/(kept|parked)\/)/.test(ref)) {
      const now = await store.ref(ref);
      if (ref.startsWith('refs/heads/') && (!now || await store.isAncestor(now, id))) { if (now !== id) await store.setRef(ref, id, { message: 'found again' }); }
      else {
        const lines = (await Promise.all(['refs/heads/', 'refs/openfilm/kept/', 'refs/openfilm/parked/'].map((under) => store.refs(under)))).flat();
        if (!(await store.reach(lines.flatMap((r) => r.oid ?? []))).has(id)) await store.setRef(`refs/openfilm/kept/${id}`, id);
      }
    }
    lost.delete(id);
  }
  if (lost.size < noted) await writeLostVersions(gitDir, lost);
}

/**
 * git keeps a history's branches in a form of its own when a person's setting has it so: made plain files again, by the
 * git that made it.
 */
async function plainRefs(/** @type {string} */ gitDir) {
  if (!/^\s*refstorage\s*=\s*reftable\s*$/im.test(configOf(gitDir) ?? '')) return;
  try { await promisify(execFile)('git', [`--git-dir=${gitDir}`, '-c', 'core.hooksPath=/dev/null', 'refs', 'migrate', '--ref-format=files'], { windowsHide: true }); }
  catch (e) { throw new HistoryError(`this project's version history is kept in a form only git 2.46 or later reads (${/** @type {Error} */ (e).message.trim()})`, 500, 'format'); }
}

const isHistory = (/** @type {string} */ gitDir) => existsSync(join(gitDir, 'HEAD')) || existsSync(join(gitDir, 'objects'));

/** A history a later Studio made is not touched: what it means is not known here. */
function notLater(/** @type {string} */ gitDir) {
  if (existsSync(join(gitDir, 'openfilm.json')) && formatOf(gitDir) > FORMAT) throw new HistoryError('a newer OpenFilm made this project\'s version history: update OpenFilm to use it', 409, 'newer');
}

/**
 * The history of the project at `root`, ready to be written: made, moved with its project, brought up to date and put
 * right, whatever of it is needed. Under the lock.
 * @param {string} root @param {Progress} [progress] @returns {Promise<Repo>}
 */
async function ready(root, progress) {
  const gitDir = historyDir(root);
  if (betweenNames(gitDir)) await takePlace(gitDir);
  if (existsSync(gitDir) && !ownHistory(gitDir)) await whenFree(() => rename(gitDir, `${gitDir}-from-elsewhere-${Date.now()}`));
  if (!isHistory(gitDir)) await make(root, gitDir);
  notLater(gitDir);
  const own = settingsNow(root, gitDir);
  if (own) await writeAtomic(join(gitDir, 'config'), own);
  await plainRefs(gitDir);
  /* git takes a folder for a history only with these in it, empty as they are until the first version */
  for (const dir of ['objects', join('refs', 'heads'), join('refs', 'tags')]) await folderIn(gitDir, join(gitDir, dir));
  const found = openRepo(root, gitDir);
  await mend(found);
  await takeBack(found);
  const format = formatOf(gitDir);
  if (format < 2) await migrateHistory(root, gitDir, versionFiles, make, progress);
  else if (format < FORMAT) await upgradeHistory(root, gitDir, versionFiles);
  else if (!marked(gitDir)) await markFormat(gitDir);
  const repo = openRepo(root, gitDir);
  /* one that cannot be finished now (a full disk) does not keep the versions from being seen: it is tried again */
  if (restoreUnfinished(gitDir)) await finishRestore(repo, progress).catch(() => {});
  return repo;
}

/** Whether there is something of that to do before the history can be read. */
async function toBeReady(/** @type {string} */ root, /** @type {string} */ gitDir) {
  if (!existsSync(gitDir)) return betweenNames(gitDir);
  if (!ownHistory(gitDir)) return true;
  if (!isHistory(gitDir)) return false;
  notLater(gitDir);
  if (formatOf(gitDir) < FORMAT || restoreUnfinished(gitDir) || settingsNow(root, gitDir) || /refstorage\s*=\s*reftable/i.test(configOf(gitDir) ?? '')) return true;
  const repo = openRepo(root, gitDir);
  return await headDamaged(repo.store) || anyCameBack(repo);
}

/* ── one thing at a time ─────────────────────────────────────────────────── */

const notThere = () => new HistoryError('the project\'s folder is not there', 404, 'none');
const busy = () => new HistoryError('another OpenFilm is at work in this project\'s versions: try again in a moment', 409, 'busy');
const NOT_WRITABLE = new Set(['EROFS', 'EACCES', 'EPERM']);

/** What stopped an action, in the history's own words. @param {string} root @param {unknown} e */
async function told(root, e) {
  const { code, message } = /** @type {NodeJS.ErrnoException} */ (e);
  if (e instanceof HistoryError) return e;
  /* another program moved it, or took it away, meanwhile */
  if (!existsSync(root)) return notThere();
  if (e instanceof GitStoreError) return e.code === 'busy' || e.code === 'changed' ? busy() : new HistoryError(message, 500, e.code);
  if (isFull(e)) return noRoom(0, await disk.free(root));
  if (NOT_WRITABLE.has(code ?? '')) return new HistoryError(`this project's folder cannot be written to (${message})`, 403, 'read-only');
  return e;
}

/** A progress callback that speaks at most ten times a second, and always at the end of a phase. */
function throttled(/** @type {Progress | undefined} */ fn) {
  if (!fn) return undefined;
  let last = 0;
  /** @type {Progress} */
  return (p) => {
    const now = Date.now();
    if (p.done < p.total && now - last < 100) return;
    last = now;
    fn(p);
  };
}

/** @param {string} root */
function mustBeThere(root) {
  if (!existsSync(root)) throw notThere();
}

/**
 * An action that changes the history, or the folder by it: alone in the project, in this Studio and any other program
 * (history-lock.mjs), with the history made and ready.
 * @template T @param {string} root @param {(repo: Repo, progress?: Progress) => Promise<T>} job @param {Options & { wait?: number }} [o] @returns {Promise<T>}
 */
export function acting(root, job, { onProgress, wait } = {}) {
  const progress = throttled(onProgress);
  return queued(root, async () => {
    mustBeThere(root);
    try {
      return await withHistoryLock(root, async () => {
        const repo = await ready(root, progress);
        try { return await job(repo, progress); } finally { await settleRepo(repo).catch(() => {}); }
      }, { wait, busy });
    } catch (e) { throw await told(root, e); }
  });
}

/**
 * An action that only reads it: nothing is made when there is none (`repo.made` false), and it goes on beside another
 * program's. A history that has to be put right first is, unless that cannot be done now: it is read as it is then.
 * @template T @param {string} root @param {(repo: Repo & { made: boolean }, progress?: Progress) => Promise<T>} job @param {Options} [o] @returns {Promise<T>}
 */
export function reading(root, job, { onProgress } = {}) {
  const progress = throttled(onProgress);
  return queued(root, async () => {
    mustBeThere(root);
    const gitDir = historyDir(root);
    try {
      if (await toBeReady(root, gitDir)) {
        try { await withHistoryLock(root, () => ready(root, progress), { wait: 10_000, busy }); }
        catch (e) {
          const why = /** @type {HistoryError} */ (await told(root, e));
          if (!ownHistory(gitDir) || formatOf(gitDir) < FORMAT || !['busy', 'read-only', 'room'].includes(why.code ?? '')) throw why;
        }
      }
      const repo = Object.assign(openRepo(root, gitDir), { made: isHistory(gitDir) });
      try { return await job(repo, progress); } finally { await repo.hashes.save(); }
    } catch (e) { throw await told(root, e); }
  });
}

/** The history of the project at `root` as it is, to look something up in while others may be at work; null: none. @param {string} root */
export function asItIs(root) {
  const gitDir = historyDir(root);
  return existsSync(join(gitDir, 'HEAD')) && ownHistory(gitDir) ? openRepo(root, gitDir) : null;
}
