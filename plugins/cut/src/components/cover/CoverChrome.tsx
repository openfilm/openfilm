/**
 * The cover design's own parts around the picture (lib/covers): the tile beside the edit's main track that opens it,
 * its top bar (its name, the platforms' preview), what is under the picture (the layers, undo, the moment and size it
 * is), the one row a cover's picture is changed in (the film as a strip a moment is dragged to, a picture of this
 * computer, a color, one made with AI), its foot (Cancel, Set as cover), and the places a platform's buttons cover it.
 */
import React from 'react';
import { GripVertical, Image as ImageIcon, ImagePlus, Layers, Palette, PenLine, Redo2, Scissors, Smartphone, Sparkles, Sticker, Type, Undo2 } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { ContextMenu, Popover, POPOVER_CHROME, type ContextMenuEntry } from 'openfilm/studio/ui';
import { COVER_COLORS, safeAreas, shapeOf, type CoverShape } from '@openfilm/film/page';

const clock = (s: number, fine = false) => {
  const m = Math.floor(s / 60), sec = s - m * 60;
  return fine ? `${String(m).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}` : `${m}:${String(Math.floor(sec)).padStart(2, '0')}`;
};
export { clock as coverClock };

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
 * dashed box with a pen and "Cover" while it has none). A click opens the cover design; its menu opens it, exports the
 * covers or takes them away.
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

