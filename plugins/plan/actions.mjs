// @ts-check
/**
 * The plan's actions (plugin.json's `actions`; the shape of the canvas's): the file read (`read`, what
 * `openfilm plan` runs), what can start (`ready`), steps taken (`apply`), what is wrong (`check`), a task as the
 * agent gets it (`prompt`), and a plan in and out of Markdown and files (`import`, `export`). Pure file operations:
 * the folder the command runs in, or the project around it — never Studio started, never a folder turned into a
 * project by having a plan. An agent claims with `--by`; the desktop names it (`agentWho`) when it does not.
 */
import { resolve } from 'node:path';
import { agentWho, projectAround } from 'openfilm/plugin-command';
import { planOf, readFile, taskOf } from './plan-core.mjs';
import { readyOf } from './ready.mjs';
import { checkPlan } from './check.mjs';
import { applyToFile } from './apply.mjs';
import { taskPackage } from './package.mjs';
import { wordsFor } from './words.mjs';
import { runExport, defaultName } from './export.mjs';
import { runImport } from './import.mjs';

/** @typedef {{ project: string | null, folder: string, cwd: string, run: string, say: (line: string) => void }} Context */
/** @typedef {{ ok: boolean, lines: string[], data?: unknown, usage?: boolean }} Answer */
/** @typedef {{ id?: string, title?: string, stages?: string[], tasks?: Record<string, unknown>[] }} NamedPlan */

/**
 * The folder the plan is read and written in: the project the command runs in (or the nearest around it), else the
 * folder itself — a plain folder keeps its plan at its root and stays a plain folder.
 * @param {Context} context @returns {string}
 */
const rootOf = (context) => projectAround(context?.cwd ?? process.cwd()) ?? resolve(context?.cwd ?? process.cwd());

/** Who takes the steps, when the input does not say: the desktop names its agent. */
const whoOf = (/** @type {{ by?: unknown } | undefined} */ input) => {
  const said = typeof input?.by === 'string' && input.by.trim() ? input.by.trim() : undefined;
  return said ?? agentWho()?.agent ?? undefined;
};

/**
 * The plan named (an id or a title; nothing named: the person's current one), or why not.
 * @param {NonNullable<ReturnType<typeof readFile>>} file @param {unknown} named @returns {{ plan: NamedPlan } | { error: string }}
 */
const namedPlan = (file, named) => {
  const plan = planOf(file, typeof named === 'string' ? named : undefined);
  if (!plan) return { error: `no plan ${JSON.stringify(typeof named === 'string' ? named : '')} in this file; it has: ${file.plans.map((p) => `${p.id}${p.title ? ` ("${p.title}")` : ''}`).join(', ') || 'none'}` };
  return { plan };
};

/** The brief's lines, first in `ready`'s answer: the plan's ground rules, read before any task. */
const briefLines = (/** @type {{ title?: string, brief?: Record<string, unknown> }} */ plan) => {
  const brief = plan.brief ?? {};
  const said = ['style', 'pace', 'tech', 'plan', 'notes'].filter((f) => typeof brief[f] === 'string' && brief[f]);
  return [
    `Brief of "${plan.title ?? ''}" — the plan's ground rules, read before any task:`,
    ...(said.length ? said.map((f) => `  ${f}: ${brief[f]}`) : ['  (nothing written yet)']),
  ];
};

/** One task as a line of the ready list. */
const taskLine = (/** @type {Record<string, unknown>} */ task, /** @type {string[]} */ stages) => {
  const stage = typeof task.stage === 'number' && stages[task.stage] ? stages[task.stage] : task.stage;
  return `  ${task.id}  ${task.title ?? ''}  [${stage} · ${task.cat}${task.by ? ` · by ${task.by}` : ''}]`;
};

/**
 * The project's plan as JSON: version, rev, mode, and its plans. `plan`: which plan is `data.planId` (an id or a
 * title; without it the one the person has open).
 * @param {{ plan?: string } | undefined} input @param {Context} context @returns {Promise<Answer>}
 */
