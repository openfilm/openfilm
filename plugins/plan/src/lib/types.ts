/**
 * The plan plugin's data: what `plugins/plan/plan-core.mjs` keeps in a project's `.openfilm/plan.json` (a plain
 * folder's `plan.json`) and what the workbench shows. One file holds several plans; a plan is a board of tasks wired by
 * their dependencies. The page reaches the file only through the plugin's server (lib/plan-client.ts): the page never
 * touches the disk. Shared by every module of the plugin; a shape change reaches every reader, so keep it as small as it can be.
 */

/** A task's five states. */
export type Status = 'todo' | 'doing' | 'done' | 'stuck' | 'review';

/** The eight task types, each a colour family (lib/palette.ts); the row a task sits on is its type's. */
export type CategoryKey = 'plan' | 'shoot' | 'edit' | 'fx' | 'grade' | 'sound' | 'sub' | 'deliver';

/** Who a task is for: the person, OpenFilm's own agent, an agent in its own harness (ZCode, Codex…), or an outsider. */
export type Owner = 'me' | 'agent' | 'external' | 'outsource';

/** How far the agent goes without asking: one step at a time, until a person's node, several in parallel, or all the way. */
export type Autonomy = 'step' | 'human' | 'parallel' | 'auto';

/** The chat agent's two modes: `quick` edits what was said and never reads the board; `goal` reads it first. */
export type AgentMode = 'quick' | 'goal';

/** The plugin's words: `t('outline.title')` reads `plugin.plan.outline.title` in i18n/<language>.json; `{n}` takes vars. */
export type Words = (key: string, vars?: Record<string, string | number>) => string;

export interface ChecklistItem { id: string; text: string; done: boolean }

/** One line of "what counts as done", checked by a command, by a file existing, or by a person. `passed` null: not yet. */
export interface AcceptanceItem { id: string; text: string; by: 'machine' | 'person'; passed: boolean | null }

export interface Verify { kind: 'command' | 'artifact' | 'person'; command?: string; artifact?: string }

export interface Evidence { at: string; what: string; state: 'passed' | 'saved' | 'review'; by?: string }

export type LinkKind = 'timeline' | 'asset' | 'clip' | 'subtitle' | 'file' | 'input';

/** Something of the project a task is about. */
export interface Link { kind: LinkKind; path: string; name?: string }

/** Who is running a task: the kind, the agent's name, and what tells one session from another. */
export interface Runner { kind: 'internal' | 'external' | 'person'; agent: string; sessionKey: string; pid?: number }

/** The plan's ground rules (the brief card): not a task, no wires, no progress. Every agent gets it with any task. */
export interface Brief { style: string; pace: string; tech: string; plan: string; notes: string }

export interface Task {
  /** `t-` plus six base32 characters, made when the task is and never reused. */
  id: string;
  title: string;
  cat: CategoryKey;
  /** A subcategory key of lib/cats.ts (`SUBS[cat]`), stored as a key, never as a colour. */
  sub: string;
  /** Index into the plan's `stages`. */
  stage: number;
  status: Status;
  /** Ids of the tasks that must be done before this one. */
  deps: string[];
  note?: string;
  checklist?: ChecklistItem[];
  /** `YYYY-MM-DD`. */
  due?: string;
  owner?: Owner;
  /** For `external` and `outsource`: who. */
  ownerName?: string;
  links?: Link[];
  prompt?: string;
  acceptance?: AcceptanceItem[];
  verify?: Verify[];
  /** A person must say yes before it counts; while in `review` it holds its downstream (unless `blocksDownstream` is false). */
  review?: boolean;
  blocksDownstream?: boolean;
  /** What it writes, as mutex keys: `timeline:main`, `timeline:Part1`, `shared:project`. Same key = cannot run together. */
  resources?: string[];
  /** Paths of what the upstream tasks made, handed to the agent with the task. */
  inputs?: string[];
  /** Paths this task makes; downstream tasks get them as `inputs`. */
  outputs?: string[];
  /** Who claimed it (`apply --by`). */
  by?: string;
  claimAt?: string;
  heartbeatAt?: string;
  evidence?: Evidence[];
  tries?: number;
  maxTries?: number;
  /** Done without a person's yes, under full auto: the review came from another agent. Shown in the "to look over" list. */
  autoAccepted?: boolean;
  /** The agent that added it. With `proposed`, the card is dashed until the person puts it on the board. */
  addedBy?: string;
  proposed?: boolean;
  milestone?: boolean;
  /** Why it is stuck, in a line. */
  why?: string;
  priority?: number;
  /** Not before this time (`ISO`). */
  startsAt?: string;
  /** The timeline a segment task edits (`timelines/<name>/film.html`), for films made in parts. */
  timeline?: string;
  /** The id an imported Markdown gave it; kept so the next import finds the same task. */
  externalRef?: string;
  /** The project version saved when it was done, to go back to. */
  versionId?: string;
}

