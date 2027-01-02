// @ts-check
/**
 * The plan's twelve built-in templates: a way of working laid down as a plan, every step with a prompt
 * for the agent and lines that say what counts as done. A template carries no prose of its own: every title, prompt
 * and acceptance line is an i18n key under `template.<id>.…` (the plugin's i18n dictionaries), resolved by `words`
 * when the template becomes a plan (`fromTemplate`), so a template reads in the person's language wherever it is
 * laid down.
 *
 * Every template spans the four default stages (lib/cats.ts DEFAULT_STAGES, i18n keys `stage.*`); its footage-prep
 * stage holds both a shoot task (sub `shoot.shoot`) and a collect task (sub `shoot.collect`), and both feed the
 * sort-footage task (sub `shoot.sort`). The internal review task (sub `deliver.review`) is `review`
 * and `milestone` — the column the person must nod at. Tasks that edit the timeline carry
 * `resources: ['timeline:main']`, so two of them never run at once.
 *
 * Pure and browser-safe: it imports only graph.mjs (also pure), and is imported by the page and by tests alike.
 */
import { anId } from './graph.mjs';

/**
 * One step of a template. `title`, `prompt` and the `acceptance` entries are i18n keys relative to
 * `template.<templateId>.`; `deps` holds indices of the tasks this one waits on (always smaller than the task's own).
 * @typedef {Object} TemplateTask
 * @property {string} title i18n key of the title
 * @property {import('./src/lib/types').CategoryKey} cat task type (lib/cats.ts CATS)
 * @property {string} sub subcategory key under `SUBS[cat]` (lib/cats.ts)
 * @property {number} stage index into the template's `stages`
 * @property {number[]} deps indices of the tasks it waits on
 * @property {import('./src/lib/types').Owner} owner who the step is for
 * @property {string} prompt i18n key of the agent's prompt
 * @property {string[]} acceptance i18n keys of what counts as done, one to three lines
 * @property {boolean} [review] a person must say yes before it counts
 * @property {boolean} [milestone] drawn with the flag and its own column line
 * @property {string[]} [resources] mutex keys, `timeline:main` on the tasks that edit the timeline
 */

/**
 * A template: what `fromTemplate` needs to lay a plan down. `brief` holds the five ground-rules keys,
 * filled per template; `stages` the i18n keys `stage.*` in order; `steps` what the picker's card says ({n} steps,
 * with prompts).
 * @typedef {Object} Template
 * @property {string} id
 * @property {number} steps the number of tasks
 * @property {true} hasPrompts every task carries a prompt
 * @property {{ style: string, pace: string, tech: string, plan: string, notes: string }} brief i18n keys of the filled ground rules
 * @property {string[]} stages i18n keys `stage.*`, left to right
 * @property {TemplateTask[]} tasks
 */

/** The four default stages, as every template spans them (lib/cats.ts DEFAULT_STAGES). */
const STAGES = ['stage.prep', 'stage.footage', 'stage.post', 'stage.deliver'];

/** The tasks that edit the timeline never run two at once. */
const TIMELINE = ['timeline:main'];

/**
 * A task of a template. `na` is how many acceptance lines its fragment defines (`a1`…`a<na>`, one to three).
 * @param {string} n step key stem (`t1`…)
 * @param {import('./src/lib/types').CategoryKey} cat
 * @param {string} sub
 * @param {number} stage
 * @param {number[]} deps
 * @param {import('./src/lib/types').Owner} [owner] default `agent`
 * @param {{ review?: boolean, milestone?: boolean, resources?: string[], na?: number }} [extra]
 * @returns {TemplateTask}
 */
const step = (n, cat, sub, stage, deps, owner = 'agent', extra = {}) => ({
  title: `${n}.title`,
  cat,
  sub,
  stage,
  deps,
  owner,
  prompt: `${n}.prompt`,
  acceptance: [`${n}.a1`, `${n}.a2`, `${n}.a3`].slice(0, extra.na ?? 2),
  ...(extra.review ? { review: true } : {}),
  ...(extra.milestone ? { milestone: true } : {}),
  ...(extra.resources ? { resources: extra.resources } : {}),
});

