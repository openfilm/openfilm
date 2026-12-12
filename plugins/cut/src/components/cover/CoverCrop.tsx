/**
 * Cropping the cover's picture, as an editor crops one (River, 2026-12-09, another editor's crop for reference): the whole
 * picture shown, dimmed past the part the cover shows, that part a box in the cover's own shape over it with its thirds
 * drawn and a handle at each corner. Dragged, the box moves; a corner dragged (or a scroll over it) makes it larger or
 * smaller, its shape kept; it never leaves the picture. Done (under the box with Reset and Cancel, or Enter) writes where the picture is on
 * the cover; Cancel (and Esc) leaves it as it was.
 */
import React from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { useT } from 'openfilm/studio/react';

/** Where a picture is on the cover, in the cover's own pixels. */
export type CropBox = { x: number; y: number; w: number; h: number };
/** The part of a picture the cover shows, in the picture's own pixels. */
export type CropRect = { x: number; y: number; w: number; h: number };
type Size = { w: number; h: number };

/** The box that fills the cover with a picture of this width over height, centered. */
export function fillBox(stage: Size, aspect: number): CropBox {
  const w = Math.max(stage.w, stage.h * aspect), h = w / aspect;
  return { x: (stage.w - w) / 2, y: (stage.h - h) / 2, w, h };
}

/** The largest part of the picture in the cover's shape, centered: what filling the cover shows. */
function largest(img: Size, stage: Size): CropRect {
  const ar = stage.w / stage.h;
  const w = Math.min(img.w, img.h * ar), h = w / ar;
  return { x: (img.w - w) / 2, y: (img.h - h) / 2, w, h };
}

/** The least the box may be: an eighth of the largest, and never under 24 of the picture's pixels. */
const leastW = (img: Size, stage: Size) => Math.max(largest(img, stage).w / 8, 24 * Math.max(1, stage.w / stage.h));

/** A part of the picture kept in the cover's shape, within the picture, no smaller than leastW: its middle kept where it can be. */
export function keptCrop(r: CropRect, img: Size, stage: Size): CropRect {
  const ar = stage.w / stage.h;
  const most = largest(img, stage).w;
  const w = Math.max(Math.min(leastW(img, stage), most), Math.min(most, r.w)), h = w / ar;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  return { x: Math.max(0, Math.min(img.w - w, cx - w / 2)), y: Math.max(0, Math.min(img.h - h, cy - h / 2)), w, h };
}

/** The part of the picture a place of it on the cover shows. */
export function cropOfBox(box: CropBox, stage: Size, img: Size): CropRect {
  const s = box.w / img.w;
  return keptCrop({ x: -box.x / s, y: -box.y / s, w: stage.w / s, h: stage.h / s }, img, stage);
}

/** Where the picture goes on the cover for the cover to show this part of it. */
export function boxOfCrop(r: CropRect, stage: Size, img: Size): CropBox {
  const s = stage.w / r.w;
  return { x: -r.x * s, y: -r.y * s, w: img.w * s, h: img.h * s };
}

type Corner = 'nw' | 'ne' | 'sw' | 'se';
const CORNERS: readonly Corner[] = ['nw', 'ne', 'sw', 'se'];

