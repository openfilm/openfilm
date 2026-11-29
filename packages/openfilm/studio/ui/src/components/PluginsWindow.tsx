/**
 * The Community: everything that can be added to OpenFilm and shared, in a large window of its own (components/
 * LargeDialog, as Settings is), laid out as an app store is. Its side: the search; Mine (the person's plugins and
 * skills, managed as Settings lists things); Featured, where it opens (the shelves a maintainer picked, then some of
 * each kind); the Community's plugins, skills, things for the library and examples (whole projects), each a store page
 * of its own; and at its foot Publish and Add (import a folder or a link, or another catalog to read). A thing added goes back to where it is used (the top right, the conversation, the
 * agent, the library drawer). Opened from the chat's Community button, the OpenFilm menu and links (lib/plugins-window).
 */
import { useCommunityService } from '@/lib/community-service';
import { useCurrentAccount } from '@/lib/community-profiles';
import React from 'react';
import { createPortal } from 'react-dom';
import { Blocks, Bookmark, Clapperboard, BookOpenText, GraduationCap, Import, LibraryBig, Plus, Rss, Sparkles, Trophy, Upload, Users } from 'lucide-react';
import { CategoryIcon } from './library/icons';
import { useLanguage, useT } from '@/i18n';
import { articleTitle, useArticle } from '@/lib/community-tutorials';
import { studioHost } from '@/lib/host';
import type { Plugin } from '@/lib/plugins';
import { useSidePageHost } from '@/lib/side-page';
import { sideHistory } from '@/lib/side-history';
import { closePlugins, openPlugins, showPluginsLine, showPluginsPage, usePluginsWindow, type PluginsLine } from '@/lib/plugins-window';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { LargeDialog, LargeDialogGroup, LargeDialogPlace, LargeDialogSearch } from './LargeDialog';
import { PluginsPane, QuickSearch } from './library/PluginsPane';
import { CommunityFrame, usePublishItems, type CommunityMenuItem } from './CommunityFrame';
import { CATEGORIES } from '@/lib/plugin-profile';

/* the side's marks: thin lines in the text's own colour, as a file browser's side draws its places */
const ICON = { size: 18, strokeWidth: 1.6 } as const;

