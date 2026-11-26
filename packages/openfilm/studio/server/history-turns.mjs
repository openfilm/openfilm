// @ts-check
/**
 * An agent's turns, kept in the project's version history (history.mjs), so a turn can be undone whenever: after
 * Studio or the app started again, and any turn, not the last alone. While a turn runs, the app reads the folder as
 * the turn found it (apps/desktop file-changes.mjs: texts kept, other files linked in `hold`); as it settles, it knows
 * what the turn changed, and hands that here (keepTurn). A commit of its own is made under TURNS_REFS:
 *
 *   before/<path>   each file the turn changed, as the turn found it (none: the turn made it)
 *   after/<path>    as the turn left it (none: the turn removed it)
 *   turn.json       { turn, agent, session, at, files: [{ path, change, lost? }] }
 *
 * Its subject says `turn <id>`, and `undone <id>` once undone (a commit on top, the same files). No list of versions
 * reads these (history.mjs ALL_VERSIONS); the newest TURNS_KEPT are kept. Media is kept as versions keep it
 * (history-store.mjs: by its content, outside git, as a clone where the disk can), and only what the turn changed or
 * removed: a file as the turn left it is named by its content, not kept, as nothing ever writes it back.
 *
 * Undoing a turn (undoTurn) takes back what it changed, and only that. A file as the turn left it is written as the
 * turn found it (one the turn made goes to the trash). One changed since (the person's edits in Studio, a later
 * turn's) keeps those changes: film.html is merged by its clips (person-merge.mjs merge3) and another text by its lines
 * (mergeLines), the turn's changes taken out, and where both changed one thing, what is there now stands; the file is
 * named in `kept` then, as is media changed since, which is left as it is. What cannot be put back is named in
 * `missed`: a file the app could not keep as the turn found it, a link in the way, one the trash would not take.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { chmod, lstat, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { FILM_FILE, filmHtml, readFilmFile } from '../../src/film-doc.mjs';
import { replaceFile, tempPath, writeAtomic } from './atomic.mjs';
import { cloneFile } from './clone.mjs';
import { isMediaFile } from './closure.mjs';
import { git, queued, ready, toTrash } from './history.mjs';
import { HistoryError, mediaPath, pointerText, readBlobs, readVersion, sameAs, writeFiles, writeTree } from './history-store.mjs';
import { alike, merge3, mergeLines, unitsOf } from './person-merge.mjs';
import { TOOL_DIR } from './projects.mjs';

/** Where the turns are kept, one ref each. */
export const TURNS_REFS = 'refs/openfilm/turns/';
/** How many are kept per project: the oldest go, a few at a time (TURNS_SLACK), with the media only they held
    (sweepMedia); their other files go once git tidies the history. */
export const TURNS_KEPT = 200;
const TURNS_SLACK = 20;
/** Larger than this, a file that is not media is named by its content too, not kept as a text to merge. */
const TEXT_MAX = 32 << 20;

/** A turn's id as the app makes them (apps/desktop chat: `local:…`). */
const TURN_ID = /^[\w:-]{1,120}$/;
/** A ref names no colon. */
const refOf = (/** @type {string} */ turn) => `${TURNS_REFS}${turn.replace(/:/g, '-')}`;
/** Where the app keeps a running turn's links to the files it found, and writes the texts it kept of those the turn
    changed as it settles (apps/desktop file-changes.mjs holdDir): in the project, relative. */
export const turnHold = (/** @type {string} */ turn) => `${TOOL_DIR}/cache/turn-files/${turn.replace(/:/g, '-')}`;

/** The canvas's boards: the only files of Studio's own folder a turn's record holds (as the app reads them). */
const BOARD = /^\.film\/(canvas\.json|canvases\/[a-z0-9]{1,32}\.json)$/;

/**
 * A path of the folder a turn's record may hold: relative, inside, in no hidden folder or file but the boards.
 * @param {unknown} path @returns {path is string}
 */
