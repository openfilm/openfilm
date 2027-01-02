/**
 * The plan workbench's one store, as lib/store-api.ts says it: what the board shows and everything the page does to
 * it. A module singleton (`planStore`), read in React through `usePlanStore()` (re-renders on any change) or
 * `usePlanStore(selector)` (re-renders when what the selector picks changes; return a slice, never a fresh object).
 * Every component reads it and changes the board through it; none holds a task of its own or writes the file itself.
 *
 * It loads the project's file when the project changes (`setProject`, called by the workbench), hears the plugin's
 * server after a write by anyone, mirrors the desktop runner's state over `window.openfilmHost?.plan` (absent in a
 * browser: every run* action is a no-op there), works the ready counts out the same way the command does (ready.mjs),
 * and keeps how the board is looked at out of `rev` through the view route.
 */
import * as React from 'react';
import { toast } from 'openfilm/studio';
import { readyOf } from '../../ready.mjs';
import { DEFAULT_STAGES } from './cats';
import { handTo, onPlanChanged, planClient } from './plan-client';
import { initialPanels, initialReady, initialRun, initialView, type PlanStore, type Words } from './store-api';
import type { ApplyResult, Limits, Op, PanelName, PanelState, Plan, PlanDesktopBridge, PlanFile, Task, ViewState } from './types';

/** The store's own extras beyond lib/store-api.ts's PlanStore: what the shell's element and PlanFlow need. */
export interface PlanStoreInstance extends PlanStore {
  /** The project the element is in (null: none yet); loading starts when it is set. */
  readonly projectId: string | null;
  /** Grows by one each time the board is asked to fit the window; PlanFlow fits when it moves. */
  readonly fitRequest: number;
  /** Say which project this element is for; null before the first `project-id` arrives. */
  setProject(projectId: string | null): void;
  /** The plugin's words, given by the workbench so the store can say a line of its own (a toast). */
  setWords(words: Words | null): void;
  /** Write how the board is looked at now (the workbench's `settle` calls it before Studio saves a version). */
  flushView(): void;
  /** Hand a task to the app's chat with its task package (the same package `openfilm plan prompt` prints); `ask` is said after the package. */
  handTo(task: Task, ask?: string): void;
}

/* ── the desktop bridge, read late (a preload sets it before the page's modules run) ── */

const bridgeOf = (): PlanDesktopBridge | undefined =>
  (globalThis as { openfilmHost?: { plan?: PlanDesktopBridge } }).openfilmHost?.plan;

const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

/* ── a blank plan for the empty state's "blank plan" button ── */

/* The ids ('t-'/'p-' + six base32 characters, a-z2-7) are made here: plan-core.mjs is Node-only (it touches the
   disk), so the page cannot import it. Kept in one place so a change to the shape is one change. */
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const chunk = () => Array.from({ length: 6 }, () => B32[Math.floor(Math.random() * B32.length)]!).join('');
const localPlanId = () => `p-${chunk()}`;

/** A plan with nothing on it: the four default stages, by their words; the brief empty until it is written. */
export function blankPlan(words: Words): Plan {
  return {
    id: localPlanId(),
    title: words('shell.newPlan'),
    stages: DEFAULT_STAGES.map((key) => words(`stage.${key}`)),
    brief: { style: '', pace: '', tech: '', plan: '', notes: '' },
    tasks: [],
  };
}

/* ── state: replaced on every change (the hook reads its identity); `planStore` mirrors it in place ── */

let state: PlanStoreInstance;
const listeners = new Set<() => void>();
const facade = {} as PlanStoreInstance;

const emit = () => {
  for (const listener of [...listeners]) listener();
};
const set = (patch: Partial<PlanStoreInstance>) => {
  state = { ...state, ...patch };
  Object.assign(facade, patch);
  emit();
};

/* ready.mjs is JSDoc-typed with a PlanLike that carries a string index signature, which no TS interface (Plan)
   satisfies structurally though every field it reads matches; one bridge here. */
const graphPlan = (plan: Plan): Parameters<typeof readyOf>[0] => plan as unknown as Parameters<typeof readyOf>[0];

