// @ts-check
/**
 * The demo board: a small unboxing-episode project (the plan "The film"),
 * built as a PlanFile ready to read — 18 tasks plus the ground-rules brief (the plan's `brief`, not a task: no
 * wires, no progress), 23 wires between the tasks, a board's worth of statuses (7 done, 1 doing, 1 stuck, 1 review,
 * 8 todo) and card details (owners, due dates, the fine cut's checklist). Ids are fixed and stable (`t-` + six
 * base32 characters), and each task carries its table number as `externalRef`, so exports and imports of it read
 * like the board they came from.
 *
 * Every piece of prose comes from the words passed in (`demo.*` in the plugin's i18n dictionaries, the
 * stage names from their `stage.*`): this module holds no words of its own. It is fixture data for the
 * workbench and the tests, not user interface.
 *
 * Pure: imports nothing.
 */

/**
 * One acceptance line.
 * @param {string} text
 * @param {'machine' | 'person'} [by]
 * @param {boolean | null} [passed]
 * @returns {import('./src/lib/types').AcceptanceItem}
 */
const acc = (text, by = 'machine', passed = null) => ({ id: '', text, by, passed });

/**
 * The fields the demo board gives one task beyond the common shape.
 * @typedef {{
 *   externalRef?: string,
 *   owner?: import('./src/lib/types').Owner,
 *   resources?: string[],
 *   outputs?: string[],
 *   due?: string,
 *   by?: string,
 *   claimAt?: string,
 *   heartbeatAt?: string,
 *   priority?: number,
 *   checklist?: import('./src/lib/types').ChecklistItem[],
 *   why?: string,
 *   review?: boolean,
 *   milestone?: boolean,
 *   acceptance?: import('./src/lib/types').AcceptanceItem[],
 * }} TaskExtra
 */

/**
 * A task of the demo board: the common fields, its prose resolved through `words`, then whatever the board adds.
 * @param {string} id
 * @param {string} key the task's stem under `demo.tasks.` in the content fragment
 * @param {import('./src/lib/types').CategoryKey} cat
 * @param {string} sub
 * @param {number} stage
 * @param {import('./src/lib/types').Status} status
 * @param {string[]} deps
 * @param {(key: string, vars?: Record<string, string | number>) => string} words
 * @param {TaskExtra} [extra]
 * @returns {import('./src/lib/types').Task}
 */
const task = (id, key, cat, sub, stage, status, deps, words, extra = {}) => ({
  id,
  title: words(`demo.tasks.${key}.title`),
  cat,
  sub,
  stage,
  status,
  deps,
  prompt: words(`demo.tasks.${key}.prompt`),
  ...extra,
});

/**
 * The demo file, built fresh per call so no call site mutates another's copy. The words are the plugin's
 * (`useWords()` shape: the `plugin.plan.` prefix already applied, `{n}` vars substituted).
 * @param {(key: string, vars?: Record<string, string | number>) => string} words
 * @returns {import('./src/lib/types').PlanFile}
 */
