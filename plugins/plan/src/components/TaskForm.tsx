/**
 * The task form (panels.form): 1080×720, the left 470 px the facts (type and its subcategory, stage, owner,
 * due and priority, upstream dependencies, links), the right what the agent works with (what counts as done, the
 * prompt, the checklist and the note). A new task saves as one `addTask`; an edit saves `set` ops with the value each
 * field came from. Dependencies and links are edited in their own dialogs (DepsDialog, LinkPicker) for a saved task
 * and a new one alike: the new task has no id yet, so the form keeps it as the draft (a pending id and the form
 * state, `useFormDraft`) and the pickers edit the draft — the form's state — directly; a save turns it into the task.
 * The chips' × just takes a dependency back out of the form.
 */
import * as React from 'react';
import {
  ArrowUp, Bot, Calendar, Check, ChevronDown, ClipboardList, Plus, Sparkles, SquarePen, Trash2, TriangleAlert,
  User, Users, WandSparkles, X, Zap,
} from 'lucide-react';
import { toast } from 'openfilm/studio';
import { ConfirmDialog, MenuSelect } from 'openfilm/studio/ui';
import { planStore, usePlanStore, useTask } from '../lib/store';
import { useWords } from '../lib/words';
import { CATS, SUBS } from '../lib/cats';
import { catStyle } from '../lib/palette';
import {
  conflictOnTimeline, formChanged, formOf, isDue, newTaskId, newItemId, opsFromForm, taskOfForm, timelineKeyOf,
  validTitle, type FormState,
} from '../lib/task-fields';
import {
  Btn, IconBox, LinkIcon, LinkRow, PlanDialog, Section, SwitchRow, TypeChip, baseName, kindWord, iconOf,
} from './task-ui';
import type { CategoryKey, Task, Words } from '../lib/types';

/* ── the new-task draft the pickers share ──
   A task the form has not saved yet has no id on the plan, so DepsDialog/LinkPicker would find nothing to work on.
   While the form edits a new task it keeps the draft here: the pending id (`newTaskId`, one per open form) and the
   form state at hand, with `edit` writing back into the form's React state. The pickers edit the draft directly —
   that is, they edit the form's state; nothing is applied to the plan until the form saves. */

interface TaskFormDraft { id: string; form: FormState; edit: (next: FormState) => void }

let draftOfForm: TaskFormDraft | null = null;
const draftListeners = new Set<() => void>();
const setDraftOfForm = (next: TaskFormDraft | null) => {
  draftOfForm = next;
  for (const listener of [...draftListeners]) listener();
};

/** The form's draft, while `id` is the pending id of a task it has not saved yet; null for a saved task's id. */
export function useFormDraft(id: string | null | undefined): TaskFormDraft | null {
  const subscribe = React.useCallback((listener: () => void) => {
    draftListeners.add(listener);
    return () => { draftListeners.delete(listener); };
  }, []);
  return React.useSyncExternalStore(subscribe, () => (id != null && draftOfForm?.id === id ? draftOfForm : null));
}

export function TaskForm() {
  const w = useWords();
  const panel = usePlanStore((s) => s.panels.form);
  if (!panel || !planStore.plan) return null;
  const close = () => planStore.close('form');
  return (
    <PlanDialog w={1080} h={720} label={w('form.title')} onClose={close}>
      <TaskFormDialog key={panel.id ?? 'new'} id={panel.id} />
    </PlanDialog>
  );
}

