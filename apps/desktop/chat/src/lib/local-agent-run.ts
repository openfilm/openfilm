'use client';

/**
 * Runs Pi and the user's external agents in the chat panel (see apps/desktop/src/local-agents-ipc.mjs).
 *
 * These turns never touch the server: no progress stream, nothing stored there. The shell starts the
 * agent's ACP adapter on this machine; what it says and does arrives event by event on
 * `desktop:local-agents:event`. Here those events are projected onto the three the chat panel knows
 * (agent-text / agent-act / agent-act-done) and fed to the same `reduceTranscript`, so the panel has one
 * rendering path whoever is thinking.
 *
 * One conversation of the chat + one agent = one session of the agent's own, reused across turns: it
 * remembers the conversation, as when chatting on in its own interface. Its id is kept with the
 * conversation, so after a restart, a reload or an idle session closed, the next turn takes it up where
 * it stopped (the agent's own resume), and a new conversation is a new session.
 */
import React from 'react';
import {
  askOutcome,
  publicActivity,
  publicActivityResult,
  publicAsk,
  AGENT_ASK_ANSWER_MAX,
  type AgentAct,
} from '@openfilm/shared';
import type { Turn } from '@openfilm/shared';
import type { Balance } from '@/lib/balance';
import { chatTurns, putChatTurn, readableTranscript, type SavedTurn } from '@/lib/chat-store';
import { keptPrefs } from '@/lib/conversation-agent';
import { withConversationSoFar } from '@/lib/conversation-so-far';
import { app } from '../app-bridge';
import { withLocalReferences } from '../studio-refs';
import { translate } from '@/i18n';
import { isEmptyBackgroundTurn, opensUnprompted } from '@/lib/unprompted';
import { baseName, titleFile } from '@/lib/step-file';
import { browserAction, browserFailure, type BrowserAction, type BrowserFailure } from '@/lib/browser-step';
import { reduceTranscript, type TranscriptItem, type TranscriptPlanEntry } from '@/lib/agent-transcript';
import {
  desktopBridge,
  type LocalAgentAnswer,
  type LiveInput,
  type LocalAgentEvent,
  type LocalAgentFailure,
  type LocalAgentId,
  type LocalAgentRunningTurn,
  type LocalAgentTurnMeta,
  type LocalAgentQuestion,
  type LocalAgentSessionInfo,
  type PromptImage,
  type LocalStall,
} from '@/lib/desktop-bridge';

/** These turns exist only on this machine: anything that would ask the server about an id must recognize them and skip it. */
const LOCAL_TURN_PREFIX = 'local:';

export function makeLocalAgentTurnId(): string {
  return `${LOCAL_TURN_PREFIX}${Math.random().toString(36).slice(2, 12)}`;
}

export function isLocalAgentTurnId(id: string): boolean {
  return id.startsWith(LOCAL_TURN_PREFIX);
}

export interface LocalActivity {
  act: AgentAct;
  external?: boolean;
  browserAction?: BrowserAction;
  query?: string;
  /** File name / command, see TranscriptItem.detail. */
  detail?: string;
}

/** The fields of a tool_call besides title and kind that tell which file it touches (as ACP sends them). */
export interface LocalToolExtra {
  locations?: unknown;
  content?: unknown;
}

const DETAIL_MAX = 60;

function clipDetail(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > DETAIL_MAX ? `${one.slice(0, DETAIL_MAX - 1)}…` : one;
}

/** The files this call touches: ACP's locations, and the path in diff content such as an edit's. */
function touchedFiles(extra: LocalToolExtra | undefined, rawInput: Record<string, unknown>): string[] {
  const out: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === 'string' && value && !out.includes(value)) out.push(value);
  };
  if (Array.isArray(extra?.locations)) for (const loc of extra.locations) add((loc as { path?: unknown })?.path);
  if (Array.isArray(extra?.content)) for (const c of extra.content) add((c as { path?: unknown })?.path);
  add(rawInput.path);
  add(rawInput.file_path);
  add(rawInput.filePath);
  return out;
}

function filesDetail(files: string[]): string | undefined {
  if (!files.length) return undefined;
  const first = baseName(files[0]!);
  return clipDetail(files.length > 1 ? `${first} +${files.length - 1}` : first);
}

/** The command it runs, without the `bash -lc '…'` wrapper. */
function commandActivity(title: string, rawInput: Record<string, unknown>): LocalActivity {
  const raw = rawInput.command;
  /* Codex sends argv: ["/bin/zsh", "-lc", "ls mg"]; the real command is the last entry */
  const argv = Array.isArray(raw) ? raw.map(String) : null;
  let command = argv
    ? (argv.length === 3 && /^-l?c$/.test(argv[1]!) ? argv[2]! : argv.join(' '))
    : typeof raw === 'string' ? raw : title;
  const shell = /^(?:\/\S+\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command.trim());
  if (shell) command = shell[2]!;
  command = command.replace(/^`+|`+$/g, '').trim();
  /* `cd "/Users/…/Projects/a film" && node x.mjs`: the first part only enters the project folder and is the
     same for every command, so a column of them is the same truncated path. Show what actually runs. */
  command = command.replace(/^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/, '').trim();
  /* Before the command is known, Claude Code's title is just "Terminal": it says nothing, so show nothing */
  const activity: LocalActivity = { act: 'command.run' };
  if (!command || (!argv && typeof raw !== 'string' && /^terminal$/i.test(command))) return activity;
  const browser = browserAction(command, argv);
  if (browser) return { ...activity, detail: 'openfilm browser', browserAction: browser };
  /* Tool arguments can contain a signed URL, a credential or text typed into a page.
     Show only the executable and, for the app's command, the subcommand. */
  const [program, action] = command.split(/\s+/, 2);
  const name = baseName(program!);
  if (!/^[\w.-]+$/.test(name)) return activity;
  return { ...activity, detail: clipDetail(name === 'openfilm' && action && /^[\w-]+$/.test(action) ? `${name} ${action}` : name) };
}

/** The words actually searched for in titles like "Search for 'x' in path" or "Web search: x". */
function searchedFor(title: string, rawInput: Record<string, unknown>): string | undefined {
  for (const key of ['query', 'pattern', 'q']) {
    const value = rawInput[key];
    if (typeof value === 'string' && value.trim()) return clipDetail(value);
  }
  const quoted = /'([^']+)'|"([^"]+)"|`([^`]+)`/.exec(title);
  const hit = quoted?.[1] ?? quoted?.[2] ?? quoted?.[3] ?? /:\s*(.+)$/.exec(title)?.[1];
  return hit ? clipDetail(hit) : undefined;
}

/**
 * The name of our own MCP tool in this call (`mcp__openfilm__look`); undefined for anyone else's tools.
 * Codex reports the title `mcp.openfilm.check` with kind execute and the input wrapped in
 * rawInput.arguments (next to server / tool); Claude Code reports the title `mcp__openfilm__look`.
 */
export function ourToolName(title: string | undefined, rawInput: unknown): string | undefined {
  const input = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as { server?: unknown; tool?: unknown };
  if (input.server === 'openfilm' && typeof input.tool === 'string') return `mcp__openfilm__${input.tool}`;
  const ours = /^(?:mcp__|mcp\.)?openfilm(?:__|\.|:|\/)(.+)$/i.exec((title ?? '').trim());
  return ours ? `mcp__openfilm__${ours[1]!.trim()}` : undefined;
}

/**
 * One tool call → its act row in the chat panel, or null (not drawn).
 *
 * Our own MCP tools go through the same projection as on the server (publicActivity): titles such as
 * `mcp__openfilm__look` or `openfilm.look` give the tool name once the prefix is stripped.
 *
 * The agent's own tools (read, search, edit files, run commands) are drawn by ACP kind as files.* /
 * command.run, with the file name or the command. This is the user's own agent working in the user's own
 * folder; hiding these would leave two minutes of reading files with no rows, which looks stuck.
 */
