/**
 * An article's cover, framed (River, 2026-12-05: a cover of any shape, its part chosen, so none is shown cut where its
 * author did not mean; then, covers not all of one shape, as the home's cards are not, so no two posts look alike). A
 * cover is shown in its own shape between 4:5 and 5:2 (lib/cover-shape), so a picture in them goes on as it is and this
 * opens for it only on Adjust; one past them opens here as it is put on. A shape is chosen (the picture's own when it is
 * in them, 5:2, 16:9, 4:3, 1:1 or 4:5), the picture moved in a frame of it by dragging and made larger by the slider, the
 * wheel or a pinch, and what is in the frame becomes the cover. The whole picture is kept beside it, so the cover is
 * framed again at any time from all of it. Closed by its × or Cancel; Esc while it is as it opened.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Loader2, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useT } from '@/i18n';
import { coverShapeOf, inCoverRange } from '@/lib/cover-shape';
import styles from './ArticleCoverCrop.module.css';

/** The shapes a cover is framed to besides the picture's own (width over height), the widest first. */
const SHAPES = [
  { id: '5:2', shape: 5 / 2 },
  { id: '16:9', shape: 16 / 9 },
  { id: '4:3', shape: 4 / 3 },
  { id: '1:1', shape: 1 },
  { id: '4:5', shape: 4 / 5 },
] as const;
type ShapeId = 'own' | (typeof SHAPES)[number]['id'];
/** The one of SHAPES nearest a shape. */
const nearest = (shape: number): ShapeId => SHAPES.reduce((a, b) => (Math.abs(Math.log(b.shape / shape)) < Math.abs(Math.log(a.shape / shape)) ? b : a)).id;
/** The frame of a shape as large as the room on the stage lets it be. */
const fit = (room: { w: number; h: number }, shape: number) => {
  const w = Math.min(room.w, room.h * shape);
  return { w, h: w / shape };
};
/** The widest a cover is drawn: as wide as Studio keeps any picture (server/community-share PICTURE_WIDTHS). */
const WIDEST = 1280;
/** How far in it goes: four times the least, while the part framed is at least this wide in the picture (not blurred). */
const MOST = 4;
const LEAST_PART = 480;

