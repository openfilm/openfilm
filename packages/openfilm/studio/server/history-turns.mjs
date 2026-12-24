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
 * (history-store.mjs: by its content, outside git, taking no room where that can be helped), and only what the turn
 * changed or removed: a file as the turn left it is named by its content, and kept once the turn is undone, so what the
 * undo wrote over is not lost.
 *
 * Undoing a turn (undoTurn) takes back what it changed, and only that. A file as the turn left it is written as the
 * turn found it (one the turn made goes to the trash). One changed since (the person's edits in Studio, a later
 * turn's) keeps those changes: it is merged three ways by the plugin that opens it, in its own terms (plugin-hooks.mjs
 * `merge`: the film library's film.html by its clips, the canvas's boards by their nodes), else by its lines
 * (text-merge.mjs), the turn's changes taken out, and where both changed one thing, what is there now stands; the file
 * is named in `kept` then, as is media changed since, which is left as it is. What cannot be put back is named in
 * `missed`: a file the app could not keep as the turn found it, a link in the way, one the trash would not take. A file
 * the turn made that another file names now (another timeline's film, a page, a canvas's board: another conversation's
 * work, or the person's) stays where it is, named in `used` (River, 2026-12-05: "我们各个情况都能做好吗").
 */
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { namesPath, projectState } from '../../src/project-folder.mjs';
import { writeAtomic } from './atomic.mjs';
import { isMediaFile } from './folder-files.mjs';
import { acting, asItIs } from './history-open.mjs';
import { toTrash } from './history-restore.mjs';
import { HistoryError, pointerText, readBlobs, readVersion, sameAs, sha256File, writeFiles, writeTree } from './history-store.mjs';
import { sweepStore } from './history-tidy.mjs';
import { historyHooks } from './plugin-hooks.mjs';
import { TOOL_DIR } from './projects.mjs';
import { mergeLines } from './text-merge.mjs';

/** Where the turns are kept, one ref each. */
export const TURNS_REFS = 'refs/openfilm/turns/';
/** How many are kept per project: the oldest go, a few at a time (TURNS_SLACK), with the media only they held; their
    other files go once the history is tidied (history-tidy.mjs). */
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

/** The plugins' state in Studio's folder (their manifests' `opens` there: the canvas's boards), the only files of it a
    turn's record holds, as the app reads them. */
const STATE = projectState();
const isState = (/** @type {string} */ path) => STATE.some((pattern) => namesPath(pattern, path));

/**
 * A path of the folder a turn's record may hold: relative, inside, in no hidden folder or file but the boards.
 * @param {unknown} path @returns {path is string}
 */
export function turnPath(path) {
  if (typeof path !== 'string' || !path || path.length > 1024 || /[\\\0\r\n]/.test(path) || path.startsWith('/')) return false;
  const parts = path.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return false;
  return isState(path) || !parts.some((p) => p.startsWith('.') || p === 'node_modules');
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

/** @typedef {import('./history-store.mjs').Entry} Entry @typedef {import('./history-store.mjs').Repo} Repo */

/** So many bytes of a turn's texts are held before they are written to the history. */
const HELD_MAX = 32 << 20;

/** The texts of a turn's files on their way into git, together: → each one's entry at once. @param {Repo} repo */
function blobsInto(repo) {
  /** @type {{ type: 'blob', data: Buffer }[]} */
  let fresh = [];
  let held = 0;
  const flush = async () => { const now = fresh; fresh = []; held = 0; if (now.length) await repo.store.writeMany(now); };
  return {
    flush,
    /** @param {string | Buffer} bytes @returns {Promise<Entry>} */
    async add(bytes, mode = '100644') {
      const data = Buffer.from(bytes);
      fresh.push({ type: 'blob', data });
      held += data.length;
      if (held > HELD_MAX) await flush();
      return { oid: repo.store.id('blob', data), mode, size: data.length };
    },
    /** A media file's: its pointer (history-store.mjs). @param {{ sha256: string, size: number }} media @returns {Promise<Entry>} */
    async media(media, mode = '100644') {
      return { oid: (await this.add(pointerText(media.sha256, media.size))).oid, mode, media };
    },
  };
}

const modeOf = (/** @type {import('node:fs').Stats} */ st) => (st.mode & 0o111 ? '100755' : '100644');

/**
 * The folder's file at `path` as a turn's record names it (null: not there): a text, written into git; media or a
 * file over TEXT_MAX, by its content (not kept).
 * @param {Repo} repo @param {ReturnType<typeof blobsInto>} blobs @param {string} path @returns {Promise<Entry | null>}
 */
async function entryNow(repo, blobs, path) {
  const abs = join(repo.root, path);
  const st = await lstat(abs).catch(() => null);
  if (!st?.isFile()) return null;
  if (isMediaFile(path) || st.size > TEXT_MAX) return blobs.media({ sha256: await repo.hashes.sha256(path), size: st.size }, modeOf(st));
  return blobs.add(await readFile(abs), modeOf(st));
}

/** The media file at `abs` in the store. → its content, or null: it could not be kept. @param {Repo} repo @param {string} abs @param {import('node:fs').Stats} st */
async function keptMedia(repo, abs, st) {
  const media = { sha256: await sha256File(abs), size: st.size };
  const still = async () => { const now = await lstat(abs).catch(() => null); return now?.size === st.size && now.mtimeMs === st.mtimeMs && now.ino === st.ino; };
  return await repo.media.keep(abs, media, still) ? media : null;
}

/**
 * How a file was as the turn began, as the app says it kept it: `text` (written into the turn's hold, turnHold, at the
 * file's path as the turn settled), `held` (a link to it there, made as the turn began; the link's size and time must be what they
 * were, else the file was written over in its place and the link holds the new content), `lost` (not kept: too large,
 * or no link could be made). None: there was no file (the turn made it).
 * @typedef {{ kind: 'text' } | { kind: 'held', size: number, mtimeMs: number } | { kind: 'lost' } | null} Before
 * @typedef {{ path: string, before: Before }} TurnFile
 * @typedef {{ path: string, change: 'added' | 'removed' | 'changed', lost?: true, shared?: true }} Changed
 *   `shared`: another turn running then may have written some of it too (turn-journal.mjs)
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
const turnCommit = async (/** @type {Repo} */ repo, /** @type {string} */ turn) => (await repo.store.commit(await repo.store.ref(refOf(turn)) ?? ''))?.oid ?? null;

/**
 * Keep a turn that changed files: how each was as it began (`files`: the app's word, the content read from the turn's
 * hold, turnHold), and how each is now. A turn kept before (picked up again after it settled) keeps its files as it
 * first found them; what it changes now is added. A file as it was is left out.
 *
 * `own` (Studio's turn journal, turn-journal.mjs): how much of a file is the turn's, what others wrote while it ran
 * (the person in Studio, another turn) being theirs. A file only others changed is left out ('none'); one both did is
 * kept as it would be with the turn's changes alone ('part'), so undoing the turn takes back its own and nobody
 * else's. Said back in `own`, for the app to show the turn's changes as they are: the files left out, and each kept
 * as the turn's alone, with its text.
 * @param {string} root @param {string} turn
 * @param {{ agent?: string, session?: string, files: TurnFile[], own?: (path: string) => Promise<import('./turn-journal.mjs').Own> }} o
 * @returns {Promise<{ files: number, own?: ({ path: string, as: 'none' } | { path: string, as: 'part', text: string })[] }>}
 */
export function keepTurn(root, turn, { agent = '', session = '', files, own }) {
  if (!TURN_ID.test(turn)) throw new HistoryError('which turn?', 400);
  if (!Array.isArray(files) || !files.every((f) => f && turnPath(f.path))) throw new HistoryError('which files?', 400);
  const hold = turnHold(turn);
  return acting(root, async (repo) => {
    const blobs = blobsInto(repo);
    const had = await turnCommit(repo, turn);
    const was = had ? await readTurn(repo, had) : null;
    /** @type {Map<string, Entry>} */
    const tree = new Map();
    /** @type {Changed[]} */
    const changed = [];
    /** @type {({ path: string, as: 'none' } | { path: string, as: 'part', text: string })[]} */
    const judged = [];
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
        if (bytes) before = await blobs.add(bytes); else lost = true;
      } else if (said?.kind === 'held') {
        const abs = join(root, hold, path);
        const info = await lstat(abs).catch(() => null);
        if (info?.isFile() && info.size === said.size && Math.abs(info.mtimeMs - said.mtimeMs) < 1) {
          const media = await keptMedia(repo, abs, info).catch(() => null);
          if (media) before = await blobs.media(media, modeOf(info));
        }
        if (!before) lost = true;
      } else if (said?.kind === 'lost') lost = true;
      let after = await entryNow(repo, blobs, path);
      /* what others wrote meanwhile is theirs (turn-journal.mjs): a file only they changed is not the turn's; one
         both changed is kept as the turn's changes alone left it */
      let shared = false;
      if (own && said !== 'kept') {
        const mine = await own(path).catch(() => /** @type {import('./turn-journal.mjs').Own} */ ({ as: 'all' }));
        if (mine.as === 'none') { judged.push({ path, as: 'none' }); continue; }
        shared = Boolean(mine.shared);
        if (mine.as === 'part' && after && !after.media) {
          after = await blobs.add(mine.text, after.mode);
          judged.push({ path, as: 'part', text: mine.text });
        }
      }
      /* as the turn found it after all: not its change */
      if (!lost && (before && after ? before.oid === after.oid : !before && !after)) {
        if (judged.at(-1)?.path === path) judged[judged.length - 1] = { path, as: 'none' };
        continue;
      }
      if (before) tree.set(`before/${path}`, before);
      if (after) tree.set(`after/${path}`, after);
      changed.push({ path, change: lost ? 'changed' : !before ? 'added' : !after ? 'removed' : 'changed', ...(lost ? { lost: true } : {}), ...(shared ? { shared: true } : {}) });
    }
    if (!changed.length) {
      if (had) await repo.store.deleteRefs([refOf(turn)]);
      return { files: 0, ...(judged.length ? { own: judged } : {}) };
    }
    /** @type {TurnMeta} */
    const meta = { turn, agent: String(agent).slice(0, 200), session: String(session).slice(0, 200), at: was?.meta.at ?? Date.now(), files: changed };
    tree.set('turn.json', await blobs.add(`${JSON.stringify(meta, null, 1)}\n`));
    await blobs.flush();
    const commit = await repo.store.writeCommit({ tree: await writeTree(repo, tree), parents: had ? [had] : [], message: `turn ${turn}` });
    await repo.store.setRef(refOf(turn), commit);
    /* the newest kept: past a few more, the oldest go, and the media only they held */
    const refs = await turnRefs(repo);
    if (refs.length > TURNS_KEPT + TURNS_SLACK) {
      await repo.store.deleteRefs(refs.slice(TURNS_KEPT).map((r) => r.name));
      await sweepStore(repo);
    }
    return { files: changed.length, ...(judged.length ? { own: judged } : {}) };
  });
}