export function localToolActivity(
  title: string | undefined,
  kind: string | undefined,
  rawInput: unknown,
  extra?: LocalToolExtra,
): LocalActivity | null {
  const name = (title ?? '').trim();
  /* Internal steps such as MCP startup (`…__startup`) are not drawn */
  if (/__startup$/.test(name)) return null;
  /* How Codex reports an MCP call: title `mcp.openfilm.check`, kind execute, the real input wrapped in
     rawInput.arguments (next to server / tool). Recognize that first. */
  const input = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown> & { server?: unknown; tool?: unknown; arguments?: unknown };
  const tool = ourToolName(name, rawInput);
  if (tool) return publicActivity(tool, input.arguments ?? (input.server === 'openfilm' ? {} : rawInput)) ?? null;
  /* A connector's arguments and output can include account data. Only its lifecycle belongs in the chat. */
  if (typeof input.server === 'string' || /^mcp[._]/i.test(name)) return { act: 'command.run', external: true };
  const files = touchedFiles(extra, input);
  const detail = (value: string | undefined) => (value ? { detail: value } : {});
  switch (kind) {
    case 'read': {
      /* Codex viewing an image (View Image …) is a read too. No path given, its title may be one */
      const titled = titleFile(name);
      return { act: 'files.read', ...detail(filesDetail(files) ?? (titled ? clipDetail(titled) : undefined)) };
    }
    case 'search':
      if (/^web search/i.test(name)) return { act: 'research.search', ...(searchedFor(name, input) ? { query: searchedFor(name, input)! } : {}) };
      return { act: 'files.search', ...detail(searchedFor(name, input)) };
    case 'edit':
    case 'delete':
    case 'move':
      return { act: 'files.edit', ...detail(filesDetail(files)) };
    case 'execute':
      return commandActivity(name, input);
    case 'fetch':
      return /search/i.test(name)
        ? { act: 'research.search', ...(searchedFor(name, input) ? { query: searchedFor(name, input)! } : {}) }
        : { act: 'research.read' };
    /* Compacting context, reviewing approvals and the like: its own housekeeping, not work */
    case 'think':
      return null;
    default:
      if (/^image generation$/i.test(name)) return { act: 'asset.genImage' };
      return { act: 'working' };
  }
}

/** The text of a tool result: ACP content blocks, else rawOutput (MCP's `{ content: [{ type: 'text' }] }` or a string). */
function toolResultText(content: unknown, rawOutput: unknown): string | undefined {
  const texts = (blocks: unknown): string[] => (Array.isArray(blocks) ? blocks : []).flatMap((block) => {
    const b = block as { type?: unknown; text?: unknown; content?: { type?: unknown; text?: unknown } };
    if (b?.type === 'text' && typeof b.text === 'string') return [b.text];
    if (b?.type === 'content' && b.content?.type === 'text' && typeof b.content.text === 'string') return [b.content.text];
    return [];
  });
  const fromContent = texts(content);
  if (fromContent.length) return fromContent.join('\n');
  if (typeof rawOutput === 'string') return rawOutput;
  const fromRaw = texts((rawOutput as { content?: unknown } | null)?.content);
  return fromRaw.length ? fromRaw.join('\n') : undefined;
}

/** These only look and never change the film, so the picture need not be re-evaluated after them. */
const LOOK_ONLY = new Set<AgentAct>(['files.read', 'files.search', 'research.search', 'research.read', 'film.review', 'film.frames', 'film.hear', 'film.check']);

type AcpUpdate = Extract<LocalAgentEvent, { kind: 'update' }>['update'];

/** Pi sends text blocks, Codex sends formatted output, and some adapters stream terminal data before the status. */
function browserResult(update: AcpUpdate): string {
  const raw = update.rawOutput as Record<string, unknown> | undefined;
  const meta = update._meta as { terminal_output?: { data?: unknown }; terminal_output_delta?: { data?: unknown } } | undefined;
  return [toolResultText(update.content, Array.isArray(raw) ? { content: raw } : raw), raw?.formatted_output, raw?.stdout, raw?.stderr, raw?.output,
    meta?.terminal_output?.data, meta?.terminal_output_delta?.data]
    .filter((s): s is string => typeof s === 'string').join('\n').slice(-16384);
}

function messagePhase(update: AcpUpdate): TranscriptItem['phase'] {
  type Phase = { phase?: unknown };
  const meta = update._meta as { openfilm?: Phase; codex?: Phase; jetbrains?: { air?: Phase } } | undefined;
  const phase = meta?.openfilm?.phase ?? meta?.codex?.phase ?? meta?.jetbrains?.air?.phase;
  return phase === 'commentary' || phase === 'final_answer' ? phase : undefined;
}

/** Counts have to come from the tool. Never infer progress from output, timing, or a percentage in prose. */
function toolProgress(update: AcpUpdate): number | undefined {
  const meta = update._meta as { openfilm?: { progress?: { progress?: number; total?: number } } } | undefined;
  const { progress, total } = meta?.openfilm?.progress ?? {};
  if (typeof progress === 'number' && typeof total === 'number' && Number.isFinite(total)
    && total > 0 && progress >= 0 && progress <= total) return progress / total;
}

/** This turn's transcript as an external store. */
export interface LocalTranscriptStore {
  get(): TranscriptItem[];
  subscribe(fn: () => void): () => void;
}

export interface LocalRunState {
  /** The desktop can queue a follow-up even when the agent cannot take a correction mid-reply. */
  liveInput?: false | { prefs: Record<string, unknown>; steer: boolean };
  preparingInput?: boolean;
  thinking: boolean;
  /** Goes up by one after each tool call: the film may have changed, so the picture should be re-evaluated. */
  revision: number;
  /** The question it asked the user (Claude Code's AskUserQuestion, Codex's request_user_input), waiting for an answer, or null. */
  question: { requestId: string; callId: string; questions: LocalAgentQuestion[]; closed?: boolean } | null;
  error: string | null;
  /** live timeout state: drawn as one compact status row in place of StatusLine (not the big Notice card) */
  stall: LocalStall | null;
  /** the service the app's own agent runs on had no balance left for this turn (lib/balance); then `error` is null */
  balance: Balance | null;
}

type Listener = () => void;

/** One local agent turn: the transcript and some state, both external stores, so only subscribers re-render. */
export class LocalAgentTurn {
  items: TranscriptItem[] = [];
  state: LocalRunState = { thinking: false, revision: 0, question: null, error: null, balance: null, stall: null };
  private listeners = new Set<Listener>();
  private part = 0;
  /* ACP sends deltas. Give the shared reducer whole snapshots so even a repeated space survives. */
  private paragraph?: { id?: string; phase?: TranscriptItem['phase']; text: string };
  interrupted = false;
  /** The UI also settles refusals and truncated replies as ready. Only end_turn permits another prompt. */
  stopReason?: string;

  constructor(readonly turnId: string, readonly agent: LocalAgentId, readonly turnNo: number, saved: TranscriptItem[] = []) {
    this.items = saved;
    for (const item of saved) {
      const part = /^text:\d+:(\d+)$/.exec(item.id);
      if (part) this.part = Math.max(this.part, Number(part[1]) + 1);
      const thought = /^thought:\d+:(\d+)$/.exec(item.id);
      if (thought) this.thoughtNo = Math.max(this.thoughtNo, Number(thought[1]));
    }
    this.recoveryPrefix = saved.length ? `resume-${saved.length}:` : '';
  }

  private readonly recoveryPrefix: string;