/** The cover design's top bar: its name, and the switch to the platforms' preview (what is drawn is only looked at). */
export function CoverTopBar({ platform, onPlatform, disabled = false }: { platform: boolean; onPlatform: (on: boolean) => void; disabled?: boolean }) {
  const t = useT();
  return (
    <div data-cover-topbar="" className="flex h-14 shrink-0 items-center gap-3 border-b border-[var(--border)] pl-5 pr-14 text-[12.5px]">
      <span className="shrink-0 text-[15px] font-semibold text-[var(--text)]">{t('plugin.cut.covers.designTitle')}</span>
      <span className="flex-1" />
      <button type="button" aria-pressed={platform} data-cover-platform="" disabled={disabled} onClick={() => onPlatform(!platform)}
        className={`flex h-8 items-center gap-1.5 rounded-md px-2.5 transition disabled:opacity-40 ${platform ? 'bg-[var(--bg-pressed)] font-medium text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
        <Smartphone size={14} />{t('plugin.cut.covers.platform')}
      </button>
    </div>
  );
}

/** The design's foot: Cancel, Set as cover. */
export function CoverFooter({ busy, ready, onCancel, onDone }: { busy: boolean; ready: boolean; onCancel: () => void; onDone: () => void }) {
  const t = useT();
  return (
    <div data-cover-footer="" className="flex h-14 shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] px-5">
      <button type="button" data-cover-cancel="" onClick={onCancel} disabled={busy}
        className="h-8 rounded-md bg-[var(--bg-field)] px-4 text-[12.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50">{t('plugin.cut.covers.cancel')}</button>
      <button type="button" data-cover-done="" onClick={onDone} disabled={busy || !ready}
        className="h-8 rounded-md bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-black transition hover:brightness-110 disabled:opacity-50">{t('plugin.cut.covers.setAsCover')}</button>
    </div>
  );
}

/** A layer of the cover, top first, as the layers list shows it. */
export interface CoverLayer {
  /** the clip's place on the cover's film */
  loc: string;
  kind: 'look' | 'picture' | 'subject' | 'words' | 'sticker' | 'other';
  name: string;
}

const LAYER_ICON: Record<CoverLayer['kind'], React.ReactNode> = {
  look: <Type size={13} />, words: <Type size={13} />, picture: <ImageIcon size={13} />, subject: <Scissors size={13} />, sticker: <Sticker size={13} />, other: <ImageIcon size={13} />,
};

/**
 * Under the cover, at its left: its layers (a list that opens over it, top first: a row picks its layer, dragged it goes
 * up or down), undo and redo; at its right what the cover is (where its picture is from, its shape and size).
 */
export function CoverCanvasBar({ layers, picked, said, canUndo, canRedo, disabled, onUndo, onRedo, onPick, onMove }: {
  layers: readonly CoverLayer[];
  picked: string | null;
  said: string;
  canUndo: boolean;
  canRedo: boolean;
  disabled: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onPick: (loc: string) => void;
  /** the layer at `from` (top first) put at `to` */
  onMove: (from: number, to: number) => void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [dragged, setDragged] = React.useState<number | null>(null);
  const [over, setOver] = React.useState<number | null>(null);
  const icon = 'flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-35';
  return (
    <div data-cover-canvas-bar="" className="flex h-9 shrink-0 items-center gap-1 px-6 text-[11.5px]">
      <Popover open={open && !disabled} onOpenChange={(v) => setOpen(v && !disabled)} placement="top" layer={10070}
        trigger={(
          <button type="button" data-cover-layers="" disabled={disabled} aria-expanded={open}
            className={`flex h-7 items-center gap-1.5 rounded-md px-2 transition disabled:opacity-40 ${open ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
            <Layers size={14} />{t('plugin.cut.covers.layers')}<span className="tabular-nums text-[var(--text-faint)]">{layers.length}</span>
          </button>
        )}>
        <div role="list" aria-label={t('plugin.cut.covers.layers')} data-cover-layer-list="" className="flex w-[248px] flex-col gap-0.5 rounded-[10px] p-1.5" style={POPOVER_CHROME}>
          {layers.map((l, i) => (
            <div key={l.loc} role="listitem" data-cover-layer={l.kind} draggable
              onDragStart={(e) => { setDragged(i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', l.loc); }}
              onDragOver={(e) => { if (dragged == null) return; e.preventDefault(); setOver(i); }}
              onDragLeave={() => setOver((o) => (o === i ? null : o))}
              onDrop={(e) => { e.preventDefault(); if (dragged != null && dragged !== i) onMove(dragged, i); setDragged(null); setOver(null); }}
              onDragEnd={() => { setDragged(null); setOver(null); }}
              className={`group flex h-8 items-center gap-2 rounded-md pl-1 pr-2 text-[12px] transition ${picked === l.loc ? 'bg-[var(--bg-selected)] text-[var(--text)]' : 'text-[var(--text)] hover:bg-[var(--bg-hover)]'} ${dragged === i ? 'opacity-40' : ''} ${over === i && dragged != null && dragged !== i ? (dragged > i ? 'shadow-[inset_0_2px_0_var(--accent)]' : 'shadow-[inset_0_-2px_0_var(--accent)]') : ''}`}>
              <span className="flex h-6 w-4 shrink-0 cursor-grab items-center justify-center text-[var(--text-faint)] opacity-0 group-hover:opacity-100" aria-hidden><GripVertical size={12} /></span>
              <button type="button" onClick={() => { onPick(l.loc); setOpen(false); }} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                <span className="shrink-0 text-[var(--text-muted)]">{LAYER_ICON[l.kind]}</span>
                <span className="truncate">{l.name}</span>
              </button>
            </div>
          ))}
        </div>
      </Popover>
      <button type="button" className={icon} disabled={disabled || !canUndo} onClick={onUndo} title={t('plugin.cut.covers.undo')} aria-label={t('plugin.cut.covers.undo')}><Undo2 size={15} /></button>
      <button type="button" className={icon} disabled={disabled || !canRedo} onClick={onRedo} title={t('plugin.cut.covers.redo')} aria-label={t('plugin.cut.covers.redo')}><Redo2 size={15} /></button>
      <span data-cover-said="" className="ml-auto truncate pl-3 tabular-nums text-[var(--text-muted)]">{said}</span>
    </div>
  );
}

/** Where a drag on the strip is: the moment (seconds), and the strip's own picture nearest it (there already). */
export type CoverScrub = { seconds: number; picture: string | null };

/** How tall the strip is, and how wide one of its pictures is drawn as it is first laid out. */
const STRIP_H = 52;
const SLOT = Math.round((STRIP_H * 16) / 9);

/**
 * The film as a strip of its moments, a white frame on the one the cover's picture is of (as CapCut's and 剪映's), the
 * start of each shot a tick under it. Its pictures are of the film's own clips (`sampleOf`, the edit's thumbnails'
 * source), as many as fit when it is first laid out and the same ones after, whatever its width. The frame is dragged
 * along it, or the strip pressed anywhere: the cover shows the film there as it goes (`onScrub`; null once let go), and
 * the moment let go at is taken (`onMoment`). The pointer coming over it (or the keyboard into it) says a drag may come
 * (`onWake`). ← → move it a frame once it has the keyboard, Shift a second.
 */
export function CoverStrip({ lengthMs, frameAt, shots, sampleOf, disabled, onScrub, onMoment, onWake }: {
  lengthMs: number;
  /** the moment the cover's picture is of (seconds), or being taken; null: not one of the film's */
  frameAt: number | null;
  /** where the film's shots start (ms) */
  shots: readonly number[];
  sampleOf: (ms: number) => string | null;
  disabled: boolean;
  onScrub: (at: CoverScrub | null) => void;
  onMoment: (seconds: number) => void;
  onWake?: () => void;
}) {
  const t = useT();
  const strip = React.useRef<HTMLDivElement>(null);
  const [count, setCount] = React.useState(0);
  React.useEffect(() => {
    const el = strip.current;
    if (!el) return undefined;
    const measure = () => { if (el.clientWidth > 0) setCount((had) => had || Math.max(6, Math.min(32, Math.round(el.clientWidth / SLOT)))); };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const length = lengthMs / 1000;
  const samples = React.useMemo(() => (count > 0 && lengthMs > 0
    ? Array.from({ length: count }, (_, i) => sampleOf(((i + 0.5) / count) * lengthMs)) : []), [count, lengthMs, sampleOf]);
  const [drag, setDrag] = React.useState<number | null>(null);
  /* pressed and moving (a ref: the move right after the press comes before the state is drawn) */
  const dragging = React.useRef(false);
  const [hover, setHover] = React.useState<number | null>(null);
  const nearOf = (seconds: number) => (samples.length ? samples[Math.max(0, Math.min(samples.length - 1, Math.floor((seconds / length) * samples.length)))] ?? null : null);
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
    frame.current = requestAnimationFrame(() => onScrub({ seconds, picture: nearOf(seconds) }));
  };
  const end = (seconds: number | null) => {
    dragging.current = false;
    cancelAnimationFrame(frame.current);
    setDrag(null);
    if (seconds != null) onMoment(seconds);
    onScrub(null);
  };
  const shown = drag ?? frameAt;
  const handleW = Math.min(SLOT, Math.max(24, strip.current?.clientWidth ?? SLOT));
  const live = !disabled && length > 0;
  return (
    <div ref={strip} role="slider" tabIndex={live ? 0 : -1} aria-label={t('plugin.cut.covers.strip')} aria-valuemin={0} aria-valuemax={length} aria-valuenow={shown ?? 0}
      aria-valuetext={shown != null ? clock(shown, true) : undefined} aria-disabled={!live} data-cover-strip=""
      className={`relative touch-none select-none overflow-visible rounded-lg bg-[var(--bg-field)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${live ? 'cursor-grab active:cursor-grabbing' : 'opacity-60'}`}
      style={{ height: STRIP_H }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !live) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        scrubTo(at(e.clientX));
      }}
      onPointerEnter={live ? onWake : undefined} onFocus={live ? onWake : undefined}
      onPointerMove={(e) => { if (!live) return; if (dragging.current) scrubTo(at(e.clientX)); else setHover(at(e.clientX)); }}
      onPointerUp={(e) => { if (dragging.current) end(at(e.clientX)); }}
      onPointerCancel={() => { if (dragging.current) end(null); }}
      onPointerLeave={() => setHover(null)}
      onKeyDown={(e) => {
        if (!live || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault();
        e.stopPropagation();
        const step = (e.shiftKey ? 1 : 1 / 25) * (e.key === 'ArrowLeft' ? -1 : 1);
        onMoment(Math.max(0, Math.min(length, (frameAt ?? 0) + step)));
      }}>
      <div className="absolute inset-0 flex overflow-hidden rounded-lg">
        {samples.map((src, i) => (src
          ? <img key={i} src={src} alt="" draggable={false} className="pointer-events-none h-full min-w-0 flex-1 bg-black/40 object-cover" />
          : <span key={i} className="h-full min-w-0 flex-1 bg-black/30" />))}
      </div>
      {/* where each shot starts */}
      {length > 0 ? shots.filter((ms) => ms > 40 && ms < lengthMs - 40).map((ms) => (
        <span key={ms} aria-hidden className="pointer-events-none absolute bottom-0 h-[7px] w-px bg-white/85 shadow-[0_0_0_0.5px_rgba(0,0,0,.4)]" style={{ left: `${(ms / lengthMs) * 100}%` }} />
      )) : null}
      {hover != null && drag == null && live ? (
        <span className="pointer-events-none absolute inset-y-0 w-px bg-white/70" style={{ left: `${(hover / length) * 100}%` }}>
          <span className="absolute -top-6 left-1/2 -translate-x-1/2 rounded bg-black/80 px-1.5 py-0.5 text-[10.5px] tabular-nums text-white">{clock(hover)}</span>
        </span>
      ) : null}
      {shown != null && length > 0 ? (
        <span data-cover-taken="" className="pointer-events-none absolute -inset-y-[3px] rounded-[7px] border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,.55),0_4px_14px_rgba(0,0,0,.45)]"
          style={{ width: handleW, left: `clamp(0px, calc(${(Math.min(shown, length) / length) * 100}% - ${handleW / 2}px), calc(100% - ${handleW}px))` }} />
      ) : null}
    </div>
  );
}

/** One way to a cover's picture beside the strip: as tall as it, its mark over its name. */
function SourceButton({ icon, label, disabled, on = false, onClick, data }: { icon: React.ReactNode; label: string; disabled: boolean; on?: boolean; onClick?: () => void; data: string }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} data-cover-source={data} aria-pressed={on || undefined}
      className={`flex h-[52px] w-[64px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg text-[11px] transition disabled:opacity-45 ${on ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'bg-[var(--bg-field)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
      {icon}<span className="leading-none">{label}</span>
    </button>
  );
}

/**
 * The one row a cover's picture is changed in, under the cover: the film's strip, then a picture of this computer, a
 * color or a gradient (a small card of them), and one made with AI.
 */
export function CoverPictureRow({ strip, disabled, colorNow, onLocal, onColor, onAi }: {
  strip: React.ReactNode;
  disabled: boolean;
  /** the color the cover's picture is, when it is one */
  colorNow: string | null;
  onLocal: (file: File) => void;
  onColor: (css: string) => void;
  onAi: () => void;
}) {
  const t = useT();
  const input = React.useRef<HTMLInputElement>(null);
  const [colors, setColors] = React.useState(false);
  return (
    <div data-cover-picture-row="" className="flex shrink-0 items-stretch gap-2 px-6 pb-5 pt-1">
      <div className="min-w-0 flex-1">{strip}</div>
      <SourceButton data="local" icon={<ImagePlus size={16} />} label={t('plugin.cut.covers.line_local')} disabled={disabled} onClick={() => input.current?.click()} />
      <Popover open={colors && !disabled} onOpenChange={(v) => setColors(v && !disabled)} placement="top" align="end" layer={10070}
        trigger={<SourceButton data="color" icon={<Palette size={16} />} label={t('plugin.cut.covers.line_color')} disabled={disabled} on={colors} />}>
        <div data-cover-colors="" className="grid w-[212px] grid-cols-5 gap-1.5 rounded-[10px] p-2.5" style={POPOVER_CHROME}>
          {COVER_COLORS.map((css) => (
            <button key={css} type="button" data-cover-color={css} title={css} aria-pressed={colorNow === css}
              onClick={() => { setColors(false); onColor(css); }}
              className={`aspect-square rounded-md transition ${colorNow === css ? 'ring-2 ring-[var(--accent)]' : 'ring-1 ring-[var(--border)] hover:ring-[var(--text-faint)]'}`} style={{ background: css }} />
          ))}
        </div>
      </Popover>
      <SourceButton data="ai" icon={<Sparkles size={16} />} label={t('plugin.cut.covers.line_ai')} disabled={disabled} onClick={onAi} />
      <input ref={input} type="file" accept="image/*" hidden
        onChange={(e) => { const f = [...(e.target.files ?? [])].find((x) => x.type.startsWith('image/')); e.target.value = ''; if (f) onLocal(f); }} />
    </div>
  );
}

/** A small menu off a button (the size's ⋯): where it opens, and what it offers. */
export function MenuAt({ at, items, onClose }: { at: { x: number; y: number } | null; items: () => ContextMenuEntry[]; onClose: () => void }) {
  return at ? <ContextMenu x={at.x} y={at.y} items={items()} onClose={onClose} /> : null;
}

/**
 * Over a cover's picture: where the platforms' own buttons and words cover a cover of its shape (lib/covers safeAreas),
 * shaded with a dashed edge, and the part a profile's grid shows, outlined. Drawn only; nothing of it is in the cover.
 */
export function CoverSafeArea({ stage, labels = true }: { stage: { w: number; h: number }; labels?: boolean }) {
  const t = useT();
  const { covered, crop } = safeAreas(shapeOf(stage).id);
  const pct = (n: number) => `${n * 100}%`;
  return (
    <div data-cover-safe="" className="pointer-events-none absolute inset-0 z-[5] overflow-hidden">
      {covered.map((r) => (
        <div key={r.label} className="absolute flex items-start justify-start border border-dashed border-[#ffd60a] bg-[rgba(255,214,10,.10)]"
          style={{ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) }}>
          {labels ? <span className="m-1 rounded-[3px] bg-black/70 px-1 py-px text-[10px] leading-tight text-[#ffd60a]">{t(`plugin.cut.covers.safe_${r.label}`)}</span> : null}
        </div>
      ))}
      {crop ? (
        <div className="absolute border-2 border-dashed border-[#ffd60a]" style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h) }}>
          {labels ? <span className="absolute left-1 top-1 rounded-[3px] bg-black/70 px-1 py-px text-[10px] leading-tight text-[#ffd60a]">{t('plugin.cut.covers.safe_grid')}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
