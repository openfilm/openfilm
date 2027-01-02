/**
 * The template picker (`panels.template`): a search over the twelve built-in cards laid out
 * 4×3 — each a colour thumb from its steps' types, its name and its "{n} steps · with prompts" line, a teal check on
 * the one the current plan was laid down from — then the save-current-plan-as-template row and the import-from-
 * Markdown row. Picking one lays a plan down (`fromTemplate` + `planStore.addPlan`) and closes the panel.
 *
 * A plan saved as a template is kept in this browser's localStorage (`openfilm.plan.templates.v1`) for now: prose a
 * person saved cannot live in the i18n fragments, and the plugin has no shared home for it yet; it stays a local file.
 * Such a template carries its words already resolved, so it becomes a plan without `fromTemplate`.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, FileText, Search, SquarePen, Trash2, X } from 'lucide-react';
import { toast } from 'openfilm/studio';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { TEMPLATES, fromTemplate, type Template } from '../../templates.mjs';
import { PAL, CAT_HUE, type Theme } from '../lib/palette';
import type { Brief, CategoryKey, Owner, Plan } from '../lib/types';

/** The floating windows of this plugin share one shell: the shade, the Esc, the 14px corners of dialog-chrome. */
export function DialogShell({ width, height, maxHeight, label, onClose, children }: {
  width: number;
  height?: number | string;
  maxHeight?: number | string;
  label: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);
  return createPortal(
    <div
      className="fixed inset-0 z-[10050] grid place-items-center bg-[var(--dialog-shade)] p-6"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        autoFocus
        className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[14px] border border-[var(--dialog-line)] bg-[var(--dialog-main)] shadow-[var(--dialog-shadow)] outline-none"
        style={{ width, ...(height ? { height } : {}), ...(maxHeight ? { maxHeight } : { maxHeight: '86dvh' }) }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** The title row every dialog of this plugin opens with: an icon box, the name, and Close. */
export function DialogHead({ icon, title, sub, onClose, closeLabel }: {
  icon: React.ReactNode;
  title: string;
  sub?: string;
  onClose: () => void;
  closeLabel: string;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2.5 pl-4 pr-2.5 pt-3.5">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] text-[var(--accent)]">{icon}</span>
      <div className="min-w-0 flex-1">
        <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[var(--text)]">{title}</h2>
        {sub ? <p className="text-[12px] leading-tight text-[var(--text-faint)]">{sub}</p> : null}
      </div>
      <button type="button" onClick={onClose} aria-label={closeLabel}
        className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
        <X size={17} strokeWidth={1.75} />
      </button>
    </div>
  );
}

/** A fresh task id of the plan's shape (`t-` + six base32 characters). plan-core.mjs is Node-side, so the page makes its own. */
export const newTaskId = (): string => {
  const abc = 'abcdefghijklmnopqrstuvwxyz234567';
  let out = '';
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    for (const b of bytes) out += abc[b % 32];
  } else {
    for (let i = 0; i < 6; i++) out += abc[Math.floor(Math.random() * 32)];
  }
  return `t-${out}`;
};

/** A saved template: a plan whose words are already resolved, kept in this browser. */
interface CustomTemplate {
  id: string;
  name: string;
  steps: number;
  hasPrompts: boolean;
  stages: string[];
  brief: Brief;
  tasks: {
    title: string;
    cat: CategoryKey;
    sub: string;
    stage: number;
    deps: number[];
    owner: Owner;
    prompt?: string;
    acceptance?: string[];
    review?: boolean;
    milestone?: boolean;
    resources?: string[];
    timeline?: string;
  }[];
}

const LS_KEY = 'openfilm.plan.templates.v1';

function loadCustom(): CustomTemplate[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    const list = raw ? (JSON.parse(raw) as CustomTemplate[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function storeCustom(list: CustomTemplate[]): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(list));
  } catch {
    /* a full or blocked localStorage: the template just is not saved */
  }
}

/** The current plan as a template: deps become indices, prose stays prose. */
function planToCustom(plan: Plan): CustomTemplate {
  const indexOf = new Map(plan.tasks.map((t, i) => [t.id, i]));
  return {
    id: `custom-${Date.now().toString(36)}`,
    name: plan.title,
    steps: plan.tasks.length,
    hasPrompts: plan.tasks.every((t) => !!t.prompt),
    stages: plan.stages,
    brief: { ...plan.brief },
    tasks: plan.tasks.map((t) => ({
      title: t.title,
      cat: t.cat,
      sub: t.sub,
      stage: t.stage,
      deps: t.deps.map((d) => indexOf.get(d) ?? -1).filter((i) => i >= 0),
      owner: t.owner ?? 'agent',
      ...(t.prompt ? { prompt: t.prompt } : {}),
      ...(t.acceptance?.length ? { acceptance: t.acceptance.map((a) => a.text) } : {}),
      ...(t.review ? { review: true } : {}),
      ...(t.milestone ? { milestone: true } : {}),
      ...(t.resources?.length ? { resources: t.resources } : {}),
      ...(t.timeline ? { timeline: t.timeline } : {}),
    })),
  };
}

/** A saved template back as a plan, fresh ids, the same shape `fromTemplate` lays down. */
function planFromCustom(tpl: CustomTemplate, newId: () => string): Plan {
  const ids = tpl.tasks.map(() => newId());
  return {
    id: `p-${newId().slice(2)}`,
    title: tpl.name,
    stages: [...tpl.stages],
    brief: { ...tpl.brief },
    tasks: tpl.tasks.map((t, i) => ({
      id: ids[i],
      title: t.title,
      cat: t.cat,
      sub: t.sub,
      stage: t.stage,
      status: 'todo' as const,
      deps: t.deps.map((j) => ids[j]).filter(Boolean),
      owner: t.owner,
      ...(t.prompt ? { prompt: t.prompt } : {}),
      ...(t.acceptance?.length
        ? { acceptance: t.acceptance.map((text, n) => ({ id: `a${n + 1}`, text, by: 'person' as const, passed: null })) }
        : {}),
      ...(t.review ? { review: true } : {}),
      ...(t.milestone ? { milestone: true } : {}),
      ...(t.resources?.length ? { resources: t.resources } : {}),
      ...(t.timeline ? { timeline: t.timeline } : {}),
    })),
  };
}

/** The theme the page is in, for the thumb colours. */
const themeNow = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

/** The mock's card thumb: a four-stop gradient of the steps' first four types, palest tone. */
function Thumb({ tasks }: { tasks: readonly { cat: CategoryKey }[] }) {
  const seen: CategoryKey[] = [];
  for (const t of tasks) if (!seen.includes(t.cat)) seen.push(t.cat);
  const four = [0, 1, 2, 3].map((k) => seen[k % Math.max(1, seen.length)] ?? 'plan');
  const theme = themeNow();
  const stops = four
    .map((cat, k) => `${PAL[theme][CAT_HUE[cat]][1]} ${k * 25}% ${k * 25 + 20}%`)
    .join(', ');
  return <span className="mb-1 block h-[34px] rounded-[6px]" style={{ background: `linear-gradient(90deg, ${stops})` }} />;
}

/** One card of the grid. */
function TemplateCard({ name, sub, thumbTasks, picked, onPick, onDelete, deleteLabel }: {
  name: string;
  sub: string;
  thumbTasks: readonly { cat: CategoryKey }[];
  picked: boolean;
  onPick: () => void;
  onDelete?: () => void;
  deleteLabel?: string;
}) {
  return (
    <div className="group relative flex cursor-pointer flex-col gap-[2px] rounded-[9px] p-2 text-[12px] ring-1 ring-inset ring-[var(--border)] transition hover:bg-[var(--bg-hover)]" onClick={onPick} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } }}>
      <Thumb tasks={thumbTasks} />
      <b className="font-semibold text-[var(--text)]">{name}</b>
      <span className="text-[11px] text-[var(--text-faint)]">{sub}</span>
      {picked ? (
        <span className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]">
          <Check size={11} strokeWidth={2.5} />
        </span>
      ) : null}
      {onDelete ? (
        <button type="button" aria-label={deleteLabel}
          className="absolute right-1.5 top-1.5 hidden h-5 w-5 place-items-center rounded-full bg-[var(--bg-raised)] text-[var(--text-faint)] ring-1 ring-inset ring-[var(--border)] transition hover:text-[var(--err)] group-hover:grid"
          onClick={(e) => { e.stopPropagation(); onDelete(); }}>
          <Trash2 size={11} strokeWidth={1.75} />
        </button>
      ) : null}
    </div>
  );
}

