// @ts-check
/**
 * The plan's dependency graph, as pure functions (browser-safe: imported by the page and by the command alike).
 * A plan is `{ tasks }`, each task naming the ids it waits on in `deps`. Ids that name no task in the plan are
 * ignored everywhere here (`check.mjs` is what reports them); a task that waits on itself is a cycle of one.
 * Nothing here reads the file, the clock or the network; order everywhere follows the tasks' order in the plan.
 */

/** Anything a graph function accepts as a task: the fields it reads. The rest of Task is carried, never read. */
/** @typedef {{ id: string, deps?: string[], status?: string, resources?: string[], outputs?: string[], [key: string]: unknown }} TaskLike */
/** @typedef {{ tasks?: TaskLike[] }} PlanLike */

/** The task types, as src/lib/cats.ts holds them (mirrored by hand: a .mjs cannot import .ts). */
export const PLAN_CATS = /** @type {const} */ (['plan', 'shoot', 'edit', 'fx', 'grade', 'sound', 'sub', 'deliver']);

/** The five states, as src/lib/cats.ts holds them. */
export const PLAN_STATUSES = /** @type {const} */ (['todo', 'doing', 'done', 'stuck', 'review']);

/** A task or plan id: the prefix and six characters of the base32 alphabet the ids are made of. */
export const ID_RE = /^[tp]-[a-z2-7]{6}$/;
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

/**
 * A new id: the prefix and six base32 characters, here from Math.random — the page and the templates make ids
 * before any file is touched, and what matters there is only that they are unique and of the right shape (the
 * Node side makes its ids from crypto bytes, in plan-core.mjs). Pure, so browser-safe modules can use it.
 * @param {string} prefix @returns {string}
 */
export const anId = (prefix) => {
  let out = prefix;
  for (let i = 0; i < 6; i++) out += BASE32[Math.floor(Math.random() * 32)];
  return out;
};

/** The project's shared files that hold `shared:project` (one writer at a time), as the plan names them. */
const SHARED_FILES = new Set(['.openfilm/settings.json', '.openfilm/markers.json', '.openfilm/subtitles.json']);

/** The ids of `plan`'s tasks, in the plan's order, first of a duplicate id winning. @param {PlanLike} plan */
const byId = (plan) => {
  /** @type {Map<string, TaskLike>} */
  const ids = new Map();
  for (const task of Array.isArray(plan?.tasks) ? plan.tasks : []) {
    if (task && typeof task.id === 'string' && !ids.has(task.id)) ids.set(task.id, task);
  }
  return ids;
};

/** The task's deps that name tasks of the plan (a self-dep kept: it is a cycle `check.mjs` reports). */
const depsOf = (/** @type {TaskLike} */ task, /** @type {Map<string, TaskLike>} */ ids) =>
  (Array.isArray(task.deps) ? task.deps : []).filter((d) => typeof d === 'string' && (ids.has(d) || d === task.id));

/**
 * Every task id behind `id`, transitively (what it waits on, and what those wait on); `id` itself not among them.
 * Unknown `id`, or nothing behind it: []. First-seen order, following each task's deps as they are listed.
 * @param {PlanLike} plan @param {string} id @returns {string[]}
 */
export function upstream(plan, id) {
  const ids = byId(plan);
  if (!ids.has(id)) return [];
  /** @type {string[]} */
  const out = [];
  const seen = new Set([id]);
  /** @type {string[]} */
  const at = [id];
  while (at.length) {
    const one = /** @type {string} */ (at.pop());
    for (const dep of depsOf(/** @type {TaskLike} */ (ids.get(one)), ids)) {
      if (seen.has(dep)) continue;
      seen.add(dep);
      out.push(dep);
      at.push(dep);
    }
  }
  return out;
}

/**
 * Every task that (transitively) waits on `id`; `id` itself not among them. Unknown `id`, or nothing downstream: [].
 * @param {PlanLike} plan @param {string} id @returns {string[]}
 */
