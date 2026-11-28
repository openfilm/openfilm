import React from 'react';
import { createPortal } from 'react-dom';
import { Gauge, Repeat } from 'lucide-react';
import { useKeyHint, useT } from 'openfilm/studio/react';
import { mediaButton, PLAYBACK_SPEEDS, SpeedFace, speedStep, speedText } from '@openfilm/film/page';
import { Tooltip } from 'openfilm/studio/ui';

export type PlaybackSettings = {
  /** Loop playback (⇧L): of the range marked (`ranged`), else of the whole film. */
  loop: boolean;
  ranged: boolean;
  onLoop: () => void;
  speed: number;
  onSpeed: (speed: number) => void;
};

/**
 * The viewer's playback settings: the current speed and, when on, the loop icon are visible on the button.
 * Drawn as the popup menu (globals.css .of-menu): a line each, its icon before it; the loop a switch at its end, the
 * speed one segmented control under its line. Nothing here takes focus on click: the next Space still plays.
 */
export function PlaybackMenu({ size, disabled, settings }: {
  /** its icon's size, as the bar it is in has its player buttons (plugins/film/src/controls/MediaButtons) */
  size: number;
  disabled?: boolean;
  settings: PlaybackSettings;
}) {
  const t = useT();
  const keyHint = useKeyHint();
  const button = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = React.useState<{ right: number; bottom: number } | null>(null);
  const id = React.useId();
  React.useEffect(() => {
    if (!anchor) return;
    const outside = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setAnchor(null);
    };
    const close = () => setAnchor(null);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
    };
    /* capture phase: the picture, the timeline and inputs each stop pointerdown, so it never bubbles to window.
       A click into the preview iframe sends no event at all, only a window blur — that counts as "elsewhere" too. */
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [anchor]);

  const { loop, ranged, onLoop, speed, onSpeed } = settings;
  const loopLabel = t(ranged ? 'plugin.cut.viewer.loopRange' : 'plugin.cut.viewer.loopFilm');
  const keep = (e: React.MouseEvent) => e.preventDefault();
  const icon = (Icon: typeof Repeat) => <span className="of-menu-icon"><Icon aria-hidden /></span>;

  return <>
    <Tooltip label={t('plugin.cut.viewer.playback')}>
      <button ref={button} type="button" disabled={disabled} className={mediaButton(Boolean(anchor) || loop || speed !== 1, size)} aria-label={t('plugin.cut.viewer.playback')}
        aria-haspopup="dialog" aria-expanded={!!anchor} aria-controls={anchor ? id : undefined}
        data-viewer-loop={loop ? '1' : '0'} data-viewer-speed={speed}
        /* no focus on click: the next Space would land on this button instead of playing */
        onMouseDown={keep}
        onClick={() => {
          const rect = button.current!.getBoundingClientRect();
          setAnchor((current) => current ? null : { right: Math.max(12, window.innerWidth - rect.right), bottom: window.innerHeight - rect.top + 6 });
        }}>
        {loop ? <Repeat size={Math.round(size * 0.8)} aria-hidden /> : null}
        <SpeedFace speed={speed} />
      </button>
    </Tooltip>
    {/* the popup menu (globals.css .of-menu) */}
    {anchor && createPortal(<div ref={panel} id={id} role="dialog" aria-label={t('plugin.cut.viewer.playback')}
      style={anchor} className="of-menu fixed z-[110] w-60">
      <div className="of-menu-header">{t('plugin.cut.viewer.playback')}</div>
      <button type="button" role="switch" aria-checked={loop} onClick={onLoop} onMouseDown={keep} data-playback="loop" className="of-menu-item">
        {icon(Repeat)}
        <span className="min-w-0 flex-1 truncate">{loopLabel}</span>
        {keyHint('loop') ? <span className="of-menu-hint">{keyHint('loop')}</span> : null}
        {/* the menu's switch: a 29 × 16 track, a 12 px knob 2 px in */}
        <span aria-hidden className={`relative h-4 w-[29px] shrink-0 rounded-[8px] transition-colors ${loop ? 'bg-[var(--switch-on)]' : 'bg-[var(--menu-switch-off)]'}`}>
          <span className={`absolute top-[2px] h-3 w-3 rounded-full bg-white transition-all ${loop ? 'left-[15px]' : 'left-[2px]'}`} />
        </span>
      </button>
      <div className="flex min-h-[var(--menu-row-h)] items-center gap-[var(--menu-gap)] px-[var(--menu-row-px)]">
        {icon(Gauge)}
        <span className="flex-1">{t('plugin.cut.viewer.speed')}</span>
      </div>
      <SpeedRow label={t('plugin.cut.viewer.speed')} speed={speed} onSpeed={onSpeed} keep={keep} />
    </div>, document.body)}
  </>;
}

/** Speeds a row: PLAYBACK_SPEEDS in two rows, the slower ones up to 1×, then the faster. */
const PER_ROW = 4;

/**
 * The speed: PLAYBACK_SPEEDS as one segmented control in two rows, as the inspector's choices are, the one playing
 * raised on a mark that slides to the next one picked. A speed between them (the shuttle's) marks the nearest.
 */
function SpeedRow({ label, speed, onSpeed, keep }: {
  label: string;
  speed: number;
  onSpeed: (speed: number) => void;
  keep: (e: React.MouseEvent) => void;
}) {
  const at = speedStep(speed);
  const rows = Math.ceil(PLAYBACK_SPEEDS.length / PER_ROW);
  return (
    <div role="radiogroup" aria-label={label} data-playback="speed"
      className="relative mx-[var(--menu-row-px)] mb-1.5 grid rounded-[8px] bg-[var(--bg-field)] p-[2px]"
      style={{ gridTemplateColumns: `repeat(${PER_ROW}, minmax(0, 1fr))` }}>
      <span aria-hidden className="absolute left-[2px] top-[2px] rounded-[6px] bg-[var(--menu-segment)] shadow-[0_1px_2px_rgba(0,0,0,0.18)] transition-transform duration-200 ease-out"
        style={{
          width: `calc((100% - 4px) / ${PER_ROW})`,
          height: `calc((100% - 4px) / ${rows})`,
          transform: `translate(${(at % PER_ROW) * 100}%, ${Math.floor(at / PER_ROW) * 100}%)`,
        }} />
      {PLAYBACK_SPEEDS.map((s, i) => (
        <button key={s} type="button" role="radio" aria-checked={i === at} onClick={() => onSpeed(s)} onMouseDown={keep}
          className={`relative h-[28px] rounded-[6px] text-[length:var(--menu-font-small)] tabular-nums transition-colors focus-visible:outline focus-visible:outline-[var(--border-strong)] ${
            i === at ? 'font-medium text-[var(--menu-text)]' : 'text-[var(--menu-muted)] hover:text-[var(--menu-text)]'
          }`}>
          {speedText(s)}
        </button>
      ))}
    </div>
  );
}
