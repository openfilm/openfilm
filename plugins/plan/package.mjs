// @ts-check
/**
 * What an agent is handed with a task (the task package): the same text `openfilm plan prompt <id>`
 * prints, the board's hand-to-agent button puts in the chat, and the desktop runner sends as its first message. Pure text: the
 * brief in full first (it is the plan's ground rules, read before any task), then the task, its prompt, what counts
 * as done, the paths the tasks before it made, the timeline it edits, and the skill that says how to work and write
 * back — named, never inlined. No coordinates, no colours, no view state.
 *
 * The labels and the fixed lines come from `words` when one is given (`wordsFor(lang)` of words.mjs, the shape of
 * the page's `Words`: type names from `cat.*`, statuses from `status.*`, subcategories from `subName.*`); without
 * one the package is in English, as a command or a runner outside a person's view reads best.
 */
import { upstream } from './graph.mjs';

/** @typedef {import('./graph.mjs').TaskLike} TaskLike */
/** @typedef {{ id?: string, title?: string, stages?: string[], brief?: Record<string, unknown>, tasks?: TaskLike[] }} PlanLike */
/** @typedef {(key: string, vars?: Record<string, string | number>) => string} Words */

/** A task's first subcategory, by type, as src/lib/cats.ts holds them (mirrored by hand). */
const FIRST_SUB = { plan: 'write', shoot: 'shoot', edit: 'rough', fx: 'motion', grade: 'grade', sound: 'voice', sub: 'zh', deliver: 'review' };
/** The types' names in the English default package. */
const CAT_NAME = { plan: 'plan', shoot: 'shoot', edit: 'edit', fx: 'fx', grade: 'grade', sound: 'sound', sub: 'subtitle', deliver: 'deliver' };
const BRIEF_LABEL = { style: 'Style', pace: 'Pace', tech: 'Tech', plan: 'Plan', notes: 'Notes' };
const BRIEF_FIELDS = /** @type {const} */ (['style', 'pace', 'tech', 'plan', 'notes']);
/** An owner's words key; the bare owner value when nothing answers. */
const OWNER_KEY = { me: 'common.me', agent: 'md.owner.agent', external: 'md.owner.external', outsource: 'md.owner.outsource' };

/**
 * `{name}` filled in a default string (a `words` fills its own).
 * @param {string} text @param {Record<string, string | number> | undefined} vars @returns {string}
 */
const fill = (text, vars) => (vars ? Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text) : text);

/**
 * The paths the tasks before this one made (its inputs): its explicit `inputs`, then every upstream task's
 * `outputs`, each once, plan order kept.
 * @param {TaskLike} task @param {PlanLike} plan @param {string[]} behind @returns {string[]}
 */
const inputsOf = (task, plan, behind) => {
  const at = new Map((plan.tasks ?? []).map((t) => [t.id, t]));
  /** @type {string[]} */
  const out = [];
  const keep = (/** @type {unknown} */ path) => {
    if (typeof path === 'string' && path && !out.includes(path)) out.push(path);
  };
  for (const path of Array.isArray(task.inputs) ? task.inputs : []) keep(path);
  for (const id of behind) for (const path of Array.isArray(at.get(id)?.outputs) ? at.get(id)?.outputs ?? [] : []) keep(path);
  return out;
};

/**
 * The package for one task: `text` is what the agent reads; `refs` are the paths it names (what the caller may
 * link). Unknown plan or task: null.
 * @param {{ plans?: PlanLike[] }} file @param {string} planId @param {string} taskId
 * @param {Words} [words] the person's words for the labels; without one the package is in English
 * @returns {{ text: string, refs: { path: string, label?: string }[] } | null}
 */