/** The file, the plan shown (`file.current`, else the first), and its ready counts, always worked out together. */
const withFile = (file: PlanFile | null) => {
  const plan = file ? (file.plans.find((p) => p.id === file.current) ?? file.plans[0] ?? null) : null;
  return { file, plan, ready: plan ? readyOf(graphPlan(plan)) : initialReady };
};

/** What is shown next; the selection stays only while its task is still on the board. */
const putFile = (file: PlanFile | null) => {
  const next = withFile(file);
  set({ ...next, selection: next.plan?.tasks.some((t) => t.id === state.selection) ? state.selection : null });
};

/* ── reading and writing the file ── */

let loadSeq = 0;
const load = async () => {
  const id = state.projectId;
  if (!id) return;
  const seq = ++loadSeq;
  set({ loading: true, error: null });
  try {
    const got = await planClient.doc(id);
    if (seq !== loadSeq || state.projectId !== id) return;
    const view = got.view ?? initialView;
    set({ view: { ...initialView, ...view, pan: { ...initialView.pan, ...view.pan }, yBias: { ...view.yBias } }, loading: false });
    putFile(got.file);
    void loadProjects(id);
  } catch (e) {
    if (seq !== loadSeq) return;
    set({ loading: false, error: say(e) });
  }
};

const loadProjects = async (id: string) => {
  try {
    const projects = await planClient.projects(id);
    if (state.projectId === id) set({ projects });
  } catch {
    /* the switcher shows the one project it knows */
  }
};

let reloadSeq = 0;
const reload = async () => {
  const id = state.projectId;
  if (!id) return;
  const seq = ++reloadSeq;
  try {
    const got = await planClient.doc(id);
    /* a later read (another reload, or a load) supersedes this one */
    if (seq !== reloadSeq || state.projectId !== id) return;
    set({ error: null });
    putFile(got.file);
  } catch {
    /* keep what is shown; the next change reads again */
  }
};

/* Every write below is dropped while the store does not serve the copy of the element that faces the person
   (`front`): the shell keeps hidden copies mounted — one per kept project page — and they all share this one
   store, so an unserved copy must not touch the served project's file. Nothing is queued or cached; reads go on
   as usual, and the front copy re-claims the store (`setProject`) when it comes back. */

const apply = async (ops: Op[], opts?: { by?: string }): Promise<ApplyResult> => {
  if (!state.front) return { ok: false, rev: state.file?.rev ?? 0, reasons: [] };
  const id = state.projectId;
  if (!id) return { ok: false, rev: state.file?.rev ?? 0, reasons: ['no project'] };
  if (ops.length === 0) return { ok: true, rev: state.file?.rev ?? 0, noop: true };
  try {
    const res = await planClient.apply(id, ops, state.file?.rev, opts?.by);
    if (state.projectId !== id) return res;
    if (res.file) putFile(res.file);
    else void reload();
    const reasons = res.reasons ?? [];
    if (reasons.length) toast(reasons.join('\n'), { error: !res.ok });
    return res;
  } catch (e) {
    const message = say(e);
    toast(message, { error: true });
    return { ok: false, rev: state.file?.rev ?? 0, reasons: [message] };
  }
};

/* ── how the board is looked at: kept out of `rev`, written through the view route a moment after it changes ── */

let viewTimer: ReturnType<typeof setTimeout> | null = null;
const persistView = () => {
  if (viewTimer) clearTimeout(viewTimer);
  viewTimer = setTimeout(() => {
    viewTimer = null;
    const id = state.projectId;
    if (!id || !state.front) return;
    planClient.view(id, state.view).catch(() => {});
  }, 250);
};

const setView = (patch: Partial<ViewState>) => {
  set({ view: { ...state.view, ...patch } });
  persistView();
};

const flushView = () => {
  if (!viewTimer) return;
  clearTimeout(viewTimer);
  viewTimer = null;
  const id = state.projectId;
  if (!id || !state.front) return;
  planClient.view(id, state.view).catch(() => {});
};

/* ── the runner: the desktop bridge, bound once and mirrored into `run`; no-ops in a browser ── */

let boundBridge: PlanDesktopBridge | null = null;
let unbindBridge: (() => void) | null = null;
const bindBridge = () => {
  const bridge = bridgeOf() ?? null;
  if (bridge === boundBridge) return;
  unbindBridge?.();
  boundBridge = bridge;
  if (bridge) {
    set({ desktop: true, run: initialRun });
    unbindBridge = bridge.onState((run) => set({ run }));
    bridge.state().then((run) => {
      if (bridgeOf() === bridge) set({ run });
    }).catch(() => {});
  } else {
    set({ desktop: false, run: initialRun });
    unbindBridge = null;
  }
};

