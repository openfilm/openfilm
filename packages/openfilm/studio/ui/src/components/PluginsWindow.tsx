/** The same Community frame is mounted in the desktop sidebar host or in a stand-alone window. */
import { PICKS_SUB, articleTitle, useArticle } from '@/lib/community-tutorials';
import { useCurrentAccount } from '@/lib/community-profiles';
import { useCommunitySearch } from '@/lib/community-search';
import React from 'react';
import { createPortal } from 'react-dom';
import { Import, Plus, Rss, Trophy, Upload, Users } from 'lucide-react';
import { ARTICLE_ICON, FILM_ICON } from './feature-kinds';
import { PluginsPane, QuickSearch } from './library/LazyPluginsPane';
import { workFilterForFocus } from './library/my-works';
import { usePackText } from '@/i18n/media-packs';
import { socialWords } from '@/i18n/social';
import { useLanguage, useT } from '@/i18n';
import { festivalPrefix, listedOffer, useFestival } from './festival/campaign';
import { getEvent, entryName } from './festival/catalog';
import { inLanguage, useActivities } from '@/lib/activities';
import { studioHost } from '@/lib/host';
import type { Plugin } from '@/lib/plugins';
import { useSidePageHost } from '@/lib/side-page';
import { sideHistory } from '@/lib/side-history';
import { closePlugins, openPlugins, showPluginsLine, showPluginsPage, usePluginsWindow, type PluginsLine } from '@/lib/plugins-window';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { LargeDialog } from './LargeDialog';
import { CommunityFrame, StoreTools, usePublishItems } from './CommunityFrame';
import { watchCommunity } from '@/lib/community-live';

const ICON = { size: 16, strokeWidth: 1.7, 'aria-hidden': true } as const;

