/**
 * "Turn on full auto?" — the full-auto warning with editable limits: the explanation, the five
 * steppers (videos / voice-overs / run-at-most / minutes / consecutive fails — every one editable, 0 = no limit), the
 * publish-still-asks-first switch, the four presets (conservative / standard / open / no limits), the "remember this
 * setup" checkbox, Cancel / Turn on full auto (red solid). It answers `requestAutonomy` (lib/autonomy-bridge.ts):
 * confirm resolves the asker's promise with the confirmed `Limits` — starting the run stays the asker's job. It does
 * not touch `runPlan` itself, so the same dialog serves the board's run bar and anything else that asks.
 *
 * The Workbench must mount this once (it renders null while nobody asks). "Remember this setup" (checked) writes
 * `{ op: 'setLimitsMemory', limits }` through the store's apply — status-only, so it never goes stale — and keeps the
 * localStorage fallback (`openfilm.plan.limits`) for when the apply is refused. Initial limits read
 * `file.limitsMemory` first, then localStorage, then `DEFAULT_LIMITS`.
 */
import React from 'react';
import { Clock, Infinity as InfinityIcon, Layers, Mic, Send, ShieldCheck, TriangleAlert, Video } from 'lucide-react';
import { CardButton, SettingsSwitch } from 'openfilm/studio/ui';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { DEFAULT_LIMITS, LIMIT_PRESETS } from '../lib/palette';
import type { Limits } from '../lib/types';
import { answerAutonomy, loadRememberedLimits, onAutonomyRequest, rememberLimits, type AutonomyRequest } from '../lib/autonomy-bridge';
import { Stepper } from './RunPanel';
import { CheckFlag } from './RunStates';

const PRESET_KEYS = ['conservative', 'standard', 'open', 'none'] as const;

/** The preset whose numbers the current limits equal, if any; otherwise keep whatever the limits carry. */
const matchingPreset = (limits: Limits): Limits['preset'] => {
  for (const key of PRESET_KEYS) {
    const preset = LIMIT_PRESETS[key];
    if (limits.videos === preset.videos && limits.dubs === preset.dubs && limits.tasks === preset.tasks
      && limits.minutes === preset.minutes && limits.fails === preset.fails) return key;
  }
  return limits.preset;
};