export function turnPath(path) {
  if (typeof path !== 'string' || !path || path.length > 1024 || /[\\\0\r\n]/.test(path) || path.startsWith('/')) return false;
  const parts = path.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return false;
  return BOARD.test(path) || !parts.some((p) => p.startsWith('.') || p === 'node_modules');
}

/**
 * Whether nothing on the way to `path` in the folder is a link (nor the file itself): a turn is never undone through
 * one, as it would write or trash what is elsewhere.
 * @param {string} root @param {string} path
 */
async function plainWay(root, path) {
  const parts = path.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const info = await lstat(join(root, ...parts.slice(0, i))).catch((e) => (e.code === 'ENOENT' ? null : e));
    if (info instanceof Error) return false;
    if (!info) return true;
    if (info.isSymbolicLink() || (i < parts.length ? !info.isDirectory() : !info.isFile())) return false;
  }
  return true;
}

const sha256Of = (/** @type {string} */ path) => new Promise((done, fail) => {
  const hash = createHash('sha256');
  createReadStream(path, { highWaterMark: 1 << 20 }).on('data', (d) => hash.update(d)).on('error', fail).on('end', () => done(hash.digest('hex')));
});

/** @typedef {import('./history-store.mjs').Entry} Entry @typedef {import('./history-store.mjs').Repo} Repo */

/** A text (or bytes) written into git: its entry. */
async function blobEntry(/** @type {Repo} */ repo, /** @type {string | Buffer} */ bytes, mode = '100644') {
  const oid = (await repo.git(['hash-object', '-w', '--no-filters', '--stdin'], { input: bytes })).trim();
  return { oid, mode, size: Buffer.byteLength(bytes) };
}

/** A media file's entry: its pointer written into git (history-store.mjs POINTER); the file itself only if `keep`. */
async function mediaEntry(/** @type {Repo} */ repo, /** @type {string} */ abs, /** @type {{ sha256: string, size: number }} */ media, mode = '100644', keep = false) {
  if (keep) {
    const target = mediaPath(repo.gitDir, media.sha256);
    if (!existsSync(target)) {
      await mkdir(dirname(target), { recursive: true });
      const tmp = tempPath(target);
      try {
        await cloneFile(abs, tmp);
        if (await sha256Of(tmp) !== media.sha256) throw new HistoryError('a file changed while it was being kept', 409, 'changed');
        await chmod(tmp, 0o444);
        await replaceFile(tmp, target);
      } catch (e) {
        await rm(tmp, { force: true });
        throw e;
      }
    }
  }
  const { oid } = await blobEntry(repo, pointerText(media.sha256, media.size));
  return { oid, mode, media };
}

/**
 * The folder's file at `path` as a turn's record names it (null: not there): a text, written into git; media or a
 * file over TEXT_MAX, by its content (not kept).
 * @param {Repo} repo @param {string} path @returns {Promise<Entry | null>}
 */
async function entryNow(repo, path) {
  const abs = join(repo.root, path);
  const st = await lstat(abs).catch(() => null);
  if (!st?.isFile()) return null;
  const mode = st.mode & 0o111 ? '100755' : '100644';
  if (isMediaFile(path) || st.size > TEXT_MAX) return mediaEntry(repo, abs, { sha256: await repo.hashes.sha256(path), size: st.size }, mode);
  return blobEntry(repo, await readFile(abs), mode);
}

/**
 * How a file was as the turn began, as the app says it kept it: `text` (written into the turn's hold, turnHold, at the
 * file's path as the turn settled), `held` (a link to it there, made as the turn began; the link's size and time must be what they
 * were, else the file was written over in its place and the link holds the new content), `lost` (not kept: too large,
 * or no link could be made). None: there was no file (the turn made it).
 * @typedef {{ kind: 'text' } | { kind: 'held', size: number, mtimeMs: number } | { kind: 'lost' } | null} Before
 * @typedef {{ path: string, before: Before }} TurnFile
 * @typedef {{ path: string, change: 'added' | 'removed' | 'changed', lost?: true }} Changed
 * @typedef {{ turn: string, agent: string, session: string, at: number, files: Changed[] }} TurnMeta
 */

