/**
 * A cover's size, by its pixels (lib/covers COVER_SIZES): over the cover the film's covers, each by its size, and "+"
 * adding one (an offered size or one of the person's own); on the right, the open cover's size changed the same ways.
 * River, 2026-12-09: "more resolutions, and a resolution of one's own; a resolution, not a ratio".
 */
import React from 'react';
import { ArrowLeftRight, Check, ChevronsUpDown, Plus, Star, Trash2 } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { ContextMenu, Popover, Tooltip } from 'openfilm/studio/ui';
import { COVER_SIZES, coverRatio, coverSizeFits, coverSizeOf, coverSizeText, type CoverInfo, type CoverSize } from '@openfilm/film/page';
import { Segmented } from '../Segmented';

type Size = { w: number; h: number };
const same = (a: Size, b: Size) => a.w === b.w && a.h === b.h;
/** A size as the design names it while one is being made. */
export const sizeKey = (size: Size) => `${size.w}x${size.h}`;

/** A size drawn as a small outline, its shape at a glance. */
export function SizeMark({ size, box = 14 }: { size: Size; box?: number }) {
  const k = box / Math.max(size.w, size.h);
  return (
    <span className="flex shrink-0 items-center justify-center" style={{ width: box, height: box }} aria-hidden>
      <span className="block rounded-[2px] border-[1.5px] border-current" style={{ width: Math.max(4, Math.round(size.w * k)), height: Math.max(4, Math.round(size.h * k)) }} />
    </span>
  );
}

/** What a size is for, in words: an offered one's platforms, else its ratio. */
export function useSizeHint() {
  const t = useT();
  return (size: Size) => {
    const offered = coverSizeOf(size);
    return offered ? t(`plugin.cut.covers.size_${offered.hint}`) : `${coverRatio(size)} · ${t('plugin.cut.covers.size_custom')}`;
  };
}

/** A whole number typed in a field, kept as typed until it is left. */
function SideField({ label, value, onValue, onEnter }: { label: string; value: string; onValue: (v: string) => void; onEnter?: () => void }) {
  return (
    <label className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-[7px] bg-[var(--bg-field)] px-2 shadow-[inset_0_0_0_0.5px_var(--border)] focus-within:shadow-[inset_0_0_0_0.5px_var(--accent),0_0_0_3px_color-mix(in_srgb,var(--accent)_32%,transparent)] dark:bg-[rgba(0,0,0,0.22)] dark:shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.15)]">
      <span className="shrink-0 text-[11.5px] text-[var(--text-faint)]">{label}</span>
      <input value={value} inputMode="numeric" aria-label={label} onChange={(e) => onValue(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter?.(); } }}
        className="h-full min-w-0 flex-1 bg-transparent text-right text-[12.5px] tabular-nums text-[var(--text)] outline-none" />
    </label>
  );
}

/**
 * A size of one's own: its width and height (swapped with one press), and what is done with it (`go`: added, or the
 * cover made that size). Said when it cannot be one.
 */
export function CustomSize({ start, go, onGo, taken, changes = false }: {
  start: Size; go: string; onGo: (size: Size) => void; taken?: (size: Size) => boolean;
  /** it changes a size: the size it starts from is not sent */
  changes?: boolean;
}) {
  const t = useT();
  const [w, setW] = React.useState(String(start.w));
  const [h, setH] = React.useState(String(start.h));
  React.useEffect(() => { setW(String(start.w)); setH(String(start.h)); }, [start.w, start.h]);
  const size = { w: Number(w), h: Number(h) };
  const fits = coverSizeFits(size);
  const there = fits && (taken?.(size) ?? false);
  const unchanged = changes && same(size, start);
  const send = () => { if (fits && !there && !unchanged) onGo(size); };
  return (
    <div className="flex flex-col gap-1.5" data-cover-custom-size="">
      <div className="flex items-center gap-1.5">
        <SideField label={t('plugin.cut.covers.sizeWidth')} value={w} onValue={setW} onEnter={send} />
        <Tooltip label={t('plugin.cut.covers.sizeSwap')} side="top">
          <button type="button" aria-label={t('plugin.cut.covers.sizeSwap')} onClick={() => { setW(h); setH(w); }}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <ArrowLeftRight size={13} />
          </button>
        </Tooltip>
        <SideField label={t('plugin.cut.covers.sizeHeight')} value={h} onValue={setH} onEnter={send} />
      </div>
      <div className="flex min-h-7 items-center gap-2">
        {/* the range said only when what is typed is past it (River, 2026-12-09: "the note under the resolution is surplus too, take it out") */}
        <span className="min-w-0 flex-1 text-[11px] leading-snug text-[var(--err,#e5484d)]">
          {fits || !w || !h ? null : t('plugin.cut.covers.sizeRange')}
        </span>
        <button type="button" disabled={!fits || there || unchanged} onClick={send} data-cover-custom-go=""
          className="flex h-7 shrink-0 items-center rounded-full bg-[var(--primary)] px-3.5 text-[12px] font-medium text-[var(--on-primary)] transition-opacity hover:opacity-90 disabled:opacity-35">
          {there ? t('plugin.cut.covers.sizeTaken') : go}
        </button>
      </div>
    </div>
  );
}

