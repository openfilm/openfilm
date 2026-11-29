/**
 * The cover design's own parts around the picture (lib/covers): the tile beside the edit's main track that opens it,
 * its top bar (its name; the film's covers by shape, each made only when its "+" is pressed, the main one marked; the
 * platforms' preview), its foot (Cancel, Set as cover), the layers off a button under the cover, the few things done
 * to what is picked over it, and the places a platform's buttons cover a cover.
 */
import React from 'react';
import {
  ArrowDown, ArrowUp, Copy, Crop, GripVertical, Image as ImageIcon, Layers, PenLine, Plus, Redo2, Scissors, Smartphone, Sticker, Trash2, Type, Undo2, X,
} from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { ContextMenu, Popover, POPOVER_CHROME, type ContextMenuEntry } from 'openfilm/studio/ui';
import { COVER_SHAPES, coverThumb, safeAreas, shapeOf, type CoverInfo, type CoverShape } from '@openfilm/film/page';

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

/** The shapes in the order the top bar has them: the film's own first, then the wide one, the feed's 3:4, the tall one, the square. */
const ORDER: readonly CoverShape['id'][] = ['landscape', 'portrait', 'vertical', 'square'];
export function shapesFor(film: CoverShape['id']): CoverShape[] {
  return [film, ...ORDER.filter((id) => id !== film)].map((id) => COVER_SHAPES.find((s) => s.id === id)!);
}

/**
 * The cover design's top bar: its name; the film's covers, one tab a shape (its cover drawn small and its ratio; the
 * main one marked; "+" on a shape with none, which makes one when pressed, a copy of the cover open laid out again;
 * × on one, while there are others, takes it away once the design is set); the platforms' preview.
 */