  readonly store: LocalTranscriptStore = {
    get: () => this.items,
    subscribe: (fn) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; },
  };

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  patch(next: Partial<LocalRunState>): void {
    this.state = { ...this.state, ...next };
    this.emit();
  }

  /** The active model and effort stay fixed for the lifetime of a prompt, including across reloads. */
  enableInput(info?: LocalAgentSessionInfo): void {
    // Steering alone can pre-empt the reply or start a detached prompt if the agent just finished.
    this.patch({ liveInput: info && desktopBridge()?.localAgents?.steer
      ? { prefs: keptPrefs(info.configOptions ?? [], {}), steer: Boolean(info.steering && info.followUp) } : false });
  }

  /** When its last update arrived (see drain). */
  lastEventAt = Date.now();

  /** The model that answered, when its session names none (GitHub Copilot's, from its record): for the footer. */
  model: string | null = null;

  private closeText(phase = this.paragraph?.phase): void {
    if (!this.paragraph) return;
    this.patchItem(`text:${this.turnNo}:${this.part}`, { pending: false, ...(phase ? { phase } : {}) });
    this.paragraph = undefined;
    this.part += 1;
  }

  /** Commit context changes only on delivery, even if the RPC returns later. */
  readonly onDelivery = new Map<string, () => void>();
  /** Drafts stay off the saved transcript. Only undelivered follow-ups can be edited again. */
  readonly queuedDrafts = new Map<string, unknown>();

  recalled(id: string): void {
    if (!this.queuedDrafts.delete(id)) return;
    this.onDelivery.delete(id);
    this.items = this.items.filter(item => item.id !== `input:${id}`);
    this.emit();
  }

  /** How a message written while this ran stands: null when it has no row here yet. */
  inputStateOf(id: string): 'steer' | 'followUp' | 'unsent' | 'unknown' | 'sent' | null {
    const row = this.items.find((item) => item.id === `input:${id}`);
    return row ? row.inputState ?? 'sent' : null;
  }

  /** Pending inputs can arrive ahead of the rest of an answer. Delivery is the conversation boundary. */
  input(id: string, text: string, inputState?: TranscriptItem['inputState'], draft?: unknown): void {
    const rowId = `input:${id}`;
    const existing = this.items.find((item) => item.id === rowId);
    if (existing && (!existing.inputState || existing.inputState === inputState)) return;
    if (inputState === 'followUp') this.queuedDrafts.set(id, draft);
    else this.queuedDrafts.delete(id);
    if (!inputState) this.onDelivery.get(id)?.();
    if (!inputState || inputState === 'unsent') this.onDelivery.delete(id);
    if (existing && inputState) this.patchItem(rowId, { inputState });
    else {
      if (!inputState) { this.closeText(); this.closeThought(); }
      const before = existing ? this.items.filter((item) => item !== existing) : this.items;
      this.items = [...before, { id: rowId, kind: 'input', text: existing?.text ?? text, turnNo: this.turnNo, pending: false, inputState }];
    }
    this.emit();
  }

  apply(update: AcpUpdate): void {
    this.lastEventAt = Date.now();
    const kind = update.sessionUpdate;
    if (this.recoveryPrefix && (kind === 'tool_call' || kind === 'tool_call_update') && update.toolCallId != null) {
      update = { ...update, toolCallId: this.recoveryPrefix + String(update.toolCallId) };
    }
    const closedThought = kind !== 'agent_thought_chunk' && this.closeThought();
    let revision = this.state.revision;
    switch (kind) {
      case 'agent_thought_chunk': this.closeText(); this.think(update); return;
      case 'plan': this.closeText(); this.plan(update); return;
      case 'notice': this.closeText(); this.agentNotice(update); return;
      case 'agent_message_chunk': this.message(update); break;
      case 'tool_call':
      case 'tool_call_update':
        if (this.tool(update)) revision += 1;
        break;
      default: if (closedThought) this.emit(); return;
    }
    /* the state is a new object only when it changed: the chat around the turn re-renders on it, the words do not */
    if (this.state.revision !== revision) this.state = { ...this.state, revision };
    this.emit();
  }

  private message(update: AcpUpdate): void {
    const id = typeof update.messageId === 'string' ? update.messageId : undefined;
    const phase = messagePhase(update);
    const content = update.content as { type?: string; text?: string } | undefined;
    if (content?.type !== 'text' || typeof content.text !== 'string') return;
    const current = this.paragraph;
    const changedId = current?.id && id && current.id !== id;
    /* Pi knows whether it called tools only when the message ends. Its closing chunk carries no text. */
    if (!content.text) {
      if (current && !changedId && (phase || id)) this.closeText(phase);
      return;
    }
    if (changedId || (phase && current?.phase && current.phase !== phase)) this.closeText();
    const setPhase = phase && !this.paragraph?.phase;
    this.paragraph ??= { text: '' };
    this.paragraph.id ??= id;
    this.paragraph.phase ??= phase;
    this.paragraph.text += content.text;
    const partId = `${this.turnNo}:${this.part}`;
    this.items = reduceTranscript(this.items, { type: 'agent-text', turnNo: this.turnNo, partId, text: this.paragraph.text });
    if (setPhase) this.patchItem(`text:${partId}`, { phase });
  }

  /** Each call's first title, kind and input: later updates often carry only the fields that changed. */
  private calls = new Map<string, { title?: string; kind?: string; rawInput?: unknown; tool?: string; browserAction?: BrowserAction; failure?: BrowserFailure }>();
  private thoughtNo = 0;
  private openThought: string | null = null;

  private patchItem(id: string, patch: Partial<TranscriptItem>): void {
    const at = this.items.findIndex((item) => item.id === id);
    if (at < 0) return;
    const next = [...this.items];
    next[at] = { ...next[at]!, ...patch };
    this.items = next;
  }

  /** It is thinking: one stretch of thought is one row ("Thought for 6s"); anything in between starts a new one. */
  private think(update: AcpUpdate): void {
    const content = (update as { content?: { type?: string; text?: string } }).content;
    const text = content?.type === 'text' ? content.text ?? '' : '';
    if (!this.openThought) {
      this.thoughtNo += 1;
      this.openThought = `thought:${this.turnNo}:${this.thoughtNo}`;
      this.items = [...this.items, { id: this.openThought, kind: 'thought', text, turnNo: this.turnNo, pending: true, startedAt: Date.now() }];
    } else if (text) {
      const prev = this.items.find((item) => item.id === this.openThought);
      this.patchItem(this.openThought, { text: (prev?.text ?? '') + text });
    }
    if (!this.state.thinking) this.state = { ...this.state, thinking: true };
    this.emit();
  }

  private closeThought(): boolean {
    if (!this.openThought) return false;
    this.patchItem(this.openThought, { pending: false, endedAt: Date.now() });
    this.openThought = null;
    this.state = { ...this.state, thinking: false };
    return true;
  }

  /** A plan always arrives whole: one per turn, replaced in place where it first appeared. */
  private plan(update: AcpUpdate): void {
    const raw = (update as { entries?: Array<{ content?: unknown; status?: unknown }> }).entries ?? [];
    const plan: TranscriptPlanEntry[] = raw
      .filter((entry) => typeof entry.content === 'string' && entry.content.trim())
      .map((entry) => ({
        content: String(entry.content).trim(),
        status: entry.status === 'completed' || entry.status === 'in_progress' ? entry.status : 'pending',
      }));
    const id = `plan:${this.turnNo}:${this.recoveryPrefix}`;
    if (this.items.some((item) => item.id === id)) this.patchItem(id, { plan });
    else if (plan.length) this.items = [...this.items, { id, kind: 'plan', plan, turnNo: this.turnNo, pending: false, startedAt: Date.now() }];
    this.emit();
  }

  /**
   * A note from the agent itself (ACP `notice`: Codex's warnings, its context compaction), in its own words. It
   * is not part of the reply, so it gets its own row.
   */
  private agentNotice(update: AcpUpdate): void {
    const { title, description, _meta } = update as {
      title?: unknown; description?: unknown; _meta?: { openfilm?: { noticeKey?: unknown } };
    };
    const noticeKey = _meta?.openfilm?.noticeKey;
    if (noticeKey === 'composer.modelTimeoutRetry' || noticeKey === 'composer.modelConnectionRetry') {
      this.notice(noticeKey);
      return;
    }
    const text = [title, description]
      .filter((s): s is string => typeof s === 'string' && s.trim() !== '')
      .map((s) => s.trim())
      .join(' — ');
    if (text) {
      this.noticeNo += 1;
      this.items = [...this.items, { id: `notice:${this.turnNo}:agent:${this.noticeNo}`, kind: 'notice', text, turnNo: this.turnNo, pending: false, startedAt: Date.now() }];
    }
    this.emit();
  }

  private noticeNo = 0;

  /** Calls can arrive whole or in parts. Keep one row per id and settle only from a terminal status.
   * Returns whether the workspace may have changed. */
  private tool(update: AcpUpdate): boolean {
    if (update.toolCallId == null) return false;
    const callId = String(update.toolCallId);
    const id = `act:${callId}`;
    const item = this.items.find((entry) => entry.id === id);
    if (item?.outcome) return false;
    const first = this.calls.get(callId);
    const title = typeof update.title === 'string' ? update.title : first?.title;
    const kind = typeof update.kind === 'string' ? update.kind : first?.kind;
    const rawInput = update.rawInput ?? first?.rawInput;
    const tool = ourToolName(title, rawInput) ?? first?.tool;
    const activity = localToolActivity(title, kind, rawInput, { locations: update.locations, content: update.content });
    const status = update.status;
    const settled = status === 'completed' || status === 'failed';
    const patch: Partial<TranscriptItem> = {};
    if (!item) {
      if (!activity && status !== 'failed') return false;
      this.closeText();
      const input = rawInput as { arguments?: unknown } | null;
      const ask = tool ? publicAsk(tool, input?.arguments ?? rawInput) : undefined;
      this.items = reduceTranscript(this.items, {
        type: 'agent-act', callId, turnNo: this.turnNo, act: activity?.act ?? 'working',
        ...(activity?.query ? { query: activity.query } : {}),
        ...(ask ? { ask: { question: ask.question, options: ask.options } } : {}),
      });
    }
    /* CodeBuddy reports each call first as `other` under the tool's name, and what it is once its input is whole. Without
       taking that up, every step of its stayed unnamed, and one that failed said only that a tool call did. */
    const named = item?.act === 'working' && !item.external && activity && !activity.external && activity.act !== 'working' ? activity : null;
    if (named) {
      patch.act = named.act;
      if (named.query) patch.query = named.query;
    }
    const browser = activity?.external || item?.external ? undefined : activity?.browserAction ?? first?.browserAction;
    const failure = browser && status !== 'completed' ? browserFailure(browser, browserResult(update)) ?? first?.failure : undefined;
    if (!settled) this.calls.set(callId, { title, kind, rawInput, tool, browserAction: browser, failure });
    if (activity?.external && !item?.external) {
      patch.external = true;
      patch.detail = patch.query = undefined;
    } else if (!item?.external && activity?.detail && activity.detail !== item?.detail && (!item || named || item.act === activity.act)) {
      patch.detail = activity.detail;
    }
    if (item?.ask && !item.ask.status && status === 'completed') {
      const outcome = askOutcome(toolResultText(update.content, update.rawOutput));
      if (outcome) patch.ask = { ...item.ask, ...outcome };
    }
    const progress = toolProgress(update);
    if (progress != null && progress !== item?.progress) patch.progress = progress;
    if (settled) {
      this.calls.delete(callId);
      const asset = tool && status === 'completed' ? publicActivityResult(tool, toolResultText(update.content, update.rawOutput)) : null;
      this.items = reduceTranscript(this.items, { type: 'agent-act-done', callId, ...(asset ? { asset } : {}) });
      patch.outcome = status;
      if (browser && status === 'failed') {
        patch.browserFailure = failure ?? { action: browser, reason: 'unknown' };
        patch.detail = undefined;
      }
    }
    if (Object.keys(patch).length) this.patchItem(id, patch);
    return settled && !LOOK_ONLY.has(patch.act ?? item?.act ?? activity?.act ?? 'working');
  }

  /**
   * A note the platform leaves in this turn (`noticeKey` is an i18n key), such as an attachment that could
   * not be put in the project folder. One per key.
   */
  notice(noticeKey: string, detail?: string): void {
    const id = `notice:${this.turnNo}:${this.recoveryPrefix}${noticeKey}`;
    if (this.items.some((item) => item.id === id)) return;
    this.items = [...this.items, { id, kind: 'notice', noticeKey, detail, turnNo: this.turnNo, pending: false, startedAt: Date.now() }];
    this.emit();
  }

  /** Ends the turn: finalizes any text and acts still open. */
  seal(queued: 'unsent' | 'unknown' = 'unsent', stall?: LocalStall): void {
    this.closeText();
    this.closeThought();
    this.calls.clear();
    this.onDelivery.clear();
    this.queuedDrafts.clear();
    this.items = restingItems(this.items, queued);
    /* A cancellation request can race a normal answer. Only a confirmed timeout leaves the row. */
    const finalStall = stall && !this.interrupted
      ? { ...stall, phase: 'stopped' as const, manualStopped: this.state.stall?.manualStopped }
      : null;
    this.state = { ...this.state, thinking: false, question: null, stall: finalStall };
    this.emit();
  }

  interrupt(): void {
    if (this.interrupted) return;
    this.interrupted = true;
    this.seal();
  }

  /**
   * It asked the user a question: the tool call's row becomes the question row (no new row), and the card
   * shows above the composer. With no matching tool call (the adapter did not report it first), a row is
   * made here and closed here once answered.
   */
  ask(requestId: string, toolCallId: string | null, questions: LocalAgentQuestion[]): void {
    const first = questions[0];
    if (!first) return;
    const ask = { question: first.question, options: first.options };
    if (toolCallId != null) toolCallId = this.recoveryPrefix + toolCallId;
    const existing = toolCallId != null && this.items.some((item) => item.id === `act:${toolCallId}`);
    const callId = existing ? toolCallId! : `ask:${requestId}`;
    this.closeText();
    this.closeThought();
    this.items = reduceTranscript(this.items, { type: 'agent-act', callId, turnNo: this.turnNo, act: 'chat.ask', ask });
    this.synthetic = existing ? this.synthetic : new Set(this.synthetic).add(callId);
    this.state = { ...this.state, thinking: false, question: { requestId, callId, questions } };
    this.emit();
  }

  /** Answered (or skipped): the row records the answer. */
  answered(callId: string, answer: string | null): void {
    const id = `act:${callId}`;
    const item = this.items.find((entry) => entry.id === id);
    if (item?.ask) {
      this.patchItem(id, { ask: { ...item.ask, ...(answer ? { answer: answer.slice(0, AGENT_ASK_ANSWER_MAX), status: 'answered' as const } : { status: 'skipped' as const }) } });
    }
    if (this.synthetic.has(callId)) this.items = reduceTranscript(this.items, { type: 'agent-act-done', callId });
    this.state = { ...this.state, question: null };
    this.emit();
  }

  /** The card's x: closes the card here only, so the agent stays waiting for a reply from the person. */
  closeQuestion(): void {
    const q = this.state.question;
    if (!q || q.closed) return;
    const id = `act:${q.callId}`;
    const item = this.items.find((entry) => entry.id === id);
    if (item?.ask) this.patchItem(id, { ask: { ...item.ask, status: 'closed' as const } });
    this.items = reduceTranscript(this.items, { type: 'agent-act-done', callId: q.callId });
    this.state = { ...this.state, question: { ...q, closed: true } };
    this.emit();
  }

  resumeQuestion(): void {
    const q = this.state.question;
    if (!q?.closed) return;
    const id = `act:${q.callId}`;
    const item = this.items.find((entry) => entry.id === id);
    if (item?.ask) this.patchItem(id, { pending: true, endedAt: undefined, ask: { ...item.ask, status: undefined } });
    this.state = { ...this.state, question: { ...q, closed: false } };
    this.emit();
  }

  /** Question rows made here (no tool call will close them). */
  private synthetic = new Set<string>();
}

