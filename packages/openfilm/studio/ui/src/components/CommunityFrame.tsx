/**
 * The Community as the desktop sidebar's page (lib/side-page), laid out as a community of makers' work is browsed: a
 * bar at the window's top with where one is (the way back to its first page; back and forward are in the window's
 * corner, shell/top-bar), the search, the bell of what the person is told about, and Publish;
 * then the first page (library/CommunityHome): its banner, its places as a row of chips under it (what the person saved
 * first, then each kind; a kind with sub-levels opens a menu of them). A place is a page of its own: its name large, what
 * it is in a line, its own sub-levels as chips under them (`CommunityPageHead`), no row of places over it.
 *
 * The bar is every sidebar page's (components/SidePage `SidePageBar`): on the window's title bar line, dragging the
 * window; what is pressed in it does not.
 */
import * as React from 'react';
import { Blocks, BookOpen, Boxes, ChevronDown, ChevronRight, Clapperboard, LayoutDashboard, Upload } from 'lucide-react';
import { useT } from '@/i18n';
import { askPublishKind } from '@/lib/community-share';
import { useMyName } from '@/lib/community-profiles';
import { byOpenFilm } from '@/lib/library';
import { showPluginsLine } from '@/lib/plugins-window';
import { InSidePage, SidePageActions, SidePageBar, SidePageLead, SidePageSearch, useSidePageActions } from './SidePage';
import styles from './CommunityFrame.module.css';
import { usePart } from '@/studio/parts';

/** The search's key (components/PluginsWindow), as the system writes it. */
const SEARCH_SHORTCUT = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform) ? '⌘F' : 'Ctrl F';

/** A line of a chip's menu: a sub-level to go to (its mark and a line under it, in Publish's), a group's quiet name over the lines after it, or a rule. */
export type CommunityMenuItem = { id: string; label: string; badge?: string; icon?: React.ReactNode; note?: string; onPick: () => void } | { heading: string } | { rule: true };

export interface CommunityChip { id: string; label: string; icon: React.ReactNode; on?: boolean; onPick: (from: HTMLElement) => void; /** its sub-levels, as a menu under it */ menu?: readonly CommunityMenuItem[] }

export function CommunityFrame({ home, onHome, crumbs, search, publishMenu, publishLabel, chips, trailing, bare = false, canPublish = true, children }: {
  /** the Community's own name, the first word of the way: pressed, its first page (`bare`: the page's title) */
  home: string;
  onHome: () => void;
  /** where one is after it: a place, then one thing's page */
  /** the levels under the Community's home: each one above where one is goes there (`onPick`); the last is where one is */
  crumbs: readonly { label: string; onPick?: () => void }[];
  search: { value: string; onChange: (value: string) => void; placeholder: string; inputRef?: React.Ref<HTMLInputElement>; onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>; onFocus?: () => void };
  /** Publish, at the bar's right after the search: a menu of what to publish (as a studio's Create) */
  publishMenu: readonly CommunityMenuItem[];
  publishLabel: string;
  chips: readonly CommunityChip[];
  /** what the place shown adds at its head's right (Saved: adding from a folder or a link) */
  trailing?: React.ReactNode;
  /** a page of the person's own shown here (their profile, their creator studio): the bar has its title alone, as the
      projects' and the library's bars (no search, no Publish: the page has its own) */
  bare?: boolean;
  /** whether there is somewhere to publish to (a service with a Community): none, no Publish */
  canPublish?: boolean;
  children: React.ReactNode;
}) {
  /* the chip whose menu is open */
  const [opened, setOpened] = React.useState<string | null>(null);
  /* the places on the first page, going up with it as it is read (its banner over them); a chip with sub-levels opens
     a menu of them, as a community's top places do */
  const lead = (
    <div className={styles.chips} data-community-chips>
      {chips.map(chip => chip.menu ? (
        <ChipMenu key={chip.id} chip={chip} open={opened === chip.id} onOpen={(open) => setOpened(open ? chip.id : null)} />
      ) : (
        <button key={chip.id} type="button" className={styles.chip} data-on={chip.on || undefined} data-side-page-place={chip.id} onClick={event => chip.onPick(event.currentTarget)}>
          {chip.icon}{chip.label}
        </button>
      ))}
    </div>
  );
  return (
    <div className={styles.frame} data-side-page-frame="community" data-community-page="">
      <SidePageBar data-community-bar="">
        <nav className="side-page-way" aria-label={home}>
          {bare && !crumbs.length ? <span aria-current="page">{home}</span> : <>
            <button type="button" aria-current={crumbs.length ? undefined : 'page'} onClick={onHome}>{home}</button>
            {crumbs.map((crumb, index) => <React.Fragment key={`${index}:${crumb.label}`}>
              <ChevronRight size={12} aria-hidden />
              {index < crumbs.length - 1 && crumb.onPick ? <button type="button" onClick={crumb.onPick}>{crumb.label}</button>
                : <span aria-current={index === crumbs.length - 1 ? 'page' : undefined}>{crumb.label}</span>}
            </React.Fragment>)}
          </>}
        </nav>
        <span className="side-page-fill" />
        {bare ? null : <>
          <SidePageSearch value={search.value} onChange={search.onChange} placeholder={search.placeholder} shortcut={SEARCH_SHORTCUT} {...(search.inputRef ? { inputRef: search.inputRef } : {})}
            {...(search.onKeyDown ? { onKeyDown: search.onKeyDown } : {})} {...(search.onFocus ? { onFocus: search.onFocus } : {})} />
          {canPublish ? <PublishMenu label={publishLabel} items={publishMenu} /> : null}
        </>}
      </SidePageBar>
      <InSidePage.Provider value={true}>
        <SidePageLead.Provider value={lead}>
          <SidePageActions.Provider value={trailing ?? null}>
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
          </SidePageActions.Provider>
        </SidePageLead.Provider>
      </InSidePage.Provider>
    </div>
  );
}

