// @ts-check
/**
 * A history made by an earlier Studio, brought up to date once, the first time it is used. Those kept everything in
 * the folder but video and files over 20 MB, each commit with `git add --all`: renders, frames, logs and other takes
 * went in, and footage did not. Each of its versions is made again holding the film's files only (what the plugins
 * keep of a version, plugin-hooks.mjs history `keptIn`: the film library's, closure.mjs), with
 * the same message, author and time; media in it moves to the store (history-store.mjs); the changes left on a branch
 * (stashes) become parked versions. On the branch checked out, an "upgrade" version then adds what a version holds now
 * (history-files.mjs versionFiles) that the converted ones do not (the film's videos, the folder's other code and
 * notes), as they are in the folder now. A history of format 2 kept the film's files only: the same is added to it
 * (upgradeHistory).
 *
 * It is made beside the old one (`.openfilm/history-next`), with every object it needs its own, and checked whole
 * before it takes its place; a computer that stops between the two changes of name finds it so the next time. The old
 * history goes to the Trash, so nothing is lost if something went wrong; the person's files are never written. A
 * version's film.html, pages and code come back exactly as they were; so does its media where the old history had it.
 *
 * An old history something of which does not read may only not be here whole: a folder a cloud keeps in step brings its
 * files over hours. It is left as it is for a day from then ('waiting'), and brought up to date once it is whole; past
 * that, with every version of it that reads.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { copyFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { whenFree } from './atomic.mjs';
import { folderView } from './history-view.mjs';
import { readLostVersions, readRecord, writeRecord } from './history-records.mjs';
import { historyHooks } from './plugin-hooks.mjs';
import { HistoryError, isMedia, keepFiles, openRepo, pointerText, readVersion, settleRepo, versionView, writeTree } from './history-store.mjs';
import { TOOL_DIR } from './projects.mjs';
import { moveToTrash } from './trash.mjs';

/** @typedef {import('./history-store.mjs').Repo} Repo @typedef {import('./history-store.mjs').Version} Version */

/**
 * What the plugins on keep of a version, read from `view` (a version's files, or the folder's; plugin-hooks.mjs history
 * `keptIn`): path → size, all of theirs together.
 * @param {import('./history-view.mjs').FolderView} view @returns {Promise<Map<string, number>>}
 */
async function keptByPlugins(view) {
  /** @type {Map<string, number>} */
  const held = new Map();
  for (const hooks of await historyHooks()) {
    if (!hooks.keptIn) continue;
    for (const [path, size] of await hooks.keptIn(view)) held.set(path, size);
  }
  return held;
}

/** The format of a history Studio made: 2 kept the film's files only, media outside git; 3 keeps the project's files. */
export const FORMAT = 3;
const MARKER = 'openfilm.json';
/** The message of the version that adds what an earlier history did not keep (history.mjs Kind 'upgrade'). */
export const UPGRADE_MESSAGE = 'Kept all the project\'s files\n\nOpenfilm-Version: upgrade\n';

/** Whether a history says which format it is. */
export const marked = (/** @type {string} */ gitDir) => existsSync(join(gitDir, MARKER));
/** What only a history of a format with a marker has beside git's own files: one that lost its marker (a sync that did not bring it yet) is known by them. */
const OF_LATER = ['media', 'media.json', 'tidy.json', 'deleted-versions.json', 'version-names.json', join('refs', 'openfilm')];

/** The format of the history in `gitDir`: 1 for one an earlier Studio made (no marker, nor any sign of a later one), else what its marker says. */
export function formatOf(/** @type {string} */ gitDir) {
  if (!marked(gitDir)) return OF_LATER.some((name) => existsSync(join(gitDir, name))) ? FORMAT : 1;
  /* one that does not read was cut short as it was written: this Studio, and the last, write no other than this */
  try { return Number(JSON.parse(readFileSync(join(gitDir, MARKER), 'utf8')).format) || FORMAT; } catch { return FORMAT; }
}

export const markFormat = (/** @type {string} */ gitDir) => writeFile(join(gitDir, MARKER), `${JSON.stringify({ format: FORMAT })}\n`);

/**
 * Add the folder's `paths` to the version `head` (`base`, as read), as an "upgrade" version on `headRef`.
 * @param {Repo} repo @param {string} headRef @param {string} head @param {Version} base @param {string[]} paths
 */
