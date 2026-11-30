/**
 * Cropping the cover's picture, as a phone crops one: the cover stays where it is and the picture moves and grows behind
 * it, always covering the whole of it. Dragged, it moves; scrolled or pinched over (or with the zoom under the cover),
 * it grows or shrinks around the pointer; what is outside the cover is shown dimmed around it, the cover's thirds
 * drawn over it. Done writes the picture's place; Cancel (and Esc) leaves it as it was.
 */
import React from 'react';
import { Check, Minus, Plus, RotateCcw } from 'lucide-react';
import { useT } from 'openfilm/studio/react';

/** Where a picture is on the cover, in the cover's own pixels. */
export type CropBox = { x: number; y: number; w: number; h: number };
type Stage = { w: number; h: number };

/** The box that fills the cover with a picture of this width over height, centered. */
export function fillBox(stage: Stage, aspect: number): CropBox {
  const w = Math.max(stage.w, stage.h * aspect), h = w / aspect;
  return { x: (stage.w - w) / 2, y: (stage.h - h) / 2, w, h };
}

/** A box kept covering the whole cover, at least as large as `fill`, at most `most` times it. */
function kept(box: CropBox, stage: Stage, fill: CropBox, most = 5): CropBox {
  const z = Math.max(1, Math.min(most, box.w / fill.w));
  const w = fill.w * z, h = fill.h * z;
  /* grown or shrunk about the box's own middle, then moved in so no edge of the cover is bare */
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const x = Math.min(0, Math.max(stage.w - w, cx - w / 2)), y = Math.min(0, Math.max(stage.h - h, cy - h / 2));
  return { x, y, w, h };
}

/** The box `factor` times as large, about a point of the cover (its own pixels). */
function zoomedAbout(box: CropBox, factor: number, px: number, py: number): CropBox {
  return { x: px - (px - box.x) * factor, y: py - (py - box.y) * factor, w: box.w * factor, h: box.h * factor };
}

export function CoverCropOverlay({ stage, url, box, fill, onBox }: {
  stage: Stage; url: string; box: CropBox; fill: CropBox; onBox: (box: CropBox) => void;
}) {
  const host = React.useRef<HTMLDivElement>(null);
  const [k, setK] = React.useState(0);
  React.useEffect(() => {
    const el = host.current;
    if (!el) return undefined;
    const seen = new ResizeObserver(() => setK(el.clientWidth / stage.w));
    seen.observe(el);
    return () => seen.disconnect();
  }, [stage.w]);
  const live = React.useRef(box);
  live.current = box;
  React.useEffect(() => {
    const el = host.current;
    if (!el) return undefined;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const s = stage.w / r.width;
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
      const factor = Math.exp(-Math.max(-60, Math.min(60, dy)) * (e.ctrlKey ? 0.02 : 0.004));
      onBox(kept(zoomedAbout(live.current, factor, (e.clientX - r.left) * s, (e.clientY - r.top) * s), stage, fill));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [stage, fill, onBox]);
  const press = React.useRef<{ x: number; y: number; box: CropBox } | null>(null);
  const place = (b: CropBox): React.CSSProperties => ({ left: b.x * k, top: b.y * k, width: b.w * k, height: b.h * k });
  return (
    <div ref={host} data-cover-crop="" className="absolute inset-0 z-[9] cursor-move touch-none select-none"
      onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); press.current = { x: e.clientX, y: e.clientY, box }; }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p || !k) return;
        onBox(kept({ ...p.box, x: p.box.x + (e.clientX - p.x) / k, y: p.box.y + (e.clientY - p.y) / k }, stage, fill));
      }}
      onPointerUp={() => { press.current = null; }} onPointerCancel={() => { press.current = null; }}>
      {k ? (
        <>
          {/* the whole picture, dimmed where it is outside the cover */}
          <img src={url} alt="" draggable={false} className="pointer-events-none absolute max-w-none opacity-30" style={place(box)} />
          <div className="pointer-events-none absolute inset-0 overflow-hidden"><img src={url} alt="" draggable={false} className="absolute max-w-none" style={place(box)} /></div>
          {/* the cover's edge and its thirds */}
          <div className="pointer-events-none absolute inset-0 shadow-[0_0_0_1.5px_#fff,0_0_0_9999px_rgb(0_0_0/.0)]">
            <span className="absolute inset-y-0 left-1/3 w-px bg-white/35" /><span className="absolute inset-y-0 left-2/3 w-px bg-white/35" />
            <span className="absolute inset-x-0 top-1/3 h-px bg-white/35" /><span className="absolute inset-x-0 top-2/3 h-px bg-white/35" />
            {(['left-0 top-0 border-l-[3px] border-t-[3px]', 'right-0 top-0 border-r-[3px] border-t-[3px]', 'bottom-0 left-0 border-b-[3px] border-l-[3px]', 'bottom-0 right-0 border-b-[3px] border-r-[3px]'] as const).map((c) => (
              <span key={c} className={`absolute h-4 w-4 border-white ${c} -m-[2px]`} />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

/** Under the cover while it is cropped: how far in, back as it was filled, Cancel, Done. */
export function CoverCropBar({ stage, box, fill, onBox, onCancel, onDone, busy }: {
  stage: Stage; box: CropBox; fill: CropBox; onBox: (box: CropBox) => void; onCancel: () => void; onDone: () => void; busy: boolean;
}) {
  const t = useT();
  const z = box.w / fill.w;
  const zoomTo = (next: number) => onBox(kept(zoomedAbout(box, next / z, stage.w / 2, stage.h / 2), stage, fill));
  const icon = 'flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]';
  return (
    <div data-cover-crop-bar="" className="flex items-center gap-3">
      <span className="text-[12.5px] font-semibold text-[var(--text)]">{t('plugin.cut.covers.crop')}</span>
      <div className="flex items-center gap-1">
        <button type="button" className={icon} onClick={() => zoomTo(Math.max(1, z / 1.15))} aria-label={t('plugin.cut.covers.zoomOut')}><Minus size={14} /></button>
        <input type="range" min={100} max={500} step={1} value={Math.round(z * 100)} aria-label={t('plugin.cut.covers.cropZoom')}
          onChange={(e) => zoomTo(Number(e.target.value) / 100)}
          className="h-1 w-40 cursor-pointer accent-[var(--accent)]" />
        <button type="button" className={icon} onClick={() => zoomTo(Math.min(5, z * 1.15))} aria-label={t('plugin.cut.covers.zoomIn')}><Plus size={14} /></button>
        <span className="w-10 text-right text-[12px] tabular-nums text-[var(--text-muted)]">{Math.round(z * 100)}%</span>
      </div>
      <button type="button" onClick={() => onBox(fill)} className="flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
        <RotateCcw size={13} />{t('plugin.cut.covers.cropReset')}
      </button>
      <span className="flex-1" />
      <button type="button" onClick={onCancel} disabled={busy} data-cover-crop-cancel=""
        className="h-8 rounded-[8px] bg-[var(--bg-field)] px-4 text-[12.5px] text-[var(--text)] ring-1 ring-[var(--border)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50">{t('plugin.cut.covers.cancel')}</button>
      <button type="button" onClick={onDone} disabled={busy} data-cover-crop-done=""
        className="flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-black transition hover:brightness-110 disabled:opacity-50">
        <Check size={14} strokeWidth={2.6} />{t('plugin.cut.covers.cropDone')}
      </button>
    </div>
  );
}
