/**
 * The desktop shell's bridge. In the OpenFilm app (Electron) the window's page puts it on
 * `window.openfilmDesktop`; in a plain browser there is no such object.
 *
 * It holds only what a web page cannot do by itself, such as a system folder picker or showing a path
 * in Finder.
 *
 * The shape matches apps/desktop/shell/bridge.ts; change one, change the other.
 */
import type { Balance } from './balance';
import type { HostAgentCatalog } from 'openfilm/studio-ui/lib/host.ts';

/** The coding agents the shell can connect to its MCP endpoint. */
export type DesktopAgentId = 'claude' | 'codex' | 'cursor' | 'copilot' | 'opencode' | 'codebuddy' | 'devin';

/** The chat's agents: the person's own (Codex, Claude Code, Qwen Code, …), and the app's own on their own key. */
export type LocalAgentId = 'openfilm' | 'claude' | 'codex' | 'copilot' | 'cursor' | 'opencode' | 'codebuddy' | 'qwen' | 'kimi' | 'minimax' | 'deepseek' | 'antigravity'
  | 'qoder' | 'grok' | 'kiro' | 'mimo' | 'devin' | 'muse' | 'hermes' | 'doubao' | 'zcode' | 'atomcode' | 'byok';

/** One agent as the app's roster has it (apps/desktop/src/agent-roster.mjs; Studio's lib/host.ts HostAgent). */
export interface RosterAgent {
  id: LocalAgentId;
  name: string;
  shown: boolean;
  /** 'offline', 'unavailable': the app's own (apps/desktop src/openfilm-agent.mjs), while OpenFilm's service cannot be
   *  reached or turns it away; it is asked again */
  status: 'ready' | 'off' | 'sign-in' | 'waiting' | 'missing' | 'key' | 'checking' | 'offline' | 'unavailable';
  /** A detected CLI can be signed in but unable to read its configuration. */
  problem?: string;
  install?: string | null;
  setupRequired?: string | null;
  configurationRevision?: number;
  /** The detected native executable; bundled app updates may change it without a settings change. */
  path?: string | null;
  catalog?: HostAgentCatalog;
  openfilm?: { order: string[]; hidden: string[]; defaultOrder: string[]; model?: string; models: Array<{ id: string; name: string; shown: boolean; available: boolean; levels?: string[]; effort?: string }> };
  error?: string;
  /** Whose sign-in it uses, when the agent tells (no key or token). */
  account?: { method: string; email?: string; org?: string; plan?: string };
  /**
   * The own key's models, each set up on its own (its name, its service, the model asked for there), with the reasoning
   * efforts it offers and the one it starts on (apps/desktop src/pi-config.mjs EFFORTS); the first one to begin with.
   */
  byok?: { models: Array<{ id: string; name: string; format: 'responses' | 'chat' | 'anthropic'; baseUrl: string; model: string; levels: string[]; effort: string; last4: string }> };
}

export interface LocalAgentState {
  setupRequired?: 'code-tab' | null;
  id: LocalAgentId;
  label: string;
  /** The executable it uses: the one the person chose, one found on the PATH or in installers' folders, or the copy inside the maker's app. null = not installed. */
  cli: { path: string; source: 'chosen' | 'path' | 'app' } | null;
  /** Its own reported sign-in state; null when it cannot be asked. */
  signedIn: boolean | null;
  /** The official install page. When it is missing the UI points there; the app does not install it for the user. */
  install: string;
}