/** The ACP session of one conversation + one agent (`key` is the shell's). Reused across turns. */
interface LiveSession {
  key: string;
  agent: LocalAgentId;
  cwd: string;
  info: LocalAgentSessionInfo;
  onOptions?: (options: LocalAgentSessionInfo['configOptions']) => void;
  /** the project and the conversation it is the session of */
  projectId: string;
  conversation: string;
  /** no message has left in it yet: the page is told of it with the first one that does */
  unused?: boolean;
  /** it took the place of one that could not be taken up again: the message that opens it says what was said so far */
  replaces?: boolean;
}

const sessions = new Map<string, LiveSession>();

/**
 * Forget this agent's sessions here (the shell closes its side): the next turn starts a new one, signed
 * in as whatever account it is on now — not the one a session opened earlier was holding.
 */
export function forgetLocalAgentSessions(agent: LocalAgentId): void {
  for (const [k, s] of sessions) if (s.agent === agent) sessions.delete(k);
}

/* ── the agent working with nobody having written: a background task of its own that ended after its turn (a
   command it ran in the background, a subagent), which it takes up by itself, as in its own chat. Its work is shown
   as a turn of its own in its conversation (`onUnpromptedTurn`, from the page showing the project), which ends with
   the agent's own result for it (a usage_update saying where it came from) or after UNPROMPTED_QUIET_MS of quiet,
   as soon as the person writes, and at once when they stop it. ── */

/** What a turn the agent started by itself needs from the page: the turn to fill, the page's way to settle it
    ('cancelled': the person stopped it), and what the turn's log keeps of it (its conversation), so the log can make
    it again (recoverLoggedTurns). */
export interface UnpromptedTurn { turn: LocalAgentTurn; done: (outcome?: 'cancelled') => void; meta?: LocalAgentTurnMeta }
type UnpromptedHandler = (where: { projectId: string; conversation: string; agent: LocalAgentId }) => UnpromptedTurn | null;

const UNPROMPTED_QUIET_MS = 30_000;
/** words of a turn just ended can come a moment after it: not a turn of the agent's own until this long after */
const AFTER_TURN_MS = 2000;
const turnEndedAt = new Map<string, number>();
const unpromptedHandlers = new Set<UnpromptedHandler>();
const unprompted = new Map<string, UnpromptedTurn & { timer: ReturnType<typeof setTimeout> }>();

/** The page showing a project opens the turns the agent starts by itself in it. Returns a way to stop. */
export function onUnpromptedTurn(handler: UnpromptedHandler): () => void {
  unpromptedHandlers.add(handler);
  return () => { unpromptedHandlers.delete(handler); };
}

