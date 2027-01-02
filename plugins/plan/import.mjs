// @ts-check
/**
 * A plan in from Markdown — the Node wrapper the `import` action runs. `markdown.mjs` parses and diffs; the
 * rows become steps taken on the plan all or none (`apply.mjs`): a new line is a task (its id kept, or a new one
 * made and written into the answer), an updated line is its fields; what both sides changed is listed for the
 * person to decide, never taken. New tasks are all added first and wired second (each wire an addDep step, which
 * checks for loops), so lines that point at each other land whatever order they come in. `check` runs afterwards
 * and the problems are part of the answer. The whole read-change-write holds the kernel's cross-process lock.
 */
import { planOf, mutateFile, newId, emptyFile } from './plan-core.mjs';
import { applyOps } from './apply.mjs';
import { checkPlan } from './check.mjs';

/**
 * @typedef {{ kind: 'new' | 'update' | 'same' | 'conflict', ref?: string, task?: Record<string, unknown>, incoming?: Record<string, unknown>, reasons?: string[] }} Row
 */

/** The fields a Markdown line can carry in; the ones an update changes (a field the line does not name is left as it is). */
const CARRIED = ['title', 'cat', 'sub', 'status', 'owner', 'ownerName', 'prompt', 'note', 'stage'];

/**
 * The plan imported from `markdown`. `plan`: which plan, by its id or title (none yet: one is made); `mode`:
 * `merge` (the default: lines matched to tasks by their id) or `replace` (the Markdown is the whole plan);
 * `by`: who the import is (an agent's adds wait for the person, the person's go straight on).
 * @param {string} root
 * @param {string} markdown
 * @param {{ plan?: string, mode?: string, by?: string }} [o]
 * @returns {Promise<{ ok: boolean, rev?: number, noop?: boolean, rows: Row[], problems: { kind: string, ids: string[], text: string }[], reasons?: string[], lines: string[], file?: object }>}
 */