/** A turn's record: what it says, and its files before and after. */
async function readTurn(/** @type {Repo} */ repo, /** @type {string} */ commit) {
  const all = await readVersion(repo, commit);
  /** @type {Map<string, Entry>} */
  const before = new Map(), after = new Map();
  for (const [path, entry] of all) {
    if (path.startsWith('before/')) before.set(path.slice(7), entry);
    else if (path.startsWith('after/')) after.set(path.slice(6), entry);
  }
  const metaEntry = all.get('turn.json');
  const text = metaEntry ? (await readBlobs(repo, [metaEntry.oid])).get(metaEntry.oid)?.toString('utf8') : null;
  /** @type {TurnMeta} */
  const meta = JSON.parse(text ?? 'null');
  if (!meta || !Array.isArray(meta.files)) throw new HistoryError('a turn\'s record that cannot be read', 500);
  return { meta, before, after };
}

/** The commit a turn's ref names, or null. */
const turnCommit = async (/** @type {string} */ root, /** @type {string} */ turn) =>
  (await git(root, ['rev-parse', '--verify', '--quiet', `${refOf(turn)}^{commit}`]).catch(() => '')).trim() || null;

/**
 * Keep a turn that changed files: how each was as it began (`files`: the app's word, the content read from the turn's
 * hold, turnHold), and how each is now. A turn kept before (picked up again after it settled) keeps its files as it
 * first found them; what it changes now is added. A file as it was is left out.
 * @param {string} root @param {string} turn
 * @param {{ agent?: string, session?: string, files: TurnFile[] }} o
 * @returns {Promise<{ files: number }>}
 */
