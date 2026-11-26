/**
 * Captions made from the edit's toolbar (the timeline's 字幕 button), not the chat's Assets: what is said in the film
 * transcribed, a file of captions brought in, or lines typed by hand (library/CaptionsPane), in a panel under the
 * button. Esc or a press outside it puts it away.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { CaptionsPane, type CaptionsActions, type CaptionsSource } from './library/CaptionsPane';

const WIDTH = 360;
const HEIGHT = 480;

export function CaptionsPopover({ anchor, actions, onClose }: { anchor: DOMRect; actions: CaptionsActions; onClose: () => void }) {
  const t = useT();
  const [source, setSource] = React.useState<CaptionsSource>('speech');
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    /* a press elsewhere (not the button that opened it: that one toggles it) */
    const press = (e: PointerEvent) => {
      const at = e.target as Node | null;
      if (box.current?.contains(at) || (at instanceof Element && at.closest('[data-captions-tool]'))) return;
      onClose();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', press, true);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', press, true); };
  }, [onClose]);
  /* under the button, or over it when there is no room under; inside the window */
  const below = anchor.bottom + 8 + HEIGHT <= window.innerHeight;
  const top = below ? anchor.bottom + 8 : Math.max(8, anchor.top - 8 - HEIGHT);
  const left = Math.min(Math.max(8, anchor.left), window.innerWidth - WIDTH - 8);
  const tab = (id: CaptionsSource, label: string) => (
    <button key={id} type="button" role="tab" aria-selected={source === id} onClick={() => setSource(id)}
      className={`h-7 flex-1 rounded-md text-[12px] font-medium transition ${source === id ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
      {label}
    </button>
  );
  return createPortal(
    <div ref={box} role="dialog" aria-label={t('assetDrawer.cat_captions')} data-captions-popover=""
      className="fixed z-[80] flex flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-[0_18px_48px_rgba(0,0,0,0.35)]"
      style={{ left, top, width: WIDTH, height: HEIGHT }}>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--border)] pl-4 pr-2">
        <h2 className="m-0 flex-1 text-[13px] font-semibold text-[var(--text)]">{t('assetDrawer.cat_captions')}</h2>
        <button type="button" aria-label={t('switcher.close')} onClick={onClose} className="grid h-7 w-7 place-items-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><X size={15} /></button>
      </div>
      <div role="tablist" className="flex shrink-0 gap-1 px-3 pt-3">
        {tab('speech', t('assetDrawer.captionsFromSpeech'))}
        {tab('file', t('assetDrawer.captionsFromFile'))}
        {tab('hand', t('assetDrawer.captionsByHand'))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col"><CaptionsPane actions={actions} source={source} /></div>
    </div>,
    document.body,
  );
}
