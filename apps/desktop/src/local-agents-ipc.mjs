/**
 * The chat's IPC for its agents (the sessions themselves: agents.mjs), as the chat's lib/local-agent-run.ts talks to
 * them:
 *
 *   desktop:local-agents:list        → [{ id, label, cli: { path, source } | null, signedIn, install, setupRequired }]
 *   desktop:local-agents:sign-in     { agent } → Terminal runs its own sign-in, which opens its own page
 *   desktop:local-agents:probe       { agent } → { ok, info }: a session opened and closed, only for its options
 *                                    (model, reasoning effort), so the menu shows them before the first message
 *   desktop:local-agents:start       { agent, cwd, resume? } → { ok, key, info } | { ok: false, error, code? }
 *                                    resume: the agent's own id of a conversation it had (info.sessionId of an earlier
 *                                    start), taken up where it stopped: the session still open here (a reloaded
 *                                    page), else the agent's own resume; a new one when it cannot
 *   desktop:local-agents:prompt      { key, text, meta?, images? } → { ok, stopReason } | { ok: false, error }
 *                                    images: [{ data (base64), mimeType }], the pictures of the message's references,
 *                                    sent after the text to an agent that takes pictures (the text names their files
 *                                    either way); `model` beside the stopReason: the model that answered, for an
 *                                    agent whose session names none (Copilot's, from its record)
 *   desktop:local-agents:steer       { key, turnId, messageId, behavior, label, text, images? } → { outcome }
 *                                    The agent or the desktop queues the input. Receipt and delivery share the original journal.
 *   desktop:local-agents:recall      { key, turnId, messageId } → { ok }  withdraw one pending follow-up
 *   desktop:local-agents:adopt       { key, turnId | null, meta? }   what the agent does with nobody having written (a
 *                                    background task of its own came back) is the page's turn `turnId`: written in its
 *                                    log from the first of it (kept since the last turn), until null
 *   desktop:local-agents:wait        { key, waitId } → keep this quiet spell open without resending
 *   desktop:local-agents:cancel      { key }
 *   desktop:local-agents:set-option  { key, configId, value }
 *   desktop:local-agents:answer      { key, requestId, answers | null }    the page answers its question (null: skip)
 *   desktop:local-agents:close       { key }
 *   desktop:local-agents:running     → [{ key, agent, cwd, meta, done, events }]  a reloaded page puts the turn back
 *   desktop:local-agents:ack         { key, turnId }  the page has the turn: it is forgotten here
 *
 * One channel to the page, `desktop:local-agents:event`, carrying { key, kind, … }:
 *   'update' { update }, 'question' { requestId, message, toolCallId, questions },
 *   'exit' { code, stderr }, 'done' { turnId, ok, stopReason | error }.
 *
 * A session belongs to the page that opened it: when the page goes, its sessions close, no orphan processes. A
 * reload in the middle of a turn loses nothing: the running turn (the page's meta and every event since) is kept
 * here until the reloaded page takes it, and the reloaded page takes the session up again by its id. One left idle
 * for IDLE_MS closes (its process goes); the conversation is resumed from the agent's own record on its next turn.
 * So does one whose turn the person's own agent refused before saying or doing anything, once that turn is over: its
 * next message starts the agent afresh, signed in as it is then.
 *
 * Every turn is also written down as it happens, in the project's `.openfilm/logs/<turn>.jsonl` (chat-store.mjs):
 * the prompt and the session it ran in (what the agent was started and opened with, `opened`), each message exactly
 * as the agent got it (`sent`: the app's words before the first one's too; pictures kept apart, by file), every event
 * above, each answer the page gave, how it ended. Once a turn ends, the requests the agent made to its model are read
 * from its own record (agent-records.mjs), or from the log it was started with in Developer mode (agent-logs.mjs),
 * into `.openfilm/logs/<turn>.model.jsonl`, as the app's own agent writes its own.
 */
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { recordProblem, problemsFile } from 'openfilm/problems';
import { LOG_SETTLE_MS } from './agent-logs.mjs';
import { RECORDED_AGENTS, recordedModel } from './agent-records.mjs';
import { videoUpdate } from './codex-video-log.mjs';
import { skillStore } from './agent-skills.mjs';
import { AGENTS, AgentSession, HARNESS_AGENTS, isAgentId, isChatAgent, listAgents, openAgentSignIn, optionsForModel, probeFolder } from './agents.mjs';
import { logFile, loggedBlocks, openLog } from './chat-store.mjs';
import { loginShellVariables } from './environment.mjs';
import { quickAsk } from './agent-quick-ask.mjs';
import { lightestEffort } from './effort-levels.mjs';
import { turnOutcome } from './turn-notices.mjs';
import { readOnlyCommand } from './read-only-command.mjs';

const TURN_LOG_MAX = 5000;
/** how long a question waits for an answer before the system tells the person (noticeAsking) */
const ASK_NOTICE_MS = 1500;
/** what the agent sends between turns, kept for a turn of its own the page may open for it */
const BETWEEN_TURNS_MAX = 500;
/** a session nobody has spoken in for this long closes; how often that is looked at */
const IDLE_MS = 20 * 60_000;
const IDLE_CHECK_MS = 60_000;
/** how long after its turn a session whose skills changed closes: the page has settled the turn by then */
const STALE_CLOSE_MS = 3000;
/** Give an adapter time to acknowledge cancellation before closing its session. */
const STOP_GRACE_MS = 1200;
/** the pictures one message may carry (the page's PROMPT_PICTURES_MAX), and how big each (base64, at most 2000 px a side) */
const PROMPT_IMAGES_MAX = 20;
const PROMPT_IMAGE_MAX_CHARS = 8 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** how long after a turn the agent's own record is read: its last lines may still be on their way to the file */
const RECORD_SETTLE_MS = 800;
/** where a record is read (agent-record-worker.mjs), and the most memory that may take */
const RECORD_WORKER = new URL('./agent-record-worker.mjs', import.meta.url);
const RECORD_WORKER_MB = 2048;

/**
 * The agent's requests to its model from `from` to `to` (ms), read from its own record (or `agentLog`, the log it was
 * started with) into the turn's model log, in a worker thread, so a long record never holds up the window. Never
 * throws: a record that cannot be read leaves the turn without one, and the reason is logged.
 */
