/** What stands on a mood board (Board) besides its pictures, words and colours: its parts with their names, and arrows; and what stands over it: how large it is seen, and what an empty one says. */
import * as React from 'react';
import { FolderOpen, Images, Maximize, Minus, Plus } from 'lucide-react';
import { endsOf, GAP, type Box, type Ends, type Point, type View } from '@/lib/board-layout';
import type { BoardArrow, BoardPart } from '@/lib/library-boards';
import { Tooltip } from '../Tooltip';
import css from './board.module.css';
import { useBoardText } from '@/i18n/library-boards';

/** How its name is written, however far away one looks: never smaller than can be read. */
const READ = 11;
/** How high the line with a part's name over it is. */
export const nameHigh = (size: number): number => size * 1.4 + 8;

export const PartAt = React.memo(function PartAt({ part, x, y, w, h, k, quiet, editing, onDone }: Box & { part: BoardPart; /** how large the board is seen */ k: number; quiet: boolean; editing: boolean; onDone: (name: string) => void }) {
  const words = useBoardText();
  const left = React.useRef(false);
  /* read from far away too, though no higher than the room there is between two parts one over the other */
  const size = Math.max(part.size, Math.min(READ / k, Math.max((nameHigh(part.size) + GAP) / 1.17, 9 / k)));
  return (
    <div className={css.part} style={{ transform: `translate(${x}px, ${y}px)`, width: w, height: h, borderRadius: 8 }} data-board-thing={part.id} data-kind="part" data-quiet={quiet || undefined}>
      <span style={{ fontSize: size, maxWidth: w }} data-board-name="" data-far={size > part.size || undefined}>
        {editing ? (
          <input className="of-rename" defaultValue={part.name} maxLength={60} spellCheck={false} aria-label={words('rename')} autoFocus onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.nativeEvent.isComposing || (event.key !== 'Escape' && event.key !== 'Enter')) return;
              event.preventDefault();
              left.current = event.key === 'Escape';
              event.currentTarget.blur();
            }}
            onBlur={(event) => { const said = event.currentTarget.value.trim(); onDone(left.current || !said ? part.name : said); left.current = false; }} />
        ) : part.name}
      </span>
    </div>
  );
});

/** Its line and its head, from one end to the other, in units of the board. */
export function arrowLines({ from, to }: Ends, size: number): { line: string; head: string } {
  const long = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const [ux, uy] = [(to.x - from.x) / long, (to.y - from.y) / long];
  const wing = Math.min(size * 5, long * 0.5);
  const side = (turn: number): Point => ({ x: to.x - (ux * 0.86 - uy * 0.5 * turn) * wing, y: to.y - (uy * 0.86 + ux * 0.5 * turn) * wing });
  const [a, b] = [side(1), side(-1)];
  return { line: `M${from.x} ${from.y}L${to.x} ${to.y}`, head: `M${a.x} ${a.y}L${to.x} ${to.y}L${b.x} ${b.y}` };
}
export const ArrowAt = React.memo(function ArrowAt({ arrow, k, quiet }: { arrow: BoardArrow; k: number; quiet: boolean }) {
  const size = Math.max(arrow.size, 1.5 / k);
  const { line, head } = arrowLines(endsOf(arrow), size);
  return (
    <svg className={css.arrow} width="1" height="1" data-board-thing={arrow.id} data-kind="arrow" data-quiet={quiet || undefined}>
      <path d={line} data-reach="" strokeWidth={Math.max(size, 14 / k)} />
      <path d={line} strokeWidth={size} /><path d={head} strokeWidth={size} />
    </svg>
  );
});

/** How large it is seen, made more and less, and all of it. */
export function Zoom({ sight, onZoom, onWhole, onAll }: { sight: { subscribe: (fn: () => void) => () => void; get: () => View }; onZoom: (times: number) => void; onWhole: () => void; onAll: () => void }) {
  const words = useBoardText();
  const said = React.useSyncExternalStore(sight.subscribe, () => Math.round(sight.get().k * 100));
  const press = (label: string, id: string, run: () => void, children: React.ReactNode) => <Tooltip label={label} side="top"><button type="button" aria-label={label} data-board-act={id} onClick={run}>{children}</button></Tooltip>;
  return (
    <div className={css.zoom} role="toolbar" data-board-over="" data-board-zoom="" onMouseDown={(event) => event.preventDefault()}>
      <span>
        {press(words('zoomOut'), 'out', () => onZoom(1 / 1.4), <Minus size={14} strokeWidth={1.7} aria-hidden />)}
        <Tooltip label={words('whole')} side="top"><button type="button" data-board-act="whole-size" onClick={onWhole}>{said}%</button></Tooltip>
        {press(words('zoomIn'), 'in', () => onZoom(1.4), <Plus size={14} strokeWidth={1.7} aria-hidden />)}
      </span>
      {press(`${words('all')}  ⇧1`, 'all', onAll, <Maximize size={14} strokeWidth={1.7} aria-hidden />)}
    </div>
  );
}

/** Keep both common import paths one click away on an empty board. */
export function Empty({ onPick, onImport }: { onPick: () => void; onImport: () => void }) {
  const words = useBoardText();
  return (
    <div className={css.empty} data-board-empty="">
      <div aria-hidden>{Array.from({ length: 5 }, (_, i) => <i key={i} />)}</div>
      <section data-board-over="">
        <button type="button" data-board-pick="" onClick={onPick}><Images size={15} strokeWidth={1.7} aria-hidden />{words('pick')}</button>
        <button type="button" data-board-import="" onClick={onImport}><FolderOpen size={15} strokeWidth={1.7} aria-hidden />{words('fromDevice')}</button>
      </section>
      <p>{words('dropHint')}</p>
    </div>
  );
}
