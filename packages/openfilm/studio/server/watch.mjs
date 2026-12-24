// @ts-check
/**
 * What changes in a project folder while someone watches it: a file a plugin follows on its own (a Follow, plugin-hooks.mjs
 * `watch`: `followed`, with its new revision) or any other file (`files`: a page, a
 * picture, a sound). A write of someone else's is settled by the plugins first (the film library merges it with the
 * person's edits), so the pages hear of what they show as it ends up. One watcher per open project, shared by every page
 * showing it, closed when the last one leaves. Studio's own folders and the usual build and dependency folders are not
 * watched.
 */
import { readdirSync, statSync, watch } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { mediaReferences, readableLink, referenceSource } from '../../src/media-links.mjs';

/* a dot folder is a tool's (Studio's own .openfilm, .git…, a compound clip's film's own too, in parts/), and what builds
   and packages make is not the project's work */
const IGNORED = /(^|[/\\])(\.[^/\\]+|node_modules|dist|build)([/\\]|$)/;
/** How long changes are gathered before one event: an agent writes a file in several chunks, and often several files. */
const SETTLE_MS = 120;
/** How long missing project files are rechecked before their pages are told (the project gone, or a file followed). */
const GONE_RECHECK_MS = 400;
/** A native watcher can miss an edit, a replacement, or the loss of its root. */
const PRESENCE_MS = 1000;
/**
 * How often the project's files are read again for a change the native watcher did not report, and how many at most.
 * Windows' watcher drops events now and then (its buffer full, a program that writes in its own way): a page an agent
 * outside the app rewrote stayed as it was in the preview (people, 2026-12-02: the preview now and then did not update). A
 * read that takes long (a slow disk, a huge folder) waits that much longer before the next.
 */
const SCAN_MS = 2000;
const SCAN_MAX = 4000;

/* Studio's own half-written files (a file written whole through a random-named sibling, atomic.mjs; an import
   streaming in, files.mjs): only the result is a change */
const WRITING = /(^|[/\\])([^/\\]+\.[0-9a-f-]{8,}\.tmp|\.\d+\.\d+\.importing)$/;

/**
 * `files`: `paths` are the files that changed (folder relative), or none when the system could not say.
 * `ask` / `asked`: a question about spending for the person, and that it was answered; `notice`: something the person
 * is told, such as a provider with no balance left (get.mjs).
 * `history`: the version history changed (history.mjs); `moved`: its action changed the folder's files (a version
 * restored), so what Studio and its plugins keep of the project is read again. `history-progress`: how far an action is, `op` which
 * ('save', 'restore'…). `history-auto`: a version Studio saves on its own could not be saved (`ok` false, why in `error` and
 * `code`), or one was again since.
 * `project`: the project renamed, as it is now. `restored`: files in Studio's folder put back (an agent's turn
 * undone), which the folder's watch does not see: the workbenches that show them read them again.
 * `plugin`: what one of OpenFilm's own plugins told the pages, from its server code (plugin-servers.mjs).
 * @typedef {{ type: 'followed', file: string | null, rev?: string, missing?: true } | { type: 'files', paths?: string[], reconnected?: number, made?: boolean } | { type: 'history', moved?: boolean } | { type: 'export', job: object }
 *   | { type: 'history-progress', op: string, phase: string, done: number, total: number }
 *   | { type: 'history-auto', ok: boolean, error?: string, code?: string } | { type: 'project', project: object, parent?: object }
 *   | { type: 'ask', ask: object } | { type: 'asked', id: string } | { type: 'notice', notice: object }
 *   | { type: 'restored', paths: string[] } | { type: 'gone' }
 *   | { type: 'writes', writes: { path: string, turns: string[] }[] }
 *   | { type: 'plugin', plugin: string, data: unknown }} FolderEvent   `gone`: the project was deleted, or
 *   its folder is missing. `writes`: files written by an agent while its turns ran, and by which turns (turn-journal.mjs).
 *   `followed`: a file a plugin follows (`file`, its path) changed, settled, with its revision;
 *   `missing`, its folder is there but the file is not (being written again, or lost): the project stays open, and its
 *   pages hear of the file once it is back. `file` null: any of them may have changed (the events were missed)
 */