function TaskFormDialog({ id }: { id: string | null }) {
  const w = useWords();
  const plan = usePlanStore((s) => s.plan)!;
  const task = useTask(id);
  const [form, setForm] = React.useState<FormState>(() => formOf(task ?? null, plan));
  const [noteOpen, setNoteOpen] = React.useState(() => !!(task?.note ?? form.note));
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  /* the new task's id for the pickers to open with (a saved task brings its own) */
  const [pendingId] = React.useState(newTaskId);
  const close = () => planStore.close('form');
  const patch = (part: Partial<FormState>) => setForm({ ...form, ...part });
  const draft = React.useMemo(() => task ?? taskOfForm(form), [task, form]);
  const conflict = conflictOnTimeline(plan, draft);
  /* the save guards the rest itself (a bad due date toasts); only an empty title keeps the Save button quiet */
  const ok = validTitle(form.title);

  /* a task not saved yet: keep the draft current, so the two pickers read and write the form's state */
  React.useEffect(() => {
    if (task) return;
    setDraftOfForm({ id: pendingId, form, edit: (next) => setForm(next) });
    return () => setDraftOfForm(null);
  }, [task, form, pendingId]);

  const save = (hand: boolean) => {
    if (!validTitle(form.title)) { toast(w('form.needTitle')); return; }
    if (form.due && !isDue(form.due)) { toast(w('form.badDue')); return; }
    if (task) {
      const ops = opsFromForm(form, task);
      if (!ops.length) { close(); return; }
      void planStore.apply(ops).then((res) => {
        if (!res.ok) toast(res.reasons?.[0] ?? w('common.ok'), { error: true });
        else if (hand) planStore.handTo(task);
      });
      close();
      return;
    }
    const made = taskOfForm(form);
    void planStore.apply([{ op: 'addTask', task: made }]).then((res) => {
      if (!res.ok) { toast(res.reasons?.[0] ?? w('common.ok'), { error: true }); return; }
      if (hand) planStore.handTo(made);
      planStore.open('detail', { id: made.id });
    });
    close();
  };

  const removeDep = (depId: string) => {
    /* a saved task: one removeDep op, at once; a new one: just out of the form */
    if (task) void planStore.apply([{ op: 'removeDep', from: depId, to: task.id }]);
    patch({ deps: form.deps.filter((d) => d !== depId) });
  };

  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* head */}
        <div className="flex shrink-0 items-center gap-2.5 pb-3 pl-5 pr-3.5 pt-3.5">
          <IconBox cat={form.cat}>
            {React.createElement(iconOf(CATS.find((c) => c.key === form.cat)?.icon ?? 'ClipboardList'), { size: 15, strokeWidth: 1.75, 'aria-hidden': true })}
          </IconBox>
          <input
            value={form.title}
            onChange={(e) => patch({ title: e.target.value })}
            placeholder={w('form.titlePlaceholder')}
            aria-label={w('form.needTitle')}
            maxLength={80}
            className="min-w-0 max-w-[280px] flex-none border-b-[1.5px] border-transparent bg-transparent pb-0.5 text-[18px] font-semibold tracking-[-0.01em] text-[var(--text)] outline-none hover:border-[var(--accent)] focus:border-[var(--accent)]"
            style={{ width: `${Math.max(form.title.length, 6) + 2}ch` }}
          />
          <span className="shrink-0 text-[12px] text-[var(--text-faint)]">{task ? task.id : w('form.newId')}</span>
          <TypeChip cat={form.cat} label={`${w(`cat.${form.cat}`)} · ${w(`sub.${form.cat}.${form.sub}`)}`} />
          <span className="flex-1" />
          {task ? (
            <button
              type="button"
              aria-label={w('common.delete')}
              onClick={() => setConfirmDelete(true)}
              className="grid h-7 w-7 place-items-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--err)]"
            >
              <Trash2 size={15} strokeWidth={1.75} aria-hidden />
            </button>
          ) : null}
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
          {/* left: the facts */}
          <div className="quiet-scroll min-h-0 w-[470px] shrink-0 overflow-y-auto border-r border-[var(--border)] pb-3 pl-5 pr-[22px]">
            <Field label={w('form.type')}>
              <div className="grid grid-cols-4 gap-1.5">
                {CATS.map((cat) => {
                  const on = form.cat === cat.key;
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => patch({ cat: cat.key, sub: SUBS[cat.key][0]!.key })}
                      className="inline-flex h-[28px] items-center gap-[7px] rounded-[8px] px-2.5 text-[12.5px] text-[var(--text)]"
                      style={{
                        ...catStyle(cat.key),
                        background: 'var(--pc1)',
                        boxShadow: on
                          ? 'inset 0 0 0 1.5px var(--pc4), 0 0 0 2px color-mix(in srgb, var(--pc4) 25%, transparent)'
                          : 'inset 0 0 0 1px var(--border)',
                        fontWeight: on ? 600 : 400,
                      }}
                    >
                      <span
                        className="h-[11px] w-[11px] shrink-0 rounded-[3px]"
                        style={{ background: 'var(--pc2)', boxShadow: 'inset -3px 0 0 var(--pc4), inset 0 0 0 1px color-mix(in srgb, var(--pc4) 40%, transparent)' }}
                        aria-hidden
                      />
                      <span className="min-w-0 truncate">{w(`cat.${cat.key}`)}</span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <MenuSelect
                  label={w('form.sub')}
                  value={form.sub}
                  menuWidth="content"
                  size="sm"
                  layer={10060}
                  className="!h-[28px] !text-[12px]"
                  prefix={React.createElement(iconOf(subOfIcon(form.cat, form.sub)), { size: 13, strokeWidth: 1.75, 'aria-hidden': true })}
                  groups={[{
                    choices: SUBS[form.cat].map((sub) => ({
                      value: sub.key,
                      label: `${w(`sub.${form.cat}.${sub.key}`)} · ${w(`subName.${form.cat}.${sub.key}`)}`,
                    })),
                  }]}
                  onPick={(value) => patch({ sub: value })}
                />
                <Btn kind="quiet" sm disabled title={w('form.manageSubsHint')}>{w('form.manageSubs')}</Btn>
              </div>
            </Field>
            <Field label={w('form.stage')}>
              <Seg
                value={String(form.stage)}
                onPick={(value) => patch({ stage: Number(value) })}
                options={plan.stages.map((name, i) => ({ value: String(i), label: name }))}
              />
            </Field>
            <Field label={w('form.owner')} hint={form.owner === 'external' ? w('form.externalHint') : undefined}>
              <Seg
                value={form.owner}
                onPick={(value) => patch({ owner: value as FormState['owner'] })}
                options={[
                  { value: 'me', label: w('form.ownerMe'), icon: <User size={13} strokeWidth={1.75} aria-hidden /> },
                  { value: 'agent', label: w('form.ownerAgent'), icon: <Sparkles size={13} strokeWidth={1.75} aria-hidden /> },
                  { value: 'external', label: w('form.ownerExternal'), icon: <Bot size={13} strokeWidth={1.75} aria-hidden />, chevron: true },
                  { value: 'outsource', label: w('form.ownerOutsource'), icon: <Users size={13} strokeWidth={1.75} aria-hidden /> },
                ]}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={w('form.due')}>
                <span className="relative inline-flex h-[28px] w-full items-center rounded-[8px] bg-[var(--bg-field)]">
                  <Calendar size={13} strokeWidth={1.75} className="absolute left-2 shrink-0 text-[var(--text-muted)]" aria-hidden />
                  <input
                    type="date"
                    value={form.due}
                    onChange={(e) => patch({ due: e.target.value })}
                    aria-label={w('form.due')}
                    className="h-full w-full bg-transparent pl-7 pr-2 text-[12.5px] text-[var(--text)] outline-none"
                  />
                </span>
              </Field>
              <Field label={w('form.priority')}>
                <MenuSelect
                  label={w('form.priority')}
                  value={String(form.priority)}
                  size="sm"
                  layer={10060}
                  className="!h-[28px] !text-[12px]"
                  prefix={<Zap size={13} strokeWidth={1.75} aria-hidden />}
                  groups={[{
                    choices: [
                      { value: '1', label: w('form.priHigh') },
                      { value: '0', label: w('form.priNormal') },
                      { value: '-1', label: w('form.priLow') },
                    ],
                  }]}
                  onPick={(value) => patch({ priority: Number(value) })}
                />
              </Field>
            </div>
            <Field label={w('form.deps')} cnt={String(form.deps.length)}>
              <div className="flex flex-wrap items-center gap-1.5">
                {form.deps.map((depId) => {
                  const dep = plan.tasks.find((t) => t.id === depId);
                  if (!dep) return null;
                  return (
                    <span
                      key={depId}
                      className="inline-flex h-[26px] items-center gap-[5px] rounded-[7px] pl-2 pr-1 text-[12.5px] font-semibold"
                      style={{ ...catStyle(dep.cat), background: 'var(--pc1)', boxShadow: 'inset 0 0 0 1px var(--pc4)', color: 'var(--pc5)' }}
                    >
                      {React.createElement(iconOf(CATS.find((c) => c.key === dep.cat)?.icon ?? 'ClipboardList'), { size: 13, strokeWidth: 1.75, 'aria-hidden': true })}
                      {dep.title}
                      <button
                        type="button"
                        aria-label={`${w('common.delete')} ${dep.title}`}
                        onClick={() => removeDep(depId)}
                        className="grid h-[18px] w-[18px] place-items-center rounded-[5px] text-[var(--text-faint)] hover:text-[var(--text)]"
                      >
                        <X size={12} strokeWidth={1.75} aria-hidden />
                      </button>
                    </span>
                  );
                })}
                <Btn kind="quiet" sm onClick={() => planStore.open('deps', { id: task ? task.id : pendingId })}>
                  <Plus size={13} strokeWidth={1.75} aria-hidden />
                  {w('form.addDep')}
                </Btn>
              </div>
              {conflict ? (
                <p className="mt-1 inline-flex items-center gap-1.5 text-[11.5px] leading-[1.5] text-[var(--warn)]">
                  <TriangleAlert size={13} strokeWidth={1.75} className="shrink-0" aria-hidden />
                  {w('form.conflict', { task: conflict.title, name: timelineWord(conflict, w) })}
                </p>
              ) : null}
            </Field>
            <Field label={w('detail.links')}>
              <div className="grid gap-[5px]">
                {form.links.map((link, i) => (
                  <LinkRow
                    key={`${link.path}-${i}`}
                    icon={<LinkIcon kind={link.kind} />}
                    name={link.name ?? baseName(link.path)}
                    kind={kindWord(link.kind, w)}
                  />
                ))}
                <span className="justify-self-start">
                  <Btn kind="quiet" sm onClick={() => planStore.open('links', { id: task ? task.id : pendingId })}>
                    <Plus size={13} strokeWidth={1.75} aria-hidden />
                    {w('form.addLink')}
                  </Btn>
                </span>
              </div>
            </Field>
          </div>
          {/* right: what the agent works with */}
          <div className="quiet-scroll min-h-0 min-w-0 flex-1 overflow-y-auto px-5 pb-3 pt-1">
            <Section
              icon={<Check size={14} strokeWidth={1.75} aria-hidden />}
              title={w('detail.acceptance')}
              cnt={String(form.acceptance.filter((a) => a.text.trim()).length)}
              right={(
                <Btn kind="quiet" sm onClick={() => patch({ acceptance: [...form.acceptance, { id: newItemId('a'), text: '', by: 'machine' }] })}>
                  <Plus size={13} strokeWidth={1.75} aria-hidden />
                  {w('form.addItem')}
                </Btn>
              )}
            >
              <div className="grid gap-1.5">
                {form.acceptance.map((item, i) => (
                  <div key={item.id} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => patch({ acceptance: form.acceptance.map((a, j) => (j === i ? { ...a, by: a.by === 'machine' ? 'person' : 'machine' } : a)) })}
                      className={`inline-grid h-[20px] shrink-0 place-items-center rounded-[5px] px-[7px] text-[10.5px] font-semibold ${
                        item.by === 'person'
                          ? 'bg-[color-mix(in_srgb,var(--warn)_14%,transparent)] text-[var(--warn)]'
                          : 'bg-[var(--bg-field)] text-[var(--text-muted)]'
                      }`}
                    >
                      {item.by === 'person' ? w('form.byPerson') : w('form.byMachine')}
                    </button>
                    <input
                      value={item.text}
                      onChange={(e) => patch({ acceptance: form.acceptance.map((a, j) => (j === i ? { ...a, text: e.target.value } : a)) })}
                      placeholder={item.by === 'machine' ? w('form.machinePlaceholder') : w('form.personPlaceholder')}
                      className="h-[26px] min-w-0 flex-1 rounded-[7px] bg-[var(--bg-field)] px-2 text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
                    />
                    <button
                      type="button"
                      aria-label={w('common.delete')}
                      onClick={() => patch({ acceptance: form.acceptance.filter((_, j) => j !== i) })}
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-[var(--text-faint)] hover:text-[var(--text)]"
                    >
                      <X size={13} strokeWidth={1.75} aria-hidden />
                    </button>
                  </div>
                ))}
                {!form.acceptance.length ? (
                  <p className="text-[12px] text-[var(--text-faint)]">{w('form.noAcceptance')}</p>
                ) : null}
              </div>
              <div className="mt-2 flex items-center">
                <SwitchRow on={form.review} onToggle={() => patch({ review: !form.review })} label={w('form.reviewSwitch')} />
              </div>
            </Section>
            <Section
              grow
              icon={<Sparkles size={14} strokeWidth={1.75} aria-hidden />}
              title={w('detail.prompt')}
              cnt={w('detail.promptChars', { n: form.prompt.length })}
              right={(
                <Btn kind="quiet" sm onClick={() => planStore.handTo(draft, w('form.askWriteText', { title: draft.title }))}>
                  <WandSparkles size={13} strokeWidth={1.75} aria-hidden />
                  {w('form.askWrite')}
                </Btn>
              )}
            >
              <FormPrompt form={form} patch={patch} />
            </Section>
            <Section
              icon={<ClipboardList size={14} strokeWidth={1.75} aria-hidden />}
              title={w('detail.checklist')}
              cnt={`${form.checklist.filter((c) => c.done).length}/${form.checklist.length}`}
              right={(
                <Btn kind="quiet" sm onClick={() => setNoteOpen(!noteOpen)}>
                  <SquarePen size={13} strokeWidth={1.75} aria-hidden />
                  {w('form.writeNote')}
                </Btn>
              )}
            >
              <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                {form.checklist.map((item, i) => (
                  <div key={item.id} className="flex items-center gap-2">
                    <span
                      className={`grid h-[15px] w-[15px] shrink-0 place-items-center rounded-[4px] border-[1.5px] ${item.done ? 'border-[var(--ok)] bg-[var(--ok)] text-white' : 'border-[var(--border-strong)]'}`}
                      aria-hidden
                    >
                      {item.done ? <Check size={11} strokeWidth={3} /> : null}
                    </span>
                    <input
                      value={item.text}
                      onChange={(e) => patch({ checklist: form.checklist.map((c, j) => (j === i ? { ...c, text: e.target.value } : c)) })}
                      className="h-[24px] min-w-0 flex-1 rounded-[6px] bg-transparent px-1 text-[12.5px] text-[var(--text)] outline-none hover:bg-[var(--bg-field)] focus:bg-[var(--bg-field)]"
                    />
                    <button
                      type="button"
                      aria-label={w('common.delete')}
                      onClick={() => patch({ checklist: form.checklist.filter((_, j) => j !== i) })}
                      className="grid h-5 w-5 shrink-0 place-items-center rounded text-[var(--text-faint)] hover:text-[var(--text)]"
                    >
                      <X size={12} strokeWidth={1.75} aria-hidden />
                    </button>
                  </div>
                ))}
                <span className="justify-self-start">
                  <Btn
                    kind="quiet"
                    sm
                    onClick={() => patch({ checklist: [...form.checklist, { id: newItemId('c'), text: '', done: false }] })}
                  >
                    <Plus size={13} strokeWidth={1.75} aria-hidden />
                    {w('form.addItem')}
                  </Btn>
                </span>
              </div>
              {noteOpen ? (
                <textarea
                  value={form.note}
                  onChange={(e) => patch({ note: e.target.value })}
                  placeholder={w('detail.note')}
                  aria-label={w('detail.note')}
                  rows={2}
                  className="mt-2 w-full resize-none rounded-[8px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[12.5px] leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
                />
              ) : null}
            </Section>
          </div>
        </div>
        {/* foot */}
        <div className="flex shrink-0 items-center gap-2 border-t border-[var(--border)] bg-[var(--bg-panel)] px-5 py-3">
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--text-faint)]">
            <Sparkles size={13} strokeWidth={1.75} aria-hidden />
            {w('form.footNew')}
          </span>
          <span className="flex-1" />
          <Btn kind="quiet" onClick={close}>{w('common.cancel')}</Btn>
          <Btn kind="secondary" disabled={!ok || (task ? !formChanged(form, task) : false)} onClick={() => save(false)}>
            {w('common.save')}
          </Btn>
          {/* solid whatever the form holds: with no title yet the save toasts and stays (never dimmed) */}
          <Btn kind="primary" onClick={() => save(true)}>
            <ArrowUp size={14} strokeWidth={1.75} aria-hidden />
            {w('form.saveHand')}
          </Btn>
        </div>
      </div>
      {task ? (
        <ConfirmDialog
          open={confirmDelete}
          danger
          title={w('form.delTitle')}
          description={w('form.delDesc')}
          confirmLabel={w('common.delete')}
          cancelLabel={w('common.cancel')}
          onConfirm={() => {
            setConfirmDelete(false);
            void planStore.apply([{ op: 'removeTask', id: task.id }]);
            close();
          }}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : null}
    </>
  );
}