export function downstream(plan, id) {
  const ids = byId(plan);
  if (!ids.has(id)) return [];
  /** @type {Map<string, string[]>} */
  const wire = new Map();
  for (const [one, task] of ids) {
    for (const dep of depsOf(task, ids)) {
      if (dep === one) continue;
      const list = wire.get(dep);
      if (list) list.push(one);
      else wire.set(dep, [one]);
    }
  }
  /** @type {string[]} */
  const out = [];
  const seen = new Set([id]);
  /** @type {string[]} */
  const at = [id];
  while (at.length) {
    const one = /** @type {string} */ (at.pop());
    for (const next of wire.get(one) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      out.push(next);
      at.push(next);
    }
  }
  return out;
}

/**
 * The plan's tasks in dependency order (each after everything it waits on), or null when a cycle makes that
 * impossible. Ties keep the plan's order.
 * @param {PlanLike} plan @returns {string[] | null}
 */
export function topoOrder(plan) {
  const ids = byId(plan);
  /** @type {Map<string, number>} */
  const waiting = new Map();
  for (const [one, task] of ids) waiting.set(one, depsOf(task, ids).filter((d) => d !== one).length);
  /** @type {Map<string, string[]>} */
  const frees = new Map();
  for (const [one, task] of ids) {
    for (const dep of depsOf(task, ids)) {
      if (dep === one) continue;
      const list = frees.get(dep);
      if (list) list.push(one);
      else frees.set(dep, [one]);
    }
  }
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const free = [...ids.keys()].filter((one) => waiting.get(one) === 0);
  while (free.length) {
    const one = /** @type {string} */ (free.shift());
    out.push(one);
    for (const next of frees.get(one) ?? []) {
      const left = (waiting.get(next) ?? 0) - 1;
      waiting.set(next, left);
      if (left === 0) free.push(next);
    }
  }
  return out.length === ids.size ? out : null;
}

/** Whether the plan has a cycle (a task that, through its deps, waits on itself). @param {PlanLike} plan */
export function hasCycle(plan) {
  return cycleOf(plan) !== null;
}

/**
 * One cycle's ids, in order around the loop (each waits on the next; the last on the first; a self-dep: `[id]`),
 * or null when the plan has no cycle. Which cycle is found first follows the plan's order, then each task's deps
 * as they are listed.
 * @param {PlanLike} plan @returns {string[] | null}
 */
export function cycleOf(plan) {
  const ids = byId(plan);
  /** 0 unvisited, 1 on the current path, 2 done */
  const mark = new Map([...ids.keys()].map((one) => [one, 0]));
  /** where each task was reached from, to walk the loop back out */
  const from = new Map();
  for (const start of ids.keys()) {
    if (mark.get(start) !== 0) continue;
    /** @type {string[]} */
    const path = [start];
    mark.set(start, 1);
    while (path.length) {
      const one = path[path.length - 1];
      const deps = depsOf(/** @type {TaskLike} */ (ids.get(one)), ids);
      const next = deps.find((d) => mark.get(d) === 0);
      if (next !== undefined) {
        mark.set(next, 1);
        from.set(next, one);
        path.push(next);
        continue;
      }
      /* a dep on the current path is a loop; every mark-1 task is on it */
      const looped = deps.find((d) => mark.get(d) === 1);
      if (looped !== undefined) {
        /** @type {string[]} */
        const loop = [looped];
        for (let at = one; at !== looped; at = from.get(at)) loop.push(at);
        return loop.reverse();
      }
      mark.set(one, 2);
      path.pop();
    }
  }
  return null;
}

/**
 * Each task's longest-path layer: a task with no deps in the plan sits at 0, one that waits on others one below the
 * deepest of them. Tasks a cycle holds take the layer they can (their placed deps' deepest plus one, else 0).
 * The column a card sits in on the board (layout.mjs).
 * @param {PlanLike} plan @returns {Map<string, number>}
 */