async function addToVersion(repo, headRef, head, base, paths) {
  const added = await keepFiles(repo, paths, null);
  if (!added.size) return;
  const tree = await writeTree(repo, new Map([...base, ...added]));
  await repo.store.setRef(headRef, await repo.store.writeCommit({ tree, parents: [head], message: UPGRADE_MESSAGE }), { was: head, message: 'upgrade' });
}

/**
 * A history of format 2 (the film's files only) brought to this one: on the branch checked out, what a version holds
 * now beyond the film's files (`files`: history-files.mjs versionFiles) is added as an "upgrade" version, so nothing
 * looks changed that was not. The person's files are not written.
 * @param {string} root @param {string} gitDir @param {(root: string) => Promise<Map<string, number>>} files
 */
export async function upgradeHistory(root, gitDir, files) {
  const repo = openRepo(root, gitDir);
  const { ref, commit } = await repo.store.head();
  if (commit && ref) {
    const base = await readVersion(repo, commit);
    const closure = await keptByPlugins(folderView(root));
    const missing = [...(await files(root)).keys()].filter((path) => !base.has(path) && !closure.has(path));
    if (missing.length) await addToVersion(repo, ref, commit, base, missing);
  }
  await settleRepo(repo);
  await markFormat(gitDir);
}

/** A commit object written again with a new tree and parents: the same author, committer, time and message. */
function rewriteCommit(/** @type {string} */ raw, /** @type {string} */ tree, /** @type {string[]} */ parents) {
  const split = raw.indexOf('\n\n');
  const head = split < 0 ? raw : raw.slice(0, split);
  const body = split < 0 ? '' : raw.slice(split);
  const kept = [];
  let skipping = false;
  for (const line of head.split('\n')) {
    if (line.startsWith(' ')) { if (!skipping) kept.push(line); continue; }
    skipping = false;
    if (line.startsWith('tree ') || line.startsWith('parent ')) continue;
    /* a signature no longer matches what it signed */
    if (line.startsWith('gpgsig') || line.startsWith('mergetag ')) { skipping = true; continue; }
    kept.push(line);
  }
  return [`tree ${tree}`, ...parents.map((p) => `parent ${p}`), ...kept].join('\n') + body;
}

/** The commits, each after those it was made from. @param {Map<string, import('./git-store.mjs').Commit>} all */
function parentsFirst(all) {
  /** @type {import('./git-store.mjs').Commit[]} */
  const out = [];
  const done = new Set();
  for (const start of all.values()) {
    const stack = [start];
    while (stack.length) {
      const c = stack[stack.length - 1];
      const next = done.has(c.oid) ? undefined : c.parents.find((p) => all.has(p) && !done.has(p));
      if (next) { stack.push(/** @type {import('./git-store.mjs').Commit} */ (all.get(next))); continue; }
      stack.pop();
      if (!done.has(c.oid)) { done.add(c.oid); out.push(c); }
    }
  }
  return out;
}

/* ── one that is not whole ───────────────────────────────────────────────── */

const WAITING = 'upgrade-waits.json';
/** How long a history something of which does not read is left as it is. */
const WAIT_MS = 86_400_000;
const leftAsItWas = (/** @type {HistoryError} */ e) => new HistoryError(`the history could not be brought up to date (${e.message}); it is left as it was`, e.code === 'waiting' ? 409 : 500, e.code, e.extra);
const notWhole = (/** @type {string} */ what) => new HistoryError(`${what} is not there to be read: it may still be on its way here`, 409, 'waiting');

/**
 * Whether what does not read is passed over now, a day after it was first found so; else that is noted, once.
 * @param {string} gitDir @returns {Promise<boolean>}
 */
async function waitedFor(gitDir) {
  const now = Date.now();
  const since = await readRecord(gitDir, WAITING, (raw) => { if (!Number.isFinite(raw?.since)) throw new Error('since'); return Number(raw.since); });
  if (since == null || since > now) await writeRecord(gitDir, WAITING, { since: now });
  return since != null && now - since >= WAIT_MS;
}