/**
 * A file at the top of a project that a plugin follows on its own (its server code's `watch`, plugin-hooks.mjs): its
 * revision read as the watch starts (`read`), and on each change the change settled (`settle`: the film library merges
 * a write of someone else's with the person's edits) and its pages told it with its revision (`followed`), once for
 * each revision; while it is not there, its pages told so once (`missing`), and of it again once it is back, even the
 * same.
 * `files`: the project's other files someone else wrote, settled before its pages hear of them.
 * @typedef {{
 *   file: string,
 *   read: (root: string) => Promise<{ rev: string }>,
 *   settle: (root: string) => Promise<{ rev: string }>,
 *   files?: (root: string, paths: string[] | null) => Promise<unknown>,
 * }} Follow
 */

/**
 * The project's files as they are, each its size and time, by folder-relative path: what the watch watches (not dot
 * folders, dependencies or builds), eight folders deep, `max` files at most. Media linked from elsewhere (a NAS, another
 * disk: src/media-links.mjs) is read too, where the person linked it, after the project's own files: no system watches
 * through a link, so a video put in a linked folder was seen only once Studio started again (#674).
 * @param {string} root @param {number} [max] @returns {Promise<Map<string, string>>}
 */
export async function fileStamps(root, max = SCAN_MAX) {
  /** @type {Map<string, string>} */
  const stamps = new Map();
  /** @type {[string, string, number][]} linked folders, to read after the rest: by their project path, where they are, how deep */
  const linked = [];
  const walk = async (/** @type {string} */ rel, /** @type {number} */ depth, dir = rel ? join(root, rel) : root) => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (stamps.size >= max) return;
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (IGNORED.test(path) || WRITING.test(path)) continue;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) { if (depth < 8) await walk(path, depth + 1, abs); continue; }
      const link = entry.isSymbolicLink() && readableLink(root, abs);
      if (!entry.isFile() && !link) continue;
      const info = await stat(abs).catch(() => null);
      if (link && info?.isDirectory()) { if (depth < 8) linked.push([path, abs, depth + 1]); continue; }
      if (info?.isFile()) stamps.set(path, `${info.size}:${info.mtimeMs}`);
    }
  };
  await walk('', 0);
  /* and what is linked where no link could be made on the disk (a reference, kept in Studio's folder) */
  for (const ref of mediaReferences(root)) {
    const source = referenceSource(root, join(root, ...ref.name.split('/')));
    const info = source ? await stat(source).catch(() => null) : null;
    if (!source || !info) continue;
    if (info.isDirectory()) linked.push([ref.name, source, ref.name.split('/').length]);
    else if (info.isFile() && stamps.size < max) stamps.set(ref.name, `${info.size}:${info.mtimeMs}`);
  }
  for (const [path, dir, depth] of linked) if (depth <= 8) await walk(path, depth, dir);
  return stamps;
}

/**
 * Watch `root`; `send` gets each change once it settles. `follows`: the files plugins follow on their own (Follow).
 * Returns `close`.
 * @param {string} root @param {(event: FolderEvent) => void} send
 * `scanMs`: how often the files are read again for what the native watcher missed (fileStamps).
 * @param {{ watch?: typeof watchTree, follows?: readonly Follow[], scanMs?: number }} [options]
 */
