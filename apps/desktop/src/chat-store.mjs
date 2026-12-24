/**
 * The chat's record of a project, kept in the project's own folder, so it goes where the project goes and is there
 * whatever the window's address. Two parts, each its own folder (a project's export takes or leaves each one):
 *
 * the conversations, `.openfilm/chat/`:
 *   sessions.json          the conversations (the session bar's list) and the one shown last
 *   turns/<turn>.json      each finished turn: what was asked and how it ended, and what the chat shows of it
 *   agent/                 the app's own agent's sessions (pi-agent.mjs), so a conversation goes on where it stopped
 *
 * the debug logs, `.openfilm/logs/`:
 *   <turn>.jsonl           each turn as it happened, one event a line: the prompt and its settings, every
 *                          update the agent sent (what it said and thought, each tool call with its input and output),
 *                          every question and permission and the answer, how it ended; for whoever needs every detail.
 *                          A picture in an event is kept as a file (images/), a text longer than STRING_MAX in a line
 *                          still over LINE_MAX is cut, and past LOG_MAX the agent's updates are no longer kept (a
 *                          `cut` line says so, and at the end how many were left out): a log stays a size to read
 *   <turn>.model.jsonl     each request the agent made to its model in that turn, and the answer: the app's own
 *                          agent's as Pi sends it (pi-agent.mjs); Claude Code's and Codex's read from their own records
 *                          once the turn ends (agent-records.mjs). A request carries the whole conversation, so a
 *                          line keeps only what is new: `prefix`, how many of the last request's messages come first,
 *                          then its own; `systemPrompt` and `tools` only when they changed. Its pictures are files
 *                          too, and past MODEL_LOG_MAX no more requests are kept (a `cut` line says so)
 *   images/<sha1>.<ext>    each picture a message carried to its agent or a tool gave back, by its content (the log
 *                          names the file)
 *
 * the pictures a message's references point at, `.openfilm/refs/`:
 *   <turn>-<n>.jpg         the picture of the message's reference [n] (a frame, or the part of it pointed at), for its
 *                          agent to look at: the message names the path
 *
 * the files pasted into a message, `.openfilm/attachments/`:
 *   <name>                 a file with no place on the disk of its own (a screenshot, a picture copied from a page),
 *                          kept for the agent: the message names the path. A file or folder dragged in from the disk
 *                          stays where it is, and the message names that path instead
 *
 * A conversation deleted takes its own files of these to the system's trash, and leaves those another may share
 * (conversationFiles says which).
 *
 * The list is never lost to a read or a write (River, 2026-12-05, on a person's report that their chat history went
 * missing now and then): a list that is there and cannot be read throws (`code` 'unreadable'), and is never taken for
 * "no conversations", which the next write would make so; one that is not a list (cut short by a crash) is kept aside
 * as `sessions.json.broken-<time>` and made again from the turns; the page's list joins the one on disk (keepSessions:
 * only a delete takes a conversation off it); a conversation whose turns are there and which is not on the list comes
 * back on it (loadChat); and the list and the turns are on the disk before they take the place of what was there.
 *
 * `.openfilm/` is Studio's own (its projects.mjs says what else is there): a film never reads it, and nothing in it is
 * served. Reads no Electron module, so `node --test` can use it.
 */
import { createHash } from 'node:crypto';
import { closeSync, createWriteStream, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open as openAsync, rename as renameAsync, rm as rmAsync } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { PROJECT_DIR, settleEarlierDir } from 'openfilm/kernel/project-folder';

/** a turn's id (`local:…`) and the file it names (no `:`, which Windows does not allow in a name) */
const ID = /^[\w:-]{1,120}$/;
const fileOf = (id) => id.replace(/:/g, '-');
/** the most of a log's events given at once, as they are shown (pictures' bytes left out): a longer log is given as
    its first line (the prompt) and its end, as the last of a very long turn is what explains how it ended */
const EVENTS_READ_MAX = 8 * 1024 * 1024;
/** the most of a log's file read for that: its end (a reader further behind than this starts over) */
const RAW_READ_MAX = 64 * 1024 * 1024;
/** a turn's log keeps the agent's updates up to this size; past it, only the turn's own events (how it ended) */
const LOG_MAX = 32 * 1024 * 1024;
/** a turn's model log keeps requests up to this size */
const MODEL_LOG_MAX = 64 * 1024 * 1024;
/** a line longer than this has its pictures kept as files (written) or left out (read) */
const PICTURES_FROM = 16 * 1024;
/** a line still longer than this, once its pictures are out, has each text longer than STRING_MAX cut */
const LINE_MAX = 1024 * 1024;
const STRING_MAX = 64 * 1024;

