// @ts-check
/**
 * What a project's version history keeps, and for how long, so it does not grow for ever (history.mjs):
 *
 *   - a version the person deleted can be recovered for KEEP_MS; then the media only it had goes for good. One deleted
 *     before this rule was there has as long from the day the rule came to its project;
 *   - of the versions made on their own (auto-saves, before an agent's turn, before going back) every one is kept for
 *     KEEP_MS, and past that the last of each day, and what was kept before going back while it has footage that is
 *     nowhere else. One the person named, or saved, is never let go;
 *   - media no version kept names goes from the store, and big media an earlier Studio copied whole, where the disk makes
 *     no clones, becomes a second name of the project's own file, once that was read and is the same;
 *   - what git keeps is packed when there are many small files of it, and what no version reaches goes after a while;
 *   - the version checked out is read whole, and what of it is damaged on the disk is kept again from the folder;
 *   - a version nothing leads to is named again, so it is in the list.
 *
 * Two computers may keep one folder in step, and its files come in any order: while a version is known to be on its way
 * (history-open.mjs) nothing goes, and media no version ever named waits a week.
 *
 * With Settings → Storage's automatic cleaning turned off, no version goes by itself: neither of the first two.
 *
 * A version let go stays a commit, with its small texts: no other version's id changes, and git finds nothing missing.
 * Nothing here ever touches a file of the project's folder.
 */
import { chmod, readFile, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tempPath, whenFree } from './atomic.mjs';
import { eachLimited } from './clone.mjs';
import { everyVersion, kindOf, namesOf } from './history.mjs';
import { FORMAT, formatOf } from './history-migrate.mjs';
import { acting, historyDir, reading } from './history-open.mjs';
import { LOST_MS, clonedMedia, readDeletedVersions, readLostVersions, readRecord, writeDeletedVersions, writeLostVersions, writeRecord } from './history-records.mjs';
import { disk, forgetVersions, pointerText, readVersion, sha256File, sourcePath } from './history-store.mjs';
import { sharedPref } from '../../src/locations.mjs';

/** @typedef {import('./history-store.mjs').Repo} Repo */

const DAY = 86_400_000;
/** How many days a deleted version can be recovered, and every version made on its own is kept. */
export const KEEP_DAYS = 30;
export const KEEP_MS = KEEP_DAYS * DAY;
const OWN = new Set(['auto', 'agent', 'before-restore']);
/** Whether versions go by themselves: as everything else thrown away does, unless the person turned that off (storage.mjs autoClean). */
const byItself = () => sharedPref('autoClean') !== false;

const TIDY = 'tidy.json';
/** `since`: when the rules above came to this history; `at`: when it was last tidied. @param {Repo} repo @returns {Promise<{ since: number, at: number } | null>} */
const tidied = (repo) => readRecord(repo.gitDir, TIDY, (raw) => {
  if (!Number.isFinite(raw?.since) || !Number.isFinite(raw?.at)) throw new Error('tidy');
  return { since: raw.since, at: raw.at };
});

/** Until when a version deleted at `at` can be recovered. @param {number} at @param {number} since */
const until = (at, since) => Math.max(at, since) + KEEP_MS;

/* ── versions let go ─────────────────────────────────────────────────────── */

/**
 * Let go of the versions whose time is over: deleted long enough ago (`all`: every deleted one, now), or made on their
 * own and not the last of their day. → how many.
 * @param {Repo} repo @param {{ now: number, since: number, all?: boolean }} o
 */