export async function runImport(root, markdown, o = {}) {
  const md = await import('./markdown.mjs');
  let parsed;
  try { parsed = md.parseMarkdown(String(markdown ?? '')); } catch (e) {
    return { ok: false, rows: [], problems: [], lines: [`import: the Markdown could not be read: ${e instanceof Error ? e.message : String(e)}`] };
  }
  if (parsed.errors?.length) {
    return { ok: false, rows: [], problems: [], lines: ['import: the Markdown has problems nothing was taken from:', ...parsed.errors.map((/** @type {string} */ x) => `  ${x}`)] };
  }
  const incoming = Array.isArray(parsed.plan?.tasks) ? parsed.plan.tasks : [];
  const mode = o.mode === 'replace' ? 'replace' : 'merge';

  /** the summary lines the answer carries, whichever way the steps went */
  const saidOf = (/** @type {Row[]} */ rows, /** @type {{ id: string, title?: string }} */ targetPlan) => [
    `Imported to "${targetPlan.title ?? targetPlan.id}": ${rows.filter((r) => r.kind === 'new').length} new, ${rows.filter((r) => r.kind === 'update').length} updated, ${rows.filter((r) => r.kind === 'same').length} unchanged, ${rows.filter((r) => r.kind === 'conflict').length} left for the person (both sides changed).`,
    ...rows.filter((r) => r.kind === 'conflict').map((r) => `  conflict at ${r.ref ?? r.task?.id}: ${(r.reasons ?? []).join('; ')}`),
  ];

  /** the answer, built inside the lock (the fn itself answers the file to write, or null to write nothing) */
  /** @type {{ ok: boolean, rev?: number, noop?: boolean, rows: Row[], problems: { kind: string, ids: string[], text: string }[], reasons?: string[], lines: string[], file?: object } | undefined} */
  let answer;

  /** everything from the read on holds the lock; parsing and diffing the text needs no file */
  await mutateFile(root, (read) => {
    const file = read ?? emptyFile();
    const lines = [];
    let target = planOf(file, o.plan);
    /** nothing here yet: a plan for the import to land in */
    let created = null;
    if (!target) {
      created = {
        id: newId().replace('t-', 'p-'),
        title: (typeof parsed.plan?.title === 'string' && parsed.plan.title) || 'Imported plan',
        ...(Array.isArray(parsed.plan?.stages) && parsed.plan.stages.length ? { stages: parsed.plan.stages } : {}),
        brief: { style: '', pace: '', tech: '', plan: '', notes: '' },
        tasks: [],
      };
      file.plans.push(created);
      file.current = created.id;
      target = created;
    }
    const targetId = /** @type {string} */ (target.id);

    /** where a ref stands: this plan's tasks by their id and by their `externalRef` */
    const refOfTask = new Map();
    for (const t of target.tasks ?? []) {
      if (typeof t?.id === 'string') refOfTask.set(t.id, t.id);
      if (typeof t?.externalRef === 'string') refOfTask.set(t.externalRef, t.id);
    }
    const byRef = (/** @type {unknown} */ ref) => (typeof ref === 'string' ? refOfTask.get(ref) ?? null : null);

    /** @type {object[]} */
    let ops = [];
    /** @type {Row[]} */
    let rows = [];
    if (mode === 'replace') {
      for (const task of target.tasks ?? []) ops.push({ op: 'removeTask', id: task.id });
      /** ids for the incoming lines, so deps among them can be told */
      const ids = new Map(incoming.map((/** @type {Record<string, unknown>} */ one, i) => {
        const ref = typeof one.ref === 'string' ? one.ref : `#${i + 1}`;
        return [ref, (typeof one.id === 'string' && /^t-[a-z2-7]{6}$/.test(one.id)) ? one.id : newId()];
      }));
      /** @type {object[]} */
      const wires = [];
      incoming.forEach((/** @type {Record<string, unknown>} */ one) => {
        const ref = typeof one.ref === 'string' ? one.ref : `#${rows.length + 1}`;
        const task = { ...one, id: ids.get(ref), deps: [] };
        delete task.ref;
        for (const d of (Array.isArray(one.deps) ? one.deps : [])) {
          const dep = ids.get(d) ?? byRef(d);
          if (typeof dep === 'string' && dep !== task.id && !wires.some((w) => w.from === dep && w.to === task.id)) {
            wires.push({ op: 'addDep', from: dep, to: task.id });
          }
        }
        ops.push({ op: 'addTask', task });
        rows.push({ kind: 'new', ref: typeof one.ref === 'string' ? one.ref : undefined, task, incoming: one });
      });
      ops.push(...wires);
      lines.push(`Replace: the plan is what the Markdown says (${incoming.length} tasks).`);
    } else {
      const diff = md.diffImport(parsed, target);
      /* diffImport hands back the rows array itself; a `{ rows }` wrapper is accepted too */
      rows = Array.isArray(diff) ? diff : (Array.isArray(diff?.rows) ? diff.rows : []);
      /** new tasks get their ids before the steps are built, so deps that name a line's ref can be told */
      for (const row of rows) {
        if (row.kind !== 'new') continue;
        if (!row.task || typeof row.task.id !== 'string' || !row.task.id) row.task = { ...(row.task ?? {}), id: newId() };
        if (typeof row.ref === 'string') refOfTask.set(row.ref, /** @type {string} */ (row.task.id));
      }
      /** every new task first, then the updates, then the wires — a wire needs both of its tasks on the plan */
      const adds = [];
      const updates = [];
      /** @type {object[]} */
      const wires = [];
      const wired = (/** @type {string} */ from, /** @type {string} */ to, /** @type {string} */ op) => {
        if (!wires.some((w) => w.op === op && w.from === from && w.to === to)) wires.push({ op, from, to });
      };
      for (const row of rows) {
        const incomingTask = /** @type {Record<string, unknown>} */ (row.task ?? row.incoming ?? {});
        if (row.kind === 'new') {
          const task = { ...incomingTask, deps: [] };
          if (typeof row.ref === 'string') task.externalRef = row.ref;
          const said = Array.isArray(row.incoming?.deps) ? row.incoming.deps : (Array.isArray(row.task?.deps) ? row.task.deps : []);
          for (const d of (Array.isArray(said) ? said : [])) {
            const dep = byRef(d);
            if (typeof dep === 'string' && dep !== task.id) { wired(dep, /** @type {string} */ (task.id), 'addDep'); continue; }
            /* nothing answers the ref: it stays in the deps raw, and the addTask refuses the batch, all or none */
            if (typeof d === 'string' && d && d !== task.id && !task.deps.includes(d)) task.deps.push(d);
          }
          adds.push({ op: 'addTask', task });
        } else if (row.kind === 'update') {
          const have = byRef(row.ref) ?? (typeof incomingTask.id === 'string' && incomingTask.id ? incomingTask.id : null);
          const current = (target.tasks ?? []).find((t) => t?.id === have);
          if (!current) continue;
          for (const field of CARRIED) {
            if (incomingTask[field] === undefined) continue;
            if (JSON.stringify(incomingTask[field]) === JSON.stringify(current[field])) continue;
            updates.push({ op: 'set', id: current.id, field, from: current[field], to: incomingTask[field] });
          }
          if (Array.isArray(row.incoming?.deps) && row.incoming.deps.length) {
            const want = [];
            for (const d of row.incoming.deps) {
              const dep = byRef(d);
              if (typeof dep === 'string' && dep !== current.id && !want.includes(dep)) want.push(dep);
            }
            const now = Array.isArray(current.deps) ? current.deps : [];
            for (const dep of want) if (!now.includes(dep)) wired(dep, /** @type {string} */ (current.id), 'addDep');
            for (const dep of now) if (!want.includes(dep)) wired(dep, /** @type {string} */ (current.id), 'removeDep');
          }
        }
      }
      ops = [...adds, ...updates, ...wires];
    }

    const by = typeof o.by === 'string' && o.by ? o.by : 'person';
    if (!ops.length) {
      const problems = checkPlan(target).problems;
      answer = {
        ok: true, rev: file.rev, noop: true, rows, problems,
        lines: [...saidOf(rows, target), ...(problems.length ? ['check:', ...problems.map((p) => `  ${p.kind}: ${p.text}`)] : [])],
        file,
      };
      return null;
    }
    const result = applyOps(file, ops, { base: file.rev, by, plan: targetId });
    if (!result.ok) {
      answer = { ok: false, rev: result.rev, rows, problems: [], reasons: result.reasons, lines: ['import: nothing was taken, all or none:', ...(result.reasons ?? []).map((r) => `  ${r}`)] };
      return null;
    }
    const next = result.file ?? file;
    /** the ids the import made, for the answer */
    for (const row of rows) {
      if (row.kind === 'new' && row.task && !row.task.id) {
        const made = (next.plans.find((p) => p.id === targetId)?.tasks ?? []).find((t) => typeof t?.externalRef === 'string' && t.externalRef === row.ref);
        if (made) row.task.id = made.id;
      }
    }
    const planAfter = next.plans.find((p) => p.id === targetId);
    const { problems } = checkPlan(planAfter ?? { tasks: [] });
    answer = {
      ok: true,
      rev: result.rev,
      noop: result.noop === true,
      rows,
      problems,
      lines: [...saidOf(rows, planAfter ?? target), ...(problems.length ? ['check:', ...problems.map((p) => `  ${p.kind}: ${p.text}`)] : [])],
      file: next,
    };
    return next;
  });
  return /** @type {NonNullable<typeof answer>} */ (answer);
}