/* a project of an earlier OpenFilm keeps its conversations in `.film/` until it is moved (settleEarlierDir) */
export const chatDir = (project) => { settleEarlierDir(project); return join(project, PROJECT_DIR, 'chat'); };
export const logsDir = (project) => join(project, PROJECT_DIR, 'logs');
export const refsDir = (project) => join(project, PROJECT_DIR, 'refs');
export const attachmentsDir = (project) => join(project, PROJECT_DIR, 'attachments');
/** a reference's picture: a JPEG, of a frame at most 1280 px wide (the page makes it so) */
const REF_IMAGE_MAX = 8 * 1024 * 1024;
const REF_MAX = 64;
/** where the app's own agent keeps its sessions of conversations in this project */
export const agentSessionsDir = (project) => join(chatDir(project), 'agent');

/**
 * `text` in place of `file`, whole or not at all. `sync`: on the disk before it takes the place of what was there (the
 * chat's own record: a crash of the computer leaves the old list or the new one, never an empty file).
 */
function writeAtomic(file, text, { sync = false } = {}) {
  const tmp = `${file}.${process.pid}.tmp`;
  if (!sync) {
    writeFileSync(tmp, text);
    renameSync(tmp, file);
    return;
  }
  try {
    const fd = openSync(tmp, 'w');
    try {
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  /* the new name too (a folder cannot be opened to sync on Windows, where the rename is kept as it is made) */
  if (process.platform === 'win32') return;
  try {
    const fd = openSync(dirname(file), 'r');
    try { fsyncSync(fd); } finally { closeSync(fd); }
  } catch { /* the file is whole; only its name may wait */ }
}

/** The same as writeAtomic with `sync`, off the window's thread (the file I/O and fsync run in libuv's pool). */
let writeNo = 0;
async function writeAtomicAsync(file, text) {
  const tmp = `${file}.${process.pid}.${++writeNo}.tmp`;
  try {
    const handle = await openAsync(tmp, 'w');
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally { await handle.close(); }
    await renameAsync(tmp, file);
  } catch (e) {
    await rmAsync(tmp, { force: true }).catch(() => {});
    throw e;
  }
  /* the new name too (a folder cannot be opened to sync on Windows, where the rename is kept as it is made) */
  if (process.platform === 'win32') return;
  try {
    const handle = await openAsync(dirname(file), 'r');
    try { await handle.sync(); } finally { await handle.close(); }
  } catch { /* the file is whole; only its name may wait */ }
}

function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

const sessionsFile = (project) => join(chatDir(project), 'sessions.json');
const conversations = (list) => (Array.isArray(list) ? list.filter((s) => s && typeof s === 'object' && typeof s.id === 'string' && s.id) : []);

/**
 * The list as kept: { sessions, last }. No file: none yet. A file there that cannot be read (another program holding
 * it, too many files open, a disk gone) throws, `code` 'unreadable': what it holds is not known, so it is never
 * written over. A file that is not a list (cut short, written over with something else) is kept aside beside it
 * (`sessions.json.broken-<time>`) and the list is empty, made again from the turns by loadChat (`broken`).
 */
function readList(project) {
  const file = sessionsFile(project);
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (e) {
    if (e?.code === 'ENOENT') return { sessions: [], last: null, broken: false };
    throw Object.assign(new Error(`The project's conversations could not be read (${e?.code ?? e?.message ?? e}).`), { code: 'unreadable' });
  }
  let kept = null;
  try { kept = JSON.parse(text); } catch { /* not a list */ }
  if (!kept || typeof kept !== 'object' || !Array.isArray(kept.sessions)) {
    const aside = `${file}.broken-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    try { renameSync(file, aside); } catch (e) {
      throw Object.assign(new Error(`The project's conversations could not be read (${e?.code ?? e?.message ?? e}).`), { code: 'unreadable' });
    }
    return { sessions: [], last: null, broken: true };
  }
  return { sessions: conversations(kept.sessions), last: typeof kept.last === 'string' ? kept.last : null, broken: false };
}

/**
 * The navigation needs only this small index, even for a project with many large transcripts. Throws as readList; a
 * list that was not one is made again from the turns at once (loadChat).
 */
export function readSessions(project) {
  const list = readList(project);
  const { sessions, last } = list.broken ? loadChat(project) : list;
  return { sessions, last };
}

/** A conversation's title made from what was said in its first turn, as the chat makes one (App.tsx) */
const titleFrom = (prompt) => String(prompt ?? '').replace(/\[\d+: ([^\]]*)\](?:\([^()]*\))?/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 80);
/** a turn the conversation shows: not undone, nor one the agent started by itself that ended with nothing (unprompted.ts) */
const shownTurn = ({ turn, items }) => turn.undone !== true
  && !(turn.origin === 'background' && (turn.status === 'ready' || turn.status === 'cancelled') && !turn.error && items.length === 0);

