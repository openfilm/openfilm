/**
 * Thin hooks over the store, for the panels and cards that all read it (lib/store.ts has the store and
 * `usePlanStore`): the plan shown, its tasks, this project's and the others' plans for the switcher.
 */
import { usePlanStore } from './store';
import type { Plan, ProjectSummary, Task } from './types';

/** The plan shown, or null (none yet, or the file has none). */
export function usePlan(): Plan | null {
  return usePlanStore((store) => store.plan);
}

/* A stable empty list: the selector must return the same value between changes, and a fresh `[]` each call would
   make useSyncExternalStore re-render in a loop while no plan is shown. */
const NO_TASKS: readonly Task[] = [];

/** The plan's tasks, in the file's order. */
export function useTasks(): readonly Task[] {
  return usePlanStore((store) => store.plan?.tasks ?? NO_TASKS);
}

/** This project and the others, for the switcher's list of all projects. */
export function useProjectPlans(): readonly ProjectSummary[] {
  return usePlanStore((store) => store.projects);
}
