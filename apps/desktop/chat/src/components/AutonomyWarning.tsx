/**
 * The full-auto warning: picking full auto says what it means — the agent goes on by itself,
 * no longer waiting for a yes — and asks, once, how far this one time may go: the limits by count (videos, dubs,
 * tasks, minutes, failures in a row; 0 is no limit of that kind), whether what it publishes still asks first, and
 * whether to remember them for next time. The numbers come from the plan's own presets (plugins/plan palette.ts
 * LIMIT_PRESETS) and every one can be changed. The remembered ones go in the browser's own storage (the plan file has
 * no op for a `limitsMemory` of its own yet); a run is started with the remembered limits, or the standard ones.
 */
import React from 'react';
import { Check, Clapperboard, Clock, Layers, Mic, Send, TriangleAlert } from 'lucide-react';
import { ConfirmDialog } from 'openfilm/studio-ui/components/ConfirmDialog.tsx';
import { SettingsSwitch } from 'openfilm/studio-ui/components/settings/ui.tsx';
import { DEFAULT_LIMITS, LIMIT_PRESETS } from '../../../../../plugins/plan/src/lib/palette';
import type { PlanLimits } from '../lib/desktop-bridge';
import { useT } from '@/i18n';

/** Where the limits the person asked to remember are kept (no op for the file's `limitsMemory` yet). */
const LIMITS_MEMORY_KEY = 'openfilm.plan.limits';

