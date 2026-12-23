/**
 * The Community: everything that can be added to OpenFilm and shared, in a large window of its own (components/
 * LargeDialog, as Settings is), laid out as an app store is. Its side: the search; Mine (the person's plugins and
 * skills, managed as Settings lists things); Featured, where it opens (the shelves a maintainer picked, then some of
 * each kind); the Community's plugins, skills, things for the library and examples (whole projects), each a store page
 * of its own; and at its foot Publish and Add (import a folder or a link, or another catalog to read). A thing added goes back to where it is used (the top right, the conversation, the
 * agent, the library drawer). Opened from the chat's Community button, the OpenFilm menu and links (lib/plugins-window).
 */
import { PICKS_SUB, articleTitle, useArticle } from '@/lib/community-tutorials';
import { useCurrentAccount } from '@/lib/community-profiles';
import { useCommunitySearch } from '@/lib/community-search';
import React from 'react';
import { createPortal } from 'react-dom';
import { Blocks, Bookmark, Clapperboard, Import, LibraryBig, MessagesSquare, Plus, Rss, Sparkles, Trophy, Upload, Users } from 'lucide-react';
import { KindIcon } from './feature-kinds';
import { CategoryIcon } from './library/icons';
import { socialWords } from '@/i18n/social';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import type { Plugin } from '@/lib/plugins';
import { useSidePageHost } from '@/lib/side-page';
import { sideHistory } from '@/lib/side-history';
import { closePlugins, EXAMPLE_PAGE, openPlugins, PLUGIN_CATEGORIES, showPluginsLine, showPluginsPage, usePluginsWindow, type PluginsLine } from '@/lib/plugins-window';
import { CATEGORIES } from '@/lib/plugin-profile';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { LargeDialog, LargeDialogGroup, LargeDialogPlace, LargeDialogSearch } from './LargeDialog';
import { PluginsPane, QuickSearch } from './library/PluginsPane';
import { CommunityFrame, StoreTools, usePublishItems, type CommunityMenuItem } from './CommunityFrame';
import { orderedHomeSections } from '@/lib/community-featured';
import { useCommunityIndexEra, watchCommunity } from '@/lib/community-live';
import { seenFeatured, sourcesApi } from '@/lib/project-sources';

/* the side's marks: thin lines in the text's own colour, as a file browser's side draws its places */
const ICON = { size: 18, strokeWidth: 1.6 } as const;

