/**
 * The page's way to the chat's record (chat-store.mjs) and to the app's own preferences:
 *
 *   desktop:chat:load      { project } → { sessions, last, turns }   a turn the project's history keeps to undo
 *                          (Studio's history-turns.mjs) says so (`undoable`), one undone there too (`changesUndone`)
 *   desktop:chat:sessions  { project, sessions, last }   the page's list, joined with the one on disk (chat-store.mjs
 *                          keepSessions: only a delete takes a conversation off it); a list on disk that cannot be
 *                          read is not written over (load and this throw, `code` 'unreadable')
 *   desktop:chat:delete    { project, sessionId } → { ok, trashed, failed }   the conversation's files to the system's
 *                          trash (chat-store.mjs deleteConversation; a file it refuses stays and is said, the others
 *                          still go), then it off the list
 *   desktop:chat:turn      { project, turn, items }
 *   desktop:chat:log       { project, turnId, since? } → { file, cut, whole, events, calls, callsWhole, callsCut, at }
 *                          | { same } | null   (chat-store.mjs readLog): `since`, an earlier read's `at`, only what is
 *                          new; a turn of another agent with no model log yet (running, or from before there was one)
 *                          has its requests read from the agent's own record (or log) as it is now (agent-records.mjs)
 *   desktop:chat:reveal    { project, turnId? }   the turn's log (or the logs folder) in the file manager
 *   desktop:chat:ref-image { project, turnId, n, bytes } → { path }   a reference's picture, kept for the agent
 *   desktop:chat:attachment { project, name, bytes } → { path }   a file pasted into a message, kept for the agent
 *   desktop:chat:paths     { paths } → [{ path, folder, size? } | { path, error }]   files and folders dragged in
 *   desktop:chat:unsaved   { project, except? } → [{ turnId, events }]   turns with a log and no saved record
 *   desktop:chat:snapshot  { project, turnId }     the project's files as a turn starts (file-changes.mjs), kept here
 *   desktop:chat:handoff-digest { project, turnId, fresh? }  a text handoff's initial or current project digest, or null
 *   desktop:chat:cancel-handoff-digest { project, turnId }  stop optional verification without dropping undo
 *   desktop:chat:changes   { project, turnId, agent?, session?, expectedDigest? } → { files, cut, projectUnchanged?, undoable? } | null   what the turn
 *                          changed in them since; those it changed are handed to Studio as they were (`turns.keep`),
 *                          which keeps them in the project's history: `undoable`, kept
 *   desktop:chat:undo      { project, turnId } → { ok, restored, missed, kept } | { ok: false, code: 'gone' | 'failed',
 *                          error? }   Studio takes back what that turn changed, keeping what changed since (`kept`:
 *                          files with changes made since that stand), what it made to the trash
 *   desktop:prefs          → { developer, changes, notify } and `desktop:prefs:set` any; told on `desktop:prefs`
 *
 * `project` is a folder path, and only one Studio has as a project is read or written: the page cannot point the
 * app at any other folder.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PROJECT_DIR } from 'openfilm/kernel/project-folder';
import { RECORDED_AGENTS, agentRecordCalls, compactCalls } from './agent-records.mjs';
import { chatDir, deleteConversation, describePaths, flushRunningTurn, keepSessions, loadChat, logFile, logPrompt, readLog, saveAttachment, saveRefImage, saveRunningTurn, saveTurn, unsavedTurns, withoutPictures } from './chat-store.mjs';
import { loginShellVariables } from './environment.mjs';
import { changes, dropHold, handoffDigest, holdDir, ownChanges, snapshot, turnBefore } from './file-changes.mjs';

/** a turn's requests are those its agent's record has from a moment before it began to a moment after it ended */
const RECORD_MARGIN_MS = 1000;

/**
 * A log with no model requests, of a turn of an agent whose record (or log, `opened.log`) is read: its requests from
 * there, read now, whole (`callsWhole`) and without their pictures' bytes. The log as it was when there is none to
 * read. `prompt`: the turn's first event, when the read was only what is new (it does not have it).
 */