export function watchFolder(root, send, { watch: watchFiles = watchTree, follows = [], scanMs = SCAN_MS } = {}) {
  let pendingFiles = false;
  /** @type {Set<string> | null} null: some change could not say which file */
  let paths = new Set();
  let timer = /** @type {NodeJS.Timeout | null} */ (null);
  let closed = false;
  let checking = false;
  let gone = false;
  const folderThere = () => Boolean(statSync(root, { throwIfNoEntry: false })?.isDirectory());
  /* each file followed: what it was when last read, its revision then, a change waiting, and whether its pages were told
     it is missing */
  const followed = follows.map((follow) => {
    const path = join(root, follow.file);
    /* Poll only the file's metadata. The native watcher still handles immediate updates and media changes. */
    const stamp = () => {
      try {
        const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
        return stat?.isFile() ? `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}` : null;
      } catch { return null; }
    };
    const there = () => Boolean(statSync(path, { throwIfNoEntry: false })?.isFile());
    const initialStamp = stamp();
    const state = { follow, stamp, there, checkedStamp: initialStamp, lastRev: '', pending: false, saidMissing: false };
    follow.read(root).then((f) => {
      if (!closed && !checking && !state.lastRev && initialStamp && stamp() === initialStamp) state.lastRev = f.rev;
    }, () => { state.checkedStamp = null; });
    return state;
  });

  const flush = async () => {
    timer = null;
    if (closed || gone || checking) return;
    checking = true;
    try {
      /* A missing file is not an empty one. Recheck after a short grace period: editors can replace files while
         saving, and a rename in Studio moves the subscription to its new folder, closing this watcher. */
      if (!folderThere() || followed.some((f) => !f.there())) {
        await new Promise((done) => setTimeout(done, GONE_RECHECK_MS));
        if (closed) return;
        if (!folderThere()) { gone = true; pendingFiles = false; for (const f of followed) f.pending = false; send({ type: 'gone' }); return; }
      }
      /* Only the folder going ends the project. A file followed can be missing for minutes while an agent writes it
         again (a tool that deletes the file, then adds it whole): its pages are told, and of it once it is back, even
         with the same text as before */
      for (const f of followed) {
        if (!f.there()) {
          f.pending = false;
          f.checkedStamp = null;
          if (!f.saidMissing) { f.saidMissing = true; f.lastRev = ''; send(/** @type {FolderEvent} */ ({ type: 'followed', file: f.follow.file, missing: true })); }
        } else if (f.saidMissing) { f.saidMissing = false; f.pending = true; }
      }
      const due = followed.filter((f) => f.pending);
      const files = pendingFiles;
      const changed = paths;
      for (const f of due) f.pending = false;
      pendingFiles = false;
      paths = new Set();
      for (const f of due) {
        const before = f.stamp();
        const { rev } = await f.follow.settle(root).catch(() => ({ rev: '' }));
        /* the same text written again (an editor's save, Studio's own write echoed back) is no change */
        if (closed) return;
        /* deleted during the read: wait for presence to settle instead of publishing an empty one */
        if (!folderThere() || !f.there()) { f.pending = true; return; }
        /* A failed read, or a write during that read, will be checked again on the next tick. */
        f.checkedStamp = rev ? before : null;
        if (rev && rev !== f.lastRev) { f.lastRev = rev; send(/** @type {FolderEvent} */ ({ type: 'followed', file: f.follow.file, rev })); }
      }
      if (files) {
        for (const f of followed) if (f.follow.files) await f.follow.files(root, changed ? [...changed] : null);
        if (closed) return;
        send(changed ? { type: 'files', paths: [...changed] } : { type: 'files' });
      }
    } catch {
      /* A file may be temporarily locked (for example during replacement on Windows). */
      for (const f of followed) f.checkedStamp = null;
    } finally {
      checking = false;
      if (!closed && !gone && (pendingFiles || followed.some((f) => f.pending))) schedule();
    }
  };
  const schedule = () => { if (!timer && !checking && !closed && !gone) timer = setTimeout(flush, SETTLE_MS); };

  /* what the native watcher reported since the last read of the files (`heardAll`: a change it could not name), so a
     read reports only what it missed */
  let heard = new Set();
  let heardAll = false;
  const changed = (/** @type {string | null} */ name) => {
    if (closed || gone) return;
    if (name) heard.add(name); else heardAll = true;
    if (!name) { pendingFiles = true; for (const f of followed) f.pending = true; paths = null; }
    else {
      const rel = name;
      if (IGNORED.test(rel) || WRITING.test(rel)) return;
      const f = followed.find((x) => x.follow.file === rel);
      if (f) f.pending = true;
      else { pendingFiles = true; paths?.add(rel); }
    }
    schedule();
  };
  let close = watchFiles(root, changed);
  /* The folder gone, a file followed gone or back, or a write the native watcher did not report. */
  const presence = setInterval(() => {
    if (closed || gone) return;
    try {
      const folder = folderThere();
      let turned = false;
      for (const f of followed) {
        const there = f.there();
        if (folder && there && f.stamp() !== f.checkedStamp) f.pending = true;
        if (there === f.saidMissing) turned = true;
      }
      if (pendingFiles || followed.some((f) => f.pending) || !folder || turned) schedule();
    } catch { for (const f of followed) f.checkedStamp = null; }
  }, PRESENCE_MS);
  presence.unref();
  /* The files read again for what the native watcher missed: a file whose size or time changed, one that came or went,
     and which it did not report, is a change as if it had (a file followed is presence's to check) */
  /** @type {Map<string, string> | null} */
  let stamps = null;
  let scanTimer = /** @type {NodeJS.Timeout | null} */ (null);
  const scan = async () => {
    scanTimer = null;
    if (closed || gone) return;
    const started = Date.now();
    /* what was reported before this read; what is reported while it reads is kept for the next */
    const known = heard, knownAll = heardAll;
    heard = new Set();
    heardAll = false;
    const now = await fileStamps(root).catch(() => null);
    if (closed || gone) return;
    if (now && stamps) {
      const missed = [];
      for (const [path, stamp] of now) if (stamps.get(path) !== stamp) missed.push(path);
      for (const path of stamps.keys()) if (!now.has(path)) missed.push(path);
      const own = new Set(follows.map((f) => f.file));
      const unheard = knownAll || heardAll ? [] : missed.filter((path) => !known.has(path) && !heard.has(path) && !own.has(path));
      if (unheard.length) { pendingFiles = true; for (const path of unheard) paths?.add(path); schedule(); }
    }
    if (now) stamps = now;
    scanTimer = setTimeout(() => void scan(), Math.max(scanMs, (Date.now() - started) * 10));
    scanTimer.unref();
  };
  void scan();
  const stop = () => { closed = true; clearInterval(presence); if (timer) clearTimeout(timer); if (scanTimer) clearTimeout(scanTimer); close(); };
  // Windows can rename a watched directory but refuses to rename its parent.
  // Keep subscriptions and pending edits while the native handle is released.
  stop.pause = () => {
    close();
    close = () => {};
    return () => {
      if (closed) return;
      close = watchFiles(root, changed);
      changed(null);
    };
  };
  return stop;
}