export interface LocalAgentSessionInfo {
  /** the agent's own id of the conversation: what `start` takes back as `resume` */
  sessionId: string;
  /** taken up where it stopped (the agent's own record, or the session still open), not a new one */
  resumed?: boolean;
  /** a message sent while it works can join the running turn (`steer`) */
  steering?: boolean;
  followUp?: boolean;
  agentInfo: { name: string; title?: string; version?: string } | null;
  authMethods: Array<{ id: string; name: string; description?: string }>;
  /** Whether our MCP tools were handed over (not when the agent does not take HTTP). */
  mcp: boolean;
  models: { availableModels: Array<{ modelId: string; name: string; description?: string }>; currentModelId: string } | null;
  modes: { availableModes: Array<{ id: string; name: string; description?: string }>; currentModeId: string } | null;
  configOptions: Array<{ id: string; name: string; description?: string; category?: string; type?: string; currentValue?: unknown; options?: Array<{ value: unknown; name: string; description?: string; disabled?: boolean }> }> | null;
}

export interface ModelConnectionFailure {
  host: string;
  phase: 'connecting' | 'waiting' | 'streaming' | 'unknown';
  status?: number;
  requestId?: string;
  code?: string;
  elapsedMs?: number;
  /** what the request weighed on its way */
  bytes?: number;
  retries: number;
  partial: boolean;
}

export interface LocalStall {
  phase: 'waiting' | 'stopping' | 'stopped';
  waitId?: string;
  /** ACP step that did not answer (session/prompt), for the on-demand detail. */
  step: string;
  waitedMs: number;
  timeoutMs: number;
  agentLabel?: string;
  /** Project-relative path from the shell, after it records the timeout. */
  log?: string;
  /** The person forced the session closed during the grace period. */
  manualStopped?: boolean;
}

export type LocalAgentFailure = { ok: false; error: string; code?: string; balance?: Balance; modelConnection?: ModelConnectionFailure; stall?: LocalStall; sessionClosed?: boolean };

export type LiveInput = {
  offer?: LocalAgentTurnMeta['offer'];
  turnId: string;
  messageId: string;
  behavior: 'steer' | 'followUp';
  label: string;
  /** Composer state for a pending follow-up. Never passed to the agent. */
  draft?: unknown;
  text: string;
  images?: PromptImage[];
  sources?: LocalAgentTurnMeta['sources'];
};

export type AppTarget = {
  id: string; handle: string; conversation?: string; target: string; identity: string; path: string;
  active: boolean; paused: boolean; session: boolean;
};

/** session/update as is (ACP's SessionUpdate); the UI picks what to draw by `sessionUpdate`. */
export type LocalAgentEvent =
  | { key: string; kind: 'input'; id: string; text: string; state?: LiveInput['behavior'] | 'unsent' | 'unknown'; draft?: unknown }
  | { key: string; kind: 'input-recalled'; id: string }
  | { key: string; kind: 'update'; update: { sessionUpdate: string } & Record<string, unknown> }
  | { key: string; kind: 'question-answer'; requestId: string; answers: Record<string, LocalAgentAnswer> | null }
  | { key: string; kind: 'question'; requestId: string; message: string; toolCallId: string | null; questions: LocalAgentQuestion[] }
  | { key: string; kind: 'model-wait'; wait: (Omit<LocalStall, 'phase'> & { waitId: string }) | null }
  | { key: string; kind: 'stalled'; step: string; waitedMs: number; timeoutMs: number; agentLabel?: string }
  | { key: string; kind: 'exit'; code: number | null; stderr: string }
  /* the turn settled — also said on the channel, for a page that was reloaded while it ran */
  | ({ key: string; kind: 'done'; turnId: string; sessionClosed?: boolean }
    & ({ ok: true; stopReason?: string } | LocalAgentFailure));

/** A picture given to the agent with a message: base64 bytes and their type (an ACP image block). */
export interface PromptImage { data: string; mimeType: string }

