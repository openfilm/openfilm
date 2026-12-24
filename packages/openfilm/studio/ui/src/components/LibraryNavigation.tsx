/**
 * The Library in the desktop sidebar (components/DesktopNavigation): its row, the third of the places at the top, and
 * under it the list of what is in it (lib/library-kinds).
 *
 * The row opens the Library where one last was in it, and its list with it; pressed again there, it folds the list, and
 * unfolds it. The button that comes at its right as it is pointed at only folds and unfolds, from any page (River,
 * 2026-12-22: 悬浮在资源库可以出现折叠按钮). Folded, the row stands for all that is in it, and is the one lit while the
 * Library is shown; unfolded, the kind shown is. It is folded until it is first asked for, and then as it was left.
 *
 * The list hangs from the row's mark on a thin line, a step in, so what is in the Library is told at a glance from the
 * places above it and the projects below. It opens to its whole length and moves the projects down, and the column
 * scrolls as one (Unfold; DesktopNavigation.module.css `.tree`).
 *
 * It is the person's own (lib/library-rows): three classes, each folded by its name; a row is carried up or down among
 * those of its class, by hand or with ⌥ and the arrows; the eye at its right puts it away behind More, where it waits in
 * its place and is taken out again the same way. One that is put away and gone to from elsewhere stands in its place for
 * as long as it is the one shown.
 *
 * What is dragged over the column from outside it lands on its rows, the projects' too (library-page/LeftDrops).
 */
import * as React from 'react';
import { ChevronDown, ChevronUp, Ellipsis, Eye, EyeOff, LibraryBig, RotateCcw } from 'lucide-react';
import { useT } from '@/i18n';
import { useAppMode } from '@/lib/app-mode';
import { diskOf } from '@/lib/library-away';
import { useLibraryAway } from '@/lib/library-wall';
import { LIBRARY_GROUPS, setLibraryOpen, showLibrarySpot, useLibraryOpen, useLibrarySpot, type LibraryKind } from '@/lib/library-kinds';
import { arranged, asItComes, carried, folded, isAway, libraryRows, orderOf, putAway, setLibraryRows, useLibraryRows, type RowsMode } from '@/lib/library-rows';
import { LeftDrops } from './library-page/LeftDrops';
import styles from './LibraryNavigation.module.css';
import { ContextMenu } from './ContextMenu';
import { Unfold } from './Unfold';
import { queryCell } from './library-page/desk';
import { KindMark } from './library-page/kind-mark';

const LIST_ID = 'library-navigation-list';

export function LibraryHub({ shown, onShow }: { shown: boolean; onShow: () => void }) {
  const t = useT();
  const open = useLibraryOpen().includes('list');
  const hub = React.useRef<HTMLDivElement>(null);
  const name = t('desktopNavigation.library');
  const label = t(open ? 'libraryKinds.fold' : 'libraryKinds.unfold').replace('{name}', name);
  return (
    <div ref={hub} className={styles.hub} data-lit={(shown && !open) || undefined}>
      <LeftDrops within={hub} onShow={() => { if (!shown) onShow(); }} />
      <button type="button" className={styles.hubName} data-navigation-page="library" aria-expanded={open} aria-controls={open ? LIST_ID : undefined}
        aria-current={shown && !open ? 'page' : undefined}
        onClick={() => {
          if (shown) { setLibraryOpen('list', !open); return; }
          setLibraryOpen('list', true);
          onShow();
        }}>
        <LibraryBig size={16} aria-hidden /><span>{name}</span>
      </button>
      <button type="button" className={styles.fold} data-library-fold="list" aria-expanded={open} aria-label={label} title={label}
        onClick={() => setLibraryOpen('list', !open)}><ChevronDown size={14} strokeWidth={2} aria-hidden /></button>
    </div>
  );
}