/**
 * The list with every conversation whose turns are there: one not on it (its line lost) comes back, named from its
 * first message, at the time of its last; one on it that counts no turns though it shows some (the sidebar leaves
 * those out) counts them. → { sessions, healed }
 */
function withTheirTurns(sessions, turns) {
  const shown = new Map();
  for (const entry of turns) {
    const id = entry.turn.sessionId;
    if (typeof id !== 'string' || !id || !shownTurn(entry)) continue;
    shown.set(id, [...(shown.get(id) ?? []), entry.turn]);
  }
  let healed = false;
  const listed = new Set(sessions.map((s) => s.id));
  const out = sessions.map((s) => {
    const count = shown.get(s.id)?.length ?? 0;
    if (!count || (typeof s.turns === 'number' && s.turns > 0)) return s;
    healed = true;
    return { ...s, turns: count };
  });
  for (const [id, own] of shown) {
    if (listed.has(id)) continue;
    healed = true;
    const first = own[0];
    const latest = own.at(-1);
    const agent = [...own].reverse().map((t) => t.localAgent?.id).find((a) => typeof a === 'string' && a);
    out.push({
      id, title: titleFrom(first.prompt), createdAt: String(first.createdAt ?? latest.updatedAt ?? new Date(0).toISOString()),
      updatedAt: String(latest.updatedAt ?? latest.createdAt ?? first.createdAt), turns: own.length, ...(agent ? { agent } : {}),
    });
  }
  return { sessions: out, healed };
}

/**
 * The project's conversations and finished turns, as the chat shows them. Throws as readList. A conversation whose
 * turns are there and whose line on the list is not (or counts none) is put back on it, and the list kept so.
 */
export function loadChat(project) {
  const dir = chatDir(project);
  const list = readList(project);
  const turns = [];
  let names = [];
  try { names = readdirSync(join(dir, 'turns')).filter((n) => n.endsWith('.json')); } catch { /* none yet */ }
  for (const name of names) {
    const entry = readJson(join(dir, 'turns', name), null);
    if (entry?.turn?.id && Array.isArray(entry.items)) turns.push(entry);
  }
  turns.sort((a, b) => String(a.turn.createdAt).localeCompare(String(b.turn.createdAt)));
  const { sessions, healed } = withTheirTurns(list.sessions, turns);
  if (healed || list.broken) {
    try { saveSessions(project, { sessions, last: list.last }); } catch { /* shown now; kept with the next change */ }
  }
  return { sessions, last: list.last, turns };
}

/** The list written as it is given (the app's own changes, made to the list it read a moment before). */
export function saveSessions(project, { sessions, last }) {
  const dir = chatDir(project);
  mkdirSync(dir, { recursive: true });
  writeAtomic(sessionsFile(project), `${JSON.stringify({ version: 1, last: typeof last === 'string' ? last : null, sessions: Array.isArray(sessions) ? sessions : [] }, null, 1)}\n`, { sync: true });
}

/**
 * The page's list, kept: written over the one on disk, with each conversation on disk it does not have kept after its
 * own. A page's list can be behind (read before another wrote, or written from a copy of it): only a delete
 * (deleteConversation, dropSession) takes a conversation off the list. One on disk that cannot be read: nothing is
 * written (throws as readList).
 */
export function keepSessions(project, { sessions, last }) {
  const disk = readList(project);
  const given = conversations(sessions);
  const ids = new Set(given.map((s) => s.id));
  const kept = [...given, ...disk.sessions.filter((s) => !ids.has(s.id))];
  const shown = typeof last === 'string' && last ? last : disk.last;
  saveSessions(project, { sessions: kept, last: shown });
}

/** Where a turn's record is kept, checked; throws 'not a turn' for an id or items it cannot keep. */
function turnFile(project, entry) {
  const id = entry?.turn?.id;
  if (typeof id !== 'string' || !ID.test(id) || !Array.isArray(entry.items)) throw new Error('not a turn');
  const dir = join(chatDir(project), 'turns');
  mkdirSync(dir, { recursive: true });
  return join(dir, `${fileOf(id)}.json`);
}

/** A finished turn's record, on the disk before it takes the place of what was there. */
export function saveTurn(project, entry) {
  writeAtomic(turnFile(project, entry), JSON.stringify({ turn: entry.turn, items: entry.items }), { sync: true });
}