/** The turns kept, newest first; one whose record does not read goes last. @param {Pick<Repo, 'store'>} repo */
async function turnRefs({ store }) {
  const refs = await Promise.all((await store.refs(TURNS_REFS)).map(async ({ name, oid }) => ({ name, commit: oid ? await store.commit(oid) : null })));
  return refs.sort((a, b) => (b.commit?.at ?? 0) - (a.commit?.at ?? 0));
}

/**
 * The turns kept, newest first: each one's id, when it began, the files it changed, and whether it was undone.
 * @param {string} root @returns {Promise<{ turn: string, at: number, undone: boolean }[]>}
 */
export async function turnsKept(root) {
  const repo = asItIs(root);
  if (!repo) return [];
  return (await turnRefs(repo)).flatMap(({ commit }) => {
    const m = commit && /^(turn|undone) ([\w:-]{1,120})$/.exec(commit.subject);
    return m ? [{ turn: m[2], at: commit.at, undone: m[1] === 'undone' }] : [];
  });
}

/**
 * Undo a turn: what it changed taken back, what changed since kept (see above). `replacing`: called with the files
 * about to be written, before any is (Studio then takes a film.html it writes as its own, person-edits.mjs). It says
 * `state` when it put back plugins' state (a board): pages showing it read it again. → how many files came back,
 * those that could not (`missed`), those that keep changes made since (`kept`), and those it made that another file
 * names now, left where they are (`used`). A turn not kept, or undone already, is 'gone'.
 * @param {string} root @param {string} turn @param {{ replacing?: (paths: string[]) => void }} [o]
 * `shared`: files another turn running then may have written some of too (turn-journal.mjs), left as they are.
 * @returns {Promise<{ restored: number, missed: string[], kept: string[], state: string[], shared?: string[], used?: string[] }>}
 */