/** A change an agent asks for: a task it added (the task itself is in `tasks` with `proposed: true`), a wire, or a prompt. */
export interface Proposal {
  id: string;
  by: string;
  at: string;
  kind: 'task' | 'edge' | 'prompt';
  taskId: string;
  addDeps?: string[];
  removeDeps?: string[];
  text?: string;
  reason?: string;
}

export interface Plan {
  id: string;
  title: string;
  template?: string;
  /** The stage bands, left to right, by name; a template's are the defaults and a project may rename them. */
  stages: string[];
  brief: Brief;
  tasks: Task[];
  proposals?: Proposal[];
}

export interface PlanFile {
  version: 1;
  /** Up by one with every write; a write that names a `base` older than this is refused. */
  rev: number;
  /** The chat agent's mode for this project. */
  mode: AgentMode;
  autonomy: Autonomy;
  plans: Plan[];
  /** The plan shown. */
  current: string;
  /** The full-auto limits the person asked to remember. */
  limitsMemory?: Limits;
  runs?: Run[];
}

/** What a task may change, in one batch (`apply`): all taken or none. */
export type Op =
  | { op: 'set'; id: string; field: string; from?: unknown; to: unknown }
  | { op: 'addTask'; task: Task; by?: string }
  | { op: 'removeTask'; id: string }
  | { op: 'addDep'; from: string; to: string }
  | { op: 'removeDep'; from: string; to: string }
  | { op: 'setBrief'; brief: Partial<Brief> }
  | { op: 'claim'; id: string; by: string }
  | { op: 'release'; id: string }
  | { op: 'evidence'; id: string; evidence: Evidence }
  | { op: 'propose'; proposal: Proposal }
  | { op: 'decide'; proposal: string; accept: boolean }
  | { op: 'setMode'; mode?: AgentMode; autonomy?: Autonomy }
  | { op: 'show'; plan: string }
  | { op: 'setLimitsMemory'; limits: Limits }
  | { op: 'heartbeat'; id: string };

export interface ApplyResult {
  ok: boolean;
  rev: number;
  /** Status-only steps on an older `base`: taken on the current file. */
  rebased?: boolean;
  /** Every step was already true of the file: nothing written. */
  noop?: boolean;
  /** A structural step on an older `base`: nothing written; read again and redo. */
  stale?: boolean;
  file?: PlanFile;
  /** Why it was refused, one line per step. */
  reasons?: string[];
}

/** What the desktop runner tells the page over IPC; `phase: 'idle'` when nothing runs. */
export type RunPhase = 'idle' | 'running' | 'paused' | 'stopping' | 'stopped' | 'done';

export interface Limits {
  preset: 'conservative' | 'standard' | 'open' | 'none';
  videos: number;
  dubs: number;
  tasks: number;
  minutes: number;
  fails: number;
  /** Spending is answered within the limits; publishing still asks. */
  askBeforePublish: boolean;
}

export interface Usage { videos: number; dubs: number; tasks: number; minutes: number; fails: number; spent: number }

export interface RunWorker { task: string; runner: Runner; startedAt: string; heartbeatAt: string; state: 'working' | 'stalled' | 'offline' }

export interface RunDone { task: string; at: string; auto: boolean; reviewed: boolean; by?: string }

export interface RunEvent {
  at: string;
  kind: 'claim' | 'done' | 'fail' | 'retry' | 'ask' | 'answer' | 'limit' | 'stop' | 'review' | 'reclaim' | 'log';
  task?: string;
  by?: string;
  text?: string;
}

