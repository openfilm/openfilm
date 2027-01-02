// @ts-check
/**
 * What can start now, the next step and the counts — the same working on the page and in the command
 * (`openfilm plan ready`). Pure: a plan (or a file's plan) in, a ReadyInfo out; no clock but the one given, no I/O.
 *
 *   canStart  = status todo, not proposed, every dep done (or in review that does not hold its downstream), and the
 *               task's `startsAt` passed
 *   next      = the first of the ready: on the critical path first, then priority, then the shallowest layer, then id
 *   parallel  = greedy groups of the ready whose mutex keys (`graph.resourcesOf`) never meet
 *   warning   = work is left but nothing can start
 *
 * The brief is not a task: it is never in any of this.
 */
import { criticalPath, layers, resourcesOf, upstream } from './graph.mjs';

/** @typedef {import('./graph.mjs').TaskLike} TaskLike */
/** @typedef {import('./graph.mjs').PlanLike} PlanLike */
/** @typedef {{ ready: string[], parallel: string[][], blockedBy: Record<string, string[]>, next: string | null, critical: string[], progress: { done: number, total: number }, counts: { todo: number, doing: number, done: number, stuck: number, review: number, retro: number, proposed: number }, warning: string | null }} ReadyInfo */

/**
 * The plan as it stands: what an agent can take, what can run together, what waits on a stuck task, and what the
 * counts say. Proposed tasks (added by an agent, waiting for the person to put them on the board) are counted, but
 * never ready; done-without-a-person's-yes (`autoAccepted`) are the "retro" count.
 * @param {PlanLike} plan @param {Date} [now] @returns {ReadyInfo}
 */
export function readyOf(plan, now = new Date()) {
  const tasks = (Array.isArray(plan?.tasks) ? plan.tasks : []).filter((t) => t && typeof t.id === 'string');
  const at = new Map(tasks.map((t) => [t.id, t]));
  const layer = layers(plan);
  const critical = criticalPath(plan);
  const left = new Set(critical.filter((id) => at.get(id)?.status !== 'done'));
  /** a dep that does not hold its task back: done, or in review that does not block */
  const through = (/** @type {string} */ dep) => {
    const task = at.get(dep);
    if (!task) return true;
    return task.status === 'done' || (task.status === 'review' && task.blocksDownstream === false);
  };
  const canStart = (/** @type {TaskLike} */ task) =>
    task.status === 'todo' && task.proposed !== true && (Array.isArray(task.deps) ? task.deps : []).every(through)
    && (typeof task.startsAt !== 'string' || !task.startsAt || new Date(task.startsAt) <= now);
  /** @type {string[]} */
  const ready = tasks.filter(canStart).map((t) => t.id).sort((a, b) =>
    (Number(left.has(b)) - Number(left.has(a)))
    || (Number(at.get(b)?.priority ?? 0) - Number(at.get(a)?.priority ?? 0))
    || ((layer.get(a) ?? 0) - (layer.get(b) ?? 0))
    || (a < b ? -1 : a > b ? 1 : 0));
  /** greedy groups of the ready whose resources never meet */
  /** @type {{ keys: Set<string>, ids: string[] }[]} */
  const groups = [];
  for (const id of ready) {
    const keys = new Set(resourcesOf(/** @type {TaskLike} */ (at.get(id)), plan));
    const free = groups.find((g) => [...g.keys].every((k) => !keys.has(k)));
    if (free) {
      free.ids.push(id);
      for (const k of keys) free.keys.add(k);
    } else groups.push({ keys, ids: [id] });
  }
  /** task → the stuck tasks behind it */
  /** @type {Record<string, string[]>} */
  const blockedBy = {};
  for (const task of tasks) {
    if (task.status === 'done' || task.proposed === true) continue;
    const stuck = upstream(plan, task.id).filter((id) => at.get(id)?.status === 'stuck');
    if (stuck.length) blockedBy[task.id] = stuck;
  }
  const counts = { todo: 0, doing: 0, done: 0, stuck: 0, review: 0, retro: 0, proposed: 0 };
  let done = 0;
  for (const task of tasks) {
    if (task.proposed === true) counts.proposed++;
    switch (task.status) {
      case 'done':
        counts.done++;
        if (task.proposed !== true) done++;
        if (task.autoAccepted === true) counts.retro++;
        break;
      case 'doing': counts.doing++; break;
      case 'stuck': counts.stuck++; break;
      case 'review': counts.review++; break;
      default: counts.todo++;
    }
  }
  const open = counts.todo + counts.doing + counts.stuck + counts.review;
  const warning = open > 0 && ready.length === 0
    ? (counts.review > 0
      ? `work is left but nothing can start: ${counts.review} waiting for the person's review, the rest behind them`
      : 'work is left but nothing can start: a loop, or every open task waits on one that is stuck or in review')
    : null;
  return {
    ready,
    parallel: groups.filter((g) => g.ids.length).map((g) => g.ids),
    blockedBy,
    next: ready[0] ?? null,
    critical: critical.filter((id) => left.has(id)),
    progress: { done, total: tasks.filter((t) => t.proposed !== true).length },
    counts,
    warning,
  };
}