/** What the page hands the shell with a prompt, so a reloaded page can put the running turn back. */
export interface LocalAgentTurnMeta {
  /** Time of the original send, before waiting for attachments, another turn or an agent connection. */
  offer?: { submittedAt: number; freeOnly?: true; paidResume?: true };
  /** Explicit attachments only, outside the prompt text. Read access lasts for this turn. */
  sources?: Array<{ kind: 'file' | 'folder'; path: string }>;
  turnId: string;
  projectId: string;
  projectTitle: string;
  sessionId: string;
  agent: LocalAgentId;
  /** the user's words (without the attachment note) */
  prompt: string;
  turnNo: number;
  startedAt: number;
  /** Continue the same chat turn in the agent's conversation. */
  recovery?: true;
  /** A different agent takes over this turn using the saved work and original request. */
  handoff?: true;
  /** Prefix kept before reattaching, for rebuilding a resumed stream after a page reload. */
  recoveryItems?: number;
  /** The agent/model transition shown at the start of the resumed portion. */
  resumedWith?: string;
  /** the chat row as it was sent (a Turn) */
  turn: unknown;
}

/** A turn the shell still holds: running, or finished and not yet taken by a page. */
export interface LocalAgentRunningTurn {
  key: string;
  agent: LocalAgentId;
  cwd: string;
  meta: LocalAgentTurnMeta;
  info?: LocalAgentSessionInfo;
  stopping?: boolean;
  done: { ok: true; stopReason: string } | LocalAgentFailure | null;
  events: Array<Record<string, unknown> & { kind: string }>;
}

/** A question a local agent asks the user (read by the shell from the ACP form, see formQuestions in apps/desktop/src/agents.mjs). */
export interface LocalAgentQuestion {
  id: string;
  question: string;
  header: string | null;
  options: Array<{ label: string; description?: string }>;
  /** The free-text field; null = options only (except for text-only questions). */
  customId: string | null;
  multi: boolean;
}

/** An answer: the option picked, or the text written. */
export type LocalAgentAnswer = { label: string; index?: number } | { text: string };

/* ── the plan workbench's runner (plugins/plan, the desktop's): shapes restated from plugins/plan/src/lib/types.ts
   (`RunState` / `Limits`) and packages/openfilm/studio/ui/src/lib/host.ts (PlanSummary); change one, change the other ── */

/** One worker of the plan's run: a task in a background session, with its heartbeat. */
export interface PlanRunWorker { task: string; runner: { kind: string; agent: string; sessionKey: string }; startedAt: string; heartbeatAt: string; state: 'working' | 'stalled' | 'offline' }
/** What the plan's run used, within the limits set for it (`0`: no limit of that kind). */
export interface PlanUsage { videos: number; dubs: number; tasks: number; minutes: number; fails: number; spent: number }
/** One automatic run of the plan: what ran, what it used, what it asks of the person. */
export interface PlanRun {
  id: string;
  plan: string;
  mode: 'human' | 'parallel' | 'auto';
  startedAt: string;
  endedAt?: string;
  limits: PlanLimits;
  usage: PlanUsage;
  workers: PlanRunWorker[];
  queue: string[];
  done: Array<{ task: string; at: string; auto: boolean; reviewed: boolean }>;
  pendingReview: string[];
  asks: string[];
  dryRun?: string[][];
  events: Array<{ at: string; kind: string; task?: string; by?: string; text?: string }>;
  stopReason?: 'emergency' | 'paused' | 'limit' | 'human' | 'failed';
}
/** The plan's run as the page mirrors it (`phase: 'idle'` when nothing runs). */
export interface PlanRunState { phase: 'idle' | 'running' | 'paused' | 'stopping' | 'stopped' | 'done'; run: PlanRun | null; parallel: number; maxTasks: number; dryRunOnly: boolean }
/** The full-auto limits the person set for a run, by count not by amount. */
export interface PlanLimits { preset: 'conservative' | 'standard' | 'open' | 'none'; videos: number; dubs: number; tasks: number; minutes: number; fails: number; askBeforePublish: boolean }
/**
 * The plan workbench's runner as the shell fills it (the same object as Studio's `window.openfilmHost.plan`): the
 * board's run, and the mode switch's writes of the plan file's `mode` / `autonomy`. Shared by this file's bridge and
 * the chat's own `AppBridge` (app-bridge.ts), which is what the chat's components read.
 */
