/**
 * The plan workbench's one store: what it holds and what it lets the page do. Every component reads from it and
 * changes the board through it; none holds a task of its own or writes the file itself. lib/store.ts (the shell's)
 * implements it with `useSyncExternalStore`; `usePlanStore()` returns the whole thing and re-renders its reader on
 * any change, `usePlanStore(selector)` only on what the selector picks.
 */
import type {
  ApplyResult,
  CategoryKey,
  Limits,
  Op,
  PanelName,
  PanelState,
  Plan,
  PlanFile,
  ProjectSummary,
  ReadyInfo,
  RunState,
  Task,
  ViewState,
  Words,
} from './types';

export type { Words };

export interface PlanStore {
  /* ── what it holds ── */
  /** The whole file as last read (`rev` in it); null while loading or when the project has none yet. */
  file: PlanFile | null;
  /** The plan shown (`file.current`). */
  plan: Plan | null;
  view: ViewState;
  /** Worked out from the plan, the same way the command does (ready.mjs). */
  ready: ReadyInfo;
  /** This project and the others, for the switcher's list of all projects. */
  projects: ProjectSummary[];
  selection: string | null;
  hover: string | null;
  panels: PanelState;
  run: RunState;
  loading: boolean;
  error: string | null;
  /** True inside the desktop app, where the runner is; false in a browser. */
  desktop: boolean;
  /** The Studio project the workbench is open on (its `project-id`); null before the element is placed. */
  readonly projectId: string | null;
  /** True while the store serves the copy of the element that faces the person; false for the shell's kept, hidden
   * copies. Every write is dropped while false (nothing queued, nothing cached); reads go on as usual. */
  readonly front: boolean;
  /** The project that last claimed the front (`setFront(true, …)`); a page going hidden may only drop `front` while
   * it names this project, so a late `false` from a kept page cannot read-only the board being looked at. */
  readonly frontProject: string | null;

  /* ── which copy of the element the store serves ── */
  /** Say whether the copy facing the person is being served now, and which project claims it: `true` sets
   * `frontProject` (defaulting to the project already served); `false` drops `front` only when the caller names the
   * claimed project (each workbench calls it when its page's front state changes; the front copy also re-claims the
   * store with `setProject`). */
  setFront(front: boolean, projectId?: string): void;

  /* ── reading and writing the file ── */
  /** Read the file again (after another session wrote it). */
  reload(): Promise<void>;
  /**
   * Take steps on the plan, all or none. Status-only steps go without a `base` (the store passes the `rev` it read
   * at; an older one is rebased); steps that change structure refuse an older one (`stale`), and the store reloads.
   */
  apply(ops: Op[], opts?: { by?: string }): Promise<ApplyResult>;
  /** Keep how the board is looked at (never in `rev`). */
  setView(patch: Partial<ViewState>): void;
  /** Make a plan from a template, a sentence, a Markdown import or nothing, and show it. */
  addPlan(plan: Plan): Promise<void>;
  /** Show another plan of the project (kept in the file, so every session opens the same one). */
  showPlan(id: string): Promise<void>;
  /** Put the task's words in the chat's input, ready to send: the brief, its prompt, what counts as done, the paths before it. `ask` replaces the prompt with a request of your own (the "let the agent write it" ask). */
  handTo(task: Task, ask?: string): void;
  removePlan(id: string): Promise<void>;
  renamePlan(id: string, title: string): Promise<void>;
  /** Set how far a task sits below its row, in pixels (from dragging); 0 puts it back on its row. */
  moveTask(id: string, yBias: number): void;

  /* ── looking at the board ── */
  select(id: string | null): void;
  setHover(id: string | null): void;
  zoomBy(delta: number): void;
  zoomTo(zoom: number): void;
  fitView(): void;
  /** Open a panel (its value when it takes one), close one, or close every panel and menu. */
  open(panel: PanelName, value?: unknown): void;
  close(panel: PanelName): void;
  closeAll(): void;

  /* ── the runner (desktop only; each is a no-op elsewhere) ── */
  runPlan(opts: { mode: 'human' | 'parallel' | 'auto'; parallel: number; maxTasks: number; dryRun: boolean; limits?: Limits }): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  /** Emergency stop: every agent stops now, claims are released, tasks in hand go back to todo. */
  stop(): Promise<void>;
  setParallel(n: number): Promise<void>;
  setLimits(limits: Limits): Promise<void>;
  /** Answer a task: pass it (`ok`), or send it back with the reason. */
  answer(task: string, ok: boolean, reason?: string): Promise<void>;
  /** Take a stalled worker's task back. */
  reclaim(task: string): Promise<void>;
}

/**
 * The bridge as the desktop app exposes it: `window.openfilmHost?.plan` (StudioHost['plan'], typed by the desktop's
 * shell in `openfilm/studio-ui/lib/host.ts` and filled by `apps/desktop/shell/bridge.ts`). Undefined in a browser.
 */

export const initialPanels: PanelState = {
  detail: null,
  form: null,
  deps: null,
  links: null,
  category: null,
  zoom: null,
  notify: null,
  reject: null,
  context: null,
  template: false,
  export: false,
  import: false,
  newPlan: false,
  oneSentence: false,
  switcher: false,
  inbox: false,
  history: null,
  presence: false,
  run: false,
  retro: false,
  shortcuts: false,
  emergency: false,
};

export const initialView: ViewState = {
  collapsed: false,
  zoom: 1,
  pan: { x: 0, y: 0 },
  yBias: {},
  outline: false,
  minimap: true,
  critical: false,
  hand: false,
  filter: 'all',
  catFilter: [],
};

export const initialRun: RunState = { phase: 'idle', run: null, parallel: 2, maxTasks: 10, dryRunOnly: false };

export const initialReady: ReadyInfo = {
  ready: [],
  parallel: [],
  blockedBy: {},
  next: null,
  critical: [],
  progress: { done: 0, total: 0 },
  counts: { todo: 0, doing: 0, done: 0, stuck: 0, review: 0, retro: 0, proposed: 0 },
  warning: null,
};

/** The categories a filter list may name; `catFilter` empty is all of them. */
export type { CategoryKey };