async function letGo(repo, { now, since, all = false }) {
  const removed = await readDeletedVersions(repo.gitDir);
  const { commit: head } = await repo.store.head();
  let gone = 0;
  for (const [id, entry] of removed) {
    if (entry.purged || id === head || (!all && now < until(entry.at, since))) continue;
    entry.purged = now;
    gone += 1;
  }
  if (!all) {
    const names = await namesOf(repo);
    const tips = new Set([head, ...(await repo.store.refs('refs/heads/')).map((r) => r.oid)]);
    const day = (/** @type {number} */ at) => { const d = new Date(at); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
    const old = [...(await everyVersion(repo)).values()].filter((c) => OWN.has(kindOf(c).kind) && !removed.has(c.oid) && !names.get(c.oid) && now - c.at > KEEP_MS);
    /** @type {Map<string, import('./git-store.mjs').Commit>} the last of each day */
    const last = new Map();
    for (const c of old) { const known = last.get(day(c.at)); if (!known || known.at < c.at) last.set(day(c.at), c); }
    const going = new Map(old.filter((c) => last.get(day(c.at)) !== c && !tips.has(c.oid)).map((c) => [c.oid, c]));
    for (const id of await holdAlone(repo, [...going.values()], (c) => !removed.has(c.oid) && !going.has(c.oid))) going.delete(id);
    for (const c of going.values()) removed.set(c.oid, { at: now, parents: c.parents, purged: now });
    gone += going.size;
  }
  if (gone) await writeDeletedVersions(repo.gitDir, removed);
  return gone;
}

/**
 * Which of `versions` were kept before going back and have footage that neither a version that stays has, nor the folder:
 * a take that going back wrote over.
 * @param {Repo} repo @param {import('./git-store.mjs').Commit[]} versions @param {(c: import('./git-store.mjs').Commit) => boolean} stays @returns {Promise<string[]>}
 */
async function holdAlone(repo, versions, stays) {
  const before = versions.filter((c) => kindOf(c).kind === 'before-restore');
  const stored = before.length ? await repo.media.files() : new Map();
  if (!stored.size) return [];
  const theirs = await mediaNamed(repo, [...(await everyVersion(repo)).values()].filter(stays).map((c) => c.oid), stored);
  const inFolder = async (/** @type {string} */ sha) => {
    for (const name of repo.hashes.withSha256(sha)) { const st = await repo.hashes.stat(name); if (st && repo.hashes.known(name, st) === sha) return true; }
    return false;
  };
  const alone = [];
  for (const { oid } of before) {
    const own = await mediaNamed(repo, [oid], stored);
    let only = !own || !theirs;
    for (const sha of own ?? []) only ||= !theirs?.has(sha) && !(await inFolder(sha));
    if (only) alone.push(oid);
  }
  return alone;
}

/* ── media nothing names ─────────────────────────────────────────────────── */

/**
 * Which of the media stored the commits name. Null when a folder of one does not read: what it names is not known then. A
 * file of a version is known by the id of its pointer, which its content and size give, so none is read, and one whose
 * pointer is damaged still counts as named.
 * @param {Repo} repo @param {Iterable<string>} commits @param {Map<string, import('node:fs').BigIntStats>} stored @returns {Promise<Set<string> | null>}
 */
async function mediaNamed(repo, commits, stored) {
  const { store } = repo;
  /** @type {Set<string>} */
  const trees = new Set(), blobs = new Set();
  const walk = async (/** @type {string} */ oid) => {
    if (trees.has(oid)) return true;
    trees.add(oid);
    const entries = await store.tree(oid);
    if (!entries) return false;
    for (const e of entries) {
      if (e.mode === '40000') { if (!(await walk(e.oid))) return false; }
      else if (e.mode !== '160000') blobs.add(e.oid);
    }
    return true;
  };
  for (const id of commits) {
    const commit = await store.commit(id);
    if (!commit || !(await walk(commit.tree))) return null;
  }
  return new Set([...stored].filter(([sha, st]) => blobs.has(store.id('blob', Buffer.from(pointerText(sha, Number(st.size)))))).map(([sha]) => sha));
}

/**
 * Everything any ref reaches: the versions, and what is kept of turns and merges. Null when what is kept is not known: one
 * of them does not read, or may be on its way still, or nothing is named at all.
 * @param {Repo} repo @param {number} now
 */
async function everyCommit(repo, now) {
  const { store } = repo;
  if ([...(await readLostVersions(repo.gitDir)).values()].some(({ at }) => now - at <= LOST_MS)) return null;
  /** @type {string[]} */
  const tips = [];
  const { commit: head, broken } = await store.head();
  if (broken) return null;
  if (head) tips.push(head);
  for (const { oid } of await store.refs('refs/')) {
    if (!oid) return null;
    const commit = await store.peel(oid);
    if (commit) tips.push(commit);
    else if ((await store.info(oid))?.type !== 'blob') return null;
  }
  const all = await store.reach(tips);
  /* one that is not there, or damaged: what it was made from is not known either */
  if (!tips.length || tips.some((oid) => !all.has(oid))) return null;
  for (const c of all.values()) if (c.parents.some((p) => !all.has(p))) return null;
  return all;
}

/** What a stored file takes on the disk by itself: nothing while it is the project's own file under a second name. */
const roomOf = (/** @type {import('node:fs').BigIntStats} */ st) => (st.nlink > 1n ? 0 : Number(st.blocks) * 512 || Number(st.size));

/**
 * The media stored that no version kept names: `of` those that are `gone`, or of none there is (`nobodys`). Null when it
 * is not known.
 * @param {Repo} repo @param {Map<string, import('node:fs').BigIntStats>} stored @param {{ now: number, gone: (id: string) => boolean }} o
 */
async function unnamed(repo, stored, { now, gone }) {
  const all = await everyCommit(repo, now);
  if (!all) return null;
  const kept = await mediaNamed(repo, [...all.keys()].filter((id) => !gone(id)), stored);
  const theirs = kept && await mediaNamed(repo, [...all.keys()].filter(gone), stored);
  if (!theirs) return null;
  const free = [...stored.keys()].filter((sha) => !kept.has(sha));
  return { of: new Set(free.filter((sha) => theirs.has(sha))), nobodys: new Set(free.filter((sha) => !theirs.has(sha))) };
}

/** How long media no version ever named is left: of an action that did not end, of a turn of long ago, or of a version still on its way here. */
const NOBODYS_MS = 7 * DAY;

/**
 * Take out of the store what no version kept names any more. `all`: what none ever named too, whenever it came. → how
 * many files went, and the room they took.
 * @param {Repo} repo @param {{ all?: boolean, now?: number }} [o]
 */
export async function sweepStore(repo, { all = false, now = Date.now() } = {}) {
  const stored = await repo.media.files();
  const out = { files: 0, bytes: 0 };
  if (!stored.size) return out;
  const removed = await readDeletedVersions(repo.gitDir);
  const free = await unnamed(repo, stored, { now, gone: (id) => removed.get(id)?.purged != null });
  if (!free) return out;
  const cloned = await clonedMedia(repo.root);
  for (const [sha, st] of stored) {
    if (!free.of.has(sha) && !(free.nobodys.has(sha) && (all || now - Number(st.ctimeMs) > NOBODYS_MS))) continue;
    /* one another program has open (a player, on Windows) goes the next time, and the rest now */
    try { await repo.media.drop(sha); } catch { continue; }
    out.files += 1;
    if (!cloned.has(sha)) out.bytes += roomOf(st);
  }
  return out;
}

/** {@link sweepStore} of a project, in its turn, all of it. @param {string} root @returns {Promise<number>} how many files went */
export const sweepMedia = (root) => acting(root, async (repo) => (await sweepStore(repo, { all: true })).files);

/* ── the version checked out, whole ──────────────────────────────────────── */

/**
 * Branches and the like whose file a computer without power left empty, or that name what does not read: it may be on its
 * way here, so it is noted (history-open.mjs), and only once that was waited for does a name that leads nowhere go.
 * @param {Repo} repo @param {number} now
 */
async function healRefs({ store, gitDir }, now) {
  const lost = await readLostVersions(gitDir);
  const before = JSON.stringify([...lost]);
  /** @type {string[]} */
  const gone = [];
  for (const { name, oid } of await store.refs('refs/')) {
    if (oid && await store.info(oid)) continue;
    const last = name.slice(name.lastIndexOf('/') + 1);
    /* a line of versions beside the others is named by its last one; a branch noted where it was */
    const was = name.startsWith('refs/openfilm/kept/') ? [last] : (await store.reflog(name)).map((m) => m.to).reverse();
    let back = null;
    for (const id of was) if (!back && await store.commit(id)) back = id;
    const id = oid ?? was[0];
    if (id && id !== back && !lost.has(id)) lost.set(id, { at: now, ref: name });
    if (back) await store.setRef(name, back, { message: 'mended' });
    else if (!id || now - (lost.get(id)?.at ?? now) > LOST_MS) gone.push(name);
  }
  if (gone.length) await store.deleteRefs(gone);
  for (const [id, { at }] of lost) if (now - at > LOST_MS) lost.delete(id);
  if (JSON.stringify([...lost]) !== before) await writeLostVersions(gitDir, lost);
}

/**
 * Versions nothing leads to, named again, each line of them by its last one: those of the other computer, when two of
 * them keep the folder in step and both saved (only one of the two files of a branch stays), or of a branch whose file
 * is gone. One that holds only what another does already is left.
 * @param {Repo} repo @param {number} now
 */
async function nameStrays(repo, now) {
  const { store } = repo;
  const all = await everyCommit(repo, now);
  if (!all) return;
  const { oids, whole } = await objectsOf(repo, all.values());
  if (!whole) return;
  const trees = new Set([...all.values()].map((c) => c.tree));
  /** @type {import('./git-store.mjs').Commit[]} */
  const found = [];
  for (const oid of await store.objects()) {
    if (oids.has(oid) || (await store.info(oid))?.type !== 'commit') continue;
    const commit = await store.commit(oid);
    if (commit && /^Openfilm-Version: /m.test(commit.body) && !trees.has(commit.tree) && await store.files(commit.tree)) found.push(commit);
  }
  /** @type {Set<string>} */
  const led = new Set();
  for (const { oid } of found.sort((a, b) => b.at - a.at)) {
    if (led.has(oid)) continue;
    await store.setRef(`refs/openfilm/kept/${oid}`, oid);
    for (const id of (await store.reach([oid])).keys()) led.add(id);
  }
}

/**
 * Read what the version checked out holds, and keep again what of it is damaged on the disk, from the folder, where that
 * holds the same still. What only an older version held is lost with it: going back to that one says so.
 * → how many files were put right.
 * @param {Repo} repo
 */
async function heal(repo) {
  const { store, media, hashes, root } = repo;
  const { commit } = await store.head();
  if (!commit) return 0;
  let mended = 0;
  /* git's own files first: a text, or the pointer that stands for media, without which the media is not known */
  for (const [path, entry] of await readVersion(repo, commit)) {
    if (entry.place || (await store.read(entry.oid))?.type === 'blob') continue;
    let data = entry.media ? Buffer.from(pointerText(entry.media.sha256, entry.media.size)) : null;
    const st = data ? null : await hashes.stat(path);
    if (st) {
      data = await hashes.blob(path, st) === entry.oid ? await readFile(sourcePath(root, path)).catch(() => null)
        : Buffer.from(pointerText(await hashes.sha256(path, st), Number(st.size)));
    }
    if (!data || store.id('blob', data) !== entry.oid) continue;
    await store.write('blob', data);
    mended += 1;
  }
  if (mended) forgetVersions(repo);
  for (const [path, entry] of await readVersion(repo, commit)) {
    if (!entry.media || await media.sound(entry.media)) continue;
    const st = await hashes.stat(path);
    if (!st || await hashes.sha256(path, st) !== entry.media.sha256) continue;
    const still = async () => { const now = await hashes.stat(path); return now?.mtimeNs === st.mtimeNs && now.size === st.size; };
    if (await media.keep(sourcePath(root, path), entry.media, still).catch(() => null)) mended += 1;
  }
  return mended;
}

/* ── what git keeps ──────────────────────────────────────────────────────── */

/** Past this many loose objects, those the versions reach go in a pack. */
const LOOSE_MAX = 1500;
/** What nothing reaches is left this long: it may be what an action under way is about to name. */
const UNREACHED_MS = 14 * DAY;
const PACK_BYTES = 64 << 20;

/**
 * The objects of these commits: themselves, their folders and files; `whole`: whether every folder read, so that there
 * are no others.
 * @param {Repo} repo @param {Iterable<import('./git-store.mjs').Commit>} commits
 */
async function objectsOf(repo, commits) {
  /** @type {Set<string>} */
  const oids = new Set();
  let whole = true;
  const walk = async (/** @type {string} */ oid) => {
    if (oids.has(oid)) return;
    oids.add(oid);
    const entries = await repo.store.tree(oid);
    if (!entries) { whole = false; return; }
    for (const e of entries) { if (e.mode === '40000') await walk(e.oid); else oids.add(e.oid); }
  };
  for (const c of commits) { oids.add(c.oid); await walk(c.tree); }
  return { oids, whole };
}

/** Pack the versions' loose objects when there are many, and take away what nothing reaches. @param {Repo} repo @param {number} now */
async function tidyObjects(repo, now) {
  const { store } = repo;
  const loose = await store.looseObjects();
  let changed = false;
  if (loose.size > LOOSE_MAX) {
    const wanted = [...(await objectsOf(repo, (await everyVersion(repo)).values())).oids].filter((oid) => loose.has(oid));
    /** @type {{ oid: string, type: import('./git-store.mjs').Type, data: Buffer }[]} */
    let batch = [];
    let bytes = 0;
    const pack = async () => {
      const these = batch;
      batch = [];
      bytes = 0;
      if (!these.length) return;
      await store.writePack(these);
      /* each read back from the pack before its loose file goes */
      await eachLimited(these, 8, async ({ oid }) => {
        if (!(await store.packed(oid))) return;
        await rm(store.loosePath(oid), { force: true }).catch(() => {});
        loose.delete(oid);
      });
      changed = true;
    };
    for (let i = 0; i < wanted.length; i += 64) {
      const some = await Promise.all(wanted.slice(i, i + 64).map(async (oid) => ({ oid, object: await store.read(oid) })));
      for (const { oid, object } of some) if (object) { batch.push({ oid, ...object }); bytes += object.data.length; }
      if (bytes > PACK_BYTES) await pack();
    }
    await pack();
  }
  const old = [...loose].filter(([, at]) => now - at > UNREACHED_MS).map(([oid]) => oid);
  const commits = old.length ? await everyCommit(repo, now) : null;
  if (commits) {
    /* and where the branches were: how a damaged newest version is put right (history-open.mjs) */
    for (const { name } of await store.refs('refs/heads/')) {
      for (const c of (await store.reach((await store.reflog(name)).map((m) => m.to))).values()) commits.set(c.oid, c);
    }
    const { oids, whole } = await objectsOf(repo, commits.values());
    for (const { oid } of await store.refs('refs/tags/')) if (oid) oids.add(oid);
    const gone = whole ? old.filter((oid) => !oids.has(oid)) : [];
    await eachLimited(gone, 8, async (oid) => { await rm(store.loosePath(oid), { force: true }).catch(() => {}); });
    changed ||= gone.length > 0;
  }
  /* what an earlier Studio's git worked out of the objects there were */
  if (changed) for (const part of [['info', 'commit-graph'], ['info', 'commit-graphs'], ['pack', 'multi-pack-index']]) await rm(join(repo.gitDir, 'objects', ...part), { recursive: true, force: true }).catch(() => {});
}

/** Half-written files a program that stopped left in the history. @param {Repo} repo @param {number} now */
async function clearLeftovers(repo, now) {
  const { gitDir } = repo;
  const old = async (/** @type {string} */ dir, /** @type {RegExp} */ name) => {
    for (const n of await readdir(dir).catch(() => /** @type {string[]} */ ([]))) {
      if (!name.test(n)) continue;
      const at = join(dir, n);
      const info = await stat(at).catch(() => null);
      if (info && now - Math.max(info.mtimeMs, info.ctimeMs) > 3_600_000) await rm(at, { recursive: true, force: true }).catch(() => {});
    }
  };
  await old(gitDir, /^(openfilm-index-.*|openfilm-tmp|openfilm-ptr-.*|openfilm-probe-.*|.*\.lock|.*\.tmp|.*\.damaged-\d+)$/);
  await old(join(gitDir, 'media'), /\.tmp$/);
  await old(join(gitDir, 'refs', 'heads'), /\.lock$/);
  await old(join(gitDir, 'objects', 'pack'), /^(tmp_|\.tmp)/);
  await old(join(gitDir, '..'), /^history-next$/);
  for (const first of (await readdir(join(gitDir, 'objects')).catch(() => /** @type {string[]} */ ([]))).filter((n) => /^[0-9a-f]{2}$/.test(n))) await old(join(gitDir, 'objects', first), /^tmp_obj_/);
}

/* ── copies an earlier Studio made ───────────────────────────────────────── */

/**
 * Big media the store has a whole copy of, though the project's own file holds the same: made a second name of that
 * file, once that was read and is what the name says (and where the disk gives it one: not to a file on another). It is
 * read with nothing held up; only the change itself is made in turn. → the room given back. `stop`: whether to leave the
 * rest for another time.
 * @param {string} root @param {() => boolean} [stop]
 */
export async function shareCopies(root, stop = () => false) {
  let bytes = 0;
  const found = await reading(root, async (repo) => {
    if (!repo.made || await disk.clones(repo.gitDir)) return [];
    const out = [];
    for (const [sha, st] of await repo.media.files()) {
      if (Number(st.size) < disk.big || st.nlink > 1n) continue;
      const rel = repo.hashes.withSha256(sha)[0];
      if (rel) out.push({ sha, rel, stored: repo.media.path(sha) });
    }
    return out;
  });
  for (const { sha, rel, stored } of found) {
    if (stop()) break;
    /* the file itself, never a link that leads to it: a second name of a link is a link */
    const own = await realpath(sourcePath(root, rel)).catch(() => null);
    if (!own) continue;
    const probe = tempPath(stored);
    try { await disk.link(own, probe); } catch { continue; } finally { await rm(probe, { force: true }).catch(() => {}); }
    const seen = async () => { const st = await stat(own, { bigint: true }).catch(() => null); return st ? `${st.size}:${st.mtimeNs}:${st.ctimeNs}:${st.ino}` : ''; };
    const before = await seen();
    if (!before || await sha256File(own).catch(() => '') !== sha) continue;
    bytes += await acting(root, async (repo) => {
      if (await seen() !== before) return 0;
      const st = await stat(stored, { bigint: true }).catch(() => null);
      if (!st) return 0;
      const tmp = tempPath(stored);
      try {
        await disk.link(own, tmp);
        /* in its place at once, so there is no moment without it (Windows writes over none that is read-only) */
        await chmod(stored, 0o644).catch(() => {});
        await whenFree(() => rename(tmp, stored));
        await repo.media.note(sha, 'link');
        return roomOf(st);
      } catch { return 0; } finally { await rm(tmp, { force: true }).catch(() => {}); }
    });
  }
  return bytes;
}

/* ── the whole of it ─────────────────────────────────────────────────────── */

/**
 * Tidy the history of the project at `root`, at most once a day (`force`: now). Nothing is made when it has none, and one
 * an earlier Studio made waits until its project is opened (history-open.mjs brings it up to date then).
 * → the room given back, or null: not its time.
 * @param {string} root @param {{ now?: number, force?: boolean, stop?: () => boolean }} [o]
 */
export async function tidyHistory(root, { now = Date.now(), force = false, stop } = {}) {
  if (!existsSync(join(historyDir(root), 'HEAD')) || formatOf(historyDir(root)) !== FORMAT) return null;
  const bytes = await acting(root, async (repo) => {
    const was = await tidied(repo);
    if (was && !force && now - was.at < DAY && now >= was.at) return null;
    const since = was?.since ?? now;
    await writeRecord(repo.gitDir, TIDY, { since, at: now });
    await clearLeftovers(repo, now);
    await healRefs(repo, now);
    await nameStrays(repo, now);
    await heal(repo);
    if (byItself()) await letGo(repo, { now, since });
    const swept = await sweepStore(repo, { now });
    await tidyObjects(repo, now);
    return swept.bytes;
  }, { wait: 5_000 });
  return bytes == null ? null : bytes + await shareCopies(root, stop);
}

/** Let go of every deleted version now: none can be recovered after. → how many, and the room given back. @param {string} root */
export function emptyDeleted(root) {
  return acting(root, async (repo) => {
    const now = Date.now();
    const versions = await letGo(repo, { now, since: 0, all: true });
    const { bytes } = await sweepStore(repo);
    return { versions, bytes };
  });
}

/**
 * What the versions take on the disk: `bytes` of it theirs alone (media that is the project's own file too takes
 * none), `deleted`: what letting go of the deleted ones would give back; and until when each deleted one can be
 * recovered (none said when no version goes by itself).
 * @param {string} root @returns {Promise<{ bytes: number, deleted: number, keepDays: number | null, until: Record<string, number> }>}
 */
export async function historySize(root) {
  const own = byItself();
  const out = { bytes: 0, deleted: 0, keepDays: own ? KEEP_DAYS : null, until: /** @type {Record<string, number>} */ ({}) };
  const now = await reading(root, async (repo) => {
    if (!repo.made) return null;
    const { since } = await tidied(repo) ?? { since: Date.now() };
    const removed = await readDeletedVersions(repo.gitDir);
    const { commit: head } = await repo.store.head();
    if (head) removed.delete(head);
    const waiting = [...removed].filter(([, entry]) => !entry.purged);
    if (own) for (const [id, entry] of waiting) out.until[id] = until(entry.at, since);
    return { repo, removed, waiting: waiting.length > 0 };
  });
  if (!now) return out;
  /* the counting holds nobody up: it reads every folder of every version, and what a version is made of never changes */
  const { repo, removed, waiting } = now;
  const [stored, cloned] = await Promise.all([repo.media.files(), clonedMedia(root)]);
  const free = waiting ? await unnamed(repo, stored, { now: Date.now(), gone: (id) => removed.has(id) }).catch(() => null) : null;
  for (const [sha, st] of stored) {
    const bytes = cloned.has(sha) ? 0 : roomOf(st);
    out.bytes += bytes;
    if (free?.of.has(sha)) out.deleted += bytes;
  }
  out.bytes += await folderBytes(repo.gitDir, 'media');
  return out;
}

/** What the files under `dir` take, `but` one folder of it. @param {string} dir @param {string} [but] @returns {Promise<number>} */
async function folderBytes(dir, but) {
  let bytes = 0;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.name === but) continue;
    if (e.isDirectory()) bytes += await folderBytes(join(dir, e.name));
    else if (e.isFile()) { const st = await stat(join(dir, e.name)).catch(() => null); bytes += st ? (st.blocks ? st.blocks * 512 : st.size) : 0; }
  }
  return bytes;
}
