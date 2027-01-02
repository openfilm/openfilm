// @ts-check
/**
 * The file: a project's `.openfilm/plan.json` (a plain folder's `plan.json`, where OpenFilm is not). One file holds
 * several plans; a plan is tasks wired by deps and one brief (the ground rules — not a task, no wires, no progress).
 * Parsing validates and fills defaults or throws with the first line saying what is wrong; writes are atomic
 * (`writeAtomic` of `openfilm/plugin-server`, so Studio tells an agent's write to its turn). How the board is looked
 * at (`yBias`, zoom, the collapsed state) is another file, `.openfilm/plan-view.json` — never in `rev`, so the
 * person dragging a card never voids an agent's steps. Node only (the page reads through the plugin's server).
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { writeAtomic, readStore, isProjectFolder } from 'openfilm/plugin-server';
import { holding } from 'openfilm/kernel/server/atomic';

/** @typedef {{ id: string, text: string, done: boolean }} ChecklistItem */
/** @typedef {{ id: string, text: string, by: string, passed: boolean | null }} AcceptanceItem */
/** @typedef {{ at: string, what: string, state: string, by?: string }} Evidence */
/** @typedef {{ id: string, by: string, at: string, kind: string, taskId: string, addDeps?: string[], removeDeps?: string[], text?: string, reason?: string }} Proposal */
/** @typedef {{ id: string, title: string, template?: string, stages: string[], brief: Record<string, string>, tasks: Record<string, unknown>[], proposals?: Proposal[] }} Plan */
/** @typedef {{ version: 1, rev: number, mode: string, autonomy: string, plans: Plan[], current: string, limitsMemory?: Record<string, unknown>, runs?: unknown[] }} PlanFile */
/** @typedef {{ collapsed: boolean, zoom: number, pan: { x: number, y: number }, yBias: Record<string, number>, outline: boolean, minimap: boolean, critical: boolean, hand: boolean, filter: string, catFilter: string[] }} ViewState */

/** Where the plan file lives in a project (a plain folder holds it at its root). */
export const PLAN_PATH = '.openfilm/plan.json';
/** Where how the board is looked at lives (never in `rev`). */
export const VIEW_PATH = '.openfilm/plan-view.json';

/** The five states, the eight types and the mode/autonomy/owner values, as src/lib/cats.ts and src/lib/types.ts hold them (mirrored by hand: a .mjs cannot import .ts). */
export const STATUSES = /** @type {const} */ (['todo', 'doing', 'done', 'stuck', 'review']);
export const CAT_KEYS = /** @type {const} */ (['plan', 'shoot', 'edit', 'fx', 'grade', 'sound', 'sub', 'deliver']);
export const MODES = /** @type {const} */ (['quick', 'goal']);
export const AUTONOMY = /** @type {const} */ (['step', 'human', 'parallel', 'auto']);
export const OWNERS = /** @type {const} */ (['me', 'agent', 'external', 'outsource']);
export const EVIDENCE_STATES = /** @type {const} */ (['passed', 'saved', 'review']);
export const PROPOSAL_KINDS = /** @type {const} */ (['task', 'edge', 'prompt']);
export const LIMIT_PRESETS = /** @type {const} */ (['conservative', 'standard', 'open', 'none']);
/** A type's first subcategory, as cats.ts orders them. */
export const FIRST_SUB = { plan: 'write', shoot: 'shoot', edit: 'rough', fx: 'motion', grade: 'grade', sound: 'voice', sub: 'zh', deliver: 'review' };
/** The subcategories of each type, as cats.ts holds them (mirrored by hand). */
export const SUBS = {
  plan: /** @type {const} */ (['write', 'board', 'research', 'brief']),
  shoot: /** @type {const} */ (['shoot', 'collect', 'sort']),
  edit: /** @type {const} */ (['rough', 'fine', 'broll']),
  fx: /** @type {const} */ (['motion', 'sticker', 'comp']),
  grade: /** @type {const} */ (['grade', 'look']),
  sound: /** @type {const} */ (['voice', 'music', 'mix']),
  sub: /** @type {const} */ (['zh', 'en', 'soft']),
  deliver: /** @type {const} */ (['review', 'export', 'publish']),
};
/** The default stage keys, as cats.ts DEFAULT_STAGES holds them (i18n keys `plugin.plan.stage.<key>`). */
export const DEFAULT_STAGES = /** @type {const} */ (['prep', 'footage', 'post', 'deliver']);
const BRIEF_FIELDS = ['style', 'pace', 'tech', 'plan', 'notes'];
const ID_RE = /^[tp]-[a-z2-7]{6}$/;
const TASK_RE = /^t-[a-z2-7]{6}$/;
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

