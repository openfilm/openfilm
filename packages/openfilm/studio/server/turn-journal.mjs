// @ts-check
/**
 * Who wrote what in a project while an agent's turns run there, so a turn's record holds its own writes and nobody
 * else's (River, 2026-12-04, on several conversations changing one project at once). A turn's files were
 * the folder's change from its start to its end (apps/desktop file-changes.mjs), whoever wrote them meanwhile: the
 * person in Studio, another conversation's turn. Undoing the turn took theirs back too, and the chat said it changed a
 * timeline only another turn had.
 *
 * While any turn runs in a project, each change the folder's watch sees is kept as an entry: the file, how it read
 * before and after (a text file's text; any other file by its path alone), and who wrote it:
 *   · Studio (atomic.mjs tells it of each write it makes): the person. A write that finishes someone else's (the film
 *     library's merge of an agent's write with the person's edits, `follows`) is theirs. A write Studio makes for an
 *     agent's request (`openfilm` sends its conversation, `session`: a canvas's steps, media it got) is the turn of
 *     that conversation's that runs (River, 2026-12-05: every case should work).
 *   · anyone else: the turns running then. With several, the one whose agent's tool call was running as the file was
 *     written (the app tells each call's files as it begins and as it ends, `touch`; '*' for a command, which may
 *     write any; `openfilm` tells the files its action wrote by the conversation, `touchSession`), one that named the
 *     file over a command; none ran then, the one whose tool named it nearest then; none or several of them: all
 *     (the file is `shared` then).
 *
 * The plugins' state in Studio's folder (`.openfilm/canvas.json`, a canvas's boards: project-folder.mjs projectState)
 * is in the journal too, though the folder's watch leaves Studio's folder out: Studio writes it, and each write is looked
 * at as it is put in place.
 * As a turn is kept (history-turns.mjs keepTurn, its `own`), the entries on each of its files that are not its own are
 * taken back out of the file as it is, three ways (history-turns mergeFile: the plugin's merge where it has one), newest
 * first: what is left is the turn's own change. A file only others changed is not the turn's at all. An entry that
 * cannot be taken out (a file made or removed, not a text, too large) stays in: the record is then as it was before
 * this, never smaller than the turn's own.
 *
 * While turns run, each part of the project that is a project of its own (a film's timelines: the plugins' parts,
 * project-folder.mjs) is watched too, after its plugins settled it, so a write of an agent's to a timeline no page shows
 * is merged with the others' as the shown one's is (the film library's person-edits.mjs).
 *
 * The record is in memory: it starts with the first turn in a project and ends with the last.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { isProjectFolder, namesPath, projectMarks, projectParts, projectState } from '../../src/project-folder.mjs';
import { tellWrites } from './atomic.mjs';
import { mergeFile } from './history-turns.mjs';

/** The files read as text (as the app compares a turn's files, file-changes.mjs), and how large. */
const TEXT = /\.(html?|css|[cm]?js|jsx|tsx?|json|md|txt|srt|vtt|svg|xml|ya?ml|toml|py|sh|csv)$/i;
const TEXT_MAX = 1024 * 1024;
/** a file a plugin opens (film.html, a board) is read whole up to this */
const MARK_MAX = 32 * 1024 * 1024;
/** what the folder's watch leaves out (watch.mjs IGNORED): tools' own folders, builds, packages */
const SKIP = /(^|\/)(\.[^/]+|node_modules|dist|build)(\/|$)/;
/** the plugins' state in Studio's folder: kept in the journal though SKIP would leave it out */
const STATE = projectState();
const isState = (/** @type {string} */ path) => STATE.some((pattern) => namesPath(pattern, path));
const skipped = (/** @type {string} */ path) => SKIP.test(path) && !isState(path);
const FILES_MAX = 5000;
const DEPTH_MAX = 8;
const ENTRIES_MAX = 4000;
const TOUCHES_MAX = 2000;
/** How long before an entry, and after it, an agent's tool naming its file counts toward its write. */
export const TOUCH_BEFORE_MS = 120_000;
export const TOUCH_AFTER_MS = 10_000;
/**
 * How much less a command ('*': it may have written any file) counts than a tool that named the file: as if it were
 * this much further from the write, more than a write takes to be seen (the watch's settle, its scan when events are
 * missed). Not the whole window: an agent that writes files with its commands (Codex does) wrote the file its command
 * ended on, not another turn whose tool named that file ten seconds before (bench, 2026-12-07: undoing one
 * conversation's turn took back the titles another conversation's turn had just written).
 */