/** @type {Template[]} */
export const TEMPLATES = [
  {
    id: 'talking-head',
    steps: 14,
    hasPrompts: true,
    brief: { style: 'brief.style', pace: 'brief.pace', tech: 'brief.tech', plan: 'brief.plan', notes: 'brief.notes' },
    stages: STAGES,
    tasks: [
      step('t1', 'plan', 'write', 0, []),
      step('t2', 'plan', 'board', 0, [0]),
      step('t3', 'shoot', 'shoot', 1, [1]),
      step('t4', 'shoot', 'collect', 1, [1]),
      step('t5', 'shoot', 'sort', 1, [2, 3]),
      step('t6', 'edit', 'rough', 2, [4], 'agent', { resources: TIMELINE }),
      step('t7', 'edit', 'fine', 2, [5], 'agent', { resources: TIMELINE }),
      step('t8', 'fx', 'sticker', 2, [6]),
      step('t9', 'grade', 'grade', 2, [6]),
      step('t10', 'sub', 'zh', 2, [6]),
      step('t11', 'sound', 'mix', 2, [6], 'agent', { resources: TIMELINE }),
      step('t12', 'deliver', 'review', 3, [7, 8, 9, 10], 'me', { review: true, milestone: true, na: 3 }),
      step('t13', 'deliver', 'export', 3, [11], 'agent', { resources: TIMELINE }),
      step('t14', 'deliver', 'publish', 3, [12], 'me'),
    ],
  },
  {
    id: 'drama',
    steps: 16,
    hasPrompts: true,
    brief: { style: 'brief.style', pace: 'brief.pace', tech: 'brief.tech', plan: 'brief.plan', notes: 'brief.notes' },
    stages: STAGES,
    tasks: [
      step('t1', 'plan', 'write', 0, []),
      step('t2', 'plan', 'board', 0, [0]),
      step('t3', 'plan', 'research', 0, [0], 'external'),
      step('t4', 'shoot', 'shoot', 1, [1, 2], 'agent', { na: 3 }),
      step('t5', 'shoot', 'collect', 1, [1]),
      step('t6', 'shoot', 'sort', 1, [3, 4]),
      step('t7', 'edit', 'rough', 2, [5], 'agent', { resources: TIMELINE }),
      step('t8', 'edit', 'fine', 2, [6], 'agent', { resources: TIMELINE }),
      step('t9', 'grade', 'grade', 2, [7]),
      step('t10', 'sound', 'voice', 2, [7]),
      step('t11', 'sound', 'music', 2, [7]),
      step('t12', 'sound', 'mix', 2, [9, 10], 'agent', { resources: TIMELINE }),
      step('t13', 'sub', 'zh', 2, [7]),
      step('t14', 'deliver', 'review', 3, [8, 11, 12], 'me', { review: true, milestone: true, na: 3 }),
      step('t15', 'deliver', 'export', 3, [13], 'agent', { resources: TIMELINE }),
      step('t16', 'deliver', 'publish', 3, [14], 'me'),
    ],
  },
  {
    id: 'vlog',
    steps: 14,
    hasPrompts: true,
    brief: { style: 'brief.style', pace: 'brief.pace', tech: 'brief.tech', plan: 'brief.plan', notes: 'brief.notes' },
    stages: STAGES,
    tasks: [
      step('t1', 'plan', 'write', 0, []),
      step('t2', 'shoot', 'shoot', 1, [0]),
      step('t3', 'shoot', 'collect', 1, [0]),
      step('t4', 'shoot', 'sort', 1, [1, 2]),
      step('t5', 'edit', 'rough', 2, [3], 'agent', { resources: TIMELINE }),
      step('t6', 'edit', 'fine', 2, [4], 'agent', { resources: TIMELINE }),
      step('t7', 'grade', 'grade', 2, [5]),
      step('t8', 'fx', 'sticker', 2, [5]),
      step('t9', 'sound', 'music', 2, [5]),
      step('t10', 'sound', 'mix', 2, [8], 'agent', { resources: TIMELINE }),
      step('t11', 'sub', 'soft', 2, [5]),
      step('t12', 'deliver', 'review', 3, [6, 7, 9, 10], 'me', { review: true, milestone: true, na: 3 }),
      step('t13', 'deliver', 'export', 3, [11], 'agent', { resources: TIMELINE }),
      step('t14', 'deliver', 'publish', 3, [12], 'me'),
    ],
  },
  {
    id: 'product-ad',
    steps: 15,
    hasPrompts: true,
    brief: { style: 'brief.style', pace: 'brief.pace', tech: 'brief.tech', plan: 'brief.plan', notes: 'brief.notes' },
    stages: STAGES,
    tasks: [
      step('t1', 'plan', 'write', 0, []),
      step('t2', 'plan', 'board', 0, [0]),
      step('t3', 'shoot', 'shoot', 1, [1]),
      step('t4', 'shoot', 'collect', 1, [1]),
      step('t5', 'shoot', 'sort', 1, [2, 3]),
      step('t6', 'edit', 'rough', 2, [4], 'agent', { resources: TIMELINE }),
      step('t7', 'edit', 'fine', 2, [5], 'agent', { resources: TIMELINE }),
      step('t8', 'fx', 'motion', 2, [6]),
      step('t9', 'sound', 'voice', 2, [6]),
      step('t10', 'sound', 'music', 2, [6]),
      step('t11', 'sound', 'mix', 2, [8, 9], 'agent', { resources: TIMELINE }),
      step('t12', 'sub', 'zh', 2, [6]),
      step('t13', 'deliver', 'review', 3, [7, 10, 11], 'me', { review: true, milestone: true, na: 3 }),
      step('t14', 'deliver', 'export', 3, [12], 'agent', { resources: TIMELINE }),
      step('t15', 'deliver', 'publish', 3, [13], 'me'),
    ],
  },
  {
    id: 'documentary',
    steps: 15,
    hasPrompts: true,
    brief: { style: 'brief.style', pace: 'brief.pace', tech: 'brief.tech', plan: 'brief.plan', notes: 'brief.notes' },
    stages: STAGES,
    tasks: [
      step('t1', 'plan', 'research', 0, []),
      step('t2', 'plan', 'write', 0, [0]),
      step('t3', 'shoot', 'shoot', 1, [1], 'agent', { na: 3 }),
      step('t4', 'shoot', 'collect', 1, [0]),
      step('t5', 'shoot', 'sort', 1, [2, 3]),
      step('t6', 'edit', 'rough', 2, [4], 'agent', { resources: TIMELINE }),
      step('t7', 'edit', 'fine', 2, [5], 'agent', { resources: TIMELINE }),
      step('t8', 'grade', 'grade', 2, [6]),
      step('t9', 'sound', 'voice', 2, [6]),
      step('t10', 'sound', 'music', 2, [6]),
      step('t11', 'sound', 'mix', 2, [8, 9], 'agent', { resources: TIMELINE }),
      step('t12', 'sub', 'zh', 2, [6]),
      step('t13', 'deliver', 'review', 3, [7, 10, 11], 'me', { review: true, milestone: true, na: 3 }),
      step('t14', 'deliver', 'export', 3, [12], 'agent', { resources: TIMELINE }),
      step('t15', 'deliver', 'publish', 3, [13], 'me'),
    ],
  },
  {
    id: 'tutorial',
    steps: 14,
    hasPrompts: true,
    brief: { style: 'brief.style', pace: 'brief.pace', tech: 'brief.tech', plan: 'brief.plan', notes: 'brief.notes' },
    stages: STAGES,
    tasks: [
      step('t1', 'plan', 'write', 0, []),
      step('t2', 'plan', 'board', 0, [0]),
      step('t3', 'shoot', 'shoot', 1, [1]),
      step('t4', 'shoot', 'collect', 1, [1]),
      step('t5', 'shoot', 'sort', 1, [2, 3]),
      step('t6', 'edit', 'rough', 2, [4], 'agent', { resources: TIMELINE }),
      step('t7', 'edit', 'fine', 2, [5], 'agent', { resources: TIMELINE }),
      step('t8', 'fx', 'sticker', 2, [6]),
      step('t9', 'sound', 'voice', 2, [6]),
      step('t10', 'sub', 'zh', 2, [6]),
      step('t11', 'sound', 'mix', 2, [8], 'agent', { resources: TIMELINE }),
      step('t12', 'deliver', 'review', 3, [7, 9, 10], 'me', { review: true, milestone: true, na: 3 }),
      step('t13', 'deliver', 'export', 3, [11], 'agent', { resources: TIMELINE }),
      step('t14', 'deliver', 'publish', 3, [12], 'me'),
    ],
  },
  {
    id: 'music-video',
    steps: 14,
    hasPrompts: true,
    brief: { style: 'brief.style', pace: 'brief.pace', tech: 'brief.tech', plan: 'brief.plan', notes: 'brief.notes' },
    stages: STAGES,
    tasks: [
      step('t1', 'plan', 'board', 0, []),
      step('t2', 'plan', 'write', 0, [0]),
      step('t3', 'shoot', 'shoot', 1, [1], 'agent', { na: 3 }),
      step('t4', 'shoot', 'collect', 1, [1]),
      step('t5', 'shoot', 'sort', 1, [2, 3]),
      step('t6', 'edit', 'rough', 2, [4], 'agent', { resources: TIMELINE }),
      step('t7', 'edit', 'fine', 2, [5], 'agent', { resources: TIMELINE }),
      step('t8', 'grade', 'grade', 2, [6]),
      step('t9', 'fx', 'motion', 2, [6]),
      step('t10', 'sub', 'soft', 2, [6]),
      step('t11', 'sound', 'mix', 2, [6], 'agent', { resources: TIMELINE }),
      step('t12', 'deliver', 'review', 3, [7, 8, 9, 10], 'me', { review: true, milestone: true, na: 3 }),
      step('t13', 'deliver', 'export', 3, [11], 'agent', { resources: TIMELINE }),
      step('t14', 'deliver', 'publish', 3, [12], 'me'),
    ],
  },
  {
    id: 'live-clips',
    steps: 13,
    hasPrompts: true,
    brief: { style: 'brief.style', pace: 'brief.pace', tech: 'brief.tech', plan: 'brief.plan', notes: 'brief.notes' },
    stages: STAGES,
    tasks: [
      step('t1', 'plan', 'write', 0, []),
      step('t2', 'plan', 'board', 0, [0]),
      step('t3', 'shoot', 'shoot', 1, [1]),
      step('t4', 'shoot', 'collect', 1, [1]),
      step('t5', 'shoot', 'sort', 1, [2, 3]),
      step('t6', 'edit', 'rough', 2, [4], 'agent', { resources: TIMELINE }),
      step('t7', 'edit', 'fine', 2, [5], 'agent', { resources: TIMELINE }),
      step('t8', 'fx', 'sticker', 2, [6]),
      step('t9', 'fx', 'sticker', 2, [6]),
      step('t10', 'sub', 'zh', 2, [6]),
      step('t11', 'deliver', 'review', 3, [7, 8, 9], 'me', { review: true, milestone: true, na: 3 }),
      step('t12', 'deliver', 'export', 3, [10], 'agent', { resources: TIMELINE }),
      step('t13', 'deliver', 'publish', 3, [11], 'me'),
    ],
  },
  {
    id: 'ai-short',
    steps: 15,
    hasPrompts: true,
    brief: { style: 'brief.style', pace: 'brief.pace', tech: 'brief.tech', plan: 'brief.plan', notes: 'brief.notes' },
    stages: STAGES,
    tasks: [
      step('t1', 'plan', 'write', 0, []),
      step('t2', 'plan', 'board', 0, [0]),
      step('t3', 'shoot', 'shoot', 1, [1], 'agent', { na: 3 }),
      step('t4', 'shoot', 'collect', 1, [1]),
      step('t5', 'shoot', 'sort', 1, [2, 3]),
      step('t6', 'fx', 'motion', 2, [4]),
      step('t7', 'edit', 'rough', 2, [5], 'agent', { resources: TIMELINE }),
      step('t8', 'edit', 'fine', 2, [6], 'agent', { resources: TIMELINE }),
      step('t9', 'sound', 'voice', 2, [7]),
      step('t10', 'sound', 'music', 2, [7]),
      step('t11', 'sound', 'mix', 2, [8, 9], 'agent', { resources: TIMELINE }),
      step('t12', 'sub', 'zh', 2, [7]),
      step('t13', 'deliver', 'review', 3, [7, 10, 11], 'me', { review: true, milestone: true, na: 3 }),
      step('t14', 'deliver', 'export', 3, [12], 'agent', { resources: TIMELINE }),
      step('t15', 'deliver', 'publish', 3, [13], 'me'),
    ],
  },
  {
    id: 'event',
    steps: 14,
    hasPrompts: true,
    brief: { style: 'brief.style', pace: 'brief.pace', tech: 'brief.tech', plan: 'brief.plan', notes: 'brief.notes' },
    stages: STAGES,
    tasks: [
      step('t1', 'plan', 'write', 0, []),
      step('t2', 'plan', 'board', 0, [0]),
      step('t3', 'shoot', 'shoot', 1, [1]),
      step('t4', 'shoot', 'collect', 1, [1]),
      step('t5', 'shoot', 'sort', 1, [2, 3]),
      step('t6', 'edit', 'rough', 2, [4], 'agent', { resources: TIMELINE }),
      step('t7', 'edit', 'fine', 2, [5], 'agent', { resources: TIMELINE }),
      step('t8', 'grade', 'grade', 2, [6]),
      step('t9', 'sound', 'music', 2, [6]),
      step('t10', 'sub', 'soft', 2, [6]),
      step('t11', 'sound', 'mix', 2, [8], 'agent', { resources: TIMELINE }),
      step('t12', 'deliver', 'review', 3, [7, 9, 10], 'me', { review: true, milestone: true, na: 3 }),
      step('t13', 'deliver', 'export', 3, [11], 'agent', { resources: TIMELINE }),
      step('t14', 'deliver', 'publish', 3, [12], 'me'),
    ],
  },
  {
    id: 'highlights',
    steps: 14,
    hasPrompts: true,
    brief: { style: 'brief.style', pace: 'brief.pace', tech: 'brief.tech', plan: 'brief.plan', notes: 'brief.notes' },
    stages: STAGES,
    tasks: [
      step('t1', 'plan', 'write', 0, []),
      step('t2', 'shoot', 'shoot', 1, [0]),
      step('t3', 'shoot', 'collect', 1, [0]),
      step('t4', 'shoot', 'sort', 1, [1, 2]),
      step('t5', 'plan', 'board', 2, [3]),
      step('t6', 'edit', 'rough', 2, [4], 'agent', { resources: TIMELINE }),
      step('t7', 'edit', 'fine', 2, [5], 'agent', { resources: TIMELINE }),
      step('t8', 'fx', 'sticker', 2, [6]),
      step('t9', 'sound', 'voice', 2, [6]),
      step('t10', 'sub', 'zh', 2, [6]),
      step('t11', 'sound', 'mix', 2, [8], 'agent', { resources: TIMELINE }),
      step('t12', 'deliver', 'review', 3, [7, 9, 10], 'me', { review: true, milestone: true, na: 3 }),
      step('t13', 'deliver', 'export', 3, [11], 'agent', { resources: TIMELINE }),
      step('t14', 'deliver', 'publish', 3, [12], 'me'),
    ],
  },
  {
    id: 'commerce',
    steps: 15,
    hasPrompts: true,
    brief: { style: 'brief.style', pace: 'brief.pace', tech: 'brief.tech', plan: 'brief.plan', notes: 'brief.notes' },
    stages: STAGES,
    tasks: [
      step('t1', 'plan', 'write', 0, []),
      step('t2', 'plan', 'board', 0, [0]),
      step('t3', 'shoot', 'shoot', 1, [1]),
      step('t4', 'shoot', 'collect', 1, [1]),
      step('t5', 'shoot', 'sort', 1, [2, 3]),
      step('t6', 'edit', 'rough', 2, [4], 'agent', { resources: TIMELINE }),
      step('t7', 'edit', 'fine', 2, [5], 'agent', { resources: TIMELINE }),
      step('t8', 'fx', 'sticker', 2, [6]),
      step('t9', 'sound', 'voice', 2, [6]),
      step('t10', 'grade', 'grade', 2, [6]),
      step('t11', 'sub', 'zh', 2, [6]),
      step('t12', 'sound', 'mix', 2, [8], 'agent', { resources: TIMELINE }),
      step('t13', 'deliver', 'review', 3, [7, 9, 10, 11], 'me', { review: true, milestone: true, na: 3 }),
      step('t14', 'deliver', 'export', 3, [12], 'agent', { resources: TIMELINE }),
      step('t15', 'deliver', 'publish', 3, [13], 'me'),
    ],
  },
];

