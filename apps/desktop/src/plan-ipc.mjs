// @ts-check
/**
 * The plan's IPC: the page's `plan:*` handlers (main), and the background session spawner the runner works through.
 *
 * Handlers (`installPlanIpc`): plan:state, plan:start, plan:pause, plan:resume, plan:stop, plan:set-parallel,
 * plan:set-limits, plan:answer, plan:reclaim, plan:set-mode, plan:summary — and plan:ask, what the shell forwards when
 * Studio asks about spending (the runner answers it within the run's limits). After every change the runner's state is
 * sent to the window as the `plan:state` event.
 *
 * The spawner (`makePlanSpawn`): one `AgentSession` per task, `forget: true` (nothing in the agent's history, nothing
 * in the chat's list), its first message the task's package. Permissions are answered as the chat
 * answers them (full access, agents.mjs `full`); a mode the chat forces per agent (chat's AGENT_FORCED_PREFS) is set
 * over the session's own, the option passed over when the agent does not have it.
 */
import { randomUUID } from 'node:crypto';
import { AgentSession, HARNESS_AGENTS, isChatAgent } from './agents.mjs';
import { skillStore } from './agent-skills.mjs';

/* The mode each agent is forced into in the chat (chat's local-agent-store.ts AGENT_FORCED_PREFS), so a background
   session works with the same access as one in the chat. An option its session does not have is passed over. */
const FORCED_PREFS = {
  claude: { mode: 'bypassPermissions' },
  codex: { mode: 'agent-full-access' },
  kimi: { mode: 'yolo' },
  minimax: { permissionMode: 'bypassPermissions' },
  devin: { mode: 'bypass' },
  doubao: { _permissions: 'always_allow' },
};

/**
 * Build the runner's `spawn`: one background session per task, its first message the task's package.
 * @param {{ env?: Record<string, string>, binDir?: string | null, fallbackDir?: string | null,
 *           harness?: (id: string) => Promise<any> | any, skills?: any, agent?: string,
 *           log?: (line: string) => void }} o
 * @returns {(o: { taskId: string, by: string, folder: string, text: string, signal?: AbortSignal, onUpdate?: () => void, sessionKey?: string }) =>
 *   Promise<{ ok: boolean, code?: number | null, stopReason?: string, text?: string, error?: string }>}
 */
