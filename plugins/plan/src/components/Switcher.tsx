/**
 * The top-left switcher, after the canvas's BoardSwitcher widened to 400: a capsule naming
 * the plan shown, opening a menu with this project's plans (pick one to show; a row's ··· renames, copies, removes
 * it), a new-plan row, all the projects on this computer (open one the way the canvas opens a project), and a line
 * saying outside projects are not listed. Everything is read from the planStore.
 */
import { useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { Check, ChevronDown, Eye, MoreHorizontal, Network, Plus, Target, TriangleAlert } from 'lucide-react';
import { openProject } from 'openfilm/studio';
import { ConfirmDialog, Popover, Tooltip } from 'openfilm/studio/ui';
import { planStore, usePlanStore, useWords } from '../lib/store';
import { CAT_HUE, catVar } from '../lib/palette';
import { newLocalId } from './NewPlan';
import type { Plan, ProjectSummary } from '../lib/types';

/** the capsule: 32 high, 8 round, the raised color a little see-through, a hairline round it (the canvas's pill) */
const PILL =
  'flex h-8 items-center rounded-[8px] border-[0.5px] !border-[var(--border-strong)] bg-[color-mix(in_srgb,var(--bg-raised)_80%,transparent)] backdrop-blur-md';

/** a status chip: a count with its word, red for stuck, amber for waiting for review (the mock's chips) */
const CHIP = 'inline-flex h-[18px] shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium';

/** a copy of a plan with fresh ids everywhere, so both can live in one file: tasks re-id'd, deps re-pointed,
 * proposals left out (they asked about the original's wires). Ids are made here, in the page, with the same shape
 * plan-core.mjs uses (`p-`/`t-` + six base32 characters). */
function copiedPlan(source: Plan, title: string): Plan {
  const map = new Map<string, string>();
  for (const task of source.tasks) map.set(task.id, newLocalId('t'));
  return {
    ...source,
    id: newLocalId('p'),
    title,
    proposals: undefined,
    tasks: source.tasks.map((task) => ({
      ...task,
      id: map.get(task.id) ?? newLocalId('t'),
      deps: task.deps.map((dep) => map.get(dep) ?? dep),
    })),
  };
}

/** a section's title: its name, a count chip, and a hint on the right (the mock's .mtitle) */
function SectionTitle({ title, count, hint }: { title: string; count: number; hint?: string }) {
  return (
    <div
      className="flex items-center gap-1.5 px-[calc(var(--menu-pad)+var(--menu-row-px))] pb-1.5 pt-2 text-[12px]"
      style={{ color: 'var(--text-faint)' }}
    >
      <span>{title}</span>
      <span className="rounded-full px-1.5 text-[10.5px] font-semibold leading-4" style={{ background: 'var(--bg-hover)', color: 'var(--text-faint)' }}>
        {count}
      </span>
      {hint ? <span className="ml-auto font-normal">{hint}</span> : null}
    </div>
  );
}

/** the second line of a row: a 4px progress bar and the tail on its right (the mock's .sw-l2) */
function SecondLine({ pct, ok, tail }: { pct: number; ok: boolean; tail: string }) {
  return (
    <div className="mt-[5px] flex items-center gap-2">
      <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full" style={{ background: 'var(--bg-hover)' }}>
        {pct > 0 ? (
          <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: ok ? 'var(--ok)' : 'var(--accent)' }} />
        ) : null}
      </span>
      <span className="min-w-[140px] shrink-0 text-right text-[11px]" style={{ color: 'var(--menu-muted)' }}>
        {tail}
      </span>
    </div>
  );
}

