/**
 * The task detail (panels.detail): a 1020×680 dialog, the left 392 px scrollable and ordered by how much it
 * matters (state at a glance, what counts as done, the evidence, the basics, the checklist, the note, the links), the
 * right one whole pane — the prompt for the agent, or the review's output preview (ReviewPanel) while the task waits
 * for its person. `panels.detail.id === 'brief'` is the plan's brief card instead: the same frame, the brief's
 * sections on the left, its full text editable on the right.
 */
import * as React from 'react';
import {
  ArrowUp, BookOpen, Braces, Calendar, Check, ChevronDown, ClipboardList, Clock, Copy, Ellipsis, Eye, History,
  Layers, Link2, MessageSquare, Paperclip, Palette, Sparkles, Target, Timer, Undo2, Wrench, X,
} from 'lucide-react';
import { open as openLink, toast } from 'openfilm/studio';
import { ContextMenu, Popover, type ContextMenuEntry } from 'openfilm/studio/ui';
import { planStore, usePlanStore, useTask } from '../lib/store';
import { useWords } from '../lib/words';
import { CATS, subOf } from '../lib/cats';
import { toggleChecklist } from '../lib/task-fields';
import type { PlanStore } from '../lib/store-api';
import type { Brief, Evidence, Plan, Task, Words } from '../lib/types';
import {
  Btn, Ck, IconBox, KV, LinkIcon, LinkRow, PlanDialog, Section, StateChip, TypeChip, baseName, dueLabel, fmtClock,
  kindWord, minsBetween, outIconOf, outKindWord, iconOf,
} from './task-ui';
import { ReviewPanel } from './ReviewPanel';

export function TaskDetail() {
  const panel = usePlanStore((s) => s.panels.detail);
  const w = useWords();
  if (!panel) return null;
  const close = () => planStore.close('detail');
  if (panel.id === 'brief') {
    return (
      <PlanDialog w={1020} h={680} label={w('common.brief')} onClose={close}>
        <BriefDetail onClose={close} />
      </PlanDialog>
    );
  }
  return (
    <PlanDialog w={1020} h={680} label={w('detail.title')} onClose={close}>
      <TaskDetailCard id={panel.id} />
    </PlanDialog>
  );
}

/* ── one task ── */