function openUnprompted(key: string): LocalAgentTurn | null {
  const session = [...sessions.values()].find((s) => s.key === key);
  if (!session || Date.now() - (turnEndedAt.get(key) ?? 0) < AFTER_TURN_MS) return null;
  let opened: UnpromptedTurn | null = null;
  for (const handler of unpromptedHandlers) {
    opened = handler({ projectId: session.projectId, conversation: session.conversation, agent: session.agent });
    if (opened) break;
  }
  if (!opened) return null;
  turns.set(opened.turn.turnId, opened.turn);
  turnByKey.set(key, opened.turn);
  unprompted.set(key, { ...opened, timer: setTimeout(() => endUnprompted(key), UNPROMPTED_QUIET_MS) });
  void desktopBridge()?.localAgents?.adopt?.(key, opened.turn.turnId, opened.meta);
  return opened.turn;
}

function stillUnprompted(key: string): void {
  const open = unprompted.get(key);
  if (!open) return;
  clearTimeout(open.timer);
  open.timer = setTimeout(() => endUnprompted(key), UNPROMPTED_QUIET_MS);
}

function endUnprompted(key: string, outcome?: 'cancelled'): void {
  const open = unprompted.get(key);
  if (!open) return;
  unprompted.delete(key);
  clearTimeout(open.timer);
  open.turn.seal();
  if (turnByKey.get(key) === open.turn) turnByKey.delete(key);
  turnEndedAt.set(key, Date.now());
  if (current === open.turn) current = null;
  void desktopBridge()?.localAgents?.adopt?.(key, null);
  open.done(outcome);
}

/** Whether this turn is one the agent started by itself (it has no run of the page's to wait on). */
export function isUnpromptedTurn(turnId: string): boolean {
  return [...unprompted.values()].some((open) => open.turn.turnId === turnId);
}

const turns = new Map<string, LocalAgentTurn>();
let current: LocalAgentTurn | null = null;
let unlisten: (() => void) | null = null;
const turnByKey = new Map<string, LocalAgentTurn>();

/** One event from the shell into its turn (live, or replayed after a reload). */
function dispatch(turn: LocalAgentTurn, event: Record<string, unknown> & { kind: string }): void {
  if (event.kind === 'update') turn.apply(event.update as Parameters<LocalAgentTurn['apply']>[0]);
  else if (event.kind === 'input') {
    const input = event as Extract<LocalAgentEvent, { kind: 'input' }>;
    turn.input(input.id, input.text, input.state, input.draft);
  }
  else if (event.kind === 'input-recalled' && typeof event.id === 'string') turn.recalled(event.id);
  else if (event.kind === 'model-wait') {
    const wait = event.wait as Omit<LocalStall, 'phase'> | null;
    if (!turn.interrupted && (wait || turn.state.stall?.phase === 'waiting')) {
      turn.patch({ stall: wait ? { ...wait, phase: 'waiting' } : null });
    }
  }
  else if (event.kind === 'question') turn.ask(event.requestId as string, event.toolCallId as string | null, event.questions as LocalAgentQuestion[]);
  else if (event.kind === 'question-answer') {
    const q = turn.state.question;
    if (q && q.requestId === event.requestId) turn.answered(q.callId, answerText(q.questions, event.answers as Record<string, LocalAgentAnswer> | null));
  }
}

function recordStop(turn: LocalAgentTurn, stopReason: string | undefined): void {
  turn.stopReason = stopReason;
  if (stopReason === 'max_tokens') turn.notice('agent.answerCut');
}

/** Recovered turns (see recoverLocalAgentTurns) wait on the shell's `done` for their key. */
const doneWaiters = new Map<string, (result: { ok: true; stopReason: string } | LocalAgentFailure) => void>();
/** What to do when the agent first responds or works (runLocalAgentTurn's `onStarted`). */
const startedHooks = new Map<LocalAgentTurn, () => void>();
const started = (turn: LocalAgentTurn) => { const hook = startedHooks.get(turn); startedHooks.delete(turn); hook?.(); };

function listen(): void {
  if (unlisten) return;
  const bridge = desktopBridge()?.localAgents;
  if (!bridge) return;
  unlisten = bridge.onEvent((event) => {
    if (event.kind === 'update' && event.update.sessionUpdate === 'config_option_update' && Array.isArray(event.update.configOptions)) {
      const session = [...sessions.values()].find((s) => s.key === event.key);
      if (session) {
        session.info.configOptions = event.update.configOptions as LocalAgentSessionInfo['configOptions'];
        session.onOptions?.(session.info.configOptions);
      }
      return;
    }
    if (event.kind === 'update' && event.update.sessionUpdate === 'usage_update') {
      const { _meta } = event.update as { _meta?: Record<string, unknown> };
      /* the agent's result for work it took up by itself (Claude Code says where it came from): that turn is done */
      const origin = _meta?.['_claude/origin'] as { kind?: unknown } | undefined;
      if (origin && origin.kind !== 'human' && unprompted.has(event.key)) endUnprompted(event.key);
      return;
    }
    const turn = turnByKey.get(event.key);
    if (event.kind === 'model-wait') {
      if (turn) dispatch(turn, event);
      return;
    }
    if (event.kind === 'stalled') {
      if (turn && !turn.interrupted) turn.patch({ stall: { phase: 'stopping', step: event.step, waitedMs: event.waitedMs, timeoutMs: event.timeoutMs, agentLabel: event.agentLabel } });
      return;
    }
    if (event.kind === 'done') {
      if (event.sessionClosed) for (const [id, session] of sessions) if (session.key === event.key) sessions.delete(id);
      const waiter = doneWaiters.get(event.key);
      if (waiter) {
        doneWaiters.delete(event.key);
        waiter(event.ok ? { ok: true, stopReason: event.stopReason ?? 'unknown' } : event);
      }
      return;
    }
    if (event.kind === 'exit') {
      endUnprompted(event.key);
      for (const [k, s] of sessions) if (s.key === event.key) sessions.delete(k);
      if (turn && !turn.interrupted && !turn.state.error && (!turn.state.stall || turn.state.stall.phase === 'waiting')) {
        turn.seal('unknown');
        turn.patch({ error: 'The agent stopped unexpectedly.' });
      }
      const waiter = doneWaiters.get(event.key);
      if (waiter) { doneWaiters.delete(event.key); waiter({ ok: false, error: 'The agent stopped unexpectedly.' }); }
      return;
    }
    if (turn?.interrupted) {
      if (event.kind === 'input' && !event.state) turn.input(event.id, event.text);
      else if (event.kind === 'question') void bridge.answerQuestion?.(event.key, event.requestId, null);
      return;
    }
    if (turn && unprompted.has(event.key)) stillUnprompted(event.key);
    /* working with nobody having written: a background task of its own came back */
    const taken = turn ?? (event.kind === 'update' && opensUnprompted(event.update) ? openUnprompted(event.key) : null);
    if (taken && !turn) { dispatch(taken, event as Record<string, unknown> & { kind: string }); return; }
    if (!turn) {
      /* The turn has ended or belongs to another window: dismiss a question left with no listener,
         unless it is a turn still running from before this page reloaded (the shell still holds it): then
         the question goes back into the conversation for the person to answer */
      if (event.kind === 'question') void denyUnlessHeld(event);
      return;
    }
    /* Match agents.mjs SPOKE for updates. Session metadata alone does not mean the prompt was accepted. */
    if (event.kind !== 'update' || opensUnprompted(event.update) || event.update.sessionUpdate === 'tool_call_update') started(turn);
    dispatch(turn, event as Record<string, unknown> & { kind: string });
  });
}

async function denyUnlessHeld(event: Extract<LocalAgentEvent, { kind: 'question' }>): Promise<void> {
  const bridge = desktopBridge()?.localAgents;
  if (!bridge) return;
  const held = await bridge.running?.().then((list) => list.some((r) => r.key === event.key && !r.done), () => false);
  if (held) return;
  void bridge.answerQuestion?.(event.key, event.requestId, null);
}

export function localAgentTurn(turnId: string): LocalAgentTurn | null {
  return turns.get(turnId) ?? null;
}

/** Opens a turn: registered first, so the project page can subscribe the moment it shows the turn. */
export function createLocalAgentTurn(turnId: string, agent: LocalAgentId, turnNo = 0, saved?: TranscriptItem[]): LocalAgentTurn {
  const turn = new LocalAgentTurn(turnId, agent, turnNo, saved);
  turns.set(turnId, turn);
  return turn;
}

const IDLE: LocalRunState = { thinking: false, revision: 0, question: null, error: null, balance: null, stall: null };
const NOOP_SUB = () => () => {};

/**
 * The project page subscribes to the turn: the transcript store (same shape as the server's stream) and
 * some state. Null for a turn that is not local; the caller then uses the server's progress stream.
 */
export function useLocalAgentTurn(turnId: string | null): { turn: LocalAgentTurn; state: LocalRunState } | null {
  const turn = turnId && isLocalAgentTurnId(turnId) ? localAgentTurn(turnId) : null;
  const state = React.useSyncExternalStore(
    turn ? turn.store.subscribe : NOOP_SUB,
    () => (turn ? turn.state : IDLE),
    () => IDLE,
  );
  return turn ? { turn, state } : null;
}

