/** Each community category has its own tools and a breadcrumb in the desktop title bar. */
import * as React from 'react';
import { BookOpen, ChevronDown, ChevronRight, FolderClosed, LayoutDashboard, Menu, UserRound, Wrench, Upload, X } from 'lucide-react';
import { ARTICLE_ICON, AssetsIcon, CONNECTOR_ICON, FILM_ICON, PLUGIN_ICON, SKILL_ICON } from './feature-kinds';
import { useLanguage, useT } from '@/i18n';
import { useWorkText } from '@/i18n/my-works';
import type { Material } from '@/i18n/materials';
import { typeLabel } from '@/i18n/subjects';
import { placed, useAssetOrder } from '@/lib/asset-order';
import { MATERIALS, SUBJECTS } from '@/lib/asset-sections';
import { openWorkLibrary, shareSubjectOfType } from './library/my-work-sources';
import { publishMaterial } from './library-page/material-cells';
import { askPublishKind } from '@/lib/community-share';
import { showPluginsLine } from '@/lib/plugins-window';
import { InSidePage, SidePageActions, SidePageBar, SidePageMenuButton, SidePageSearch, useSidePageActions } from './SidePage';
import styles from './CommunityFrame.module.css';
import { usePart } from '@/studio/parts';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { requireAccount } from '@/lib/sign-in-gate';
import { useCommunityService } from '@/lib/community-service';
import { Tooltip } from './Tooltip';

/** A line of a chip's menu: a sub-level to go to (its mark and a line under it, in Publish's), or a rule between groups (a group's name is drawn as a rule too). */
export type CommunityMenuItem = { id: string; label: string; badge?: string; icon?: React.ReactNode; note?: string; onPick: () => void; /** its own kinds, a menu beside it */ submenu?: readonly CommunityMenuItem[] } | { heading: string } | { rule: true };

export function CommunityFrame({ home, onHome, fromHome, crumbs, trailing, dialog, bare = false, children }: {
  home: string;
  onHome: () => void;
  fromHome: boolean;
  /** Ancestors are links. The last crumb names the current page. */
  crumbs: readonly { label: string; onPick?: () => void }[];
  /** what the place shown adds at its head's right (Saved: adding from a folder or a link) */
  trailing?: React.ReactNode;
  /** In a window without desktop navigation the menu and close button sit on this same bar. */
  dialog?: { places: readonly ContextMenuEntry[]; onClose: () => void } | undefined;
  /** a page of the person's own shown here (their profile, their creator studio): the bar has its title alone, as the
      projects' and the library's bars */
  bare?: boolean;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <div className={styles.frame} data-side-page-frame="community" data-community-page="">
      <SidePageBar data-community-bar="">
        {dialog && <SidePageMenuButton icon={<Menu size={16} aria-hidden />} iconOnly align="start" label={t('assetDrawer.pluginsWindow')} items={dialog.places} />}
        <nav className="side-page-way" aria-label={home}>
          {bare && !crumbs.length ? <span aria-current="page">{home}</span> : <>
            <button type="button" data-community-back={fromHome ? '' : undefined} aria-current={crumbs.length ? undefined : 'page'}
              onClick={onHome}>{home}</button>
            {crumbs.map((crumb, index) => <React.Fragment key={`${index}:${crumb.label}`}>
              <ChevronRight size={12} aria-hidden />
              {index < crumbs.length - 1 && crumb.onPick ? <button type="button" onClick={crumb.onPick}>{crumb.label}</button>
                : <span aria-current={index === crumbs.length - 1 ? 'page' : undefined}>{crumb.label}</span>}
            </React.Fragment>)}
          </>}
        </nav>
        <span className="side-page-fill" />
        {dialog && <button type="button" className="side-page-tool" aria-label={t('assetDrawer.closePlugins')} onClick={dialog.onClose}><X size={16} aria-hidden /></button>}
      </SidePageBar>
      <InSidePage.Provider value={true}>
        <SidePageActions.Provider value={trailing ?? null}>
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
        </SidePageActions.Provider>
      </InSidePage.Provider>
    </div>
  );
}