export function CoverTopBar({ projectId, filmShape, covers, main, current, making, disabled, platform, onPlatform, onOpen, onMake, onRemove }: {
  projectId: string;
  filmShape: CoverShape['id'];
  covers: readonly CoverInfo[];
  main: string | null;
  /** the cover open (its folder) */
  current: string | null;
  /** the shape a cover is being made in */
  making: CoverShape['id'] | null;
  disabled: boolean;
  platform: boolean;
  onPlatform: (on: boolean) => void;
  onOpen: (cover: CoverInfo) => void;
  onMake: (shape: CoverShape) => void;
  onRemove: (cover: CoverInfo) => void;
}) {
  const t = useT();
  return (
    <div data-cover-topbar="" className="@container relative flex h-[58px] shrink-0 items-center gap-3 border-b border-[var(--border)] pl-5 pr-14">
      <span className="shrink-0 text-[15px] font-semibold tracking-[-.01em] text-[var(--text)]">{t('plugin.cut.covers.designTitle')}</span>
      <div role="tablist" aria-label={t('plugin.cut.covers.sizes')} data-cover-sizes=""
        className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-[11px] bg-[var(--bg-field)] p-1 ring-1 ring-[var(--border)]">
        {shapesFor(filmShape).map((shape) => {
          const cover = covers.find((c) => shapeOf(c.stage).id === shape.id) ?? null;
          const on = cover != null && cover.folder === current;
          const k = 26 / Math.max(shape.w, shape.h);
          const box = { width: Math.max(10, Math.round(shape.w * k)), height: Math.max(10, Math.round(shape.h * k)) };
          const name = `${shape.ratio} ${t(`plugin.cut.covers.shape_${shape.id}`)}`;
          return (
            <div key={shape.id} role="tab" aria-selected={on} data-cover-shape={shape.id} data-cover-tab={cover?.folder} className="group relative">
              <button type="button" disabled={disabled || (!cover && making != null)}
                onClick={() => { if (cover) { if (!on) onOpen(cover); } else onMake(shape); }}
                title={cover ? `${name} · ${t(`plugin.cut.covers.where_${shape.id}`)}` : `${t('plugin.cut.covers.makeSize')} ${name} · ${t(`plugin.cut.covers.where_${shape.id}`)}`}
                className={`flex h-[38px] items-center gap-2 rounded-[8px] pl-1.5 pr-3 text-[12.5px] transition disabled:opacity-50 ${on
                  ? 'bg-[var(--bg-raised)] font-medium text-[var(--text)] shadow-[0_1px_3px_rgb(0_0_0/.25),0_0_0_1px_var(--border-strong)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
                <span className="flex h-[28px] w-[30px] shrink-0 items-center justify-center">
                  {cover ? (
                    <img src={coverThumb(projectId, cover, 120)} alt="" draggable={false} className="rounded-[3px] bg-black object-cover ring-1 ring-white/10" style={box} />
                  ) : (
                    <span className="flex items-center justify-center rounded-[3px] border border-dashed border-current opacity-80" style={box}>
                      {making === shape.id ? <span className="h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent" /> : <Plus size={10} strokeWidth={2.4} />}
                    </span>
                  )}
                </span>
                <span className="tabular-nums">{shape.ratio}</span>
                <span className="hidden @[980px]:inline">{t(`plugin.cut.covers.shape_${shape.id}`)}</span>
                {cover && cover.folder === main ? <span data-cover-main="" className="ml-0.5 rounded-[4px] bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] px-1 text-[10px] font-semibold leading-[16px] text-[var(--accent)]">{t('plugin.cut.covers.mainBadge')}</span> : null}
              </button>
              {cover && covers.length > 1 && !disabled ? (
                <button type="button" aria-label={`${t('plugin.cut.covers.removeSize')} ${name}`} title={t('plugin.cut.covers.removeSize')} data-cover-size-remove=""
                  onClick={() => onRemove(cover)}
                  className="absolute -right-1 -top-1 hidden h-[16px] w-[16px] items-center justify-center rounded-full bg-[var(--bg-raised)] text-[var(--text-muted)] shadow ring-1 ring-[var(--border-strong)] transition hover:bg-[var(--err,#e5484d)] hover:text-white group-hover:flex">
                  <X size={9} strokeWidth={3} />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      <span className="flex-1" />
      <button type="button" aria-pressed={platform} data-cover-platform="" disabled={disabled} onClick={() => onPlatform(!platform)}
        className={`flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] px-3 text-[12.5px] transition disabled:opacity-40 ${platform ? 'bg-[var(--accent)] font-medium text-black' : 'text-[var(--text-muted)] ring-1 ring-[var(--border)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
        <Smartphone size={14} />{t('plugin.cut.covers.platform')}
      </button>
    </div>
  );
}

/** The design's foot: Cancel, Set as cover. */
export function CoverFooter({ busy, ready, onCancel, onDone }: { busy: boolean; ready: boolean; onCancel: () => void; onDone: () => void }) {
  const t = useT();
  return (
    <div data-cover-footer="" className="flex h-[58px] shrink-0 items-center justify-end gap-2.5 border-t border-[var(--border)] px-5">
      <button type="button" data-cover-cancel="" onClick={onCancel} disabled={busy}
        className="h-9 rounded-[9px] bg-[var(--bg-field)] px-5 text-[13px] text-[var(--text)] ring-1 ring-[var(--border)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50">{t('plugin.cut.covers.cancel')}</button>
      <button type="button" data-cover-done="" onClick={onDone} disabled={busy || !ready}
        className="h-9 rounded-[9px] bg-[var(--accent)] px-5 text-[13px] font-semibold text-black shadow-[0_2px_10px_color-mix(in_srgb,var(--accent)_35%,transparent)] transition hover:brightness-110 disabled:opacity-50">{t('plugin.cut.covers.setAsCover')}</button>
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

export const LAYER_ICON: Record<CoverLayer['kind'], React.ReactNode> = {
  look: <Type size={13} />, words: <Type size={13} />, picture: <ImageIcon size={13} />, subject: <Scissors size={13} />, sticker: <Sticker size={13} />, other: <ImageIcon size={13} />,
};

/** The cover's layers, top first: a row picks its layer, dragged it goes up or down (the list off its button, or in a column). */
export function CoverLayerList({ layers, picked, onPick, onMove }: {
  layers: readonly CoverLayer[]; picked: string | null; onPick: (loc: string) => void; onMove: (from: number, to: number) => void;
}) {
  const t = useT();
  const [dragged, setDragged] = React.useState<number | null>(null);
  const [over, setOver] = React.useState<number | null>(null);
  return (
    <div role="list" aria-label={t('plugin.cut.covers.layers')} data-cover-layer-list="" className="flex flex-col gap-0.5">
      {layers.map((l, i) => (
        <div key={l.loc} role="listitem" data-cover-layer={l.kind} draggable
          onDragStart={(e) => { setDragged(i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', l.loc); }}
          onDragOver={(e) => { if (dragged == null) return; e.preventDefault(); setOver(i); }}
          onDragLeave={() => setOver((o) => (o === i ? null : o))}
          onDrop={(e) => { e.preventDefault(); if (dragged != null && dragged !== i) onMove(dragged, i); setDragged(null); setOver(null); }}
          onDragEnd={() => { setDragged(null); setOver(null); }}
          className={`group flex h-9 items-center gap-2 rounded-[8px] pl-1 pr-2 text-[12.5px] transition ${picked === l.loc ? 'bg-[var(--bg-selected)] text-[var(--text)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--accent)_55%,transparent)]' : 'text-[var(--text)] hover:bg-[var(--bg-hover)]'} ${dragged === i ? 'opacity-40' : ''} ${over === i && dragged != null && dragged !== i ? (dragged > i ? 'shadow-[inset_0_2px_0_var(--accent)]' : 'shadow-[inset_0_-2px_0_var(--accent)]') : ''}`}>
          <span className="flex h-6 w-4 shrink-0 cursor-grab items-center justify-center text-[var(--text-faint)] opacity-0 group-hover:opacity-100" aria-hidden><GripVertical size={12} /></span>
          <button type="button" onClick={() => onPick(l.loc)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-[var(--bg-field)] text-[var(--text-muted)]">{LAYER_ICON[l.kind]}</span>
            <span className="truncate">{l.name}</span>
          </button>
        </div>
      ))}
    </div>
  );
}

/** Under the cover, at its left: the layers (a list off a button), undo and redo. */
export function CoverCanvasTools({ layers, picked, canUndo, canRedo, disabled, onUndo, onRedo, onPick, onMove }: {
  layers: readonly CoverLayer[]; picked: string | null; canUndo: boolean; canRedo: boolean; disabled: boolean;
  onUndo: () => void; onRedo: () => void; onPick: (loc: string) => void; onMove: (from: number, to: number) => void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const icon = 'flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-35';
  return (
    <div data-cover-canvas-tools="" className="flex items-center gap-0.5 rounded-[11px] bg-[var(--bg-raised)] p-1 shadow-[0_6px_20px_rgb(0_0_0/.35),0_0_0_1px_var(--border)]">
      <Popover open={open && !disabled} onOpenChange={(v) => setOpen(v && !disabled)} placement="top" layer={10070}
        trigger={(
          <button type="button" data-cover-layers="" disabled={disabled} aria-expanded={open}
            className={`flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] transition disabled:opacity-40 ${open ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
            <Layers size={15} />{t('plugin.cut.covers.layers')}<span className="tabular-nums text-[var(--text-faint)]">{layers.length}</span>
          </button>
        )}>
        <div className="w-[260px] rounded-[12px] p-1.5" style={POPOVER_CHROME}>
          <CoverLayerList layers={layers} picked={picked} onPick={(loc) => { onPick(loc); setOpen(false); }} onMove={onMove} />
        </div>
      </Popover>
      <span className="mx-0.5 h-5 w-px bg-[var(--border)]" aria-hidden />
      <button type="button" className={icon} disabled={disabled || !canUndo} onClick={onUndo} title={t('plugin.cut.covers.undo')} aria-label={t('plugin.cut.covers.undo')}><Undo2 size={15} /></button>
      <button type="button" className={icon} disabled={disabled || !canRedo} onClick={onRedo} title={t('plugin.cut.covers.redo')} aria-label={t('plugin.cut.covers.redo')}><Redo2 size={15} /></button>
    </div>
  );
}

/** Over the cover, what is done to what is picked there: crop a picture, a layer up or down, a copy, taken away. */
export function CoverActionBar({ crop, canUp, canDown, canCopy, onCrop, onUp, onDown, onCopy, onRemove }: {
  crop: boolean; canUp: boolean; canDown: boolean; canCopy: boolean;
  onCrop: () => void; onUp: () => void; onDown: () => void; onCopy: () => void; onRemove: () => void;
}) {
  const t = useT();
  const item = (label: string, icon: React.ReactNode, onClick: () => void, enabled = true, data = '') => (
    <button type="button" disabled={!enabled} onClick={onClick} title={label} aria-label={label} data-cover-action={data}
      className="flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-[12px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-35">
      {icon}
    </button>
  );
  return (
    <div data-cover-action-bar="" className="flex items-center gap-0.5 rounded-[11px] bg-[var(--bg-raised)] p-1 shadow-[0_8px_24px_rgb(0_0_0/.4),0_0_0_1px_var(--border)]">
      {crop ? (
        <button type="button" onClick={onCrop} data-cover-action="crop"
          className="flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
          <Crop size={14} />{t('plugin.cut.covers.crop')}
        </button>
      ) : null}
      {crop ? <span className="mx-0.5 h-5 w-px bg-[var(--border)]" aria-hidden /> : null}
      {item(t('plugin.cut.covers.layerUp'), <ArrowUp size={14} />, onUp, canUp, 'up')}
      {item(t('plugin.cut.covers.layerDown'), <ArrowDown size={14} />, onDown, canDown, 'down')}
      {item(t('plugin.cut.covers.duplicate'), <Copy size={14} />, onCopy, canCopy, 'copy')}
      <span className="mx-0.5 h-5 w-px bg-[var(--border)]" aria-hidden />
      <button type="button" onClick={onRemove} title={t('plugin.cut.covers.removeLayer')} aria-label={t('plugin.cut.covers.removeLayer')} data-cover-action="remove"
        className="flex h-8 items-center rounded-[8px] px-2 text-[var(--text)] transition hover:bg-[color-mix(in_srgb,var(--err,#e5484d)_18%,transparent)] hover:text-[var(--err,#e5484d)]">
        <Trash2 size={14} />
      </button>
    </div>
  );
}

/** A small menu off a button: where it opens, and what it offers. */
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