/**
 * Runs a turn. The first time in a conversation it opens a session (starts the adapter, handshakes), going
 * on with the agent's own one when `resume` names it; after that the same conversation reuses it.
 */
export async function runLocalAgentTurn({
  projectId,
  conversation,
  resume = null,
  retryHandoff,
  renewForSources = false,
  localSources,
  agent,
  cwd,
  text,
  turn,
  options = {},
  onSessionInfo,
  onOptions,
  onStarted,
  restoreSkills,
  onDispatch,
  meta,
  images,
  isStopped,
}: {
  projectId: string;
  /** the chat's conversation: each has its own session of the agent's */
  conversation: string;
  /** the agent's own id of this conversation, from a turn before (ProjectSessionItem.agentSessions) */
  resume?: string | null;
  /** A first text handoff rejected without progress. Only replay if the original session is gone. */
  retryHandoff?: () => Promise<string | undefined>;
  /** Refresh legacy Codex instructions, carrying recent history into the replacement session. */
  renewForSources?: boolean;
  localSources?: string;
  agent: LocalAgentId;
  cwd: string;
  text: string;
  turn: LocalAgentTurn;
  /** the pictures of the message's references, for an agent that takes pictures */
  images?: PromptImage[];
  isStopped?: () => boolean;
  /** Handed to the shell with the prompt: what a reloaded page needs to put this turn back. */
  meta?: LocalAgentTurnMeta;
  /** Options the user picked in the model menu (configId → value), set one by one once the session is open. */
  options?: Record<string, unknown>;
  /** Called as the first message of a session just opened leaves, before `onDispatch`. */
  onSessionInfo?: (info: LocalAgentSessionInfo) => void;
  onOptions?: (options: LocalAgentSessionInfo['configOptions']) => void;
  /** Called on the agent's first work or interaction, or a successful end without one. */
  onStarted?: () => void;
  /** Pages omitted because the saved session already knew them. */
  restoreSkills?: () => Promise<string>;
  onDispatch?: () => void;
}): Promise<{ stopReason: string; unsent?: boolean }> {
  const bridge = desktopBridge()?.localAgents;
  if (!bridge) throw new Error('This needs the OpenFilm Mac app.');
  listen();
  turns.set(turn.turnId, turn);
  current = turn;
  if (onStarted) startedHooks.set(turn, onStarted);

  const sessionKey = `${projectId}:${conversation}:${agent}`;
  let session = sessions.get(sessionKey);
  let pendingHandoff = false;
  if (!session || session.cwd !== cwd || renewForSources) {
    const started = await bridge.start(agent, cwd, renewForSources ? null : resume, meta);
    if (!started.ok) {
      throw Object.assign(new Error(started.error), { code: started.code, install: started.install });
    }
    if (renewForSources && session && session.key !== started.key) await bridge.close(session.key).catch(() => {});
    session = { key: started.key, agent, cwd, info: started.info, projectId, conversation, unused: true };
    sessions.set(sessionKey, session);
    /* its session of this conversation not taken up again: a new one, told what was said so far, and the person told */
    if (resume && (!started.info.resumed || started.info.sessionId !== resume)) {
      pendingHandoff = Boolean(meta?.recovery && !meta.handoff);
      if (!pendingHandoff) {
        session.replaces = true;
        turn.notice(renewForSources ? 'agent.localSourcesReady' : 'agent.sessionNotResumed');
      }
    }
  }
  if (session.replaces && !meta?.handoff) text = withConversationSoFar(loadLocalAgentTurns(projectId, conversation).filter((x) => x.turn.id !== turn.turnId), text);
  /* a turn the agent was working on by itself ends as the person writes */
  endUnprompted(session.key);
  turnByKey.set(session.key, turn);

  /* Picked options: set only when they differ from what the session holds, the model first (it decides which efforts
     there are), then the rest one after another. An agent may change other options when one is set (MiniMax Code
     resets its thinking effort when the model changes), so what it answers replaces what the session holds */
  const live = session;
  live.onOptions = onOptions;
  const key = session.key;
  let stall: LocalStall | undefined;
  try {
    if (isStopped?.()) return { stopReason: 'cancelled' };
    if (pendingHandoff && !retryHandoff) throw new Error(translate('composer.recoveryUnavailable'));
    const setOption = async ([configId, value]: [string, unknown]) => {
      const option = live.info.configOptions?.find((o) => o.id === configId);
      if (!option) return;
      const model = option.category === 'model';
      // Cursor can restore a different model when reusing a session. Reassert the selection and read its parameters.
      if (option.currentValue === value && !(agent === 'cursor' && model)) return;
      if (option.options?.length && !option.options.some((choice) => choice.value === value)) {
        if (model) throw new Error(translate('agent.modelGone').replace('{model}', () => String(value)));
        return;
      }
      const r = await bridge.setOption(live.key, configId, value);
      if (!r.ok) {
        throw new Error(translate('agent.settingFailed').replace('{setting}', () => option.name).replace('{value}', () => String(value))
          .replace('{error}', () => r.error ?? translate('agent.settingRejected')));
      }
      const answered = r.result?.configOptions;
      if (Array.isArray(answered) && answered.length) live.info.configOptions = answered;
      else option.currentValue = value;
    };
    const picked = Object.entries(options);
    const isModel = ([configId]: [string, unknown]) => live.info.configOptions?.find((o) => o.id === configId)?.category === 'model';
    for (const entry of picked.filter(isModel)) await setOption(entry);
    for (const entry of picked.filter((entry) => !isModel(entry))) await setOption(entry);
    onOptions?.(live.info.configOptions);
    if (isStopped?.()) return { stopReason: 'cancelled' };

    // Setting the model can block. Check after all options, before adopting or prompting the new session.
    if (pendingHandoff && meta) {
      const replay = await retryHandoff?.();
      if (isStopped?.()) return { stopReason: 'cancelled' };
      if (!replay || sessions.get(sessionKey) !== live) throw new Error(translate('composer.recoveryUnavailable'));
      text = replay;
      meta = { ...meta, handoff: true };
      turn.notice(renewForSources ? 'agent.localSourcesReady' : 'agent.sessionNotResumed');
      pendingHandoff = false;
    }
    /* where it is and how to work, the skills given and what changed since, the app tells it with the message (apps/desktop
       src/agent-context.mjs): the message goes as the person wrote it */
    if (live.replaces && restoreSkills) {
      text += await restoreSkills();
      if (isStopped?.() || sessions.get(sessionKey) !== live) return { stopReason: 'cancelled' };
    }
    if (live.unused) onSessionInfo?.(live.info);
    live.unused = live.replaces = false;
    onDispatch?.();
    const reply = bridge.prompt(key, withLocalReferences(text, localSources), meta, images?.length ? images : undefined);
    turn.enableInput(live.info);
    const r = await reply;
    /* The answer to the prompt can overtake its last updates (the closing words of its reply): stop
       listening only once they have stopped coming, or the saved reply ends mid-sentence. */
    if (!turn.interrupted) await drain(turn);
    if (r.sessionClosed && sessions.get(sessionKey)?.key === key) sessions.delete(sessionKey);
    if (!r.ok) {
      stall = r.stall;
      throw Object.assign(new Error(r.error), { code: r.code, stall, balance: r.balance, modelConnection: r.modelConnection });
    }
    if (!r.unsent) started(turn);
    turn.model = r.model ?? null;
    recordStop(turn, r.stopReason);
    return { stopReason: r.stopReason, unsent: r.unsent };
  } finally {
    startedHooks.delete(turn);
    turn.seal(undefined, stall);
    turnByKey.delete(key);
    turnEndedAt.set(key, Date.now());
    if (current === turn) current = null;
    if (pendingHandoff) {
      if (sessions.get(sessionKey) === live) sessions.delete(sessionKey);
      await bridge.close(key).catch(() => {});
    } else if (meta) void bridge.ack?.(key, meta.turnId);
  }
}

/**
 * A supplement is part of the same run. Its input event survives reloads, and cancellation,
 * file ownership and the eventual result all stay attached to the original turn.
 */
export async function steerLocalAgentTurn(input: LiveInput): Promise<string> {
  const bridge = desktopBridge()?.localAgents;
  const turn = turns.get(input.turnId);
  if (!bridge?.steer || !turn || turn.interrupted) return 'failed';
  const key = [...turnByKey].find(([, active]) => active === turn)?.[0];
  if (!key) return 'promptRequired';
  try {
    return (await bridge.steer(key, input)).outcome;
  } catch {
    // A dropped response can follow a successful enqueue. Never send it a second time.
    return 'unknown';
  }
}