export interface PlanBridge {
  state(): Promise<PlanRunState | null>;
  start(opts: { mode: 'human' | 'parallel' | 'auto'; parallel: number; maxTasks: number; dryRun: boolean; limits?: PlanLimits }): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  setParallel(n: number): Promise<void>;
  /** Answer a task the runner asks about (a review under 'human'): pass it, or send it back with the reason. */
  answer(task: string, ok: boolean, reason?: string): Promise<void>;
  /** A limit the person changed while running. */
  setLimits(limits: PlanLimits): Promise<void>;
  /** Take a stalled worker's task back. */
  reclaim?(task: string): Promise<void>;
  /** The mode switch under the composer: the plan file's `mode` / `autonomy` (the only source of truth). The app
   *  turns the project's id into its folder before it writes (the page never names a path). */
  setMode?(o: { project: string; mode?: 'quick' | 'goal'; autonomy?: 'step' | 'human' | 'parallel' | 'auto' }): Promise<{ ok: boolean }>;
  /** The capsule's counts and this project's mode, read from the plan file on disk. */
  summary?(projectId: string): Promise<PlanSummary | null>;
  onState(listener: (state: PlanRunState) => void): () => void;
}
/** The plan summary the chat's capsule shows (the app's `plan:summary`, plan-prefs.mjs). */
export interface PlanSummary {
  ok: boolean;
  mode?: 'quick' | 'goal';
  autonomy?: 'step' | 'human' | 'parallel' | 'auto';
  planId?: string;
  title?: string;
  done?: number;
  total?: number;
  doing?: number;
  stuck?: number;
  review?: number;
  proposed?: number;
  next?: string | null;
  nextTitle?: string | null;
}