export async function read(input, context) {
  const root = rootOf(context);
  const file = await readFile(root);
  if (!file) {
    return { ok: true, lines: ['No plan here yet. Make one on the Plan workbench (or `openfilm plan import` a Markdown list); a plain folder keeps it as plan.json.'], data: { file: null, root } };
  }
  const picked = namedPlan(file, input?.plan);
  if ('error' in picked) return { ok: false, usage: true, lines: [picked.error] };
  const plan = picked.plan;
  const ready = readyOf(plan);
  return {
    ok: true,
    lines: [
      `Plan "${plan.title}" (${plan.id}), rev ${file.rev}: ${ready.progress.done}/${ready.progress.total} done, ${ready.counts.doing} in hand, ${ready.counts.review} in review, ${ready.counts.stuck} stuck.`,
      JSON.stringify(file, null, 2),
    ],
    data: { root, rev: file.rev, planId: plan.id, file },
  };
}

/**
 * Where the film is and what an agent can take: the brief first, then the counts, the tasks that can start (best
 * first), the next one, which run together, and which wait on a stuck task — with `rev`, the base steps are taken on.
 * @param {{ plan?: string } | undefined} input @param {Context} context @returns {Promise<Answer>}
 */
export async function ready(input, context) {
  const root = rootOf(context);
  const file = await readFile(root);
  if (!file) {
    return { ok: true, lines: ['No plan here yet: nothing to take. Make one on the Plan workbench, or `openfilm plan import` a Markdown list of tasks.'], data: { root, ready: null } };
  }
  const picked = namedPlan(file, input?.plan);
  if ('error' in picked) return { ok: false, usage: true, lines: [picked.error] };
  const plan = picked.plan;
  const ready = readyOf(plan);
  const lines = [
    ...briefLines(plan),
    '',
    `Plan "${plan.title}" (${plan.id}) at rev ${file.rev} — pass that as base when you apply steps.`,
    `Progress: ${ready.progress.done}/${ready.progress.total} done, ${ready.counts.todo} to do, ${ready.counts.doing} in hand, ${ready.counts.review} in review, ${ready.counts.stuck} stuck${ready.counts.proposed ? `, ${ready.counts.proposed} proposed (waiting for the person)` : ''}${ready.counts.retro ? `, ${ready.counts.retro} to look back over` : ''}.`,
  ];
  if (!ready.ready.length) {
    lines.push(ready.progress.done === ready.progress.total
      ? 'All done.'
      : `Nothing can start now${ready.warning ? `: ${ready.warning}` : '.'}`);
  } else {
    lines.push(`Can start (${ready.ready.length}, best first):`);
    lines.push(...ready.ready.map((id) => taskLine(plan.tasks.find((t) => t.id === id) ?? {}, plan.stages)));
    if (ready.next) {
      const next = plan.tasks.find((t) => t.id === ready.next);
      lines.push(`Next: ${ready.next} — ${next?.title ?? ''}. Take it with \`openfilm plan prompt ${ready.next}\` (it comes with the brief, the prompt, what counts as done and the inputs).`);
    }
    if (ready.parallel.length > 1) {
      lines.push(`Can run together: ${ready.parallel.map((g) => `(${g.join(', ')})`).join(' ')} — tasks that share a timeline or the project's files do not share a group.`);
    }
    const blocked = Object.entries(ready.blockedBy);
    if (blocked.length) {
      lines.push('Blocked by a stuck task:');
      for (const [id, stuck] of blocked) lines.push(`  ${id} waits on ${stuck.join(', ')}`);
    }
    if (ready.warning) lines.push(`Watch out: ${ready.warning}`);
  }
  return { ok: true, lines, data: { root, rev: file.rev, planId: plan.id, ready } };
}