/* ── the prompt block of the form ── */

const FORM_VARS = ['varProject', 'varBoard', 'varInputs', 'varBrand'] as const;

function FormPrompt({ form, patch }: { form: FormState; patch: (part: Partial<FormState>) => void }) {
  const w = useWords();
  const [varsOpen, setVarsOpen] = React.useState(false);
  const area = React.useRef<HTMLTextAreaElement>(null);
  const insert = (token: string) => {
    const at = area.current?.selectionStart ?? form.prompt.length;
    patch({ prompt: form.prompt.slice(0, at) + token + form.prompt.slice(at) });
    setVarsOpen(false);
    requestAnimationFrame(() => {
      area.current?.focus();
      const pos = at + token.length;
      area.current?.setSelectionRange(pos, pos);
    });
  };
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <textarea
        ref={area}
        value={form.prompt}
        onChange={(e) => patch({ prompt: e.target.value })}
        spellCheck={false}
        aria-label={w('detail.prompt')}
        className="quiet-scroll min-h-0 w-full flex-1 resize-none rounded-[10px] bg-[var(--bg-field)] px-4 py-3 font-mono text-[12.5px] leading-[1.72] text-[var(--text)] outline-none"
      />
      <div className="flex items-center gap-1.5 pt-2 text-[11.5px] text-[var(--text-faint)]">
        <span>{w('detail.varsHint')}</span>
        {FORM_VARS.map((v) => (
          <code key={v} className="rounded bg-[var(--bg-field)] px-1 py-0.5 font-mono text-[11px]">{w(`detail.${v}`)}</code>
        ))}
        <span className="flex-1" />
        <Btn kind="quiet" sm onClick={() => setVarsOpen(!varsOpen)}>{w('detail.insertVar')}</Btn>
        {varsOpen ? <VarsMenu onPick={insert} onClose={() => setVarsOpen(false)} /> : null}
      </div>
    </div>
  );
}