/** Use the same destinations as My submissions, with each asset's own picker. */
export function usePublishItems(studio = true): CommunityMenuItem[] {
  const t = useT();
  const mark = { size: 17, strokeWidth: 1.7, 'aria-hidden': true } as const;
  /* a film is offered while a plugin makes one of a project (the film library: studio/parts `community.film`) */
  const filmShare = usePart('community.film');
  const word = useWorkText();
  const lang = useLanguage();
  const order = useAssetOrder();
  const material = (kind: Material) => { openWorkLibrary(kind); publishMaterial(kind); };
  return [
    { id: 'pack:media', label: word('filePack'), icon: <FolderClosed {...mark} />, onPick: () => askPublishKind('pack', 'media') },
    {
      id: 'subject', label: word('subject'), icon: <UserRound {...mark} />, onPick: () => shareSubjectOfType(''),
      submenu: placed(SUBJECTS, order.subjects).map(kind => ({
        id: 'subject:' + kind, label: kind === 'brand' ? t('libraryKinds.brand') : typeLabel(kind, t, lang), onPick: () => shareSubjectOfType(kind),
      })),
    },
    {
      id: 'material', label: word('material'), icon: <AssetsIcon size={mark.size} />, onPick: () => openWorkLibrary('template'),
      submenu: placed(MATERIALS, order.materials).map(kind => ({ id: 'material:' + kind, label: t(`libraryKinds.${kind}`), onPick: () => material(kind) })),
    },
    { rule: true } as const,
    {
      id: 'tools', label: word('tools'), icon: <Wrench {...mark} />, onPick: () => askPublishKind('code'),
      submenu: [
        { id: 'skill', label: t('assetDrawer.tab_skills'), icon: <SKILL_ICON {...mark} />, onPick: () => askPublishKind('code', 'skill') },
        { id: 'connector', label: t('works.kind_connector'), icon: <CONNECTOR_ICON {...mark} />, onPick: () => openWorkLibrary('connector') },
        { id: 'plugin', label: t('assetDrawer.tab_plugins'), icon: <PLUGIN_ICON {...mark} />, onPick: () => askPublishKind('code', 'plugin') },
      ],
    },
    ...(filmShare ? [{ id: 'film', label: t('works.choose_film'), icon: <FILM_ICON {...mark} />, onPick: () => askPublishKind('film') }] : []),
    { id: 'tutorial', label: t('works.choose_lesson'), icon: <ARTICLE_ICON {...mark} />, onPick: () => askPublishKind('tutorial') },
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
export function PublishMenu({ label, items, wide = false, page = false, compact = false, local = false }: {
  label: string; items: readonly CommunityMenuItem[]; wide?: boolean;
  /** in a page (the first page's row, a store's bar): a filled pill as the films' Publish */
  page?: boolean;
  /** its mark alone, its words its tip (a store's bar at its narrowest, library/StoreBar) */
  compact?: boolean;
  local?: boolean;
}) {
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number; flipTo: number } | null>(null);
  const close = (escape?: KeyboardEvent) => {
    setAt(null);
    if (escape) trigger.current?.focus({ preventScroll: true });
  };
  /* one thing to publish (a kind's place): it is published at once; its own step asks for an account */
  const first = items[0];
  const only = items.length === 1 && first && 'onPick' in first && !first.submenu ? first : null;
  return (
    <div className={`${styles.publishBox} ${wide ? styles.publishWide : ''}`}>
      <Tooltip label={compact && !at ? label : ''} side="bottom">
        <button ref={trigger} type="button" className={wide ? styles.publishWideButton : page ? styles.publishPage : 'side-page-primary'} data-community-publish data-compact={compact || undefined}
          aria-label={label} {...(only ? {} : { 'aria-haspopup': 'menu' as const, 'aria-expanded': Boolean(at) })}
          onClick={(event) => {
            if (only) { only.onPick(); return; }
            // Local preparation works offline. Each Community action still asks for an account.
            if (!at && !local && !requireAccount('publish', () => trigger.current?.click())) return;
            const box = event.currentTarget.getBoundingClientRect();
            setAt(at ? null : { x: wide ? box.left : box.right, y: box.bottom + 6, flipTo: box.top - 6 });
          }}>
          <Upload size={wide || page ? 15 : 14} strokeWidth={2} aria-hidden />{compact ? null : label}{!compact && (wide || (page && !only)) ? <ChevronDown size={12} strokeWidth={2.2} aria-hidden /> : null}
        </button>
      </Tooltip>
      {at ? <ContextMenu x={at.x} y={at.y} flipTo={at.flipTo} align={wide ? 'start' : 'end'} trigger={trigger}
        className={wide ? '' : styles.publishMenu} items={menuEntries(items, wide)} onClose={close} /> : null}
    </div>
  );
}

/** A page's search and publishing tools. */
export function StoreTools({ search, field, publish }: {
  /** a store's own search (library/StoreSearch), drawn in the search's place */
  field?: React.ReactNode;
  search?: { value: string; onChange: (value: string) => void; placeholder: string; inputRef?: React.Ref<HTMLInputElement>; onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>; onFocus?: () => void } | undefined;
  /** none: nothing of this kind is published here (no Community to publish to, the makers' store) */
  publish?: { label: string; items: readonly CommunityMenuItem[] } | null | undefined;
}) {
  /* nowhere to publish to (no Community service here): no Publish */
  const service = useCommunityService();
  return (
    <div className={styles.tools} data-store-tools="">
      {field ?? null}
      {search ? <SidePageSearch value={search.value} onChange={search.onChange} placeholder={search.placeholder} maxLength={120} {...(search.inputRef ? { inputRef: search.inputRef } : {})}
        {...(search.onKeyDown ? { onKeyDown: search.onKeyDown } : {})} {...(search.onFocus ? { onFocus: search.onFocus } : {})} /> : null}
      {publish && service !== 'unavailable' ? <PublishMenu label={publish.label} items={publish.items} page /> : null}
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
