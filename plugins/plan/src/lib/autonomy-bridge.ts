/**
 * The bridge between the board's run controls and the full-auto warning (`AutonomyDialog`): whoever wants to start a
 * full-auto run asks "what limits this time?" through `requestAutonomy`, and the dialog — mounted once by the
 * Workbench — answers with the `Limits` the person set, or null when they cancelled. A module-level emitter, because
 * the asker (the run bar, the dock) and the answerer (the dialog) are different components that share no parent with
 * props. Nothing here starts a run: the caller takes the resolved `Limits` into `store.runPlan` itself.
 *
 * Memory: "remember this setup" now reaches the file — the dialog writes `{ op: 'setLimitsMemory', limits }` through
 * `store.apply` (status-only, so it never goes stale) and keeps localStorage under `openfilm.plan.limits` as the
 * fallback for when the apply is refused (an older server, private mode). The dialog reads `file.limitsMemory` first,
 * then localStorage, then `DEFAULT_LIMITS`.
 */
import type { Limits } from './types';

/** What the dialog is asked; `limits` is the caller's starting point (the remembered ones, usually). */
export interface AutonomyRequest {
  mode: 'auto';
  limits?: Limits;
}

type Listener = (request: AutonomyRequest | null) => void;
type Ask = AutonomyRequest & { resolve: (limits: Limits | null) => void };

const listeners = new Set<Listener>();
let current: Ask | null = null;
const waiting: Ask[] = [];

const emit = (): void => {
  const shown: AutonomyRequest | null = current ? { mode: current.mode, limits: current.limits } : null;
  for (const listener of listeners) listener(shown);
};

/**
 * Ask the person for this full-auto run's limits. Resolves with the confirmed `Limits`, or null when the person
 * cancelled — or when no dialog is mounted to ask (then the caller must not start full auto).
 * Requests are queued: a second ask while the dialog is open waits for the first answer.
 */
export function requestAutonomy(mode: 'auto', limits?: Limits): Promise<Limits | null> {
  if (listeners.size === 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    const ask: Ask = { mode, limits, resolve };
    if (current) waiting.push(ask);
    else {
      current = ask;
      emit();
    }
  });
}

/** The dialog's answer: `limits` when the person confirmed, null when they cancelled. */
export function answerAutonomy(limits: Limits | null): void {
  const ask = current;
  if (!ask) return;
  current = waiting.shift() ?? null;
  ask.resolve(limits);
  emit();
}

/** Subscribe the dialog to the request queue. Returns the unsubscribe. */
export function onAutonomyRequest(listener: Listener): () => void {
  listeners.add(listener);
  listener(current ? { mode: current.mode, limits: current.limits } : null);
  return () => {
    listeners.delete(listener);
  };
}

/* ── "remember this setup": the localStorage fallback for the file's `limitsMemory` ── */

const MEMORY_KEY = 'openfilm.plan.limits';

/** The limits the person asked to remember last time (localStorage fallback, used when the file has none yet), or null. */
export function loadRememberedLimits(): Limits | null {
  try {
    const raw = localStorage.getItem(MEMORY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Limits>;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    return {
      preset: parsed.preset === 'conservative' || parsed.preset === 'standard' || parsed.preset === 'open' || parsed.preset === 'none' ? parsed.preset : 'standard',
      videos: num(parsed.videos),
      dubs: num(parsed.dubs),
      tasks: num(parsed.tasks),
      minutes: num(parsed.minutes),
      fails: num(parsed.fails),
      askBeforePublish: parsed.askBeforePublish !== false,
    };
  } catch {
    return null;
  }
}

/**
 * Keep (checked) or drop (unchecked) this run's limits as "next time use these", in localStorage only — the durable
 * copy is the dialog's `{ op: 'setLimitsMemory' }` through the store; this one survives a refused apply.
 */
export function rememberLimits(limits: Limits | null): void {
  try {
    if (limits) localStorage.setItem(MEMORY_KEY, JSON.stringify(limits));
    else localStorage.removeItem(MEMORY_KEY);
  } catch {
    /* private mode or no storage: the memory just does not persist */
  }
}