function TaskDetailCard({ id }: { id: string }) {
  const plan = usePlanStore((s) => s.plan);
  const run = usePlanStore((s) => s.run);
  const w = useWords();
  const task = useTask(id);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  if (!task || !plan) return null;
  const review = task.status === 'review';
  const CatIcon = iconOf(CATS.find((c) => c.key === task.cat)?.icon ?? 'ClipboardList');
  const close = () => planStore.close('detail');

  const approve = () => {
    if (run.phase !== 'idle') void planStore.answer(task.id, true);
    else void planStore.apply([{ op: 'set', id: task.id, field: 'status', from: 'review', to: 'done' }]);
  };
  const pause = () => {
    void planStore.apply([
      { op: 'set', id: task.id, field: 'status', from: 'doing', to: 'todo' },
      { op: 'release', id: task.id },
    ]);
    close();
  };
  const handTo = () => planStore.handTo(task);
  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).then(() => toast(w('common.copied')));
  };
  const menuItems: ContextMenuEntry[] = [
    { id: 'copy-prompt', label: w('detail.menuCopyPrompt'), disabled: !task.prompt, onSelect: () => task.prompt && copy(task.prompt) },
    { id: 'copy-id', label: w('detail.menuCopyId'), onSelect: () => copy(task.id) },
    { id: 'see-export', label: w('detail.menuSeeExport'), onSelect: () => planStore.open('export') },
  ];

  return (
    <div data-plan-detail="" className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* head */}
      <div className="flex shrink-0 items-center gap-2.5 pb-3 pl-5 pr-4 pt-4">
        <IconBox cat={task.cat}><CatIcon size={15} strokeWidth={1.75} aria-hidden /></IconBox>
        <h2 className="truncate text-[18px] font-semibold tracking-[-0.01em]">{task.title}</h2>
        <span className="shrink-0 text-[12px] text-[var(--text-faint)]">{task.id}</span>
        <TypeChip cat={task.cat} label={`${w(`cat.${task.cat}`)} · ${w(`sub.${task.cat}.${subOf(task.cat, task.sub).key}`)}`} />
        {review ? (
          <StateChip tone="warn">
            <Eye size={13} strokeWidth={1.75} aria-hidden />
            {w('status.card.review')}
          </StateChip>
        ) : null}
        <span className="flex-1" />
        <Btn kind="secondary" onClick={() => planStore.open('history', { task: task.id })}>
          <History size={14} strokeWidth={1.75} aria-hidden />
          {w('detail.backToHistory')}
        </Btn>
        <button
          type="button"
          aria-label={w('detail.more')}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.right, y: r.bottom + 6 });
          }}
          className="grid h-7 w-7 place-items-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          <Ellipsis size={16} strokeWidth={1.75} aria-hidden />
        </button>
        <button
          type="button"
          aria-label={w('common.close')}
          onClick={close}
          className="grid h-7 w-7 place-items-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          <X size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      {/* body */}
      <div className="flex min-h-0 flex-1">
        <div className="quiet-scroll min-h-0 w-[392px] shrink-0 overflow-y-auto border-r border-[var(--border)] pl-5 pr-6">
          <StateHead task={task} />
          <Section icon={<Check size={14} strokeWidth={1.75} aria-hidden />} title={w('detail.acceptance')}>
            <AcceptanceList task={task} />
          </Section>
          {(task.evidence?.length ?? 0) > 0 ? (
            <Section icon={<Layers size={14} strokeWidth={1.75} aria-hidden />} title={w('detail.evidence')}>
              <EvidenceList evidence={task.evidence ?? []} />
            </Section>
          ) : null}
          {review ? <OutputsSection task={task} /> : null}
          {review ? <WhoDid task={task} /> : null}
          <Section icon={<Target size={14} strokeWidth={1.75} aria-hidden />} title={w('detail.info')}>
            <div className="grid grid-cols-[64px_1fr] items-center gap-x-2.5 gap-y-[7px] text-[12.5px]">
              <KV k={w('detail.owner')} v={<OwnerWord task={task} />} />
              {task.due ? (
                <KV
                  k={w('detail.due')}
                  v={(
                    <>
                      <Calendar size={14} strokeWidth={1.75} className="text-[var(--text-muted)]" aria-hidden />
                      {dueLabel(task.due, w)}
                    </>
                  )}
                />
              ) : null}
              <KV
                k={w('detail.where')}
                v={(
                  <>
                    <Layers size={14} strokeWidth={1.75} className="text-[var(--text-muted)]" aria-hidden />
                    {stageOf(task, plan, w)}
                  </>
                )}
              />
              <KV k={w('detail.added')} v={<AddedWord task={task} />} />
            </div>
          </Section>
          {(task.checklist?.length ?? 0) > 0 ? (
            <Section
              icon={<ClipboardList size={14} strokeWidth={1.75} aria-hidden />}
              title={w('detail.checklist')}
              cnt={`${(task.checklist ?? []).filter((c) => c.done).length}/${(task.checklist ?? []).length}`}
            >
              <div className="grid gap-1.5">
                {(task.checklist ?? []).map((item) => (
                  <Ck
                    key={item.id}
                    on={item.done}
                    onClick={() => {
                      void planStore.apply([{
                        op: 'set', id: task.id, field: 'checklist',
                        from: task.checklist ?? [],
                        to: toggleChecklist(task, item.id),
                      }]);
                    }}
                  >
                    {item.text}
                  </Ck>
                ))}
              </div>
            </Section>
          ) : null}
          {task.note ? (
            <Section icon={<MessageSquare size={14} strokeWidth={1.75} aria-hidden />} title={w('detail.note')}>
              <p className="whitespace-pre-line text-[12.5px] leading-relaxed text-[var(--text)]">{task.note}</p>
            </Section>
          ) : null}
          {(task.links?.length ?? 0) > 0 ? (
            <Section icon={<Link2 size={14} strokeWidth={1.75} aria-hidden />} title={w('detail.links')}>
              <div className="grid gap-[5px]">
                {(task.links ?? []).map((link, i) => (
                  <LinkRow
                    key={`${link.path}-${i}`}
                    icon={<LinkIcon kind={link.kind} />}
                    name={link.name ?? baseName(link.path)}
                    kind={kindWord(link.kind, w)}
                    onOpen={() => openLink(link.path)}
                  />
                ))}
              </div>
            </Section>
          ) : null}
          <div className="pb-2" />
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col px-5 py-3.5">
          {review ? <ReviewPanel /> : <PromptPane task={task} />}
        </div>
      </div>
      {/* foot */}
      <div className="flex shrink-0 items-center gap-2 border-t border-[var(--border)] bg-[var(--bg-panel)] px-5 py-3">
        <span className="text-[11.5px] text-[var(--text-faint)]">
          {review ? w('detail.reviewMeta') : w('detail.footArchive')}
        </span>
        <span className="flex-1" />
        {review ? (
          <>
            <span data-plan-reject-btn="">
              <Btn kind="secondary" keep onClick={() => planStore.open('reject', { id: task.id })}>
                <Undo2 size={14} strokeWidth={1.75} aria-hidden />
                <span className="text-[var(--err)]">{w('detail.reject')}</span>
              </Btn>
            </span>
            <Btn kind="primary" onClick={approve}>
              <Check size={14} strokeWidth={2} aria-hidden />
              {w('detail.approve')}
            </Btn>
          </>
        ) : task.status === 'doing' ? (
          <>
            <Btn kind="secondary" onClick={pause}>{w('detail.pause')}</Btn>
            <Btn kind="primary" onClick={handTo}>
              <ArrowUp size={14} strokeWidth={1.75} aria-hidden />
              {w('detail.handTo')}
            </Btn>
          </>
        ) : (task.status === 'todo' || task.status === 'stuck') ? (
          <Btn kind="primary" onClick={handTo}>
            <ArrowUp size={14} strokeWidth={1.75} aria-hidden />
            {w('detail.handTo')}
          </Btn>
        ) : null}
      </div>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} align="end" items={menuItems} onClose={() => setMenu(null)} />
      ) : null}
    </div>
  );
}