export function PluginsWindow({ projectId, onWorkbenchOn }: { projectId: string | null; onWorkbenchOn?: (plugin: Plugin) => void }) {
  const t = useT();
  const { open, line, page, query: asked, sub } = usePluginsWindow();
  const language = useLanguage();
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
  React.useEffect(() => { if (open) { setQuery(asked ?? ''); setCommitted(asked ?? ''); setMenuOpen(false); } }, [open, asked]);
  /* where it is, for the sidebar pages' one history (lib/side-history: Back and Forward in the window's corner); taken back to
     a place by it */
  React.useEffect(() => { if (open && host) sideHistory.here({ page: 'community', line, item: page, sub: sub ?? null }); }, [open, host, line, page, sub]);
  React.useEffect(() => sideHistory.register('community', (spot) => {
    if (spot.page !== 'community') return;
    setQuery(''); setCommitted(''); setMenuOpen(false);
    openPlugins({ line: spot.line, page: spot.item, sub: spot.sub });
  }), []);
  /* ⌘F (Ctrl+F) in the desktop's Community page: to its search (it is not put there on its own as the page opens) */
  React.useEffect(() => {
    if (!open || !host) return undefined;
    const press = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'f' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.defaultPrevented) return;
      event.preventDefault();
      search.current?.focus();
      search.current?.select();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [open, host]);
  /* the field the quick results hang under (a hook: before anything returns early) */
  const searchAnchor = React.useCallback(() => search.current?.closest('label') ?? null, []);
  /* what needs the Community's service is not offered where there is none */
  const service = useCommunityService();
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
  const pane = <PluginsPane key={account ?? ''} line={line} sub={sub ?? null} query={committed} onQuery={(value) => { setQuery(value); setCommitted(value); }} projectId={projectId} opened={page} onOpen={showPluginsPage} onPageTitle={setPageTitle} onWorkTitle={setWorkTitle}
    {...(onWorkbenchOn ? { onWorkbenchOn } : {})} />;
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

  /* in the desktop sidebar's page: the Community's own frame (components/CommunityFrame): the way, the search and
     Publish in a bar at the top; the places as chips: the tutorials, then what people
     publish in the order the Community lists it everywhere (films, plugins, skills, assets), the makers, the model
     leaderboard. What the person bookmarked or liked is no place here: it is on their own profile (个人主页 › 收藏 / 点赞),
     as other social sites keep it */
  if (host) {
    const shown = line === 'assets' || line.startsWith('kind:') ? 'assets' : line;
    const names: Record<string, string> = {
      mine: t('communityHome.saved'), tutorials: t('communityHome.tutorials'), examples: t('communityHome.examples'),
      skills: t('assetDrawer.tab_skills'), plugins: t('assetDrawer.tab_plugins'), benchmark: t('communityHome.benchmark'),
      'kind:template': t('communityHome.templates'), assets: t('communityHome.assets'), 'kind:music': t('communityHome.music'),
      creators: t('communityHome.creators'), sources: t('assetDrawer.sourcesManage'),
    };
    /* the person's own pages are not places of the Community: their bar is the way down from their profile alone, as
       the projects' and the library's bars are, with no search and no Publish over them (the page has its own). The
       creator studio is entered from the profile, so it hangs under it: 个人主页 › 创作者中心 › 作品 › a work */
    const own = line === 'me' || line === 'studio' || line === 'publish' || line === 'write' || line.startsWith('film-publish:') ? t('communityHome.profile') : null;
    const studioWay = line === 'write' ? [{ label: t('studio.title'), onPick: () => showPluginsLine('studio') }, { label: t('works.choose_lesson') }]
      : line.startsWith('film-publish:') ? [{ label: t('studio.title'), onPick: () => showPluginsLine('studio') }, { label: t('works.choose_film') }]
      : line === 'studio' || line === 'publish' ? [
      { label: t('studio.title'), onPick: () => showPluginsLine('studio') },
      ...(line === 'publish' ? [{ label: t('studio.works'), onPick: () => showPluginsLine('publish') }] : sub === 'comments' || sub === 'followers' ? [{ label: t(`studio.${sub}`), onPick: () => showPluginsLine('studio', sub) }]
        : sub?.startsWith('guide') ? [{ label: t('studio.guide'), onPick: () => showPluginsLine('studio', 'guide') }] : []),
      ...(line === 'publish' && sub ? [{ label: workTitle ?? t('desktopNavigation.libDetails'), onPick: () => showPluginsLine('publish', sub) }] : []),
    ] : [];
    const where = line.startsWith('author:') ? `@${line.slice('author:'.length)}` : names[shown];
    const kindLabel = (kind: string) => (kind === 'media' ? t('communityHome.mediaKind') : t(`assetDrawer.cat_${kind}`));
    const subNames: Record<string, string> = { editors: t('assetDrawer.shelfEditors'), connectors: t('assetDrawer.shelfConnectors'), services: t('assetDrawer.shelfServices'), models: t('assetDrawer.shelfModels') };
    const below = line.startsWith('kind:') ? kindLabel(line.slice('kind:'.length))
      : sub && line === 'plugins' ? subNames[sub] : sub && line === 'skills' && (CATEGORIES as readonly string[]).includes(sub) ? t(`assetDrawer.skillCat_${sub}`) : undefined;
    const mark = { size: 15, strokeWidth: 1.7, 'aria-hidden': true } as const;
    /* each place its own colour, on its chip's mark and on the chip while it is shown */
    /* a place picked: the search, if any, is put away (the place is shown whole) */
    const leaveSearch = () => { setQuery(''); setCommitted(''); setMenuOpen(false); };
    const chip = (id: PluginsLine, icon: React.ReactNode, menu?: CommunityMenuItem[]) => ({ id, label: names[id] ?? id, icon, on: !page && !committed && shown === id, onPick: () => { leaveSearch(); showPluginsLine(id); }, ...(menu ? { menu } : {}) });
    const go = (to: PluginsLine, label: string, subLevel: string | null = null) => ({ id: `${to}:${subLevel ?? ''}`, label, onPick: () => { leaveSearch(); showPluginsLine(to, subLevel); } });
    const kindItem = (kind: string) => go(`kind:${kind}` as PluginsLine, kindLabel(kind));
    /* a place's categories, chosen from its chip (the place itself, all of it, is its page's first chip): groups apart
       by rules, as a community's menus are */
    const skillsMenu: CommunityMenuItem[] = [
      go('skills', t('assetDrawer.skillCat_recipe'), 'recipe'), { rule: true },
      ...(['edit', 'picture', 'sound', 'material'] as const).map((c) => go('skills', t(`assetDrawer.skillCat_${c}`), c)), { rule: true },
      go('skills', t('assetDrawer.skillCat_tool'), 'tool'),
    ];
    /* a plugin is an editor, a connector, a service provider, or a model that runs on this computer */
    const pluginsMenu: CommunityMenuItem[] = [
      go('plugins', t('assetDrawer.shelfEditors'), 'editors'), go('plugins', t('assetDrawer.shelfConnectors'), 'connectors'),
      go('plugins', t('assetDrawer.shelfServices'), 'services'), go('plugins', t('assetDrawer.shelfModels'), 'models'),
    ];
    const assetsMenu: CommunityMenuItem[] = [
      kindItem('template'), { rule: true },
      ...['media', 'sticker', 'text'].map(kindItem), { rule: true },
      ...['effect', 'transition', 'filter'].map(kindItem), { rule: true },
      ...['music', 'sound'].map(kindItem),
    ];
    return createPortal(
      <LargeDialog embedded label={t('assetDrawer.pluginsWindow')} closeLabel={t('assetDrawer.closePlugins')} onClose={closePlugins}
        onEscape={() => { if (menuOpen) { setMenuOpen(false); return true; } if (page) { showPluginsPage(null); return true; } if (committed) { leaveSearch(); return true; } return false; }}>
        <CommunityFrame home={own ?? t('assetDrawer.pluginsWindow')} bare={own !== null}
          /* one's own page: back to it from a work opened in it (a film, a pack, a skill), which stays in it */
          onHome={() => { leaveSearch(); if (own !== null) { if (line === 'me') showPluginsPage(null); else showPluginsLine('me'); } else showPluginsLine('featured'); }} canPublish={service !== 'unavailable'}
          crumbs={own !== null ? [...studioWay, ...(page ? [{ label: pageTitle ?? t('desktopNavigation.libDetails') }] : [])]
            : committed && !page ? [{ label: t('communityHome.searchCrumb') }]
            : [
              /* the place (all of it: a sort of it and a page put away), the sort of it, the page: each a way back up */
              ...(where && line !== 'featured' ? [{ label: where, onPick: () => { leaveSearch(); showPluginsLine(line.startsWith('author:') ? line : shown); } }] : []),
              ...(line === 'tutorials' && sub ? [{ label: article ? articleTitle(article, language) : t('desktopNavigation.libDetails') }] : []),
              ...(below ? [{ label: below, onPick: () => { leaveSearch(); showPluginsLine(line, line.startsWith('kind:') ? null : sub ?? null); } }] : []),
              ...(page ? [{ label: pageTitle ?? t('desktopNavigation.libDetails') }] : []),
            ]}
          search={{ value: query, onChange: onSearch, placeholder: t('desktopNavigation.communitySearch'), inputRef: search, onKeyDown: searchKeys, onFocus: () => { if (query.trim()) setMenuOpen(true); } }}
          publishLabel={t('communityHome.publishShort')} publishMenu={publishItems}
          chips={[
            chip('tutorials', <GraduationCap {...mark} />), chip('examples', <Clapperboard {...mark} />),
            chip('plugins', <Blocks {...mark} />, pluginsMenu), chip('skills', <Sparkles {...mark} />, skillsMenu),
            chip('assets', <CategoryIcon id="media" on={false} size={mark.size} />, assetsMenu), chip('creators', <Users {...mark} />), chip('benchmark', <Trophy {...mark} />),
          ]}
          trailing={line === 'mine' || line === 'sources' ? (
            <button type="button" className="flex h-9 items-center gap-2 rounded-[8px] border border-[color-mix(in_srgb,var(--text)_16%,transparent)] px-3.5 text-[13px] text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)]" aria-haspopup="menu" data-community-add
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 6, items: addItems() }); }}>
              <Plus size={14} strokeWidth={2} aria-hidden />{t('communityHome.add')}
            </button>
          ) : undefined}>
          {pane}
        </CommunityFrame>
        {/* what is typed, found as it is typed, under the field */}
        {menuOpen && query.trim() ? <QuickSearch anchor={searchAnchor} term={query.trim()} projectId={projectId} onSeeAll={commit}
          onClose={(picked) => { setMenuOpen(false); if (picked) setCommitted(''); }} /> : null}
        {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" items={menu.items} onClose={() => setMenu(null)} /> : null}
      </LargeDialog>, host);
  }
  const community = (
    <LargeDialog label={t('assetDrawer.pluginsWindow')} closeLabel={t('assetDrawer.closePlugins')} onClose={closePlugins} focusFirst={search}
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
            {place('plugins', <Blocks {...ICON} />, t('assetDrawer.tab_plugins'))}
            {place('skills', <BookOpenText {...ICON} />, t('assetDrawer.tab_skills'))}
            {place('assets', <LibraryBig {...ICON} />, t('assetDrawer.tab_assets'), line === 'assets' || line.startsWith('kind:'))}
            {place('examples', <Clapperboard {...ICON} />, t('assetDrawer.tab_examples'))}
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