const withBridge = async (what: (bridge: PlanDesktopBridge) => Promise<void>): Promise<void> => {
  const bridge = bridgeOf();
  /* the runner is the app's one global: an unserved copy must not start, stop or answer a run of another page */
  if (!bridge || !state.front) return;
  try {
    await what(bridge);
  } catch (e) {
    toast(say(e), { error: true });
  }
};

/* ── the one store ── */

const actions = {
  setFront(front: boolean, projectId?: string) {
    if (front) {
      const claimed = projectId ?? state.projectId;
      if (state.front && state.frontProject === claimed) return;
      set({ front: true, frontProject: claimed });
      return;
    }
    /* A page going hidden may only drop `front` while it names the project the front page claimed (or, before any
       claim, the project the store serves): effects run in tree order, so a late `false` from a kept page must not
       leave the board the person is looking at unable to write. */
    const leaving = projectId ?? state.projectId;
    if (!state.front) return;
    if (state.frontProject !== null ? state.frontProject !== leaving : state.projectId !== leaving) return;
    set({ front: false });
  },

  setProject(projectId: string | null) {
    if (state.projectId === projectId) return;
    bindBridge();
    set({
      projectId,
      ...withFile(null),
      projects: [],
      selection: null,
      hover: null,
      view: initialView,
      panels: initialPanels,
      error: null,
      fitRequest: 0,
    });
    if (projectId) void load();
  },

  setWords(words: Words | null) {
    wordsOf = words;
  },

  async reload() {
    await reload();
  },

  async showPlan(id: string) {
    if (!state.front) return;
    const project = state.projectId;
    const file = state.file;
    if (!file || !file.plans.some((p) => p.id === id)) return;
    /* The choice persists in the file (the `show` step, POST /api/plugins/plan/show), so every session
       opens the same plan. Before the route answers (an older plugin host, a refused id): the local switch. */
    if (project) {
      try {
        const res = await planClient.show(project, id);
        if (res.ok && res.file) {
          putFile(res.file);
          set({ selection: null });
          return;
        }
      } catch {
        /* fall through to the local switch */
      }
    }
    putFile({ ...file, current: id });
    set({ selection: null });
  },

  async apply(ops: Op[], opts?: { by?: string }) {
    return apply(ops, opts);
  },

  setView(patch: Partial<ViewState>) {
    setView(patch);
  },

  async addPlan(plan: Plan) {
    if (!state.front) return;
    const id = state.projectId;
    if (!id) return;
    try {
      putFile(await planClient.addPlan(id, plan));
      set({ selection: null });
    } catch (e) {
      toast(say(e), { error: true });
    }
  },

  async removePlan(id: string) {
    if (!state.front) return;
    const project = state.projectId;
    if (!project) return;
    try {
      putFile(await planClient.deletePlan(project, id));
    } catch (e) {
      toast(say(e), { error: true });
    }
  },

  async renamePlan(id: string, title: string) {
    if (!state.front) return;
    const project = state.projectId;
    if (!project) return;
    try {
      putFile(await planClient.renamePlan(project, id, title));
    } catch (e) {
      toast(say(e), { error: true });
    }
  },

  moveTask(id: string, yBias: number) {
    setView({ yBias: { ...state.view.yBias, [id]: Math.round(yBias) } });
  },

  select(id: string | null) {
    if (state.selection !== id) set({ selection: id });
  },

  setHover(id: string | null) {
    if (state.hover !== id) set({ hover: id });
  },

  zoomBy(delta: number) {
    const zoom = Math.min(4, Math.max(0.1, state.view.zoom * (1 + delta)));
    if (Math.abs(zoom - state.view.zoom) > 1e-4) setView({ zoom });
  },

  zoomTo(zoom: number) {
    const z = Math.min(4, Math.max(0.1, zoom));
    if (Math.abs(z - state.view.zoom) > 1e-4) setView({ zoom: z });
  },

  fitView() {
    set({ fitRequest: state.fitRequest + 1 });
  },

  open(panel: PanelName, value?: unknown) {
    const panels = { ...state.panels, [panel]: value === undefined ? true : value } as PanelState;
    set({ panels });
  },

  close(panel: PanelName) {
    set({ panels: { ...state.panels, [panel]: initialPanels[panel] } as PanelState });
  },

  closeAll() {
    set({ panels: initialPanels });
  },

  flushView,

  async runPlan(opts: { mode: 'human' | 'parallel' | 'auto'; parallel: number; maxTasks: number; dryRun: boolean; limits?: Limits }) {
    await withBridge((bridge) => bridge.start(opts));
  },

  async pause() {
    await withBridge((bridge) => bridge.pause());
  },

  async resume() {
    await withBridge((bridge) => bridge.resume());
  },

  async stop() {
    await withBridge(async (bridge) => {
      await bridge.stop();
      /* the runner writes what it did to the file; read it even if the event has not come yet */
      await reload();
    });
  },

  async setParallel(n: number) {
    await withBridge((bridge) => bridge.setParallel(n));
  },

  async setLimits(limits: Limits) {
    await withBridge((bridge) => bridge.setLimits(limits));
  },

  async answer(task: string, ok: boolean, reason?: string) {
    await withBridge((bridge) => bridge.answer(task, ok, reason));
  },

  async reclaim(task: string) {
    /* the bridge has no reclaim: release the claim and put the task back, through the plan's own apply */
    await apply([{ op: 'release', id: task }, { op: 'set', id: task, field: 'status', from: 'doing', to: 'todo' }]);
  },

  handTo(task: Task, ask?: string) {
    const { file, plan } = state;
    if (!file || !plan) return;
    /* the package's own lines come out in the person's language when the workbench has said its words */
    const said = handTo(file, plan, task, ask, wordsOf ?? undefined);
    if (said === 'no-chat' && wordsOf) toast(wordsOf('shell.noChat'));
    if (said === 'failed' && wordsOf) toast(wordsOf('shell.handFailed'));
  },
};

