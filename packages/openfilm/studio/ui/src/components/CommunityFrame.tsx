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
import { Blocks, BookOpen, Boxes, ChevronDown, ChevronRight, Clapperboard, LayoutDashboard, Newspaper, Sparkles, Upload } from 'lucide-react';
import { useT } from '@/i18n';
import { askPublishKind } from '@/lib/community-share';
import { showPluginsLine } from '@/lib/plugins-window';
import { InSidePage, SidePageActions, SidePageBar, SidePageLead, SidePageSearch, useSidePageActions } from './SidePage';
import styles from './CommunityFrame.module.css';
import { usePart } from '@/studio/parts';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { requireAccount } from '@/lib/sign-in-gate';

/** A line of a chip's menu: a sub-level to go to (its mark and a line under it, in Publish's), or a rule between groups (a group's name is drawn as a rule too). */
export type CommunityMenuItem = { id: string; label: string; badge?: string; icon?: React.ReactNode; note?: string; onPick: () => void; /** its own kinds, a menu beside it */ submenu?: readonly CommunityMenuItem[] } | { heading: string } | { rule: true };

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
          <SidePageSearch value={search.value} onChange={search.onChange} placeholder={search.placeholder} maxLength={120} {...(search.inputRef ? { inputRef: search.inputRef } : {})}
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
 * What Publish offers, the same wherever it is (the Community's bar, the creator studio): the five kinds of work, each
 * its mark and its name alone, in the order River set (articles, films, plugins, skills, assets: its sorts beside it),
 * then the guide and the creator studio. An article is written on its own page (library/ArticleWritePage); a film
 * is offered while a plugin makes one of a project.
 */
export function usePublishItems(studio = true): CommunityMenuItem[] {
  const t = useT();
  const mark = { size: 17, strokeWidth: 1.7, 'aria-hidden': true } as const;
  /* a film is offered while a plugin makes one of a project (the film library: studio/parts `community.film`) */
  const filmShare = usePart('community.film');
  /* assets by the sorts a person can publish (pictures and videos, stickers, music, sounds: what the Community takes from
     anyone; a template's, a text's, an effect's, a transition's or a filter's pages are not taken from people yet, and
     offering them led to a pack of media) */
  const assetKind = (kind: string) => ({ id: `pack:${kind}`, label: kind === 'media' ? t('communityHome.mediaKind') : t(`assetDrawer.cat_${kind}`), onPick: () => askPublishKind('pack', kind) });
  return [
    { id: 'tutorial', label: t('works.choose_lesson'), icon: <Newspaper {...mark} />, onPick: () => askPublishKind('tutorial') },
    ...(filmShare ? [{ id: 'film', label: t('works.choose_film'), icon: <Clapperboard {...mark} />, onPick: () => askPublishKind('film') }] : []),
    { id: 'plugin', label: t('assetDrawer.tab_plugins'), icon: <Blocks {...mark} />, onPick: () => askPublishKind('code', 'plugin') },
    { id: 'skill', label: t('assetDrawer.tab_skills'), icon: <Sparkles {...mark} />, onPick: () => askPublishKind('code', 'skill') },
    {
      id: 'pack', label: t('communityHome.creatorKind_assets'), icon: <Boxes {...mark} />, onPick: () => askPublishKind('pack'),
      submenu: [...['media', 'sticker'].map(assetKind), { rule: true }, ...['music', 'sound'].map(assetKind)],
    },
    { rule: true } as const,
    { id: 'guide', label: t('studio.guide'), icon: <BookOpen {...mark} />, onPick: () => showPluginsLine('studio', 'guide') },
    ...(studio ? [{ id: 'studio', label: t('studio.title'), icon: <LayoutDashboard {...mark} />, onPick: () => showPluginsLine('studio') }] : []),
  ];
}

/** A community menu's lines as the app's menus are drawn (ContextMenu, globals.css .of-menu): a group's name is a rule. */
const menuEntries = (items: readonly CommunityMenuItem[], withNotes = true): ContextMenuEntry[] => items.map((item, i) => ('rule' in item || 'heading' in item
  ? { id: `rule-${i}`, separator: true as const }
  : {
    id: item.id, label: item.badge ? `${item.label}  ${item.badge}` : item.label, ...(item.icon ? { icon: item.icon } : {}), ...(withNotes && item.note ? { note: item.note } : {}),
    ...(item.submenu ? { submenu: menuEntries(item.submenu, withNotes) } : {}), onSelect: item.onPick,
  }));

/**
 * The title bar uses single-line actions. The creator studio's wider button also offers an explanation of each kind.
 */
export function PublishMenu({ label, items, wide = false }: { label: string; items: readonly CommunityMenuItem[]; wide?: boolean }) {
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number; flipTo: number } | null>(null);
  const close = (escape?: KeyboardEvent) => {
    setAt(null);
    if (escape) trigger.current?.focus({ preventScroll: true });
  };
  return (
    <div className={`${styles.publishBox} ${wide ? styles.publishWide : ''}`}>
      <button ref={trigger} type="button" className={wide ? styles.publishWideButton : 'side-page-primary'} data-community-publish aria-haspopup="menu" aria-expanded={Boolean(at)}
        onClick={(event) => {
          /* publishing is the account's: no one signed in, signing in is asked first, the menu opening once they are */
          if (!at && !requireAccount('publish', () => trigger.current?.click())) return;
          const box = event.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: wide ? box.left : box.right, y: box.bottom + 6, flipTo: box.top - 6 });
        }}>
        <Upload size={wide ? 15 : 14} strokeWidth={2} aria-hidden />{label}{wide ? <ChevronDown size={12} strokeWidth={2.2} aria-hidden /> : null}
      </button>
      {at ? <ContextMenu x={at.x} y={at.y} flipTo={at.flipTo} align={wide ? 'start' : 'end'} trigger={trigger}
        className={wide ? '' : styles.publishMenu} items={menuEntries(items, wide)} onClose={close} /> : null}
    </div>
  );
}

/** A chip with sub-levels: pressed, a menu of them under it, drawn as every menu of the app is (ContextMenu). */
function ChipMenu({ chip, open, onOpen }: { chip: CommunityChip; open: boolean; onOpen: (open: boolean) => void }) {
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  React.useEffect(() => { if (!open) setAt(null); }, [open]);
  return (
    <>
      <button ref={trigger} type="button" className={styles.chip} data-on={chip.on || undefined} data-open={open || undefined} data-side-page-place={chip.id}
        aria-haspopup="menu" aria-expanded={open}
        onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setAt({ x: box.left, y: box.bottom + 6 }); onOpen(!open); }}>
        {chip.icon}{chip.label}<ChevronDown size={12} strokeWidth={2} className={styles.chev} aria-hidden />
      </button>
      {open && at ? <ContextMenu x={at.x} y={at.y} trigger={trigger} items={menuEntries(chip.menu!)} onClose={() => onOpen(false)} /> : null}
    </>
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