export function PluginsWindow({ projectId, onShowWorkbench }: { projectId: string | null; /** an editor's Open */ onShowWorkbench?: (plugin: Plugin) => void }) {
  const festivalState = useFestival();
  const t = useT();
  const packText = usePackText();
  const placeState = usePluginsWindow();
  const { open, line, page, query: asked, sub, fromHome } = placeState;
  // A repeated sidebar click also produces a new navigation state.
  React.useEffect(() => placeState.open && !placeState.page ? watchCommunity() : undefined, [placeState]);
  const language = useLanguage();
  const activities = useActivities();
  const account = useCurrentAccount();
  /* the desktop window draws it as a page right of its sidebar (lib/side-page), else it is a window of its own */
  const host = useSidePageHost();
  const [query, setQuery] = React.useState('');
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  /* the name of the page shown (a pack's, a film's), the way's last word */
  const [pageTitle, setPageTitle] = React.useState<string | null>(null);
  /* the name of the work opened in the creator studio's Works (`publish` and a work), the last level of the way to it */
  const [workTitle, setWorkTitle] = React.useState<string | null>(null);
  /* the article read (the Articles line's sub-level, `<owner>/<name>`), its title the way's last word */
  const article = useArticle(open && line === 'tutorials' ? sub : null);
  const search = React.useRef<HTMLInputElement>(null);
  /* the search: what is typed (`query`, its quick results under the field while `menuOpen`), and what was asked for
     with Enter or "See all results" (`committed`: the page of everything that matches) */
  const [committed, setCommitted] = React.useState('');
  const [menuOpen, setMenuOpen] = React.useState(false);
  const results = useCommunitySearch(open ? (menuOpen ? query : committed).trim() : '');
  const creatorQuery = line === 'creators' ? fromHome?.query ?? '' : '';
  const [storeQuery, setStoreQuery] = React.useState(creatorQuery);
  React.useEffect(() => { setStoreQuery(creatorQuery); }, [line, creatorQuery]);
  React.useEffect(() => {
    if (!open) return;
    setQuery(asked ?? ''); setCommitted(asked ?? ''); setMenuOpen(false);
  }, [open, asked]);
  /* where it is, for the sidebar pages' one history (lib/side-history: Back and Forward in the window's corner); taken back to
     a place by it */
  React.useEffect(() => { if (open && host) sideHistory.here({ page: 'community', line, item: page, sub: sub ?? null, fromHome }); }, [open, host, line, page, sub, fromHome]);
  React.useEffect(() => sideHistory.register('community', (spot) => {
    if (spot.page !== 'community') return;
    setQuery(''); setCommitted(''); setMenuOpen(false);
    openPlugins({ line: spot.line, page: spot.item, sub: spot.sub, fromHome: spot.fromHome });
  }), []);
  /* the field the quick results hang under (a hook: before anything returns early) */
  const searchAnchor = React.useCallback(() => search.current?.closest('label') ?? null, []);
  const publishItems = usePublishItems();
  /* Studio in a browser has no Community (lib/plugins-window: its ways in say what the desktop app adds) */
  if (!open || !studioHost) return null;
  const importAny = studioHost?.skills?.add;
  /* adding what is elsewhere: a folder or a link (its kind is read from what it is), or another catalog to read */
  const addItems = (): ContextMenuEntry[] => [
    ...(importAny ? [{ id: 'import', label: t('assetDrawer.importAny'), icon: <Import size={15} />, onSelect: importAny }] : []),
    { id: 'sources', label: t('assetDrawer.sourcesManage'), note: t('assetDrawer.sourcesLine'), icon: <Rss size={15} />, onSelect: () => showPluginsLine('sources') },
  ];
  /* drawn afresh for another account in use: who the person is, what they follow and like are that account's */
  const pane = <React.Suspense fallback={null}><PluginsPane key={account ?? ''} line={line} sub={sub ?? null} query={committed} onQuery={(value) => { setQuery(value); setCommitted(value); }} projectId={projectId} opened={page} onOpen={showPluginsPage} onPageTitle={setPageTitle} onWorkTitle={setWorkTitle}
    searchResults={results} {...(line === 'creators' ? { storeSearch: { value: storeQuery, onChange: setStoreQuery, placeholder: t('stores.searchCreators') } } : {})}
    onShowWorkbench={onShowWorkbench} /></React.Suspense>;
  const onSearch = (value: string) => { setQuery(value); setMenuOpen(Boolean(value.trim())); if (!value.trim()) setCommitted(''); };
  /* everything that matches, on a page of its own */
  const commit = () => {
    const words = query.trim();
    if (!words) return;
    setCommitted(words); setMenuOpen(false);
    if (page) showPluginsPage(null);
    search.current?.blur();
  };
  const searchKeys = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); commit(); }
    else if (event.key === 'ArrowDown' && menuOpen) { event.preventDefault(); document.querySelector<HTMLElement>('[data-community-search-menu] [data-search-row]')?.focus(); }
    /* Esc: the quick results put away first, then (the field's own) what is typed */
    else if (event.key === 'Escape' && menuOpen) { event.preventDefault(); setMenuOpen(false); }
  };

  const shown = line === 'write' ? 'tutorials' : line.startsWith('activity:') ? 'activities' : line;
  const names: Record<string, string> = {
    tutorials: t('articles.title'), examples: t('communityHome.examples'),
    benchmark: t('communityHome.benchmark'),
    creators: t('communityHome.creators'), activities: t('activity.title'), sources: t('assetDrawer.sourcesManage'),
  };
  /* the person's own pages are not places of the Community: their bar is the way down from their profile alone, as
     the projects' and the library's bars are, with no search and no Publish over them (the page has its own). The
     creator studio is entered from the profile, so it hangs under it: 个人主页 › 创作者中心 › 作品 › a work */
  const own = line === 'me' || line === 'studio' || line === 'publish' || line.startsWith('write:') || line.startsWith('film-publish:') || line.startsWith('code-publish:') || line.startsWith('pack-publish:') ? t('communityHome.profile') : null;
  const studioWay = line.startsWith('write:') ? [{ label: t('studio.title'), onPick: () => showPluginsLine('studio') }, { label: t('studio.works'), onPick: () => showPluginsLine('publish') }, { label: t('works.choose_lesson') }]
    : line.startsWith('film-publish:') ? [{ label: t('studio.title'), onPick: () => showPluginsLine('studio') }, ...(line.startsWith('film-publish:@') ? [{ label: t('studio.works'), onPick: () => showPluginsLine('publish') }, { label: t('filmPublish.editTitle') }] : [{ label: t('publishGuide.publish_film') }])]
    : line.startsWith('code-publish:') ? [{ label: t('studio.title'), onPick: () => showPluginsLine('studio') }, { label: t('publish.titleCode') }]
    : line.startsWith('pack-publish:') ? [{ label: t('studio.title'), onPick: () => showPluginsLine('studio') }, { label: sub === 'media' || sub?.startsWith('packs/') ? packText('contribute') : t('publish.titlePack') }]
    : line === 'studio' || line === 'publish' ? [
    { label: t('studio.title'), onPick: () => showPluginsLine('studio') },
    ...(line === 'publish' ? [{ label: packText('mine'), onPick: () => showPluginsLine('publish') }] : sub === 'comments' || sub === 'followers' || sub === 'collections' ? [{ label: t(`studio.${sub}`), onPick: () => showPluginsLine('studio', sub) }]
      : sub?.startsWith('guide') ? [{ label: t('studio.guide'), onPick: () => showPluginsLine('studio', 'guide') }] : []),
    ...(line === 'publish' && sub && !workFilterForFocus(sub) ? [{ label: workTitle ?? t('desktopNavigation.libDetails'), onPick: () => showPluginsLine('publish', sub) }] : []),
  ] : [];
  const root = own ?? t(line === 'tools' ? 'desktopNavigation.libToolsHead' : 'desktopNavigation.create');
  const standalone = line === 'studio' || line === 'publish';
  const step = sub?.split(':')[1];
  const socialCrumb = line === 'studio' && sub?.startsWith('social:') && step ?
    [{ label: step === 'accounts' || step === 'analytics' || step === 'choose' || step === 'review' ? socialWords(language)(step)
      : step === 'works' ? t('studio.works') : socialWords(language)('distribute') }] : [];
  const author = line.startsWith('author:') ? line.slice('author:'.length) : null;
  const category = author ? 'creators' : shown;
  const activity = line.startsWith('activity:') ? activities?.find(({ id }) => line === `activity:${id}`) : undefined;
  const festivalId = line.startsWith('activity:' + festivalPrefix) ? line.slice('activity:'.length + festivalPrefix.length) : null;
  const festival = festivalId && listedOffer(festivalId, festivalState) ? getEvent(festivalId, language !== 'zh-CN') : undefined;
  const where = names[category];
  const below = line !== 'tools' ? undefined : sub === 'skills' ? t('desktopNavigation.libSkills')
    : sub === 'connectors' ? t('desktopNavigation.libConnectors') : sub === 'editors' ? t('assetDrawer.tab_plugins') : undefined;
  const leaveSearch = () => { setQuery(''); setCommitted(''); setMenuOpen(false); };
  const goHome = () => {
    leaveSearch();
    if (standalone) showPluginsLine('studio');
    else if (line === 'me') showPluginsPage(null);
    else if (own !== null) showPluginsLine('me');
    else if (!host || line === 'tools') closePlugins();
    else sideHistory.backToHome();
  };
  const homeTools = {
    search: { value: query, onChange: onSearch, placeholder: t('desktopNavigation.communitySearch'), inputRef: search, onKeyDown: searchKeys, onFocus: () => { if (query.trim()) setMenuOpen(true); } },
    publish: { label: t('communityHome.publishShort'), items: publishItems },
  };
  const place = (to: PluginsLine, icon: React.ReactNode, label: string): ContextMenuEntry => ({
    id: to, icon, label, checked: shown === to,
    onSelect: () => { leaveSearch(); showPluginsLine(to); },
  });
  const dialog = host ? undefined : {
    onClose: closePlugins,
    places: [
      place('examples', <FILM_ICON {...ICON} />, t('communityHome.films')),
      place('tutorials', <ARTICLE_ICON {...ICON} />, t('articles.title')),
      place('creators', <Users {...ICON} />, t('communityHome.creators')),
      place('benchmark', <Trophy {...ICON} />, t('communityHome.benchmark')),
      { id: 'actions', separator: true },
      place('publish', <Upload {...ICON} />, t('assetDrawer.place_publish')),
      ...addItems(),
    ] satisfies ContextMenuEntry[],
  };
  const community = (
    <LargeDialog embedded={Boolean(host)} noClose label={root} closeLabel={t('assetDrawer.closePlugins')} onClose={host && fromHome && !page ? sideHistory.backToHome : closePlugins}
      onEscape={() => { if (menuOpen) { setMenuOpen(false); return true; } if (page) { showPluginsPage(null); return true; } if (committed) { leaveSearch(); return true; } return false; }}>
      <CommunityFrame dialog={dialog} home={standalone ? t('studio.title') : root} bare={own !== null || line === 'write'}
        onHome={goHome} fromHome={own === null && line !== 'tools'}
        crumbs={own !== null ? [...(standalone ? studioWay.slice(1) : studioWay), ...socialCrumb, ...(page ? [{ label: pageTitle ?? t('desktopNavigation.libDetails') }] : [])]
          : committed && !page ? [{ label: t('communityHome.searchCrumb') }]
          : [
            /* the place (all of it: a sort of it and a page put away), the sort of it, the page: each a way back up */
            ...(where ? [{ label: where, onPick: () => { leaveSearch(); showPluginsLine(category); } }] : []),
            ...(line.startsWith('activity:') ? [{ label: festival ? entryName(festival) : activity ? inLanguage(activity.title, language) : t('desktopNavigation.libDetails') }] : []),
            ...(author ? [{ label: `@${author}`, onPick: () => showPluginsLine(line) }] : []),
            ...(line === 'tutorials' && sub ? [{ label: sub === PICKS_SUB ? t('articles.picked') : article ? articleTitle(article, language) : t('desktopNavigation.libDetails') }] : []),
            /* a post being written: under the Posts, where it will be */
            ...(line === 'write' ? [{ label: t('articles.writeArticle') }] : []),
            ...(below ? [{ label: below, onPick: () => { leaveSearch(); showPluginsLine(line, sub ?? null); } }] : []),
            ...(page ? [{ label: pageTitle ?? t('desktopNavigation.libDetails') }] : []),
          ]}
        trailing={committed && !page && own === null ? <StoreTools {...homeTools} /> : line === 'sources' ? (
          <button type="button" className="flex h-9 items-center gap-2 rounded-[8px] border border-[color-mix(in_srgb,var(--text)_16%,transparent)] px-3.5 text-[13px] text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)]" aria-haspopup="menu" data-community-add
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 6, items: addItems() }); }}>
            <Plus size={14} strokeWidth={2} aria-hidden />{t('communityHome.add')}
          </button>
        ) : undefined}>
        {pane}
      </CommunityFrame>
      {/* what is typed, found as it is typed, under the field */}
      {menuOpen && query.trim() ? <React.Suspense fallback={null}><QuickSearch anchor={searchAnchor} results={results} onSeeAll={commit}
        onClose={(picked) => { setMenuOpen(false); if (picked) leaveSearch(); }} /></React.Suspense> : null}
      {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" items={menu.items} onClose={() => setMenu(null)} /> : null}
    </LargeDialog>
  );
  return host ? createPortal(community, host) : community;
}