/** `column`: what scrolls, the list and the projects in it. */
export function LibraryList({ shown, onShow, column }: { shown: boolean; onShow: () => void; column: React.RefObject<HTMLElement | null> }) {
  const t = useT();
  const open = useLibraryOpen().includes('list');
  const list = React.useRef<HTMLElement>(null);
  /* opened while the column was down among the projects: it goes up to where the list opens */
  const was = React.useRef(open);
  React.useEffect(() => {
    if (open && !was.current) column.current?.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    was.current = open;
  }, [open, column]);
  /* the row lit is brought into sight; the column is never moved under the pointer otherwise */
  const bring = React.useCallback(() => { list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, []);
  return (
    <Unfold open={open} onOpened={bring}>
      <nav ref={list} id={LIST_ID} className={styles.list} aria-label={t('desktopNavigation.library')} data-library-list="">
        <Kinds shown={shown} onShow={onShow} bring={bring} />
      </nav>
    </Unfold>
  );
}

function Kinds({ shown, onShow, bring }: { shown: boolean; onShow: () => void; bring: () => void }) {
  const t = useT();
  const mode: RowsMode = useAppMode().mode === 'chat' ? 'chat' : 'studio';
  const spot = useLibrarySpot();
  const rows = useLibraryRows();
  const more = useLibraryOpen().includes('more');
  const lost = useLibraryAway();
  const [menu, setMenu] = React.useState<{ x: number; y: number; kind: LibraryKind } | null>(null);
  /* a row pressed is that place, whatever was looked for: also the one that is shown */
  const go = (kind: LibraryKind) => { queryCell.set(''); showLibrarySpot({ kind, at: '' }); if (!shown) onShow(); };
  const put = (kind: LibraryKind) => setLibraryRows(putAway(libraryRows(), mode, kind, !isAway(libraryRows(), mode, kind)));

  const lit = shown ? `${spot.kind}/${spot.at}` : '';
  React.useLayoutEffect(() => { if (lit) bring(); }, [lit, bring]);

  const waits = (kind: LibraryKind) => isAway(rows, mode, kind);
  const seen = (kind: LibraryKind) => more || !waits(kind) || (shown && spot.kind === kind);
  const hidden = LIBRARY_GROUPS.flatMap(({ kinds }): readonly LibraryKind[] => kinds).filter(waits).length;

  const row = (kind: LibraryKind) => {
    const name = t(`libraryKinds.${kind}`);
    const here = shown && spot.kind === kind;
    const away = waits(kind);
    const words = t(away ? 'libraryKinds.takeOut' : 'libraryKinds.putAway');
    return (
      <Unfold key={kind} open={seen(kind)}>
        <div className={styles.row} data-lit={here || undefined} data-away={away || undefined} data-asked={menu?.kind === kind || undefined} data-library-row={kind}
          onPointerDown={(event) => carry(event, kind)}
          onKeyDown={(event) => {
            if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
            event.preventDefault();
            const all = rowsIn(event.currentTarget);
            const next = all[all.indexOf(event.currentTarget) + (event.key === 'ArrowUp' ? -1 : 1)]?.dataset.libraryRow as LibraryKind | undefined;
            if (next) setLibraryRows(carried(libraryRows(), kind, next, event.key === 'ArrowUp' ? 'before' : 'after'));
          }}
          onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, kind }); }}>
          <button type="button" className={styles.rowName} data-library-kind={kind} aria-current={here ? 'page' : undefined} onClick={() => go(kind)}>
            <KindMark kind={kind} on={here} /><span>{name}</span>{kind === 'files' && lost ? <small>{t(diskOf(lost) ? 'libraryKinds.away' : 'libraryKinds.lost')}</small> : null}
          </button>
          <button type="button" className={styles.eye} data-library-eye={kind} aria-label={`${words} ${name}`} title={words} onClick={() => put(kind)}>{away ? <EyeOff size={14} strokeWidth={1.8} aria-hidden /> : <Eye size={14} strokeWidth={1.8} aria-hidden />}</button>
        </div>
      </Unfold>
    );
  };

  return <>
    {LIBRARY_GROUPS.map(({ name }) => {
      const kinds = orderOf(rows, name);
      const there = kinds.filter(seen);
      const shut = rows.shut.includes(name);
      const id = `library-class-${name}`;
      /* all of a class put away: its name waits with them */
      return (
        <Unfold key={name} open={there.length > 0} role="group" aria-label={t(`libraryKinds.${name}`)} data-library-group={name}>
          <button type="button" className={styles.name} aria-expanded={!shut} aria-controls={shut ? undefined : id} title={t(`libraryKinds.${name}Say`)} data-library-class={name}
            onClick={() => setLibraryRows(folded(libraryRows(), name, !shut))}>
            <span>{t(`libraryKinds.${name}`)}</span><ChevronDown size={12} strokeWidth={2} aria-hidden />{shut ? <small>{there.length}</small> : null}
          </button>
          <Unfold id={id} open={!shut} onOpened={bring}>{kinds.map(row)}</Unfold>
        </Unfold>
      );
    })}
    {hidden || more ? (
      <button type="button" className={styles.more} {...(more ? { 'data-library-less': '' } : { 'data-library-more': '' })} aria-expanded={more} title={more ? undefined : t('libraryKinds.moreNote')} onClick={() => setLibraryOpen('more', !more)}>
        {more ? <ChevronUp size={16} aria-hidden /> : <Ellipsis size={16} aria-hidden />}<span>{t(more ? 'libraryKinds.less' : 'libraryKinds.more')}</span>{more ? null : <small>{hidden}</small>}
      </button>
    ) : null}
    {menu ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
      { id: 'put', icon: waits(menu.kind) ? <Eye size={14} /> : <EyeOff size={14} />, label: t(waits(menu.kind) ? 'libraryKinds.takeOut' : 'libraryKinds.putAway'), onSelect: () => put(menu.kind) },
      ...(arranged(rows, mode) ? [{ id: 'line', separator: true as const }, { id: 'as', icon: <RotateCcw size={14} />, label: t('libraryKinds.asItComes'), onSelect: () => setLibraryRows(asItComes(libraryRows(), mode)) }] : []),
    ]} /> : null}
  </>;
}