const isRecord = (/** @type {unknown} */ v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = (/** @type {unknown} */ v) => (typeof v === 'string' ? v : (v === undefined || v === null ? undefined : String(v)));
const int = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isInteger(v) ? v : undefined);
const bool = (/** @type {unknown} */ v) => (typeof v === 'boolean' ? v : undefined);
const list = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : undefined);
const oneOf = (/** @type {unknown} */ v, /** @type {readonly string[]} */ all) => (typeof v === 'string' && all.includes(v) ? v : undefined);

/** A new id: prefix and six base32 characters (crypto's bytes; 256 folds over 32 exactly, so no bias). @param {string} prefix */
const anId = (prefix) => {
  let out = prefix;
  for (const byte of randomBytes(6)) out += BASE32[byte % 32];
  return out;
};

/** A new task id: `t-` and six base32 characters, made when the task is, never reused. @returns {string} */
export const newId = () => anId('t-');
/** A new plan id: `p-` and six. @returns {string} */
export const newPlanId = () => anId('p-');

/** The file as it is when nothing is there yet. @returns {PlanFile} */
export const emptyFile = () => ({ version: 1, rev: 0, mode: 'quick', autonomy: 'step', plans: [], current: '', runs: [] });

/** The text as it is written: two spaces, one newline at the end. @param {PlanFile} file */
export const stringify = (file) => `${JSON.stringify(file, null, 2)}\n`;

/** An item of a checklist or the acceptance with its id filled. @param {unknown[]} items @param {string} mark */
const itemsWithIds = (items, mark) => items.map((one, i) => {
  const item = isRecord(one) ? { ...one } : { text: String(one ?? '') };
  return { ...item, id: (typeof item.id === 'string' && item.id) ? item.id : `${mark}${i + 1}` };
});

/**
 * One task, validated and defaulted: throws when a closed field holds what it cannot (the first line says what).
 * @param {unknown} given @param {string} where @returns {Record<string, unknown>}
 */