export function PlanSwitcher() {
  const words = useWords();
  const file = usePlanStore((s) => s.file);
  const plan = usePlanStore((s) => s.plan);
  const projectsAll = usePlanStore((s) => s.projects);
  const nextId = usePlanStore((s) => s.ready.next);
  /* open is the store's panel (`panels.switcher`), so anything (a command, a shortcut) can open the list */
  const open = usePlanStore((s) => s.panels.switcher);
  /* a row's ··· open: which plan, and how far down the menu it is */
  const [more, setMore] = useState<string | null>(null);
  const [moreTop, setMoreTop] = useState(0);
  const [renaming, setRenaming] = useState<string | null>(null);
  /* what is typed as the name; untouched, the name it has */
  const [draft, setDraft] = useState<string | null>(null);
  /* the remove asks first, as the canvas's does */
  const [removing, setRemoving] = useState<{ id: string; title: string; tasks: number } | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  /* the project this workbench is on: the store keeps its own id (every route call needs it) as an extra
   * (`PlanStoreInstance.projectId`, null before the element's `project-id` lands) */
  const projectId: string = usePlanStore((s) => s.projectId) ?? '';

  if (!plan || !file) return null;

  const thisProject = projectsAll.find((p) => p.id === projectId) ?? null;
  /* by last opened, newest first */
  const projects = [...projectsAll].sort((a, b) => (a.openedAt < b.openedAt ? 1 : -1));

  const close = () => {
    planStore.close('switcher');
    setMore(null);
    doneRename();
  };
  const openMore = (event: ReactMouseEvent<HTMLButtonElement>, id: string) => {
    event.stopPropagation();
    const row = event.currentTarget.getBoundingClientRect();
    const box = panel.current?.getBoundingClientRect();
    if (box) setMoreTop(row.bottom - box.top + 2);
    setMore(more === id ? null : id);
  };
  const startRename = (id: string) => {
    setRenaming(id);
    setDraft(null);
    setMore(null);
  };
  function doneRename() {
    const current = renaming ? file?.plans.find((p) => p.id === renaming) : undefined;
    if (renaming && current && draft !== null && draft.trim() !== '' && draft.trim() !== current.title) {
      void planStore.renamePlan(renaming, draft.trim());
    }
    setRenaming(null);
  }
  const copyOne = (id: string) => {
    const source = file.plans.find((p) => p.id === id);
    if (!source) return;
    void planStore.addPlan(copiedPlan(source, words('switcher.copySuffix').replace('{title}', source.title)));
  };
  const askRemove = (id: string) => {
    const source = file.plans.find((p) => p.id === id);
    setRemoving({ id, title: source?.title ?? '', tasks: source?.tasks.length ?? 0 });
    close();
  };

  const chips = (stuck: number, review: number) => {
    if (stuck > 0) {
      return (
        <span className={CHIP} style={{ color: 'var(--err)', background: 'color-mix(in srgb, var(--err) 12%, transparent)' }}>
          <TriangleAlert size={11} />
          {`${stuck} ${words('common.stuck')}`}
        </span>
      );
    }
    if (review > 0) {
      return (
        <span className={CHIP} style={{ color: 'var(--warn)', background: 'color-mix(in srgb, var(--warn) 12%, transparent)' }}>
          <Eye size={11} />
          {`${review} ${words('common.reviewPending')}`}
        </span>
      );
    }
    return null;
  };

  /* this project's plans, the file's order */
  const planRows = file.plans.map((p) => {
    const total = p.tasks.length;
    const done = p.tasks.filter((t) => t.status === 'done').length;
    const stuck = p.tasks.filter((t) => t.status === 'stuck').length;
    const review = p.tasks.filter((t) => t.status === 'review').length;
    const current = p.id === file.current;
    const nextTitle =
      current && nextId ? (p.tasks.find((t) => t.id === nextId)?.title ?? null) : null;
    const pct = total === 0 ? 0 : Math.round((done / total) * 100);
    const tail =
      total === 0
        ? words('switcher.notStarted')
        : current && nextTitle
          ? `${done}/${total} · ${words('common.next')} ${nextTitle}`
          : `${done}/${total}`;
    return { p, total, done, stuck, review, current, pct, tail };
  });

  /* all projects, each from its summary */
  const projectRows = projects.map((p: ProjectSummary) => {
    let done = 0;
    let total = 0;
    let stuck = 0;
    let review = 0;
    for (const pl of p.plans) {
      done += pl.done;
      total += pl.total;
      stuck += pl.stuck;
      review += pl.review;
    }
    const first = p.plans[0];
    const pct = total === 0 ? 0 : Math.round((done / total) * 100);
    const tail =
      total === 0
        ? words('switcher.notStarted')
        : done === total
          ? words('switcher.allDone')
          : first
            ? `${first.title} · ${first.next ?? `${done}/${total}`}`
            : `${done}/${total}`;
    return { p, stuck, review, pct, ok: total > 0 && done === total, tail, current: p.id === projectId };
  });

  const renameField = (name: string) => (
    <input
      autoFocus
      value={draft ?? name}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={doneRename}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') doneRename();
        if (event.key === 'Escape') setRenaming(null);
      }}
      onClick={(event) => event.stopPropagation()}
      className="of-rename h-[var(--menu-row-h)] w-full rounded-[var(--menu-row-radius)] bg-[var(--menu-hover)] px-[var(--menu-row-px)] text-[var(--menu-text)]"
    />
  );

  const moreMenu = more !== null ? (
    <div className="of-menu absolute left-[224px] z-10 w-[168px]" style={{ top: moreTop }}>
      <button type="button" className="of-menu-item" onClick={() => startRename(more)}>
        {words('switcher.rename')}
      </button>
      <button
        type="button"
        className="of-menu-item"
        onClick={() => {
          const id = more;
          close();
          copyOne(id);
        }}
      >
        {words('common.copy')}
      </button>
      <button
        type="button"
        disabled={file.plans.length < 2}
        title={file.plans.length < 2 ? words('switcher.onlyOne') : undefined}
        data-danger=""
        className="of-menu-item"
        onClick={() => askRemove(more)}
      >
        {words('common.delete')}
      </button>
    </div>
  ) : null;

  return (
    <div className="pointer-events-auto absolute left-2 top-2 z-20 flex items-center gap-2">
      <Popover
        open={open}
        onOpenChange={(v) => {
          if (v) planStore.open('switcher');
          else close();
        }}
        trigger={(
          <span className={PILL}>
            <button
              type="button"
              onClick={() => (open ? close() : planStore.open('switcher'))}
              className={`flex h-8 max-w-[260px] items-center gap-1 rounded-[8px] px-2 text-[13px] transition hover:bg-[var(--bg-hover)] ${open ? 'bg-[var(--bg-hover)]' : ''}`}
              style={{ color: 'var(--text)' }}
            >
              <span className="truncate">{plan.title}</span>
              {file.plans.length > 1 ? (
                <span className="of-menu-badge" style={{ marginInlineStart: 0 }}>
                  {file.plans.length}
                </span>
              ) : null}
              <ChevronDown size={12} className={`shrink-0 transition ${open ? 'rotate-180' : ''}`} style={{ color: 'var(--text-muted)' }} />
            </button>
          </span>
        )}
      >
        <div ref={panel} className="of-menu relative w-[400px]">
          {/* the header: this project (icon + name), a new plan, and the ··· that acts on the plan shown */}
          <div className="flex items-center gap-2 px-2 pb-1 pt-1.5 text-[13px]">
            <span
              className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md"
              style={{
                background: catVar(CAT_HUE.deliver, 1),
                boxShadow: `inset 0 0 0 1px ${catVar(CAT_HUE.deliver, 4)}`,
                color: catVar(CAT_HUE.deliver, 5),
              }}
            >
              <Target size={13} />
            </span>
            <span className="min-w-0 flex-1 truncate font-semibold" style={{ color: 'var(--menu-text)' }}>
              {thisProject?.name ?? projectId}
            </span>
            <Tooltip label={words('switcher.newPlan')}>
              <button
                type="button"
                aria-label={words('switcher.newPlan')}
                onClick={() => {
                  close();
                  planStore.open('newPlan');
                }}
                className="flex h-6 w-6 items-center justify-center rounded-[var(--menu-row-radius)] text-[var(--menu-text)] hover:bg-[var(--menu-hover)]"
              >
                <Plus size={15} />
              </button>
            </Tooltip>
            <button
              type="button"
              aria-label={words('switcher.more')}
              onClick={(event) => openMore(event, file.current)}
              className="flex h-6 w-6 items-center justify-center rounded-[var(--menu-row-radius)] text-[var(--menu-muted)] hover:bg-[var(--menu-hover)] hover:text-[var(--menu-text)]"
            >
              <MoreHorizontal size={15} />
            </button>
          </div>
          <div className="max-h-[min(520px,calc(100vh-96px))] overflow-y-auto">
            <SectionTitle title={words('switcher.plansTitle')} count={file.plans.length} />
            {planRows.map((row) =>
              renaming === row.p.id ? (
                <div key={row.p.id} className="px-[var(--menu-row-px)] py-0.5">
                  {renameField(row.p.title)}
                </div>
              ) : (
                <div
                  key={row.p.id}
                  role="button"
                  tabIndex={0}
                  className={`group/row cursor-pointer rounded-[var(--menu-row-radius)] px-[var(--menu-row-px)] pb-[7px] pt-[6px] hover:bg-[var(--menu-hover)] ${row.current && more !== row.p.id ? 'bg-[var(--bg-hover)]' : ''}`}
                  onClick={() => {
                    void planStore.showPlan(row.p.id);
                    close();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      void planStore.showPlan(row.p.id);
                      close();
                    }
                  }}
                >
                  <div className="flex items-center gap-1.5 text-[13px]">
                    <span className="min-w-0 flex-1 truncate font-semibold" style={{ color: 'var(--menu-text)' }}>
                      {row.p.title}
                    </span>
                    {chips(row.stuck, row.review)}
                    <button
                      type="button"
                      aria-label={words('switcher.more')}
                      onClick={(event) => openMore(event, row.p.id)}
                      className={`h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--menu-muted)] hover:text-[var(--menu-text)] ${more === row.p.id ? 'flex' : 'hidden group-hover/row:flex'}`}
                    >
                      <MoreHorizontal size={14} />
                    </button>
                    {row.current && more !== row.p.id ? <Check aria-hidden size={15} className="shrink-0 text-[var(--accent)]" /> : null}
                  </div>
                  <SecondLine pct={row.pct} ok={row.total > 0 && row.done === row.total} tail={row.tail} />
                </div>
              ),
            )}
            <button
              type="button"
              className="of-menu-item"
              onClick={() => {
                close();
                planStore.open('newPlan');
              }}
            >
              <span className="of-menu-icon">
                <Plus />
              </span>
              <span className="min-w-0 flex-1 truncate">{words('switcher.newPlan')}</span>
              <span className="of-menu-hint">{words('switcher.newPlanHint')}</span>
            </button>
            <div className="of-menu-sep" />
            <SectionTitle title={words('switcher.projectsTitle')} count={projects.length} hint={words('switcher.byRecent')} />
            {projectRows.map((row) => (
              <div
                key={row.p.id}
                role="button"
                tabIndex={0}
                className={`cursor-pointer rounded-[var(--menu-row-radius)] px-[var(--menu-row-px)] pb-[7px] pt-[6px] hover:bg-[var(--menu-hover)] ${row.current ? 'bg-[var(--bg-hover)]' : ''}`}
                onClick={() => {
                  openProject(row.p.id);
                  close();
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    openProject(row.p.id);
                    close();
                  }
                }}
              >
                <div className="flex items-center gap-1.5 text-[13px]">
                  <span className="min-w-0 flex-1 truncate font-semibold" style={{ color: 'var(--menu-text)' }}>
                    {row.p.name}
                  </span>
                  {chips(row.stuck, row.review)}
                  {row.current ? <Check aria-hidden size={15} className="shrink-0 text-[var(--accent)]" /> : null}
                </div>
                <SecondLine pct={row.pct} ok={row.ok} tail={row.tail} />
              </div>
            ))}
            <div className="of-menu-sep" />
            <div className="flex items-start gap-1.5 px-[calc(var(--menu-pad)+var(--menu-row-px))] py-1.5 text-[11px] leading-relaxed" style={{ color: 'var(--menu-muted)' }}>
              <Network size={13} className="mt-0.5 shrink-0" />
              <span>{words('switcher.externalNote')}</span>
            </div>
          </div>
          {moreMenu}
        </div>
      </Popover>
      <ConfirmDialog
        open={removing !== null}
        danger
        title={words('switcher.removeTitle')}
        description={
          removing
            ? words('switcher.removeAsk').replace('{title}', removing.title).replace('{n}', String(removing.tasks))
            : ''
        }
        confirmLabel={words('common.delete')}
        cancelLabel={words('common.cancel')}
        onConfirm={() => {
          const id = removing?.id;
          setRemoving(null);
          if (id) void planStore.removePlan(id);
        }}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