export async function withAgentRecord(found, prompt = null) {
  if (!found || 'same' in found || found.at.calls > 0) return found;
  const first = prompt ?? found.events.find((e) => e.kind === 'prompt');
  const done = [...found.events].reverse().find((e) => e.kind === 'done');
  const sessionId = first?.session?.sessionId;
  if (!RECORDED_AGENTS.includes(first?.agent) || !sessionId) return found;
  const read = agentRecordCalls({
    agent: first.agent, sessionId, cwd: first.cwd, env: await loginShellVariables({ staleOk: true }), log: first.opened?.log ?? null,
    from: first.t - RECORD_MARGIN_MS, to: done ? done.t + RECORD_MARGIN_MS : Date.now() + RECORD_MARGIN_MS,
  });
  return read?.calls.length ? { ...found, calls: withoutPictures(compactCalls(read.calls)), callsWhole: true } : found;
}

const WAIT_OPTIONS = [0, 10, 15, 30, 60];
const DEFAULT_WAIT = 15;

/**
 * The app's own preferences (`<dataDir>/preferences.json`): `developer`, each turn's log shown, and agents started with
 * their logging switches (off unless turned on); `agentWaitMinutes`, desktop agent idle limit (0 keeps waiting); `changes`, what each turn changed, under its reply (on); `notify`, the
 * system's notifications of a turn done, stopped or waiting while the window is not in front (off until enabled;
 * turn-notices.mjs); `tray`, × puts the window in the Windows notification area (on; tray.mjs), `trayTold`, the
 * app said so once, and `closeAsked`, the person said for good what × does (asked at ×, or set in Settings; the first
 * two are the app's own, not the page's to set).
 */
export function readPreferences(dataDir) {
  try {
    const raw = JSON.parse(readFileSync(join(dataDir, 'preferences.json'), 'utf8'));
    return {
      agentWaitMinutes: WAIT_OPTIONS.includes(raw.agentWaitMinutes) ? raw.agentWaitMinutes : DEFAULT_WAIT,
      developer: raw.developer === true, changes: raw.changes !== false, notify: raw.notify === true,
      notifyExports: raw.notifyExports === true, tray: raw.tray !== false, trayTold: raw.trayTold === true, closeAsked: raw.closeAsked === true,
    };
  } catch { return { agentWaitMinutes: DEFAULT_WAIT, developer: false, changes: true, notify: false, notifyExports: false, tray: true, trayTold: false, closeAsked: false }; }
}

/** Keep `patch` in the app's own preferences, with the rest as readPreferences gives them; returns them all. */
export function writePreferences(dataDir, patch) {
  const prefs = { ...readPreferences(dataDir), ...patch };
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, 'preferences.json'), `${JSON.stringify(prefs, null, 2)}\n`);
  return prefs;
}

/** how many turns' snapshots are kept at once: one per running turn, and a few whose end was never asked about */
const SNAPSHOTS_MAX = 8;
/** how long the chat waits for Studio to say which turns it keeps before it shows the conversation without */
const TURNS_WAIT_MS = 1500;

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ trusted: (event: any) => boolean, projects: () => Promise<string[]>, dataDir: string,
 *           reveal: (path: string) => void, trash: (path: string) => Promise<void>,
 *           tell: (channel: string, value: unknown) => void, log: (line: string) => void,
 *           turns: { keep: (dir: string, turnId: string, body: { agent?: string, session?: string, files: unknown[] }) => Promise<unknown>,
 *                    undo: (dir: string, turnId: string) => Promise<{ restored: number, missed: string[], kept: string[], shared?: string[], used?: string[] }>,
 *                    list: (dir: string) => Promise<{ turn: string, undone: boolean }[]>,
 *                    start?: (dir: string, turnId: string, session?: string) => Promise<unknown>, end?: (dir: string, turnId: string) => Promise<unknown> } }} opts
 *   `turns`: Studio's record of the project's turns (its history/turns routes); an error's `code` 'gone': none kept.
 *   `start`/`end`: a turn began and ended with nothing kept, for Studio's journal of who wrote what meanwhile
 *   (turn-journal.mjs), which `keep` ends too.
 */
