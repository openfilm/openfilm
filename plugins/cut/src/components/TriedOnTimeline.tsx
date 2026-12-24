/**
 * What is tried from the Library, on the timeline's row it would go on (the film library's tried-place): where it would
 * lie, dashed; a mark where two shots meet, or where one ends; the captions it would change, lit; and what has just gone
 * in, lit for a moment. None of it is a clip yet: the pointer goes through it.
 */
import * as React from 'react';
import { CornerDownRight } from 'lucide-react';
import { CategoryIcon } from 'openfilm/studio/ui';
import type { TimelineBlock, TimelineTrack } from '@openfilm/film/page';

/** The mark of each kind, as the Library has it. */
const ICON: Record<string, string> = {
  filter: 'filter', effect: 'effect', sticker: 'sticker', text: 'text', captions: 'captions', transition: 'transition',
  music: 'music', sound: 'sound', recording: 'voice', template: 'template', picture: 'media',
};
const MARK_PX = 22;

export function TriedOnTimeline({ track, pxPerMs, top, height }: { track: TimelineTrack; pxPerMs: number; top: number; height: number }) {
  const root = React.useRef<HTMLDivElement>(null);
  const place = (b: TimelineBlock) => {
    const left = Math.round(b.startMs * pxPerMs);
    return { left, width: Math.max(8, Math.round(b.endMs * pxPerMs) - left - 1), top, height };
  };
  const fresh = track.blocks.filter((b) => b.tried === 'new');
  const lit = track.blocks.filter((b) => b.tried === 'lit' || b.tried === 'placed');
  const { triedAt } = track;
  /* a row out of sight is brought into it: what is tried is seen where it would go */
  const seen = fresh.length > 0 || Boolean(triedAt);
  const what = fresh[0]?.title ?? triedAt?.name;
  React.useEffect(() => {
    const el = root.current;
    const scroller = el?.closest<HTMLElement>('.tl-scroll');
    if (!seen || !el || !scroller) return;
    const row = el.getBoundingClientRect(), view = scroller.getBoundingClientRect();
    const by = row.top < view.top ? row.top - view.top - top : row.top + height > view.bottom ? row.top + height + top - view.bottom : 0;
    if (by) scroller.scrollTop += by;
  }, [seen, what, track.lane]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={root} className="pointer-events-none absolute inset-x-0" style={{ top: 0, height: 0 }} data-tried-row="">
      {fresh.map((b) => {
        const box = place(b);
        return (
          <div key={b.id} data-tried-block={b.triedOf ?? ''}
            className="absolute z-[14] flex items-center overflow-hidden rounded-[4px] bg-[color-mix(in_srgb,var(--accent)_24%,var(--bg-panel))] px-1.5 text-[var(--text)] outline-dashed outline-[1.5px] -outline-offset-[1.5px] outline-[var(--accent)] transition-opacity duration-150 starting:opacity-0 motion-reduce:transition-none"
            style={box}>
            {box.width > 18 ? (
              <span className="flex min-w-0 origin-left items-center gap-1" data-pin={box.left} data-pin-max={box.width - 48} data-zoom-keep="">
                <span aria-hidden className="flex shrink-0 text-[var(--accent)]"><CategoryIcon id={ICON[b.triedOf ?? ''] ?? 'media'} on={false} size={12} /></span>
                {box.width > 40 ? <span className="min-w-0 truncate text-[11px] font-medium leading-none">{b.title}</span> : null}
              </span>
            ) : null}
          </div>
        );
      })}
      {lit.map((b) => (
        <span key={b.id} aria-hidden data-tried-lit={b.tried}
          className={`absolute z-[14] rounded-[4px] ${b.tried === 'placed' ? 'tl-placed' : 'outline-dashed outline-[1.5px] -outline-offset-[1.5px] outline-white'}`}
          style={place(b)} />
      ))}
      {triedAt ? (
        <span data-tried-at={triedAt.of} title={triedAt.name} data-zoom-keep=""
          className="absolute z-[15] grid place-items-center rounded-[6px] bg-[var(--accent)] text-[var(--on-accent)] outline-dashed outline-[1.5px] outline-offset-2 outline-[var(--text)] transition-opacity duration-150 starting:opacity-0 motion-reduce:transition-none"
          style={{ left: Math.round(triedAt.ms * pxPerMs) - MARK_PX / 2, top: top + Math.max(0, (height - MARK_PX) / 2), width: MARK_PX, height: MARK_PX }}>
          {triedAt.of === 'transition' ? <CategoryIcon id="transition" on={false} size={15} /> : <CornerDownRight size={14} aria-hidden />}
        </span>
      ) : null}
    </div>
  );
}
