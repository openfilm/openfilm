/** Safe-area guides and their shared control: Studio-only overlays, never part of the film or an export. */
import React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { Tooltip, useT } from 'openfilm/studio/base';
import { mediaButton } from '../controls/MediaButtons';
import { usePreviewPrefs, writeSafeAreaMode, type SafeAreaMode } from '../lib/preview-prefs';

const MODES: readonly { id: SafeAreaMode; label: string; hint?: string }[] = [
  { id: 'off', label: 'plugin.film.safeArea.off' },
  { id: 'both', label: 'plugin.film.safeArea.both' },
  { id: 'action', label: 'plugin.film.safeArea.action', hint: '5%' },
  { id: 'title', label: 'plugin.film.safeArea.title', hint: '10%' },
];

/** The outer 5% action-safe box and the inner 10% title-safe box, measured from the effective picture. */
export function SafeAreaGuides() {
  const { safeArea } = usePreviewPrefs();
  if (safeArea === 'off') return null;
  return <div className="pointer-events-none absolute inset-0 z-[4]" data-safe-area={safeArea} data-capture-hide="" aria-hidden="true">
    {safeArea === 'both' || safeArea === 'action' ? <span data-safe-area-guide="action" className="absolute border" style={{ inset: '5%', borderColor: 'rgba(255,255,255,.9)', boxShadow: '0 0 0 1px rgba(0,0,0,.18)' }} /> : null}
    {safeArea === 'both' || safeArea === 'title' ? <span data-safe-area-guide="title" className="absolute border" style={{ inset: '10%', borderColor: 'rgba(255,255,255,.9)', boxShadow: '0 0 0 1px rgba(0,0,0,.18)' }} /> : null}
  </div>;
}

function SafeAreaGlyph({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden focusable="false">
    <rect x="3" y="5" width="18" height="14" rx="1" />
    <rect x="6.5" y="8" width="11" height="8" rx=".5" />
  </svg>;
}

/** One preference drives the normal viewer, full screen and the guides. The menu is portalled so no preview clips it. */
export function SafeAreaButton({ size = 18, onOpenChange }: { size?: number; onOpenChange?: (open: boolean) => void }) {
  const t = useT();
  const { safeArea } = usePreviewPrefs();
  const button = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = React.useState<{ right: number; bottom: number } | null>(null);
  const id = React.useId();
  const keep = (e: React.MouseEvent) => e.preventDefault();

  React.useEffect(() => {
    onOpenChange?.(anchor !== null);
    return () => onOpenChange?.(false);
  }, [anchor, onOpenChange]);

  React.useEffect(() => {
    if (!anchor) return;
    const outside = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setAnchor(null);
    };
    const close = () => setAnchor(null);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
    };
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

  const choose = (mode: SafeAreaMode) => {
    writeSafeAreaMode(mode);
    setAnchor(null);
  };

  return <>
    <span className="flex items-center" data-safe-area-control={safeArea}>
      <Tooltip label={t('plugin.film.safeArea.toggle')}>
        <button type="button" className={mediaButton(safeArea !== 'off', size)} aria-label={t('plugin.film.safeArea.toggle')}
          aria-pressed={safeArea !== 'off'} data-safe-area-toggle={safeArea} onMouseDown={keep} onClick={() => choose(safeArea === 'off' ? 'both' : 'off')}>
          <SafeAreaGlyph size={size} />
        </button>
      </Tooltip>
      <Tooltip label={t('plugin.film.safeArea.options')}>
        <button ref={button} type="button" className={`${mediaButton(anchor !== null, size)} !min-w-5 !px-0.5`} aria-label={t('plugin.film.safeArea.options')}
          aria-haspopup="menu" aria-expanded={anchor !== null} aria-controls={anchor ? id : undefined} data-safe-area-options=""
          onMouseDown={keep} onClick={() => {
            const rect = button.current!.getBoundingClientRect();
            setAnchor((current) => current ? null : { right: Math.max(12, window.innerWidth - rect.right), bottom: window.innerHeight - rect.top + 6 });
          }}>
          <ChevronDown size={Math.max(12, Math.round(size * 0.7))} aria-hidden />
        </button>
      </Tooltip>
    </span>
    {anchor && createPortal(<div ref={panel} id={id} role="menu" aria-label={t('plugin.film.safeArea.options')}
      style={anchor} className="of-menu fixed z-[110] w-60">
      <div className="of-menu-header">{t('plugin.film.safeArea.options')}</div>
      {MODES.map((mode) => <button key={mode.id} type="button" role="menuitemradio" aria-checked={safeArea === mode.id}
        data-safe-area-mode={mode.id} className="of-menu-item" onMouseDown={keep} onClick={() => choose(mode.id)}>
        <span className="min-w-0 flex-1 truncate">{t(mode.label)}</span>
        {mode.hint ? <span className="of-menu-hint">{mode.hint}</span> : null}
        {safeArea === mode.id ? <Check aria-hidden /> : null}
      </button>)}
    </div>, document.fullscreenElement ?? document.body)}
  </>;
}