export interface DesktopBridge {
  /** The shell's version, to spot an old shell when debugging. */
  version: string;
  /** IPC contract version; separate from the installed application's version. */
  bridgeVersion?: string;
  /** darwin / win32 / linux. */
  platform: string;
  /** Opens the system folder picker. null if the user cancels. */
  chooseFolder(opts?: { title?: string; defaultPath?: string }): Promise<string | null>;
  /** Shows this path in the system file manager. */
  revealPath(path: string): Promise<void>;
  /**
   * The system "Save As" dialog (where a local export goes). null if the user cancels.
   * `defaultPath` defaults to the `exportsRoot()` folder.
   */
  saveDialog?(opts: {
    title?: string;
    defaultPath?: string;
    filters?: { name: string; extensions: string[] }[];
  }): Promise<string | null>;
  /** Where exports go by default: `~/Movies/OpenFilm/Exports` (created by the shell). null when unavailable. */
  exportsRoot?(): Promise<string | null>;
  /** Opens a file or folder with its default app. An empty string on success, else the reason. */
  openPath?(path: string): Promise<string>;
  /**
   * The folder made for a new project in the library (already created, ready to use).
   *
   * The shell makes it rather than asking: when the person presses New they do not yet know what the
   * film will become, and should not be asked where to put it. The library root is fixed under the
   * system Movies folder.
   */
  newProjectDir?(title: string): Promise<{ ok: true; dir: string } | { ok: false; error: string }>;
  /** Where local projects are stored, shown in Settings. null on an old shell or when unavailable. */
  libraryRoot?(): Promise<string | null>;
  /** The menu's File → Open Folder… was clicked. Returns an unsubscribe function. */
  onOpenLocalFolder?(cb: () => void): () => void;
  onMenuAction?(cb: (action: 'settings') => void): () => void;
  /**
   * The absolute path on disk of a browser File (dragged in, or chosen with `<input type=file>`).
   * A pasted file has no path and gives an empty string; then its bytes can only be uploaded.
   */
  pathForFile(file: File): string;
  /**
   * Connects a local coding agent (see DesktopAgentId) to the app's MCP endpoint: the shell edits the
   * agent's own config file. On success, a sentence saying what to do next; on failure, the reason.
   */
  connectAgent?(agent: DesktopAgentId): Promise<
    | { ok: true; how: string; next: string }
    /* `code` is 'not-installed' / 'not-ready': the UI words those in its own language; otherwise it shows `error` as is. */
    | { ok: false; error: string; code?: string; install?: string }
  >;
  /**
   * Disconnects: removes our entry from its config.
   *
   * There is no "reconnect": the only case it would fix is a changed address, which disconnecting and
   * connecting again handles, without one more button to explain. So there are two states: connected or not.
   */
  disconnectAgent?(agent: DesktopAgentId): Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * `localAgents`: the user's own Claude Code / Codex in the chat panel (ACP, see
   * apps/desktop/src/local-agents-ipc.mjs). The thinking runs on the user's own subscription; the doing
   * is our MCP tools. Events come from `onEvent`.
   */
  /** The roster: the agents there are, connected or not, shown in the chat's menu or not. */
  agents?: {
    list(): Promise<RosterAgent[]>;
    connect(id: LocalAgentId): Promise<{ ok: boolean; error?: string }>;
    onChange(listener: (agents: RosterAgent[]) => void): () => void;
    refreshModels?(id: LocalAgentId, options?: { model?: string; fresh?: boolean }): Promise<{ ok: boolean }>;
    /** The diagnostic report (the computer, the last week's problems, the agents) on the clipboard. Older shells lack it. */
    copyReport?(): Promise<{ ok: boolean }>;
  };
  /** Studio's Settings, on Agents (or Providers). */
  openSettings?(section?: 'agents' | 'providers' | 'account'): void;
  /** Studio's language, whenever it changes (its <html lang>). */
  onLanguage?(listener: (language: string) => void): () => void;
  localAgents?: {
    list(): Promise<LocalAgentState[]>;
    /** Close OpenFilm's open sessions with it (its own login is left alone). Older shells lack it. */
    disconnect?(agent: LocalAgentId): Promise<{ ok: boolean }>;
    /** Opens Terminal to run its own sign-in command, which opens Anthropic's / OpenAI's sign-in page. */
    signIn(agent: LocalAgentId): Promise<{ ok: true } | { ok: false; error: string }>;
    /** Opens a session and closes it at once, only for its options. Sends no message, so costs nothing. */
    probe(agent: LocalAgentId, model?: string): Promise<{ ok: true; info: LocalAgentSessionInfo } | { ok: false; error: string; code?: string }>;
    /**
     * `resume`: the agent's own id of a conversation it had (an earlier start's info.sessionId), to go on with.
     * `meta`: the turn it starts for, whose log says why when it does not start.
     */
    start(agent: LocalAgentId, cwd: string, resume?: string | null, meta?: LocalAgentTurnMeta): Promise<
      | { ok: true; key: string; info: LocalAgentSessionInfo }
      | { ok: false; error: string; code?: string; install?: string }
    >;
    /** `images`: pictures sent after the text, to an agent that takes them (the shell asks the session) */
    /** `balance`: the service the app's own agent runs on had no balance left for it */
    /** `model`: the model that answered, for an agent whose session names none (GitHub Copilot's, from its record) */
    prompt(key: string, text: string, meta?: LocalAgentTurnMeta, images?: PromptImage[]): Promise<{ ok: true; stopReason: string; model?: string; sessionClosed?: boolean; unsent?: boolean } | LocalAgentFailure>;
    /** Turns still held by the shell (a reload mid-turn). Older shells lack it. */
    running?(): Promise<LocalAgentRunningTurn[]>;
    /** The page has put this finished turn back: the shell forgets it. */
    ack?(key: string, turnId: string): Promise<{ ok: true }>;
    steer?(key: string, input: LiveInput): Promise<{ outcome: string }>;
    recall?(key: string, turnId: string, messageId: string): Promise<{ ok: boolean }>;
    /** What the agent does with nobody having written is the turn `turnId` (null: no longer), in its log. */
    adopt?(key: string, turnId: string | null, meta?: LocalAgentTurnMeta): Promise<{ ok: boolean }>;
    keepWaiting?(key: string, waitId: string): Promise<{ ok: boolean }>;
    cancel(key: string, turnId?: string): Promise<{ ok: true }>;
    setOption(key: string, configId: string, value: unknown): Promise<{ ok: boolean; error?: string; result?: { configOptions?: LocalAgentSessionInfo['configOptions'] } }>;
    /** Answers its question; null = skip. Older shells lack it (and never ask). */
    targets?(): Promise<AppTarget[]>;
    controlTarget?(handle: string, action: 'pause' | 'resume' | 'revoke'): Promise<boolean>;
    onTargetsChanged?(cb: () => void): () => void;
    answerQuestion?(key: string, requestId: string, answers: Record<string, LocalAgentAnswer> | null): Promise<{ ok: boolean }>;
    close(key: string): Promise<{ ok: true }>;
    onEvent(cb: (event: LocalAgentEvent) => void): () => void;
  };
  /** System notifications, the Dock badge, and coming back from a notification. */
  tasks?: {
    notify(payload: { title: string; body?: string; href?: string }): Promise<{ ok: boolean }>;
    setBadge(count: number): void;
    onNavigate(cb: (href: string) => void): () => void;
  };
  /**
   * The plan workbench's runner (the desktop's, `window.openfilmHost.plan` holds the same): the board's run, and the
   * mode switch's writes of the plan file's `mode` / `autonomy`. The project is named by the shell from the one shown.
   * Older shells lack it (and the plan's controls hide themselves).
   */
  plan?: PlanBridge;
  /** OpenFilm Studio only: the page runs in a plain browser */
  studio?: boolean;
  /**
   * The agents' status: the MCP endpoint's half (who is connected, who is remembered) plus each agent's
   * config file (who was connected). When the endpoint is not running the first half is empty;
   * `configured` still holds, since it reads files on disk.
   */
  agentStatus?(): Promise<DesktopAgentStatus | null>;
}