/** What a dry run expects of the person: how often it stops to ask, how long, about how much. */
export interface RunEstimate { asks: number; minutes: number; cost: number }

/** One automatic run: what ran, what it used, what it asks of the person. Kept in the file (`runs`). */
export interface Run {
  id: string;
  plan: string;
  mode: Exclude<Autonomy, 'step'>;
  startedAt: string;
  endedAt?: string;
  manager?: Runner;
  limits: Limits;
  usage: Usage;
  workers: RunWorker[];
  queue: string[];
  done: RunDone[];
  pendingReview: string[];
  /** Tasks waiting for the person's answer. */
  asks: string[];
  /** A dry run's order: each inner list runs in parallel. */
  dryRun?: string[][];
  estimate?: RunEstimate;
  events: RunEvent[];
  stopReason?: 'emergency' | 'paused' | 'limit' | 'human' | 'failed';
}

export interface RunState {
  phase: RunPhase;
  run: Run | null;
  parallel: number;
  maxTasks: number;
  dryRunOnly: boolean;
}

/** What can start now, the next step and the counts, as `ready.mjs` works them out (the same on the page and in the command). */
export interface ReadyInfo {
  /** Tasks that can start, best first. */
  ready: string[];
  /** Groups that can run at once: none of a group shares a resource. */
  parallel: string[][];
  /** Task → the stuck tasks upstream of it. */
  blockedBy: Record<string, string[]>;
  next: string | null;
  /** The longest chain of what is left, first task first. */
  critical: string[];
  progress: { done: number; total: number };
  counts: { todo: number; doing: number; done: number; stuck: number; review: number; retro: number; proposed: number };
  /** Set when work is left but nothing can start. */
  warning: string | null;
}

/** How the board is looked at. Kept in `.openfilm/plan-view.json`, never in `rev`. */
export interface ViewState {
  collapsed: boolean;
  zoom: number;
  pan: { x: number; y: number };
  /** Task → pixels pushed down from its row, from dragging. */
  yBias: Record<string, number>;
  outline: boolean;
  minimap: boolean;
  critical: boolean;
  hand: boolean;
  filter: 'all' | 'ready' | 'doing' | 'review' | 'stuck' | 'retro' | 'blocked' | 'proposed';
  catFilter: CategoryKey[];
}

/** What is open over the board. Each component draws itself when its entry is set and nothing otherwise. */
export interface PanelState {
  detail: { id: string } | null;
  /** A new task (`id: null`) or an edit. */
  form: { id: string | null } | null;
  deps: { id: string } | null;
  links: { id: string } | null;
  category: { id: string; x: number; y: number } | null;
  context: { id: string; x: number; y: number } | null;
  zoom: { x: number; y: number } | null;
  notify: { x: number; y: number } | null;
  reject: { id: string } | null;
  template: boolean;
  export: boolean;
  /** Open, or open with the Markdown at hand (a pasted text or a file's): the dialog skips its picker step. */
  import: boolean | string;
  newPlan: boolean;
  oneSentence: boolean;
  switcher: boolean;
  inbox: boolean;
  history: { task: string | null } | null;
  presence: boolean;
  run: boolean;
  retro: boolean;
  shortcuts: boolean;
  emergency: boolean;
}

export type PanelName = keyof PanelState;

/** Another project's progress, for the switcher's "all projects" list. */
export interface ProjectSummary {
  id: string;
  name: string;
  openedAt: string;
  plans: { id: string; title: string; done: number; total: number; stuck: number; review: number; next: string | null }[];
}

/** The desktop bridge the page uses when it runs inside the app (`window.openfilmHost.plan`); absent in a browser. */
export interface PlanDesktopBridge {
  state(): Promise<RunState>;
  start(opts: { mode: 'human' | 'parallel' | 'auto'; parallel: number; maxTasks: number; dryRun: boolean; limits?: Limits }): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  setParallel(n: number): Promise<void>;
  /** Answer a task the runner asks about (a spend within the limits, or a review under `human`). */
  answer(task: string, ok: boolean, reason?: string): Promise<void>;
  /** A limit the person changed while running. */
  setLimits(limits: Limits): Promise<void>;
  onState(listener: (state: RunState) => void): () => void;
}