/** The offered sizes, by shape, each its pixels, ratio and what it is for; one already there or the one now marked. */
export function SizeList({ now, taken, onPick }: { now?: Size | null; taken?: (size: Size) => boolean; onPick: (size: CoverSize) => void }) {
  const t = useT();
  const groups: { name: string; sizes: CoverSize[] }[] = [
    { name: t('plugin.cut.covers.sizeLandscape'), sizes: COVER_SIZES.filter((s) => s.w > s.h) },
    { name: t('plugin.cut.covers.sizePortrait'), sizes: COVER_SIZES.filter((s) => s.h > s.w) },
    { name: t('plugin.cut.covers.sizeSquareGroup'), sizes: COVER_SIZES.filter((s) => s.w === s.h) },
  ];
  return (
    <>
      {groups.map((g) => (
        <React.Fragment key={g.name}>
          <div className="of-menu-header">{g.name}</div>
          {g.sizes.map((s) => {
            const on = now != null && same(now, s);
            const there = !on && (taken?.(s) ?? false);
            return (
              <button key={sizeKey(s)} type="button" role="menuitem" className="of-menu-item" disabled={there} data-cover-size={sizeKey(s)}
                onClick={() => onPick(s)}>
                <SizeMark size={s} />
                <span className="w-[92px] shrink-0 tabular-nums">{coverSizeText(s)}</span>
                <span className="w-9 shrink-0 text-[11.5px] tabular-nums text-[var(--text-faint)]">{coverRatio(s)}</span>
                <span className="min-w-0 flex-1 truncate pl-1 text-[11.5px] text-[var(--text-faint)]">{there ? t('plugin.cut.covers.sizeTaken') : t(`plugin.cut.covers.size_${s.hint}`)}</span>
                <span className="flex w-4 shrink-0 justify-end">{on ? <Check size={13} className="text-[var(--accent)]" /> : null}</span>
              </button>
            );
          })}
        </React.Fragment>
      ))}
    </>
  );
}

/**
 * Over the cover, at its left (where the export center has its timelines): the film's covers, each by its size (its
 * outline and pixels, the main one starred), "+" adding a size (a copy of the cover open, laid out again in it), one
 * taken away from its menu (a right click) while there are others.
 */
export function CoverSizes({ covers, main, current, making, disabled, quiet = false, onOpen, onMake, onRemove }: {
  covers: readonly CoverInfo[];
  main: string | null;
  /** the cover open (its folder) */
  current: string | null;
  /** the size a cover is being made in (sizeKey) */
  making: string | null;
  disabled: boolean;
  /** drawn as the design will be once it is there (its first moments, under it): the size being made as if open */
  quiet?: boolean;
  onOpen: (cover: CoverInfo) => void;
  onMake: (size: Size) => void;
  onRemove: (cover: CoverInfo) => void;
}) {
  const t = useT();
  const hint = useSizeHint();
  const [adding, setAdding] = React.useState(false);
  const [menu, setMenu] = React.useState<{ x: number; y: number; cover: CoverInfo } | null>(null);
  const pendingSize = making && !covers.some((c) => sizeKey(c.stage) === making) ? (() => { const [w, h] = making.split('x').map(Number); return { w: w!, h: h! }; })() : null;
  const taken = (size: Size) => covers.some((c) => same(c.stage, size));
  const open = covers.find((c) => c.folder === current);
  return (
    <div className="flex min-w-0 items-center gap-1.5" data-cover-sizes="">
      <Segmented<string> fit label={t('plugin.cut.covers.sizes')} disabled={disabled && !quiet}
        value={quiet && pendingSize ? '' : current}
        options={[
          ...covers.map((cover) => ({
            value: cover.folder, label: coverSizeText(cover.stage), icon: <SizeMark size={cover.stage} box={12} />,
            after: cover.folder === main ? <Star size={9} aria-hidden data-cover-main="" className="fill-[var(--accent)] text-[var(--accent)]" /> : undefined,
            title: `${coverSizeText(cover.stage)} · ${hint(cover.stage)}${cover.folder === main ? ` · ${t('plugin.cut.covers.mainCover')}` : ''}`,
            data: { 'data-cover-tab': cover.folder, 'data-cover-size-tab': sizeKey(cover.stage) },
          })),
          ...(pendingSize ? [{ value: '', label: coverSizeText(pendingSize), disabled: !quiet,
            icon: quiet ? <SizeMark size={pendingSize} box={12} /> : <span className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-current border-t-transparent" />,
            data: { 'data-cover-making': making! } }] : []),
        ]}
        onChange={(folder) => { const cover = covers.find((c) => c.folder === folder); if (cover) onOpen(cover); }}
        onContextMenu={(folder, e) => { e.preventDefault(); const cover = covers.find((c) => c.folder === folder); if (cover && covers.length > 1 && !disabled) setMenu({ x: e.clientX, y: e.clientY, cover }); }} />
      <Popover open={adding} onOpenChange={setAdding} placement="bottom" align="start" layer={10070}
        trigger={(
          <Tooltip label={adding ? undefined : t('plugin.cut.covers.addSize')} side="bottom">
            <button type="button" aria-label={t('plugin.cut.covers.addSize')} aria-haspopup="menu" aria-expanded={adding} disabled={!quiet && (disabled || making != null)} data-cover-add-size=""
              onClick={() => setAdding(!adding)}
              className={`flex h-[26px] w-[26px] items-center justify-center rounded-[7px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40 ${adding ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : ''}`}>
              <Plus size={15} />
            </button>
          </Tooltip>
        )}>
        <div role="menu" aria-label={t('plugin.cut.covers.addSize')} className="of-menu w-[340px]">
          <SizeList taken={taken} onPick={(s) => { setAdding(false); onMake(s); }} />
          <div className="of-menu-header">{t('plugin.cut.covers.size_custom')}</div>
          <div className="px-2.5 pb-2 pt-0.5">
            <CustomSize start={open?.stage ?? { w: 1920, h: 1080 }} go={t('plugin.cut.covers.sizeAdd')} taken={taken} onGo={(s) => { setAdding(false); onMake(s); }} />
          </div>
        </div>
      </Popover>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}
          items={[{ id: 'remove', label: t('plugin.cut.covers.removeSize'), icon: <Trash2 size={14} />, danger: true, onSelect: () => onRemove(menu.cover) }]} />
      ) : null}
    </div>
  );
}