/** the running turns' snapshots being written, by their file: one write at a time, the newest waiting one next */
const runningWrites = new Map();

/**
 * Keep a turn that is still running: its whole transcript, written off the window's thread (writeAtomicAsync) so
 * a long turn's snapshots, saved every few seconds, do not hold the window; only the newest snapshot waits while a
 * write is under way. Resolves once this snapshot (or a newer one received meanwhile) is on the disk.
 */
export function saveRunningTurn(project, entry) {
  const file = turnFile(project, entry);
  const text = JSON.stringify({ turn: entry.turn, items: entry.items });
  let state = runningWrites.get(file);
  if (!state) { state = { waiting: null, writing: null }; runningWrites.set(file, state); }
  state.waiting = text;
  if (!state.writing) {
    state.writing = (async () => {
      try {
        while (state.waiting !== null) {
          const next = state.waiting;
          state.waiting = null;
          await writeAtomicAsync(file, next);
        }
      } finally {
        /* a write the disk refused leaves no waiting snapshot behind: the next keep asks again, afresh */
        state.writing = null;
        state.waiting = null;
        runningWrites.delete(file);
      }
    })();
  }
  return state.writing;
}

/**
 * A finished record waits for the running turn's last snapshot, so the one written before it never takes its place.
 * A snapshot that could not be written does not hold the finished record: that is written anyway.
 */
export async function flushRunningTurn(project, turnId) {
  if (typeof turnId !== 'string' || !ID.test(turnId)) return;
  const file = join(chatDir(project), 'turns', `${fileOf(turnId)}.json`);
  while (runningWrites.get(file)?.writing) {
    try { await runningWrites.get(file).writing; } catch { /* the finished record is written anyway */ }
  }
}

/**
 * Keep the picture of reference [n] of a turn; → its path in the project (`.openfilm/refs/<turn>-<n>.jpg`). The name is
 * made here from the turn's id and the number, both checked, so the page cannot write anywhere else, nor anything but a
 * JPEG of a sensible size.
 */
export function saveRefImage(project, turnId, n, bytes) {
  if (typeof turnId !== 'string' || !ID.test(turnId)) throw new Error('not a turn');
  if (!Number.isInteger(n) || n < 1 || n > REF_MAX) throw new Error('not a reference number');
  const data = bytes instanceof Uint8Array ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : null;
  if (!data || data.length < 3 || data.length > REF_IMAGE_MAX) throw new Error('not a picture');
  if (data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) throw new Error('not a JPEG');
  const name = `${fileOf(turnId)}-${n}.jpg`;
  const dir = refsDir(project);
  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, name), data);
  return { path: `.openfilm/refs/${name}` };
}

/**
 * Keep a file pasted into a message; → its path in the project (`.openfilm/attachments/<name>`). The name is cut to its last
 * part and cleaned here, so the page cannot write anywhere else; a name already there gets ` 2`, ` 3`… before its ending.
 */
