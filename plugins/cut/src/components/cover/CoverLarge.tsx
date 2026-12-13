/**
 * The cover large, as its export draws it (River, 2026-12-09: "clicking the picture should open it large, the look
 * that will be exported"): over the design, the picture drawn by the page the export is drawn by, the cover's size
 * under it with Export as JPG and as PNG. Esc, ×, or a press on the dark around it closes it. The export dialog shows a
 * cover with it too, its own choice under it in place of the export's buttons (`footer`).
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2, X } from 'lucide-react';
import { useT } from 'openfilm/studio/react';

export function CoverLarge({ stage, draw, exporting = false, onExport, said, footer, onClose }: {
  stage: { w: number; h: number };
  /** the cover drawn as its export is: a URL of the picture */
  draw: () => Promise<string>;
  exporting?: boolean;
  onExport?: (format: 'jpg' | 'png') => void;
  /** what is said of it under it (its size, as exported, when not given) */
  said?: string;
  /** under it in place of Export as JPG and as PNG */
  footer?: React.ReactNode;
  onClose: () => void;
}) {
  const t = useT();
  const [url, setUrl] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const shut = React.useRef(onClose);
  shut.current = onClose;
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    let live = true;
    draw().then((u) => { if (live) setUrl(u); }, (e) => { if (live) setFailed(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    box.current?.focus();
    /* Esc is this window's, not the design's under it (which leaves it alone while a dialog is over it) */
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      shut.current();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  const button = 'flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium transition-colors disabled:opacity-45';
  return createPortal(
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('plugin.cut.covers.largeTitle')} data-cover-large=""
      className="fixed inset-0 z-[10090] flex flex-col items-center justify-center gap-4 bg-black/80 p-8 outline-none backdrop-blur-[2px]"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <button type="button" onClick={onClose} aria-label={t('plugin.cut.covers.largeClose')} title={t('plugin.cut.covers.largeClose')}
        className="absolute right-5 top-5 flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/80 transition-colors hover:bg-white/20 hover:text-white">
        <X size={16} />
      </button>
      <div className="relative flex items-center justify-center overflow-hidden rounded-[6px] bg-black shadow-[0_20px_60px_rgba(0,0,0,0.5),0_0_0_0.5px_rgba(255,255,255,0.12)]"
        style={{ aspectRatio: `${stage.w} / ${stage.h}`, width: `min(${stage.w}px, 88vw, calc((100vh - 150px) * ${stage.w / stage.h}))` }}>
        {url ? <img src={url} alt="" draggable={false} data-cover-large-picture="" className="h-full w-full object-contain" />
          : failed ? <p className="px-6 text-center text-[12.5px] text-white/70">{failed}</p>
          : <Loader2 size={22} className="animate-spin text-white/60" />}
      </div>
      <div className="flex items-center gap-3">
        <span className="mr-2 text-[12.5px] tabular-nums text-white/60">{said ?? t('plugin.cut.covers.largeSaid').replace('{w}', String(stage.w)).replace('{h}', String(stage.h))}</span>
        {footer ?? (['jpg', 'png'] as const).map((format, i) => (
          <button key={format} type="button" disabled={exporting} onClick={() => onExport?.(format)} data-cover-large-export={format}
            className={`${button} ${i === 0 ? 'bg-white text-black hover:bg-white/90' : 'bg-white/10 text-white hover:bg-white/20'}`}>
            {exporting && i === 0 ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
            {t('plugin.cut.covers.exportAs').replace('{format}', format.toUpperCase())}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