export const COMMAND_MS = 5000;
/** Two turns' tools this close to a write are both taken to have written it. */
const TOUCH_TIE_MS = 2000;
/**
 * When a write was made, for the tool calls running then (writersOf): between its file's time and when the watch saw
 * it, a moment after (its settle; its scan, seconds later, when the native watcher missed it); this long before it was
 * seen when its file's time cannot say (a file removed), and a call that began up to TOLD_MS after it was seen still
 * counts (a call's start told late). A time longer before than STAMP_MS is not the write's (a file copied with its
 * time, an archive's).
 */
const SEEN_MS = 1000;
const TOLD_MS = 500;
const STAMP_MS = 10_000;
/** A write of Studio's waits this long for the watch to see it. */
const OWN_MS = 30_000;
/** A turn the app never said ended (it closed on it) is let go after this. */
const TURN_MAX_MS = 12 * 3600_000;

/**
 * One change seen: `before`/`after` a text file's text (null: no file), undefined for any other file or one not known;
 * `person`: Studio wrote it; `turns`: the turns running then, who may have. `at`: when it was seen; `wrote`: when it was
 * written, by its file's time, when that can be it (see SEEN_MS).
 * @typedef {{ path: string, at: number, wrote?: number, before?: string | null, after?: string | null, person: boolean, turns: string[] }} Entry
 * A turn's touches: the files its tools named, each with the tool call it is of (`call`) and whether the call ended
 * then (`ends`); none for a file an action said it wrote (touchSession).
 * @typedef {{ path: string, at: number, call?: string, ends?: boolean }} Touch
 * @typedef {{ at: number, touches: Touch[], ended?: number, session?: string }} Turn
 * @typedef {{ as: 'all', shared?: boolean } | { as: 'none' } | { as: 'part', text: string, shared?: boolean }} Own
 */