export function latestQueuedInput(turn: LocalAgentTurn): { messageId: string; draft?: unknown } | undefined {
  const last = [...turn.queuedDrafts].at(-1);
  return last && { messageId: last[0], draft: last[1] };
}

/** Restore only after the live agent removed this exact message, never after a timeout or delivery. */
export async function recallLocalAgentInput(turn: LocalAgentTurn, messageId: string): Promise<boolean> {
  const bridge = desktopBridge()?.localAgents;
  if (!bridge?.recall || turn.interrupted || !turn.queuedDrafts.has(messageId)) return false;
  const key = [...turnByKey].find(([, active]) => active === turn)?.[0];
  if (!key) return false;
  try {
    if (!(await bridge.recall(key, turn.turnId, messageId)).ok) return false;
    turn.recalled(messageId);
    return true;
  } catch {
    return false;
  }
}

export interface RecoveredLocalTurn {
  key: string;
  meta: LocalAgentTurnMeta;
  turn: LocalAgentTurn;
  /** Settles when the agent finishes (at once when it already had). */
  finished: Promise<{ ok: true; stopReason: string } | LocalAgentFailure>;
  /** The shell may forget it: the page has saved it. */
  ack(): void;
}

const recovered = new Set<string>();

/**
 * The page was reloaded while a turn ran (the window, its session and the agent stayed): put it back.
 *
 * Its events so far are replayed into a fresh LocalAgentTurn, live ones keep coming on the same channel,
 * and `finished` settles on the shell's `done` — the caller finishes it exactly like a turn it started
 * (engine told the turn ended, transcript saved), so nothing it did is left unrecorded. Each turn once.
 */
export async function recoverLocalAgentTurns(projectId: string): Promise<RecoveredLocalTurn[]> {
  const bridge = desktopBridge()?.localAgents;
  if (!bridge?.running) return [];
  listen();
  let held: LocalAgentRunningTurn[];
  try { held = await bridge.running(); } catch { return []; }
  const out: RecoveredLocalTurn[] = [];
  for (const r of held) {
    const meta = r.stopping
      ? { ...r.meta, turn: { ...(r.meta.turn as Turn), status: 'cancelled', cancelReason: 'user' } }
      : r.meta;
    if (!meta?.turnId || meta.projectId !== projectId || recovered.has(meta.turnId) || turns.has(meta.turnId)) continue;
    recovered.add(meta.turnId);
    const saved = meta.recovery && chatTurns(projectId).find((entry) => entry.turn.id === meta.turnId);
    const previous = saved ? readableTranscript(saved.items).slice(0, meta.recoveryItems ?? 0) : undefined;
    const turn = new LocalAgentTurn(meta.turnId, r.agent, meta.turnNo ?? 0, previous);
    if (meta.resumedWith) turn.notice('composer.resumedWith', meta.resumedWith);
    turns.set(meta.turnId, turn);
    for (const event of r.events) dispatch(turn, event);
    if (r.stopping) turn.interrupt();
    const sessionKey = `${projectId}:${meta.sessionId}:${r.agent}`;
    if (r.info && !sessions.has(sessionKey)) {
      sessions.set(sessionKey, { key: r.key, agent: r.agent, cwd: r.cwd, projectId, conversation: meta.sessionId, info: r.info });
    }
    let finished: RecoveredLocalTurn['finished'];
    if (r.done) {
      if (r.done.ok) recordStop(turn, r.done.stopReason);
      turn.seal(undefined, r.done.ok ? undefined : r.done.stall);
      finished = Promise.resolve(r.done);
    } else {
      turnByKey.set(r.key, turn);
      turn.enableInput(r.info);
      current = turn;
      finished = new Promise<Awaited<RecoveredLocalTurn['finished']>>((resolve) => {
        doneWaiters.set(r.key, resolve);
        /* it may have finished between the listing and this line: its `done` went by unheard */
        void bridge.running?.().then((now) => {
          const done = now.find((x) => x.key === r.key && x.meta?.turnId === meta.turnId)?.done;
          if (done && doneWaiters.get(r.key) === resolve) { doneWaiters.delete(r.key); resolve(done); }
        }, () => {});
      }).then(async (result) => {
        if (!turn.interrupted) await drain(turn);
        if (result.ok) recordStop(turn, result.stopReason);
        turn.seal(undefined, result.ok ? undefined : result.stall);
        turnByKey.delete(r.key);
        if (current === turn) current = null;
        return result as Awaited<RecoveredLocalTurn['finished']>;
      });
    }
    out.push({ key: r.key, meta, turn, finished, ack: () => { void bridge.ack?.(r.key, meta.turnId); } });
  }
  return out;
}

/** Until no update has come for `quietMs` (at most `maxMs`). */
async function drain(turn: LocalAgentTurn, quietMs = 300, maxMs = 3000): Promise<void> {
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    const idle = Date.now() - turn.lastEventAt;
    if (idle >= quietMs) return;
    await new Promise((resolve) => setTimeout(resolve, quietMs - idle));
  }
}

export async function cancelLocalAgentTurn(turnId: string): Promise<void> {
  const bridge = desktopBridge()?.localAgents;
  const turn = turns.get(turnId);
  if (!turn) return;
  turn.interrupt();
  if (!bridge) return;
  for (const [key, t] of turnByKey) {
    if (t !== turn) continue;
    /* a turn the agent started by itself has no prompt of the page's to end it: it ends here, and the agent is told */
    const background = unprompted.get(key)?.turn === turn;
    if (background) endUnprompted(key, 'cancelled');
    await bridge.cancel(key, background ? undefined : turnId);
  }
}

// The desktop confirms the decision on the same event channel, including after a reload.
export async function keepWaitingForModel(turnId: string, waitId: string): Promise<void> {
  const turn = turns.get(turnId);
  if (!turn || turn.state.stall?.waitId !== waitId || turn.interrupted) return;
  for (const [key, active] of turnByKey) {
    if (turn === active) {
      await desktopBridge()?.localAgents?.keepWaiting?.(key, waitId);
      return;
    }
  }
}

/** End the grace period early. Wait for the prompt to settle before offering retry. */
export async function disconnectStalledSession(turnId: string): Promise<void> {
  const bridge = desktopBridge()?.localAgents;
  const turn = turns.get(turnId);
  const stall = turn?.state.stall;
  if (!turn || stall?.phase !== 'stopping' || stall.manualStopped) return;
  let key: string | null = null;
  for (const [k, t] of turnByKey) if (t === turn) key = k;
  if (!key) return;
  turn.patch({ stall: { ...stall, manualStopped: true } });
  for (const [id, s] of sessions) if (s.key === key) sessions.delete(id);
  if (bridge) await bridge.close(key).catch(() => {});
}

/**
 * Answers its question. `answers` is keyed by question id; null = skip (it goes on with its own judgment).
 * The row records the answer: for one question the answer itself, for several a "question answer" line each.
 */
export async function answerLocalAgentQuestion(turnId: string, answers: Record<string, LocalAgentAnswer> | null): Promise<void> {
  const bridge = desktopBridge()?.localAgents;
  const turn = turns.get(turnId);
  const pending = turn?.state.question;
  if (!bridge || !turn || !pending) return;
  for (const [key, t] of turnByKey) {
    if (t === turn) await bridge.answerQuestion?.(key, pending.requestId, answers);
  }
  if (turn.state.question?.requestId === pending.requestId) turn.answered(pending.callId, answerText(pending.questions, answers));
}

function answerText(questions: LocalAgentQuestion[], answers: Record<string, LocalAgentAnswer> | null): string | null {
  return questions
    .map(q => {
      const a = answers?.[q.id];
      if (!a || typeof a !== 'object') return '';
      const text = 'label' in a ? a.label : a.text?.trim();
      return text ? (questions.length > 1 ? `${q.question} ${text}` : text) : '';
    })
    .filter(Boolean)
    .join('\n') || null;
}

/**
 * Closes the question card without answering it: no answer goes to the shell, so the agent's question stays open
 * until the person resumes the card or interrupts the turn.
 */
export function closeLocalAgentQuestion(turnId: string): void {
  turns.get(turnId)?.closeQuestion();
}

/* ── The record ──
   These turns are not stored on the server, so their text and process are saved with the project
   (lib/chat-store.ts: the project's .openfilm/chat) and put back in the conversation when the project
   reopens. Only finished turns are saved. */

export function saveLocalAgentTurn(projectId: string, turn: Turn, items: TranscriptItem[]): void {
  putChatTurn(projectId, { turn, items });
}