export interface DesktopAgentStatus {
  /** Executable/app detection; leftover configuration is not installation evidence. */
  installed?: Partial<Record<DesktopAgentId, boolean>>;
  url: string;
  /** Whether the MCP endpoint is open (off by default; Connect opens it). */
  enabled?: boolean;
  sessions: Array<{
    id: string;
    clientName: string;
    clientVersion: string;
    createdAt: number;
    lastSeenAt: number;
    /** How it got in: the shell's pairing secret / approved in a dialog / test pass-through. */
    paired?: 'secret' | 'dialog' | 'auto';
    projectId?: string;
  }>;
  trusted: Array<{ name: string; approvedAt: number; expiresAt: number; secret?: true }>;
  audit: string;
  /**
   * The openfilm address each agent's config holds now; null if never connected.
   *
   * Not the same as `sessions`: connected only means the config is written; the agent connects on its
   * next start. The UI tells three states from the two: never connected / connected (waiting for the
   * agent) / live. An address that differs from `url` means the port changed: that entry is broken and
   * must be connected again.
   */
  configured?: Partial<Record<DesktopAgentId, string | null>>;
}

declare global {
  interface Window {
    openfilmDesktop?: DesktopBridge;
  }
}

/**
 * For a file with no path in a local project (a pasted image): the size up to which its bytes go in one
 * request; larger ones are streamed in parts. Not an upload limit. Files with a path (dragged from
 * Finder) are copied by path.
 */
export const LOCAL_PUT_MAX_BYTES = 15 * 1024 * 1024;

/** Whether this runs in the desktop shell. Always false during SSR. */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && !!window.openfilmDesktop;
}

export function desktopBridge(): DesktopBridge | null {
  return typeof window !== 'undefined' ? window.openfilmDesktop ?? null : null;
}