export function normalizeTask(given, where) {
  const bad = (/** @type {string} */ why) => { throw new Error(`${where}: ${why}`); };
  if (!isRecord(given)) bad('a task is an object');
  const task = { ...given };
  if (task.id === undefined || task.id === null || task.id === '') task.id = newId();
  else if (typeof task.id !== 'string' || !TASK_RE.test(task.id)) bad(`id is t- and six base32 characters (got ${JSON.stringify(task.id)})`);
  if (str(task.title) === undefined) task.title = '';
  else task.title = str(task.title);
  if (!CAT_KEYS.includes(/** @type {any} */ (task.cat))) bad(`cat is one of ${CAT_KEYS.join(', ')} (got ${JSON.stringify(task.cat)})`);
  task.sub = SUBS[/** @type {keyof typeof SUBS} */ (task.cat)].includes(task.sub) ? task.sub : FIRST_SUB[/** @type {keyof typeof FIRST_SUB} */ (task.cat)];
  task.stage = int(task.stage) ?? 0;
  if (task.status !== undefined && task.status !== null && !STATUSES.includes(/** @type {any} */ (task.status))) {
    bad(`status is one of ${STATUSES.join(', ')} (got ${JSON.stringify(task.status)})`);
  }
  task.status = oneOf(task.status, STATUSES) ?? 'todo';
  task.deps = list(task.deps) ?? [];
  for (const field of ['note', 'due', 'ownerName', 'prompt', 'by', 'claimAt', 'heartbeatAt', 'why', 'startsAt', 'timeline', 'externalRef', 'versionId', 'addedBy']) {
    const v = str(task[field]);
    if (v === undefined) delete task[field];
    else task[field] = v;
  }
  if (task.owner !== undefined && !OWNERS.includes(/** @type {any} */ (task.owner))) {
    bad(`owner is one of ${OWNERS.join(', ')} (got ${JSON.stringify(task.owner)})`);
  }
  if (task.checklist !== undefined) {
    if (!Array.isArray(task.checklist)) bad('checklist is a list');
    task.checklist = itemsWithIds(task.checklist, 'c').map((/** @type {Record<string, unknown>} */ one) => ({
      id: one.id, text: str(one.text) ?? '', done: one.done === true,
    }));
  }
  if (task.acceptance !== undefined) {
    if (!Array.isArray(task.acceptance)) bad('acceptance is a list');
    task.acceptance = itemsWithIds(task.acceptance, 'a').map((/** @type {Record<string, unknown>} */ one) => ({
      id: one.id, text: str(one.text) ?? '', by: one.by === 'machine' ? 'machine' : 'person', passed: one.passed === true ? true : one.passed === false ? false : null,
    }));
  }
  if (task.verify !== undefined && !Array.isArray(task.verify)) bad('verify is a list');
  if (task.evidence !== undefined) {
    if (!Array.isArray(task.evidence)) bad('evidence is a list');
    task.evidence = task.evidence.map((/** @type {unknown} */ one, /** @type {number} */ i) => {
      if (!isRecord(one)) bad(`evidence ${i + 1} is { at, what, state }`);
      const state = oneOf(one.state, EVIDENCE_STATES);
      if (!state) bad(`evidence state is one of ${EVIDENCE_STATES.join(', ')} (got ${JSON.stringify(one.state)})`);
      /** @type {Evidence} */
      const said = { at: str(one.at) ?? '', what: str(one.what) ?? '', state };
      if (typeof one.by === 'string') said.by = one.by;
      return said;
    });
  }
  for (const field of ['resources', 'inputs', 'outputs', 'links']) {
    if (task[field] !== undefined && !Array.isArray(task[field])) bad(`${field} is a list`);
  }
  for (const field of ['review', 'blocksDownstream', 'milestone', 'proposed', 'autoAccepted']) {
    const v = bool(task[field]);
    if (v === undefined) delete task[field];
    else task[field] = v;
  }
  for (const field of ['priority', 'tries', 'maxTries']) {
    const v = int(task[field]);
    if (v === undefined) delete task[field];
    else task[field] = v;
  }
  return task;
}

/**
 * One plan, validated and defaulted: id, title, stages, brief (the five fields, plain strings), tasks, proposals.
 * @param {unknown} given @returns {Plan}
 */
export function normalizePlan(given) {
  if (!isRecord(given)) throw new Error('a plan is an object');
  const plan = { ...given };
  if (plan.id === undefined || plan.id === null || plan.id === '') plan.id = newPlanId();
  else if (typeof plan.id !== 'string' || !ID_RE.test(plan.id)) throw new Error(`a plan's id is p- and six base32 characters (got ${JSON.stringify(plan.id)})`);
  plan.title = str(plan.title) ?? 'Untitled plan';
  plan.stages = Array.isArray(plan.stages) ? plan.stages.map((/** @type {unknown} */ s) => str(s)).filter((/** @type {string | undefined} */ s) => s) : [];
  if (!plan.stages.length) plan.stages = [...DEFAULT_STAGES];
  const givenBrief = isRecord(plan.brief) ? plan.brief : {};
  plan.brief = {};
  for (const field of BRIEF_FIELDS) plan.brief[field] = str(givenBrief[field]) ?? '';
  plan.tasks = (Array.isArray(plan.tasks) ? plan.tasks : []).map((/** @type {unknown} */ one, /** @type {number} */ i) => normalizeTask(one, `task ${i + 1}`));
  if (plan.proposals !== undefined) {
    if (!Array.isArray(plan.proposals)) throw new Error('proposals is a list');
    plan.proposals = plan.proposals.map((/** @type {unknown} */ one) => {
      if (!isRecord(one)) throw new Error('a proposal is an object');
      const p = { ...one };
      if (typeof p.id !== 'string' || !p.id) p.id = anId('pr-');
      p.by = str(p.by) ?? '';
      p.at = str(p.at) ?? '';
      if (!PROPOSAL_KINDS.includes(/** @type {any} */ (p.kind))) throw new Error(`a proposal asks for a task, an edge or a prompt (got ${JSON.stringify(p.kind)})`);
      p.taskId = str(p.taskId) ?? '';
      for (const field of ['addDeps', 'removeDeps']) { const v = list(p[field]); if (v === undefined) delete p[field]; else p[field] = v; }
      for (const field of ['text', 'reason']) { const v = str(p[field]); if (v === undefined) delete p[field]; else p[field] = v; }
      return p;
    });
  }
  return /** @type {Plan} */ (plan);
}

