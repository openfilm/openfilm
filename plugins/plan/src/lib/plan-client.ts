/**
 * The page's client to the plan plugin's routes (plugins/plan/server.mjs, under `/api/plugins/plan/`): the project's
 * file and view, its plans, the project list for the switcher, and what the server tells the open pages after a write
 * (an agent ran `openfilm plan apply`). Also `handTo`: what handing a task to the app's chat is — the chat gets the
 * task's package (the same one `openfilm plan prompt` prints) as the message and the files the task builds on as
 * references, and sends it when the person sends the message.
 */
import { chat, pluginApi, type Reference } from 'openfilm/studio';
import { taskPackage } from '../../package.mjs';
import type { ApplyResult, Op, Plan, PlanFile, ProjectSummary, Task, ViewState, Words } from './types';

const api = pluginApi('plan');
const q = (project: string) => `project=${encodeURIComponent(project)}`;
const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const planClient = {
  /** The project's whole file (`null`: none yet) and how its board is looked at. */
  doc: (project: string) => api.get<{ ok: true; file: PlanFile | null; view: ViewState }>(`doc?${q(project)}`),
  /** Steps on the plan, all or none, over `base` (the rev they were made on; status-only steps may rebase). */
  apply: (project: string, ops: readonly Op[], base?: number, by?: string) =>
    api.post<ApplyResult>('apply', { project, ops, ...(base !== undefined ? { base } : {}), ...(by ? { by } : {}) }),
  /** Keep how the board is looked at (never in `rev`). */
  view: (project: string, view: ViewState) => api.post<{ ok: true }>('view', { project, view }),
  /** This project and the others, for the switcher's list of all projects. */
  projects: (project: string) => api.get<{ ok: true; projects: ProjectSummary[] }>(`projects?${q(project)}`).then((r) => r.projects),
  /** Make a plan and show it. */
  addPlan: (project: string, plan: Plan) => api.post<{ ok: true; file: PlanFile }>('plan', { project, plan }).then((r) => r.file),
  deletePlan: (project: string, id: string) => api.post<{ ok: true; file: PlanFile }>('plan/delete', { project, id }).then((r) => r.file),
  renamePlan: (project: string, id: string, title: string) =>
    api.post<{ ok: true; file: PlanFile }>('plan/rename', { project, id, title }).then((r) => r.file),
  /** Show another plan (the `show` step on the file, so every session opens the same one). The route refuses with
   * `ok: false` when the id names no plan of the project; the store then keeps what it shows. */
  show: (project: string, id: string) => api.post<{ ok: boolean; file?: PlanFile }>('show', { project, id }),
};

/**
 * Hear the plugin's server after anyone writes the file (its `studio.emit`), the way the canvas hears its own: reload
 * when it says something changed. Returns the way to stop.
 */
export function onPlanChanged(projectId: string, cb: () => void): () => void {
  return api.events(projectId, (data) => {
    const said = data as { changed?: unknown; project?: unknown; plan?: { changed?: unknown } | null } | null;
    /* Take any shape the server may say: `{ plan: { changed: true, rev } }` (what plugins/plan/server.mjs emits),
       `{ changed: true }` like the canvas's server, or `{ project }`. Anything else it says (a flush ack…) reloads
       nothing. */
    if (said && (said.changed === true || typeof said.project === 'string' || said.plan?.changed === true)) cb();
  });
}

/* The words for the package's own lines, as package.mjs takes them: it may hand over values of any shape, the
   plugin's words take strings and numbers; one little adapter keeps the two honest. */
type PackageWords = (key: string, params?: Record<string, unknown>) => string;
const packageWords = (words?: Words): PackageWords | undefined =>
  words ? (key, params) => words(key, params as Record<string, string | number>) : undefined;

/** A file path of the project as a reference the chat takes (a plain pill for a file of the project). */
const fileRef = (path: string, label: string | undefined, words?: PackageWords): Reference => ({
  id: path,
  link: path,
  owner: 'plan',
  kind: 'file',
  label: label ?? path.split('/').pop() ?? path,
  /* the line under the pill, in the person's language when the words are given; the plain English otherwise */
  facts: words ? words('package.fileFact', { path }) : `A file of this project the task builds on: ${path}`,
});

/** What handing a task to the chat came to: sent (it goes when the person sends the message), or why not. */
export type HandResult = 'sent' | 'no-chat' | 'failed';

/**
 * Hand a task to the app's chat: the task's package (the brief, the task, its prompt, what counts as done, what the
 * tasks before it made, the skill to read) becomes the message; the input files go with it as references; `extra`
 * (an ask of the person's own, e.g. "have the agent write it for me") is said after the package. `words` puts the
 * package's own lines in the person's language (`package.*` keys); without them the package comes out in English.
 * The chat sends when the person sends the message.
 */
export function handTo(file: PlanFile, plan: Plan, task: Task, extra?: string, words?: Words): HandResult {
  const ask = chat.ask;
  if (!ask) return 'no-chat';
  const said = packageWords(words);
  try {
    /* package.mjs is JSDoc-typed with a PlanLike that carries a string index signature, which no TS interface
       (PlanFile) satisfies structurally though every field it reads matches; one bridge here — widened for the
       optional `words`, which the function takes once its own module grows it. */
    const packed = taskPackage as (
      file: Parameters<typeof taskPackage>[0],
      planId: string,
      taskId: string,
      words?: PackageWords,
    ) => ReturnType<typeof taskPackage>;
    const pkg = packed(file as unknown as Parameters<typeof taskPackage>[0], plan.id, task.id, said);
    if (!pkg) return 'failed';
    ask({ text: extra ? `${pkg.text}\n\n${extra}` : pkg.text, refs: pkg.refs.map((ref) => fileRef(ref.path, ref.label, said)) });
    return 'sent';
  } catch (e) {
    console.error('plan: task package failed', say(e));
    return 'failed';
  }
}