export function keepTurn(root, turn, { agent = '', session = '', files }) {
  if (!TURN_ID.test(turn)) throw new HistoryError('which turn?', 400);
  if (!Array.isArray(files) || !files.every((f) => f && turnPath(f.path))) throw new HistoryError('which files?', 400);
  const hold = turnHold(turn);
  return queued(root, async () => {
    const repo = await ready(root);
    const had = await turnCommit(root, turn);
    const was = had ? await readTurn(repo, had) : null;
    /** @type {Map<string, Entry>} */
    const tree = new Map();
    /** @type {Changed[]} */
    const changed = [];
    /** @type {Map<string, Before | 'kept'>} each file: how the record has it as the turn found it ('kept': in the record before) */
    const paths = new Map(files.map((f) => [f.path, f.before ?? null]));
    for (const f of was?.meta.files ?? []) paths.set(f.path, 'kept');
    for (const [path, said] of [...paths].sort(([a], [b]) => (a < b ? -1 : 1))) {
      /** @type {Entry | null} */
      let before = null;
      let lost = false;
      if (said === 'kept') {
        before = was?.before.get(path) ?? null;
        lost = was?.meta.files.find((f) => f.path === path)?.lost === true;
      } else if (said?.kind === 'text') {
        const bytes = await readFile(join(root, hold, path)).catch(() => null);
        if (bytes) before = await blobEntry(repo, bytes); else lost = true;
      } else if (said?.kind === 'held') {
        const abs = join(root, hold, path);
        const info = await lstat(abs).catch(() => null);
        if (info?.isFile() && info.size === said.size && Math.abs(info.mtimeMs - said.mtimeMs) < 1) {
          before = await mediaEntry(repo, abs, { sha256: /** @type {string} */ (await sha256Of(abs)), size: info.size }, info.mode & 0o111 ? '100755' : '100644', true).catch(() => null);
        }
        if (!before) lost = true;
      } else if (said?.kind === 'lost') lost = true;
      const after = await entryNow(repo, path);
      /* as the turn found it after all: not its change */
      if (!lost && (before && after ? before.oid === after.oid : !before && !after)) continue;
      if (before) tree.set(`before/${path}`, before);
      if (after) tree.set(`after/${path}`, after);
      changed.push({ path, change: lost ? 'changed' : !before ? 'added' : !after ? 'removed' : 'changed', ...(lost ? { lost: true } : {}) });
    }
    if (!changed.length) {
      if (had) await git(root, ['update-ref', '-d', refOf(turn)]);
      return { files: 0 };
    }
    /** @type {TurnMeta} */
    const meta = { turn, agent: String(agent).slice(0, 200), session: String(session).slice(0, 200), at: was?.meta.at ?? Date.now(), files: changed };
    tree.set('turn.json', await blobEntry(repo, `${JSON.stringify(meta, null, 1)}\n`));
    const treeId = await writeTree(repo, tree);
    const commit = (await git(root, ['commit-tree', treeId, ...(had ? ['-p', had] : []), '-m', `turn ${turn}`])).trim();
    await git(root, ['update-ref', refOf(turn), commit, ...(had ? [had] : [''])]);
    /* the newest kept: past a few more, the oldest go, and the media only they held */
    const refs = (await git(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)', TURNS_REFS])).split('\n').filter(Boolean);
    if (refs.length > TURNS_KEPT + TURNS_SLACK) {
      for (const ref of refs.slice(TURNS_KEPT)) await git(root, ['update-ref', '-d', ref]);
      await sweep(repo);
    }
    return { files: changed.length };
  });
}

/**
 * The turns kept, newest first: each one's id, when it began, the files it changed, and whether it was undone.
 * @param {string} root @returns {Promise<{ turn: string, at: number, undone: boolean }[]>}
 */
export async function turnsKept(root) {
  if (!existsSync(join(root, TOOL_DIR, 'history', 'HEAD'))) return [];
  const out = await git(root, ['for-each-ref', '--sort=-committerdate', '--format=%(subject)%1f%(committerdate:unix)', TURNS_REFS]).catch(() => '');
  return out.split('\n').filter(Boolean).flatMap((line) => {
    const [subject, when] = line.split('\x1f');
    const m = /^(turn|undone) ([\w:-]{1,120})$/.exec(subject);
    return m ? [{ turn: m[2], at: Number(when) * 1000, undone: m[1] === 'undone' }] : [];
  });
}

/**
 * Undo a turn: what it changed taken back, what changed since kept (see above). `filmReplaced`: called before
 * film.html is written, so Studio takes what it writes for the person's own (person-edits.mjs), not an agent's write
 * to merge. → how many files came back, those that could not (`missed`), and those that keep changes made since
 * (`kept`). A turn not kept, or undone already, is 'gone'.
 * @param {string} root @param {string} turn @param {{ filmReplaced?: () => void }} [o]
 * @returns {Promise<{ restored: number, missed: string[], kept: string[], boards: boolean }>}
 */
export function undoTurn(root, turn, { filmReplaced } = {}) {
  if (!TURN_ID.test(turn)) throw new HistoryError('which turn?', 400);
  return queued(root, async () => {
    const repo = await ready(root);
    const commit = await turnCommit(root, turn);
    if (!commit) throw new HistoryError('that turn is not kept', 404, 'gone');
    if ((await git(root, ['log', '-1', '--format=%s', commit])).trim().startsWith('undone ')) throw new HistoryError('that turn was undone', 409, 'gone');
    const { meta, before, after } = await readTurn(repo, commit);
    if (meta.files.some((f) => f.path === FILM_FILE)) filmReplaced?.();
    let restored = 0;
    /** @type {string[]} */
    const missed = [], kept = [];
    /** @type {import('./history.mjs').Kept[]} */
    const refused = [];
    for (const file of meta.files) {
      const { path } = file;
      const was = before.get(path), left = after.get(path);
      if (!turnPath(path) || !(await plainWay(root, path))) { missed.push(path); continue; }
      const there = (await lstat(join(root, path)).catch(() => null))?.isFile() === true;
      /* as the turn found it already */
      if (!file.lost && (was ? there && await sameAs(repo, path, was) : !there)) continue;
      const untouched = left ? there && await sameAs(repo, path, left) : !there;
      if (untouched) {
        if (file.lost) { missed.push(path); continue; }
        if (!was) {
          const before = refused.length;
          await toTrash(root, path, refused);
          if (refused.length > before) missed.push(path); else restored += 1;
          continue;
        }
        const { missing } = await writeFiles(repo, new Map([[path, was]]));
        if (missing.length) missed.push(path); else restored += 1;
        continue;
      }
      /* changed since: a text merged, the turn's changes taken out of what is there now */
      if (was && left && there && !was.media && !left.media && !file.lost) {
        const blobs = await readBlobs(repo, [was.oid, left.oid]);
        const found = blobs.get(was.oid)?.toString('utf8'), base = blobs.get(left.oid)?.toString('utf8');
        const now = await readFile(join(root, path), 'utf8').catch(() => null);
        if (found != null && base != null && now != null) {
          const merged = mergeText(path, base, now, found);
          if (merged) {
            const mode = ((await lstat(join(root, path)).catch(() => null))?.mode ?? 0o644) & 0o777;
            await writeAtomic(join(root, path), merged.text, { mode });
            restored += 1;
            if (merged.clash) kept.push(path);
            continue;
          }
        }
      }
      kept.push(path);
    }
    /* undone: a commit on top saying so, the same files */
    const undone = (await git(root, ['commit-tree', `${commit}^{tree}`, '-p', commit, '-m', `undone ${turn}`])).trim();
    await git(root, ['update-ref', refOf(turn), undone, commit]);
    return { restored, missed, kept, boards: meta.files.some((f) => BOARD.test(f.path)) };
  });
}

/**
 * `now` with the turn's changes (from `found` to `base`, what it left) taken out: film.html by its clips, as Studio
 * merges an agent's write (merge3, what is there now standing where both changed one thing), a board by its nodes
 * (mergeBoard), any other text by its lines. Null when they cannot be merged. `clash`: something changed since stood
 * over what the turn found.
 * @param {string} path @param {string} base @param {string} now @param {string} found
 * @returns {{ text: string, clash: boolean } | null}
 */
export function mergeText(path, base, now, found) {
  if (now === base) return { text: found, clash: false };
  if (BOARD.test(path)) return mergeBoard(base, now, found);
  if (path === FILM_FILE) {
    const [b, o, t] = [base, now, found].map((text) => readFilmFile(text).value);
    if (b && o && t) {
      try {
        const { value, kept } = merge3(b, o, t);
        /* merge3 names every unit where now's stands over what the turn found; a clash is one the turn changed too */
        const [left, before] = [unitsOf(b), unitsOf(t)];
        return { text: filmHtml(value, now), clash: kept.some((k) => !alike(left.get(k), before.get(k))) };
      } catch { /* by its lines, below */ }
    }
  }
  const text = mergeLines(base, now, found, 'ours');
  if (text == null) return null;
  /* where both changed one stretch, now's stood over the turn's: then the other way would read otherwise */
  return { text, clash: mergeLines(base, now, found, 'theirs') !== text };
}

/**
 * A board (canvas.mjs: `{ nodes, edges, … }`) merged three ways by what it holds: each node and edge by its id, as a
 * whole, and each other field. One only `now` changed (from `base`) is now's; one only `found` differs in is found's;
 * one both changed is now's (a clash). Its nodes in now's order, those only `found` has after them. Written as `now`
 * is (canvas.mjs writes one space of indent). Null when one is not a board.
 * @param {string} base @param {string} now @param {string} found @returns {{ text: string, clash: boolean } | null}
 */
export function mergeBoard(base, now, found) {
  /** @type {Record<string, unknown>[]} */
  let read;
  try { read = [base, now, found].map((text) => JSON.parse(text)); } catch { return null; }
  const isRecord = (/** @type {unknown} */ v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  if (!read.every(isRecord)) return null;
  const [b, o, t] = read;
  const same = (/** @type {unknown} */ x, /** @type {unknown} */ y) => JSON.stringify(x) === JSON.stringify(y);
  let clash = false;
  const pick = (/** @type {unknown} */ was, /** @type {unknown} */ ours, /** @type {unknown} */ theirs) => {
    if (same(ours, was)) return theirs;
    if (same(theirs, was) || same(ours, theirs)) return ours;
    clash = true;
    return ours;
  };
  const byId = (/** @type {unknown} */ list) => new Map((Array.isArray(list) ? list : []).filter((n) => isRecord(n) && typeof n.id === 'string').map((n) => [n.id, n]));
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const key of new Set([...Object.keys(o), ...Object.keys(t), ...Object.keys(b)])) {
    if ((key === 'nodes' || key === 'edges') && [b, o, t].every((x) => x[key] === undefined || Array.isArray(x[key]))) {
      const [B, O, T] = [b[key], o[key], t[key]].map(byId);
      const list = [];
      for (const id of new Set([...O.keys(), ...T.keys(), ...B.keys()])) {
        const v = pick(B.get(id), O.get(id), T.get(id));
        if (v !== undefined) list.push(v);
      }
      out[key] = list;
      continue;
    }
    const v = pick(b[key], o[key], t[key]);
    if (v !== undefined) out[key] = v;
  }
  const indent = /^\{\n( +|\t)/.exec(now)?.[1];
  return { text: `${JSON.stringify(out, null, indent)}${now.endsWith('\n') ? '\n' : ''}`, clash };
}

/* what stands in a tree for a media file kept outside git (history-store.mjs pointerText) */
const POINTER = /^openfilm-media 1\nsha256 ([0-9a-f]{64})\nsize \d+\n$/;

/**
 * Take out of the history's store (`media/<sha256>`, history-store.mjs) what nothing in the history names any more: a
 * file is kept while a pointer to it is in a tree some ref reaches (a version, deleted ones too, as their commits stay;
 * one kept aside or parked; a turn). Run in turn with every other history action, so none is keeping media meanwhile.
 * → how many files went.
 * @param {string} root @returns {Promise<number>}
 */
export function sweepMedia(root) {
  return queued(root, async () => sweep(await ready(root)));
}

async function sweep(/** @type {Repo} */ repo) {
  const dir = join(repo.gitDir, 'media');
  const names = (await readdir(dir).catch(() => /** @type {string[]} */ ([]))).filter((name) => /^[0-9a-f]{64}$/.test(name));
  if (!names.length) return 0;
  const objects = (await repo.git(['rev-list', '--objects', '--all'])).split('\n').map((line) => line.split(' ')[0]).filter(Boolean);
  const checked = objects.length ? await repo.git(['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], { input: `${objects.join('\n')}\n` }) : '';
  /* pointers are small blobs (history-store.mjs readVersion reads them so too) */
  const small = checked.split('\n').map((line) => line.split(' ')).filter(([, type, size]) => type === 'blob' && Number(size) > 60 && Number(size) < 140).map(([oid]) => oid);
  /** @type {Set<string>} */
  const named = new Set();
  for (const bytes of (await readBlobs(repo, small)).values()) {
    const m = POINTER.exec(bytes.toString());
    if (m) named.add(m[1]);
  }
  let gone = 0;
  for (const name of names) {
    if (named.has(name)) continue;
    /* kept read-only (history-store.mjs keepMedia): Windows deletes none such */
    await chmod(join(dir, name), 0o644).catch(() => {});
    await rm(join(dir, name), { force: true });
    gone += 1;
  }
  return gone;
}