/** "Turn on full auto?" — mounted once by the Workbench; visible only while a request is open. */
export function AutonomyDialog() {
  const file = usePlanStore((s) => s.file);
  const t = useWords();
  const [req, setReq] = React.useState<AutonomyRequest | null>(null);
  const [limits, setLimits] = React.useState<Limits>(DEFAULT_LIMITS);
  const [remember, setRemember] = React.useState(true);
  const rememberRef = React.useRef(remember);
  rememberRef.current = remember;
  /* Initial limits: what the asker explicitly handed in, else the file's remembered limits, else the localStorage
     fallback, else the defaults. */
  const fileMemory = file?.limitsMemory ?? null;

  React.useEffect(() => onAutonomyRequest((incoming) => {
    setReq(incoming);
    if (incoming) {
      setLimits(incoming.limits ?? fileMemory ?? loadRememberedLimits() ?? DEFAULT_LIMITS);
      setRemember(true);
    }
  }), [fileMemory]);

  const settle = (result: Limits | null) => {
    if (result) {
      rememberLimits(rememberRef.current ? result : null);
      /* the durable copy: status-only op, so it takes without a base; refused (older server) → localStorage keeps it */
      if (rememberRef.current) void planStore.apply([{ op: 'setLimitsMemory', limits: result }]);
    }
    answerAutonomy(result);
  };
  const settleRef = React.useRef(settle);
  settleRef.current = settle;

  /* Esc cancels, like every dialog. */
  const open = req !== null;
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        settleRef.current(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  /* Going away with an ask still open (the element taken out, the plugin turned off) answers null, so the asker's
     promise does not hang forever. No ask open: a harmless no-op. */
  React.useEffect(() => () => answerAutonomy(null), []);

  /* Open with the focus on the confirm button and keep Tab cycling inside the card: aria-modal keeps a screen
     reader in, this keeps the keyboard in — without it Enter lands on the button that asked. */
  const cardRef = React.useRef<HTMLDivElement>(null);
  const confirmRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (!open) return;
    confirmRef.current?.focus();
    const card = cardRef.current;
    if (!card) return;
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.defaultPrevented) return;
      const items = Array.from(card.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ));
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (!card.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onTab, true);
    return () => window.removeEventListener('keydown', onTab, true);
  }, [open]);

  if (!req) return null;

  const shownPreset = matchingPreset(limits);
  const setNum = (field: 'videos' | 'dubs' | 'tasks' | 'minutes' | 'fails', value: number) =>
    setLimits((prev) => {
      const next = { ...prev };
      next[field] = Math.max(0, Math.min(9999, Math.round(value)));
      return next;
    });
  const applyPreset = (preset: Limits['preset']) =>
    setLimits((prev) => ({ ...prev, preset, ...LIMIT_PRESETS[preset] }));

  const rows = [
    { field: 'videos', icon: Video, label: t('autonomy.limits.videos'), unit: t('autonomy.unit.times') },
    { field: 'dubs', icon: Mic, label: t('autonomy.limits.dubs'), unit: t('autonomy.unit.times') },
    { field: 'tasks', icon: Layers, label: t('autonomy.limits.tasks'), unit: t('autonomy.unit.tasksUnit') },
    { field: 'minutes', icon: Clock, label: t('autonomy.limits.minutes'), unit: t('autonomy.unit.minutes') },
    { field: 'fails', icon: TriangleAlert, label: t('autonomy.limits.fails'), unit: t('autonomy.unit.failsUnit') },
  ] as const;

  return (
    <div className="fixed inset-0 z-[10100] flex items-center justify-center bg-[var(--dialog-shade)] p-4"
      style={{ animation: 'openfilm-rise 0.16s ease-out both' }} onClick={() => settle(null)}>
      <div ref={cardRef} role="dialog" aria-modal="true" aria-label={t('autonomy.title')}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-full w-[520px] flex-col overflow-y-auto rounded-[12px] text-[var(--text)]"
        style={{ background: 'var(--bg-raised)', border: '1px solid var(--border)', boxShadow: 'var(--dialog-shadow)' }}>

        {/* the red shield in its pale box, the title, the explanation */}
        <span aria-hidden className="mx-5 mt-5 flex h-10 w-10 items-center justify-center rounded-xl text-[var(--err)]"
          style={{ background: 'color-mix(in srgb, var(--err) 14%, transparent)' }}>
          <ShieldCheck size={22} />
        </span>
        <div className="px-5 pb-1 pt-3">
          <h2 className="text-[16px] font-semibold">{t('autonomy.title')}</h2>
          <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-muted)]">
            {t('autonomy.bodyPre')}
            <b className="font-semibold text-[var(--text)]">{t('autonomy.bodyEm')}</b>
            {t('autonomy.bodyPost')}
          </p>

          <p className="mt-4 flex items-baseline gap-2 text-[12.5px] font-semibold text-[var(--text)]">
            {t('autonomy.limitsHead')}
            <span className="text-[12px] font-normal text-[var(--text-faint)]">{t('autonomy.limitsSub')}</span>
          </p>
          <div className="mt-2 flex flex-col gap-1.5">
            {rows.map(({ field, icon: Icon, label, unit }) => (
              <div key={field} className="flex items-center gap-2.5 text-[12.5px]">
                <Icon size={15} className="w-[18px] flex-none text-[var(--text-muted)]" />
                <label className="min-w-0 flex-1">{label}</label>
                <Stepper value={limits[field]} onChange={(v) => setNum(field, v)} ariaLabel={label} zeroAsInfinity />
                <span className="w-[58px] flex-none text-right text-[12px] text-[var(--text-faint)]">{unit}</span>
              </div>
            ))}
            <div className="flex items-center gap-2.5 text-[12.5px]">
              <Send size={15} className="w-[18px] flex-none text-[var(--text-muted)]" />
              <label className="min-w-0 flex-1">{t('autonomy.publish')}</label>
              <SettingsSwitch checked={limits.askBeforePublish} onChange={(v) => setLimits((prev) => ({ ...prev, askBeforePublish: v }))} label={t('autonomy.publish')} />
            </div>
          </div>

          {/* presets — picking one fills the five numbers */}
          <div className="mt-4 flex flex-wrap items-center gap-1.5 text-[12.5px] text-[var(--text-muted)]">
            <span className="mr-1">{t('autonomy.presets')}</span>
            {PRESET_KEYS.map((key) => {
              const on = shownPreset === key;
              return (
                <button key={key} type="button" aria-pressed={on} onClick={() => applyPreset(key)}
                  className={`inline-flex h-6 items-center gap-1 rounded-[7px] px-2.5 text-[12px] font-medium text-[var(--text-muted)] transition hover:text-[var(--text)] ${
                    on ? 'text-[var(--accent)]' : 'bg-[var(--bg-field)]'}`}
                  style={on ? { background: 'var(--accent-soft)', boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--accent) 40%, transparent)' } : undefined}>
                  {key === 'none' ? <InfinityIcon size={13} /> : null}
                  {t(`autonomy.preset.${key}`)}
                </button>
              );
            })}
          </div>

          <div className="mt-3">
            <CheckFlag checked={remember} onChange={setRemember} label={t('autonomy.remember')} />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 pb-4 pt-3">
          <CardButton weight="secondary" onClick={() => settle(null)}>{t('common.cancel')}</CardButton>
          <CardButton ref={confirmRef} weight="danger" onClick={() => settle(limits)}>
            <ShieldCheck size={13} />
            {t('autonomy.confirm')}
          </CardButton>
        </div>
      </div>
    </div>
  );
}
