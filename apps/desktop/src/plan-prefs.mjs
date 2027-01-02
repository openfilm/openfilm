// @ts-check
/**
 * The plan's project-level preferences: the chat agent's mode ('quick' | 'goal') and how far it may go on its own
 * ('step' | 'human' | 'parallel' | 'auto'). The plan file is their only home (`mode` and `autonomy` on it), changed
 * through the plugin's own apply rules (`{ op: 'setMode' }`), never a preference store beside it.
 *
 * Also the capsule's counts (`summary`): done of total, what is in hand, what is stuck, and the next task's title —
 * read from the same file, so the chat's goal-mode capsule (goal mode, plan 6/17, the next step) is always what the board says.
 *
 * No Electron import; the file functions come from plugins/plan injected (`plan-core.mjs` readFile/writeFile,
 * `apply.mjs` applyOps, `ready.mjs` readyOf), so a test passes fakes.
 */

/**
 * @typedef {{ readFile: (root: string) => Promise<any> | any, writeFile: (root: string, file: any) => Promise<void> | void,
 *   applyOps: (file: any, ops: any[], opts?: { base?: number, by?: string, now?: Date }) => { ok: boolean, rev: number, file?: any, reasons?: string[], stale?: boolean },
 *   readyOf?: (plan: any, now?: Date) => { ready: string[], progress: { done: number, total: number }, counts?: Record<string, number> },
 *   now?: () => Date }} PlanPrefsDeps
 */

/**
 * Make the plan's preference reader/writer for one app run.
 * @param {PlanPrefsDeps} deps
 */
export function makePlanPrefs(deps) {
  const now = () => (deps.now ? deps.now() : new Date());

  /**
   * The plan of the file shown (its `current`, else the first).
   * @param {any} file
   */
  const planShown = (file) => {
    if (!file || !Array.isArray(file.plans) || !file.plans.length) return null;
    return file.plans.find((p) => p.id === file.current) ?? file.plans[0];
  };

  return {
    /**
     * The mode and autonomy of this project's plan file, as it is on disk.
     * @param {string} folder
     * @returns {Promise<{ mode?: string, autonomy?: string } | null>}
     */
    async read(folder) {
      const file = await deps.readFile(folder);
      if (!file) return null;
      return { mode: file.mode, autonomy: file.autonomy };
    },

    /**
     * Write mode and/or autonomy through the plugin's apply (`{ op: 'setMode' }`): the same rules as the page's own
     * apply — a stale base refuses (the file is read fresh here, so it is only the board's own pace that can race us).
     * @param {{ folder: string, mode?: string, autonomy?: string }} o
     */
    async setMode(o) {
      const file = await deps.readFile(o.folder);
      if (!file) throw new Error('This project has no plan file.');
      const ops = [];
      if (o.mode !== undefined && o.mode !== file.mode) ops.push({ op: 'setMode', mode: o.mode });
      if (o.autonomy !== undefined && o.autonomy !== file.autonomy) ops.push({ op: 'setMode', autonomy: o.autonomy });
      if (!ops.length) return { ok: true, file, mode: file.mode, autonomy: file.autonomy };
      const result = deps.applyOps(file, ops, { base: file.rev, by: 'person', now: now() });
      if (!result.ok || !result.file) {
        return { ok: false, reasons: result.reasons ?? ['the plan file said no'], file };
      }
      await deps.writeFile(o.folder, result.file);
      return { ok: true, file: result.file, mode: result.file.mode, autonomy: result.file.autonomy };
    },

    /**
     * The capsule's counts: done of total, in hand, stuck, waiting for review, and the next task's title.
     * @param {string} folder
     * @returns {Promise<{ ok: boolean, mode?: string, autonomy?: string, title?: string, planId?: string, done?: number, total?: number, doing?: number, stuck?: number, review?: number, proposed?: number, next?: string | null, nextTitle?: string | null }>}
     */
    async summary(folder) {
      const file = await deps.readFile(folder);
      if (!file) return { ok: false };
      const plan = planShown(file);
      if (!plan) return { ok: false, mode: file.mode, autonomy: file.autonomy };
      const ready = deps.readyOf ? deps.readyOf(plan, now()) : null;
      const counts = ready?.counts ?? {};
      const tally = { todo: 0, doing: 0, done: 0, stuck: 0, review: 0, proposed: 0 };
      for (const task of plan.tasks) {
        if (task.proposed) tally.proposed += 1;
        else if (tally[task.status] !== undefined) tally[task.status] += 1;
      }
      const nextId = ready?.next ?? null;
      const nextTask = nextId ? plan.tasks.find((t) => t.id === nextId) : null;
      return {
        ok: true,
        mode: file.mode,
        autonomy: file.autonomy,
        planId: plan.id,
        title: plan.title,
        done: ready?.progress.done ?? tally.done,
        total: ready?.progress.total ?? plan.tasks.length,
        doing: counts.doing ?? tally.doing,
        stuck: counts.stuck ?? tally.stuck,
        review: counts.review ?? tally.review,
        proposed: counts.proposed ?? tally.proposed,
        next: nextId,
        nextTitle: nextTask?.title ?? null,
      };
    },
  };
}