/** The part of a picture that is its cover, as shares of its width and height. */
export interface CoverCrop { x: number; y: number; w: number; h: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function ArticleCoverCrop({ src, crop, onApply, onCancel }: {
  /** the whole picture (Studio's address of it) */
  src: string;
  /** the part it was framed at before, if it was */
  crop: CoverCrop | null;
  /** the cover made (a JPEG) and the part it is of the picture; none when the whole picture is the cover as it is */
  onApply: (cover: Blob | null, crop: CoverCrop | null) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const stage = React.useRef<HTMLDivElement>(null);
  const [img, setImg] = React.useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [touched, setTouched] = React.useState(false);
  const [moving, setMoving] = React.useState(false);
  /* the room for the frame on the stage, and the shape chosen */
  const [room, setRoom] = React.useState({ w: 560, h: 360 });
  const [choice, setChoice] = React.useState<ShapeId>('16:9');
  /* how far in (1: the frame just filled) and the picture's point at the frame's middle (shares of it) */
  const [view, setView] = React.useState({ zoom: 1, cx: 0.5, cy: 0.5 });

  /* the picture, read through once as a file of this page's own (so it can be drawn from) */
  React.useEffect(() => {
    let url = '';
    let gone = false;
    void fetch(src).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status))))).then((blob) => {
      if (gone) return;
      url = URL.createObjectURL(blob);
      const el = new Image();
      el.onload = () => { if (!gone) setImg(el); };
      el.onerror = () => { if (!gone) setFailed(true); };
      el.src = url;
    }).catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [src]);

  React.useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const size = () => setRoom({ w: Math.max(160, el.clientWidth - 64), h: Math.max(120, el.clientHeight - 64) });
    size();
    const ro = new ResizeObserver(size);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const iw = img?.naturalWidth ?? 1;
  const ih = img?.naturalHeight ?? 1;
  /* the picture's own shape, offered when a cover may be of it */
  const own = iw / ih;
  const ownFits = Boolean(img) && inCoverRange(own);
  const shapeOf = (id: ShapeId) => (id === 'own' ? own : SHAPES.find((s) => s.id === id)?.shape ?? 16 / 9);
  const frame = fit(room, shapeOf(choice));
  /* the scale at which the picture just fills the frame, and how far in it may go */
  const least = Math.max(frame.w / iw, frame.h / ih);
  const most = Math.max(1, Math.min(MOST, frame.w / (least * Math.min(LEAST_PART, iw))));
  /* a view kept inside the picture: the frame never shows past its edges */
  const held = React.useCallback((v: { zoom: number; cx: number; cy: number }) => {
    const zoom = clamp(v.zoom, 1, most);
    const s = least * zoom;
    const vw = Math.min(1, frame.w / (iw * s)), vh = Math.min(1, frame.h / (ih * s));
    return { zoom, cx: clamp(v.cx, vw / 2, 1 - vw / 2), cy: clamp(v.cy, vh / 2, 1 - vh / 2) };
  }, [least, most, frame.w, frame.h, iw, ih]);

  /* as it was framed before, once the picture is here: in the shape it was framed to, else its own when a cover may be
     of it, else the nearest one that may */
  React.useEffect(() => {
    if (!img) return;
    const nw = img.naturalWidth, nh = img.naturalHeight, mine = nw / nh;
    const was = crop && crop.w > 0 && crop.h > 0 ? (crop.w * nw) / (crop.h * nh) : null;
    const id: ShapeId = was !== null
      ? (inCoverRange(mine) && Math.abs(Math.log(was / mine)) < 0.01 ? 'own' : nearest(was))
      : inCoverRange(mine) ? 'own' : nearest(coverShapeOf(mine));
    setChoice(id);
    const f = fit(room, id === 'own' ? mine : SHAPES.find((s) => s.id === id)!.shape);
    const s0 = Math.max(f.w / nw, f.h / nh);
    setView(crop && crop.w > 0 ? { zoom: f.w / (crop.w * nw) / s0, cx: crop.x + crop.w / 2, cy: crop.y + crop.h / 2 } : { zoom: 1, cx: 0.5, cy: 0.5 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img]);
  /* another shape: the same middle, the frame just filled */
  const choose = (id: ShapeId) => { if (id === choice) return; setTouched(true); setChoice(id); setView((v) => ({ zoom: 1, cx: v.cx, cy: v.cy })); };
  const shown = held(view);
  const scale = least * shown.zoom;
  const part: CoverCrop = (() => {
    const w = Math.min(1, frame.w / (iw * scale)), h = Math.min(1, frame.h / (ih * scale));
    return { x: shown.cx - w / 2, y: shown.cy - h / 2, w, h };
  })();

  const change = (next: { zoom: number; cx: number; cy: number }) => { setTouched(true); setView(held(next)); };
  /* larger or smaller about a point of the frame (its middle unless one is said), that point staying where it is */
  const zoomTo = (zoom: number, at?: { x: number; y: number }) => {
    const z = clamp(zoom, 1, most);
    const dx = at ? at.x : 0, dy = at ? at.y : 0;
    const px = shown.cx + dx / (iw * scale), py = shown.cy + dy / (ih * scale);
    const s2 = least * z;
    change({ zoom: z, cx: px - dx / (iw * s2), cy: py - dy / (ih * s2) });
  };
  /* where a point of the screen is from the frame's middle */
  const fromMiddle = (clientX: number, clientY: number) => {
    const box = stage.current!.getBoundingClientRect();
    return { x: clientX - (box.left + box.width / 2), y: clientY - (box.top + box.height / 2) };
  };

  /* dragged with a pointer, made larger with the wheel or a pinch (the wheel with Ctrl, as a trackpad pinches) */
  const pointers = React.useRef(new Map<number, { x: number; y: number }>());
  const pinch = React.useRef<{ d: number; zoom: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (!img || busy) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a!.x - b!.x, a!.y - b!.y), zoom: shown.zoom };
    }
    setMoving(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const was = pointers.current.get(e.pointerId);
    if (!was) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      zoomTo(pinch.current.zoom * (d / Math.max(1, pinch.current.d)), fromMiddle((a!.x + b!.x) / 2, (a!.y + b!.y) / 2));
      return;
    }
    change({ zoom: shown.zoom, cx: shown.cx - (e.clientX - was.x) / (iw * scale), cy: shown.cy - (e.clientY - was.y) / (ih * scale) });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (!pointers.current.size) setMoving(false);
  };
  React.useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const wheel = (e: WheelEvent) => {
      if (!img || busy) return;
      e.preventDefault();
      zoomTo(shown.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), fromMiddle(e.clientX, e.clientY));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });

  /* Esc while it is as it opened; arrows move it, + and − make it larger or smaller */
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (touched || busy) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        onCancel();
        return;
      }
      if (!img || busy || (e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"]')) return;
      const step = e.shiftKey ? 40 : 8;
      const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (by) { e.preventDefault(); change({ zoom: shown.zoom, cx: shown.cx + by[0]! / (iw * scale), cy: shown.cy + by[1]! / (ih * scale) }); return; }
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomTo(shown.zoom * 1.15); }
      if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomTo(shown.zoom / 1.15); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  /* what is in the frame, drawn as the cover (as wide as the picture gives it, WIDEST at most); the whole picture in its
     own shape is the cover as it is */
  const apply = async () => {
    if (!img || busy) return;
    setBusy(true);
    try {
      if (choice === 'own' && shown.zoom <= 1.001) { await onApply(null, null); return; }
      const sx = part.x * iw, sy = part.y * ih, sw = part.w * iw, sh = part.h * ih;
      const w = Math.round(Math.min(WIDEST, sw)), h = Math.round(w / shapeOf(choice));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
      const blob = await new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('no picture'))), 'image/jpeg', 0.92));
      await onApply(blob, part);
    } finally { setBusy(false); }
  };

  return createPortal(
    <div className={styles.back} data-cover-crop-window="">
      <div role="dialog" aria-modal="true" aria-labelledby="cover-crop-title" className={styles.box}>
        <header className={styles.head}>
          <h2 id="cover-crop-title">{t('articleEditor.cropTitle')}</h2>
          <button type="button" className={styles.close} onClick={onCancel} disabled={busy} aria-label={t('articleEditor.close')} title={t('articleEditor.close')} data-cover-crop-close=""><X size={17} aria-hidden /></button>
        </header>
        <p className={styles.note}>{t(img && !ownFits ? 'articleEditor.cropOut' : 'articleEditor.cropNote')}</p>
        {/* the shapes it may be framed to, each drawn as a small frame of it */}
        <div className={styles.shapes} role="group" aria-label={t('articleEditor.cropShape')} data-cover-crop-shapes="">
          {([...(ownFits ? ['own' as const] : []), ...SHAPES.map((s) => s.id)] as ShapeId[]).map((id) => {
            const r = shapeOf(id);
            return (
              <button key={id} type="button" aria-pressed={choice === id} onClick={() => choose(id)} disabled={!img || busy} data-cover-crop-shape={id}>
                <i aria-hidden style={{ width: r >= 1 ? 16 : 16 * r, height: r >= 1 ? 16 / r : 16 }} />
                {id === 'own' ? t('articleEditor.cropOriginal') : id}
              </button>
            );
          })}
        </div>
        <div ref={stage} className={styles.stage} data-moving={moving || undefined}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
          onDoubleClick={() => change({ zoom: 1, cx: 0.5, cy: 0.5 })} data-cover-crop-stage="">
          {img ? (
            <img src={img.src} alt="" draggable={false} className={styles.picture}
              style={{ width: iw * scale, height: ih * scale, left: `calc(50% + ${-shown.cx * iw * scale}px)`, top: `calc(50% + ${-shown.cy * ih * scale}px)` }} />
          ) : failed ? <p className={styles.failed} role="alert">{t('articleEditor.cropFailed')}</p>
            : <Loader2 size={22} className={styles.spin} aria-hidden />}
          {/* the frame: what is in it is the cover; around it, dimmed, what is left out */}
          <span className={styles.frame} style={{ width: frame.w, height: frame.h }} aria-hidden data-cover-crop-frame="">
            <i /><i /><i /><i />
          </span>
        </div>
        <footer className={styles.foot}>
          <div className={styles.zoom}>
            <button type="button" onClick={() => zoomTo(shown.zoom / 1.25)} disabled={!img || busy || shown.zoom <= 1} aria-label={t('articleEditor.cropSmaller')} title={t('articleEditor.cropSmaller')}><ZoomOut size={16} aria-hidden /></button>
            <input type="range" min={1} max={most} step={0.01} value={shown.zoom} disabled={!img || busy} aria-label={t('articleEditor.cropZoom')}
              onChange={(e) => zoomTo(Number(e.target.value))} data-cover-crop-zoom="" />
            <button type="button" onClick={() => zoomTo(shown.zoom * 1.25)} disabled={!img || busy || shown.zoom >= most - 0.001} aria-label={t('articleEditor.cropLarger')} title={t('articleEditor.cropLarger')}><ZoomIn size={16} aria-hidden /></button>
            <button type="button" className={styles.reset} onClick={() => change({ zoom: 1, cx: 0.5, cy: 0.5 })} disabled={!img || busy} data-cover-crop-reset=""><RotateCcw size={14} aria-hidden />{t('articleEditor.cropReset')}</button>
          </div>
          <button type="button" className={styles.cancel} onClick={onCancel} disabled={busy} data-cover-crop-cancel="">{t('articleEditor.cropCancel')}</button>
          <button type="button" className={styles.apply} onClick={() => void apply()} disabled={!img || busy} data-cover-crop-apply="">
            {busy ? <Loader2 size={15} className={styles.spin} aria-hidden /> : null}{t('articleEditor.cropApply')}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