export function saveAttachment(project, name, bytes) {
  const data = bytes instanceof Uint8Array ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : null;
  if (!data || !data.length) throw new Error('the file is empty');
  const cleaned = String(name ?? '').split(/[/\\]/).pop().replace(/[\u0000-\u001f<>:"|?*]+/g, '').replace(/^[.\s]+/, '').trim() || 'file';
  const ending = /(\.[^.]{1,10})$/.exec(cleaned)?.[1] ?? '';
  const stem = (ending ? cleaned.slice(0, -ending.length) : cleaned).slice(0, 200 - ending.length) || 'file';
  const clean = `${stem}${ending}`;
  const dir = attachmentsDir(project);
  mkdirSync(dir, { recursive: true });
  for (let n = 1; ; n++) {
    const file = n === 1 ? clean : `${stem.slice(0, 200 - ending.length - String(n).length - 1)} ${n}${ending}`;
    if (existsSync(join(dir, file))) continue;
    writeAtomic(join(dir, file), data);
    return { path: `.openfilm/attachments/${file}` };
  }
}

/**
 * What each path dragged into a message is: a file (its size) or a folder; `error` for one that is not there or cannot
 * be read. Nothing is copied: the message names the path where it is.
 */
export function describePaths(paths) {
  return (Array.isArray(paths) ? paths : []).map((path) => {
    if (typeof path !== 'string' || !isAbsolute(path)) return { path: String(path), error: 'That is not a file.' };
    try {
      const found = statSync(path);
      return found.isDirectory() ? { path, folder: true } : { path, folder: false, size: found.size };
    } catch {
      return { path, error: 'That file is not there any more.' };
    }
  });
}

/** A picture's bytes (base64) in a log's value: Pi's and ACP's image blocks (`data`), a provider's (`source.data`). */
function pictureData(value) {
  if (!value || typeof value !== 'object' || value.type !== 'image') return null;
  const data = typeof value.data === 'string' ? value.data : typeof value.source?.data === 'string' ? value.source.data : null;
  return data ? data : null;
}

/**
 * A copy of `value` (as JSON gives it) with each picture as `swap(block, data)` says, and (`cut`) each text longer than
 * STRING_MAX cut to it, saying how much more there was.
 */
function reshaped(value, swap, cut) {
  const walk = (v) => {
    if (typeof v === 'string') return cut && v.length > STRING_MAX ? `${v.slice(0, STRING_MAX)}… [${v.length - STRING_MAX} more characters not kept]` : v;
    if (!v || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(walk);
    const data = pictureData(v);
    if (data) return swap(v, data);
    const out = {};
    for (const [key, x] of Object.entries(v)) out[key] = walk(x);
    return out;
  };
  return walk(value);
}

/** A picture block without its bytes: its type and size, and what else `more` adds (its file). */
function pictureWithout(block, data, more = {}) {
  const { data: _data, source, ...rest } = block;
  const mimeType = block.mimeType ?? source?.media_type;
  return { ...rest, ...(source ? { source: { ...source, data: undefined } } : {}), mimeType, bytes: Buffer.byteLength(data, 'base64'), ...more };
}

/** A log's line as it is kept: a long one with its pictures as files (saveLogImage), and its long texts cut if still too long. */
function keptLine(project, line) {
  if (line.length <= PICTURES_FROM) return line;
  const swap = (block, data) => pictureWithout(block, data, { file: saveLogImage(project, data, block.mimeType ?? block.source?.media_type) });
  const out = JSON.stringify(reshaped(JSON.parse(line), swap, false));
  return out.length > LINE_MAX ? JSON.stringify(reshaped(JSON.parse(out), swap, true)) : out;
}

/** A line of a log as read: parsed, a long one without its pictures' bytes (a log from before they were kept as files). */
function readLine(text) {
  let value;
  try { value = JSON.parse(text); } catch { return null; /* half a line, from a crash mid-write */ }
  if (text.length <= PICTURES_FROM) return value;
  const out = reshaped(value, (block, data) => pictureWithout(block, data), false);
  return text.length > LINE_MAX && JSON.stringify(out).length > LINE_MAX ? reshaped(out, (block) => block, true) : out;
}

/** A value read with its pictures' bytes left out (an agent's own record, read as it runs). */
export const withoutPictures = (value) => reshaped(value, (block, data) => pictureWithout(block, data), false);

/**
 * Each whole line of `file` from byte `from` to `to`, read a part at a time (a log is never in memory at once);
 * → where the last whole line ends (a line being written stays for the next read).
 */
function eachLine(file, from, to, onLine) {
  const fd = openSync(file, 'r');
  try {
    const part = Buffer.alloc(1024 * 1024);
    let pending = [];
    let at = from;
    let end = from;
    while (at < to) {
      const got = readSync(fd, part, 0, Math.min(part.length, to - at), at);
      if (!got) break;
      let start = 0;
      for (let i = part.indexOf(10, 0); i !== -1 && i < got; i = part.indexOf(10, i + 1)) {
        const line = pending.length ? Buffer.concat([...pending, part.subarray(start, i)]) : part.subarray(start, i);
        pending = [];
        onLine(line.toString('utf8'));
        start = i + 1;
        end = at + start;
      }
      if (start < got) pending.push(Buffer.from(part.subarray(start, got)));
      at += got;
    }
    return end;
  } finally { closeSync(fd); }
}

const statOf = (file) => { try { return statSync(file); } catch { return null; } };

/** Where a turn's log is (it may not be there yet); null: not a turn's id. */
export function logFile(project, turnId) {
  return typeof turnId === 'string' && ID.test(turnId) ? join(logsDir(project), `${fileOf(turnId)}.jsonl`) : null;
}

/** A turn's first event, its prompt (who was asked, with what), read alone; null: no log, or no line yet. */
export function logPrompt(project, turnId) {
  const file = logFile(project, turnId);
  const found = file ? statOf(file) : null;
  if (!found) return null;
  let first = null;
  eachLine(file, 0, Math.min(found.size, LINE_MAX), (text) => { first ??= text; });
  return first === null ? null : readLine(first);
}

/**
 * A turn's log as a reader is shown it: { file, cut, events, calls, callsCut, at } — its events ([{ t, kind, … }], a
 * broken line left out), its first and as many of its last as EVENTS_READ_MAX holds (`cut`: some between are not), and its
 * model requests (`callsCut`: past its most, the later ones were not kept), pictures' bytes left out. `at`: where this
 * read stopped. `since`: an earlier read's `at`: only what was written after it, `whole` false (`callsWhole` false:
 * the requests too); nothing new: `{ same: true }`. A reader too far behind, or a model log written again since, is
 * given it whole again. `calls` false: the events alone.
 */
export function readLog(project, turnId, { since = null, calls: withCalls = true } = {}) {
  const file = logFile(project, turnId);
  const found = file ? statOf(file) : null;
  if (!found) return null;
  const model = join(logsDir(project), `${fileOf(turnId)}.model.jsonl`);
  const modelFound = withCalls ? statOf(model) : null;
  const modelSize = modelFound?.size ?? 0;
  const modelId = modelFound?.ino ?? 0;
  if (since && since.events === found.size && since.calls === modelSize && since.callsFile === modelId) return { same: true };

  /* the events read, as many of the last as fit in EVENTS_READ_MAX as shown */
  const kept = [];
  let first = 0;
  let keptSize = 0;
  const add = (text) => {
    const event = readLine(text);
    if (!event) return;
    const size = text.length <= PICTURES_FROM ? text.length : JSON.stringify(event).length;
    kept.push({ event, size });
    keptSize += size;
    while (keptSize > EVENTS_READ_MAX && first < kept.length - 1) keptSize -= kept[first++].size;
  };
  const onward = since && since.events <= found.size && found.size - since.events <= RAW_READ_MAX;
  let eventsAt;
  let skipped = false;
  if (onward) eventsAt = eachLine(file, since.events, found.size, add);
  else if (found.size <= RAW_READ_MAX) eventsAt = eachLine(file, 0, found.size, add);
  else {
    /* from the first line that starts in the end read */
    let partial = true;
    eventsAt = eachLine(file, found.size - RAW_READ_MAX - 1, found.size, (text) => { if (partial) partial = false; else add(text); });
    skipped = true;
  }
  /* some left out: the first line (the prompt: who, with what) and the end; a reader reading on is given that whole */
  const cut = skipped || first > 0;
  const whole = !onward || first > 0;
  const events = kept.slice(first).map((k) => k.event);
  if (cut) {
    const head = logPrompt(project, turnId);
    if (head && (events[0]?.t !== head.t || events[0]?.kind !== head.kind)) events.unshift(head);
  }

  const calls = [];
  let callsCut = false;
  const onwardCalls = since && since.callsFile === modelId && since.calls <= modelSize;
  const callsAt = modelFound
    ? eachLine(model, onwardCalls ? since.calls : 0, modelSize, (text) => {
      const call = readLine(text);
      if (!call) return;
      if (call.kind === 'cut') callsCut = true;
      else calls.push(call);
    })
    : 0;
  return {
    file, cut, whole, events, calls, callsWhole: !onwardCalls, callsCut,
    at: { events: eventsAt, calls: callsAt, callsFile: modelId },
  };
}

/** how many turns found only in the logs are read at once (the newest), and the most of each log that is read */
const UNSAVED_MAX = 20;

/**
 * The turns that have a log and no saved record (`.openfilm/chat/turns`): ones the app closed on, or crashed in, before it
 * kept them. Each with its events, for the chat to make what it shows of it again; the newest first, at most
 * UNSAVED_MAX. `except`: turn ids not to read (running now).
 */
export function unsavedTurns(project, { except = [] } = {}) {
  let names = [];
  try { names = readdirSync(logsDir(project)).filter((n) => n.endsWith('.jsonl') && !n.endsWith('.model.jsonl')); } catch { return []; }
  const saved = new Set((() => { try { return readdirSync(join(chatDir(project), 'turns')); } catch { return []; } })());
  const skip = new Set(except.map(fileOf));
  const found = names
    .map((name) => name.slice(0, -'.jsonl'.length))
    .filter((base) => !saved.has(`${base}.json`) && !skip.has(base))
    .map((base) => ({ base, at: statSync(join(logsDir(project), `${base}.jsonl`)).mtimeMs }))
    .sort((a, b) => b.at - a.at)
    .slice(0, UNSAVED_MAX);
  const out = [];
  for (const { base } of found) {
    const events = readLog(project, base, { calls: false })?.events ?? [];
    const prompt = events.find((e) => e.kind === 'prompt');
    /* only a turn the chat started knows its own id and conversation (its `meta`) */
    if (prompt?.meta?.turnId && typeof prompt.meta.turnId === 'string') out.push({ turnId: prompt.meta.turnId, events });
  }
  return out;
}

/** the most of a session file of the app's own agent read for its first line (which session it is) */
const HEADER_MAX = 64 * 1024;

/** The first line of `file`, parsed, read alone; null: no file, no whole line in its first `max` bytes, not JSON. */
function firstLine(file, max) {
  const found = statOf(file);
  if (!found?.isFile()) return null;
  let first = null;
  eachLine(file, 0, Math.min(found.size, max), (text) => { first ??= text; });
  try { return first === null ? null : JSON.parse(first); } catch { return null; }
}

/** Each agent's own id of a conversation (its `agentSessions`), as the list keeps it. */
const agentIdsOf = (session) => (session?.agentSessions && typeof session.agentSessions === 'object'
  ? Object.values(session.agentSessions).filter((id) => typeof id === 'string' && id)
  : []);

/**
 * The files of the conversation `sessionId` that are there now (their paths), to go with it when it is deleted: its
 * finished turns (`.openfilm/chat/turns`), each turn's logs (`.openfilm/logs`) and the pictures its references point at
 * (`.openfilm/refs`); a turn with a log and no saved record (the app closed on it) is its own when the log's first line
 * (its prompt) names the conversation. And the app's own agent's sessions (`.openfilm/chat/agent`) it records as its own
 * (`agentSessions`), each found by its first line as Pi finds it, unless another conversation records the same one.
 *
 * Left where they are: the pictures in `.openfilm/logs/images` (named by their content: another turn's log may name the
 * same one), the files pasted into its messages (`.openfilm/attachments`: another message may name the same path), and
 * what another agent (Claude Code, Codex…) keeps of it in its own folder, outside the project.
 */
export function conversationFiles(project, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId) return [];
  const list = (dir) => { try { return readdirSync(dir); } catch { return []; } };
  const files = [];
  /* its turns, by the name each one's files share (the turn's id, fileOf) */
  const turnsDir = join(chatDir(project), 'turns');
  const saved = new Set();
  const own = new Set();
  for (const name of list(turnsDir)) {
    if (!name.endsWith('.json')) continue;
    const base = name.slice(0, -'.json'.length);
    saved.add(base);
    if (readJson(join(turnsDir, name), null)?.turn?.sessionId !== sessionId) continue;
    own.add(base);
    files.push(join(turnsDir, name));
  }
  const logs = list(logsDir(project));
  for (const name of logs) {
    if (!name.endsWith('.jsonl') || name.endsWith('.model.jsonl')) continue;
    const base = name.slice(0, -'.jsonl'.length);
    if (!saved.has(base) && logPrompt(project, base)?.meta?.sessionId === sessionId) own.add(base);
  }
  for (const name of logs) {
    const base = name.endsWith('.model.jsonl') ? name.slice(0, -'.model.jsonl'.length)
      : name.endsWith('.jsonl') ? name.slice(0, -'.jsonl'.length) : null;
    if (base !== null && own.has(base)) files.push(join(logsDir(project), name));
  }
  for (const name of list(refsDir(project))) {
    const ref = /^(.+)-\d+\.jpg$/.exec(name);
    if (ref && own.has(ref[1])) files.push(join(refsDir(project), name));
  }
  const { sessions } = readSessions(project);
  const others = new Set(sessions.filter((s) => s.id !== sessionId).flatMap(agentIdsOf));
  const agentIds = new Set(agentIdsOf(sessions.find((s) => s.id === sessionId)).filter((id) => !others.has(id)));
  if (agentIds.size) {
    const dir = agentSessionsDir(project);
    for (const name of list(dir)) {
      if (!name.endsWith('.jsonl')) continue;
      const header = firstLine(join(dir, name), HEADER_MAX);
      if (header?.type === 'session' && agentIds.has(header.id)) files.push(join(dir, name));
    }
  }
  return files;
}

/** The list of conversations without `sessionId` (none shown last, if it was the one); false: it was not there. */
export function dropSession(project, sessionId) {
  const { sessions, last } = readSessions(project);
  const kept = sessions.filter((s) => s.id !== sessionId);
  if (kept.length === sessions.length && last !== sessionId) return false;
  saveSessions(project, { sessions: kept, last: last === sessionId ? null : last });
  return true;
}

/**
 * Delete the conversation `sessionId`: each of its files (conversationFiles) to the system's trash, where it can be
 * restored, by `trash(path)` (Electron's shell.trashItem); then it off the list (dropSession). A file the trash does
 * not take stays where it is and is said (`failed`); the others still go. → { ok, trashed, failed }
 */
export async function deleteConversation(project, sessionId, trash) {
  const files = conversationFiles(project, sessionId);
  const done = await Promise.all(files.map((file) => Promise.resolve().then(() => trash(file)).then(() => true, () => false)));
  dropSession(project, sessionId);
  const failed = files.filter((_, i) => !done[i]);
  return { ok: failed.length === 0, trashed: files.filter((_, i) => done[i]), failed };
}

const IMAGE_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

/**
 * Keep a picture a message carried (base64) in the logs, named by its content, so a turn's log can say which picture
 * went without carrying its bytes; → its path in the project (`.openfilm/logs/images/<sha1>.<ext>`), or null.
 */
export function saveLogImage(project, data, mimeType) {
  try {
    const bytes = Buffer.from(String(data ?? ''), 'base64');
    if (!bytes.length) return null;
    const name = `${createHash('sha1').update(bytes).digest('hex')}.${IMAGE_EXT[mimeType] ?? 'bin'}`;
    const dir = join(logsDir(project), 'images');
    mkdirSync(dir, { recursive: true });
    if (!existsSync(join(dir, name))) writeAtomic(join(dir, name), bytes);
    return `.openfilm/logs/images/${name}`;
  } catch { return null; }
}

/** A message's blocks as the log keeps them: each picture's bytes kept apart (saveLogImage), the rest as it went. */
export function loggedBlocks(project, blocks) {
  return (Array.isArray(blocks) ? blocks : []).map((b) => (b?.type === 'image' && typeof b.data === 'string'
    ? { type: 'image', mimeType: b.mimeType, bytes: Buffer.byteLength(b.data, 'base64'), file: saveLogImage(project, b.data, b.mimeType) }
    : b));
}

/**
 * Write a turn's model requests whole (lines as agent-records.mjs compactCalls makes them), in place of any before:
 * each line as openLog keeps it, and none past MODEL_LOG_MAX (a `cut` line says how many were left out).
 */
export function writeModelLog(project, turnId, lines) {
  if (typeof turnId !== 'string' || !ID.test(turnId)) return;
  const dir = logsDir(project);
  mkdirSync(dir, { recursive: true });
  const kept = [];
  let size = 0;
  for (const [i, call] of lines.entries()) {
    /* a request longer than a string can be (RangeError) is past MODEL_LOG_MAX too */
    let line = null;
    try { line = keptLine(project, JSON.stringify(call)); } catch (e) { if (!(e instanceof RangeError)) throw e; }
    if (line == null || size + line.length > MODEL_LOG_MAX) {
      kept.push(JSON.stringify({ t: Date.now(), kind: 'cut', max: MODEL_LOG_MAX, dropped: lines.length - i }));
      break;
    }
    kept.push(line);
    size += line.length + 1;
  }
  writeAtomic(join(dir, `${fileOf(turnId)}.model.jsonl`), kept.map((line) => `${line}\n`).join(''));
}

/**
 * A turn's log, written as it happens: `write(kind, fields)` adds a line `{ t, kind, …fields }` (keptLine), `end()`
 * closes it. Past LOG_MAX it keeps no more of the agent's updates, past MODEL_LOG_MAX no more requests: a `cut` line
 * says so, and as it closes, how many were left out. Never throws: a log that cannot be written does not stop the turn.
 * `part` '.model': its model requests' log.
 */
export function openLog(project, turnId, onError = () => {}, part = '') {
  if (typeof turnId !== 'string' || !ID.test(turnId)) return { write() {}, end() {} };
  let stream = null;
  let size = 0;
  const max = part ? MODEL_LOG_MAX : LOG_MAX;
  let dropped = 0;
  try {
    const dir = logsDir(project);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${fileOf(turnId)}${part}.jsonl`);
    /* a turn's log opened again (the agent's work adopted after it ended) goes on from its size */
    size = statOf(file)?.size ?? 0;
    stream = createWriteStream(file, { flags: 'a' });
    stream.on('error', (e) => { onError(e); stream = null; });
  } catch (e) { onError(e); }
  const put = (line) => {
    stream.write(`${line}\n`);
    size += Buffer.byteLength(line) + 1;
  };
  return {
    write(kind, fields = {}) {
      if (!stream) return;
      try {
        if (dropped && (part || kind === 'update')) { dropped += 1; return; }
        const line = keptLine(project, JSON.stringify({ t: Date.now(), kind, ...fields }));
        if (size + line.length > max && (part || kind === 'update')) {
          dropped += 1;
          put(JSON.stringify({ t: Date.now(), kind: 'cut', max }));
          return;
        }
        put(line);
      } catch (e) { onError(e); }
    },
    end() {
      try { if (stream && dropped) put(JSON.stringify({ t: Date.now(), kind: 'cut', dropped })); } catch (e) { onError(e); }
      stream?.end();
      stream = null;
    },
  };
}