/* The words the store's own toasts are said with (the workbench gives them; nothing is said without them). */
let wordsOf: Words | null = null;

/* ── the initial state, and the two views of it ── */

const initial: PlanStoreInstance = {
  ...actions,
  file: null,
  plan: null,
  view: initialView,
  ready: initialReady,
  projects: [],
  selection: null,
  hover: null,
  panels: initialPanels,
  run: initialRun,
  loading: false,
  error: null,
  desktop: !!bridgeOf(),
  projectId: null,
  front: true,
  frontProject: null,
  fitRequest: 0,
};

state = initial;
Object.assign(facade, initial);

/** The store, for use outside React (the shortcuts, the runners): always the current state. */
export const planStore: PlanStoreInstance = facade;

const subscribe = (onStoreChange: () => void) => {
  listeners.add(onStoreChange);
  return () => {
    listeners.delete(onStoreChange);
  };
};

/** The whole store (PlanStore plus the shell's extras, e.g. `fitRequest`); re-renders on any change. */
export function usePlanStore(): PlanStoreInstance;
/** A slice of the store; re-renders when what the selector picks changes (return a slice, never a fresh object). */
export function usePlanStore<T>(selector: (store: PlanStoreInstance) => T): T;
export function usePlanStore<T>(selector?: (store: PlanStoreInstance) => T): T {
  return React.useSyncExternalStore(subscribe, (selector ? () => selector(state) : () => state) as () => T);
}

/** The task `id` on the plan shown, or null (an unknown id, no plan, or no id). */
export function useTask(id: string | null | undefined): Task | null {
  const find = React.useCallback((store: PlanStoreInstance) => (id ? store.plan?.tasks.find((t) => t.id === id) ?? null : null), [id]);
  return usePlanStore(find);
}

/* lib/words.ts owns useWords (it is only useT with the plugin's prefix); it is said here too so an import from
   either place finds it. */
export { useWords } from './words';

/** Hear the plugin's server while the component is there: any write by anyone re-reads the file. */
export function usePlanChanges(projectId: string | null): void {
  React.useEffect(() => {
    if (!projectId) return undefined;
    return onPlanChanged(projectId, () => {
      void planStore.reload();
    });
  }, [projectId]);
}