export function registerChatIpc(ipcMain, { trusted, projects, dataDir, reveal, trash, tell, log, turns }) {
  /* the projects Studio has, asked again when a path is not among them (a project opened a moment ago) */
  let known = new Set();
  const project = async (path) => {
    if (typeof path !== 'string' || !path) throw new Error('which project?');
    const want = resolve(path);
    if (!known.has(want)) known = new Set((await projects()).map((p) => resolve(p)));
    if (!known.has(want)) throw new Error('not a project of Studio\'s');
    return want;
  };
  const handle = (channel, fn) => ipcMain.handle(channel, async (event, opts) => {
    if (!trusted(event)) throw new Error('not the window\'s page');
    try { return await fn(opts ?? {}); } catch (e) { log(`${channel}: ${e.message}\n`); throw e; }
  });

  handle('desktop:chat:load', async ({ project: path }) => {
    const dir = await project(path);
    const chat = loadChat(dir);
    /* the turns the project's history keeps can be undone, whenever: Studio says which (not waited on for long) */
    const kept = await Promise.race([turns.list(dir).catch(() => null), new Promise((done) => setTimeout(() => done(null), TURNS_WAIT_MS))]);
    if (Array.isArray(kept)) {
      const open = new Set(kept.filter((t) => !t.undone).map((t) => t.turn));
      const undone = new Set(kept.filter((t) => t.undone).map((t) => t.turn));
      for (const entry of chat.turns) {
        if (open.has(entry.turn.id)) entry.turn = { ...entry.turn, undoable: true };
        else if (undone.has(entry.turn.id)) entry.turn = { ...entry.turn, changesUndone: true };
      }
    }
    return chat;
  });
  handle('desktop:chat:sessions', async ({ project: path, sessions, last }) => { keepSessions(await project(path), { sessions, last }); return { ok: true }; });
  handle('desktop:chat:turn', async ({ project: path, turn, items }) => {
    const dir = await project(path);
    /* a turn still running is kept as it goes (App.tsx isActive): its whole transcript every few seconds, written
       off the window's thread; a finished turn waits for that snapshot and is written sync, whole on the disk */
    if (turn?.status === 'generating' || turn?.status === 'failing' || turn?.status === 'canceling') {
      await saveRunningTurn(dir, { turn, items });
    } else {
      await flushRunningTurn(dir, turn?.id);
      saveTurn(dir, { turn, items });
    }
    return { ok: true };
  });
  handle('desktop:chat:delete', async ({ project: path, sessionId }) => {
    const dir = await project(path);
    if (typeof sessionId !== 'string' || !sessionId) throw new Error('which conversation?');
    const done = await deleteConversation(dir, sessionId, trash);
    if (!done.ok) log(`desktop:chat:delete: not taken by the trash: ${done.failed.join(', ')}\n`);
    return done;
  });
  handle('desktop:chat:ref-image', async ({ project: path, turnId, n, bytes }) => saveRefImage(await project(path), turnId, n, bytes));
  handle('desktop:chat:attachment', async ({ project: path, name, bytes }) => saveAttachment(await project(path), name, bytes));
  handle('desktop:chat:paths', async ({ paths }) => describePaths(paths));
  handle('desktop:chat:unsaved', async ({ project: path, except }) => unsavedTurns(await project(path), {
    except: Array.isArray(except) ? except.filter((id) => typeof id === 'string') : [],
  }));
  handle('desktop:chat:log', async ({ project: path, turnId, since }) => {
    const dir = await project(path);
    const at = since && ['events', 'calls', 'callsFile'].every((key) => Number.isFinite(since[key])) ? since : null;
    const found = readLog(dir, turnId, { since: at });
    /* only what is new has no prompt: the agent's record is found from the log's first line */
    return withAgentRecord(found, found && !('same' in found) && !found.whole ? logPrompt(dir, turnId) : null);
  });
  /* the files as each running turn found them, by the turn: compared when the turn settles; with each, its links to
     the files it found (file-changes.mjs hold) */
  const snapshots = new Map();
  /** the files as the turns that changed some found them, by the turn: the latest few, for one picked up again
      (recover) to be compared with how it first found them. Undoing one is Studio's (its record in the history). */
  const settled = new Map();
  const forget = (/** @type {Map<string, { hold: string | null }>} */ kept, /** @type {string} */ turnId) => {
    void dropHold(kept.get(turnId)?.hold ?? null);
    kept.delete(turnId);
  };
  handle('desktop:chat:snapshot', async ({ project: path, turnId, recover, session }) => {
    const dir = await project(path);
    /* the conversation it is in: what Studio writes for its agent's requests is its turn's (turn-journal.mjs) */
    const conversation = typeof session === 'string' && /^[\w:.-]{1,120}$/.test(session) ? session : undefined;
    if (recover === true) {
      const again = () => turns.start?.(dir, turnId, conversation).catch(() => {});
      if (snapshots.get(turnId)?.dir === dir) { await again(); return { ok: true }; }
      const original = settled.get(turnId);
      if (original?.dir === dir) {
        settled.delete(turnId);
        snapshots.set(turnId, original);
        await again();
        return { ok: true };
      }
    }
    const hold = holdDir(dir, turnId);
    /* links left from before (the app closed on a turn) are no use now: only the turns this launch knows keep theirs */
    const turnFiles = join(dir, PROJECT_DIR, 'cache', 'turn-files');
    const known = new Set([...snapshots.values(), ...settled.values()].map((k) => k.hold));
    let left = [];
    try { left = readdirSync(turnFiles); } catch { /* none */ }
    await Promise.all(left.map((name) => join(turnFiles, name)).filter((p) => !known.has(p)).map(dropHold));
    const taken = await snapshot(dir, { hold, kept: true });
    forget(snapshots, turnId);
    snapshots.set(turnId, { dir, taken, hold });
    while (snapshots.size > SNAPSHOTS_MAX) forget(snapshots, snapshots.keys().next().value);
    /* Studio keeps who writes what from now on (turn-journal.mjs), so the turn's record is its own writes */
    await turns.start?.(dir, turnId, conversation).catch((e) => log(`desktop:chat:snapshot: Studio's journal did not start: ${e.message}\n`));
    return { ok: true };
  });
  // Optional replay checks never outlive Stop or tie up the next send on a slow drive.
  const verifying = new Map();
  const verify = async (dir, turnId, read) => {
    const key = JSON.stringify([dir, turnId]);
    const controller = new AbortController();
    verifying.get(key)?.abort();
    verifying.set(key, controller);
    try { return await read(AbortSignal.any([controller.signal, AbortSignal.timeout(3000)])); }
    finally { if (verifying.get(key) === controller) verifying.delete(key); }
  };
  handle('desktop:chat:cancel-handoff-digest', async ({ project: path, turnId }) => {
    verifying.get(JSON.stringify([await project(path), turnId]))?.abort();
  });
  handle('desktop:chat:handoff-digest', async ({ project: path, turnId, fresh }) => {
    const dir = await project(path);
    return verify(dir, turnId, async (signal) => {
      // Before the initial send use the turn's snapshot. After a failed resume take a fresh one.
      if (fresh) {
        try { return await handoffDigest(dir, await snapshot(dir, { kept: true, signal }), signal); }
        catch { return null; }
      }
      const kept = snapshots.get(turnId);
      return kept?.dir === dir ? handoffDigest(dir, kept.taken, signal) : null;
    });
  });
  handle('desktop:chat:changes', async ({ project: path, turnId, agent, session, expectedDigest }) => {
    const dir = await project(path);
    const kept = snapshots.get(turnId);
    snapshots.delete(turnId);
    const ended = () => { void turns.end?.(dir, turnId).catch(() => {}); };
    if (!kept || kept.dir !== dir) { void dropHold(kept?.hold ?? null); ended(); return null; }
    let found = expectedDigest
      ? await verify(dir, turnId, signal => changes(dir, kept.taken, expectedDigest, signal))
      : await changes(dir, kept.taken);
    /* a folder too large to read whole is never undone: what lies past the reading would look added */
    if (!found.files.length || found.cut) {
      const dropped = dropHold(kept.hold);
      ended();
      // Unlinking updates ctime. Finish before a retry can mistake our own cleanup for a write.
      if (found.projectUnchanged) await dropped;
      return found;
    }
    /* handed to Studio as the files were, kept in the project's history: undone whenever, after a restart too. What
       others wrote meanwhile (the person in Studio, another conversation) is theirs: Studio keeps the turn's own, and
       says which files those are, as they are its own */
    let undoable = false;
    try {
      const files = await turnBefore(kept.taken, kept.hold, found.files);
      const record = /** @type {{ files?: number, own?: unknown } | null} */ (await turns.keep(dir, turnId, { files, ...(typeof agent === 'string' ? { agent } : {}), ...(typeof session === 'string' ? { session } : {}) }));
      found = ownChanges(found, record?.own, kept.taken);
      undoable = found.files.length > 0;
    } catch (e) { log(`desktop:chat:changes: the turn was not kept to undo: ${e.message}\n`); ended(); }
    forget(settled, turnId);
    settled.set(turnId, kept);
    while (settled.size > SNAPSHOTS_MAX) forget(settled, settled.keys().next().value);
    return { ...found, ...(undoable ? { undoable: true } : {}) };
  });
  handle('desktop:chat:undo', async ({ project: path, turnId }) => {
    const dir = await project(path);
    if (typeof turnId !== 'string' || !turnId) throw new Error('which turn?');
    try {
      const done = await turns.undo(dir, turnId);
      forget(settled, turnId);
      return { ok: true, restored: done.restored, missed: done.missed, kept: done.kept, ...(done.shared?.length ? { shared: done.shared } : {}), ...(done.used?.length ? { used: done.used } : {}) };
    } catch (e) {
      if (e.code === 'gone') return { ok: false, code: 'gone' };
      log(`desktop:chat:undo: ${e.message}\n`);
      return { ok: false, code: 'failed', error: e.message };
    }
  });
  handle('desktop:chat:reveal', async ({ project: path, turnId }) => {
    const dir = await project(path);
    const file = logFile(dir, turnId);
    const logs = join(chatDir(dir), 'logs');
    mkdirSync(logs, { recursive: true });
    reveal(file && existsSync(file) ? file : logs);
    return { ok: true };
  });

  /* the app's own preferences: kept by the app, not by the page (whose storage is its address's) */
  handle('desktop:prefs', async () => readPreferences(dataDir));
  handle('desktop:prefs:set', async (next) => {
    const patch = {};
    for (const key of ['developer', 'changes', 'notify', 'notifyExports', 'tray']) if (typeof next[key] === 'boolean') patch[key] = next[key];
    if (WAIT_OPTIONS.includes(next.agentWaitMinutes)) patch.agentWaitMinutes = next.agentWaitMinutes;
    /* × set in Settings is said for good: it asks no more */
    if ('tray' in patch) patch.closeAsked = true;
    const prefs = writePreferences(dataDir, patch);
    tell('desktop:prefs', prefs);
    return prefs;
  });

  /* The same snapshot the turn will compare for Undo. A prompt cannot look up another project's files. */
  return {
    projectFiles(dir, turnId) {
      const item = snapshots.get(turnId);
      return item?.dir === resolve(dir) && !item.taken.cut ? item.taken.files : undefined;
    },
  };
}