/**
 * The open cover's size, on the right: what it is (its pixels and what it is for, a menu of the offered sizes) and its
 * width and height typed. Changed, what is on it is laid out again in it (an edit, undone as one). Its button is drawn
 * as the export's Resolution is (MenuSelect's `field`): a raised quiet fill, the pixels centred in its left half and what
 * they are for in its right, the up-and-down mark (River, 2026-12-09: "style the cover's resolution button after the export's, that one looks better").
 */
export function CoverSizeField({ size, taken, disabled, onSize }: { size: Size; taken?: (size: Size) => boolean; disabled?: boolean; onSize: (size: Size) => void }) {
  const t = useT();
  const hint = useSizeHint();
  const [open, setOpen] = React.useState(false);
  return (
    <div className="flex flex-col gap-2" data-cover-size-field="">
      <Popover block open={open} onOpenChange={setOpen} placement="bottom" align="start" layer={10070}
        trigger={(
          <button type="button" disabled={disabled} onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} data-cover-size-menu=""
            className={`relative flex h-7 w-full min-w-0 items-center rounded-[7px] bg-[var(--bg-field)] px-6 text-[13px] text-[var(--text)] shadow-[0_0_0_0.5px_rgba(0,0,0,0.1),0_1px_1.5px_rgba(0,0,0,0.06)] outline-none transition-colors hover:bg-[var(--bg-pressed)] focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--accent)_45%,transparent)] disabled:opacity-50 dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.09),0_0_0_0.5px_rgba(0,0,0,0.5),0_1px_1.5px_rgba(0,0,0,0.3)] ${open ? 'ring-2 ring-[color-mix(in_srgb,var(--accent)_45%,transparent)]' : ''}`}>
            {/* two halves, each centred in its own; what is said of it wraps out of sight when the two do not fit */}
            <span className="flex h-full min-w-0 flex-1 flex-wrap content-start gap-x-1 overflow-hidden leading-7">
              <span className="min-w-max flex-[1_0_0] whitespace-nowrap text-center tabular-nums">{coverSizeText(size)}</span>
              <span className="min-w-max flex-[1_0_0] whitespace-nowrap text-center text-[12px] tabular-nums text-[var(--text-muted)]">{hint(size)}</span>
            </span>
            <ChevronsUpDown size={12} aria-hidden className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-faint)]" />
          </button>
        )}>
        <div role="menu" aria-label={t('plugin.cut.covers.sizeSection')} className="of-menu w-[340px]">
          <SizeList now={size} taken={taken} onPick={(s) => { setOpen(false); if (!same(s, size)) onSize(s); }} />
        </div>
      </Popover>
      <CustomSize start={size} go={t('plugin.cut.covers.sizeApply')} taken={taken} changes onGo={onSize} />
    </div>
  );
}