/** The variables as a little menu at the button, closing on outside click or Esc. */
function VarsMenu({ onPick, onClose }: { onPick: (token: string) => void; onClose: () => void }) {
  const w = useWords();
  React.useEffect(() => {
    const close = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('[data-plan-vars-menu]')) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose(); } };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);
  return (
    <span data-plan-vars-menu="" className="of-menu absolute bottom-8 right-4 z-20 block" style={{ minWidth: 140 }}>
      {FORM_VARS.map((v) => (
        <button key={v} type="button" className="of-menu-item" onClick={() => onPick(w(`detail.${v}`))}>
          <span className="min-w-0 flex-1 font-mono text-[12.5px]">{w(`detail.${v}`)}</span>
        </button>
      ))}
    </span>
  );
}

/* ── small pieces ── */

/** A labelled field of the left column (the mock's .fg): label (+ count), the control, a hint line under when told. */
function Field({ label, cnt, hint, children }: {
  label: React.ReactNode; cnt?: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div className="mt-2.5 flex flex-col gap-[7px]">
      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text)]">
        <span>{label}</span>
        {cnt != null ? (
          <span className="rounded-full bg-[var(--bg-field)] px-1.5 text-[10.5px] font-semibold text-[var(--text-faint)]">{cnt}</span>
        ) : null}
      </div>
      {children}
      {hint ? <p className="text-[11.5px] leading-[1.5] text-[var(--text-faint)]">{hint}</p> : null}
    </div>
  );
}

