/**
 * Links to the project's things (panels.links): two panes, the left the categories
 * (timelines / assets / clips / subtitles / files / upstream outputs) with their counts, the right the rows —
 * checkbox + icon box + name and path + kind. The candidates are the project's own files (Studio's project listing)
 * and what the other tasks make (their `outputs`); the task's own links are in the list too, so a save can take them
 * back out. OK saves one `set` of the task's links, from what they were to what they now are. Opened from the task
 * form for a task not saved yet, there is no task to apply the `set` to: the picker edits the form's draft instead
 * (`useFormDraft` — the form's state), and the form's own save carries the links onto the plan.
 */
import * as React from 'react';
import { Check, Search } from 'lucide-react';
import { type ProjectFile } from 'openfilm/studio';
import { useProject } from 'openfilm/studio/react';
import { planStore, usePlanStore, useTask } from '../lib/store';
import { useWords } from '../lib/words';
import { classifyPath, taskOfForm } from '../lib/task-fields';
import { Btn, FloatCard, LinkIcon, baseName, kindWord } from './task-ui';
import { useFormDraft } from './TaskForm';
import type { Link, LinkKind, Plan, Task } from '../lib/types';

/** The categories, in the mock's order. */
const CAT_ORDER: readonly LinkKind[] = ['timeline', 'asset', 'clip', 'subtitle', 'file', 'input'];

interface Candidate { path: string; name: string; sub: string; kind: LinkKind }

export function LinkPicker() {
  const panel = usePlanStore((s) => s.panels.links);
  const task = useTask(panel?.id ?? null);
  const draft = useFormDraft(panel?.id ?? null);
  if (!panel || !planStore.plan || (!task && !draft)) return null;
  return (
    <FloatCard center y={84} w={560} onClose={() => planStore.close('links')}>
      <LinkPickerCard key={panel.id} id={panel.id} />
    </FloatCard>
  );
}