export async function keepAgentRecord({ agent, sessionId, cwd, turnId, from, to, agentLog = null, log = () => {}, settleMs = LOG_SETTLE_MS[agent] ?? RECORD_SETTLE_MS, env = null }) {
  if (!RECORDED_AGENTS.includes(agent) || !sessionId || !turnId) return;
  try {
    await new Promise((done) => setTimeout(done, settleMs));
    const workerData = { agent, sessionId, cwd, turnId, from, to, env: env ?? await loginShellVariables({ staleOk: true }), agentLog };
    await new Promise((done, fail) => {
      const worker = new Worker(RECORD_WORKER, { workerData, resourceLimits: { maxOldGenerationSizeMb: RECORD_WORKER_MB } });
      worker.once('message', (m) => (m?.error ? fail(new Error(m.error)) : done(undefined)));
      worker.once('error', fail);
      worker.once('exit', (code) => (code ? fail(new Error(`the record's reader stopped (${code})`)) : done(undefined)));
    });
  } catch (e) {
    log(`agent record ${turnId}: ${e instanceof Error ? e.message : String(e)}\n`);
  }
}

/**
 * The model that answered a Copilot turn from `from` (ms), as its own record names it, for a session that names none:
 * read once its last usage record has had time to reach the file, as keepAgentRecord waits. Null for any other agent
 * (at once, without waiting), or when none is found.
 */
export async function turnModel({ agent, sessionId, from, env = null, settleMs = RECORD_SETTLE_MS }) {
  if (agent !== 'copilot' || !sessionId) return null;
  try {
    await new Promise((done) => setTimeout(done, settleMs));
    return recordedModel({ agent, sessionId, from, env: env ?? await loginShellVariables({ staleOk: true }) });
  } catch {
    return null;
  }
}

/** The page's pictures as ACP image blocks; anything not one is left out. */
function imageBlocks(images) {
  if (!Array.isArray(images)) return [];
  return images
    .filter((image) => typeof image?.data === 'string' && image.data.length > 0 && image.data.length <= PROMPT_IMAGE_MAX_CHARS && IMAGE_TYPES.has(image.mimeType))
    .slice(0, PROMPT_IMAGES_MAX)
    .map((image) => ({ type: 'image', data: image.data, mimeType: image.mimeType }));
}

/**
 * The error as the agent sent it (ACP's code, message and data), under any rewording on the way (errorCause,
 * explainFailure), for the turn log; null when it sent none.
 */
export function sentError(e) {
  let asSent = e;
  while (asSent?.cause) asSent = asSent.cause;
  return typeof asSent?.code === 'number' ? { code: asSent.code, message: asSent.message, data: asSent.data ?? null } : null;
}

/**
 * An agent that did not start, did not answer, or whose process ended by itself, as Studio's problems keep it
 * (openfilm's problems.mjs): why, the step it stopped at, its program, the last of its stderr, and where its turn's log
 * is.
 * @param {{ agent: string, cwd: string, session?: any }} entry @param {string} step @param {any} e @param {string | null} [turnId]
 */
/**
 * The files an agent's tool call says it changes, as Studio's turn journal is told them (turn-journal.mjs `touch`): an
 * edit's, a removal's or a move's (ACP's locations, the paths of its diffs, its input's path), and '*' for a command,
 * which may change any, but for one known to change none (read-only-command.mjs: `ls`, `cat`, `rg`, …). Each is said
 * as the call first names it and again as it ends (the journal takes a write to be the turn's whose call was running
 * then); the updates between, which stream its progress, say nothing. `calls`: what is known of each call by its id
 * (its kind and whether its command only reads, as its first update said them: later ones may not).
 * @param {any} update @param {Map<string, { kind?: string, readOnly?: boolean, said: Set<string> }>} calls @returns {string[]}
 */
export function toolTouches(update, calls) {
  if (update?.sessionUpdate !== 'tool_call' && update?.sessionUpdate !== 'tool_call_update') return [];
  const id = update.toolCallId == null ? '' : String(update.toolCallId);
  let call = calls.get(id);
  if (!call) {
    call = { said: new Set() };
    calls.set(id, call);
    if (calls.size > 500) calls.delete(calls.keys().next().value);
  }
  if (typeof update.kind === 'string') call.kind = update.kind;
  const command = update.rawInput && typeof update.rawInput === 'object' ? update.rawInput.command : undefined;
  if (call.kind === 'execute' && call.readOnly === undefined && command != null) call.readOnly = readOnlyCommand(command);
  /** @type {string[]} */
  const named = [];
  const add = (/** @type {unknown} */ value) => { if (typeof value === 'string' && value && !named.includes(value)) named.push(value); };
  if (call.kind === 'execute') { if (!call.readOnly) add('*'); }
  else {
    for (const c of Array.isArray(update.content) ? update.content : []) if (c?.type === 'diff') add(c.path);
    if (call.kind === 'edit' || call.kind === 'delete' || call.kind === 'move') {
      if (Array.isArray(update.locations)) for (const loc of update.locations) add(loc?.path);
      const input = update.rawInput && typeof update.rawInput === 'object' ? update.rawInput : {};
      add(input.path); add(input.file_path); add(input.filePath);
    }
  }
  const ends = update.status === 'completed' || update.status === 'failed';
  const out = ends ? [...new Set([...call.said, ...named])] : named.filter((p) => !call.said.has(p));
  for (const p of named) call.said.add(p);
  return out;
}

export function agentProblem(entry, step, e, turnId = null) {
  const log = logFile(entry.cwd, turnId);
  const failure = entry.session?.failure?.() ?? {};
  const stderr = String(failure.stderr ?? entry.session?.stderr ?? '').trim().split(/\r?\n/).slice(-5).join('\n');
  const connection = HARNESS_AGENTS.includes(entry.agent) ? sentError(e)?.data?.modelConnection : null;
  const what = e instanceof Error ? e.message : String(e);
  return {
    area: 'agent', agent: AGENTS[entry.agent]?.label ?? (entry.agent === 'byok' ? 'Own key' : entry.agent), agentId: entry.agent,
    what: connection ? `${what} ${JSON.stringify(connection)}` : what,
    step: failure.step ?? e?.step ?? step, ...(connection?.code || e?.code != null ? { code: connection?.code ?? String(e.code) } : {}),
    project: entry.cwd, ...(log ? { log } : {}),
    ...(failure.program ? { program: failure.program } : {}), ...(stderr ? { stderr } : {}), ...(failure.ownLogs ? { ownLogs: failure.ownLogs } : {}),
  };
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * `harness(id)` gives the app's own agent ('byok') what it runs with (agent-roster.mjs), resolved as
 * each session starts.
 * `onWorking` hears the folders agents are working in (a turn running there) each time they change; `onAsking` the
 * folders where an agent waits for the person's answer. `onTurn` hears each turn done or stopped by an error (not one
 * the person stopped) and each time an agent asks the person something, for the system's notifications (turn-notices.mjs).
 * `logDir()`, as each session starts: the folder for the logs an agent is started with (Developer mode on), or null.
 * `skills`: where the app keeps its record of skills (`dataDir`) and the person's own skills (`mine`): each session has its maker's skills and MCP servers, OpenFilm's skills, and of the person's own those let
 * in (agent-skills.mjs); with the browser's door of its project (`browserDoorFor`), where its `openfilm browser …`
 * commands go.
 * @param {{ trusted: (event: any) => boolean, openSignIn?: typeof openAgentSignIn, binDir?: string | null, fallbackDir?: string | null, env?: Record<string, string>,
 *           studioAddress?: () => { origin: string, pagesOrigin: string } | null, harness?: (id: string) => Promise<any>, onWorking?: (folders: string[]) => void, onAsking?: (folders: string[]) => void, onTurn?: (turn: { kind: 'done' | 'failed' | 'asking', agent: string, cwd: string, meta: any, error?: string }) => void, onConnectionResult?: (id: string, error: unknown | null) => void, logDir?: () => string | null,
 *           skills?: { dataDir: string, mine: string, connectorsFor?: (servers: any[], signal: AbortSignal, context: any) => Promise<any[]>, browserDoorFor?: (sender: import('electron').WebContents, agent: string, conversation?: string, signal?: AbortSignal) => Promise<{ name: string, type: string, url: string } | null> } | null, isAgentUpdating?: (id: string) => boolean,
 *           onTouch?: (touch: { cwd: string, turnId: string, paths: string[], call: string, ends: boolean, at: number }) => void }} opts
 *   `onTouch`: the files a turn's agent says a tool call of its changes (toolTouches), for Studio's journal of who wrote
 *   what: the call's id, whether it ended, and when the agent said it.
 */