/** What is wrong with a history: the first thing its versions name that is not there; null: nothing. @param {Repo} repo */
async function wrongIn(repo) {
  const tips = (await repo.store.refs('refs/')).map((r) => r.oid);
  if (tips.some((oid) => !oid)) return 'a branch with no version';
  for (const commit of (await repo.store.reach(/** @type {string[]} */ (tips))).values()) {
    const files = await repo.store.files(commit.tree);
    if (!files || commit.parents.some((p) => !repo.store.commits.has(p))) return `version ${commit.oid.slice(0, 10)}`;
    for (const [path, entry] of await readVersion(repo, commit.oid)) if (entry.media ? !(await repo.media.has(entry.media)) : !(await repo.store.info(entry.oid))) return `${path} of version ${commit.oid.slice(0, 10)}`;
  }
  return null;
}

/**
 * Bring the history in `gitDir` (an earlier Studio's) up to date; see the header. `files` reads what a version of the
 * folder holds now (history-files.mjs versionFiles); `make` makes an empty history; `progress` hears how far it is.
 * @param {string} root @param {string} gitDir @param {(root: string) => Promise<Map<string, number>>} files
 * @param {(root: string, gitDir: string, algo: 'sha1' | 'sha256') => Promise<void>} make @param {import('./history-store.mjs').Progress} [progress]
 */
