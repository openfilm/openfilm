// @ts-check
/**
 * Steps on a plan, all taken or none — the one way anything (the page, the command, the runner) changes the file's
 * plans. Pure: the file in, an ApplyResult and the next file out; no I/O, no clock but the one given. The caller
 * writes the file (`plan-core.writeFile`, or `applyToFile` here, which holds the kernel's cross-process lock) and
 * turns the flags into words (`rebased`, `stale`, `noop`).
 *
 * Two batches (SKILL.md teaches it): steps that only change progress (a status, a claim, evidence, a heartbeat, and
 * the person's `show` — which plan the board shows — and `setLimitsMemory` — the full-auto limits to remember) go
 * even when the plan moved since they were written (`rebased` — each step's own `from` guards it); a step that
 * changes the plan's structure (tasks, wires, brief, mode, proposals) needs the exact revision it was written on,
 * else it is refused (`stale`) and the agent reads again. A step that is already true of the plan is a done step;
 * when every step is, nothing is written and the result says `noop`. A task is claimed by one `by` at a time; an
 * agent may add tasks (which the person puts on the board: `proposed`) and never deletes one or rewires one — it
 * asks, with a proposal.
 *
 * Nothing leaves `applyOps` that the file could not be read back from: every `set` is checked against a whitelist
 * of fields, each by its own type, and a batch is refused whole when the file it would leave does not parse.
 */
import { hasCycle, cycleOf, PLAN_CATS, PLAN_STATUSES } from './graph.mjs';
import { normalizeTask, OWNERS, SUBS, filePathOf, readFile, writeFile, parseFile, stringify } from './plan-core.mjs';
import { holding } from 'openfilm/kernel/server/atomic';

/** @typedef {import('./graph.mjs').TaskLike} TaskLike */
/** @typedef {{ id?: string, title?: string, tasks?: TaskLike[], brief?: Record<string, unknown>, stages?: string[], proposals?: unknown[] }} PlanLike */
/** @typedef {{ version?: number, rev?: number, mode?: string, autonomy?: string, plans?: PlanLike[], current?: string, limitsMemory?: unknown, runs?: unknown[] }} FileLike */
/** @typedef {{ op: string, [key: string]: unknown } | null | undefined} OpLike */
/** @typedef {{ ok: boolean, rev: number, rebased?: boolean, noop?: boolean, stale?: boolean, file?: FileLike, reasons?: string[], planId?: string }} ApplyResult */

/** The fields a status-ish `{ op: set }` may change (the progress a step's own `from` guards). */
const STATUS_FIELDS = ['status', 'by', 'claimAt', 'heartbeatAt', 'evidence', 'tries', 'why', 'autoAccepted'];
/** The fields a person's `{ op: set }` may change besides the progress ones — the task's own text and shape.
 *  Everything else is refused: `id` never changes, `deps` go through addDep and removeDep (they check for loops). */
const SET_FIELDS = ['title', 'cat', 'sub', 'stage', 'owner', 'ownerName', 'due', 'priority', 'note', 'prompt', 'review', 'proposed', 'checklist', 'acceptance', 'links'];
/** The ops that change the plan's shape rather than its progress. */
const STRUCTURAL_OPS = ['addTask', 'removeTask', 'addDep', 'removeDep', 'setBrief', 'propose', 'decide', 'setMode'];
/** The ops that change progress, or a person's file-level pick, but never the plans' shape: taken on an older revision. */
const STATUS_OPS = ['claim', 'release', 'evidence', 'heartbeat', 'show', 'setLimitsMemory'];
const MODES = ['quick', 'goal'];
const AUTONOMY = ['step', 'human', 'parallel', 'auto'];
const EVIDENCE_STATES = ['passed', 'saved', 'review'];
/** A task's first subcategory, by type, as src/lib/cats.ts holds them (mirrored by hand). */
const FIRST_SUB = { plan: 'write', shoot: 'shoot', edit: 'rough', fx: 'motion', grade: 'grade', sound: 'voice', sub: 'zh', deliver: 'review' };
const BRIEF_FIELDS = ['style', 'pace', 'tech', 'plan', 'notes'];
const ID_RE = /^t-[a-z2-7]{6}$/;
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