export function undoTurn(root, turn, { replacing } = {}) {
  if (!TURN_ID.test(turn)) throw new HistoryError('which turn?', 400);
  return acting(root, async (repo) => {
    const commit = await turnCommit(repo, turn);
    if (!commit) throw new HistoryError('that turn is not kept', 404, 'gone');
    if ((await repo.store.commit(commit))?.subject.startsWith('undone ')) throw new HistoryError('that turn was undone', 409, 'gone');
    const { meta, before, after } = await readTurn(repo, commit);
    replacing?.(meta.files.map((f) => f.path));
    let restored = 0;
    /** @type {string[]} */
    const missed = [], kept = [];
    /** @type {import('./history-restore.mjs').Kept[]} */
    const refused = [];
    /** the files the turn made, as it left them: to the trash once the rest is back, unless another file names them */
    /** @type {string[]} */
    const made = [];
    for (const file of meta.files) {
      const { path } = file;
      /* another turn running then may have written it too (turn-journal.mjs): left as it is, and said, never taken back
         with this one's (together bench, 2026-12-07: undoing Codex's turn put in the trash the stylesheet DeepSeek's
         command wrote while one of Codex's ran) */
      if (file.shared) continue;
      const was = before.get(path), left = after.get(path);
      if (!turnPath(path) || !(await plainWay(root, path))) { missed.push(path); continue; }
      const there = (await lstat(join(root, path)).catch(() => null))?.isFile() === true;
      /* as the turn found it already */
      if (!file.lost && (was ? there && await sameAs(repo, path, was) : !there)) continue;
      const untouched = left ? there && await sameAs(repo, path, left) : !there;
      if (untouched) {
        if (file.lost) { missed.push(path); continue; }
        if (!was) { made.push(path); continue; }
        /* the media the turn left goes for what it found: kept, as the turn's record names it, or, when the disk lets the
           history have none of it (it is full), to the trash */
        if (left?.media) {
          const st = await lstat(join(root, path)).catch(() => null);
          if (st && !(await keptMedia(repo, join(root, path), st).catch(() => null)) && !(await toTrash(root, path, refused))) { missed.push(path); continue; }
        }
        const { missing, failed } = await writeFiles(repo, new Map([[path, was]]));
        if (missing.length || failed.length) missed.push(path); else restored += 1;
        continue;
      }
      /* changed since: a text merged, the turn's changes taken out of what is there now */
      if (was && left && there && !was.media && !left.media && !file.lost) {
        const blobs = await readBlobs(repo, [was.oid, left.oid]);
        const found = blobs.get(was.oid)?.toString('utf8'), base = blobs.get(left.oid)?.toString('utf8');
        const now = await readFile(join(root, path), 'utf8').catch(() => null);
        if (found != null && base != null && now != null) {
          const merged = await mergeFile(path, base, now, found, root);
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
    /* what it made goes, once what it changed is back (so what named it then names it no more): unless another file
       names it now */
    const named = made.length ? await namedElsewhere(root, made) : new Set();
    /** @type {string[]} */
    const used = [];
    for (const path of made) {
      if (named.has(path)) { used.push(path); continue; }
      const before = refused.length;
      await toTrash(root, path, refused);
      if (refused.length > before) missed.push(path); else restored += 1;
    }
    /* undone: a commit on top saying so, the same files */
    const undone = await repo.store.writeCommit({ tree: (await repo.store.commit(commit))?.tree ?? '', parents: [commit], message: `undone ${turn}` });
    await repo.store.setRef(refOf(turn), undone, { was: commit });
    const shared = meta.files.filter((f) => f.shared).map((f) => f.path);
    return { restored, missed, kept, state: meta.files.filter((f) => isState(f.path)).map((f) => f.path), ...(shared.length ? { shared } : {}), ...(used.length ? { used } : {}) };
  });
}

/** the files of a project that name others: its films and pages, their styles and scripts, subtitles, notes */
const NAMING = /\.(html?|css|m?js|json|md|vtt|srt|svg|txt)$/i;
const NAMING_FILES_MAX = 3000;
const NAMING_BYTES_MAX = 2 * 1024 * 1024;

/**
 * Which of `paths` (files of the project) another of its files names now, as a page or a film names a file, from its
 * own folder or the project's (`../../assets/a.png`, `assets/a.png`, `/assets/a.png`): the films and pages of every
 * timeline, and the plugins' state (a canvas's boards); and, as those of `paths` stay then, what they name in turn (the
 * stylesheet only a page that stays loads). Read as they are; a folder no tool hides.
 * @param {string} root @param {string[]} paths @returns {Promise<Set<string>>}
 */
export async function namedElsewhere(root, paths) {
  /** @type {Set<string>} */
  const named = new Set();
  const asked = new Set(paths);
  /** @type {string[]} */
  const files = [];
  const walk = async (/** @type {string} */ dir, /** @type {number} */ depth) => {
    if (depth > 8 || files.length >= NAMING_FILES_MAX) return;
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (files.length >= NAMING_FILES_MAX) return;
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(rel, depth + 1);
      else if (e.isFile() && NAMING.test(e.name) && !asked.has(rel)) files.push(rel);
    }
  };
  await walk('', 0);
  /* the plugins' state in Studio's folder (a canvas's boards), as their names say */
  for (const pattern of STATE) {
    if (!/[*?[\]{}]/.test(pattern)) { files.push(pattern); continue; }
    const dir = posix.dirname(pattern);
    if (/[*?[\]{}]/.test(dir)) continue;
    for (const name of await readdir(join(root, dir)).catch(() => [])) if (namesPath(pattern, `${dir}/${name}`)) files.push(`${dir}/${name}`);
  }
  /** those of `paths` not named yet that `file` names, now named */
  const namedBy = async (/** @type {string} */ file) => {
    const info = await lstat(join(root, file)).catch(() => null);
    if (!info?.isFile() || info.size > NAMING_BYTES_MAX) return [];
    const text = await readFile(join(root, file), 'utf8').catch(() => '');
    if (!text) return [];
    /** @type {string[]} */
    const found = [];
    for (const path of asked) {
      if (named.has(path)) continue;
      const name = posix.basename(path);
      if (!text.includes(name) && !text.includes(encodeURIComponent(name))) continue;
      const fromIt = posix.relative(posix.dirname(file), path);
      const ways = [fromIt, path, `/${path}`];
      if (ways.some((way) => text.includes(way) || text.includes(encodeURI(way)))) { named.add(path); found.push(path); }
    }
    return found;
  };
  /** @type {string[]} */
  let staying = [];
  for (const file of files) {
    if (named.size === asked.size) break;
    staying.push(...await namedBy(file));
  }
  /* what those that stay name in turn stays too (together bench, 2026-12-07: a title page another timeline showed
     stayed, its stylesheet, named by it alone, went to the trash) */
  while (staying.length && named.size < asked.size) {
    const these = staying;
    staying = [];
    for (const file of these) if (NAMING.test(file)) staying.push(...await namedBy(file));
  }
  return named;
}

/**
 * `now` with the turn's changes (from `found` to `base`, what it left) taken out: by the merge of the plugin on that
 * opens the file (plugin-hooks.mjs `merge`: the film library's film.html by its clips, the canvas's boards by their
 * nodes), what is there now standing where both changed one thing; else, or when that cannot, by its lines. Null when
 * they cannot be merged. `clash`: something changed since stood over what the turn found.
 * A plugin someone made merges what its program says (program-hooks.mjs), in the project at `root`.
 * @param {string} path @param {string} base @param {string} now @param {string} found @param {string} [root]
 * @returns {Promise<{ text: string, clash: boolean } | null>}
 */
export async function mergeFile(path, base, now, found, root) {
  if (now === base) return { text: found, clash: false };
  for (const hooks of await historyHooks(undefined, root)) {
    for (const [pattern, merge] of Object.entries(hooks.merge ?? {})) {
      if (!namesPath(pattern, path)) continue;
      const merged = await merge(base, now, found, path);
      if (merged) return merged;
    }
  }
  const text = mergeLines(base, now, found, 'ours');
  if (text == null) return null;
  /* where both changed one stretch, now's stood over the turn's: then the other way would read otherwise */
  return { text, clash: mergeLines(base, now, found, 'theirs') !== text };
}