/** A turn the person undid: kept (its log stays), out of the conversation from now on. */
export function undoLocalAgentTurn(projectId: string, turnId: string): void {
  const saved = chatTurns(projectId).find((x) => x.turn.id === turnId);
  if (saved) putChatTurn(projectId, { turn: { ...saved.turn, undone: true } as Turn, items: saved.items });
}
const undoneTurn = (turn: Turn) => (turn as Turn & { undone?: unknown }).undone === true;

/**
 * A normal stop clears both Pi queues. A crash only gives us the last saved frame, so delivery
 * of a queued message is uncertain. Never present a stopped operation as running or completed.
 */
export function restingItems(items: TranscriptItem[], queued: 'unknown' | 'unsent' = 'unknown'): TranscriptItem[] {
  return items.map(item => {
    if (item.inputState === 'steer' || item.inputState === 'followUp') return { ...item, inputState: queued };
    if (item.ask?.status === 'closed') return { ...item, pending: false, ask: { ...item.ask, status: undefined } };
    if (item.kind === 'act' && item.pending) return { ...item, pending: false, outcome: 'interrupted', progress: undefined };
    return item.pending ? { ...item, pending: false } : item;
  });
}

/** what a turn the app closed on (or crashed in) says, kept while it ran and read back with it not running */
export const INTERRUPTED = 'OpenFilm closed while the agent was working on this.';
const ACTIVE_STATUSES = new Set<Turn['status']>(['generating', 'failing', 'canceling']);

/**
 * The turns run with a local agent in this project (this session). One kept while it ran (the page saves a running
 * turn as it goes) and running no more, the app having closed on it, reads as interrupted: what it did so far stays,
 * and the next message goes on from there. One the agent started by itself and ended with nothing in it is left out,
 * and one the person undid.
 */
export function loadLocalAgentTurns(projectId: string, sessionId: string | null): SavedTurn[] {
  if (typeof window === 'undefined') return [];
  return chatTurns(projectId)
    .filter(({ turn }) => (!sessionId || turn.sessionId === sessionId) && !undoneTurn(turn))
    .map(({ turn, items }) => {
      if (typeof turn.prompt !== 'string') turn = { ...turn, prompt: '' };
      if (ACTIVE_STATUSES.has(turn.status) && !runningTurns.has(turn.id)) {
        turn = { ...turn, status: 'error', error: INTERRUPTED };
        items = restingItems(readableTranscript(items));
      }
      return { turn, items: readableTranscript(items) };
    })
    .filter(({ turn, items }) => !isEmptyBackgroundTurn(turn, items));
}

/**
 * The turns of this project that have a log and were never kept (the app closed or crashed before it kept them, or a
 * version from before running turns were kept): each made again from its log, as it went, and kept from now on. One
 * that ended says how; one that did not, interrupted. Not the turns running now (this page's, or the app's after a
 * reload). Resolves with how many it made.
 */
export async function recoverLoggedTurns(projectId: string): Promise<number> {
  const held = await desktopBridge()?.localAgents?.running?.().catch(() => []) ?? [];
  const except = [...turns.keys(), ...runningTurns.keys(), ...held.flatMap((r) => (r.meta?.turnId ? [r.meta.turnId] : []))];
  const found = await app.chat.unsaved?.(projectId, except).catch(() => []) ?? [];
  let made = 0;
  for (const { turnId, events } of found) {
    const prompt = events.find((e) => e.kind === 'prompt') as { meta?: LocalAgentTurnMeta; agent?: LocalAgentId } | undefined;
    const meta = prompt?.meta;
    if (!meta?.turn || !meta.sessionId) continue;
    let latest = meta;
    let turn = new LocalAgentTurn(turnId, meta.agent ?? prompt?.agent ?? 'claude', meta.turnNo ?? 0);
    for (const event of events) {
      if (event.kind === 'resume') {
        const resumed = event.meta as LocalAgentTurnMeta | undefined;
        if (!resumed?.turn) continue;
        turn.seal();
        latest = resumed;
        turn = new LocalAgentTurn(turnId, resumed.agent, resumed.turnNo, turn.items);
        if (resumed.resumedWith) turn.notice('composer.resumedWith', resumed.resumedWith);
      } else dispatch(turn, event);
    }
    const done = [...events].reverse().find((e) => e.kind === 'done') as ({ ok: true; stopReason?: string } | LocalAgentFailure) | undefined;
    if (done?.ok) recordStop(turn, done.stopReason);
    turn.seal(done ? 'unsent' : 'unknown');
    const patch = !done ? { status: 'error' as const, error: INTERRUPTED }
      : done.ok === false ? { status: 'error' as const, error: String(done.error ?? INTERRUPTED), modelConnection: done.modelConnection }
        : done.stopReason === 'cancelled' ? { status: 'cancelled' as const } : { status: 'ready' as const };
    const last = events.at(-1)?.t;
    putChatTurn(projectId, { turn: { ...(latest.turn as Turn), ...patch, ...(last ? { updatedAt: new Date(last).toISOString() } : {}) }, items: turn.items });
    made += 1;
  }
  return made;
}

/* ── Running local turns (across projects) ─────────────────────────────────────────
   A local Codex / Claude Code turn lives only in this window; the server has no record of it. The saved
   record holds only finished turns, so a running one is registered here and put back when the person
   returns to its project. */
export interface RunningLocalTurn {
  id: string;
  projectId: string;
  projectTitle: string;
  sessionId: string;
  agent: LocalAgentId;
  prompt: string;
  startedAt: number;
  /** The record as first sent (the chat panel puts the turn back from it) */
  turn: Turn;
}

const runningTurns = new Map<string, RunningLocalTurn>();
const runningListeners = new Set<() => void>();
let runningSnapshot: RunningLocalTurn[] = [];
function emitRunning(): void {
  runningSnapshot = [...runningTurns.values()];
  for (const fn of runningListeners) fn();
}

export function registerRunningLocalTurn(entry: RunningLocalTurn): void {
  runningTurns.set(entry.id, entry);
  emitRunning();
}

export function finishRunningLocalTurn(id: string): RunningLocalTurn | null {
  const entry = runningTurns.get(id) ?? null;
  if (entry) { runningTurns.delete(id); emitRunning(); }
  return entry;
}

/** The transport and chat record settle before a new prompt can use the same conversation. */
export function waitForRunningLocalTurn(id: string): Promise<void> {
  if (!runningTurns.has(id)) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (runningTurns.has(id)) return;
      runningListeners.delete(check);
      resolve();
    };
    runningListeners.add(check);
  });
}

export function runningLocalTurns(projectId?: string): RunningLocalTurn[] {
  return projectId ? runningSnapshot.filter((r) => r.projectId === projectId) : runningSnapshot;
}

export function useRunningLocalTurns(): RunningLocalTurn[] {
  return React.useSyncExternalStore(
    (fn) => { runningListeners.add(fn); return () => { runningListeners.delete(fn); }; },
    () => runningSnapshot,
    () => runningSnapshot,
  );
}

/**
 * The conversations of these running turns that wait on the person: a question asked of them. Told
 * again only when that changes (each turn's store also changes with every word streamed).
 */
export function useWaitingLocalTurns(list: readonly RunningLocalTurn[]): ReadonlySet<string> {
  const read = React.useCallback(() => list
    .filter((r) => Boolean(localAgentTurn(r.id)?.state.question))
    .map((r) => r.sessionId).sort().join('\n'), [list]);
  const [key, setKey] = React.useState(read);
  React.useEffect(() => {
    const check = () => setKey(read());
    check();
    const stops = list.map((r) => localAgentTurn(r.id)?.store.subscribe(check));
    return () => { for (const stop of stops) stop?.(); };
  }, [list, read]);
  return React.useMemo(() => new Set(key ? key.split('\n') : []), [key]);
}

/* A turn ended: subscribers can notify the person */
export interface LocalTurnSettled {
  projectId: string; projectTitle: string; agent: LocalAgentId; prompt: string;
  outcome: 'done' | 'failed' | 'stopped';
  /** Confirmed by the end-of-turn project checkpoint, not inferred from tool calls. */
  changed: boolean;
}
const settledListeners = new Set<(e: LocalTurnSettled) => void>();
export function onLocalTurnSettled(fn: (e: LocalTurnSettled) => void): () => void {
  settledListeners.add(fn);
  return () => { settledListeners.delete(fn); };
}
export function emitLocalTurnSettled(e: LocalTurnSettled): void {
  // Ordinary replies and user-requested stops stay in the conversation.
  if (e.outcome === 'stopped' || (e.outcome === 'done' && !e.changed)) return;
  for (const fn of settledListeners) fn(e);
}
