/**
 * The cover design's own parts around the picture (lib/covers): the tile beside the edit's main track that opens it,
 * its header (the shapes, the safe areas, the feed preview), what is under the picture (undo, the picture fitted, the
 * strip of the film a moment is taken from), its foot (the covers taken away, Cancel, Set as cover), the cover as a
 * feed shows it, and the places a platform's buttons cover it.
 */
import React from 'react';
import { Grid2x2, Maximize, PanelTopOpen, PenLine, Redo2, Trash2, Undo2 } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { ContextMenu, type ContextMenuEntry } from 'openfilm/studio/ui';
import { COVER_SHAPES, coverThumb, FEED_WIDTH, filmThumb, safeAreas, shapeOf, type CoverInfo, type CoverShape } from '@openfilm/film/page';

const clock = (s: number, fine = false) => {
  const m = Math.floor(s / 60), sec = s - m * 60;
  return fine ? `${String(m).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}` : `${m}:${String(Math.floor(sec)).padStart(2, '0')}`;
};

/** A shape drawn as a small outline, its ratio at a glance. */
export function ShapeMark({ shape, size = 14 }: { shape: CoverShape; size?: number }) {
  const k = size / Math.max(shape.w, shape.h);
  return (
    <span className="flex shrink-0 items-center justify-center" style={{ width: size, height: size }} aria-hidden>
      <span className="block rounded-[2px] border-[1.5px] border-current" style={{ width: Math.round(shape.w * k), height: Math.round(shape.h * k) }} />
    </span>
  );
}

/**
 * At the start of the scrolling timeline, beside the main track: the film's cover (its picture, or a
 * dashed box with a pen and "Cover" while it has none). A click opens the cover design; its menu opens it, makes the
 * frame at the playhead the cover's picture, or exports the covers.
 */
export function CoverTile({ thumb, size, leftGap, onOpen, menu }: {
  thumb: string | null; size: number; leftGap: number; onOpen: () => void; menu: () => ContextMenuEntry[];
}) {
  const t = useT();
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button type="button" data-cover-tile="" onClick={(e) => { e.stopPropagation(); onOpen(); }}
        onPointerDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setAt({ x: e.clientX, y: e.clientY }); }}
        title={thumb ? t('plugin.cut.covers.tileTip') : t('plugin.cut.covers.tileNewTip')}
        className={`group absolute top-1/2 z-10 flex -translate-y-1/2 flex-col items-center justify-center overflow-hidden rounded-[5px] text-[10px] leading-none transition ${thumb
          ? 'bg-black text-[#f0f0f0] shadow-[0_0_0_1px_var(--border-strong)] hover:shadow-[0_0_0_1.5px_var(--accent)]'
          : 'gap-0.5 border border-dashed border-[var(--border-strong)] bg-[var(--bg-field)] text-[var(--editor-control)] hover:border-[var(--accent)]'}`}
        style={{ width: size, height: size, left: leftGap }}>
        {thumb ? (
          <>
            <img src={thumb} alt="" draggable={false} className="min-h-0 w-full flex-1 object-cover" />
            <span className="flex h-[13px] w-full shrink-0 items-center justify-center bg-black/75">{t('plugin.cut.covers.title')}</span>
          </>
        ) : <><PenLine size={13} strokeWidth={1.8} /><span>{t('plugin.cut.covers.title')}</span></>}
      </button>
      {at ? <ContextMenu x={at.x} y={at.y} items={menu()} onClose={() => setAt(null)} /> : null}
    </>
  );
}

/** The shapes in the order the header offers them: the wide film's, the tall film's, the feed's 3:4, the square. */
const HEADER_SHAPES: readonly CoverShape['id'][] = ['landscape', 'vertical', 'portrait', 'square'];

/**
 * The cover design's header: its name; the shapes a cover is made in, side by side (the one shown lit, a dot on the
 * film's main one; a shape with no cover yet is made from the one shown when picked); the safe areas, the feed preview.
 */
