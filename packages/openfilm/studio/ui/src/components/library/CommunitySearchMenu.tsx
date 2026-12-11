/** A preview of the server's matches, anchored under the community search field. */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import styles from './CommunitySearchMenu.module.css';

export interface SearchRow { key: string; picture: React.ReactNode; title: string; by?: React.ReactNode; shape: 'wide' | 'square' | 'round'; onOpen: () => void }

export function CommunitySearchMenu({ anchor, term, groups, pending, failed, retry, onSeeAll, onClose }: {
  /** the search field it hangs under */
  anchor: () => HTMLElement | null;
  term: string;
  groups: { key: string; title: string; rows: SearchRow[] }[];
  pending: boolean;
  failed: boolean;
  retry: () => void;
  onSeeAll: () => void;
  /** closed: a press outside, Esc, or something picked (`picked`) */
  onClose: (picked: boolean) => void;
}) {
  const t = useT();
  const menu = React.useRef<HTMLDivElement>(null);
  const scroll = React.useRef<HTMLDivElement>(null);
  const [place, setPlace] = React.useState<{ top: number; right: number; width: number; maxHeight: number } | null>(null);
  React.useLayoutEffect(() => {
    const measure = () => {
      const box = anchor()?.getBoundingClientRect();
      if (!box) return;
      const right = Math.max(10, window.innerWidth - box.right);
      const top = box.bottom + 7;
      /* as wide as the field it hangs under, every search of the Community one width (CommunityFrame .tools) */
      setPlace({ top, right, width: Math.min(box.width, window.innerWidth - right - 10),
        maxHeight: Math.min(490, window.innerHeight - top - 12) });
    };
    measure();
    const resize = new ResizeObserver(measure);
    const field = anchor();
    if (field) resize.observe(field);
    window.addEventListener('resize', measure);
    /* the field is in the page (the Community's first page): the results follow it as the page is scrolled */
    const follow = (event: Event) => { if (!menu.current?.contains(event.target as Node)) measure(); };
    document.addEventListener('scroll', follow, true);
    return () => { resize.disconnect(); window.removeEventListener('resize', measure); document.removeEventListener('scroll', follow, true); };
  }, [anchor]);
  React.useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [term]);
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
    <div ref={menu} className={styles.menu} role="region" aria-label={t('communityHome.searchCrumb')} data-community-search-menu=""
      style={place} onKeyDown={step}>
      <div ref={scroll} className={styles.scroll}>
        {shown.map((group) => (
          <section key={group.key} className={styles.group} data-search-group={group.key}>
            <h3>{group.title}</h3>
            {group.rows.map((row) => (
              <button key={row.key} type="button" data-search-row="" className={styles.row} onClick={() => pick(row.onOpen)}>
                <span className={styles.visual} aria-hidden><span className={styles.picture} data-shape={row.shape}>{row.picture}</span></span>
                <span className={styles.words}><b>{row.title}</b>{row.by ? <span>{row.by}</span> : null}</span>
              </button>
            ))}
          </section>
        ))}
        {!shown.length ? <p className={styles.none} role="status">{t(pending ? 'gallery.loading' : failed ? 'communityHome.searchUnavailable' : 'communityHome.searchQuickNone').replace('{q}', term)}</p> : null}
      </div>
      {failed || shown.length ? <button type="button" data-search-row="" className={styles.all} onClick={failed ? retry : onSeeAll}>
        {t(failed ? 'assetDrawer.discoverRetry' : 'communityHome.searchSeeAll')}
      </button> : null}
    </div>,
    document.body,
  );
}
