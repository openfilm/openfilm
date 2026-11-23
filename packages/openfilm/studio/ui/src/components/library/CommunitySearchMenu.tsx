/**
 * What the Community's search finds as it is typed, under its field, as a design community's search does: the places
 * whose names match (a chip each, the place it is in after it), then the films, the skills, the plugins, the assets and
 * the people that match, a few of each with their picture and whose they are; at its foot "See all results", the page
 * of everything that matches (also Enter in the field). ↓ from the field goes into the list, ↑ ↓ move in it, Enter
 * opens, Esc goes back to the field; a press outside closes it.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Hash, Search } from 'lucide-react';
import { useT } from '@/i18n';
import styles from './CommunitySearchMenu.module.css';

export interface SearchRow { key: string; picture: React.ReactNode; title: string; by?: string | undefined; shape: 'wide' | 'square' | 'round'; onOpen: () => void }
export interface SearchChip { key: string; label: string; within: string; onPick: () => void }

export function CommunitySearchMenu({ anchor, term, chips, groups, onSeeAll, onClose }: {
  /** the search field it hangs under */
  anchor: () => HTMLElement | null;
  term: string;
  chips: SearchChip[];
  groups: { key: string; title: string; rows: SearchRow[] }[];
  onSeeAll: () => void;
  /** closed: a press outside, Esc, or something picked (`picked`) */
  onClose: (picked: boolean) => void;
}) {
  const t = useT();
  const menu = React.useRef<HTMLDivElement>(null);
  const [place, setPlace] = React.useState<{ top: number; right: number; width: number } | null>(null);
  React.useLayoutEffect(() => {
    const measure = () => {
      const box = anchor()?.getBoundingClientRect();
      if (box) setPlace({ top: box.bottom + 6, right: Math.max(8, window.innerWidth - box.right), width: Math.max(box.width, 420) });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [anchor]);
  React.useEffect(() => {
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menu.current?.contains(target) || anchor()?.contains(target)) return;
      onClose(false);
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [anchor, onClose]);
  const step = (event: React.KeyboardEvent) => {
    const rows = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[data-search-row]') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') { event.preventDefault(); rows[Math.min(rows.length - 1, at + 1)]?.focus(); }
    else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (at <= 0) anchor()?.querySelector('input')?.focus(); else rows[at - 1]?.focus();
    } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); anchor()?.querySelector('input')?.focus(); onClose(false); }
  };
  const pick = (run: () => void) => { onClose(true); run(); };
  const shown = groups.filter((g) => g.rows.length);
  if (!place) return null;
  return createPortal(
    <div ref={menu} className={styles.menu} role="listbox" aria-label={t('communityHome.searchCrumb')} data-community-search-menu=""
      style={{ top: place.top, right: place.right, width: place.width }} onKeyDown={step}>
      <div className={styles.scroll}>
        {chips.length ? (
          <section className={styles.group}>
            <h3>{t('communityHome.searchPlaces')}</h3>
            <div className={styles.chips}>
              {chips.map((chip) => (
                <button key={chip.key} type="button" data-search-row="" className={styles.chip} onClick={() => pick(chip.onPick)}>
                  <Hash size={14} strokeWidth={2} aria-hidden /><b>{chip.label}</b><span>{t('communityHome.searchIn').replace('{place}', chip.within)}</span>
                </button>
              ))}
            </div>
          </section>
        ) : null}
        {shown.map((group) => (
          <section key={group.key} className={styles.group}>
            <h3>{group.title}</h3>
            {group.rows.map((row) => (
              <button key={row.key} type="button" role="option" aria-selected={false} data-search-row="" className={styles.row} onClick={() => pick(row.onOpen)}>
                <span className={styles.picture} data-shape={row.shape}>{row.picture}</span>
                <span className={styles.words}><b>{row.title}</b>{row.by ? <span>{row.by}</span> : null}</span>
              </button>
            ))}
          </section>
        ))}
        {!chips.length && !shown.length ? <p className={styles.none}>{t('communityHome.searchQuickNone').replace('{q}', term)}</p> : null}
      </div>
      <button type="button" data-search-row="" className={styles.all} onClick={onSeeAll}>
        <Search size={14} strokeWidth={2} aria-hidden />{t('communityHome.searchAll').replace('{q}', term)}
      </button>
    </div>,
    document.body,
  );
}
