/**
 * The task form's one place for its rules: what a field may hold (validators), how a form's state maps to and from a
 * Task, and the small builders every dialog makes its ops with. The dialogs (components/) read from the store and
 * write only `store.apply(ops)` with ops built here, so what a save means is said once.
 */
import type { CategoryKey, ChecklistItem, Link, Op, Owner, Plan, Task } from './types';
import { CAT_KEYS, SUBS } from './cats';
import { hasCycle, resourcesOf } from '../../graph.mjs';

/** `graph.mjs` is JavaScript: its `TaskLike`/`PlanLike` carry an index signature the `Task`/`Plan` interfaces (rightly)
    do not, so a Task is not directly assignable to it. Plain object copies across the boundary type-check and carry
    every field the graph reads. */
const asGraphTask = (task: Task) => ({ ...task });

/** A title may not be longer than this (the card and the dialog head both cut at it). */
export const TITLE_MAX = 80;

/** An id for a new task: `t-` plus six base32 characters (a-z2-7), the same shape `plan-core.mjs` makes on disk. */
export function newTaskId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let id = 't-';
  for (let i = 0; i < 6; i += 1) id += alphabet[Math.floor(Math.random() * alphabet.length)];
  return id;
}

/** An id for a form-drawn acceptance or checklist line (`a-…` / `c-…`). */
export const newItemId = (prefix: string): string => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;

/** A non-empty title of at most `TITLE_MAX` characters. */
export const validTitle = (title: string): boolean => title.trim().length > 0 && title.trim().length <= TITLE_MAX;