/**
 * The file from its text, validated and filled: throws (the first line says what is wrong) when the JSON is broken
 * or a closed field holds what it cannot.
 * @param {string} text @returns {PlanFile}
 */
export function parseFile(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { throw new Error(`the plan file is not JSON: ${e instanceof Error ? e.message : String(e)}`); }
  if (!isRecord(raw)) throw new Error('the plan file is an object');
  const file = raw;
  if (file.version !== undefined && file.version !== 1) throw new Error(`the plan file is version 1 (got ${JSON.stringify(file.version)})`);
  if (file.mode !== undefined && !MODES.includes(/** @type {any} */ (file.mode))) throw new Error(`mode is quick or goal (got ${JSON.stringify(file.mode)})`);
  if (file.autonomy !== undefined && !AUTONOMY.includes(/** @type {any} */ (file.autonomy))) throw new Error(`autonomy is one of ${AUTONOMY.join(', ')} (got ${JSON.stringify(file.autonomy)})`);
  if (!Array.isArray(file.plans)) throw new Error('plans is a list');
  /** @type {PlanFile} */
  const out = {
    version: 1,
    rev: int(file.rev) ?? 0,
    mode: oneOf(file.mode, MODES) ?? 'quick',
    autonomy: oneOf(file.autonomy, AUTONOMY) ?? 'step',
    plans: (Array.isArray(file.plans) ? file.plans : []).map((/** @type {unknown} */ one, /** @type {number} */ i) => {
      try { return normalizePlan(one); } catch (/** @type {Error} */ e) { throw new Error(`plan ${i + 1}: ${e.message}`); }
    }),
    current: str(file.current) ?? '',
    ...(isRecord(file.limitsMemory) ? { limitsMemory: file.limitsMemory } : {}),
    runs: Array.isArray(file.runs) ? file.runs : [],
  };
  if (!out.current && out.plans.length) out.current = out.plans[0].id;
  return out;
}

/** Where a folder's plan file is: the project's, or a plain folder's at its root. @param {string} root */
export function filePathOf(root) {
  const at = join(resolve(root), '.openfilm', 'plan.json');
  if (existsSync(at)) return at;
  return isProjectFolder(resolve(root)) ? at : join(resolve(root), 'plan.json');
}

/**
 * The file read, or null when there is none yet. A broken one throws, with the path first in the message: writing a
 * new file over it would lose what the person has.
 * @param {string} root @returns {Promise<PlanFile | null>}
 */
export async function readFile(root) {
  const at = filePathOf(root);
  const text = await readStore(at);
  if (text === null) return null;
  try { return parseFile(text); } catch (/** @type {Error} */ e) { throw new Error(`${at}: ${e.message}`); }
}

/** The same, without waiting (the notes hook answers synchronously). Null when there is none. @param {string} root */
export function readFileNow(root) {
  const at = filePathOf(root);
  let text;
  try { text = readFileSync(at, 'utf8'); } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return null;
    throw e;
  }
  try { return parseFile(text); } catch (/** @type {Error} */ e) { throw new Error(`${at}: ${e.message}`); }
}

/**
 * The file written whole or not at all (`rev` already turned: that is the caller's job — `apply.mjs` does it).
 * What is written has to read back whole: the text is parsed before anything lands, so a caller's mistake refuses
 * here instead of leaving a file nobody can open. No lock is taken — one write is atomic; a read-change-write
 * sequence belongs inside `mutateFile`, which holds the kernel's cross-process lock around it.
 * @param {string} root @param {PlanFile} file @returns {Promise<string>} the path it landed at
 */
export async function writeFile(root, file) {
  parseFile(stringify(file));
  const at = filePathOf(root);
  await mkdir(dirname(at), { recursive: true });
  await writeAtomic(at, stringify(file));
  return at;
}