/**
 * Every change under `root`, as a folder-relative name (null: something changed, the system could not say what).
 * macOS and Windows watch a tree natively. Elsewhere Node's recursive watch follows each file's inode, so a file
 * replaced by a rename (film.html written by a rename, most editors' saves) goes unseen after the first time: there each
 * folder is watched on its own, which names whatever lands in it, and a new folder is taken in as it appears.
 * @param {string} root @param {(name: string | null) => void} onChange @param {boolean} [native] @returns {() => void} close
 */
export function watchTree(root, onChange, native = process.platform === 'darwin' || process.platform === 'win32') {
  if (native) {
    /* a folder that is not there (any more) is not watched: nothing comes of it */
    let watcher;
    try { watcher = watch(root, { recursive: true }, (_event, name) => onChange(name ? String(name).split('\\').join('/') : null)); }
    catch { return () => {}; }
    watcher.on('error', () => onChange(null));
    return () => watcher.close();
  }
  /** @type {Map<string, import('node:fs').FSWatcher>} folder-relative folder ('' for the root) → its watcher */
  const folders = new Map();
  const add = (/** @type {string} */ rel) => {
    if (folders.has(rel) || (rel && IGNORED.test(rel))) return;
    let watcher;
    try {
      watcher = watch(rel ? join(root, rel) : root, (_event, name) => {
        if (!name) { onChange(null); return; }
        const path = rel ? `${rel}/${name}` : String(name);
        onChange(path);
        /* a folder that just appeared (or moved in) is watched too, with what is already in it */
        try { if (readdirSync(join(root, path))) { add(path); addBelow(path); } } catch { /* a file, or gone */ }
      });
    } catch { return; }
    watcher.on('error', () => { watcher.close(); folders.delete(rel); onChange(null); });
    folders.set(rel, watcher);
  };
  const addBelow = (/** @type {string} */ rel) => {
    let entries;
    try { entries = readdirSync(rel ? join(root, rel) : root, { withFileTypes: true }); } catch { return; }
    for (const e of entries) if (e.isDirectory()) { const sub = rel ? `${rel}/${e.name}` : e.name; add(sub); addBelow(sub); }
  };
  add('');
  addBelow('');
  return () => { for (const w of folders.values()) w.close(); folders.clear(); };
}