export function layers(plan) {
  const ids = byId(plan);
  /** @type {Map<string, number>} */
  const layer = new Map([...ids.keys()].map((one) => [one, -1]));
  for (;;) {
    const rest = [...ids.keys()].filter((one) => layer.get(one) === -1);
    if (!rest.length) break;
    let moved = false;
    for (const one of rest) {
      const deps = depsOf(/** @type {TaskLike} */ (ids.get(one)), ids).filter((d) => d !== one);
      const placed = deps.map((d) => /** @type {number} */ (layer.get(d)));
      if (!deps.length) { layer.set(one, 0); moved = true; }
      else if (placed.every((n) => n >= 0)) { layer.set(one, Math.max(...placed) + 1); moved = true; }
    }
    /* what a cycle holds stays unplaced for good */
    if (!moved) break;
  }
  for (const [one, n] of layer) if (n < 0) layer.set(one, 0);
  return layer;
}

/**
 * The longest chain of tasks by weight, the chain's first task first (each task in it before the tasks that wait on
 * it, as the plan orders the deps). `weightOf` weights a task; the default counts a done task as 0 and any other as
 * 1, so the chain is the longest stretch of work left. Ties keep the plan's order. A cycle is walked around (its
 * edges back onto the chain being walked are skipped), so a broken plan still answers.
 * @param {PlanLike} plan @param {(task: TaskLike) => number} [weightOf] @returns {string[]}
 */
export function criticalPath(plan, weightOf) {
  const ids = byId(plan);
  const weight = weightOf ?? ((/** @type {TaskLike} */ task) => (task.status === 'done' ? 0 : 1));
  /** best[a]: the heaviest chain that ends at a (a and everything behind it), counted from its first task */
  const best = new Map();
  /** take[a]: the dep of a that gave it, walked back out for the chain */
  const take = new Map();
  /** @type {(one: string, stack: Set<string>) => number} */
  const bestOf = (one, stack) => {
    const had = best.get(one);
    if (had !== undefined) return had;
    const task = /** @type {TaskLike} */ (ids.get(one));
    let top = -Infinity;
    let via = null;
    stack.add(one);
    for (const dep of depsOf(task, ids)) {
      if (dep === one || stack.has(dep)) continue;
      const worth = bestOf(dep, stack);
      if (worth > top) { top = worth; via = dep; }
    }
    stack.delete(one);
    const all = (top === -Infinity ? 0 : top) + weight(task);
    best.set(one, all);
    take.set(one, via);
    return all;
  };
  let top = -Infinity;
  let at = null;
  for (const one of ids.keys()) {
    const worth = bestOf(one, new Set());
    if (worth > top) { top = worth; at = one; }
  }
  /** @type {string[]} */
  const chain = [];
  while (at !== null) {
    chain.push(at);
    at = take.get(at);
  }
  return chain.reverse();
}

/**
 * The task's mutex keys: what else cannot run beside it. What the task declares (`resources`) wins; else its
 * outputs are read: a timeline's film.html holds that timeline (`film.html` → `timeline:main`,
 * `timelines/<n>/film.html` → `timeline:<n>`), and the project's shared files (`.openfilm/settings.json`,
 * `.openfilm/markers.json`, `.openfilm/subtitles.json`) and anything under `assets/` hold `shared:project`. Two
 * tasks that share a key cannot run together (`ready.mjs`).
 * @param {TaskLike} task @param {PlanLike} _plan @returns {string[]}
 */
export function resourcesOf(task, _plan) {
  if (Array.isArray(task.resources) && task.resources.length) {
    return task.resources.filter((r) => typeof r === 'string' && r);
  }
  /** @type {string[]} */
  const out = [];
  for (const path of Array.isArray(task.outputs) ? task.outputs : []) {
    if (typeof path !== 'string' || !path) continue;
    const at = path.replaceAll('\\', '/');
    let key = '';
    if (at === 'film.html') key = 'timeline:main';
    else {
      const part = /^timelines\/([^/]+)\/film\.html$/.exec(at);
      if (part) key = `timeline:${part[1]}`;
    }
    if (!key && (SHARED_FILES.has(at) || at.startsWith('assets/'))) key = 'shared:project';
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
}