/** The words for a taken batch. @param {ReturnType<typeof applyOps>} r @param {NamedPlan} plan @param {string | undefined} who @param {number} was @param {number} count */
const takenLines = (r, plan, who, was, count) => {
  if (r.noop) return [`Nothing to do: every step was already true of the plan (rev ${r.rev}).`];
  return [
    `Done on "${plan.title}": ${r.rebased
      ? `rebased — the plan had moved from rev ${was} the steps were written on; each step's own from held, taken on rev ${r.rev - 1}`
      : `all ${count} step${count === 1 ? '' : 's'} taken`} (rev ${was} → ${r.rev})${who ? `, by ${who}` : ''}. The person sees them on the board.`,
  ];
};

/**
 * Steps on the plan, all taken or none, and the file written: read, apply and write inside the kernel's
 * cross-process lock (`applyToFile`), so an `openfilm` beside Studio cannot write over this one. The person sees
 * the steps at once (the server tells the open pages when it takes them through its own route). Not ok on `stale`,
 * on a refused step, on no plan.
 * @param {{ steps?: unknown, plan?: string, base?: string | number, by?: string, lang?: string } | undefined} input @param {Context} context @returns {Promise<Answer>}
 */
export async function apply(input, context) {
  const steps = input?.steps;
  if (!Array.isArray(steps) || !steps.length) {
    return { ok: false, usage: true, lines: ['apply: steps is a list of steps, e.g. [{"op":"set","id":"t-…","field":"status","from":"todo","to":"doing"}] (as a command: a .json file holding the array, JSON, or - to read them)'] };
  }
  const root = rootOf(context);
  const file = await readFile(root);
  if (!file) return { ok: false, usage: true, lines: ['no plan here yet: nothing to apply steps to. Make one on the Plan workbench, or `openfilm plan import` a Markdown list.'] };
  const picked = namedPlan(file, input?.plan);
  if ('error' in picked) return { ok: false, usage: true, lines: [picked.error] };
  const who = whoOf(input);
  const result = await applyToFile(root, steps, { base: input?.base, by: who, plan: picked.plan.id });
  if (result.stale) {
    return {
      ok: false,
      lines: [result.reasons?.[0] ?? 'the plan changed since the steps were written', 'Send status writes and structural steps in two batches, and pass the rev you read as base.'],
      data: { root, ...result },
    };
  }
  if (!result.ok) return { ok: false, lines: result.reasons ?? ['the steps were refused'], data: { root, ...result } };
  return { ok: true, lines: takenLines(result, picked.plan, who, file.rev, steps.length), data: { root, ...result } };
}

/**
 * What is wrong with the plan, if anything: a loop, a wire to a task that is not there, a task that can never
 * start, an id twice. Not ok (exit 1) when there is something.
 * @param {{ plan?: string } | undefined} input @param {Context} context @returns {Promise<Answer>}
 */
export async function check(input, context) {
  const root = rootOf(context);
  const file = await readFile(root);
  if (!file) return { ok: false, usage: true, lines: ['no plan here yet: nothing to check.'] };
  const picked = namedPlan(file, input?.plan);
  if ('error' in picked) return { ok: false, usage: true, lines: [picked.error] };
  const { problems } = checkPlan(picked.plan);
  return {
    ok: problems.length === 0,
    lines: problems.length
      ? [`Plan "${picked.plan.title}" at rev ${file.rev}, ${problems.length} problem${problems.length === 1 ? '' : 's'}:`, ...problems.map((p) => `  ${p.kind}: ${p.text}`)]
      : [`Plan "${picked.plan.title}" at rev ${file.rev}: nothing wrong found.`],
    data: { root, rev: file.rev, planId: picked.plan.id, problems },
  };
}

/**
 * A task as the agent gets it: the brief, the task and its prompt, what counts as done, the inputs, the timeline.
 * `lang`: the labels' language (`zh-CN` or `en`); without it the package is in English.
 * @param {{ id?: string, plan?: string, lang?: string } | undefined} input @param {Context} context @returns {Promise<Answer>}
 */
export async function prompt(input, context) {
  const id = input?.id;
  if (typeof id !== 'string' || !/^t-[a-z2-7]{6}$/.test(id)) {
    return { ok: false, usage: true, lines: ['prompt: id is a task\'s id, t- and six characters (the ready list and the board show them)'] };
  }
  const root = rootOf(context);
  const file = await readFile(root);
  if (!file) return { ok: false, usage: true, lines: ['no plan here yet: no task to prompt for.'] };
  const picked = namedPlan(file, input?.plan);
  if ('error' in picked) return { ok: false, usage: true, lines: [picked.error] };
  const found = taskOf(file, id, picked.plan.id);
  if (!found) return { ok: false, usage: true, lines: [`there is no task ${id} on "${picked.plan.title}"`] };
  const words = input?.lang === 'zh-CN' ? wordsFor('zh-CN') : undefined;
  const pack = taskPackage(file, picked.plan.id, id, words);
  return { ok: true, lines: pack.text.split('\n'), data: { root, rev: file.rev, planId: picked.plan.id, ...pack } };
}

/**
 * A plan in from Markdown: lines matched to tasks by their id, new lines added, updates taken, what both sides
 * changed listed for the person; then `check` run and its problems said.
 * @param {{ markdown?: unknown, plan?: string, mode?: string } | undefined} input @param {Context} context @returns {Promise<Answer>}
 */
export async function importPlan(input, context) {
  const markdown = input?.markdown;
  if (typeof markdown !== 'string' || !markdown.trim()) {
    return { ok: false, usage: true, lines: ['import: markdown is the plan as a Markdown table or a list of tasks (as a command: a .md file, or - to read it)'] };
  }
  const root = rootOf(context);
  const mode = input?.mode === 'replace' ? 'replace' : input?.mode === undefined || input?.mode === 'merge' ? 'merge' : null;
  if (mode === null) return { ok: false, usage: true, lines: ['import: mode is merge (lines matched by id) or replace (the Markdown is the whole plan)'] };
  const done = await runImport(root, markdown, { plan: input?.plan, mode, by: whoOf(input) ?? 'person' });
  if (!done.ok) return { ok: false, lines: done.lines, data: { root, rows: done.rows, problems: done.problems, reasons: done.reasons } };
  return { ok: true, lines: done.lines, data: { root, rev: done.rev, noop: done.noop, rows: done.rows, problems: done.problems } };
}

/** The manifest names the action `import`; the module exports it under that name. */
export { importPlan as import };

/**
 * The plan out, as a file: a web page that opens anywhere, a Markdown table with a section per task, an SVG of the
 * board, or the JSON. Without `out`, the text is the answer.
 * @param {{ plan?: string, format?: string, out?: string, prompts?: boolean } | undefined} input @param {Context} context @returns {Promise<Answer>}
 */
export async function exportPlan(input, context) {
  const root = rootOf(context);
  const done = await runExport(root, {
    plan: input?.plan,
    format: typeof input?.format === 'string' ? input.format : undefined,
    out: typeof input?.out === 'string' ? input.out : undefined,
    prompts: input?.prompts !== false,
  });
  if (!done.ok) return { ok: false, lines: done.lines ?? ['the plan could not be exported'], data: { root } };
  if (done.path) return { ok: true, lines: [`Written to ${done.path} (${done.bytes} bytes).`], data: { root, path: done.path, bytes: done.bytes, planId: done.planId } };
  return { ok: true, lines: done.text?.split('\n') ?? [], data: { root, text: done.text, mermaid: done.mermaid, suggestedName: defaultName(typeof input?.format === 'string' ? input.format : 'html'), planId: done.planId } };
}

/** The manifest names the action `export`; the module exports it under that name. */
export { exportPlan as export };