export function taskPackage(file, planId, taskId, words) {
  const plan = (file?.plans ?? []).find((p) => p?.id === planId);
  const task = plan?.tasks?.find((t) => t?.id === taskId);
  if (!plan || !task) return null;
  /** a label: the person's word when a words function is given, the English default otherwise.
   * @param {string} key @param {string} fallback @param {Record<string, string | number>} [vars] */
  const say = (key, fallback, vars) => (words ? words(key, vars) : fill(fallback, vars));
  /** @type {string[]} */
  const lines = [];
  /** @type {{ path: string, label?: string }[]} */
  const refs = [];

  const brief = plan.brief ?? {};
  const said = BRIEF_FIELDS.filter((f) => typeof brief[f] === 'string' && brief[f]);
  lines.push(say('package.header', '{title} — task {id}', { title: plan.title || 'The plan', id: task.id }));
  lines.push('');
  lines.push(say('package.brief.heading', 'The brief (the plan\'s ground rules — read it before the task):'));
  if (said.length) for (const f of said) lines.push(`${say(`package.brief.${f}`, BRIEF_LABEL[f] ?? f)}: ${brief[f]}`);
  else lines.push(say('package.brief.empty', '(nothing written yet)'));
  lines.push('');

  const stage = Array.isArray(plan.stages) ? plan.stages[/** @type {number} */ (task.stage)] ?? say('package.stage', 'stage {n}', { n: String(task.stage ?? 0) }) : say('package.stage', 'stage {n}', { n: String(task.stage ?? 0) });
  const cat = typeof task.cat === 'string' ? task.cat : 'plan';
  const sub = typeof task.sub === 'string' && task.sub ? task.sub : FIRST_SUB[/** @type {keyof typeof FIRST_SUB} */ (cat)];
  const subWord = words
    ? (words(`subName.${cat}.${sub}`).startsWith('subName.') ? words(`sub.${cat}.${sub}`) : words(`subName.${cat}.${sub}`))
    : sub;
  const owner = task.owner;
  const ownerWord = words && typeof owner === 'string' && OWNER_KEY[/** @type {keyof typeof OWNER_KEY} */ (owner)]
    ? (words(OWNER_KEY[/** @type {keyof typeof OWNER_KEY} */ (owner)]).startsWith(OWNER_KEY[/** @type {keyof typeof OWNER_KEY} */ (owner)]) ? owner : words(OWNER_KEY[/** @type {keyof typeof OWNER_KEY} */ (owner)]))
    : owner;
  lines.push(say('package.task', 'The task: {title} ({id})', { title: String(task.title ?? ''), id: String(task.id) }));
  lines.push(say('package.typeLine', 'Type: {type} / {sub} · Stage: {stage} · Status: {status}', {
    type: words ? words(`cat.${cat}`) : CAT_NAME[/** @type {keyof typeof CAT_NAME} */ (cat)] ?? cat,
    sub: subWord,
    stage,
    status: words ? words(`status.${typeof task.status === 'string' ? task.status : 'todo'}`) : task.status ?? 'todo',
  }) + (ownerWord ? say('package.ownerLine', ' · Owner: {owner}', { owner: String(ownerWord) }) : ''));
  lines.push('');
  lines.push(say('package.prompt', 'Its prompt:'));
  lines.push(typeof task.prompt === 'string' && task.prompt ? task.prompt : say('package.promptEmpty', '(none written — ask the person, or propose one with a {"op":"propose"} step)'));
  lines.push('');
  lines.push(say('package.done', 'What counts as done:'));
  const done = Array.isArray(task.acceptance) ? task.acceptance.filter((a) => a && typeof a.text === 'string' && a.text) : [];
  if (done.length) for (const a of done) lines.push(`- [${a.by === 'machine' ? say('package.doneCommand', 'checked by a command') : say('package.donePerson', 'the person decides')}] ${a.text}`);
  else lines.push(say('package.doneEmpty', '- (nothing written — agree with the person what done means before you start)'));
  const checks = Array.isArray(task.verify) ? task.verify.filter((v) => v && typeof v === 'object') : [];
  for (const v of checks) {
    if (v.kind === 'command' && typeof v.command === 'string' && v.command) lines.push(say('package.checkCommand', '- check: run `{command}` and it must exit 0', { command: v.command }));
    else if (v.kind === 'artifact' && typeof v.artifact === 'string' && v.artifact) {
      lines.push(say('package.checkArtifact', '- check: {artifact} must be there', { artifact: v.artifact }));
      refs.push({ path: v.artifact, label: 'verify' });
    } else if (v.kind === 'person') lines.push(say('package.checkPerson', '- check: the person looks at it and says so'));
  }
  lines.push('');

  const inputs = inputsOf(task, plan, upstream(plan, task.id));
  lines.push(say('package.inputs', 'Inputs — what the tasks before it made (read these first):'));
  if (inputs.length) for (const path of inputs) {
    lines.push(`- ${path}`);
    refs.push({ path, label: 'input' });
  } else lines.push(say('package.inputsEmpty', '- (nothing yet — you start from the plan and the project\'s files)'));
  lines.push('');
  if (typeof task.timeline === 'string' && task.timeline) {
    lines.push(say('package.timeline', 'Timeline: edit {timeline} only (the other timelines are other agents\' work); the main film.html is out of your hands.', { timeline: task.timeline }));
    refs.push({ path: task.timeline, label: 'timeline' });
  }
  for (const path of Array.isArray(task.outputs) ? task.outputs : []) {
    if (typeof path === 'string' && path) refs.push({ path, label: 'output' });
  }
  lines.push('');
  lines.push(say('package.skill', 'Before you start, read skills/plan/SKILL.md: how to read the board (openfilm plan ready), how to write your progress back (openfilm plan apply, in two batches), and what you may and may not change (you may add tasks and change status; a deletion or a rewiring is a proposal the person decides).'));
  return { text: lines.join('\n'), refs };
}