/**
 * A template by its id, or undefined.
 * @param {string} id
 * @returns {Template | undefined}
 */
export const templateOf = (id) => TEMPLATES.find((t) => t.id === id);

/**
 * The plan a template lays down: titles, prompts, acceptance lines, the brief and the stage names resolved through
 * `words` (the `plugin.plan.` prefix already applied), fresh task ids through `opts.newId` (graph.mjs `anId` by
 * default: `t-` and six base32 characters, and `p-` and six for the plan).
 * Every task starts `todo`; its acceptance lines become unchecked items a person checks.
 * @param {string} id a template's id (`templateOf` knows it)
 * @param {(key: string, vars?: Record<string, string | number>) => string} words
 * @param {{ newId?: () => string, planId?: string }} [opts]
 * @returns {import('./src/lib/types').Plan}
 */
export function fromTemplate(id, words, opts = {}) {
  const tpl = templateOf(id);
  if (!tpl) throw new Error(`unknown template: ${id}`);
  const newId = opts.newId ?? (() => anId('t-'));
  const prefix = `template.${id}.`;
  const ids = tpl.tasks.map(() => newId());
  const tasks = tpl.tasks.map((t, i) => {
    const texts = t.acceptance.map((k) => words(prefix + k));
    return {
      id: ids[i],
      title: words(prefix + t.title),
      cat: t.cat,
      sub: t.sub,
      stage: t.stage,
      status: /** @type {'todo'} */ ('todo'),
      deps: t.deps.map((j) => ids[j]),
      owner: t.owner,
      prompt: words(prefix + t.prompt),
      acceptance: texts.map((text, n) => ({ id: `a${n + 1}`, text, by: /** @type {'person'} */ ('person'), passed: null })),
      ...(t.review ? { review: true } : {}),
      ...(t.milestone ? { milestone: true } : {}),
      ...(t.resources ? { resources: t.resources } : {}),
    };
  });
  return {
    id: opts.planId ?? anId('p-'),
    title: words(`${prefix}name`),
    template: id,
    stages: tpl.stages.map((k) => words(k)),
    brief: {
      style: words(`${prefix}brief.style`),
      pace: words(`${prefix}brief.pace`),
      tech: words(`${prefix}brief.tech`),
      plan: words(`${prefix}brief.plan`),
      notes: words(`${prefix}brief.notes`),
    },
    tasks,
  };
}
