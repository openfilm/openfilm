/**
 * The screening room's row of controls, as a video player lays it out and drawn as Studio's full-screen player draws
 * its own (the same icons): play, volume and the time on the left; the timeline shown, the speed and full screen on the
 * right.
 */
import * as React from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { usePartTabs, useT } from 'openfilm/studio/react';
import { Tooltip } from 'openfilm/studio/ui';
import { mediaButton, PLAYBACK_SPEEDS, SpeedFace, timelineLabel, type FilmTimelines } from '@openfilm/film/page';

/** A bare icon button of the row (the player's look), with Studio's tooltip. */
export const Btn = React.forwardRef<HTMLButtonElement, { label: string; onClick: () => void; active?: boolean; children: React.ReactNode } & React.HTMLAttributes<HTMLButtonElement>>(
  function Btn({ label, onClick, active, children, ...rest }, ref) {
    return (
      <button ref={ref} type="button" aria-label={label} onClick={onClick} {...rest}
        /* no focus on click: the next Space would land on the button */
        onMouseDown={(e) => { e.preventDefault(); rest.onMouseDown?.(e); }}
        className={`flex shrink-0 items-center justify-center rounded-[6px] px-1.5 py-1 text-[var(--editor-control)] opacity-90 transition hover:scale-[1.08] hover:opacity-100 ${active ? 'bg-[var(--bg-pressed)]' : ''}`}>
        {children}
      </button>
    );
  },
);

/**
 * A button of the row that says what is chosen (`face`), and a press opens the ones to pick from, above it, drawn as
 * every popup menu is (globals.css .of-menu). A press anywhere else, or Esc, closes it.
 */
function PickMenu({ label, shortcut, face, on = false, width, items }: {
  label: string; shortcut?: string; face: React.ReactNode;
  /** what is chosen is not the default: the button is told apart */
  on?: boolean;
  /** the menu's least width, px */
  width: number;
  /** `hint`: what is said of one at the end of its line */
  items: readonly { id: string; label: string; hint?: string; chosen: boolean; pick: () => void }[];
}) {
  const [open, setOpen] = React.useState(false);
  const wrap = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); } };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <div ref={wrap} className="relative">
      <Tooltip label={open ? undefined : label} {...(shortcut ? { shortcut } : {})}>
        <button type="button" aria-label={label} aria-expanded={open} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen((o) => !o)}
          className={mediaButton(open || on, 24)}>
          {face}
        </button>
      </Tooltip>
      {open ? (
        <div role="menu" aria-label={label} style={{ minWidth: width }} className="of-menu absolute bottom-[44px] right-0 z-30 max-h-[320px] w-max max-w-[300px] overflow-y-auto">
          <div className="of-menu-header">{label}</div>
          {items.map((item) => (
            <button key={item.id} type="button" role="menuitemradio" aria-checked={item.chosen} onClick={() => { setOpen(false); item.pick(); }}
              className="of-menu-item">
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.hint ? <span className="of-menu-hint">{item.hint}</span> : null}
              {item.chosen ? <Check aria-hidden /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The speed: the button says it (1×). */
export function SpeedMenu({ rate, label, normal, onRate }: { rate: number; label: string; normal: string; onRate: (rate: number) => void }) {
  return (
    <PickMenu label={label} shortcut="S" on={rate !== 1} width={150} face={<SpeedFace speed={rate} />}
      items={[...PLAYBACK_SPEEDS].reverse().map((s) => ({ id: String(s), label: s === 1 ? normal : `${s}×`, chosen: s === rate, pick: () => onRate(s) }))} />
  );
}

/**
 * Which of the project's timelines is shown: the button says its name, and the others are picked from it; nothing while
 * there is one alone. One an agent is changing says so, and so does one it changed that was not looked at since.
 */
export function TimelineMenu({ timelines, onShow, w }: { timelines: FilmTimelines; onShow: (id: string) => void; w: (key: string) => string }) {
  const t = useT();
  const { list, main, shown } = timelines;
  const parts = usePartTabs();
  if (!list || list.length < 2 || !shown) return null;
  const stateOf = (id: string) => (parts?.owner === main?.id ? parts?.tabs.find((tab) => tab.id === id)?.state : undefined);
  return (
    <span data-screening-timelines="" className="contents">
      <PickMenu label={t('plugin.film.timelines.tabs')} width={190}
        face={<span className="flex items-center gap-1 pl-1 text-[12.5px] font-medium leading-none"><span className="max-w-[160px] truncate leading-[18px]">{timelineLabel(t, shown)}</span><ChevronDown size={13} strokeWidth={2} aria-hidden className="shrink-0 opacity-70" /></span>}
        items={list.map((x) => {
          const state = stateOf(x.id);
          return { id: x.id, label: timelineLabel(t, x), chosen: x.id === shown.id, pick: () => onShow(x.id),
            ...(state ? { hint: w(state === 'writing' ? 'timelineWriting' : 'timelineChanged') } : {}) };
        })} />
    </span>
  );
}