function LinkPickerCard({ id }: { id: string }) {
  const w = useWords();
  const plan = usePlanStore((s) => s.plan)!;
  const task = useTask(id);
  const draft = useFormDraft(id);
  const state = useProject(planStore.projectId ?? '');
  /* the saved task, or the form's draft read as one (a new task's links, before any save) */
  const seed = task ?? (draft ? taskOfForm(draft.form) : null);
  const [picked, setPicked] = React.useState<Set<string>>(() => new Set((seed?.links ?? []).map((l) => l.path)));
  const [cat, setCat] = React.useState<LinkKind>('timeline');
  const [query, setQuery] = React.useState('');
  const close = () => planStore.close('links');
  if (!seed) return null;

  const candidates = candidatesOf(plan, seed, state?.files ?? []);
  const word = query.trim().toLowerCase();
  const rows = candidates.filter((c) => c.kind === cat && (!word || `${c.name} ${c.path}`.toLowerCase().includes(word)));
  const counts = new Map<LinkKind, number>();
  for (const c of candidates) counts.set(c.kind, (counts.get(c.kind) ?? 0) + 1);
  const shown = CAT_ORDER.filter((kind) => (counts.get(kind) ?? 0) > 0);

  const ok = () => {
    const kept: Link[] = (seed.links ?? []).filter((l) => picked.has(l.path));
    const have = new Set(kept.map((l) => l.path));
    const added: Link[] = candidates
      .filter((c) => picked.has(c.path) && !have.has(c.path))
      .map((c) => ({ kind: c.kind, path: c.path, name: c.name }));
    if (draft && !task) {
      draft.edit({ ...draft.form, links: [...kept, ...added] });
      close();
      return;
    }
    void planStore.apply([{ op: 'set', id: task!.id, field: 'links', from: task!.links ?? [], to: [...kept, ...added] }]);
    close();
  };

  return (
    <div className="flex min-h-0 flex-col p-1.5">
      <label className="mb-2 flex h-8 shrink-0 items-center gap-2 rounded-lg bg-[var(--bg-field)] px-2.5 text-[var(--text-faint)]">
        <Search size={14} strokeWidth={1.75} aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={w('links.search')}
          aria-label={w('links.search')}
          className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
        />
      </label>
      <div className="flex min-h-0 flex-1 gap-1.5">
        <div className="flex w-[124px] shrink-0 flex-col gap-px">
          {shown.map((kind) => (
            <button
              key={kind}
              type="button"
              onClick={() => setCat(kind)}
              className={`flex h-[28px] items-center justify-between rounded-[7px] px-2 text-[12.5px] ${
                kind === cat ? 'bg-[var(--bg-hover)]' : 'hover:bg-[var(--bg-hover)]'
              }`}
            >
              <span className="min-w-0 truncate">{w(`links.cat.${kind}`)}</span>
              <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-faint)]">{counts.get(kind)}</span>
            </button>
          ))}
          {!shown.length ? <p className="px-2 py-2 text-[11.5px] text-[var(--text-faint)]">{w('links.empty')}</p> : null}
        </div>
        <div className="quiet-scroll min-h-0 min-w-0 flex-1 overflow-y-auto">
          {rows.map((c) => {
            const on = picked.has(c.path);
            return (
              <button
                key={c.path}
                type="button"
                onClick={() => {
                  const next = new Set(picked);
                  if (on) next.delete(c.path); else next.add(c.path);
                  setPicked(next);
                }}
                className={`flex w-full items-center gap-2 rounded-[7px] p-[5px_8px] text-left text-[12.5px] ${on ? 'bg-[var(--bg-hover)]' : 'hover:bg-[var(--bg-hover)]'}`}
              >
                <span
                  className={`grid h-4 w-4 shrink-0 place-items-center rounded-[4px] ${
                    on ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'shadow-[inset_0_0_0_1.5px_var(--border-strong)]'
                  }`}
                >
                  {on ? <Check size={12} strokeWidth={2.5} aria-hidden /> : null}
                </span>
                <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[6px] bg-[var(--bg-field)] text-[var(--text-muted)]">
                  <LinkIcon kind={c.kind} size={15} />
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block truncate font-semibold">{c.name}</b>
                  <span className="block truncate text-[11px] text-[var(--text-faint)]">{c.sub || c.path}</span>
                </span>
                <span className="shrink-0 text-[11px] text-[var(--text-faint)]">{kindWord(c.kind, w)}</span>
              </button>
            );
          })}
          {!rows.length ? (
            <p className="px-2 py-3 text-center text-[12px] text-[var(--text-faint)]">{w('links.emptyCat')}</p>
          ) : null}
        </div>
      </div>
      <div className="mt-1.5 flex shrink-0 items-center gap-2 border-t border-[var(--menu-line)] px-1.5 pb-0.5 pt-2 text-[12px] text-[var(--text-muted)]">
        <span>{w('links.selected', { n: picked.size })}</span>
        <span className="flex-1" />
        <Btn kind="quiet" sm onClick={close}>{w('common.cancel')}</Btn>
        <Btn kind="primary" sm onClick={ok}>{w('links.apply')}</Btn>
      </div>
    </div>
  );
}

/** The pickable things: the project's files, what other tasks make, and what the task is already linked to. */
function candidatesOf(plan: Plan, task: Task, files: readonly ProjectFile[]): Candidate[] {
  const out = new Map<string, Candidate>();
  const put = (path: string, name: string, sub: string, kind: LinkKind) => {
    if (out.has(path)) return;
    out.set(path, { path, name, sub, kind });
  };
  for (const file of files) {
    if (file.kind === 'mg') put(file.path, file.name, file.path, 'timeline');
    else if (file.kind === 'video' || file.kind === 'image' || file.kind === 'audio') put(file.path, file.name, file.path, 'asset');
    else put(file.path, file.name, file.path, classifyPath(file.path));
  }
  for (const other of plan.tasks) {
    if (other.id === task.id) continue;
    for (const made of other.outputs ?? []) {
      put(made, baseName(made), `${other.title} · ${made}`, classifyPath(made));
    }
  }
  /* the task's own links stay listed (their category, their word), so a save can drop them */
  for (const link of task.links ?? []) {
    put(link.path, link.name ?? baseName(link.path), link.path, link.kind);
  }
  return [...out.values()];
}