const isText = (/** @type {string} */ path) => TEXT.test(path);
/** `path` as a path in `root` ('/'-separated), or null outside it. */
function inRoot(/** @type {string} */ root, /** @type {string} */ path) {
  const rel = relative(root, isAbsolute(path) ? path : join(root, path));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

/**
 * A turn's tool calls as the times they ran, from what the app told of each (`touch`): from its first touch to the one
 * told as it ended (still running: to the turn's end), with the files it named ('*': a command). A touch told with no
 * call (the files an action wrote, touchSession, told once they were written) is a call of its own then.
 * @param {Turn} turn @returns {{ from: number, to: number, paths: Set<string> }[]}
 */
function callsOf(turn) {
  /** @type {Map<string, { from: number, to: number, paths: Set<string> }>} */
  const calls = new Map();
  const out = [];
  for (const t of turn.touches) {
    if (!t.call) { out.push({ from: t.at, to: t.at, paths: new Set([t.path]) }); continue; }
    let c = calls.get(t.call);
    if (!c) { c = { from: t.at, to: -Infinity, paths: new Set() }; calls.set(t.call, c); out.push(c); }
    /* told out of order (each touch is a request of its own): from its first to its end, whichever came first */
    c.from = Math.min(c.from, t.at);
    c.paths.add(t.path);
    if (t.ends) c.to = Math.max(c.to, t.at);
  }
  for (const c of calls.values()) if (c.to === -Infinity) c.to = turn.ended ?? Infinity;
  return out;
}

/**
 * Who of an entry's turns wrote it, by their tools: those whose tool call was running as it was written (SEEN_MS), one
 * that named its file over a command ('*', which may have written any file); several turns' as running, all of them.
 * None ran then (a write seen later than that, a tool the app could not follow): the one that named its file (or ran
 * a command, which counts for less: COMMAND_MS) nearest its time; two as near, both. None named it: all of them.
 * A command running counts and its nearness does not: a turn's read-only commands just before and after another
 * turn's command wrote the file were as near as that command, and undoing the turn took back the other's write
 * (bench, 2026-12-07).
 * @param {Entry} entry @param {ReadonlyMap<string, Turn>} turns
 */
export function writersOf(entry, turns) {
  if (entry.person || entry.turns.length < 2) return entry.turns;
  const from = entry.wrote ?? entry.at - SEEN_MS;
  const to = entry.at + TOLD_MS;
  const calls = new Map(entry.turns.map((turn) => [turn, callsOf(turns.get(turn) ?? { at: 0, touches: [] })]));
  for (const path of [entry.path, '*']) {
    const ran = entry.turns.filter((turn) => calls.get(turn)?.some((c) => c.paths.has(path) && c.from <= to && c.to >= from));
    if (ran.length) return ran;
  }
  const near = entry.turns.map((turn) => {
    let best = Infinity;
    for (const t of turns.get(turn)?.touches ?? []) {
      if (t.path !== entry.path && t.path !== '*') continue;
      if (t.at < entry.at - TOUCH_BEFORE_MS || t.at > entry.at + TOUCH_AFTER_MS) continue;
      best = Math.min(best, Math.abs(entry.at - t.at) + (t.path === '*' ? COMMAND_MS : 0));
    }
    return /** @type {[string, number]} */ ([turn, best]);
  }).filter(([, d]) => d < Infinity).sort((a, b) => a[1] - b[1]);
  if (!near.length) return entry.turns;
  return near.filter(([, d]) => d - near[0][1] <= TOUCH_TIE_MS).map(([turn]) => turn);
}

/**
 * A file of `turn`'s with its own changes alone: `now` (as it is) with the entries on it since the turn began that
 * are not the turn's taken back out, newest first. 'none': only others wrote it; 'all': nothing of others' to take
 * out; 'part': the text left. `shared`: an entry may be another turn's as well as this one's.
 * @param {{ path: string, now: string | null | undefined, entries: readonly Entry[], turn: string, turns: ReadonlyMap<string, Turn>,
 *   merge?: (path: string, base: string, now: string, found: string) => Promise<{ text: string } | null> }} o
 * @returns {Promise<Own>}
 */
export async function ownChange({ path, now, entries, turn, turns, merge = mergeFile }) {
  const since = turns.get(turn)?.at ?? 0;
  const on = entries.filter((e) => e.path === path && e.at >= since);
  if (!on.length) return { as: 'all' };
  const who = on.map((e) => writersOf(e, turns));
  const shared = who.some((w) => w.length > 1 && w.includes(turn));
  if (!who.some((w) => w.includes(turn))) return { as: 'none' };
  const others = on.filter((_, i) => !who[i].includes(turn));
  if (!others.length || typeof now !== 'string') return shared ? { as: 'all', shared } : { as: 'all' };
  let text = now;
  for (const e of others.reverse()) {
    if (typeof e.before !== 'string' || typeof e.after !== 'string' || e.before === e.after) continue;
    const out = await merge(path, e.after, text, e.before).catch(() => null);
    if (out) text = out.text;
  }
  return shared ? { as: 'part', text, shared } : { as: 'part', text };
}

/**
 * The journal of a Studio: `subscribe` a folder's watch (watch.mjs createWatchers), `settle` a project's files by its
 * plugins (plugin-hooks.mjs `settle`), `emit` to its pages. Studio has one: it is told of Studio's own writes.
 * @param {{ subscribe: (root: string, listener: (e: import('./watch.mjs').FolderEvent) => void) => () => void,
 *   settle?: (root: string) => Promise<void>, emit?: (root: string, e: import('./watch.mjs').FolderEvent) => void, now?: () => number }} o
 */
export function createTurnJournal({ subscribe, settle = async () => {}, emit = () => {}, now = Date.now }) {
  /** @type {Map<string, ReturnType<typeof journal>>} */
  const roots = new Map();

  function journal(/** @type {string} */ root) {
    const marks = new Set(projectMarks());
    /** @type {Map<string, Turn>} */
    const turns = new Map();
    /** @type {Map<string, string | null>} each text file as last seen (null: none) */
    const known = new Map();
    /** @type {Entry[]} */
    const entries = [];
    /** @type {Map<string, { text: string | null, follows: boolean, session?: string, at: number }[]>} Studio's writes not seen yet */
    const pending = new Map();
    /** @type {(() => void)[]} */
    const stops = [];
    /** @type {Set<string>} the parts watched */
    const parts = new Set();
    let seededAll = false;
    /** @type {Promise<void>} each change looked at in turn, after the folder was first read */
    let queue = Promise.resolve();

    const running = () => [...turns].filter(([, t]) => !t.ended).map(([id]) => id);
    /** the turns of a conversation running: those of it; none of it while others say theirs, none */
    const runningOf = (/** @type {string} */ session) => {
      const all = running();
      const its = all.filter((id) => turns.get(id)?.session === session);
      return its.length || all.some((id) => turns.get(id)?.session) ? its : all;
    };

    async function seed() {
      let count = 0;
      let cut = false;
      const walk = async (/** @type {string} */ dir, /** @type {number} */ depth) => {
        let items;
        try { items = await readdir(join(root, dir), { withFileTypes: true }); } catch { return; }
        for (const item of items) {
          const path = dir ? `${dir}/${item.name}` : item.name;
          if (SKIP.test(path)) continue;
          if (item.isDirectory()) { if (depth < DEPTH_MAX) await walk(path, depth + 1); else cut = true; continue; }
          if (!item.isFile() || !isText(path)) continue;
          if (++count > FILES_MAX) { cut = true; return; }
          const text = await readText(path);
          if (text !== undefined) known.set(path, text);
        }
      };
      await walk('', 0);
      /* the plugins' state in Studio's folder, which the walk leaves out */
      for (const path of await stateFiles()) {
        const text = await readText(path);
        if (text !== undefined) known.set(path, text);
      }
      seededAll = !cut;
    }

    /** the plugins' state files there are now: the patterns' folders read, as deep as their names say */
    async function stateFiles() {
      /** @type {string[]} */
      const found = [];
      for (const pattern of STATE) {
        if (!/[*?[\]{}]/.test(pattern)) { found.push(pattern); continue; }
        const dir = pattern.split('/').slice(0, -1).join('/');
        if (/[*?[\]{}]/.test(dir)) continue;
        let names = [];
        try { names = await readdir(join(root, dir)); } catch { continue; }
        for (const name of names) if (namesPath(pattern, `${dir}/${name}`)) found.push(`${dir}/${name}`);
      }
      return found;
    }

    /** a text file as it reads now: null when there is none, undefined when it cannot be read whole */
    async function readText(/** @type {string} */ path) {
      const abs = join(root, path);
      const info = await stat(abs).catch(() => null);
      if (!info?.isFile()) return null;
      if (info.size > (marks.has(path) ? MARK_MAX : TEXT_MAX)) return undefined;
      return readFile(abs, 'utf8').catch(() => undefined);
    }

    /** Studio's own write of `path` seen in the folder: the oldest one written as it now reads */
    function takeOwn(/** @type {string} */ path, /** @type {string | null | undefined} */ text) {
      const list = pending.get(path);
      if (!list) return null;
      const at = now();
      const live = list.filter((w) => at - w.at < OWN_MS);
      const i = typeof text === 'string' ? live.findIndex((w) => w.text === text) : live.length ? 0 : -1;
      const own = i >= 0 ? live.splice(0, i + 1).pop() ?? null : null;
      if (live.length) pending.set(path, live); else pending.delete(path);
      return own;
    }

    async function observe(/** @type {string} */ path) {
      if (skipped(path)) return;
      /* its file's time, read before its text: a write between the two makes it earlier, never later than the text's */
      const stamp = (await stat(join(root, path)).catch(() => null))?.mtimeMs;
      const text = isText(path) ? await readText(path) : undefined;
      const before = known.has(path) ? known.get(path) : isText(path) && seededAll ? null : undefined;
      if (isText(path) && text !== undefined && text === before) { takeOwn(path, text); return; }
      const own = takeOwn(path, text);
      /* Studio's write for an agent's conversation is that conversation's turn's; any other of Studio's, the person's */
      const person = Boolean(own && !own.follows && !own.session);
      const by = person ? [] : own?.session ? runningOf(own.session) : running();
      if (text === undefined) known.delete(path); else if (isText(path)) known.set(path, text);
      if (!person && !by.length) return;
      const at = now();
      /* when it was written, by its file's time when that can be it: not after it was seen, nor long before (SEEN_MS) */
      const wrote = typeof stamp === 'number' && stamp <= at && at - stamp <= STAMP_MS ? stamp : undefined;
      /** @type {Entry} */
      const entry = { path, at, ...(wrote === undefined ? {} : { wrote }), person, turns: by, ...(isText(path) ? { before, after: text } : {}) };
      entries.push(entry);
      if (entries.length > ENTRIES_MAX) entries.splice(0, entries.length - ENTRIES_MAX);
      if (!person) emit(root, { type: 'writes', writes: [{ path, turns: writersOf(entry, turns) }] });
      await watchPartOf(path);
    }

    /** a part of the project (a timeline) a change is in, watched from now on if it is a project of its own */
    async function watchPartOf(/** @type {string} */ path) {
      const [part, name] = path.split('/');
      if (!name || !projectParts().includes(part)) return;
      await watchPart(`${part}/${name}`);
    }
    async function watchPart(/** @type {string} */ folder) {
      if (parts.has(folder)) return;
      const abs = join(root, folder);
      if (!isProjectFolder(abs)) return;
      parts.add(folder);
      await settle(abs).catch(() => {});
      if (roots.get(root) === self) stops.push(subscribe(abs, () => {}));
    }
    async function watchParts() {
      for (const part of projectParts()) {
        let names = [];
        try { names = (await readdir(join(root, part), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name); } catch { continue; }
        for (const name of names) await watchPart(`${part}/${name}`);
      }
    }

    const heard = (/** @type {import('./watch.mjs').FolderEvent} */ e) => {
      const paths = e.type === 'files' ? (e.paths ?? null) : e.type === 'followed' && !e.missing ? (e.file ? [e.file] : null) : undefined;
      if (paths === undefined) return;
      queue = queue.then(async () => { for (const path of paths ?? [...known.keys()]) await observe(path); }).catch(() => {});
    };

    const self = {
      root, turns, entries,
      start() {
        queue = queue.then(seed).then(watchParts).catch(() => {});
        stops.push(subscribe(root, heard));
        return queue;
      },
      /** @param {string} path @param {Buffer | null} bytes @param {boolean} follows @param {string} [session] */
      own(path, bytes, follows, session) {
        const list = pending.get(path) ?? [];
        list.push({ text: bytes && isText(path) ? bytes.toString('utf8') : null, follows, ...(session ? { session } : {}), at: now() });
        pending.set(path, list.slice(-20));
      },
      /** a write of Studio's in place: one the folder's watch does not tell (a plugin's state) is looked at now */
      placed(/** @type {string} */ path) {
        if (!SKIP.test(path) || !isState(path)) return;
        queue = queue.then(() => observe(path)).catch(() => {});
      },
      runningOf,
      /** a file as it is now, once every change heard before is looked at; and the change of it not heard yet */
      async settled(/** @type {string} */ path) {
        queue = queue.then(() => observe(path)).catch(() => {});
        await queue;
        return known.has(path) ? known.get(path) : undefined;
      },
      close() { for (const stop of stops.splice(0)) stop(); },
    };
    return self;
  }

  tellWrites({
    wants: (/** @type {string} */ path) => [...roots.keys()].some((root) => inRoot(root, path) !== null),
    wrote: (/** @type {string} */ path, /** @type {Buffer | null} */ bytes, /** @type {{ follows: boolean, session?: string }} */ { follows, session }) => {
      for (const j of roots.values()) {
        const rel = inRoot(j.root, path);
        if (rel !== null) j.own(rel, bytes, follows, session);
      }
    },
    placed: (/** @type {string} */ path) => {
      for (const j of roots.values()) {
        const rel = inRoot(j.root, path);
        if (rel !== null) j.placed(rel);
      }
    },
  });

  /** the turns gone past TURN_MAX_MS ended; a journal with none running let go */
  function tidy(/** @type {string} */ root) {
    const j = roots.get(root);
    if (!j) return;
    const at = now();
    for (const t of j.turns.values()) if (!t.ended && at - t.at > TURN_MAX_MS) t.ended = at;
    if ([...j.turns.values()].every((t) => t.ended)) { j.close(); roots.delete(root); }
  }

  return {
    /** A turn began in the project at `root` (after the app read the folder as it found it), in a conversation of the app's (`session`). */
    async start(/** @type {string} */ root, /** @type {string} */ turn, /** @type {string | undefined} */ session = undefined) {
      let j = roots.get(root);
      const fresh = !j;
      if (!j) { j = journal(root); roots.set(root, j); }
      const was = j.turns.get(turn);
      const said = session ?? was?.session;
      if (!was || was.ended) j.turns.set(turn, { at: was?.at ?? now(), touches: was?.touches ?? [], ...(said ? { session: said } : {}) });
      else if (session) was.session = session;
      if (fresh) await j.start();
    },
    /** The files an action of an agent's wrote (`openfilm`, src/actions.mjs), by its conversation: its turn's touches. */
    touchSession(/** @type {string} */ folder, /** @type {string} */ session, /** @type {readonly string[]} */ paths) {
      /* the project's, or the project a timeline of it is in (an action run in its folder) */
      const j = roots.get(folder) ?? [...roots.values()].find((r) => inRoot(r.root, folder) !== null);
      if (!j) return;
      const root = j.root;
      const at = now();
      for (const turn of j.runningOf(session)) {
        const t = j.turns.get(turn);
        if (!t || t.session !== session) continue;
        for (const p of paths) {
          const path = typeof p === 'string' && p !== '*' ? inRoot(root, p) : null;
          if (path) t.touches.push({ path, at });
        }
        if (t.touches.length > TOUCHES_MAX) t.touches.splice(0, t.touches.length - TOUCHES_MAX);
      }
    },
    /**
     * The files a turn's agent named in a tool call that changes files (absolute or in the project; '*': a command),
     * told as the call (`call`, its id) begins and again as it ends (`ends`), at the time the agent told it (`at`, the
     * app's clock, which is Studio's: not when the request got here, later under load; now when not said).
     * @param {string} root @param {string} turn @param {readonly string[]} paths
     * @param {{ call?: string, ends?: boolean, at?: number }} [told]
     */
    touch(root, turn, paths, { call, ends, at: said } = {}) {
      const t = roots.get(root)?.turns.get(turn);
      if (!t) return;
      const here = now();
      const at = typeof said === 'number' && Number.isFinite(said) ? Math.min(here, Math.max(here - STAMP_MS, said)) : here;
      const of = typeof call === 'string' && call ? { call, ...(ends ? { ends: true } : {}) } : {};
      for (const p of paths) {
        const path = p === '*' ? '*' : typeof p === 'string' ? inRoot(root, p) : null;
        if (path) t.touches.push({ path, at, ...of });
      }
      if (t.touches.length > TOUCHES_MAX) t.touches.splice(0, t.touches.length - TOUCHES_MAX);
    },
    /** How much of a file is the turn's own (see ownChange); 'all' when nothing is known of the turn. */
    async own(/** @type {string} */ root, /** @type {string} */ turn, /** @type {string} */ path) {
      const j = roots.get(root);
      if (!j?.turns.has(turn)) return /** @type {Own} */ ({ as: 'all' });
      const text = await j.settled(path);
      return ownChange({ path, now: text, entries: j.entries, turn, turns: j.turns });
    },
    /** The turn is over (kept, or nothing to keep): the journal goes once no turn runs. */
    end(/** @type {string} */ root, /** @type {string} */ turn) {
      const t = roots.get(root)?.turns.get(turn);
      if (t && !t.ended) t.ended = now();
      tidy(root);
    },
    /** Whether turns run in the project (its journal is kept). */
    running: (/** @type {string} */ root) => roots.has(root),
    close() { for (const j of roots.values()) j.close(); roots.clear(); tellWrites(null); },
  };
}