export async function migrateHistory(root, gitDir, files, make, progress) {
  const old = openRepo(root, gitDir);
  const named = [...await old.store.refs('refs/heads/'), ...await old.store.refs('refs/tags/')];
  /** the first thing of it that does not read; null: it is whole, as far as its versions' names go */
  let gap = (await readLostVersions(gitDir)).size ? 'its newest version' : null;
  if (!named.length && !gap) { await markFormat(gitDir); return; }
  const refs = [];
  for (const { name, oid } of named) {
    const commit = await old.store.peel(oid);
    if (commit) refs.push({ name, commit }); else gap ??= name;
  }
  /* the changes an earlier edition left on a branch: git's stash, the newest of each branch */
  /** @type {{ sha: string, branch: string, from: string | undefined }[]} */
  const stashes = [];
  for (const { to: sha, message } of (await old.store.reflog('refs/stash')).reverse()) {
    const branch = /: openfilm:(.+)$/.exec(message)?.[1];
    if (!branch || stashes.some((s) => s.branch === branch)) continue;
    const stash = await old.store.commit(sha);
    if (stash) stashes.push({ sha, branch, from: stash.parents[0] }); else gap ??= `what was left on ${branch}`;
  }
  /* every version, and which of those before them are not there: what was before one of these is found by where the branches were */
  const tips = [...refs.map((r) => r.commit), ...stashes.flatMap((s) => s.from ?? [])];
  let all = await old.store.reach(tips);
  gap ??= [...tips, ...[...all.values()].flatMap((c) => c.parents)].find((id) => !all.has(id)) ?? null;
  /** @type {boolean | null} whether what does not read is passed over; null: nothing of the kind yet */
  let passOver = null;
  const passes = async () => { passOver ??= await waitedFor(gitDir); return passOver; };
  if (gap) {
    if (!(await passes())) throw leftAsItWas(notWhole(gap));
    for (const name of ['HEAD', ...named.map((r) => r.name)]) tips.push(...(await old.store.reflog(name)).map((m) => m.to));
    all = await old.store.reach(tips);
  }

  const next = join(dirname(gitDir), 'history-next');
  /* a try that stopped half way: Studio's own scratch, made again */
  await rm(next, { recursive: true, force: true });
  await make(root, next, old.algo);
  const neu = openRepo(root, next);

  /** @type {Map<string, { sha256: string, size: number }>} old blob → what it holds, now in the store */
  const moved = new Map();
  /** @type {Set<string>} the blobs the new history has */
  const copied = new Set();
  /** @type {{ type: 'blob', data: Buffer }[]} */
  let batch = [];
  let held = 0;
  const flush = async () => { const now = batch; batch = []; held = 0; if (now.length) await neu.store.writeMany(now); };
  const copy = async (/** @type {Buffer} */ data) => { batch.push({ type: 'blob', data }); held += data.length; if (held > 32 << 20) await flush(); return neu.store.id('blob', data); };

  /** A media blob of the old history in the store: from the folder, where it still has the same bytes, or out of git. */
  const extract = async (/** @type {string} */ path, /** @type {import('./history-store.mjs').Entry} */ e) => {
    const known = moved.get(e.oid);
    if (known) return known;
    const st = await neu.hashes.stat(path);
    let media = null;
    if (st && Number(st.size) === e.size && await neu.hashes.blob(path, st) === e.oid) {
      const kept = (await keepFiles(neu, [path], null)).get(path)?.media;
      if (kept && await neu.media.has(kept)) media = kept;
    }
    if (!media) {
      const object = await old.store.read(e.oid);
      if (!object) throw notWhole(path);
      media = { sha256: createHash('sha256').update(object.data).digest('hex'), size: object.data.length };
      const tmp = join(next, `openfilm-tmp-${e.oid}`);
      await writeFile(tmp, object.data);
      const { size, mtimeMs } = await stat(tmp);
      await neu.media.keep(tmp, media, async () => { const now = await stat(tmp); return now.size === size && now.mtimeMs === mtimeMs; });
      if (!(await neu.media.has(media))) await rename(tmp, neu.media.path(media.sha256));
      await rm(tmp, { force: true });
    }
    moved.set(e.oid, media);
    return media;
  };

  /** A version of the old history as one of the new: the film's files only, media in the store. */
  const convert = async (/** @type {Version} */ version) => {
    /* without a page or the film, which files it holds is not known */
    const gone = [...version].filter(([, e]) => !e.media && !e.place && e.size == null).map(([path]) => path);
    const code = gone.find((path) => !isMedia(path, 0));
    if (code || (gone.length && !(await passes()))) throw notWhole(code ?? gone[0]);
    const closure = await keptByPlugins(versionView(old, version));
    /** @type {Version} */
    const out = new Map();
    for (const path of [...closure.keys()].sort()) {
      const e = version.get(path);
      if (!e) continue;
      if (!e.media && isMedia(path, e.size ?? 0)) {
        const media = await extract(path, e);
        out.set(path, { oid: await copy(Buffer.from(pointerText(media.sha256, media.size))), mode: e.mode, media });
        continue;
      }
      out.set(path, e);
      if (copied.has(e.oid)) continue;
      const object = await old.store.read(e.oid);
      if (!object) throw notWhole(path);
      await copy(object.data);
      copied.add(e.oid);
    }
    return writeTree(neu, out);
  };

  try {
    /* every version, parents first */
    const commits = parentsFirst(all);
    /** @type {Map<string, string>} old commit → new */
    const mapped = new Map();
    /** @type {Map<string, string[]>} the versions passed over, and those before each */
    const passed = new Map();
    /** The new version of an old one; of one passed over, those before it. @param {string[]} ids */
    const now = (ids) => {
      const pending = [...ids].reverse(), seen = new Set();
      /** @type {string[]} */
      const found = [];
      for (let id = pending.pop(); id; id = pending.pop()) {
        if (seen.has(id)) continue;
        seen.add(id);
        const to = mapped.get(id);
        if (to) found.push(to); else pending.push(...[...(passed.get(id) ?? [])].reverse());
      }
      return found;
    };
    /** Made again; null: something of it does not read, and it is passed over. @param {() => Promise<Version>} version */
    const again = async (version) => {
      try { return await convert(await version()); }
      catch (e) {
        const { code, message } = /** @type {HistoryError} */ (e);
        if (code !== 'waiting' && code !== 'damaged') throw e;
        if (!(await passes())) throw code === 'waiting' ? e : notWhole(message);
        return null;
      }
    };
    let done = 0;
    const total = commits.length + stashes.length + 1;
    for (const commit of commits) {
      const tree = await again(() => readVersion(old, commit.oid));
      const raw = await old.store.read(commit.oid);
      if (tree && raw) mapped.set(commit.oid, await neu.store.write('commit', rewriteCommit(raw.data.toString('utf8'), tree, now(commit.parents))));
      else passed.set(commit.oid, commit.parents);
      progress?.({ phase: 'migrate', done: ++done, total });
    }

    /* branches and tags (a named version of an earlier edition) where they were; the branch checked out stays so */
    for (const { name, commit } of refs) {
      const to = name.startsWith('refs/heads/') ? now([commit])[0] : mapped.get(commit);
      if (to) await neu.store.setRef(name, to);
    }
    const { ref: headRef, commit: tip } = await old.store.head();
    if (headRef) await neu.store.setHead({ ref: headRef });
    /* the versions before one that is not there, on lines of their own */
    if (passOver) {
      const reached = await neu.store.reach((await neu.store.refs('refs/')).flatMap((r) => r.oid ?? []));
      const loose = [...mapped.values()].filter((id) => !reached.has(id));
      const before = new Set((await Promise.all(loose.map((id) => neu.store.commit(id)))).flatMap((c) => c?.parents ?? []));
      for (const id of loose) if (!before.has(id)) await neu.store.setRef(`refs/openfilm/kept/${id}`, id);
    }

    /* the changes left on a branch: what the stash holds (its tracked files, then its untracked ones), as a parked version */
    for (const { sha, branch } of stashes) {
      const parents = (await old.store.commit(sha))?.parents ?? [];
      const tree = await again(async () => new Map([...await readVersion(old, sha), ...parents[2] ? await readVersion(old, parents[2]) : []]));
      if (tree) await neu.store.setRef(`refs/openfilm/parked/${branch}`, await neu.store.writeCommit({ tree, parents: now(parents.slice(0, 1)), message: `parked: ${branch}\n` }));
      progress?.({ phase: 'migrate', done: ++done, total });
    }
    await flush();

    /* the branch checked out: what a version holds now that the converted one does not (its video, mostly, and the
       folder's other code and notes), from the folder as it is */
    const newest = tip ? now([tip])[0] : undefined;
    if (tip && headRef && newest) {
      const closure = await keptByPlugins(versionView(old, await readVersion(old, tip), folderView(root)));
      const base = await readVersion(neu, newest);
      const missing = [...new Set([...closure.keys(), ...(await files(root)).keys()])].filter((path) => !base.has(path));
      if (missing.length) await addToVersion(neu, headRef, newest, base, missing);
    }
    progress?.({ phase: 'migrate', done: ++done, total });
    await settleRepo(neu);

    /* the pictures of the commits, under their new names (the old stay: they are a cache) */
    const posters = join(root, TOOL_DIR, 'cache', 'commits');
    const shots = new Set(await readdir(posters).catch(() => []));
    for (const [was, to] of mapped) {
      if (shots.has(`${was}.jpg`) && !shots.has(`${to}.jpg`)) await copyFile(join(posters, `${was}.jpg`), join(posters, `${to}.jpg`)).catch(() => {});
    }

    const wrong = await wrongIn(neu);
    if (wrong) throw new HistoryError(`${wrong} is not whole`, 500, 'damaged');
  } catch (e) {
    await rm(next, { recursive: true, force: true }).catch(() => {});
    throw e instanceof HistoryError ? leftAsItWas(e) : e;
  }
  await neu.store.close();
  await old.store.close();
  await whenFree(() => rename(gitDir, `${gitDir}${ASIDE}${Date.now()}`));
  await takePlace(gitDir);
}