export function demoFile(words) {
  /** @param {string} k */
  const w = (k) => words(`demo.tasks.${k}`);
  /** @type {import('./src/lib/types').PlanFile} */
  const file = {
    version: 1,
    rev: 12,
    mode: 'goal',
    autonomy: 'human',
    plans: [
      {
        id: 'p-unbox3',
        title: words('demo.planTitle'),
        stages: ['stage.prep', 'stage.footage', 'stage.post', 'stage.deliver'].map((k) => words(k)),
        brief: {
          style: words('demo.brief.style'),
          pace: words('demo.brief.pace'),
          tech: words('demo.brief.tech'),
          plan: words('demo.brief.plan'),
          notes: words('demo.brief.notes'),
        },
        tasks: [
          task('t-script', 'script', 'plan', 'write', 0, 'done', [], words, {
            externalRef: 'T001',
            acceptance: [acc(w('script.a1'), 'person', true), acc(w('script.a2'), 'person', true)],
          }),
          task('t-boards', 'boards', 'plan', 'board', 0, 'done', ['t-script'], words, {
            externalRef: 'T002',
            acceptance: [acc(w('boards.a1'), 'machine', true), acc(w('boards.a2'), 'machine', true)],
          }),
          task('t-shoots', 'shoots', 'shoot', 'shoot', 1, 'done', ['t-boards'], words, {
            externalRef: 'T003',
            acceptance: [acc(w('shoots.a1'), 'machine', true), acc(w('shoots.a2'), 'machine', true)],
          }),
          task('t-gather', 'gather', 'shoot', 'collect', 1, 'done', ['t-boards'], words, {
            acceptance: [acc(w('gather.a1'), 'machine', true), acc(w('gather.a2'), 'machine', true)],
          }),
          task('t-assets', 'assets', 'shoot', 'sort', 1, 'done', ['t-shoots', 't-gather'], words, {
            externalRef: 'T004',
            acceptance: [acc(w('assets.a1'), 'machine', true), acc(w('assets.a2'), 'machine', true)],
          }),
          task('t-roughs', 'roughs', 'edit', 'rough', 2, 'done', ['t-assets'], words, {
            externalRef: 'T005',
            resources: ['timeline:main'],
            outputs: ['film.html'],
            acceptance: [acc(w('roughs.a1'), 'machine', true), acc(w('roughs.a2'), 'machine', true)],
          }),
          task('t-finals', 'finals', 'edit', 'fine', 2, 'doing', ['t-roughs'], words, {
            externalRef: 'T006',
            owner: 'agent',
            resources: ['timeline:main'],
            outputs: ['film.html'],
            by: words('demo.byAgent'),
            claimAt: '2027-01-02T13:02:00+08:00',
            heartbeatAt: '2027-01-02T15:40:00+08:00',
            priority: 2,
            checklist: [
              { id: 'c1', text: w('finals.c1'), done: true },
              { id: 'c2', text: w('finals.c2'), done: true },
              { id: 'c3', text: w('finals.c3'), done: false },
              { id: 'c4', text: w('finals.c4'), done: false },
            ],
            acceptance: [
              acc(w('finals.a1'), 'machine', true),
              acc(w('finals.a2'), 'machine', true),
              acc(w('finals.a3'), 'person'),
            ],
          }),
          task('t-brolls', 'brolls', 'edit', 'broll', 2, 'todo', ['t-roughs'], words, {
            externalRef: 'T007',
            due: '2027-01-03',
            resources: ['timeline:main'],
            outputs: ['broll.html'],
            acceptance: [acc(w('brolls.a1')), acc(w('brolls.a2'))],
          }),
          task('t-intros', 'intros', 'fx', 'motion', 2, 'stuck', ['t-assets'], words, {
            externalRef: 'T008',
            why: w('intros.why'),
            acceptance: [acc(w('intros.a1')), acc(w('intros.a2'), 'person')],
          }),
          task('t-sticks', 'sticks', 'fx', 'sticker', 2, 'todo', ['t-intros'], words, {
            externalRef: 'T009',
            acceptance: [acc(w('sticks.a1')), acc(w('sticks.a2'))],
          }),
          task('t-voices', 'voices', 'sound', 'voice', 2, 'done', ['t-assets'], words, {
            externalRef: 'T010',
            acceptance: [acc(w('voices.a1'), 'machine', true), acc(w('voices.a2'), 'machine', true)],
          }),
          task('t-musics', 'musics', 'sound', 'music', 2, 'todo', ['t-voices'], words, {
            externalRef: 'T011',
            due: '2027-01-05',
            acceptance: [acc(w('musics.a1')), acc(w('musics.a2'))],
          }),
          task('t-mixers', 'mixers', 'sound', 'mix', 2, 'todo', ['t-finals', 't-musics'], words, {
            externalRef: 'T012',
            resources: ['timeline:main'],
            outputs: ['film.html'],
            acceptance: [acc(w('mixers.a1')), acc(w('mixers.a2'))],
          }),
          task('t-subzhs', 'subzhs', 'sub', 'zh', 2, 'review', ['t-roughs'], words, {
            externalRef: 'T013',
            owner: 'agent',
            acceptance: [acc(w('subzhs.a1')), acc(w('subzhs.a2'))],
          }),
          task('t-subens', 'subens', 'sub', 'en', 2, 'todo', ['t-subzhs'], words, {
            externalRef: 'T014',
            acceptance: [acc(w('subens.a1')), acc(w('subens.a2'))],
          }),
          task('t-review', 'review', 'deliver', 'review', 3, 'todo', ['t-finals', 't-brolls', 't-sticks', 't-subzhs'], words, {
            externalRef: 'T015',
            owner: 'me',
            review: true,
            milestone: true,
            acceptance: [acc(w('review.a1'), 'person'), acc(w('review.a2'), 'person')],
          }),
          task('t-export', 'export', 'deliver', 'export', 3, 'todo', ['t-review', 't-mixers'], words, {
            externalRef: 'T016',
            resources: ['timeline:main'],
            outputs: ['film.html'],
            acceptance: [acc(w('export.a1')), acc(w('export.a2'))],
          }),
          task('t-posted', 'posted', 'deliver', 'publish', 3, 'todo', ['t-export'], words, {
            externalRef: 'T017',
            owner: 'me',
            acceptance: [acc(w('posted.a1'), 'person'), acc(w('posted.a2'), 'person')],
          }),
        ],
      },
    ],
    current: 'p-unbox3',
  };
  for (const t of file.plans[0].tasks) t.acceptance?.forEach((a, i) => { a.id = `a${i + 1}`; });
  return file;
}

/**
 * A fresh deep copy of the demo file (JSON-safe), for a test or a handout that mutates what it holds.
 * @param {(key: string, vars?: Record<string, string | number>) => string} words
 * @returns {import('./src/lib/types').PlanFile}
 */
export const demoCopy = (words) => JSON.parse(JSON.stringify(demoFile(words)));