/** The limits remembered from the last full-auto confirmation, or null. */
export function rememberedLimits(): PlanLimits | null {
  try {
    const raw = localStorage.getItem(LIMITS_MEMORY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PlanLimits;
    if (typeof parsed?.videos !== 'number' || typeof parsed?.tasks !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

const rememberLimits = (limits: PlanLimits) => {
  try { localStorage.setItem(LIMITS_MEMORY_KEY, JSON.stringify(limits)); } catch { /* private mode: not remembered */ }
};

const forgetLimits = () => {
  try { localStorage.removeItem(LIMITS_MEMORY_KEY); } catch { /* nothing kept */ }
};

const PRESETS = ['conservative', 'standard', 'open', 'none'] as const;
type Preset = (typeof PRESETS)[number];

const LIMIT_ROWS: Array<{ key: keyof Omit<PlanLimits, 'preset' | 'askBeforePublish'>; icon: React.ReactNode; labelKey: string; unitKey: string }> = [
  { key: 'videos', icon: <Clapperboard size={14} aria-hidden />, labelKey: 'plan.limit.videos', unitKey: 'plan.unit.videos' },
  { key: 'dubs', icon: <Mic size={14} aria-hidden />, labelKey: 'plan.limit.dubs', unitKey: 'plan.unit.dubs' },
  { key: 'tasks', icon: <Layers size={14} aria-hidden />, labelKey: 'plan.limit.tasks', unitKey: 'plan.unit.tasks' },
  { key: 'minutes', icon: <Clock size={14} aria-hidden />, labelKey: 'plan.limit.minutes', unitKey: 'plan.unit.minutes' },
  { key: 'fails', icon: <TriangleAlert size={14} aria-hidden />, labelKey: 'plan.limit.fails', unitKey: 'plan.unit.fails' },
];

/**
 * The warning over the chat, as the mock has it: the explanation, the limits with their steppers, the publish switch,
 * the presets, the remember box, and cancel / turn on full auto (red, solid).
 */
export function AutonomyWarning({ open, onCancel, onConfirm }: {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  const [limits, setLimits] = React.useState<PlanLimits>(() => rememberedLimits() ?? { ...DEFAULT_LIMITS });
  const [preset, setPreset] = React.useState<Preset | null>(() => rememberedLimits()?.preset ?? 'standard');
  const [remember, setRemember] = React.useState(true);
  React.useEffect(() => {
    if (open) {
      const had = rememberedLimits();
      setLimits(had ?? { ...DEFAULT_LIMITS });
      setPreset(had?.preset ?? 'standard');
      setRemember(true);
    }
  }, [open]);
  const step = (key: keyof Omit<PlanLimits, 'preset' | 'askBeforePublish'>, by: number) => {
    setLimits((now) => ({ ...now, [key]: Math.max(0, Number(now[key]) + by) }));
    setPreset(null);
  };
  const stepper = (row: (typeof LIMIT_ROWS)[number]) => (
    <div key={row.key} className="flex h-8 items-center gap-2">
      <span className="w-4 shrink-0 text-[var(--text-muted)]">{row.icon}</span>
      <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--text)]">{t(row.labelKey)}</span>
      <div className="flex shrink-0 items-center gap-1">
        <button type="button" aria-label={t('plan.less')} onClick={() => step(row.key, -1)}
          className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--bg-field)] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">−</button>
        <span className="w-8 text-center text-[13px] tabular-nums text-[var(--text)]">{limits[row.key]}</span>
        <button type="button" aria-label={t('plan.more')} onClick={() => step(row.key, +1)}
          className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--bg-field)] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">+</button>
      </div>
      <span className="w-14 shrink-0 text-right text-[11px] text-[var(--text-faint)]">{t(row.unitKey)}</span>
    </div>
  );
  return (
    <ConfirmDialog
      open={open}
      title={t('plan.warnTitle')}
      danger
      confirmLabel={t('plan.warnConfirm')}
      cancelLabel={t('plan.warnCancel')}
      onCancel={onCancel}
      onConfirm={() => { if (remember) rememberLimits(limits); else forgetLimits(); onConfirm(); }}
      confirmDisabled={!open}
    >
      <div className="flex flex-col gap-3 pb-1">
        <p className="text-[13px] leading-relaxed text-[var(--text-muted)]">
          {t('plan.warnBody1')}<strong className="font-semibold text-[var(--text)]">{t('plan.warnBodyBold')}</strong>{t('plan.warnBody2')}
        </p>
        <p className="text-[13px] font-semibold text-[var(--text)]">
          {t('plan.warnLimitsHeading')} <span className="font-normal text-[var(--text-faint)]">{t('plan.warnLimitsNote')}</span>
        </p>
        <div className="flex flex-col">{LIMIT_ROWS.map(stepper)}</div>
        <div className="flex items-center gap-2 pt-1">
          <Send size={14} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
          <span className="min-w-0 flex-1 text-[13px] text-[var(--text)]">{t('plan.limit.publish')}</span>
          <SettingsSwitch checked={limits.askBeforePublish} label={t('plan.limit.publish')} onChange={(on) => setLimits((now) => ({ ...now, askBeforePublish: on }))} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[12px] text-[var(--text-faint)]">{t('plan.presets')}</span>
          {PRESETS.map((value) => (
            <button key={value} type="button" aria-pressed={preset === value}
              onClick={() => {
                setPreset(value);
                setLimits((now) => ({ ...now, preset: value, ...LIMIT_PRESETS[value] }));
              }}
              className={`rounded-[7px] border px-2 py-1 text-[12px] leading-none transition-colors ${
                preset === value
                  ? 'border-[var(--accent)] bg-[color-mix(in_oklab,var(--accent)_12%,transparent)] text-[var(--accent)]'
                  : 'border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]'}`}>
              {t(`plan.preset.${value}`)}
            </button>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-2 pt-1 text-[13px] text-[var(--text)]">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="hidden" />
          <span aria-hidden className={`flex h-4 w-4 items-center justify-center rounded-[4px] border transition-colors ${remember ? 'border-[var(--ok)] bg-[var(--ok)] text-white' : 'border-[var(--border-strong)] bg-transparent text-transparent'}`}>
            <Check size={12} strokeWidth={3} />
          </span>
          {t('plan.remember')}
        </label>
      </div>
    </ConfirmDialog>
  );
}
