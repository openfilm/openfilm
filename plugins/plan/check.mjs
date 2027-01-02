// @ts-check
/**
 * What is wrong with a plan, if anything: a dependency that loops, one that names a task that is not there, a task
 * that can never start, the same id twice. Pure; run after an import, and from the command (`openfilm plan check`).
 */
import { cycleOf } from './graph.mjs';

/** @typedef {import('./graph.mjs').TaskLike} TaskLike */
/** @typedef {import('./graph.mjs').PlanLike} PlanLike */
/** @typedef {{ kind: 'cycle' | 'dangling' | 'unreachable' | 'dup', ids: string[], text: string }} Problem */
/**
 * @typedef {Object} CheckResult
 * @property {Problem[]} problems
 */

/**
 * A task that can never start: not done, and every road to it runs through a stuck task or a loop. Worked out to a
 * fixpoint: the stuck tasks never finish (the person must unstick them), a loop never finishes, and whatever waits
 * only on such tasks never starts.
 * @param {PlanLike} plan @param {string[]} cycleIds @returns {string[]}
 */
const neverStart = (plan, cycleIds) => {
  const tasks = (Array.isArray(plan?.tasks) ? plan.tasks : []).filter((t) => t && typeof t.id === 'string');
  const at = new Map(tasks.map((t) => [t.id, t]));
  const doomed = new Set([...cycleIds, ...tasks.filter((t) => t.status === 'stuck').map((t) => t.id)]);
  for (;;) {
    let moved = false;
    for (const task of tasks) {
      if (doomed.has(task.id) || task.status === 'done') continue;
      const deps = (Array.isArray(task.deps) ? task.deps : []).filter((d) => at.has(d) && d !== task.id);
      if (deps.length && deps.every((d) => doomed.has(d))) { doomed.add(task.id); moved = true; }
    }
    if (!moved) break;
  }
  return tasks.filter((t) => doomed.has(t.id) && !cycleIds.includes(t.id) && t.status !== 'stuck' && t.status !== 'done').map((t) => t.id);
};

/**
 * The plan's problems, each with the ids it names and one line saying what is wrong. A plan in good shape: none.
 * @param {PlanLike} plan @returns {CheckResult}
 */
export function checkPlan(plan) {
  const tasks = (Array.isArray(plan?.tasks) ? plan.tasks : []).filter((t) => t && typeof t.id === 'string');
  const ids = new Set(tasks.map((t) => t.id));
  /** @type {Problem[]} */
  const problems = [];
  const loop = cycleOf(plan);
  if (loop) {
    problems.push({ kind: 'cycle', ids: loop, text: `${loop.join(' → ')}: these tasks wait on each other, so none can start; break the loop` });
  }
  /** @type {string[][]} */
  const dangles = [];
  for (const task of tasks) {
    for (const dep of Array.isArray(task.deps) ? task.deps : []) {
      if (!ids.has(dep)) dangles.push([task.id, dep]);
    }
  }
  for (const [one, dep] of dangles) {
    problems.push({ kind: 'dangling', ids: [one, dep], text: `${one} waits on ${dep}, which is not in the plan; add it or drop the wire` });
  }
  const stuck = neverStart(plan, loop ?? []);
  if (stuck.length) {
    problems.push({ kind: 'unreachable', ids: stuck, text: `${stuck.join(', ')}: ${stuck.length === 1 ? 'this task can never start' : 'these tasks can never start'} — everything before ${stuck.length === 1 ? 'it' : 'them'} is stuck or in a loop` });
  }
  const seen = new Set();
  /** @type {string[]} */
  const dup = [];
  for (const task of tasks) {
    if (seen.has(task.id) && !dup.includes(task.id)) dup.push(task.id);
    seen.add(task.id);
  }
  if (dup.length) {
    problems.push({ kind: 'dup', ids: dup, text: `${dup.join(', ')}: ${dup.length === 1 ? 'this id is on two tasks' : 'these ids are each on two tasks'}; give one of them a new id` });
  }
  return { problems };
}