/** A new task id: `t-` and six base32 characters (never from the title, never reused). */
const defaultNewId = () => {
  let out = 't-';
  for (let i = 0; i < 6; i++) out += BASE32[Math.floor(Math.random() * 32)];
  return out;
};
/** A new proposal id, on the same alphabet. */
const newProposalId = () => {
  let out = 'pr-';
  for (let i = 0; i < 6; i++) out += BASE32[Math.floor(Math.random() * 32)];
  return out;
};

const isRecord = (/** @type {unknown} */ v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const same = (/** @type {unknown} */ a, /** @type {unknown} */ b) => JSON.stringify(a) === JSON.stringify(b);
const shown = (/** @type {unknown} */ v) => JSON.stringify(v) ?? 'nothing';

/**
 * Whether the step changes the plan's shape (refused on an older revision): the structural ops, and a `set` of any
 * field progress is not made of.
 * @param {OpLike} op @returns {boolean}
 */
export function isStructural(op) {
  if (!isRecord(op) || typeof op.op !== 'string') return false;
  if (STRUCTURAL_OPS.includes(op.op)) return true;
  return op.op === 'set' && !STATUS_FIELDS.includes(/** @type {string} */ (op.field));
}

/**
 * Whether the step changes progress only (taken even on an older revision, each step's `from` guarding it).
 * @param {OpLike} op @returns {boolean}
 */
export function isStatusOp(op) {
  if (!isRecord(op) || typeof op.op !== 'string') return false;
  if (STATUS_OPS.includes(op.op)) return true;
  return op.op === 'set' && STATUS_FIELDS.includes(/** @type {string} */ (op.field));
}

/**
 * The file after `ops`, all taken or none. `base`: the rev the steps were made on (the caller read it); `by`: who
 * takes them, when a step does not say; `now`: when; `plan`: which of the file's plans they address (an id, else the
 * current one); `newId`: where new task ids come from (tests pass one). Steps that only change progress are taken on
 * the current file with `rebased` said; a structural step on another revision is refused with `stale` and nothing
 * written; when every step is already true of the file, nothing is written and `noop` is said.
 * @param {FileLike} file @param {unknown} ops
 * @param {{ base?: number | string | null, by?: string, now?: Date | string, plan?: string, newId?: () => string }} [o]
 * @returns {ApplyResult}
 */
export function applyOps(file, ops, o = {}) {
  const rev = typeof file?.rev === 'number' && Number.isInteger(file.rev) ? file.rev : 0;
  const fail = (/** @type {string[]} */ reasons) => ({ ok: false, rev, reasons });
  if (!Array.isArray(ops) || !ops.length) {
    return fail(['ops: a list of steps, e.g. [{"op":"set","id":"t-…","field":"status","from":"todo","to":"doing"}]']);
  }
  if (!isRecord(file) || !Array.isArray(file.plans) || !file.plans.filter(isRecord).length) {
    return fail(['the file has no plan to take steps on']);
  }
  const plans = file.plans.filter(isRecord);
  const plan = (typeof o.plan === 'string' && plans.find((p) => p.id === o.plan))
    || plans.find((p) => p.id === file.current) || plans[0];
  const planId = /** @type {string} */ (plan.id);
  const structural = ops.some(isStructural);

  /* the revision the steps were made on */
  let base = rev;
  if (o.base !== undefined && o.base !== null && o.base !== '') {
    base = typeof o.base === 'number' ? o.base : Number(String(o.base).trim());
    if (!Number.isInteger(base)) return fail([`base: the rev you read the plan at, as openfilm plan printed it (got ${shown(o.base)})`]);
  } else if (structural) {
    return fail(['base: pass the rev you read the plan at (openfilm plan ready prints it as rev); steps that change the plan\'s structure are refused without it — send status writes and structural proposals in two batches']);
  }
  if (base !== rev && structural) {
    return {
      ok: false, stale: true, rev, file, planId,
      reasons: [`the plan changed since rev ${base} (now rev ${rev}): nothing was written. Read it again (openfilm plan ready or openfilm plan) and take the steps on what it says now, with its rev as base`],
    };
  }
  const rebased = base !== rev && !structural;

  const next = structuredClone(file);
  const work = /** @type {PlanLike} */ (next.plans.find((p) => p.id === planId) ?? plan);
  work.tasks = Array.isArray(work.tasks) ? work.tasks : [];
  const newId = o.newId ?? defaultNewId;
  const when = o.now instanceof Date ? o.now.toISOString() : (typeof o.now === 'string' && o.now ? o.now : new Date().toISOString());
  /** who takes the steps, when one does not say (an agent's name, or none: the person) */
  const batchBy = typeof o.by === 'string' && o.by.trim() ? o.by.trim() : undefined;
  const ids = () => new Map(work.tasks.filter(isRecord).map((t) => [/** @type {string} */ (t.id), t]));
  /** @type {string[]} */
  const reasons = [];
  let changed = 0;
  let noops = 0;
  /** a step that was already true of the plan */
  const done = () => { noops++; };
  const applied = () => { changed++; };
  const refuse = (/** @type {number} */ n, /** @type {string} */ why) => { reasons.push(`step ${n + 1}: ${why}`); };

  const taskOf = (/** @type {unknown} */ id) => (typeof id === 'string' ? ids().get(id) ?? null : null);
  /** an agent may add tasks and change progress, never delete one or rewire one: it asks, with a proposal */
  const gateStructure = (/** @type {number} */ n, /** @type {string | undefined} */ who, /** @type {string} */ what) => {
    if (who === undefined || who === 'person') return true;
    refuse(n, `an agent does not ${what}; ask with a step {"op":"propose","proposal":{…}} and the person decides`);
    return false;
  };

  ops.forEach((raw, n) => {
    if (!isRecord(raw) || typeof raw.op !== 'string') return refuse(n, 'a step is an object with an op');
    const op = /** @type {Record<string, any>} */ (raw);
    const by = typeof op.by === 'string' && op.by.trim() ? op.by.trim() : batchBy;
    const agent = by !== undefined && by !== 'person';

    if (op.op === 'set') {
      const task = taskOf(op.id);
      if (!task) return refuse(n, `there is no task ${shown(op.id)} here`);
      if (typeof op.field !== 'string' || !op.field) return refuse(n, 'set: field names what to change');
      const field = op.field;
      /* an agent changes progress only; the task's shape is the person's, or a proposal's */
      if (agent && !STATUS_FIELDS.includes(field)) {
        return refuse(n, `an agent does not change ${field} with a set; ask with a step {"op":"propose", ...} and the person decides`);
      }
      /* the shape of the plan is not a set's to change: an id never changes, wires go through their own steps */
      if (field === 'id') return refuse(n, 'set: a task\'s id never changes; remove the task and add another');
      if (field === 'deps') return refuse(n, 'set: deps go through addDep and removeDep steps, which check for loops');
      const current = task[field];
      const to = op.to;
      if (field === 'status' && !PLAN_STATUSES.includes(to)) return refuse(n, `status is one of ${PLAN_STATUSES.join(', ')} (got ${shown(to)})`);
      if ((field === 'by' || field === 'claimAt' || field === 'heartbeatAt') && to !== null && typeof to !== 'string') return refuse(n, `${field} is a name or a time, or null to clear it (got ${shown(to)})`);
      if (field === 'evidence' && !Array.isArray(to)) return refuse(n, 'evidence is a list');
      if (field === 'tries' && to !== null && (typeof to !== 'number' || !Number.isInteger(to))) return refuse(n, 'tries is a whole number');
      if (field === 'why' && to !== null && typeof to !== 'string') return refuse(n, 'why is a line of words, or null to clear it');
      if (field === 'autoAccepted' && typeof to !== 'boolean') return refuse(n, 'autoAccepted is true or false');
      if (!STATUS_FIELDS.includes(field)) {
        if (!SET_FIELDS.includes(field)) {
          return refuse(n, `set: field is one of ${[...STATUS_FIELDS, ...SET_FIELDS].join(', ')} (got ${shown(field)})`);
        }
        if ((field === 'title' || field === 'note' || field === 'due' || field === 'ownerName' || field === 'prompt') && to !== null && to !== undefined && typeof to !== 'string') {
          return refuse(n, `${field} is words, or nothing to clear it (got ${shown(to)})`);
        }
        if (field === 'cat' && !PLAN_CATS.includes(to)) return refuse(n, `cat is one of ${PLAN_CATS.join(', ')} (got ${shown(to)})`);
        if (field === 'sub') {
          const cat = typeof task.cat === 'string' ? task.cat : 'plan';
          const subs = SUBS[/** @type {keyof typeof SUBS} */ (cat)] ?? [];
          if (typeof to !== 'string' || !subs.includes(to)) return refuse(n, `sub is one of ${subs.join(', ')} for ${cat} (got ${shown(to)})`);
        }
        if (field === 'stage' && (typeof to !== 'number' || !Number.isInteger(to) || to < 0)) return refuse(n, 'stage is a stage number, 0 and up');
        if (field === 'priority' && to !== null && to !== undefined && (typeof to !== 'number' || !Number.isInteger(to))) return refuse(n, 'priority is a whole number');
        if (field === 'owner' && to !== null && to !== undefined && !OWNERS.includes(to)) return refuse(n, `owner is one of ${OWNERS.join(', ')} (got ${shown(to)})`);
        if ((field === 'review' || field === 'proposed') && typeof to !== 'boolean') return refuse(n, `${field} is true or false`);
        if ((field === 'checklist' || field === 'acceptance' || field === 'links') && !Array.isArray(to)) return refuse(n, `${field} is a list`);
      }
      if (op.from !== undefined && !same(op.from, current)) {
        if (same(to, current)) return done();
        return refuse(n, `${field} is ${shown(current)}, not ${shown(op.from)} as the step read it`);
      }
      if (same(to, current)) return done();
      if (to === null || to === undefined) delete task[field];
      else task[field] = structuredClone(to);
      /* a new type with the old type's subcategory left: the sub takes the new type's first, as a read would read it */
      if (field === 'cat' && typeof task.cat === 'string') {
        const subs = SUBS[/** @type {keyof typeof SUBS} */ (task.cat)] ?? [];
        if (task.sub !== undefined && !subs.includes(/** @type {string} */ (task.sub))) {
          task.sub = FIRST_SUB[/** @type {keyof typeof FIRST_SUB} */ (task.cat)];
        }
      }
      /* the task has to still be a task once the field is in: a value the read refuses is refused here, batch and all */
      try { normalizeTask({ ...task }, `task ${/** @type {string} */ (task.id)}`); }
      catch (/** @type {Error} */ e) { return refuse(n, e.message); }
      return applied();
    }

    if (op.op === 'claim') {
      if (!by) return refuse(n, 'claim: by (who you are, a name) is missing');
      const task = taskOf(op.id);
      if (!task) return refuse(n, `there is no task ${shown(op.id)} here`);
      if (task.status === 'doing') {
        if (task.by === by) return done();
        if (typeof task.by === 'string' && task.by) return refuse(n, `${task.id} is claimed by ${task.by}; ask them, or have the person release it`);
      } else if (task.status !== 'todo') {
        return refuse(n, `${task.id} is ${task.status}, not todo; only a todo task can be claimed`);
      }
      task.status = 'doing';
      task.by = by;
      task.claimAt = when;
      task.heartbeatAt = when;
      return applied();
    }

    if (op.op === 'release') {
      const task = taskOf(op.id);
      if (!task) return refuse(n, `there is no task ${shown(op.id)} here`);
      if (task.status !== 'doing') {
        if (task.status === 'todo' && !task.by) return done();
        return refuse(n, `${task.id} is ${task.status}, not doing; nothing to release`);
      }
      task.status = 'todo';
      delete task.by;
      delete task.claimAt;
      delete task.heartbeatAt;
      return applied();
    }

    if (op.op === 'evidence') {
      const task = taskOf(op.id);
      if (!task) return refuse(n, `there is no task ${shown(op.id)} here`);
      const one = op.evidence;
      if (!isRecord(one) || typeof one.what !== 'string' || !one.what) return refuse(n, 'evidence: { at, what, state } says what was done');
      const state = one.state === undefined ? 'saved' : one.state;
      if (!EVIDENCE_STATES.includes(state)) return refuse(n, `evidence state is one of ${EVIDENCE_STATES.join(', ')} (got ${shown(state)})`);
      task.evidence = Array.isArray(task.evidence) ? task.evidence : [];
      const at = typeof one.at === 'string' && one.at ? one.at : when;
      if (task.evidence.some((e) => isRecord(e) && e.at === at && e.what === one.what)) return done();
      task.evidence.push({ at, what: one.what, state, ...(by ? { by } : {}) });
      return applied();
    }

    if (op.op === 'heartbeat') {
      const task = taskOf(op.id);
      if (!task) return refuse(n, `there is no task ${shown(op.id)} here`);
      if (task.status !== 'doing') return done();
      if (task.heartbeatAt === when) return done();
      task.heartbeatAt = when;
      return applied();
    }

    if (op.op === 'addTask') {
      const given = op.task;
      if (!isRecord(given)) return refuse(n, 'addTask: task is the task to add, e.g. {"op":"addTask","task":{"title":"…","cat":"edit"}}');
      const task = structuredClone(given);
      if (typeof task.id === 'string' && task.id) {
        if (!ID_RE.test(task.id)) return refuse(n, `a task id is t- and six base32 characters (got ${shown(task.id)})`);
        if (taskOf(task.id)) return refuse(n, `there is a task ${task.id} on the plan already`);
      } else {
        let fresh = newId();
        while (taskOf(fresh)) fresh = newId();
        task.id = fresh;
      }
      if (!PLAN_CATS.includes(task.cat)) return refuse(n, `a task needs a cat, one of ${PLAN_CATS.join(', ')} (got ${shown(task.cat)})`);
      if (typeof task.sub !== 'string' || !task.sub) task.sub = FIRST_SUB[/** @type {keyof typeof FIRST_SUB} */ (task.cat)];
      if (!Array.isArray(task.deps)) task.deps = [];
      const missing = task.deps.filter((d) => !taskOf(d) || d === task.id);
      if (missing.length) return refuse(n, `${task.id} waits on ${missing.join(', ')}, which ${missing.length === 1 ? 'is not' : 'are not'} on the plan; add ${missing.length === 1 ? 'it' : 'them'} first`);
      if (typeof task.title !== 'string') task.title = task.title === undefined ? '' : String(task.title);
      /* a task an agent adds waits for the person to put it on the board; work starts from todo */
      if (agent) {
        task.proposed = true;
        task.addedBy = by;
      }
      task.status = 'todo';
      work.tasks.push(task);
      return applied();
    }

    if (op.op === 'removeTask') {
      if (!gateStructure(n, by, 'delete a task')) return;
      const task = taskOf(op.id);
      if (!task) return done();
      const id = /** @type {string} */ (task.id);
      work.tasks = work.tasks.filter((t) => t !== task);
      for (const other of work.tasks) {
        if (Array.isArray(other.deps) && other.deps.includes(id)) other.deps = other.deps.filter((d) => d !== id);
      }
      if (Array.isArray(work.proposals)) {
        work.proposals = work.proposals.filter((p) => !(isRecord(p) && p.kind === 'task' && p.taskId === id));
      }
      return applied();
    }

    if (op.op === 'addDep' || op.op === 'removeDep') {
      if (!gateStructure(n, by, 'rewire tasks')) return;
      const to = taskOf(op.to);
      const from = taskOf(op.from);
      if (!to || !from) return refuse(n, `${shown(!to ? op.to : op.from)} is not a task here`);
      if (to === from) return refuse(n, 'a task does not wait on itself');
      to.deps = Array.isArray(to.deps) ? to.deps : [];
      if (op.op === 'addDep') {
        if (to.deps.includes(/** @type {string} */ (from.id))) return done();
        const trying = structuredClone(work);
        const there = /** @type {TaskLike | undefined} */ (trying.tasks.find((t) => isRecord(t) && t.id === to.id));
        if (!there) return refuse(n, `${to.id} could not be checked for a loop; try again`);
        there.deps = [...there.deps, from.id];
        if (hasCycle(trying)) {
          const loop = cycleOf(trying) ?? [];
          return refuse(n, `this makes a loop (${loop.join(' → ')}): ${from.id} cannot wait on ${to.id} while ${to.id} leads back to it`);
        }
        to.deps.push(/** @type {string} */ (from.id));
        return applied();
      }
      if (!to.deps.includes(/** @type {string} */ (from.id))) return done();
      to.deps = to.deps.filter((d) => d !== from.id);
      return applied();
    }

    if (op.op === 'setBrief') {
      const brief = op.brief;
      if (!isRecord(brief)) return refuse(n, 'setBrief: brief holds the fields to change, e.g. {"op":"setBrief","brief":{"style":"…"}}');
      work.brief = isRecord(work.brief) ? work.brief : {};
      let any = false;
      for (const field of BRIEF_FIELDS) {
        if (!(field in brief)) continue;
        const to = typeof brief[field] === 'string' ? brief[field] : String(brief[field] ?? '');
        if (work.brief[field] === to) continue;
        work.brief[field] = to;
        any = true;
      }
      return any ? applied() : done();
    }

    if (op.op === 'propose') {
      const given = op.proposal;
      if (!isRecord(given)) return refuse(n, 'propose: proposal says what to change, e.g. {"op":"propose","proposal":{"kind":"prompt","taskId":"t-…","text":"…","reason":"…"}}');
      const kind = given.kind;
      if (kind !== 'task' && kind !== 'edge' && kind !== 'prompt') return refuse(n, `a proposal asks for a task, an edge or a prompt (got ${shown(kind)})`);
      const who = typeof given.by === 'string' && given.by ? given.by : by;
      if (!who) return refuse(n, 'a proposal says who asks (by)');
      const task = taskOf(given.taskId);
      if (!task) return refuse(n, `the proposal names ${shown(given.taskId)}, which is not a task here`);
      const add = Array.isArray(given.addDeps) ? given.addDeps : [];
      const cut = Array.isArray(given.removeDeps) ? given.removeDeps : [];
      const unknown = [...add, ...cut].filter((d) => !taskOf(d) || d === given.taskId);
      if (unknown.length) return refuse(n, `the proposal wires ${unknown.join(', ')}, which ${unknown.length === 1 ? 'is not' : 'are not'} tasks here`);
      work.proposals = Array.isArray(work.proposals) ? work.proposals : [];
      const open = /** @type {Record<string, any>[]} */ (work.proposals.filter(isRecord));
      if (typeof given.id === 'string' && given.id && open.some((p) => p.id === given.id)) return done();
      if (open.some((p) => p.kind === kind && p.taskId === given.taskId && p.text === given.text
        && same(p.addDeps ?? [], add) && same(p.removeDeps ?? [], cut))) return done();
      work.proposals.push({
        id: (typeof given.id === 'string' && given.id) ? given.id : newProposalId(),
        by: who,
        at: (typeof given.at === 'string' && given.at) ? given.at : when,
        kind, taskId: given.taskId,
        ...(add.length ? { addDeps: add } : {}),
        ...(cut.length ? { removeDeps: cut } : {}),
        ...(typeof given.text === 'string' ? { text: given.text } : {}),
        ...(typeof given.reason === 'string' ? { reason: given.reason } : {}),
      });
      return applied();
    }

    if (op.op === 'decide') {
      if (agent) return refuse(n, 'the person decides a proposal (on the plan\'s inbox); an agent asks with propose');
      work.proposals = Array.isArray(work.proposals) ? work.proposals : [];
      const id = op.proposal;
      const at = work.proposals.findIndex((p) => isRecord(p) && p.id === id);
      if (at < 0) return refuse(n, `there is no proposal ${shown(id)} here (it may be decided already)`);
      const proposal = /** @type {Record<string, any>} */ (work.proposals[at]);
      const task = taskOf(proposal.taskId);
      if (op.accept === true) {
        if (task) {
          if (proposal.kind === 'task') {
            task.proposed = false;
          } else if (proposal.kind === 'prompt' && typeof proposal.text === 'string') {
            task.prompt = proposal.text;
          } else if (proposal.kind === 'edge') {
            task.deps = Array.isArray(task.deps) ? task.deps : [];
            const adding = (Array.isArray(proposal.addDeps) ? proposal.addDeps : []).filter((d) => taskOf(d) && !task.deps.includes(d));
            /* the same loop check an addDep step gets: an accepted proposal that closes a loop is refused,
               all or none — the person can only take it back to the inbox, not wire a dead plan */
            const trying = structuredClone(work);
            const shadow = /** @type {TaskLike | undefined} */ (trying.tasks.find((t) => isRecord(t) && t.id === task.id));
            if (!shadow) return refuse(n, `${task.id} could not be checked for a loop; try again`);
            shadow.deps = [...(Array.isArray(shadow.deps) ? shadow.deps : []), ...adding];
            if (hasCycle(trying)) {
              const loop = cycleOf(trying) ?? [];
              return refuse(n, `accepting this makes a loop (${loop.join(' → ')}): ${task.id} cannot wait on ${adding.join(', ')} while one of them leads back to it; refuse it, or fix the plan first`);
            }
            for (const dep of adding) task.deps.push(dep);
            task.deps = task.deps.filter((d) => !(Array.isArray(proposal.removeDeps) && proposal.removeDeps.includes(d)));
          }
        }
      } else if (proposal.kind === 'task' && task) {
        work.tasks = work.tasks.filter((t) => t !== task);
      }
      work.proposals.splice(at, 1);
      return applied();
    }

    if (op.op === 'setMode') {
      if (op.mode === undefined && op.autonomy === undefined) return refuse(n, 'setMode: mode (quick or goal), autonomy (step, human, parallel or auto), or both');
      let did = false;
      if (op.mode !== undefined) {
        if (!MODES.includes(op.mode)) return refuse(n, `mode is quick or goal (got ${shown(op.mode)})`);
        if (next.mode !== op.mode) { next.mode = op.mode; did = true; }
      }
      if (op.autonomy !== undefined) {
        if (!AUTONOMY.includes(op.autonomy)) return refuse(n, `autonomy is one of ${AUTONOMY.join(', ')} (got ${shown(op.autonomy)})`);
        if (next.autonomy !== op.autonomy) { next.autonomy = op.autonomy; did = true; }
      }
      return did ? applied() : done();
    }

    if (op.op === 'show') {
      if (agent) return refuse(n, 'an agent does not switch which plan the board shows; the person picks it (the switcher, or the plan\'s POST /show)');
      if (typeof op.plan !== 'string' || !op.plan) return refuse(n, 'show: plan is the id of the plan to show, e.g. {"op":"show","plan":"p-xxxxxx"}');
      if (!plans.some((p) => p.id === op.plan)) {
        return refuse(n, `there is no plan ${shown(op.plan)} here (the file has ${plans.map((p) => p.id).join(', ') || 'none'})`);
      }
      if (next.current === op.plan) return done();
      next.current = op.plan;
      return applied();
    }

    if (op.op === 'setLimitsMemory') {
      if (agent) return refuse(n, 'an agent does not set the limits the person asked to remember; the person sets them (the autonomy dialog)');
      if (!isRecord(op.limits)) {
        return refuse(n, 'setLimitsMemory: limits is the limits object to remember, e.g. {"op":"setLimitsMemory","limits":{"preset":"standard","videos":2,"dubs":1,"tasks":6,"minutes":60,"fails":2,"askBeforePublish":true}}');
      }
      if (same(next.limitsMemory, op.limits)) return done();
      next.limitsMemory = structuredClone(op.limits);
      return applied();
    }

    refuse(n, `op is one of set, addTask, removeTask, addDep, removeDep, setBrief, claim, release, evidence, propose, decide, setMode, show, setLimitsMemory, heartbeat (got ${shown(op.op)})`);
  });

  if (reasons.length) return { ok: false, rev, reasons };
  if (!changed) return { ok: true, rev, noop: true, file: next, planId };
  /* the last gate: the file as the steps would leave it has to read back whole, or the whole batch is refused —
     a written file the page, the command and the runner could never open again is the one thing that may not happen */
  try { parseFile(stringify(next)); }
  catch (/** @type {Error} */ e) {
    return { ok: false, rev, reasons: [`the steps would leave the file unreadable (${e.message}); nothing was written`] };
  }
  next.rev = rev + 1;
  return { ok: true, rev: next.rev, file: next, planId, ...(rebased ? { rebased: true } : {}) };
}

/**
 * Steps applied to the file on disk, under the kernel's cross-process file lock: read, apply all or none, write —
 * with nothing between (the page, an `openfilm` beside Studio, the runner) reading the same rev and writing over
 * it. The answer is `applyOps`'s: `stale` when a structural batch was made on another revision (nothing written),
 * `noop` when every step already held, `rev` the revision after. The caller tells the open pages when it took
 * (Studio's `emit`), as the server route does.
 * @param {string} root @param {unknown} ops
 * @param {{ base?: number | string | null, by?: string, now?: Date | string, plan?: string, newId?: () => string }} [o]
 * @returns {Promise<ApplyResult>}
 */
export async function applyToFile(root, ops, o = {}) {
  return holding(filePathOf(root), async () => {
    const file = await readFile(root);
    if (!file) return { ok: false, rev: 0, reasons: ['no plan here yet: nothing to apply steps to'] };
    const result = applyOps(file, ops, o);
    if (!result.ok || result.noop || !result.file) return result;
    await writeFile(root, result.file);
    return result;
  });
}

/**
 * The plan file merged three ways (the kernel's history: an agent's turn undone takes its changes out of what is
 * there now): by its plans, tasks and proposals, each by its id, and each other field by value — one only `now`
 * changed (from `base`) is now's; one only `found` differs is found's; one both changed is now's (`clash`). A
 * task's `deps` list merges as a set (what either side added is kept; what either side cut is cut). Text written
 * as `now` is. Null when one side is not a plan file.
 * @param {string} base @param {string} now @param {string} found @returns {{ text: string, clash: boolean } | null}
 */
export function mergeFile(base, now, found) {
  /** @type {unknown[]} */
  let read;
  try { read = [base, now, found].map((text) => JSON.parse(text)); } catch { return null; }
  if (!read.every(isRecord)) return null;
  const [b, o, t] = read;
  let clash = false;
  const pick = (/** @type {unknown} */ was, /** @type {unknown} */ ours, /** @type {unknown} */ theirs) => {
    if (same(ours, was)) return theirs;
    if (same(theirs, was) || same(ours, theirs)) return ours;
    clash = true;
    return ours;
  };
  const idList = (/** @type {unknown} */ v) => Array.isArray(v) && (v.length === 0 || v.every((x) => isRecord(x) && typeof x.id === 'string'));
  /** @type {(key: string, was: unknown, ours: unknown, theirs: unknown) => unknown} */
  const mergeValue = (key, was, ours, theirs) => {
    if (key === 'deps' && [was, ours, theirs].every((x) => x === undefined || Array.isArray(x))) {
      const inList = (/** @type {unknown[] | undefined} */ v) => new Set((v ?? []).filter((x) => typeof x === 'string'));
      const wasIn = inList(was), oursIn = inList(ours), theirsIn = inList(theirs);
      /** @type {string[]} */
      const out = [];
      const keep = (/** @type {unknown} */ x) => {
        if (typeof x === 'string' && !out.includes(x)) out.push(x);
      };
      /* what either side cut goes; what either side added stays */
      for (const x of Array.isArray(was) ? was : []) if (oursIn.has(x) && theirsIn.has(x)) keep(x);
      for (const x of Array.isArray(ours) ? ours : []) if (!wasIn.has(x)) keep(x);
      for (const x of Array.isArray(theirs) ? theirs : []) if (!wasIn.has(x)) keep(x);
      return out;
    }
    if (idList(was) && idList(ours) && idList(theirs)) {
      const at = (/** @type {unknown[] | undefined} */ v) => new Map((v ?? []).filter((x) => isRecord(x)).map((x) => [/** @type {{ id: string }} */ (x).id, x]));
      const [B, O, T] = [at(was), at(ours), at(theirs)];
      /** @type {unknown[]} */
      const list = [];
      for (const id of new Set([...O.keys(), ...T.keys(), ...B.keys()])) {
        const one = mergeValue(key, B.get(id), O.get(id), T.get(id));
        if (one !== undefined) list.push(one);
      }
      return list;
    }
    if ([was, ours, theirs].every((x) => x === undefined || isRecord(x))) {
      const W = /** @type {Record<string, unknown>} */ (isRecord(was) ? was : {});
      const O = /** @type {Record<string, unknown>} */ (isRecord(ours) ? ours : {});
      const T = /** @type {Record<string, unknown>} */ (isRecord(theirs) ? theirs : {});
      /** @type {Record<string, unknown>} */
      const out = {};
      for (const field of new Set([...Object.keys(O), ...Object.keys(T), ...Object.keys(W)])) {
        const v = mergeValue(field, W[field], O[field], T[field]);
        if (v !== undefined) out[field] = v;
      }
      return out;
    }
    return pick(was, ours, theirs);
  };
  const out = mergeValue('', b, o, t);
  const indent = /^\{\n( +|\t)/.exec(now)?.[1];
  return { text: `${JSON.stringify(out, null, indent)}${now.endsWith('\n') ? '\n' : ''}`, clash };
}