export function CoverHeader({ covers, current, main, safe, feed, onShape, onSafe, onFeed }: {
  covers: readonly CoverInfo[];
  /** the cover open (its folder) */
  current: string;
  main: string | null;
  safe: boolean;
  feed: boolean;
  /** a shape picked: its cover (null: none yet, to be made) */
  onShape: (shape: CoverShape, cover: CoverInfo | null) => void;
  onSafe: (on: boolean) => void;
  onFeed: (on: boolean) => void;
}) {
  const t = useT();
  const shown = covers.find((c) => c.folder === current) ?? null;
  return (
    <div data-cover-topbar="" className="@container flex h-14 shrink-0 items-center gap-3 border-b border-[var(--border)] pl-5 pr-14 text-[12.5px]">
      <span className="shrink-0 text-[15px] font-semibold text-[var(--text)]">{t('plugin.cut.covers.designTitle')}</span>
      <div role="tablist" aria-label={t('plugin.cut.covers.shapes')} className="ml-3 flex items-center gap-0.5 rounded-lg bg-[var(--bg-field)] p-0.5">
        {HEADER_SHAPES.map((id) => {
          const shape = COVER_SHAPES.find((s) => s.id === id)!;
          const cover = covers.find((c) => shapeOf(c.stage).id === id) ?? null;
          const on = shown ? shapeOf(shown.stage).id === id : false;
          return (
            <button key={id} type="button" role="tab" aria-selected={on} data-cover-shape={id} data-cover-tab={cover?.folder}
              onClick={() => { if (!on) onShape(shape, cover); }}
              title={`${t(`plugin.cut.covers.shape_${id}`)} ${shape.ratio} · ${t(`plugin.cut.covers.where_${id}`)}${cover && cover.folder === main ? ` · ${t('plugin.cut.covers.mainTip')}` : ''}`}
              className={`relative flex h-7 items-center gap-1.5 rounded-md px-2.5 transition ${on ? 'bg-[var(--bg-pressed)] font-semibold text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
              <ShapeMark shape={shape} size={13} />
              <span className="tabular-nums">{shape.ratio}</span>
              <span className="hidden @[820px]:inline">{t(`plugin.cut.covers.shape_${id}`)}</span>
              {cover && cover.folder === main ? <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[var(--accent)]" aria-label={t('plugin.cut.covers.mainTip')} /> : null}
            </button>
          );
        })}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <Toggle on={safe} onClick={() => onSafe(!safe)} icon={<Grid2x2 size={14} />} label={t('plugin.cut.covers.safe')} tip={t('plugin.cut.covers.safeTip')} />
        <Toggle on={feed} onClick={() => onFeed(!feed)} icon={<PanelTopOpen size={14} />} label={t('plugin.cut.covers.feed')} tip={t('plugin.cut.covers.feedTip')} />
      </div>
    </div>
  );
}

function Toggle({ on, onClick, icon, label, tip }: { on: boolean; onClick: () => void; icon: React.ReactNode; label: string; tip: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} title={tip}
      className={`flex h-7 items-center gap-1.5 rounded-md px-2 transition ${on ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
      {icon}<span className="hidden @[760px]:inline">{label}</span>
    </button>
  );
}

/**
 * Under the cover: undo, redo and the picture fitted again, the moment taken; and the film as a strip of its moments,
 * a white frame on the one taken (as CapCut's cover). The frame is dragged along the strip, or the strip pressed
 * anywhere: the cover shows the film there as it goes (`onScrub`: the moment and the strip's own picture nearest it,
 * drawn already; null once let go), and the moment let go at is taken (`onMoment`). The pointer coming over the strip
 * (or the keyboard into it) says a drag may come (`onWake`), so the film is loaded to follow it before it starts.
 * ← → move it a frame once it has the keyboard, Shift a second.
 */
export type CoverScrub = { seconds: number; near: string | null };
export function CoverFrameBar({ outerId, filmSeconds, frameAt, busy, canUndo, canRedo, onUndo, onRedo, onFill, onScrub, onMoment, onWake }: {
  outerId: string;
  filmSeconds: number | null;
  frameAt: number | null;
  busy: string | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onFill: () => void;
  onScrub: (at: CoverScrub | null) => void;
  onMoment: (seconds: number) => void;
  onWake?: () => void;
}) {
  const t = useT();
  const strip = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  const [drag, setDrag] = React.useState<number | null>(null);
  /* pressed and moving (a ref: the move right after the press comes before the state is drawn) */
  const dragging = React.useRef(false);
  const [hover, setHover] = React.useState<number | null>(null);
  React.useEffect(() => {
    const el = strip.current;
    if (!el) return undefined;
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const length = filmSeconds ?? 0;
  const HEIGHT = 52;
  const slot = Math.round((HEIGHT * 16) / 9);
  const count = width > 0 && length > 0 ? Math.max(1, Math.round(width / slot)) : 0;
  const slotMs = (i: number) => ((i + 0.5) / count) * length * 1000;
  /* the strip's picture under a moment: the same address its slot loaded, so it shows at once */
  const nearOf = (seconds: number) => (count > 0 ? filmThumb(outerId, slotMs(Math.max(0, Math.min(count - 1, Math.floor((seconds / length) * count)))), 192) : null);
  const at = (clientX: number) => {
    const r = strip.current!.getBoundingClientRect();
    return Math.max(0, Math.min(length, ((clientX - r.left) / r.width) * length));
  };
  /* the frame follows the pointer each frame of the screen, not each event */
  const frame = React.useRef(0);
  const scrubTo = (seconds: number) => {
    dragging.current = true;
    setDrag(seconds);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => onScrub({ seconds, near: nearOf(seconds) }));
  };
  const end = (seconds: number | null) => {
    dragging.current = false;
    cancelAnimationFrame(frame.current);
    setDrag(null);
    onScrub(null);
    if (seconds != null) onMoment(seconds);
  };
  const shown = drag ?? (busy === 'frame' ? null : frameAt);
  const said = drag ?? hover;
  const icon = 'flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-35';
  const handleW = Math.min(slot, Math.max(24, width));
  return (
    <div data-cover-bottom="" className="flex shrink-0 flex-col gap-2 px-6 pb-4 pt-2">
      <div className="flex h-7 items-center gap-1 text-[11.5px]">
        <button type="button" className={icon} disabled={!canUndo} onClick={onUndo} title={t('plugin.cut.covers.undo')} aria-label={t('plugin.cut.covers.undo')}><Undo2 size={15} /></button>
        <button type="button" className={icon} disabled={!canRedo} onClick={onRedo} title={t('plugin.cut.covers.redo')} aria-label={t('plugin.cut.covers.redo')}><Redo2 size={15} /></button>
        <button type="button" className={`${icon} w-auto gap-1 px-1.5`} onClick={onFill} title={t('plugin.cut.covers.fillTip')}><Maximize size={14} />{t('plugin.cut.covers.fill')}</button>
        <span className="ml-auto tabular-nums text-[var(--text-muted)]">
          {busy === 'frame' && drag == null ? t('plugin.cut.covers.takingFrame') : said != null ? clock(said, true) : frameAt != null ? `${t('plugin.cut.covers.ofFilm')} ${clock(frameAt, true)}` : t('plugin.cut.covers.pickFrame')}
        </span>
      </div>
      <div ref={strip} role="slider" tabIndex={0} aria-label={t('plugin.cut.covers.pickFrame')} aria-valuemin={0} aria-valuemax={length} aria-valuenow={shown ?? 0} data-cover-strip=""
        className="relative cursor-grab touch-none select-none overflow-visible rounded-lg bg-[var(--bg-field)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)] active:cursor-grabbing"
        style={{ height: HEIGHT }}
        onPointerDown={(e) => {
          if (e.button !== 0 || length <= 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          scrubTo(at(e.clientX));
        }}
        onPointerEnter={onWake} onFocus={onWake}
        onPointerMove={(e) => { if (length <= 0) return; if (dragging.current) scrubTo(at(e.clientX)); else setHover(at(e.clientX)); }}
        onPointerUp={(e) => { if (dragging.current) end(at(e.clientX)); }}
        onPointerCancel={() => { if (dragging.current) end(null); }}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => {
          if (busy != null || length <= 0 || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
          e.preventDefault();
          e.stopPropagation();
          const step = (e.shiftKey ? 1 : 1 / 25) * (e.key === 'ArrowLeft' ? -1 : 1);
          onMoment(Math.max(0, Math.min(length, (frameAt ?? 0) + step)));
        }}>
        <div className="absolute inset-0 flex overflow-hidden rounded-lg">
          {Array.from({ length: count }, (_, i) => (
            <img key={i} src={filmThumb(outerId, slotMs(i), 192)} alt="" draggable={false} className="pointer-events-none h-full min-w-0 flex-1 object-cover" />
          ))}
        </div>
        {hover != null && drag == null && length > 0 ? <span className="pointer-events-none absolute inset-y-0 w-px bg-white/70" style={{ left: `${(hover / length) * 100}%` }} /> : null}
        {shown != null && length > 0 ? (
          <span data-cover-taken="" className="pointer-events-none absolute -inset-y-[3px] rounded-[7px] border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,.55),0_4px_14px_rgba(0,0,0,.45)]"
            style={{ width: handleW, left: `clamp(0px, calc(${(Math.min(shown, length) / length) * 100}% - ${handleW / 2}px), calc(100% - ${handleW}px))` }} />
        ) : null}
      </div>
    </div>
  );
}

/** The design's foot: the film's covers taken away (when it has any), Cancel, Set as cover. */
export function CoverFooter({ busy, canRemove, onRemove, onCancel, onDone }: {
  busy: string | null; canRemove: boolean; onRemove: () => void; onCancel: () => void; onDone: () => void;
}) {
  const t = useT();
  return (
    <div data-cover-footer="" className="flex h-14 shrink-0 items-center gap-2 border-t border-[var(--border)] px-5">
      {canRemove ? (
        <button type="button" data-cover-remove="" onClick={onRemove} disabled={busy === 'finish'}
          className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--err)] disabled:opacity-50">
          <Trash2 size={14} />{t('plugin.cut.covers.remove')}
        </button>
      ) : null}
      <span className="flex-1" />
      <button type="button" data-cover-cancel="" onClick={onCancel} disabled={busy === 'finish'}
        className="h-8 rounded-md bg-[var(--bg-field)] px-4 text-[12.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50">{t('plugin.cut.covers.cancel')}</button>
      <button type="button" data-cover-done="" onClick={onDone} disabled={busy === 'finish'}
        className="h-8 rounded-md bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-black transition hover:brightness-110 disabled:opacity-50">{t('plugin.cut.covers.setAsCover')}</button>
    </div>
  );
}

/** The cover as a feed shows it: at the size it is seen there, its title under it. */
export function CoverFeed({ projectId, cover, title, inline = false }: { projectId: string; cover: CoverInfo; title: string;
  /** in a column of its own (the design's side), not over the picture's corner */
  inline?: boolean }) {
  const t = useT();
  const shape = shapeOf(cover.stage);
  const w = FEED_WIDTH[shape.id];
  return (
    <div data-cover-feed="" className={inline ? 'mx-auto max-w-full rounded-lg bg-[var(--bg-field)] p-2'
      : 'pointer-events-none absolute right-3 top-3 z-20 hidden rounded-lg @[760px]:block bg-[var(--bg-raised)] p-2 shadow-[0_8px_24px_rgba(0,0,0,.45),0_0_0_1px_var(--border)]'} style={{ width: w + 16 }}>
      <div className="mb-1.5 text-[10.5px] text-[var(--text-faint)]">{t('plugin.cut.covers.feedTitle')}</div>
      <img src={coverThumb(projectId, cover, 480)} alt="" className="w-full rounded-[4px]" />
      <div className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-[var(--text)]">{title}</div>
      <div className="mt-1 flex items-center gap-1.5">
        <span className="h-3.5 w-3.5 rounded-full bg-[var(--bg-field)]" /><span className="h-1.5 w-12 rounded bg-[var(--bg-field)]" />
      </div>
    </div>
  );
}

/**
 * Over a cover's picture: where the platforms' own buttons and words cover a cover of its shape (lib/covers safeAreas),
 * shaded, and the part a profile's grid shows, outlined. Drawn only; nothing of it is in the cover.
 */
export function CoverSafeArea({ stage }: { stage: { w: number; h: number } }) {
  const t = useT();
  const { covered, crop } = safeAreas(shapeOf(stage).id);
  const pct = (n: number) => `${n * 100}%`;
  return (
    <div data-cover-safe="" className="pointer-events-none absolute inset-0 z-[5] overflow-hidden">
      {covered.map((r) => (
        <div key={r.label} className="absolute flex items-start justify-start border border-dashed border-white/70 bg-[repeating-linear-gradient(135deg,rgba(0,0,0,.34)_0_6px,rgba(0,0,0,.16)_6px_12px)]"
          style={{ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) }}>
          <span className="m-1 rounded-[3px] bg-black/70 px-1 py-px text-[10px] leading-tight text-white/90">{t(`plugin.cut.covers.safe_${r.label}`)}</span>
        </div>
      ))}
      {crop ? (
        <div className="absolute border-2 border-dashed border-[var(--accent)]" style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h) }}>
          <span className="absolute left-1 top-1 rounded-[3px] bg-black/70 px-1 py-px text-[10px] leading-tight text-white/90">{t('plugin.cut.covers.safe_grid')}</span>
        </div>
      ) : null}
    </div>
  );
}