/**
 * Every project someone is watching, and who: `subscribe` starts the folder's watcher with its first listener and stops
 * it with its last. `onChange` hears every change of a watched folder itself (not what `emit` tells); `follows`: the
 * files plugins follow on their own as a folder's watcher starts (Follow). `scanMs`: as watchFolder's.
 * @param {{ onChange?: (root: string, e: FolderEvent) => void, follows?: () => readonly Follow[], scanMs?: number }} [o]
 */
export function createWatchers({ onChange, follows = () => [], scanMs } = {}) {
  /** @typedef {{ root: string, listener: (e: FolderEvent) => void }} Subscription */
  /** @type {Map<string, { close: ReturnType<typeof watchFolder>, listeners: Set<Subscription> }>} */
  const byRoot = new Map();
  /** @param {string} root @param {Set<Subscription>} listeners */
  const start = (root, listeners) => ({ listeners, close: watchFolder(root, (e) => { onChange?.(root, e); for (const { listener } of listeners) listener(e); }, { follows: follows(), scanMs }) });
  return {
    /** @param {string} root @param {(e: FolderEvent) => void} listener */
    subscribe(root, listener) {
      let entry = byRoot.get(root);
      if (!entry) {
        entry = start(root, new Set());
        byRoot.set(root, entry);
      }
      const subscription = { root, listener };
      entry.listeners.add(subscription);
      return () => {
        const current = byRoot.get(subscription.root);
        if (!current) return;
        current.listeners.delete(subscription);
        if (!current.listeners.size) { current.close(); byRoot.delete(subscription.root); }
      };
    },
    /** Release open parts before moving their parent. Restore on failure unless the page has closed.
     * @param {string[]} roots */
    pause(roots) {
      const restore = [...new Set(roots)].map(root => byRoot.get(root)?.close.pause());
      return () => { for (const resume of restore.splice(0)) resume?.(); };
    },
    /** A renamed folder: keep its pages subscribed, but watch and read the new path. */
    move(/** @type {string} */ from, /** @type {string} */ to) {
      if (from === to) return;
      const entry = byRoot.get(from);
      if (!entry) return;
      entry.close();
      byRoot.delete(from);
      const target = byRoot.get(to);
      target?.close();
      for (const subscription of target?.listeners ?? []) entry.listeners.add(subscription);
      for (const subscription of entry.listeners) subscription.root = to;
      byRoot.set(to, start(to, entry.listeners));
    },
    /** The projects someone is watching now. */
    roots: () => [...byRoot.keys()],
    /** Tell everyone watching `root` something the folder itself does not say (a new version in its history). */
    emit(/** @type {string} */ root, /** @type {FolderEvent} */ event) { for (const { listener } of byRoot.get(root)?.listeners ?? []) listener(event); },
    closeAll() { for (const entry of byRoot.values()) entry.close(); byRoot.clear(); },
  };
}