const ASIDE = '-before-cleanup-';
/** The history that was put aside for one brought up to date, by its path: the newest there is. */
function asideOf(/** @type {string} */ gitDir) {
  /** @type {string[]} */
  let names = [];
  try { names = readdirSync(dirname(gitDir)); } catch { /* no such folder */ }
  const last = names.filter((n) => n.startsWith(`${basename(gitDir)}${ASIDE}`)).sort().at(-1);
  return last ? join(dirname(gitDir), last) : null;
}

/** Whether the old history has gone aside and the new one is not in its place: something stopped between the two. */
export const betweenNames = (/** @type {string} */ gitDir) => !existsSync(gitDir) && asideOf(gitDir) != null;

/**
 * With the old history aside: the new one, checked whole before that, takes its place, and the old goes to the Trash,
 * where it can be taken back (left beside the new one if that cannot be done). When the new one cannot, the old is back.
 */
export async function takePlace(/** @type {string} */ gitDir) {
  const aside = asideOf(gitDir);
  const next = join(dirname(gitDir), 'history-next');
  if (!aside) return;
  if (!existsSync(join(next, 'HEAD'))) { await whenFree(() => rename(aside, gitDir)); return; }
  try { await whenFree(() => rename(next, gitDir)); }
  catch (e) { await whenFree(() => rename(aside, gitDir)); throw e; }
  await moveToTrash(aside).catch(() => {});
}