/**
 * What Publish offers, the same wherever it is (the Community's bar, the creator studio): each kind of work with its mark
 * and what it is, in the order the Community lists them everywhere (films, plugins and skills, assets), then the
 * creator studio (what was published, and how it does). A film's description is written as it is published (its
 * README.md), not published apart; tutorials are OpenFilm's own for now, so only its account is offered one.
 */
export function usePublishItems(studio = true): CommunityMenuItem[] {
  const t = useT();
  const me = useMyName();
  const mark = { size: 17, strokeWidth: 1.7, 'aria-hidden': true } as const;
  /* a film is offered while a plugin makes one of a project (the film library: studio/parts `community.film`) */
  const filmShare = usePart('community.film');
  return [
    ...(filmShare ? [{ id: 'film', label: t('works.choose_film'), note: t('works.choose_filmNote'), icon: <Clapperboard {...mark} />, onPick: () => askPublishKind('film') }] : []),
    { id: 'code', label: t('works.choose_code'), note: t('works.choose_codeNote'), icon: <Blocks {...mark} />, onPick: () => askPublishKind('code') },
    { id: 'pack', label: t('works.choose_pack'), note: t('works.choose_packNote'), icon: <Boxes {...mark} />, onPick: () => askPublishKind('pack') },
    ...(me && byOpenFilm(me) ? [{ id: 'tutorial', label: t('works.choose_lesson'), note: t('works.choose_lessonNote'), icon: <BookOpen {...mark} />, onPick: () => askPublishKind('tutorial') }] : []),
    { rule: true } as const,
    { id: 'guide', label: t('studio.guide'), note: t('publishGuide.menuNote'), icon: <BookOpen {...mark} />, onPick: () => showPluginsLine('studio', 'guide') },
    ...(studio ? [{ id: 'studio', label: t('studio.title'), note: t('studio.menuNote'), icon: <LayoutDashboard {...mark} />, onPick: () => showPluginsLine('studio') }] : []),
  ];
}

/**
 * Publish, as a studio's Create: a menu of what to publish, each with its mark and what it is (Esc or a press elsewhere
 * closes it). `wide`: the creator studio's, the width of its side, its menu under it.
 */