/**
 * The file read, changed by `fn`, and written back — the kernel's cross-process lock held the whole way, so
 * nothing else (an `openfilm` beside Studio, the runner, another browser tab's write) reads the same revision in
 * between and writes over it. `fn` answers the file to write; null or undefined leaves the file as it is. What
 * `fn` answers is what this answers. The routes and the commands change the file only through here.
 * @template T @param {string} root @param {(file: PlanFile | null) => T | Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function mutateFile(root, fn) {
  return holding(filePathOf(root), async () => {
    const next = await fn(await readFile(root));
    if (next && typeof next === 'object') await writeFile(root, /** @type {PlanFile} */ (next));
    return next;
  });
}

/** Where a folder's view file is. @param {string} root */
const viewPathOf = (root) => {
  const at = join(resolve(root), '.openfilm', 'plan-view.json');
  if (existsSync(at)) return at;
  return isProjectFolder(resolve(root)) ? at : join(resolve(root), 'plan-view.json');
};

/** How the board is looked at when nothing is said yet. @returns {ViewState} */
export const defaultView = () => ({
  collapsed: false, zoom: 1, pan: { x: 0, y: 0 }, yBias: {}, outline: false, minimap: true, critical: false, hand: false, filter: 'all', catFilter: [],
});

/**
 * The view read, or the defaults when there is none; a broken one falls back field by field (a view never holds
 * enough to refuse).
 * @param {string} root @returns {Promise<ViewState>}
 */
export async function readView(root) {
  const text = await readStore(viewPathOf(root));
  const out = defaultView();
  if (text === null) return out;
  let raw;
  try { raw = JSON.parse(text); } catch { return out; }
  if (!isRecord(raw)) return out;
  if (typeof raw.collapsed === 'boolean') out.collapsed = raw.collapsed;
  if (typeof raw.zoom === 'number' && raw.zoom > 0) out.zoom = raw.zoom;
  if (isRecord(raw.pan) && typeof raw.pan.x === 'number' && typeof raw.pan.y === 'number') out.pan = { x: raw.pan.x, y: raw.pan.y };
  if (isRecord(raw.yBias)) out.yBias = Object.fromEntries(Object.entries(raw.yBias).filter(([, v]) => typeof v === 'number'));
  for (const field of ['outline', 'minimap', 'critical', 'hand']) if (typeof raw[field] === 'boolean') out[field] = raw[field];
  if (typeof raw.filter === 'string') out.filter = raw.filter;
  if (Array.isArray(raw.catFilter)) out.catFilter = raw.catFilter.filter((/** @type {unknown} */ c) => typeof c === 'string');
  return out;
}

/** The view written (never in `rev`), the kernel's lock held: two tabs dragging cards write whole views, not halves. @param {string} root @param {ViewState} view @returns {Promise<void>} */
export async function writeView(root, view) {
  const at = viewPathOf(root);
  await mkdir(dirname(at), { recursive: true });
  await holding(at, () => writeAtomic(at, `${JSON.stringify(view, null, 2)}\n`));
}

/**
 * Which of the file's plans is meant: by id, by title (exact, then without case), or — nothing named — the current
 * one, else the first. Null when none matches.
 * @param {PlanFile} file @param {string | undefined} named @returns {Plan | null}
 */
export function planOf(file, named) {
  const plans = Array.isArray(file?.plans) ? file.plans : [];
  if (typeof named !== 'string' || !named.trim()) {
    return plans.find((p) => p.id === file.current) ?? plans[0] ?? null;
  }
  const want = named.trim();
  return plans.find((p) => p.id === want)
    ?? plans.find((p) => p.title === want)
    ?? plans.find((p) => p.title.toLowerCase() === want.toLowerCase())
    ?? null;
}

/**
 * One task, with the plan it is on: `planId` names it (an id), else the current plan. Null when either is missing.
 * @param {PlanFile} file @param {string} taskId @param {string} [planId] @returns {{ plan: Plan, task: Record<string, unknown> } | null}
 */
export function taskOf(file, taskId, planId) {
  const plan = (planId ? file?.plans?.find((p) => p?.id === planId) : planOf(file, undefined)) ?? null;
  const task = plan?.tasks?.find((t) => t?.id === taskId);
  return plan && task ? { plan: /** @type {Plan} */ (plan), task } : null;
}

/** Whether a folder holds a plan at all (either place). @param {string} root */
export const hasPlan = (root) =>
  existsSync(join(resolve(root), '.openfilm', 'plan.json')) || existsSync(join(resolve(root), 'plan.json'));