export function makePlanSpawn({ env = {}, binDir = null, fallbackDir = null, harness = async () => null, skills = null, agent = 'openfilm', log = () => {} }) {
  if (!isChatAgent(agent)) throw new Error(`Unknown agent: ${String(agent)}`);
  const record = skills && typeof skills.dataDir === 'string' ? skillStore(skills.dataDir) : null;
  const skillsFor = () => {
    if (!skills || !record) return null;
    /* no browser door and no connectors: a background session drives no tab and is nobody's owner */
    return { dataDir: skills.dataDir, mine: skills.mine, prefsHome: skills.prefsHome, allowed: record.allowed(agent), mcpAllowed: record.mcpAllowed(agent) };
  };
  return async function spawnPlanSession({ taskId, by, folder, text, signal, onUpdate, sessionKey }) {
    /* the runner names the session (the board's claim says the same `by`); one of our own when it does not */
    const key = typeof sessionKey === 'string' && sessionKey ? sessionKey : `plan-${taskId}-${randomUUID().slice(0, 8)}`;
    /* its last words, for the reviewer's verdict and the run's events (local-agents-ipc.mjs reads the same chunks) */
    let said = '';
    const session = new AgentSession({
      agent,
      cwd: folder,
      binDir,
      fallbackDir,
      env: { ...env, OPENFILM_AGENT: `app:${key}` },
      harness: HARNESS_AGENTS.includes(agent) ? await harness(agent) : undefined,
      skills: skillsFor(),
      forget: true,
      onUpdate: (update) => {
        if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text' && update.content.text) {
          said += String(update.content.text);
        }
        onUpdate?.(update);
      },
      /* as the chat's: what a session asks all the same is answered yes (local-agents-ipc.mjs onPermission) */
      onPermission: async ({ options }) => (['allow_once', 'allow_always']
        .map((kind) => options?.find((option) => option.kind === kind)?.optionId).find(Boolean)) ?? null,
      /* nobody is there to answer a question of the agent's own: declined, the agent works without */
      onQuestion: async () => null,
      onExit: () => {},
    });
    /* an abort (an emergency stop, a reclaim, the stall watchdog) ends the turn at once: prompt's `isStopped` is only
       asked at the door, so without session/cancel the agent would go on working — spending, writing — to the end of
       its turn (the chat stops a turn the same way, local-agents-ipc.mjs) */
    signal?.addEventListener('abort', () => { void session.cancel().catch(() => {}); }, { once: true });
    try {
      await session.start();
      /* the chat's forced mode over the session's own, an option it does not have passed over */
      for (const [id, value] of Object.entries(FORCED_PREFS[agent] ?? {})) {
        await session.setConfigOption(id, value).catch(() => {});
      }
      const stopReason = await session.prompt([{ type: 'text', text }], { isStopped: () => signal?.aborted === true });
      const ok = stopReason === 'end_turn';
      return { ok, stopReason: String(stopReason ?? ''), text: said };
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      log(`plan worker ${taskId}: ${error.replace(/\s+/g, ' ').slice(0, 400)}\n`);
      return { ok: false, error, ...(e?.code ? { code: String(e.code) } : {}) };
    } finally {
      session.close();
    }
  };
}

/**
 * Install the plan's handlers and wire the runner's state to the window.
 * @param {{ ipcMain: any, webContents: any, runner: any, prefs: any,
 *           folderFor?: (projectId: string) => Promise<string>, trusted?: (event: any) => boolean }} o
 * @returns {{ stop: () => void }}
 */
export function installPlanIpc({ ipcMain, webContents, runner, prefs, folderFor = null, trusted = () => true }) {
  const handle = (channel, fn) => ipcMain.handle(channel, async (event, opts) => {
    if (!trusted(event)) throw new Error('not the app page');
    return fn(opts ?? {});
  });

  handle('plan:state', () => runner.state());
  handle('plan:start', async (opts) => {
    const folder = folderFor ? await folderFor(String(opts.project ?? '')) : opts.folder;
    return runner.start({ ...opts, folder });
  });
  handle('plan:pause', () => runner.pause());
  handle('plan:resume', () => runner.resume());
  handle('plan:stop', () => runner.stop());
  handle('plan:set-parallel', (opts) => runner.setParallel(Number(opts.n ?? opts.parallel ?? 2)));
  handle('plan:set-limits', (opts) => runner.setLimits(opts.limits));
  handle('plan:answer', (opts) => runner.answer(String(opts.task), opts.ok === true, typeof opts.reason === 'string' ? opts.reason : undefined));
  handle('plan:reclaim', (opts) => runner.reclaim(String(opts.task)));
  /* the page names the project; the folder it stands in is looked up here, as plan:start and plan:summary do */
  handle('plan:set-mode', async (opts) => {
    const folder = folderFor ? await folderFor(String(opts.project ?? '')) : opts.folder;
    return prefs.setMode({ ...opts, folder });
  });
  handle('plan:summary', async (opts) => {
    const folder = folderFor ? await folderFor(String(opts.project ?? '')) : opts.folder;
    return prefs.summary(folder);
  });
  /* what Studio asked about spending, forwarded by the shell: answered within the run's limits, or left for the person */
  handle('plan:ask', (opts) => runner.onSpendAsk(opts));

  const stop = runner.onState((state) => {
    try {
      if (webContents && !webContents.isDestroyed()) webContents.send('plan:state', state);
    } catch { /* the window is going away */ }
  });
  return { stop };
}