/** A menu row of the picker's footer. */
function PickerRow({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className="flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left text-[13px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
      <span className="text-[var(--text-muted)]">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

/** The template picker, drawn when `panels.template` is set. */
export function TemplatePicker() {
  const words = useWords();
  const open = usePlanStore((s) => s.panels.template);
  const current = usePlanStore((s) => s.plan?.template) ?? null;
  const [query, setQuery] = React.useState('');
  const [custom, setCustom] = React.useState<CustomTemplate[]>(() => loadCustom());
  if (!open) return null;
  const q = query.trim().toLowerCase();
  const builtins = TEMPLATES.filter((t: Template) => {
    const name = words(`template.${t.id}.name`);
    return !q || name.toLowerCase().includes(q) || t.id.includes(q);
  });
  const savedOnes = custom.filter((t) => !q || t.name.toLowerCase().includes(q));
  const pick = (tpl: Template) => {
    planStore.addPlan(fromTemplate(tpl.id, words, { newId: newTaskId }));
    planStore.close('template');
  };
  const pickCustom = (tpl: CustomTemplate) => {
    planStore.addPlan(planFromCustom(tpl, newTaskId));
    planStore.close('template');
  };
  const saveCurrent = () => {
    const plan = planStore.plan;
    if (!plan) return;
    const next = [...custom, planToCustom(plan)];
    storeCustom(next);
    setCustom(next);
    toast(words('templatePicker.saved'));
  };
  return (
    <DialogShell width={560} label={words('templatePicker.title')} onClose={() => planStore.close('template')}>
      <DialogHead icon={<SquarePen size={16} strokeWidth={1.75} />} title={words('templatePicker.title')}
        sub={words('templatePicker.desc')} onClose={() => planStore.close('template')} closeLabel={words('common.close')} />
      <div className="flex min-h-0 flex-1 flex-col px-4 pb-3">
        <label className="mb-2.5 flex h-8 shrink-0 items-center gap-2 rounded-[8px] bg-[var(--bg-field)] px-2.5 text-[13px] text-[var(--text-faint)]">
          <Search size={14} strokeWidth={1.75} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={words('templatePicker.search')} aria-label={words('templatePicker.search')}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]" />
          <span className="text-[11px]">{words('templatePicker.searchHint')}</span>
        </label>
        <div className="quiet-scroll min-h-0 flex-1 overflow-y-auto">
          {builtins.length + savedOnes.length === 0 ? (
            <p className="px-1 py-6 text-center text-[12.5px] text-[var(--text-faint)]">{words('templatePicker.none')}</p>
          ) : (
            <div className="grid grid-cols-4 gap-2">
              {builtins.map((t) => (
                <TemplateCard key={t.id} name={words(`template.${t.id}.name`)} thumbTasks={t.tasks}
                  sub={words('templatePicker.steps', { n: t.steps })} picked={current === t.id} onPick={() => pick(t)} />
              ))}
              {savedOnes.map((t) => (
                <TemplateCard key={t.id} name={t.name} thumbTasks={t.tasks}
                  sub={t.hasPrompts ? words('templatePicker.steps', { n: t.steps }) : words('templatePicker.stepsNoPrompts', { n: t.steps })}
                  picked={current === t.id} onPick={() => pickCustom(t)}
                  onDelete={() => { const next = custom.filter((x) => x.id !== t.id); storeCustom(next); setCustom(next); }}
                  deleteLabel={words('common.delete')} />
              ))}
            </div>
          )}
        </div>
        {custom.length ? <p className="mt-2 shrink-0 text-[11px] text-[var(--text-faint)]">{words('templatePicker.customHint')}</p> : null}
        <div className="mt-1 shrink-0 border-t border-[var(--border)] pt-1">
          <PickerRow icon={<SquarePen size={15} strokeWidth={1.75} />} label={words('templatePicker.saveCurrent')} onClick={saveCurrent} />
          <PickerRow icon={<FileText size={15} strokeWidth={1.75} />} label={words('templatePicker.importMd')}
            onClick={() => { planStore.close('template'); planStore.open('import'); }} />
        </div>
      </div>
    </DialogShell>
  );
}

export default TemplatePicker;