/** The crop over the room the cover is drawn in: the whole picture fitted into it, the box over it, Done under the box. */
export function CoverCropView({ stage, img, url, rect, onRect, onDone, onReset, onCancel, busy }: {
  stage: Size; img: Size; url: string; rect: CropRect; onRect: (r: CropRect) => void; onDone: () => void; onReset: () => void; onCancel: () => void; busy: boolean;
}) {
  const t = useT();
  const room = React.useRef<HTMLDivElement>(null);
  const area = React.useRef<HTMLDivElement>(null);
  const [k, setK] = React.useState(0);
  React.useEffect(() => {
    const el = room.current;
    if (!el) return undefined;
    const fit = () => setK(Math.min(el.clientWidth / img.w, el.clientHeight / img.h));
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, [img.w, img.h]);
  const live = React.useRef(rect);
  live.current = rect;
  /* a scroll over the picture: the box larger or smaller about its middle */
  React.useEffect(() => {
    const el = area.current;
    if (!el) return undefined;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
      const factor = Math.exp(Math.max(-60, Math.min(60, dy)) * (e.ctrlKey ? 0.02 : 0.004));
      const r = live.current;
      const w = r.w * factor, h = r.h * factor;
      onRect(keptCrop({ x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h }, img, stage));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [img, stage, onRect, k]);
  const press = React.useRef<{ how: 'move' | Corner; x: number; y: number; rect: CropRect } | null>(null);
  /* a point of the screen in the picture's own pixels */
  const inPicture = (cx: number, cy: number) => {
    const r = area.current!.getBoundingClientRect();
    return { x: (cx - r.left) / k, y: (cy - r.top) / k };
  };
  const down = (how: 'move' | Corner) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    press.current = { how, x: e.clientX, y: e.clientY, rect: live.current };
  };
  const move = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p || !k) return;
    const was = p.rect;
    if (p.how === 'move') {
      onRect(keptCrop({ ...was, x: was.x + (e.clientX - p.x) / k, y: was.y + (e.clientY - p.y) / k }, img, stage));
      return;
    }
    /* a corner: the one across from it stays, the box its shape from there to the pointer */
    const ar = stage.w / stage.h;
    const east = p.how === 'ne' || p.how === 'se', south = p.how === 'sw' || p.how === 'se';
    const ax = east ? was.x : was.x + was.w, ay = south ? was.y : was.y + was.h;
    const at = inPicture(e.clientX, e.clientY);
    const most = Math.min(east ? img.w - ax : ax, (south ? img.h - ay : ay) * ar);
    const w = Math.max(Math.min(leastW(img, stage), most), Math.min(most, Math.max(Math.abs(at.x - ax), Math.abs(at.y - ay) * ar)));
    const h = w / ar;
    onRect({ x: east ? ax : ax - w, y: south ? ay : ay - h, w, h });
  };
  const up = () => { press.current = null; };
  const w = img.w * k, h = img.h * k;
  const chip = 'flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[rgb(60_60_60/.92)] px-3 text-[12.5px] text-white shadow-[0_2px_10px_rgb(0_0_0/.35)] backdrop-blur transition hover:bg-[rgb(80_80_80/.95)] disabled:opacity-50';
  const box: React.CSSProperties = { left: rect.x * k, top: rect.y * k, width: rect.w * k, height: rect.h * k };
  return (
    <div ref={room} data-cover-crop="" className="absolute inset-x-12 bottom-16 top-16 z-[9] flex items-center justify-center">
      {k ? (
        <div ref={area} data-cover-crop-area="" className="relative touch-none select-none" style={{ width: w, height: h }} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <img src={url} alt="" draggable={false} className="absolute inset-0 h-full w-full max-w-none" />
            {/* past the box, dimmed */}
            <div className="absolute shadow-[0_0_0_9999px_rgb(0_0_0/.58)]" style={box} />
          </div>
          <div data-cover-crop-box="" className="absolute cursor-move shadow-[0_0_0_1px_rgb(255_255_255/.95),0_0_0_2px_rgb(0_0_0/.25)]" style={box} onPointerDown={down('move')}>
            {/* the thirds */}
            {(['left-1/3', 'left-2/3'] as const).map((at) => <span key={at} className={`pointer-events-none absolute inset-y-0 ${at} border-l border-dashed`} style={{ borderColor: 'rgb(255 255 255 / .8)' }} />)}
            {(['top-1/3', 'top-2/3'] as const).map((at) => <span key={at} className={`pointer-events-none absolute inset-x-0 ${at} border-t border-dashed`} style={{ borderColor: 'rgb(255 255 255 / .8)' }} />)}
            {CORNERS.map((c) => (
              <span key={c} data-cover-crop-corner={c} onPointerDown={down(c)}
                className={`absolute h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_1px_4px_rgb(0_0_0/.45)] ${c === 'nw' || c === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize'}`}
                style={{ left: c === 'nw' || c === 'sw' ? 0 : '100%', top: c === 'nw' || c === 'ne' ? 0 : '100%' }} />
            ))}
          </div>
          {/* under the box at its right, as an editor's: back as it filled the cover, Cancel, Done */}
          <div className="absolute z-[1] flex -translate-x-full items-center gap-1.5" style={{ left: (rect.x + rect.w) * k, top: Math.min((rect.y + rect.h) * k + 10, h + 12) }}>
            <button type="button" onClick={onReset} title={t('plugin.cut.covers.cropReset')} aria-label={t('plugin.cut.covers.cropReset')} data-cover-crop-reset="" className={`${chip} w-8 justify-center px-0`}>
              <RotateCcw size={13} />
            </button>
            <button type="button" onClick={onCancel} data-cover-crop-cancel="" className={chip}>{t('plugin.cut.covers.cancel')}</button>
            <button type="button" onClick={onDone} disabled={busy} data-cover-crop-done="" className={`${chip} font-medium`}>
              <Check size={14} strokeWidth={2.4} />{t('plugin.cut.covers.cropDone')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
