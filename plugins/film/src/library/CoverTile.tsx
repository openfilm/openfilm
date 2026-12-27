/**
 * The film's cover at the head of its pictures (Cut's main track, Screening's strip): its picture, or a dashed box with
 * a pen and "Cover" while it has none. A click opens the cover design; its menu opens it, exports the covers or takes
 * them away.
 */
import React from 'react';
import { PenLine } from 'lucide-react';
import { useT } from 'openfilm/studio/base';
import { ContextMenu, type ContextMenuEntry } from 'openfilm/studio/ui';

export interface FilmCoverTile {
  thumb: string | null;
  open: () => void;
  menu: () => ContextMenuEntry[];
  /** the pointer came to it: what the design needs got ready ahead */
  warm?: () => void;
}

export function CoverTile({ tile, size, className = '', style }: { tile: FilmCoverTile; size: number; className?: string; style?: React.CSSProperties }) {
  const t = useT();
  const { thumb } = tile;
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button type="button" data-cover-tile="" onClick={(e) => { e.stopPropagation(); tile.open(); }}
        onPointerDown={(e) => e.stopPropagation()} onPointerEnter={tile.warm} onFocus={tile.warm}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setAt({ x: e.clientX, y: e.clientY }); }}
        title={thumb ? t('plugin.film.covers.tileTip') : t('plugin.film.covers.tileNewTip')}
        className={`group flex shrink-0 flex-col items-center justify-center overflow-hidden rounded-[5px] text-[10px] leading-none transition ${thumb
          ? 'bg-black text-[#f0f0f0] shadow-[0_0_0_1px_var(--border-strong)] hover:shadow-[0_0_0_1.5px_var(--accent)]'
          : 'gap-0.5 border border-dashed border-[var(--border-strong)] bg-[var(--bg-field)] text-[var(--editor-control)] hover:border-[var(--accent)]'} ${className}`}
        style={{ width: size, height: size, ...style }}>
        {thumb ? (
          <>
            <img src={thumb} alt="" draggable={false} className="min-h-0 w-full flex-1 object-cover" />
            <span className="flex h-[13px] w-full shrink-0 items-center justify-center bg-black/75">{t('plugin.film.covers.title')}</span>
          </>
        ) : <><PenLine size={13} strokeWidth={1.8} /><span>{t('plugin.film.covers.title')}</span></>}
      </button>
      {at ? <ContextMenu x={at.x} y={at.y} items={tile.menu()} onClose={() => setAt(null)} /> : null}
    </>
  );
}