/** The segmented control (the mock's .seg.wide): one of a few, at full width. */
function Seg({ value, onPick, options }: {
  value: string;
  onPick: (value: string) => void;
  options: { value: string; label: React.ReactNode; icon?: React.ReactNode; chevron?: boolean }[];
}) {
  return (
    <div className="flex w-full rounded-[8px] bg-[var(--bg-field)] p-[2px]">
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onPick(option.value)}
            className={`inline-flex h-[28px] min-w-0 flex-1 items-center justify-center gap-[5px] whitespace-nowrap rounded-[6px] px-2 text-[12px] font-medium ${
              on ? 'bg-[var(--bg-pressed)] text-[var(--text)] shadow-[0_1px_2px_rgba(0,0,0,.12)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            {option.icon ? <span className={on ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}>{option.icon}</span> : null}
            <span className="truncate">{option.label}</span>
            {option.chevron ? <ChevronDown size={12} strokeWidth={1.75} aria-hidden /> : null}
          </button>
        );
      })}
    </div>
  );
}

/** The lucide name of a subcategory's icon (cats.ts holds it; the menu's prefix draws it). */
function subOfIcon(cat: CategoryKey, sub: string): string {
  return SUBS[cat].find((s) => s.key === sub)?.icon ?? SUBS[cat][0]!.icon;
}

/** The timeline a conflict names, as the hint says it (the main timeline, or part n). */
function timelineWord(task: Task, w: Words): string {
  const key = timelineKeyOf(task);
  const named = /^timeline:(.+)$/.exec(key);
  if (!named || named[1] === 'main') return w('common.mainTimeline');
  return w('common.timeline', { n: named[1] });
}