export function PublishMenu({ label, items, wide = false }: { label: string; items: readonly CommunityMenuItem[]; wide?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return undefined;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    requestAnimationFrame(() => box.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus());
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <div ref={box} className={`${styles.publishBox} ${wide ? styles.publishWide : ''}`}>
      <button type="button" className={wide ? styles.publishWideButton : 'side-page-primary'} data-community-publish aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Upload size={wide ? 15 : 14} strokeWidth={2} aria-hidden />{label}<ChevronDown size={12} strokeWidth={2.2} aria-hidden />
      </button>
      {open ? (
        <div role="menu" aria-label={label} className={`${styles.menu} ${styles.publishMenu} ${wide ? styles.publishMenuWide : ''}`} data-community-publish-menu="">
          {items.map((item, i) => 'rule' in item ? <div key={`rule-${i}`} role="separator" className={styles.menuRule} />
            : 'heading' in item ? <div key={`heading-${i}`} className={styles.menuHeading}>{item.heading}</div>
              : <button key={item.id} type="button" role="menuitem" className={styles.publishItem} data-community-publish-item={item.id} onClick={() => { setOpen(false); item.onPick(); }}>
                  {item.icon ? <span className={styles.publishMark}>{item.icon}</span> : null}
                  <span className={styles.publishWords}><b>{item.label}</b>{item.note ? <span>{item.note}</span> : null}</span>
                </button>)}
        </div>
      ) : null}
    </div>
  );
}

/** A chip with sub-levels: pressed, a menu of them under it (Esc or a press elsewhere closes it; ↑ ↓ step through). */
function ChipMenu({ chip, open, onOpen }: { chip: CommunityChip; open: boolean; onOpen: (open: boolean) => void }) {
  const box = React.useRef<HTMLDivElement>(null);
  const menuId = React.useId();
  React.useEffect(() => {
    if (!open) return undefined;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) onOpen(false); };
    window.addEventListener('pointerdown', away, true);
    requestAnimationFrame(() => box.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus());
    return () => window.removeEventListener('pointerdown', away, true);
  }, [open, onOpen]);
  const step = (event: React.KeyboardEvent) => {
    const items = [...(box.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onOpen(false); box.current?.querySelector<HTMLButtonElement>('[aria-haspopup]')?.focus(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); items[(at + 1) % items.length]?.focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
  };
  return (
    <div ref={box} className={styles.chipBox} onKeyDown={open ? step : undefined}>
      <button type="button" className={styles.chip} data-on={chip.on || undefined} data-open={open || undefined} data-side-page-place={chip.id}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => onOpen(!open)}>
        {chip.icon}{chip.label}<ChevronDown size={13} strokeWidth={2} className={styles.chev} aria-hidden />
      </button>
      {open ? (
        <div id={menuId} role="menu" aria-label={chip.label} className={styles.menu} data-community-menu={chip.id}>
          {chip.menu!.map((item, i) => 'rule' in item ? <div key={`rule-${i}`} role="separator" className={styles.menuRule} />
            : 'heading' in item ? <div key={`heading-${i}`} className={styles.menuHeading}>{item.heading}</div>
              : <button key={item.id} type="button" role="menuitem" className={styles.menuItem} data-community-menu-item={item.id}
                  onClick={() => { onOpen(false); item.onPick(); }}>
                  <span>{item.label}</span>{item.badge ? <i>{item.badge}</i> : null}
                </button>)}
        </div>
      ) : null}
    </div>
  );
}

/** A place's head: its name large, what it is in a line, a word after the name (Early), what the frame adds at the right. */
export function CommunityPageHead({ title, note, badge, aside }: { title: string; note?: string | undefined; badge?: string | undefined; aside?: React.ReactNode }) {
  const actions = useSidePageActions();
  return (
    <header className={styles.head} data-community-page-head="">
      <div className={styles.headText}>
        <h1>{title}{badge ? <span className={styles.headBadge}>{badge}</span> : null}</h1>
        {note ? <p>{note}</p> : null}
      </div>
      {aside || actions ? <div className={styles.headActions}>{aside}{actions}</div> : null}
    </header>
  );
}