/** A due date as the file keeps it: `YYYY-MM-DD` and a real day. */
export const isDue = (due: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  const day = new Date(`${due}T00:00:00`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === due;
};

/** A resource (mutex key): a timeline (`timeline:<name>`) or the project's shared files (`shared:project`). */
export const validResource = (resource: string): boolean => /^timeline:[A-Za-z0-9_-]+$/.test(resource) || resource === 'shared:project';

/** The valid, de-duplicated resources of a list (what a save keeps; the rest is dropped quietly). */
export const cleanResources = (resources: readonly string[]): string[] =>
  [...new Set(resources.filter(validResource))];

/** The timeline a task edits, as its mutex key: its own, else `timeline:main` (the one film). */
export const timelineKeyOf = (task: Task): string => {
  const own = task.resources?.find((r) => r.startsWith('timeline:'));
  if (own) return own;
  const named = /timelines\/([^/]+)\//.exec(task.timeline ?? '');
  return named ? `timeline:${named[1]}` : 'timeline:main';
};

/** What kind of project thing a path is, as a Link stores it: a film page, a caption, project media, else a file. */
export function classifyPath(path: string): Link['kind'] {
  if (/(^|\/)film\.html$/i.test(path) || /^timelines\/[^/]+\/film\.html/i.test(path)) return 'timeline';
  if (/\.(srt|vtt)$/i.test(path)) return 'subtitle';
  if (/\.(mp4|mov|webm|mkv|avi|png|jpe?g|gif|webp|avif|mp3|wav|m4a|flac)$/i.test(path)) return 'asset';
  return 'file';
}

/** The resource keys the graph works out from what the task says (`resourcesOf`, which reads outputs too): empty for a
    task that names no output and no resource. */
export function declaredResources(task: Task, plan: Plan): string[] {
  try {
    return resourcesOf(asGraphTask(task), { tasks: plan.tasks.map(asGraphTask) });
  } catch {
    return [];
  }
}

/** The task's resource keys as the graph works them out; the timeline key alone when the graph has nothing to add (a
    task with no outputs and no explicit resources), which is how the runner reads such a task. */
export function taskResources(task: Task, plan: Plan): string[] {
  const keys = declaredResources(task, plan);
  return keys.length ? keys : [timelineKeyOf(task)];
}

/** Would adding `dep` to `id`'s deps close a loop? A self-dependency always would. `hasCycle` runs on a cloned plan,
    so the real file is never touched to find out. */
export function wouldCycle(plan: Plan, id: string, dep: string): boolean {
  if (dep === id) return true;
  const tasks = plan.tasks.map((t) => (t.id === id ? { ...t, deps: [...t.deps, dep] } : asGraphTask(t)));
  return hasCycle({ tasks });
}

/** The checklist with one item flipped (what a click on its box saves). */
export function toggleChecklist(task: Task, itemId: string): ChecklistItem[] {
  return (task.checklist ?? []).map((item) => (item.id === itemId ? { ...item, done: !item.done } : item));
}

/** Another task still holding the same timeline as `task` (the form's amber "will queue, not in parallel" line). A task
    that says nothing yet about what it uses has nothing to conflict over: the line waits for a resource or a link. */
export function conflictOnTimeline(plan: Plan, task: Task): Task | null {
  const declared = declaredResources(task, plan);
  if (!declared.length) return null;
  const mine = new Set(declared);
  for (const other of plan.tasks) {
    if (other.id === task.id || other.status === 'done') continue;
    if (taskResources(other, plan).some((key) => mine.has(key))) return other;
  }
  return null;
}

/* ── the form ── */

/** One "what counts as done" line as the form edits it (its `passed` stays as the task has it on a save). */
export interface AcceptanceDraft { id: string; text: string; by: 'machine' | 'person' }

/** One checklist line as the form edits it. */
export interface ChecklistDraft { id: string; text: string; done: boolean }

/** The whole form's state, editable freely; a save turns it into a Task or a batch of set ops. */
export interface FormState {
  title: string;
  cat: CategoryKey;
  sub: string;
  /** Index into the plan's `stages`. */
  stage: number;
  owner: Owner;
  ownerName: string;
  /** `YYYY-MM-DD`, or '' for none. */
  due: string;
  /** Higher runs first (`ready.mjs` orders by it); the menu offers high / normal / low as 1 / 0 / -1. */
  priority: number;
  deps: string[];
  links: Link[];
  acceptance: AcceptanceDraft[];
  /** A person must say yes before it counts. */
  review: boolean;
  prompt: string;
  checklist: ChecklistDraft[];
  note: string;
}

/** The form for a task (an edit) or for nothing (a new one, at the plan's first stage). */
export function formOf(task: Task | null, plan: Plan): FormState {
  if (!task) {
    return {
      title: '',
      cat: 'plan',
      sub: SUBS.plan[0]!.key,
      stage: 0,
      owner: 'agent',
      ownerName: '',
      due: '',
      priority: 0,
      deps: [],
      links: [],
      acceptance: [],
      review: true,
      prompt: '',
      checklist: [],
      note: '',
    };
  }
  return {
    title: task.title,
    cat: task.cat,
    sub: SUBS[task.cat].some((s) => s.key === task.sub) ? task.sub : SUBS[task.cat][0]!.key,
    stage: Math.min(Math.max(task.stage, 0), Math.max(plan.stages.length - 1, 0)),
    owner: task.owner ?? 'me',
    ownerName: task.ownerName ?? '',
    due: task.due ?? '',
    priority: task.priority ?? 0,
    deps: [...task.deps],
    links: (task.links ?? []).map((link) => ({ ...link })),
    acceptance: (task.acceptance ?? []).map((a) => ({ id: a.id, text: a.text, by: a.by })),
    review: task.review ?? false,
    prompt: task.prompt ?? '',
    checklist: (task.checklist ?? []).map((c) => ({ id: c.id, text: c.text, done: c.done })),
    note: task.note ?? '',
  };
}

/** The new Task a save makes (`addTask`); the ids are made here, the rest as the form has it. */
export function taskOfForm(form: FormState): Task {
  return {
    id: newTaskId(),
    title: form.title.trim(),
    cat: form.cat,
    sub: form.sub,
    stage: form.stage,
    status: 'todo',
    deps: [...form.deps],
    ...(form.note.trim() ? { note: form.note.trim() } : {}),
    checklist: form.checklist.filter((c) => c.text.trim()).map((c) => ({ id: c.id, text: c.text.trim(), done: c.done })),
    ...(isDue(form.due) ? { due: form.due } : {}),
    owner: form.owner,
    ...(form.ownerName.trim() ? { ownerName: form.ownerName.trim() } : {}),
    links: form.links,
    ...(form.prompt.trim() ? { prompt: form.prompt } : {}),
    acceptance: form.acceptance.filter((a) => a.text.trim()).map((a) => ({ id: a.id, text: a.text.trim(), by: a.by, passed: null })),
    review: form.review,
    priority: form.priority,
  };
}

/** What a save of an existing task changes: one `set` op per changed field, each with the value it came from. */
export function opsFromForm(form: FormState, task: Task): Op[] {
  const ops: Op[] = [];
  const set = (field: string, to: unknown, from: unknown): void => {
    if (JSON.stringify(to) !== JSON.stringify(from)) ops.push({ op: 'set', id: task.id, field, from, to });
  };
  set('title', form.title.trim(), task.title);
  set('cat', form.cat, task.cat);
  set('sub', form.sub, task.sub);
  set('stage', form.stage, task.stage);
  set('owner', form.owner, task.owner ?? undefined);
  set('ownerName', form.ownerName.trim() || undefined, task.ownerName);
  set('due', isDue(form.due) ? form.due : undefined, task.due);
  set('priority', form.priority, task.priority ?? undefined);
  set('note', form.note.trim() || undefined, task.note);
  set('prompt', form.prompt.trim() || undefined, task.prompt);
  set('review', form.review, task.review ?? undefined);
  set(
    'checklist',
    form.checklist.filter((c) => c.text.trim()).map((c) => ({ id: c.id, text: c.text.trim(), done: c.done })),
    task.checklist ?? [],
  );
  set(
    'acceptance',
    form.acceptance.filter((a) => a.text.trim()).map((a) => ({ id: a.id, text: a.text.trim(), by: a.by, passed: task.acceptance?.find((old) => old.id === a.id)?.passed ?? null })),
    task.acceptance ?? [],
  );
  set('links', form.links, task.links ?? []);
  return ops;
}

/** Would a save change anything? (The Save button stays quiet when it would not.) */
export function formChanged(form: FormState, task: Task | null): boolean {
  if (!task) return true;
  return opsFromForm(form, task).length > 0;
}

/** A form's task type is always one of the eight (the palette buttons are drawn from `CATS`, but keep the guard). */
export function clampCat(cat: string): CategoryKey {
  return (CAT_KEYS as readonly string[]).includes(cat) ? (cat as CategoryKey) : 'plan';
}