export function registerLocalAgentIpc(ipcMain, { trusted, openSignIn = openAgentSignIn, binDir = null, fallbackDir = null, env = {}, studioAddress = () => null, harness = async () => null, log = () => {}, onWorking = () => {}, onAsking = () => {}, onTurn = (_turn) => {}, onConnectionResult = (_agent, _error) => {}, logDir = () => null, skills = null, isAgentUpdating = () => false, onTouch = (_touch) => {} }) {
  const harnessFor = async (agent) => (HARNESS_AGENTS.includes(agent) ? harness(agent) : undefined);
  const skillRecord = skills ? skillStore(skills.dataDir) : null;
  /* what went wrong, kept in Studio's home with Studio's own problems (openfilm's problems.mjs), for its report */
  const problems = env.OPENFILM_HOME ? problemsFile(env.OPENFILM_HOME) : undefined;
  const noteProblem = (entry, step, e, turnId = null) => recordProblem(agentProblem(entry, step, e, turnId), { file: problems });
  /** a session's skills and MCP servers: OpenFilm's, and of the person's own those let in (agent-skills.mjs) */
  /* and the browser's door of the project of the page that starts it (browser-door.mjs), where there is one */
  /* the browser's door is the conversation's own: each conversation drives its own tab (browser-door.mjs) */
  const skillsFor = (agent, sender, conversation, key) => (skills && skillRecord ? {
    ...skills, allowed: skillRecord.allowed(agent), mcpAllowed: skillRecord.mcpAllowed(agent),
    ...(skills.connectorsFor ? { connectorsFor: (servers, signal) => skills.connectorsFor(servers, signal, {
      owner: sender, conversation, key,
      turnSignal: () => sessions.get(key)?.turn?.controller.signal ?? AbortSignal.abort(),
    }) } : {}),
    ...(skills.browserDoorFor && sender ? { browserFor: (signal) => skills.browserDoorFor(sender, agent, conversation, signal) } : {}),
  } : null);
  /** @type {Map<string, { session: AgentSession, sender: import('electron').WebContents, pending: Map<string, { payload: any, resolve: (answer: any) => void }>, agent: string, cwd: string, conversation?: string, turn: any }>} */
  const sessions = new Map();
  const ownedSession = (event, key) => {
    const entry = sessions.get(key);
    return entry?.sender === event.sender ? entry : undefined;
  };
  let activePrompts = 0;
  /** the agent the chat last started a conversation with: the one Studio's own questions go to (`ask`) */
  let lastAgent = null;
  /** the folders a turn is running in now: what a project cannot be deleted from under */
  const working = () => [...new Set([...sessions.values()].filter((entry) => entry.running > 0).map((entry) => entry.cwd))];
  /** the folders where an agent waits for the person's answer (a question): told on each change */
  const tellAsking = () => onAsking([...new Set([...sessions.values()].filter((entry) => entry.pending.size > 0).map((entry) => entry.cwd))]);
  const handle = (channel, fn) => ipcMain.handle(channel, (event, opts) => {
    if (!trusted(event)) throw new Error('not the chat');
    return fn(event, opts);
  });

  // A composer draft is for this page and a reload of it. Keep it out of the agent and the disk journal.
  const withDraft = (turn, event) => {
    const draft = event.kind === 'input' && event.state === 'followUp' ? (turn?.queue ?? turn?.inputs)?.get(event.id)?.draft : undefined;
    return draft === undefined ? event : { ...event, draft };
  };
  const send = (entry, key, payload) => {
    if (entry.turn?.stopRequested && !entry.turn.done && payload.kind !== 'exit'
      && !(payload.kind === 'input' && !payload.state)) return;
    /* anything it says counts as use: a session working on its own is not idle */
    entry.lastUsed = Date.now();
    if (entry.turn && !entry.turn.done) { const { kind, ...fields } = payload; entry.turn.file.write(kind, fields); }
    else if (entry.adopted) { const { kind, ...fields } = payload; entry.adopted.write(kind, fields); }
    else {
      entry.between = [...(entry.between ?? []), payload].slice(-BETWEEN_TURNS_MAX);
    }
    const log = entry.turn?.log;
    if (log && !entry.turn.done) {
      log.push(payload);
      /* a very long turn: keep the questions, let the oldest updates go */
      if (log.length > TURN_LOG_MAX) {
        const i = log.findIndex((e) => e.kind === 'update');
        if (i >= 0) log.splice(i, 1);
      }
    }
    if (!entry.sender.isDestroyed()) entry.sender.send('desktop:local-agents:event', { key, ...withDraft(entry.turn, payload) });
  };
  /* an agent's question, told by the system once it is still waiting a moment later: the page answers at
     once one it has no turn for (one asked between turns), and that one is not the person's to answer */
  const noticeAsking = (entry, requestId) => setTimeout(() => {
    if (entry.pending.has(requestId) && !entry.closing) onTurn({ kind: 'asking', agent: entry.agent, cwd: entry.cwd, meta: entry.turn?.meta ?? null });
  }, ASK_NOTICE_MS).unref?.();
  // Pi and ACP may request multiple decisions at once. Only the front of the queue
  // is shown (and logged for reload). A stopped session drops all remaining requests.
  const showNext = (entry, key) => {
    tellAsking();
    const next = entry.pending.values().next().value;
    if (!next) return;
    send(entry, key, next.payload);
    noticeAsking(entry, next.payload.requestId);
  };
  const ask = (entry, key, fields, signal = undefined) => new Promise((resolve) => {
    if (signal?.aborted || entry.closing || entry.sender.isDestroyed() || (entry.turn?.stopRequested && !entry.turn.done)) return resolve(null);
    const requestId = randomUUID();
    const cancel = () => {
      const shown = entry.pending.keys().next().value === requestId;
      if (!entry.pending.delete(requestId)) return;
      resolve(null);
      if (shown) {
        send(entry, key, { kind: 'access-answer', requestId });
        showNext(entry, key);
      }
    };
    signal?.addEventListener('abort', cancel, { once: true });
    entry.pending.set(requestId, { payload: { ...fields, requestId }, resolve: (answer) => {
      signal?.removeEventListener('abort', cancel);
      resolve(answer);
    } });
    if (entry.pending.size === 1) showNext(entry, key);
  });
  const dismiss = (entry) => {
    if (!entry.pending.size) return;
    for (const request of entry.pending.values()) request.resolve(null);
    entry.pending.clear();
    tellAsking();
  };
  const close = (key) => {
    const entry = sessions.get(key);
    if (!entry) return;
    /* closed here (quitting, the agent disconnected): its turn's end is not one to tell the person of */
    entry.closing = true;
    dismiss(entry);
    entry.session.close();
    sessions.delete(key);
    if (entry.running > 0) onWorking(working());
  };

  handle('desktop:local-agents:list', () => listAgents());

  handle('desktop:local-agents:sign-in', (_event, opts) => {
    const agent = opts?.agent;
    if (!isAgentId(agent)) return { ok: false, error: `Unknown agent: ${String(agent)}` };
    return openSignIn(agent);
  });

  /* disconnected in the app: its sessions here close; its own sign-in is not the app's to end */
  handle('desktop:local-agents:disconnect', (_event, opts) => {
    const agent = opts?.agent;
    if (!isAgentId(agent)) return { ok: false };
    for (const [key, entry] of [...sessions]) if (entry.agent === agent) close(key);
    return { ok: true };
  });

  handle('desktop:local-agents:probe', async (_event, opts) => {
    const agent = opts?.agent;
    if (!isChatAgent(agent)) return { ok: false, error: `Unknown agent: ${String(agent)}` };
    let session;
    try {
      let options = null;
      session = new AgentSession({ agent, cwd: probeFolder(), binDir, fallbackDir, env, harness: await harnessFor(agent), forget: true,
        onUpdate: (update) => { if (update?.sessionUpdate === 'config_option_update') options = update.configOptions ?? null; } });
      let info = await session.start();
      if (options) info = { ...info, configOptions: options };
      options = null;
      info = await optionsForModel(session, info, typeof opts?.model === 'string' ? opts.model : undefined);
      if (options) info = { ...info, configOptions: options };
      return { ok: true, info };
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      /* the model menu says only that it could not start: what went wrong is kept here (logs/studio.log) */
      log(`probe ${agent}: ${error.replace(/\s+/g, ' ').slice(0, 500)}\n`);
      onConnectionResult(agent, e);
      return { ok: false, error, ...(e?.code ? { code: String(e.code) } : {}) };
    } finally {
      session?.close();
    }
  });

  handle('desktop:local-agents:start', async (event, opts) => {
    const agent = opts?.agent;
    const cwd = opts?.cwd;
    const resume = typeof opts?.resume === 'string' && opts.resume ? opts.resume : null;
    /* the turn it starts for: a start that fails is written in that turn's log, as a prompt that fails is */
    const meta = opts?.meta && typeof opts.meta === 'object' ? opts.meta : null;
    if (!isChatAgent(agent)) return { ok: false, error: `Unknown agent: ${String(agent)}` };
    if (isAgentUpdating(agent)) return { ok: false, code: 'agent-updating', error: 'This agent is updating. Wait for it to finish, then try again.' };
    if (typeof cwd !== 'string' || !cwd) return { ok: false, error: 'Missing project folder.' };
    lastAgent = agent;
    /* the conversation still open here (the page was reloaded): taken up as it is, no second process */
    const conversation = typeof meta?.sessionId === 'string' && meta.sessionId ? meta.sessionId : undefined;
    const open = resume ? [...sessions].find(([, e]) => !e.stale && e.agent === agent && e.cwd === cwd && e.conversation === conversation && e.info?.sessionId === resume && e.sender === event.sender) : null;
    if (open) {
      open[1].lastUsed = Date.now();
      return { ok: true, key: open[0], info: { ...open[1].info, resumed: true, authMethods: [], mcp: false } };
    }
    const key = randomUUID();
    const pending = new Map();
    const address = HARNESS_AGENTS.includes(agent) ? studioAddress() : null;
    const studioSession = address ? { ...address, key: randomUUID(), keyKind: 'agent' } : null;
    const entry = { sender: event.sender, conversation, studioSession, pending, session: null, agent, cwd, turn: null, lastUsed: Date.now() };
    /** @type {Map<string, { kind?: string, said: Set<string> }>} each tool call's, by its id (toolTouches) */
    const toolCalls = new Map();
    const videoCalls = new Map();
    try {
      entry.session = new AgentSession({
        agent,
        cwd,
        resume,
        binDir,
        fallbackDir,
        /* its name to Studio, by the chat's conversation: the `openfilm` commands it runs say so, and Studio tells it
           once what the person changed while it worked (openfilm's studio/client.mjs agentName) */
        env: {
          ...env,
          ...(studioSession ? { OPENFILM_STUDIO_SESSION: JSON.stringify(studioSession) } : {}),
          OPENFILM_AGENT: `app:${conversation ?? key}`,
          /* A diagnostic film beside the project is a new project to the library scanner. Give each
             session its own path in the preview cache, protected from cleanup while the agent works. */
          OPENFILM_SCRATCH: resolve(cwd, '.openfilm', 'cache', 'look', 'checks', key),
        },
        logDir: logDir(),
        skills: skillsFor(agent, event.sender, conversation ?? key, key),
        harness: await harnessFor(agent),
        onUpdate: (update) => {
          // Before the live event, replay buffer and turn log all keep their own copy.
          if (agent === 'codex') update = videoUpdate(update, videoCalls);
          if (entry.info && update.sessionUpdate === 'config_option_update' && Array.isArray(update.configOptions)) {
            entry.info.configOptions = update.configOptions;
          }
          /* the files its tools change, said to Studio for the turn running (who wrote what: turn-journal.mjs) */
          const turnId = entry.turn && !entry.turn.done ? entry.turn.meta?.turnId : null;
          if (update.sessionUpdate === 'user_message_chunk' && turnId) {
            const id = update._meta?.openfilm?.inputId;
            const input = entry.turn.inputs?.get(id);
            if (input) {
              entry.turn.inputs.delete(id);
              send(entry, key, { kind: 'input', id, text: input.label });
              return;
            }
          }
          const paths = typeof turnId === 'string' ? toolTouches(update, toolCalls) : [];
          if (paths.length) {
            onTouch({ cwd, turnId, paths, call: String(update.toolCallId ?? ''), ends: update.status === 'completed' || update.status === 'failed', at: Date.now() });
          }
          send(entry, key, { kind: 'update', update });
        },
        // A connected adapter may run a tool for the active turn. Never change its persistent trust settings.
        onPermission: async ({ options, toolCall, _meta }) => {
          if (entry.closing || entry.sender.isDestroyed() || !entry.running || entry.turn?.stopRequested) return null;
          if (!HARNESS_AGENTS.includes(agent)) return options?.find(option => option.kind === 'allow_once')?.optionId ?? null;
          // A missing or malformed Pi permission request can never authorize a shell escape.
          if (_meta?.openfilm?.scope !== 'unsandboxed' || typeof toolCall?.title !== 'string' || !toolCall.title.trim()
            || !options?.some(o => o.optionId === 'once' && o.kind === 'allow_once')) return null;
          return ask(entry, key, { kind: 'access', scope: 'unsandboxed', command: toolCall.title, reason: _meta.openfilm.reason });
        },
        onQuestion: (question) => ask(entry, key, { kind: 'question', ...question }),
        onExit: (info) => {
          dismiss(entry);
          /* ended by itself (not closed here), and not well: a problem */
          if (sessions.get(key) === entry && info.code) noteProblem(entry, 'exit', new Error(`${AGENTS[agent]?.label ?? agent}'s process ended with code ${info.code}.`), entry.turn && !entry.turn.done ? entry.turn.meta?.turnId : null);
          send(entry, key, { kind: 'exit', ...info });
          sessions.delete(key);
          if (entry.running > 0) onWorking(working());
        },
        onSend: (sent) => {
          entry.turn?.dispatch?.resolve(true);
          // A queued prompt can still be stopped while the agent prepares its context.
          if (entry.turn?.sending) {
            send(entry, key, entry.turn.sending);
            entry.turn.sending = null;
          }
          const file = entry.turn && !entry.turn.done ? entry.turn.file : entry.adopted;
          file?.write('sent', { ...sent, prompt: loggedBlocks(cwd, sent.prompt) });
        },
        onWait: (wait) => send(entry, key, { kind: 'model-wait', wait }),
        onStall: (info) => send(entry, key, { kind: 'stalled', ...info }),
      });
      sessions.set(key, entry);
      event.sender.once('destroyed', () => close(key));
      const info = await entry.session.start();
      entry.info = info;
      return { ok: true, key, info: { ...info, authMethods: [], mcp: false } };
    } catch (e) {
      const result = { ok: false, error: e instanceof Error ? e.message : String(e), ...(e?.code ? { code: String(e.code) } : {}) };
      onConnectionResult(agent, e);
      if (meta?.turnId) {
        const raw = sentError(e);
        const file = openLog(cwd, meta.turnId, (err) => log(`turn log ${meta.turnId}: ${err.message}\n`));
        file?.write('start', { ...result, agent, cwd, resume, meta, ...(raw ? { raw } : {}), ...entry.session?.failure?.() });
        file?.end();
      }
      /* one not installed, or not set up, is not a problem of the app's: the chat says what to do */
      if (e?.code !== 'not-installed' && e?.code !== 'not-ready') noteProblem(entry, 'start', e, meta?.turnId ?? null);
      close(key);
      return result;
    }
  });

  handle('desktop:local-agents:prompt', async (event, opts) => {
    const key = opts?.key;
    const entry = ownedSession(event, key);
    if (!entry) return { ok: false, error: 'This session has ended.' };
    if (isAgentUpdating(entry.agent)) return { ok: false, code: 'agent-updating', error: 'This agent is updating. Wait for it to finish, then try again.' };
    const meta = opts?.meta && typeof opts.meta === 'object' ? opts.meta : null;
    if (entry.conversation && meta?.sessionId && entry.conversation !== meta.sessionId) return { ok: false, error: 'This session belongs to another conversation.' };
    const recovering = meta?.recovery === true;
    const recover = recovering && !meta?.handoff;
    if ((recovering || entry.info?.followUp) && entry.running > 0) {
      return { ok: false, error: 'This agent cannot resume the task in its current state.' };
    }
    const file = meta ? openLog(entry.cwd, meta.turnId, (e) => log(`turn log ${meta.turnId}: ${e.message}\n`)) : null;
    const turn = meta ? { meta, log: [], done: null, file, controller: new AbortController(), stopRequested: false, stopTimer: null } : null;
    const text = String(opts?.text ?? '');
    /* an agent that takes no pictures is given none: the text names each one's file, which it can open itself */
    const images = entry.info?.promptCapabilities?.image ? imageBlocks(opts?.images) : [];
    entry.between = [];
    // A fast retry can start and finish in the same millisecond as the refusal.
    const attempt = Symbol();
    entry.lastPrompt = attempt;
    if (turn) {
      // Context preparation may still be awaiting I/O. The first prompt must precede any input.
      if (entry.info?.steering && entry.info.followUp) turn.dispatch = Promise.withResolvers();
      else turn.queue = new Map();
      entry.turn = turn;
      file.write(recovering ? 'resume' : 'prompt', { agent: entry.agent, cwd: entry.cwd, session: entry.info ?? null, opened: entry.session.opened ?? null, meta, text, images: images.length });
    }
    const from = Date.now();
    activePrompts++;
    entry.running = (entry.running ?? 0) + 1;
    onWorking(working());
    let result;
    let connectionError = null;
    /* the error as the agent sent it (ACP's code, message and data), for the turn log */
    let raw = null;
    try {
      const blocks = recover && HARNESS_AGENTS.includes(entry.agent) ? [] : [{ type: 'text', text }, ...images];
      const isStopped = () => turn?.stopRequested || entry.closing;
      let stopReason = await entry.session.prompt(blocks, { turnId: meta?.turnId, sources: meta?.sources, recover, isStopped });
      // An adapter without a follow-up queue can take another prompt once its reply finishes.
      // Keep the same session, journal and Stop button. A refusal, error or stop ends the queue.
      while (stopReason === 'end_turn' && !isStopped() && turn?.queue?.size && entry.turn === turn) {
        const [id, input] = turn.queue.entries().next().value;
        turn.queue.delete(id);
        turn.sending = { kind: 'input', id, text: input.label };
        stopReason = await entry.session.prompt(input.blocks, { turnId: meta.turnId, sources: input.sources, isStopped });
      }
      result = { ok: true, stopReason: turn?.stopRequested ? 'cancelled' : stopReason };
    } catch (e) {
      if (turn?.stopRequested) {
        result = { ok: true, stopReason: 'cancelled' };
      } else {
        connectionError = e;
        /* `balance`: the service the app's own agent runs on has no balance left (agents.mjs), and where to top it up */
        raw = sentError(e);
        const modelConnection = HARNESS_AGENTS.includes(entry.agent) ? raw?.data?.modelConnection : null;
        result = { ok: false, error: e instanceof Error ? e.message : String(e), ...(e?.balance ? { balance: e.balance } : {}),
          ...(modelConnection ? { modelConnection } : {}) };
        if (!e?.balance) noteProblem(entry, 'prompt', e, meta?.turnId ?? null);
        if (e?.code === 'agent-stalled') {
          const path = logFile(entry.cwd, meta?.turnId);
          const stall = { ...e.stall, phase: 'stopped', ...(path ? { log: relative(entry.cwd, path) } : {}) };
          result = { ...result, code: 'agent-stalled', stall, sessionClosed: true };
          close(key); /* a timed-out adapter may still hold the turn: next send opens a clean session */
        }
      }
    } finally {
      turn?.dispatch?.resolve(false);
      turn?.controller.abort();
      clearTimeout(turn?.stopTimer);
      activePrompts--;
      entry.running -= 1;
      onWorking(working());
    }
    if (turn?.stopRequested && turn.dispatch && !await turn.dispatch.promise) result.unsent = true;
    if (turn?.stopRequested && sessions.get(key) !== entry) result = { ...result, sessionClosed: true };
    if (!result.ok || (result.stopReason?.stopReason !== 'cancelled' && result.stopReason !== 'cancelled')) onConnectionResult(entry.agent, connectionError);
    /* GitHub Copilot, its session naming no model (on some accounts): the one that answered, as its own record says,
       for the turn's footer */
    if (result.ok && entry.agent === 'copilot' && !entry.info?.configOptions?.some((o) => o?.category === 'model')) {
      const model = await turnModel({ agent: entry.agent, sessionId: entry.info?.sessionId, from });
      if (model) result = { ...result, model };
    }
    entry.lastUsed = Date.now();
    /* A turn one of the person's own agents refused before it said or did anything (`spoke`: its sign-in, its plan or
       quota, its service): its process goes once the turn is over, and the next message starts the agent afresh, the
       conversation taken up again from its own record. A process reads its sign-in as it starts and keeps it, so what
       the person put right outside the app meanwhile was never seen: Google Antigravity's account, switched in its
       desktop app, which has the same sign-in as its agy.
       One that failed partway keeps its process, and whatever the agent still has running there */
    const refused = !result.ok && isAgentId(entry.agent) && entry.session?.spoke === false;
    if (turn) {
      /* a turn that failed: the error as the agent sent it, the step it stopped at, its program and what its process
         last wrote to stderr say why */
      turn.file.write('done', result.ok ? result : { ...result, ...(raw ? { raw } : {}), ...entry.session?.failure?.() });
      turn.file.end();
      turn.done = result;
      turn.inputs?.clear();
      turn.queue?.clear();
      entry.turnEnded = Date.now();
      /* its skills changed while it worked: closed now its turn is over (refreshSkills) */
      if (entry.stale) setTimeout(() => { if (sessions.get(key) === entry && !(entry.running > 0)) close(key); }, STALE_CLOSE_MS);
      void keepAgentRecord({ agent: entry.agent, sessionId: entry.info?.sessionId, cwd: entry.cwd, turnId: meta.turnId, from, to: entry.turnEnded, agentLog: entry.session.opened?.log, log });
      /* the page that asked may be gone (reloaded): say it on the channel too */
      if (!entry.sender.isDestroyed()) entry.sender.send('desktop:local-agents:event', { key, kind: 'done', turnId: meta.turnId, ...result });
      /* done or stopped by an error, for a notification while the window is not in front; not one the person stopped */
      const outcome = turnOutcome(result);
      if (outcome && !entry.closing) onTurn({ kind: outcome, agent: entry.agent, cwd: entry.cwd, meta, ...(result.ok ? {} : { error: result.error }) });
    }
    /* refused at once: closed once the page has settled the turn, unless it is spoken to again meanwhile, waits on an
       answer, or has taken up work of its own */
    if (refused && !entry.stale) {
      const at = entry.lastUsed;
      setTimeout(() => {
        if (sessions.get(key) === entry && entry.lastPrompt === attempt && entry.lastUsed === at && !(entry.running > 0) && entry.pending.size === 0 && !entry.adopted) close(key);
      }, STALE_CLOSE_MS);
    }
    return result;
  });

  /* the turns a (reloaded) page should put back: still running, or finished and not yet taken */
  handle('desktop:local-agents:running', (event) => [...sessions]
    .filter(([, entry]) => entry.turn && entry.sender === event.sender)
    .map(([key, entry]) => ({ key, agent: entry.agent, cwd: entry.cwd, meta: entry.turn.meta, info: entry.info,
      stopping: entry.turn.stopRequested, done: entry.turn.done, events: entry.turn.log.map(e => withDraft(entry.turn, e)) })));

  handle('desktop:local-agents:ack', (event, opts) => {
    const entry = ownedSession(event, opts?.key);
    if (entry?.turn && entry.turn.done && entry.turn.meta?.turnId === opts?.turnId) entry.turn = null;
    return { ok: true };
  });

  /* what the page answered goes in the turn's log beside what was asked */
  const noted = (opts, kind, fields) => {
    const turn = sessions.get(opts?.key)?.turn;
    if (!turn || turn.done) return;
    turn.file.write(kind, fields);
  };

  handle('desktop:local-agents:steer', async (event, opts) => {
    const { key, turnId, messageId: id, behavior, label } = opts ?? {};
    const entry = ownedSession(event, key);
    const turn = entry?.turn;
    if (!entry || turn?.stopRequested || (turn && turn.meta.turnId !== turnId)
      || typeof id !== 'string' || !id || typeof label !== 'string' || !label
      || (behavior !== 'steer' && behavior !== 'followUp')) return { outcome: 'failed' };
    if (turn?.dispatch && !await turn.dispatch.promise) return { outcome: 'failed' };
    if (turn?.stopRequested || entry.turn !== turn) return { outcome: 'failed' };
    if (turn?.queue && turn.done && turn.done.stopReason !== 'end_turn') return { outcome: 'failed' };
    if (!turn || turn.done || !(entry.running > 0)) return { outcome: 'promptRequired' };
    const images = entry.info?.promptCapabilities?.image ? imageBlocks(opts.images) : [];
    const text = String(opts.text ?? '');
    const blocks = [{ type: 'text', text }, ...images];
    if (turn.queue) {
      if (behavior !== 'followUp') return { outcome: 'failed' };
      turn.queue.set(id, { label, draft: opts.draft, blocks, sources: opts.sources });
      send(entry, key, { kind: 'input', id, text: label, state: behavior });
      return { outcome: 'queued' };
    }
    /* Pi can consume an input before its RPC returns. Drop the draft as soon as it does. */
    const inputs = turn.inputs ??= new Map();
    inputs.set(id, { label, behavior, draft: behavior === 'followUp' ? opts.draft : undefined });
    noted(opts, 'steer', { messageId: id, behavior, text, images: images.length, prompt: loggedBlocks(entry.cwd, blocks) });
    const outcome = await entry.session.steer(blocks, { behavior, messageId: id, sources: opts.sources });
    if (entry.turn !== turn || turn.done) return { outcome };
    noted(opts, 'steer-answer', { messageId: id, outcome });
    if (inputs.has(id) && outcome !== 'promptRequired') {
      const state = outcome === 'queued' || outcome === 'injected' ? behavior
        : outcome === 'handled' ? undefined : outcome === 'failed' ? 'unsent' : 'unknown';
      send(entry, key, { kind: 'input', id, text: label, state });
    }
    if (outcome !== 'queued' && outcome !== 'injected' && outcome !== 'unknown') inputs.delete(id);
    return { outcome };
  });

  handle('desktop:local-agents:recall', async (event, opts) => {
    const { key, turnId, messageId: id } = opts ?? {};
    const entry = ownedSession(event, key);
    const turn = entry?.turn;
    if (!turn || turn.stopRequested || turn.done || turn.meta.turnId !== turnId) return { ok: false };
    if (turn.queue) {
      if (!turn.queue.delete(id)) return { ok: false };
    } else {
      if (turn.inputs?.get(id)?.behavior !== 'followUp' || !await entry.session.recall(id)) return { ok: false };
      turn.inputs.delete(id);
    }
    if (entry.turn === turn && !turn.done) send(entry, key, { kind: 'input-recalled', id });
    return { ok: true };
  });

  handle('desktop:local-agents:adopt', (event, opts) => {
    const entry = ownedSession(event, opts?.key);
    if (!entry) return { ok: false };
    if (entry.adopted) {
      entry.adopted.write('done', { ok: true, unprompted: true });
      entry.adopted.end();
      void keepAgentRecord({ agent: entry.agent, sessionId: entry.info?.sessionId, cwd: entry.cwd, turnId: entry.adopted.turnId, from: entry.adopted.from, to: Date.now(), agentLog: entry.session?.opened?.log, log });
    }
    entry.adopted = null;
    if (typeof opts?.turnId === 'string') {
      entry.adopted = Object.assign(openLog(entry.cwd, opts.turnId, (e) => log(`turn log ${opts.turnId}: ${e.message}\n`)), { turnId: opts.turnId, from: entry.turnEnded ?? Date.now() });
      /* `meta`: the page's turn, so a log found without a saved turn can be made a turn again (chat-store unsavedTurns) */
      const meta = opts?.meta && typeof opts.meta === 'object' ? opts.meta : null;
      entry.adopted.write('prompt', { agent: entry.agent, cwd: entry.cwd, session: entry.info ?? null, opened: entry.session?.opened ?? null, meta, unprompted: true, text: '' });
      for (const { kind, ...fields } of entry.between ?? []) entry.adopted.write(kind, fields);
    }
    entry.between = [];
    return { ok: true };
  });

  handle('desktop:local-agents:wait', (event, opts) => {
    const entry = sessions.get(opts?.key);
    if (!entry || entry.sender !== event.sender || !entry.running || entry.turn?.stopRequested) return { ok: false };
    return { ok: entry.session.keepWaiting(opts.waitId) };
  });

  handle('desktop:local-agents:cancel', async (event, opts) => {
    const key = opts?.key;
    const entry = ownedSession(event, key);
    if (!entry) return { ok: true };
    if (opts?.turnId && entry.turn?.meta.turnId !== opts.turnId && entry.adopted?.turnId !== opts.turnId) return { ok: true };
    const turn = entry.turn;
    if (entry.running > 0 && turn && !turn.done) {
      if (turn.stopRequested) return { ok: true };
      turn.stopRequested = true;
      turn.controller.abort();
      if (entry.studioSession) onWorking(working());
      turn.stopTimer = setTimeout(() => {
        if (sessions.get(key) === entry && entry.turn === turn && entry.running > 0) close(key);
      }, STOP_GRACE_MS);
      turn.stopTimer.unref?.();
    }
    noted(opts, 'cancel', {});
    const cancel = entry.session.cancel();
    dismiss(entry);
    await cancel;
    return { ok: true };
  });

  handle('desktop:local-agents:set-option', async (event, opts) => {
    const entry = ownedSession(event, opts?.key);
    if (!entry) return { ok: false, error: 'This session has ended.' };
    try {
      noted(opts, 'set-option', { configId: opts?.configId, value: opts?.value });
      const result = await entry.session.setConfigOption(String(opts.configId), opts.value);
      if (entry.info && Array.isArray(result?.configOptions)) entry.info.configOptions = result.configOptions;
      return { ok: true, result };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  handle('desktop:local-agents:answer', (event, opts) => {
    const { key, requestId, answers } = opts ?? {};
    const entry = ownedSession(event, key);
    const next = entry?.pending.values().next().value;
    if (next?.payload.kind !== 'question' || next.payload.requestId !== requestId) return { ok: false };
    if (answers !== null && (typeof answers !== 'object' || Array.isArray(answers))) return { ok: false };
    entry.pending.delete(requestId);
    // Replay the answer before showing the next question, even if the page reloads.
    send(entry, key, { kind: 'question-answer', requestId, answers });
    next.resolve(answers);
    showNext(entry, key);
    return { ok: true };
  });

  handle('desktop:local-agents:access', (event, opts) => {
    const { key, requestId, choice } = opts ?? {};
    const entry = ownedSession(event, key);
    const next = entry?.pending.values().next().value;
    if (next?.payload.kind !== 'access' || next.payload.requestId !== requestId) return { ok: false };
    if (choice !== null && choice !== 'once' && !(choice === 'session' && next.payload.scope === 'application')) return { ok: false };
    entry.pending.delete(requestId);
    send(entry, key, { kind: 'access-answer', requestId });
    next.resolve(choice);
    showNext(entry, key);
    return { ok: true };
  });

  handle('desktop:local-agents:close', (event, opts) => {
    if (ownedSession(event, opts?.key)) close(opts.key);
    return { ok: true };
  });

  /* idle sessions close: a conversation not spoken in for a while costs no process; its next turn resumes it */
  const idle = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of [...sessions]) {
      if (!(entry.running > 0) && !entry.turn && entry.pending.size === 0 && now - (entry.lastUsed ?? 0) > IDLE_MS) close(key);
    }
  }, IDLE_CHECK_MS);
  idle.unref?.();

  return {
    // Only a call from the session's private connector endpoint may ask to control an application.
    async confirmTarget({ owner, key, target, identity, path, title, tool, signal }) {
      const entry = sessions.get(key);
      if (!entry || !owner || entry.sender !== owner || !entry.running || entry.turn?.stopRequested) return 'no';
      return await ask(entry, key, { kind: 'access', scope: 'application', target, identity, path, title, tool }, signal) ?? 'no';
    },
    /** Quiet sessions for the shared background catalog; never reused by a conversation. */
    openProbeSession: async (agent, onOptions) => new AgentSession({
      agent, cwd: probeFolder(), binDir, fallbackDir, env, harness: await harnessFor(agent), forget: true,
      onUpdate: (update) => { if (update?.sessionUpdate === 'config_option_update') onOptions(update.configOptions); },
    }),
    isBusy: () => activePrompts > 0,
    working,
    // The private main → Studio channel publishes only sessions with an active turn.
    studioSessions() {
      return [...sessions].flatMap(([key, e]) => {
        if (!e.studioSession || !e.running || e.turn?.stopRequested || e.closing) return [];
        try { return [[e.studioSession.key, { folder: realpathSync(e.cwd), conversation: e.conversation ?? key }]]; }
        catch { return []; }
      });
    },
    /** the agent the chat last started a conversation with, or null */
    lastAgent: () => lastAgent,
    /**
     * One question answered by `agent`'s own model, with no chat: Studio's own work that needs a model (translating
     * subtitles). A session of its own in an empty folder, where the agent may do nothing but answer (`answerOnly`: every
     * permission refused; every question skipped); its words, whole, and each piece as it comes to `onText`. `signal`
     * stops it. `light`: quick work (translating), so with no effort among `options` the model thinks at its lightest
     * (effort-levels.mjs), off where it offers that; OpenFilm's own agent's model is then asked straight, with no
     * session (agent-quick-ask.mjs).
     * @param {string} agent @param {string} text @param {AbortSignal} [signal]
     * @param {Record<string, string | number | boolean>} [options]
     * @param {import('./studio.mjs').WritingImage[]} [images] @param {(piece: string) => void} [onText]
     * @param {{ light?: boolean }} [how]
     * @returns {Promise<string>}
     */
    ask: async (agent, text, signal, options = {}, images = [], onText, { light = false } = {}) => {
      if (!isChatAgent(agent)) throw new Error(`Unknown agent: ${String(agent)}`);
      /* quick work of words alone for OpenFilm's own agent: its model asked straight, without starting the agent */
      if (light && agent === 'openfilm' && !images.length) {
        const answer = await quickAsk({ harness: await harnessFor(agent), options, text, signal, onText, light });
        if (answer !== null) return answer;
      }
      let said = '';
      const session = new AgentSession({
        agent, cwd: probeFolder(), binDir, fallbackDir, env, harness: await harnessFor(agent), answerOnly: true, forget: true,
        onUpdate: (update) => {
          if (update?.sessionUpdate !== 'agent_message_chunk' || update.content?.type !== 'text' || !update.content.text) return;
          said += update.content.text;
          onText?.(update.content.text);
        },
        onQuestion: async () => null,
      });
      const stop = () => { void session.cancel().catch(() => {}); session.close(); };
      signal?.addEventListener('abort', stop, { once: true });
      try {
        const info = await session.start();
        if (images.length && !info.promptCapabilities?.image) {
          throw new Error('This agent does not accept image or video references. Choose one that supports images.');
        }
        const pictures = imageBlocks(images);
        if (pictures.length !== images.length) throw new Error('Could not attach all reference images.');
        let config = info.configOptions ?? [];
        const modelId = config.find((option) => option.category === 'model')?.id;
        const picked = Object.entries(options).sort(([a], [b]) => Number(b === modelId) - Number(a === modelId));
        for (const [id, value] of picked) {
          signal?.throwIfAborted();
          const option = config.find((entry) => entry.id === id);
          if (!option || !(['model', 'thought_level', 'speed'].includes(option.category)
            || /^(fast|fast-mode|speed)$/i.test(option.id) || /\b(fast|speed)\b/i.test(option.name))) {
            throw new Error(`The agent no longer offers ${id}.`);
          }
          if (option.currentValue === value) continue;
          const result = await session.setConfigOption(id, value);
          config = result?.configOptions ?? config;
        }
        /* quick work with no effort chosen: the model's lightest (its options as they are for the model now set) */
        const effort = config.find((option) => option.category === 'thought_level');
        if (light && effort && !(effort.id in options)) {
          const lightest = lightestEffort((effort.options ?? []).map((choice) => choice?.value));
          if (lightest != null && lightest !== effort.currentValue) {
            signal?.throwIfAborted();
            await session.setConfigOption(effort.id, lightest).catch(() => {});
          }
        }
        signal?.throwIfAborted();
        await session.prompt([{ type: 'text', text }, ...pictures]);
        return said;
      } finally {
        signal?.removeEventListener('abort', stop);
        session.close();
      }
    },
    closeAll: () => [...sessions.keys()].forEach(close),
    isAgentBusy: (agent) => [...sessions.values()].some((entry) => entry.agent === agent && entry.running > 0),
    /**
     * A project folder about to be renamed or deleted: its sessions between turns close (each agent's process works in
     * the folder, and Windows will not move it under that), and their processes are waited for. A session mid-turn or
     * waiting for an answer stays: the move is refused for it as before. After a rename, its next turn starts in the
     * new folder.
     */
    release: async (/** @type {string} */ folder) => {
      const norm = (/** @type {string} */ p) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p));
      const same = (/** @type {string} */ p) => norm(p) === norm(folder);
      const closing = [...sessions].filter(([, e]) => e.session && same(e.cwd) && !(e.running > 0) && !(e.turn && !e.turn.done) && e.pending.size === 0);
      for (const [key] of closing) close(key);
      await Promise.all(closing.map(([, e]) => e.session.ended()));
    },
    /** an agent disconnected in Settings: its sessions close */
    closeAgent: (agent) => { for (const [key, entry] of [...sessions]) if (entry.agent === agent) close(key); },
    /**
     * The skills or MCP servers let in changed for an agent (none named: for every agent): its sessions close (one at
     * work once its turn ends), and the next message takes each conversation up again with them.
     */
    refreshSkills: (agent) => {
      for (const [key, entry] of [...sessions]) {
        if (agent && entry.agent !== agent) continue;
        if (entry.running > 0) entry.stale = true; else close(key);
      }
    },
  };
}