/* ── state at a glance ── */

function StateHead({ task }: { task: Task }) {
  const plan = usePlanStore((s) => s.plan);
  const readyIds = usePlanStore((s) => s.ready.ready);
  const w = useWords();
  const [now, setNow] = React.useState(() => Date.now());
  const doing = task.status === 'doing';
  React.useEffect(() => {
    if (!doing) return;
    const stop = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(stop);
  }, [doing]);
  const review = task.status === 'review';
  const endAt = review
    ? task.evidence?.length ? task.evidence[task.evidence.length - 1]!.at : task.heartbeatAt ?? new Date().toISOString()
    : '';
  const mins = review ? minsBetween(task.claimAt, new Date(endAt).getTime()) : minsBetween(task.claimAt, now);
  const blocker = firstBlocker(task, plan);
  const line = doing
    ? w('detail.stateDoing', { who: task.by ?? w('form.ownerAgent'), mins, at: fmtClock(task.claimAt ?? '') })
    : review
      ? w('detail.stateReview', { mins, at: fmtClock(endAt) })
      : task.status === 'todo'
        ? (readyIds.includes(task.id)
          ? w('common.ready')
          : blocker ? w('common.blocked', { task: blocker }) : '')
        : task.status === 'stuck'
          ? task.why ?? ''
          : '';
  return (
    <div className="flex items-center gap-3 pb-3.5 pt-1.5">
      <span
        className="h-[18px] w-[18px] shrink-0 rounded-full"
        style={review
          ? { background: 'var(--warn)', boxShadow: '0 0 0 4px color-mix(in srgb, var(--warn) 14%, transparent)' }
          : { background: 'var(--accent)', boxShadow: '0 0 0 4px color-mix(in srgb, var(--accent) 14%, transparent)' }}
        aria-hidden
      />
      <div className="min-w-0">
        <b className="block text-[19px] font-semibold leading-[1.25]">
          {review ? w('status.card.review') : w(`status.${task.status}`)}
        </b>
        {line ? <span className="text-[12.5px] text-[var(--text-muted)]">{line}</span> : null}
      </div>
    </div>
  );
}