/** The rows of a row's class that are in sight, as they stand. */
const rowsIn = (row: HTMLElement): HTMLElement[] => [...row.closest('[data-library-group]')!.querySelectorAll<HTMLElement>('[data-library-row]')].filter((one) => one.parentElement!.offsetHeight > 0);

/** Further than this and it is carried, not pressed (px). */
const LIFT = 4;
/**
 * A row carried up or down among those of its class: it is lifted and follows the pointer, the others make room as it
 * passes them, and it lies where it is let go of. Esc puts it back.
 */
function carry(event: React.PointerEvent<HTMLElement>, kind: LibraryKind): void {
  if (event.button !== 0 || (event.target as Element).closest(`.${styles.eye}`)) return;
  const row = event.currentTarget;
  const from = event.clientY;
  let all: HTMLElement[] = [];
  let tops: number[] = [];
  let at = 0;
  let to = 0;
  let step = 0;
  const lift = () => {
    all = rowsIn(row);
    tops = all.map((one) => one.getBoundingClientRect().top);
    at = to = all.indexOf(row);
    step = all.length > 1 ? (tops.at(-1)! - tops[0]!) / (all.length - 1) : row.offsetHeight;
    row.closest('[data-library-group]')!.setAttribute('data-carrying', '');
    row.setAttribute('data-lifted', '');
    document.documentElement.style.cursor = 'grabbing';
  };
  const move = (moved: PointerEvent) => {
    const by = moved.clientY - from;
    if (!all.length) { if (Math.abs(by) < LIFT) return; lift(); }
    if (all.length < 2) return;
    const y = Math.min((all.length - 1 - at) * step + LIFT, Math.max(-at * step - LIFT, by));
    to = Math.min(all.length - 1, Math.max(0, Math.round(at + y / step)));
    all.forEach((one, i) => { one.style.transform = one === row ? `translateY(${y}px)` : i > at && i <= to ? `translateY(${-step}px)` : i < at && i >= to ? `translateY(${step}px)` : ''; });
  };
  const end = (keep: boolean) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key, true);
    if (!all.length) return;
    /* let go of over its own name: not a press of it */
    const quiet = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation(); };
    row.addEventListener('click', quiet, { capture: true, once: true });
    setTimeout(() => row.removeEventListener('click', quiet, { capture: true }), 0);
    document.documentElement.style.cursor = '';
    row.closest('[data-library-group]')?.removeAttribute('data-carrying');
    row.removeAttribute('data-lifted');
    for (const one of all) one.style.transform = '';
    const target = all[to]?.dataset.libraryRow as LibraryKind | undefined;
    if (keep && target && to !== at) setLibraryRows(carried(libraryRows(), kind, target, to > at ? 'after' : 'before'));
  };
  const up = () => end(true);
  const cancel = () => end(false);
  const key = (pressed: KeyboardEvent) => { if (pressed.key === 'Escape' && all.length) { pressed.preventDefault(); pressed.stopPropagation(); end(false); } };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key, true);
}