export function PluginsWindow({ projectId, onWorkbenchOn, onShowWorkbench }: { projectId: string | null; onWorkbenchOn?: (plugin: Plugin) => void; /** an editor's Open */ onShowWorkbench?: (plugin: Plugin) => void }) {
  const t = useT();
  const placeState = usePluginsWindow();
  const { open, line, page, query: asked, sub } = placeState;
  // A repeated sidebar click also produces a new navigation state.
  React.useEffect(() => placeState.open && !placeState.page ? watchCommunity() : undefined, [placeState]);
  const indexEra = useCommunityIndexEra();
  const language = useLanguage();
  const account = useCurrentAccount();
  /* the desktop window draws it as a page right of its sidebar (lib/side-page), else it is a window of its own */
  const host = useSidePageHost();
  /* the order the first page shows its shelves in, as published in Admin: the chips over them follow it */
  const [homeOrder, setHomeOrder] = React.useState<readonly string[] | undefined>(() => seenFeatured()?.homeOrder);
  React.useEffect(() => {
    if (!open) return undefined;
    let live = true;
    void sourcesApi.featured().then((f) => { if (live) setHomeOrder(f.homeOrder); });
    return () => { live = false; };
  }, [open, indexEra]);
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
  const results = useCommunitySearch(open ? (host && menuOpen ? query : committed).trim() : '');
  /* a store's search (River, 2026-12-07: no search or Publish in the window's top bar, they belong to each page): in the
     plugins', skills', assets' and creators' stores a field of the store's own page (library/StoreSearch) shows the
     store's matches as it is typed and narrows the store to them on Enter or 查看全部结果 (River, 2026-12-08), let go
     when another store is shown */
  const storePlace = line === 'assets' || line.startsWith('kind:') ? 'assets' : line;
  const [storeQuery, setStoreQuery] = React.useState('');
  React.useEffect(() => { setStoreQuery(''); }, [storePlace]);
  React.useEffect(() => { if (open) { setQuery(asked ?? ''); setCommitted(asked ?? ''); setMenuOpen(false); } }, [open, asked]);
  /* where it is, for the sidebar pages' one history (lib/side-history: Back and Forward in the window's corner); taken back to
     a place by it */
  React.useEffect(() => { if (open && host) sideHistory.here({ page: 'community', line, item: page, sub: sub ?? null }); }, [open, host, line, page, sub]);
  React.useEffect(() => sideHistory.register('community', (spot) => {
    if (spot.page !== 'community') return;
    setQuery(''); setCommitted(''); setMenuOpen(false);
    openPlugins({ line: spot.line, page: spot.item, sub: spot.sub });
  }), []);
  /* the field the quick results hang under (a hook: before anything returns early) */
  const searchAnchor = React.useCallback(() => search.current?.closest('label') ?? null, []);
  const publishItems = usePublishItems();
  /* Studio in a browser has no Community (lib/plugins-window: its ways in say what the desktop app adds) */
  if (!open || !studioHost) return null;
  const importAny = studioHost?.skills?.add;
  const place = (to: PluginsLine, icon: React.ReactNode, name: string, active = line === to) => (
    <LargeDialogPlace key={to} icon={icon} active={active} onClick={() => showPluginsLine(to)}>{name}</LargeDialogPlace>
  );
  /* adding what is elsewhere: a folder or a link (its kind is read from what it is), or another catalog to read */
  const addItems = (): ContextMenuEntry[] => [
    ...(importAny ? [{ id: 'import', label: t('assetDrawer.importAny'), icon: <Import size={15} />, onSelect: importAny }] : []),
    { id: 'sources', label: t('assetDrawer.sourcesManage'), note: t('assetDrawer.sourcesLine'), icon: <Rss size={15} />, onSelect: () => showPluginsLine('sources') },
  ];
  const addMenu = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ x: r.left, y: r.top, items: addItems() });
  };
  /* drawn afresh for another account in use: who the person is, what they follow and like are that account's */
  /* the stores whose page has a search of its own (the films' is the films page's) */
  const ownPage = line === 'me' || line === 'studio' || line === 'publish' || line === 'write' || line.startsWith('write:') || line.startsWith('film-publish:') || line.startsWith('code-publish:') || line.startsWith('pack-publish:');
  const storeWord = ownPage ? undefined : ({ plugins: 'stores.searchPlugins', skills: 'stores.searchSkills', assets: 'stores.searchAssets', creators: 'stores.searchCreators' } as Record<string, string>)[storePlace];
  /* what was asked for is looked for in the store itself: from a sort of the skills or of the assets, back to its front */
  const onStoreSearch = (value: string) => {
    setStoreQuery(value);
    if (value.trim() && ((storePlace === 'skills' && sub) || line.startsWith('kind:'))) showPluginsLine(storePlace as PluginsLine);
  };
  const pane = <PluginsPane key={account ?? ''} line={line} sub={sub ?? null} query={committed} onQuery={(value) => { setQuery(value); setCommitted(value); }} projectId={projectId} opened={page} onOpen={showPluginsPage} onPageTitle={setPageTitle} onWorkTitle={setWorkTitle}
    searchResults={results} {...(storeWord ? { storeSearch: { value: storeQuery, onChange: onStoreSearch, placeholder: t(storeWord) } } : {})}
    {...(onWorkbenchOn ? { onWorkbenchOn } : {})} onShowWorkbench={onShowWorkbench} />;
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

  /* in the desktop sidebar's page: the Community's own frame (components/CommunityFrame): the way in a bar at the top;
     the places as chips with the Community's search and Publish at their right, in the order the first page shows its shelves (as published in
     Admin; else the films, the posts, the plugins, the skills, the assets, the makers, the model leaderboard). What the person bookmarked or liked is no place here: it is on their own profile (个人主页 › 收藏 / 点赞),
     as other social sites keep it */
  if (host) {
    /* a post being written is in the Posts (their chip lit, their crumb over it) */
    const shown = line === 'assets' || line.startsWith('kind:') ? 'assets' : line === 'write' ? 'tutorials' : line;
    const names: Record<string, string> = {
      mine: t('communityHome.saved'), tutorials: t('communityHome.tutorials'), examples: t('communityHome.examples'),
      skills: t('assetDrawer.tab_skills'), plugins: t('assetDrawer.tab_plugins'), benchmark: t('communityHome.benchmark'),
      'kind:template': t('communityHome.templates'), assets: t('communityHome.assets'), 'kind:music': t('communityHome.music'),
      creators: t('communityHome.creators'), sources: t('assetDrawer.sourcesManage'),
    };
    /* the person's own pages are not places of the Community: their bar is the way down from their profile alone, as
       the projects' and the library's bars are, with no search and no Publish over them (the page has its own). The
       creator studio is entered from the profile, so it hangs under it: 个人主页 › 创作者中心 › 作品 › a work */
    const own = line === 'me' || line === 'studio' || line === 'publish' || line.startsWith('write:') || line.startsWith('film-publish:') || line.startsWith('code-publish:') || line.startsWith('pack-publish:') ? t('communityHome.profile') : null;
    const studioWay = line.startsWith('write:') ? [{ label: t('studio.title'), onPick: () => showPluginsLine('studio') }, { label: t('studio.works'), onPick: () => showPluginsLine('publish') }, { label: t('works.choose_lesson') }]
      : line.startsWith('film-publish:') ? [{ label: t('studio.title'), onPick: () => showPluginsLine('studio') }, ...(line.startsWith('film-publish:@') ? [{ label: t('studio.works'), onPick: () => showPluginsLine('publish') }, { label: t('filmPublish.editTitle') }] : [{ label: t('publishGuide.publish_film') }])]
      : line.startsWith('code-publish:') ? [{ label: t('studio.title'), onPick: () => showPluginsLine('studio') }, { label: t('publish.titleCode') }]
      : line.startsWith('pack-publish:') ? [{ label: t('studio.title'), onPick: () => showPluginsLine('studio') }, { label: t('publish.titlePack') }]
      : line === 'studio' || line === 'publish' ? [
      { label: t('studio.title'), onPick: () => showPluginsLine('studio') },
      ...(line === 'publish' ? [{ label: t('studio.works'), onPick: () => showPluginsLine('publish') }] : sub === 'comments' || sub === 'followers' || sub === 'collections' ? [{ label: t(`studio.${sub}`), onPick: () => showPluginsLine('studio', sub) }]
        : sub?.startsWith('guide') ? [{ label: t('studio.guide'), onPick: () => showPluginsLine('studio', 'guide') }] : []),
      ...(line === 'publish' && sub ? [{ label: workTitle ?? t('desktopNavigation.libDetails'), onPick: () => showPluginsLine('publish', sub) }] : []),
    ] : [];
    const standalone = line === 'studio' || line === 'publish';
    const step = sub?.split(':')[1];
    const socialCrumb = line === 'studio' && sub?.startsWith('social:') && step ?
      [{ label: step === 'accounts' || step === 'analytics' || step === 'choose' || step === 'review' ? socialWords(language)(step)
        : step === 'works' ? t('studio.works') : socialWords(language)('distribute') }] : [];
    const where = line.startsWith('author:') ? `@${line.slice('author:'.length)}` : names[shown];
    const kindLabel = (kind: string) => (kind === 'media' ? t('communityHome.mediaKind') : t(`assetDrawer.cat_${kind}`));
    /* a sort of a store's things (素材's kind; 插件's editors or connectors; 技能's job, or all of them): its crumb under the store */
    const pluginSort = line === 'plugins' ? PLUGIN_CATEGORIES.find(({ key }) => key === sub) : undefined;
    const below = line.startsWith('kind:') ? kindLabel(line.slice('kind:'.length))
      : pluginSort ? t(pluginSort.title)
      : line === 'skills' && sub === 'all' ? t('assetDrawer.allItems')
      : line === 'skills' && CATEGORIES.some((c) => c === sub) ? t(`assetDrawer.skillCat_${sub}`) : undefined;
    const mark = { size: 16, strokeWidth: 1.7, 'aria-hidden': true } as const;
    /* each place its own colour, on its chip's mark and on the chip while it is shown */
    /* a place picked: the search, if any, is put away (the place is shown whole) */
    const leaveSearch = () => { setQuery(''); setCommitted(''); setMenuOpen(false); };
    const chip = (id: PluginsLine, icon: React.ReactNode, menu?: CommunityMenuItem[]) => ({ id, label: names[id] ?? id, icon, on: !page && !committed && shown === id, onPick: () => { leaveSearch(); showPluginsLine(id); }, ...(menu ? { menu } : {}) });
    /* each shelf of the first page, the chip of its place */
    const places: Record<string, ReturnType<typeof chip>> = {
      films: chip('examples', <Clapperboard {...mark} />), posts: chip('tutorials', <MessagesSquare {...mark} />),
      plugins: chip('plugins', <Blocks {...mark} />), skills: chip('skills', <KindIcon kind="skills" size={mark.size} />),
      /* 素材 opens its page, its kinds the tabs over it, as 插件 and 技能 (River: no menu under it) */
      assets: chip('assets', <CategoryIcon id="media" on={false} size={mark.size} />), creators: chip('creators', <Users {...mark} />), benchmark: chip('benchmark', <Trophy {...mark} />),
    };
    /* the Community's search and Publish: at the right of the first page's places, and over what a search found */
    const homeTools = (
      <StoreTools search={{ value: query, onChange: onSearch, placeholder: t('desktopNavigation.communitySearch'), inputRef: search, onKeyDown: searchKeys, onFocus: () => { if (query.trim()) setMenuOpen(true); } }}
        publish={{ label: t('communityHome.publishShort'), items: publishItems }} />
    );
    return createPortal(
      <LargeDialog embedded label={t('assetDrawer.pluginsWindow')} closeLabel={t('assetDrawer.closePlugins')} onClose={closePlugins}
        onEscape={() => { if (menuOpen) { setMenuOpen(false); return true; } if (page) { showPluginsPage(null); return true; } if (committed) { leaveSearch(); return true; } return false; }}>
        <CommunityFrame home={standalone ? t('studio.title') : own ?? t('assetDrawer.pluginsWindow')} bare={own !== null || line === 'write'}
          /* one's own page: back to it from a work opened in it (a film, a pack, a skill), which stays in it */
          onHome={() => { leaveSearch(); if (standalone) showPluginsLine('studio'); else if (own !== null) { if (line === 'me') showPluginsPage(null); else showPluginsLine('me'); } else showPluginsLine('featured'); }}
          crumbs={own !== null ? [...(standalone ? studioWay.slice(1) : studioWay), ...socialCrumb, ...(page ? [{ label: pageTitle ?? t('desktopNavigation.libDetails') }] : [])]
            : committed && !page ? [{ label: t('communityHome.searchCrumb') }]
            : [
              /* the place (all of it: a sort of it and a page put away), the sort of it, the page: each a way back up */
              ...(where && line !== 'featured' ? [{ label: where, onPick: () => { leaveSearch(); showPluginsLine(line.startsWith('author:') ? line : shown); } }] : []),
              ...(line === 'tutorials' && sub ? [{ label: sub === PICKS_SUB ? t('articles.picked') : article ? articleTitle(article, language) : t('desktopNavigation.libDetails') }] : []),
              /* a post being written: under the Posts, where it will be */
              ...(line === 'write' ? [{ label: t('articles.writeArticle') }] : []),
              ...(below ? [{ label: below, onPick: () => { leaveSearch(); showPluginsLine(line, line.startsWith('kind:') ? null : sub ?? null); } }] : []),
              ...(page ? [{ label: pageTitle ?? t('desktopNavigation.libDetails') }] : []),
            ]}
          tools={homeTools}
          chips={orderedHomeSections(Object.keys(places), homeOrder).flatMap((id) => (places[id] ? [places[id]] : []))}
          trailing={committed && !page && own === null ? homeTools : line === 'mine' || line === 'sources' ? (
            <button type="button" className="flex h-9 items-center gap-2 rounded-[8px] border border-[color-mix(in_srgb,var(--text)_16%,transparent)] px-3.5 text-[13px] text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)]" aria-haspopup="menu" data-community-add
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 6, items: addItems() }); }}>
              <Plus size={14} strokeWidth={2} aria-hidden />{t('communityHome.add')}
            </button>
          ) : undefined}>
          {pane}
        </CommunityFrame>
        {/* what is typed, found as it is typed, under the field */}
        {menuOpen && query.trim() ? <QuickSearch anchor={searchAnchor} results={results} projectId={projectId} onSeeAll={commit}
          onClose={(picked) => { setMenuOpen(false); if (picked) leaveSearch(); }} /> : null}
        {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" items={menu.items} onClose={() => setMenu(null)} /> : null}
      </LargeDialog>, host);
  }
  const community = (
    <LargeDialog label={t('assetDrawer.pluginsWindow')} closeLabel={t('assetDrawer.closePlugins')} onClose={closePlugins}
      {...(page?.startsWith(EXAMPLE_PAGE) ? {} : { focusFirst: search })}
      onEscape={() => { if (!page) return false; showPluginsPage(null); return true; }}
      side={(
        <>
          <LargeDialogSearch ref={search} value={query} placeholder={t('assetDrawer.featuresSearch')} onChange={onSearch} />
          {/* what the person bookmarked here (what they have is the Library's) */}
          <LargeDialogGroup>
            {place('mine', <Bookmark {...ICON} />, t('communityHome.saved'))}
          </LargeDialogGroup>
          {/* the Community: what it puts forward, then its plugins, its skills, its things for the library (a kind each on that page) */}
          <LargeDialogGroup title={t('assetDrawer.pluginsWindow')}>
            {place('featured', <Sparkles {...ICON} />, t('assetDrawer.place_featured'))}
            {place('examples', <Clapperboard {...ICON} />, t('communityHome.films'))}
            {place('tutorials', <MessagesSquare {...ICON} />, t('communityHome.tutorials'))}
            {place('plugins', <Blocks {...ICON} />, t('assetDrawer.tab_plugins'))}
            {place('skills', <KindIcon kind="skills" />, t('assetDrawer.tab_skills'))}
            {place('assets', <LibraryBig {...ICON} />, t('assetDrawer.tab_assets'), line === 'assets' || line.startsWith('kind:'))}
            {place('creators', <Users {...ICON} />, t('communityHome.creators'))}
            {place('benchmark', <Trophy {...ICON} />, t('communityHome.benchmark'))}
          </LargeDialogGroup>
          {/* sharing what one made; adding what is elsewhere */}
          <div className="mt-auto flex flex-col gap-0.5 border-t border-[var(--border)] pt-3">
            {place('publish', <Upload {...ICON} />, t('assetDrawer.place_publish'))}
            <LargeDialogPlace icon={<Plus {...ICON} />} active={line === 'sources'} onClick={addMenu}>{t('assetDrawer.addMenu')}</LargeDialogPlace>
          </div>
          {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}
        </>
      )}>
      {pane}
    </LargeDialog>
  );
  return community;
}