/** The first not-done dependency's title (what `common.blocked` names); null when nothing blocks. */
function firstBlocker(task: Task, plan: Plan | null): string | null {
  if (!plan) return null;
  const open = task.deps
    .map((id) => plan.tasks.find((t) => t.id === id))
    .find((t) => t && t.status !== 'done');
  return open ? open.title : null;
}

/* ── acceptance / evidence ── */

function AcceptanceList({ task }: { task: Task }) {
  const w = useWords();
  const items = task.acceptance ?? [];
  if (!items.length) return <p className="text-[12.5px] text-[var(--text-faint)]">{w('detail.noAcceptance')}</p>;
  return (
    <div className="grid gap-1.5 text-[12.5px]">
      {items.map((item) => {
        const passed = item.passed;
        const person = item.by === 'person';
        return (
          <div key={item.id} className="flex items-start gap-2">
            {passed === true ? (
              <Check size={14} strokeWidth={2} className="mt-[2px] shrink-0 text-[var(--ok)]" aria-hidden />
            ) : passed === false ? (
              <X size={14} strokeWidth={2} className="mt-[2px] shrink-0 text-[var(--err)]" aria-hidden />
            ) : person ? (
              <Eye size={14} strokeWidth={1.75} className="mt-[2px] shrink-0 text-[var(--warn)]" aria-hidden />
            ) : (
              <Clock size={14} strokeWidth={1.75} className="mt-[2px] shrink-0 text-[var(--text-muted)]" aria-hidden />
            )}
            <span className="min-w-0 flex-1 text-[var(--text)]">
              {item.by === 'machine' ? <code className="font-mono text-[12px]">{item.text}</code> : item.text}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function EvidenceList({ evidence }: { evidence: readonly Evidence[] }) {
  const w = useWords();
  return (
    <div className="grid gap-1.5 text-[12px]">
      {evidence.map((ev, i) => (
        <div key={`${ev.at}-${i}`} className="flex items-center gap-2">
          {ev.state === 'review'
            ? <Eye size={14} strokeWidth={1.75} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
            : <Clock size={14} strokeWidth={1.75} className="shrink-0 text-[var(--text-muted)]" aria-hidden />}
          <span className="min-w-0 flex-1 truncate text-[var(--text)]">
            {fmtClock(ev.at)} · {ev.what}
          </span>
          <span className={`shrink-0 text-[11px] font-semibold ${ev.state === 'review' ? 'text-[var(--warn)]' : 'text-[var(--ok)]'}`}>
            {w(`detail.ev.${ev.state}`)}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ── review: outputs and who did it (left column) ── */

function OutputsSection({ task }: { task: Task }) {
  const w = useWords();
  const paths = [...(task.outputs ?? []), ...(task.links ?? []).map((l) => l.path)];
  const seen = new Set<string>();
  const rows = paths.filter((p) => (seen.has(p) ? false : (seen.add(p), true)));
  if (!rows.length) return null;
  return (
    <Section icon={<Paperclip size={14} strokeWidth={1.75} aria-hidden />} title={w('detail.outputs')}>
      <div className="grid gap-[5px]">
        {rows.map((path) => (
          <LinkRow
            key={path}
            icon={outIconOf(path)}
            name={baseName(path)}
            kind={outKindWord(path, w)}
            onOpen={() => openLink(path)}
          />
        ))}
      </div>
    </Section>
  );
}

function WhoDid({ task }: { task: Task }) {
  const w = useWords();
  const endAt = task.evidence?.length ? task.evidence[task.evidence.length - 1]!.at : task.heartbeatAt;
  const mins = minsBetween(task.claimAt, endAt ? new Date(endAt).getTime() : Date.now());
  return (
    <Section icon={<Sparkles size={14} strokeWidth={1.75} aria-hidden />} title={w('detail.whoDid')}>
      <div className="grid grid-cols-[64px_1fr] items-center gap-x-2.5 gap-y-[7px] text-[12.5px]">
        <KV
          k={w('detail.agent')}
          v={(
            <span className="inline-flex items-center gap-1.5">
              <Sparkles size={14} strokeWidth={1.75} className="text-[var(--text-muted)]" aria-hidden />
              {task.by ?? w('reject.defaultWho')}
            </span>
          )}
        />
        <KV k={w('detail.usage')} v={w('detail.usageLine', { mins, tries: task.tries ?? 1 })} />
      </div>
    </Section>
  );
}

/* ── basics ── */

function OwnerWord({ task }: { task: Task }) {
  const w = useWords();
  const of = { me: w('form.ownerMe'), agent: w('form.ownerAgent'), external: w('form.ownerExternal'), outsource: w('form.ownerOutsource') };
  const who = task.owner === 'external' || task.owner === 'outsource' ? task.ownerName ?? of[task.owner] : of[task.owner ?? 'me'];
  return (
    <span className="inline-flex items-center gap-1.5">
      <Sparkles size={14} strokeWidth={1.75} className="text-[var(--text-muted)]" aria-hidden />
      {who}
    </span>
  );
}

function AddedWord({ task }: { task: Task }) {
  const plan = usePlanStore((s) => s.plan);
  const w = useWords();
  if (task.addedBy) return <>{w('detail.addedBy', { who: task.addedBy })}</>;
  if (plan?.template) return <>{w('detail.fromTemplate', { name: plan.template })}</>;
  return <>{plan?.title ?? ''}</>;
}

function stageOf(task: Task, plan: Plan, w: Words): string {
  const stage = plan.stages[task.stage] ?? '';
  const timeline = task.timeline ? w('common.timeline', { n: timelineName(task.timeline) }) : '';
  return timeline ? `${stage} · ${timeline}` : stage;
}

/** `timelines/Bonus/film.html` → `Bonus`; the one film has no name of its own (the i18n word covers it). */
function timelineName(timeline: string): string {
  const named = /^timelines\/([^/]+)\//.exec(timeline);
  return named ? named[1] : '';
}

/* ── the prompt pane (right, not in review) ── */

const PROMPT_VARS = ['varProject', 'varBoard', 'varInputs', 'varToday'] as const;

function PromptPane({ task }: { task: Task }) {
  const w = useWords();
  const [text, setText] = React.useState(task.prompt ?? '');
  const [varsOpen, setVarsOpen] = React.useState(false);
  const area = React.useRef<HTMLTextAreaElement>(null);
  React.useEffect(() => setText(task.prompt ?? ''), [task.prompt]);
  const dirty = text !== (task.prompt ?? '');
  const save = () => {
    if (!dirty) return;
    void planStore.apply([{ op: 'set', id: task.id, field: 'prompt', from: task.prompt, to: text }]);
  };
  const insert = (token: string) => {
    const at = area.current?.selectionStart ?? text.length;
    setText(text.slice(0, at) + token + text.slice(at));
    setVarsOpen(false);
    requestAnimationFrame(() => {
      area.current?.focus();
      const pos = at + token.length;
      area.current?.setSelectionRange(pos, pos);
    });
  };
  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => toast(w('common.copied')));
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="mb-2.5 flex items-center gap-2.5">
        <h3 className="flex items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold">
          <Sparkles size={15} strokeWidth={1.75} className="text-[var(--accent)]" aria-hidden />
          {w('detail.prompt')}
        </h3>
        <span className="truncate text-[12px] text-[var(--text-faint)]">{w('detail.promptSub')}</span>
        <span className="flex-1" />
        <Popover
          open={varsOpen}
          onOpenChange={setVarsOpen}
          placement="bottom"
          align="end"
          layer={10060}
          trigger={(
            <Btn kind="secondary">
              <Braces size={14} strokeWidth={1.75} aria-hidden />
              {w('detail.insertVar')}
              <ChevronDown size={13} strokeWidth={1.75} aria-hidden />
            </Btn>
          )}
        >
          <div className="of-menu" style={{ minWidth: 150 }}>
            {PROMPT_VARS.map((v) => (
              <button key={v} type="button" className="of-menu-item" onClick={() => insert(w(`detail.${v}`))}>
                <span className="min-w-0 flex-1 font-mono text-[12.5px]">{w(`detail.${v}`)}</span>
              </button>
            ))}
          </div>
        </Popover>
        <Btn kind="secondary" onClick={copy}>
          <Copy size={14} strokeWidth={1.75} aria-hidden />
          {w('common.copy')}
        </Btn>
      </div>
      <textarea
        ref={area}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        spellCheck={false}
        aria-label={w('detail.prompt')}
        className="quiet-scroll min-h-0 flex-1 resize-none rounded-[10px] bg-[var(--bg-field)] px-4 py-3.5 font-mono text-[13px] leading-[1.72] text-[var(--text)] outline-none"
      />
      <div className="flex items-center gap-1.5 pt-2.5 text-[11.5px] text-[var(--text-faint)]">
        <span>{w('detail.varsHint')}</span>
        {PROMPT_VARS.map((v) => (
          <code key={v} className="rounded bg-[var(--bg-field)] px-1 py-0.5 font-mono text-[11px]">{w(`detail.${v}`)}</code>
        ))}
        <span className="flex-1" />
        <span>
          {w('detail.promptChars', { n: text.length })}
          {task.by || task.addedBy ? ` · ${w('detail.promptByAgent')}` : ''}
        </span>
      </div>
    </div>
  );
}

/* ── the brief ── */

/** The brief's five labelled sections, in the file's order (the i18n keys `detail.brief.*`). */
const BRIEF_FIELDS: { key: keyof Brief; icon: React.ReactNode }[] = [
  { key: 'style', icon: <Palette size={14} strokeWidth={1.75} aria-hidden /> },
  { key: 'pace', icon: <Timer size={14} strokeWidth={1.75} aria-hidden /> },
  { key: 'tech', icon: <Wrench size={14} strokeWidth={1.75} aria-hidden /> },
  { key: 'plan', icon: <ClipboardList size={14} strokeWidth={1.75} aria-hidden /> },
  { key: 'notes', icon: <MessageSquare size={14} strokeWidth={1.75} aria-hidden /> },
];

/** A section's heading as the editable text holds it — the label inside the language's bracket pair, so the mock's
    look survives in Chinese and an ASCII bracket serves English (`detail.briefHead`, var `{label}`). */
const briefHeading = (key: keyof Brief, w: Words): string => w('detail.briefHead', { label: w(`detail.brief.${key}`) });

/** The brief as one editable text: each section under its heading, so a save can read the sections back. */
function serializeBrief(brief: Brief, w: Words): string {
  return BRIEF_FIELDS.map((f) => `${briefHeading(f.key, w)}\n${brief[f.key] ?? ''}`).join('\n\n');
}

/** The edited text back into brief fields; a section whose heading is gone keeps what it had. */
function parseBrief(text: string, had: Brief, w: Words): Partial<Brief> {
  const out: Partial<Brief> = {};
  const heads = BRIEF_FIELDS.map((f) => ({ key: f.key, head: briefHeading(f.key, w) }));
  for (const { key, head } of heads) {
    const start = text.indexOf(head);
    if (start < 0) continue;
    const from = start + head.length;
    let end = text.length;
    for (const other of heads) {
      if (other.key === key) continue;
      const at = text.indexOf(other.head, from);
      if (at >= 0 && at < end) end = at;
    }
    const said = text.slice(from, end).trim();
    if (said) out[key] = said;
  }
  return Object.keys(out).length ? out : { ...had };
}

function BriefDetail({ onClose }: { onClose: () => void }) {
  const plan = usePlanStore((s) => s.plan);
  const w = useWords();
  const brief = plan?.brief ?? { style: '', pace: '', tech: '', plan: '', notes: '' };
  const [text, setText] = React.useState(() => serializeBrief(brief, w));
  const save = () => {
    const next = parseBrief(text, brief, w);
    void planStore.apply([{ op: 'setBrief', brief: next }]);
    onClose();
  };
  return (
    <div data-plan-detail="" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2.5 pb-3 pl-5 pr-4 pt-4">
        <IconBox cat="plan"><BookOpen size={15} strokeWidth={1.75} aria-hidden /></IconBox>
        <h2 className="truncate text-[18px] font-semibold tracking-[-0.01em]">{w('common.brief')}</h2>
        <StateChip tone="plain">{w('common.briefNote')}</StateChip>
        <span className="flex-1" />
        <button
          type="button"
          aria-label={w('common.close')}
          onClick={onClose}
          className="grid h-7 w-7 place-items-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          <X size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="quiet-scroll min-h-0 w-[392px] shrink-0 overflow-y-auto border-r border-[var(--border)] pl-5 pr-6">
          <div className="pt-1.5">
            <b className="block text-[19px] font-semibold leading-[1.25]">{w('common.brief')}</b>
            <span className="text-[12.5px] text-[var(--text-muted)]">{w('detail.briefLine')}</span>
          </div>
          {BRIEF_FIELDS.map((f) => (
            <Section key={f.key} icon={f.icon} title={w(`detail.brief.${f.key}`)}>
              <p className="whitespace-pre-line text-[12.5px] leading-relaxed text-[var(--text)]">
                {brief[f.key] || <span className="text-[var(--text-faint)]">{w('detail.briefEmpty')}</span>}
              </p>
            </Section>
          ))}
          <div className="pb-2" />
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col px-5 py-3.5">
          <div className="mb-2.5 flex items-center gap-2.5">
            <h3 className="flex items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold">
              <BookOpen size={15} strokeWidth={1.75} className="text-[var(--accent)]" aria-hidden />
              {w('detail.briefFull')}
            </h3>
            <span className="truncate text-[12px] text-[var(--text-faint)]">{w('detail.briefSub')}</span>
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
            aria-label={w('detail.briefFull')}
            className="quiet-scroll min-h-0 flex-1 resize-none rounded-[10px] bg-[var(--bg-field)] px-4 py-3.5 text-[13px] leading-[1.72] text-[var(--text)] outline-none"
          />
          <div className="flex items-center gap-2 pt-2.5">
            <span className="flex-1 text-[11.5px] text-[var(--text-faint)]">{w('detail.briefHint')}</span>
            <Btn kind="quiet" onClick={onClose}>{w('common.cancel')}</Btn>
            <Btn kind="primary" onClick={save}>{w('common.save')}</Btn>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── handing a task to the agent ── */

/**
 * Hand a task to the agent (the detail footer's hand-to button, the form's let-the-agent-write-it): the store puts
 * the task package in the chat's input (`handTo`); `ask` replaces the prompt with a request of
 * one's own.
 */
export function handTaskTo(store: PlanStore, task: Task, ask = ''): void {
  store.handTo(task, ask);
}
