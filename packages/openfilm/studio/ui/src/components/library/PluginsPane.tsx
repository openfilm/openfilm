/**
 * The plugins (in their own window, components/PluginsWindow): everything that teaches OpenFilm one more kind of work.
 * A plugin is a package (skills, commands, a surface); one that shows only in the conversation is a skill, one that
 * also shows outside it is a plugin (lib/project-plugins isPlugin). People look for what OpenFilm can do, not for which
 * of the two it is, so both are here, each in the one category of what it helps make (lib/plugin-profile).
 *
 * Featured, where the window opens: the shelves a maintainer picked (lib/community-featured), the makers put forward,
 * then some of each kind with the way to all of it.
 *
 * Mine: the person's workbenches as tiles in their order (dragged to change it), their skills as lines, what an agent
 * brings of its own folded; each with its switch (a plugin: on, its workbench or its tab of the library is shown and
 * agents are given its skills; a skill: on, agents take it up when it fits; off, neither, and a film made with it
 * plays and exports the same). Discover and Favorites show each kind as what it is (library/CommunityViews). A click
 * opens its page, which sums it up at the top as a model's page does (library/PluginProfile), then
 * says what it does, where to open it and what it brings: a plugin of OpenFilm's own here, any other its skill's
 * (SkillPage). Discover lists everything there is to install, OpenFilm's and then the community's, each with Install,
 * or said installed once it is (it stays there). Turning on a plugin with a workbench says where it now is, with the
 * way to show it (`onWorkbenchOn`).
 */
import React from 'react';
import { ArrowUpRight, Blocks, BookOpenText, Boxes, Check, Clapperboard, CopyPlus, Download, Flag, Gauge, Globe, Heart, Loader2, MessageSquarePlus, Plug, Plus, Power, Puzzle, RefreshCw, Scale, Search, Sparkles, Tag, Trash2, type LucideIcon, Unplug, Upload, UsersRound } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost, type HostAgentId, type HostConnector } from '@/lib/host';
import { sideHistory } from '@/lib/side-history';
import { preconnect } from '@/lib/film-stream';
import { canRemix, type FilmExample } from '@/lib/film-pages';
import { inPersonsOrder, isConnector, isInstalled, pluginFileUrl, removePlugin, setPluginOn, setWorkbenchOrder, usePlugins, useWorkbenchOrder, type Plugin } from '@/lib/plugins';
import { MAC, useActionName, useKeyHint } from '@/lib/keymap-store';
import { comboText } from '@/lib/keymap';
import { closePlugins, COLLECTION_PAGE, EXAMPLE_PAGE, openExample, openPlugins, openTutorial, PLUGIN_CATEGORIES, showPluginsLine, showPluginsPage, type PluginsLine } from '@/lib/plugins-window';
import { CommunitySearchMenu } from './CommunitySearchMenu';
import { orderSearchGroups, searchHits, type CommunitySearchState, type SearchCreator } from '@/lib/community-search';
import { ExamplePage, useRemix } from './ExamplePage';
import { connectorIdOf, isPlugin, pluginOfSkill } from '@/lib/project-plugins';
import { authorOf, communityOf, forgetSeenSkills, makerOf, ownCopyOf, seenCatalog, seenExamples, seenFeatured, seenSkills, seenStats, replacedWith, sourcesApi, SourceError, watchSkills, type Example, type SelfUpdate, type SkillEntry } from '@/lib/project-sources';
import { assetNamed, featuredFirst as featuredOnShelves, homeFirst, homeHero, shelvesShown, type Featured, type ShelfThing } from '@/lib/community-featured';
import { installError } from '@/lib/install-error';
import { ConfirmDialog } from '../ConfirmDialog';
import { Publisher } from '../ExamplesGallery';
import { FilmCard } from './FilmCard';
import { FilmsPage } from './FilmsPage';
import type { ContextMenuEntry } from '../ContextMenu';
import {
  byOrder, TrustMark, hostOf, useScriptsConsent, inLanguage, SkillMark, SkillPage, useSkillWords,
} from '../SkillPage';
import { CATEGORIES, categoryOfSkill, type Category } from '@/lib/plugin-profile';
import { Meter } from './PluginProfile';
import { AssetsGallery, AssetsPlace, AudioRows, KindPlace, MakerPacks, PackCard, packsApart, type AssetPick, type AssetSet, type AssetsHands } from './CommunityAssets';
import { openInAssets } from './LibraryKind';
import { DocAgent, DocHighlights, DocKeys, DocLines, DocOff, DocSection, DocSteps, sortDetails } from './DocSections';
import { SettingsButton, SettingsGroup, SettingsSwitch } from '../settings/ui';
import { LARGE_DIALOG_COLUMN as PAGE_INSET } from '../dialog-chrome';
import { useInSidePage } from '../SidePage';
import { CommunityPageHead, StoreTools, usePublishItems, type CommunityMenuItem } from '../CommunityFrame';
import { StoreSearch } from './StoreSearch';
import { filmCategoryLabel } from '@/lib/community-films';
import { BrowseTabs, Shelf as KindShelf, ShelfCards, SHELF_MOST, type BrowseChoice } from './CommunityShelf';
import { StoreBar } from './StoreBar';
import { CreatorsFront, StorePage, type MakerShown, type MakerWork } from './CommunityStores';
import home from './CommunityHome.module.css';
import { Byline, CommunityHome, CreatorCard, CreatorPage, CreatorSearchCaption, MakerMark, CreatorsPage, ProfileStart, TutorialsPage, type CreatorKind, type CreatorResource, type HeroTile } from './CommunityHome';
import { CreatorStudio, StudioComments, StudioFollowers, StudioOverview, StudioProfileLink } from './CreatorStudio';
import { CollectionGrid, CollectionPage, NewCollectionButton, StudioCollections } from './FilmCollections';
import { useCollections } from '@/lib/film-collections';
import { AssetDetail } from './AssetDetail';
import { cached, dropCached, readCached } from '@/lib/community-cache';
import { BenchmarkPage } from './ModelBenchmark';
import { ASSET_KINDS, COMMUNITY_ICON, isCodeKind, type FeatureKind } from '../feature-kinds';
import { byOpenFilm, libraryUrl, makerName, nameOf, packItems, packOf, setAdded, useLibraryAdded, useLibraryIndex, type LibraryItem, type LibraryPack } from '@/lib/library';

export { PLUGIN_ICONS } from '../WorkbenchMark';
import { WorkbenchMark } from '../WorkbenchMark';
import { AppIcon } from '../AppIcon';
import { AddConnectorDialog, ConnectorActions, ConnectorBody, ConnectorKeyDialog, ConnectorMark, connectConnector, useConnectorStates } from './ConnectorPanel';
import { CallOut, COVER_GRID, ManageButton, Pager, StateMark, STORE_GRID, StoreCardSkeleton, StoreCard, WorkTabs } from './Store';
import detail from './DetailPage.module.css';
import { GUIDE_KINDS, PublishGuide, type GuidePage } from './PublishGuide';
import { ReportDialog } from './ReportDialog';
import { AuthorHead, TutorialShareFlow } from './CommunityShare';
import { MyWorksPage, type WorkLook } from './MyWorks';
import { PublishWindow } from './PublishFlows';
import { shareApi, useAskedShare, type CommunityProfile, type CommunityProfileWords, type Work } from '@/lib/community-share';
import { articleEntry, articleTitle, hasPicture, tutorialsApi, useArticles, type CommunityTutorial } from '@/lib/community-tutorials';
import { ArticleTile } from './ArticlesPage';
import { ArticleWritePage } from './ArticleWritePage';
import { FilmEditPage, FilmPublishPage } from './FilmPublishPage';
import { CodePublishPage } from './CodePublishPage';
import { CodeSourcePage } from './CodeSourcePage';
import { PackPublishPage } from './PackPublishPage';
import { askPublishKind, editedFilm, packPublishPaths } from '@/lib/community-share';
import { useOpenFilmAccount, useProviders } from '@/lib/providers';
import { namesOf, profilesSeen, useIsMine, useOwnProfileSeen, usePublicMaker } from '@/lib/community-profiles';
import { recheckCommunityService, useCommunityService } from '@/lib/community-service';
import { exampleEntry, packEntry, skillEntry, useSocial } from '@/lib/community-social';
import { compactCount, MakerName, MakerPicture, MediaGallery, MediaStage, PluginPoster, QuietLink, ShareRow, SideBlock, SideRows, WorkButton, WorkCount, WorkMaker, WorkMore, WorkPage, WorkSocial } from './WorkPage';
import { workUrl } from '@/lib/work-links';
import { SaidIn } from './CommunitySocial';
import { CommentsSection } from './WorkComments';
import { wordIn } from '@/lib/community-words';
import { AddButton, ASSET_GRID, AssetCover, CoverPicture, KindCover, AssetTile, Badge, BenchGrid, GroupList, FoldedGroup, InMark, PackSheet, Shelf, shapeOf, StickerSheet, type BenchTileItem, type GroupItem } from './CommunityViews';
import { licenseNote } from './AssetDetail';
import { Toast, useToast } from '../Toast';
import { useCommunityIndexEra } from '@/lib/community-live';

/** A plugin as people see it: its title and summary in the language shown, else its id. */
export function usePluginWords() {
  const lang = useLanguage();
  return (plugin: Pick<Plugin, 'id' | 'title' | 'summary'>) => ({ title: inLanguage(plugin.title, lang) ?? plugin.id, summary: inLanguage(plugin.summary, lang) ?? '' });
}

const Beta = Badge;

/** What a plugin does (its `details`), a line each: when to use it, how, and so on, each line's lead a shade brighter, to find at a glance. */
export function PluginDetails({ text, className = '', small = false }: { text: string; className?: string; small?: boolean }) {
  return (
    <div className={className}>
      {text.split('\n').map((line) => {
        const lead = /^(.{1,24}?[：:])\s*(.+)$/.exec(line);
        return (
          <p key={line} className={small ? 'mt-1.5 text-[12.5px] leading-[19px] text-[var(--text-muted)]' : 'mt-2 text-[14px] leading-[21px] text-[var(--text-muted)]'}>
            {lead ? <><span className="font-medium text-[var(--text)]">{lead[1]}</span> {lead[2]}</> : line}
          </p>
        );
      })}
    </div>
  );
}


/** A page asked for of one of OpenFilm's own plugins: `plugin:<id>` (anything else names a skill). */
export const PLUGIN_PAGE = 'plugin:';

/** One of Discover's not installed is there only; the person's own and a project's are installed already. */
const installedOf = (skill: SkillEntry) => skill.installed !== false;

/* Discover is read again as it opens, unless it was a minute ago; what it last read shows meanwhile */
const FRESH_MS = 60 * 1000;
/* Discover not read again now, what it shows read less than this ago: nothing said, as the films say nothing (River,
   2026-12-15: a note over the Community each time it opened, of a list read half an hour before) */
const SAID_OLD_MS = 24 * 3_600_000;
/* Discover could not be read when last asked, while Studio is open */
let discoverFailed: 'failed' | 'partial' | null = null;
let discoverRequest = 0;

/** One of an agent's own skills, and whether OpenFilm lets it in. */
type AgentSkill = { name: string; description: string; allowed: boolean };
type AgentGroup = { id: HostAgentId; name: string; skills: AgentSkill[] };
/** An agent's connectors (its own MCP servers): `filtered` false, it cannot be told, and has them all. */
type McpGroup = { id: HostAgentId; name: string; filtered: boolean; servers: Array<{ name: string; detail: string; allowed: boolean }> };

/* the apps the first page's plugins end with while Admin picks none: ones many people here have on their computer
   or work in already, by the language they use OpenFilm in */
const HOME_APPS = { zh: ['jianying', 'feishu', 'blender', 'figma'], other: ['blender', 'davinci-resolve', 'figma', 'notion'] };

/* the Community's first page was drawn in this run: from then on it is drawn at once */
let homeDrawn = false;
/**
 * Whether the Community's first page may be drawn: once what orders its cards is here (`have`: its films, shelves,
 * plugins and skills, how many use each, the library's packs), or a moment after it was asked for, whichever
 * comes first; from then on in this run, at once. Drawn before, its cards would come in one read at a time and move as
 * the next answered. Since what it read last is kept (lib/project-sources), only a first start ever waits.
 */
function useHomeReady(asked: boolean, have: boolean): boolean {
  const [waited, setWaited] = React.useState(false);
  React.useEffect(() => {
    if (!asked || homeDrawn) return undefined;
    const timer = window.setTimeout(() => setWaited(true), 1500);
    return () => window.clearTimeout(timer);
  }, [asked]);
  const ready = homeDrawn || have || waited;
  if (asked && ready) homeDrawn = true;
  return ready;
}

/** The Library's plugin pages, with the dialog a connector's key is asked in (any of their Connects may open it). */
export function PluginsPane(props: React.ComponentProps<typeof PluginsPaneBody>) {
  return <><PluginsPaneBody {...props} /><ConnectorKeyDialog /></>;
}

function PluginsPaneBody({ line, sub = null, query, onQuery, projectId, opened, onOpen, onWorkbenchOn, onShowWorkbench, bare = false, state = 'all', onPageTitle, onWorkTitle, searchResults, storeSearch }: {
  line: PluginsLine;
  /** what a store's search (a field of its page, held by PluginsWindow) holds, changing it, and what the field says */
  storeSearch?: { value: string; onChange: (value: string) => void; placeholder: string } | undefined;
  /** the place's sub-level asked for (a kind of plugin, a category of skill), from the desktop page's chip menus */
  sub?: string | null;
  query: string;
  searchResults?: CommunitySearchState;
  /** the search changed from the page (cleared from its results) */
  onQuery?: (value: string) => void;
  projectId: string | null;
  /** the page shown (a skill's uid or the name agents know it by; `plugin:<id>` one of OpenFilm's own plugins), none: the list */
  opened: string | null;
  onOpen: (key: string | null) => void;
  /** a plugin with a workbench was turned on here */
  onWorkbenchOn?: (plugin: Plugin) => void;
  /** an editor's Open: its workbench shown in the project (none: no project here, so it is said to be installed) */
  onShowWorkbench?: ((plugin: Plugin) => void) | undefined;
  /** drawn as a page of the Library (its head and search are the page's): its things only, in the Library's margins */
  bare?: boolean;
  /** the person's own (`tools`), as the Library's filter shows them: all, those on, those off */
  state?: 'all' | 'on' | 'off';
  /** the name of the page opened (a plugin's, a skill's), none: the list; the Library's bar shows it */
  onPageTitle?: (title: string | null) => void;
  /** the name of the work opened in the creator studio's Works (`publish` and its entry), for the way to it at the top */
  onWorkTitle?: (title: string | null) => void;
}) {
  const t = useT();
  /* drawn as the desktop sidebar's page (components/CommunityFrame): its first page and its own places are laid out
     as a community of makers' work is (library/CommunityHome) */
  const inPage = useInSidePage();
  const words = useSkillWords();
  const pluginWords = usePluginWords();
  const own = usePlugins();
  /* the makers' collections of their films the Community lists (library/FilmCollections) */
  const collections = useCollections();
  /* what the person bookmarked in the Community (its 已收藏) */
  const social = useSocial();
  /* the Community's articles, for a maker's page (their articles, after their films) */
  const { articles } = useArticles();
  /* library files a menu asked to share (Publish shows them being shared), and how many shares ended here (the list of
     submissions is read again after each) */
  const [sharing, endSharing] = useAskedShare();
  const [shared, setShared] = React.useState(0);
  /* the connectors' sign-ins (the desktop app's; none in a browser) */
  const connectorStates = useConnectorStates();
  /* the person adding a connector of their own, by its address (the desktop app) */
  const [addingConnector, setAddingConnector] = React.useState(false);
  const [skills, setSkills] = React.useState<SkillEntry[]>(() => seenSkills(projectId) ?? []);
  const [skillsRead, setSkillsRead] = React.useState(() => seenSkills(projectId) !== null);
  React.useEffect(() => {
    let live = true;
    /* watching reads them at once too: one read, not two */
    const stop = watchSkills(projectId, (list) => { if (live) { setSkills(list); setSkillsRead(true); } });
    return () => { live = false; stop(); };
  }, [projectId]);
  const [error, setError] = React.useState<string | null>(null);
  /* the plugin's page a skill's page was opened from, which its Back returns to */
  const [from, setFrom] = React.useState<string | null>(null);
  const open = (key: string | null) => { setError(null); setFrom(key && opened?.startsWith(PLUGIN_PAGE) && !key.startsWith(PLUGIN_PAGE) ? opened : null); onOpen(key); };

  /* Discover: what it last read shows at once, and it is read again behind it (Studio reads it as it starts too); before
     anything was ever read, its tiles' places show while it is */
  const [discover, setDiscover] = React.useState<'reading' | 'read' | 'failed' | 'partial'>(() => (seenCatalog() ? discoverFailed ?? 'read' : 'reading'));
  const [retry, setRetry] = React.useState(0);
  React.useEffect(() => {
    /* the places that list Discover's plugins and skills (the home's shelves, Plugins, Skills): what failed to come down
       as Studio started (a plugin of many files on a slow connection) is asked again here, not hours later */
    if (line !== 'featured' && line !== 'plugins' && line !== 'skills') return;
    let live = true;
    const request = ++discoverRequest;
    setDiscover(seenCatalog() ? 'read' : 'reading');
    void sourcesApi.readDiscover(retry ? 0 : FRESH_MS).then(
      () => { if (request !== discoverRequest) return; discoverFailed = null; if (live) setDiscover('read'); },
      (e) => { if (request !== discoverRequest) return; discoverFailed = e instanceof SourceError && e.code === 'partial' ? 'partial' : 'failed'; if (live) setDiscover(discoverFailed); },
    );
    return () => { live = false; };
  }, [line, retry]);

  /* the Community's first page: the shelves a maintainer picked. The examples are read for it and for an author's
     page (their films); what was read last shows at once */
  const [featured, setFeatured] = React.useState<Featured | null>(() => seenFeatured());
  const [filmCatalog, setFilmCatalog] = React.useState<Example[] | null>(seenExamples);
  const examples = filmCatalog ?? [];
  const searching = Boolean(query.trim());
  /* read again when what the Community lists changes */
  const indexEra = useCommunityIndexEra();
  /* the stores read what Admin picked too: each kind's front page puts its picks first (library/CommunityStores) */
  const picksRead = line === 'featured' || line === 'assets' || line.startsWith('kind:') || line === 'creators';
  React.useEffect(() => {
    if (!searching && line !== 'examples' && !picksRead && line !== 'me' && !line.startsWith('author:')) return undefined;
    let live = true;
    void sourcesApi.examples().then((list) => {
      /* where their posters (one not kept here yet), previews and streams come from: opened now, both ways it is asked */
      const media = (list as FilmExample[]).find((f) => f.playback?.master)?.playback?.master;
      preconnect(media, { pictures: true });
      preconnect(media);
      if (live) setFilmCatalog(list);
    });
    if (picksRead) void sourcesApi.featured().then((read) => { if (live) setFeatured(read); });
    return () => { live = false; };
  }, [line, searching, indexEra, picksRead]);

  const agents = useAgentExtras(line === 'tools');
  /* one's own profile, for the account menu's way to it (`me`) */
  const providers = useProviders();
  /* the person's own Community page: theirs to show, and the creator studio's (who they are at its side, their followers) */
  const me = useOwnProfile(line === 'me' || line === 'studio' || line === 'publish');
  /* whether a name is the person's, now or before a rename: their own works' pages are theirs to manage, not to get */
  const isMine = useIsMine();
  /* the maker whose page this is, as their page says: what they shared before a rename is listed under the name they
     had then, and is theirs too (issue 718) */
  const authorAsked = line.startsWith('author:') ? line.slice('author:'.length) : line === 'me' ? me.profile?.name ?? '' : '';
  const authorNames = namesOf(usePublicMaker(authorAsked));
  /* how many use each community item (anonymous counts; none when unknown) */
  /* as read last (this run or the one before) at once, so the shelves ordered by them do not move when they are read again */
  const [stats, setStats] = React.useState<Record<string, { installs: number }>>(() => seenStats() ?? {});
  const [statsRead, setStatsRead] = React.useState(() => seenStats() !== null);
  React.useEffect(() => { let live = true; void sourcesApi.communityStats().then((r) => { if (live) { setStats(r); setStatsRead(true); } }); return () => { live = false; }; }, []);
  const library = useLibraryIndex();
  /* 做同款 on the first page's films, its dialog drawn while a film is being copied */
  const { remix, dialog: remixing } = useRemix();
  /* the Community's first page is drawn once what orders its cards is here (useHomeReady) */
  const homeReady = useHomeReady(line === 'featured', filmCatalog !== null && featured !== null && statsRead && skillsRead && library !== null);
  /* the community's packs and things added to the library; OpenFilm's own are in it unless taken out of the drawer */
  const added = useLibraryAdded();
  const packIn = (p: LibraryPack) => added.includes(p.id);
  /* a pack used in the film underneath, the Community opened over a project: saved if it is not, then the project's
     Assets opened on it (library/LibraryKind openInAssets, as the Library's 在素材中使用), the Community put away */
  const putInFilm = projectId && studioHost?.conversations ? (p: LibraryPack) => {
    if (!packIn(p)) { setAdded(p.id, true); seePackVersion(p); }
    openInAssets(p.cats[0] ?? '', p.group, packItems(library, p)[0]?.kind);
  } : null;
  /* a pack saved into the Library: said at the window's foot, with where it is used now and the way to it (Saved, and
     nothing else, was all the button said before); over a project, the way to use it in the film */
  const savedNote = useToast();
  const addPack = (p: LibraryPack) => {
    setAdded(p.id, true); seePackVersion(p);
    const cat: string = p.cats[0] ?? '';
    const where = seeInLibraryOf(p);
    savedNote.show(t('communityAssets.saved').replace('{name}', nameOf(p.name, lang)).replace('{kind}', cat === 'media' ? t('communityHome.mediaKind') : t(`assetDrawer.cat_${cat}`)),
      putInFilm ? { label: t('communityAssets.useInFilm'), run: () => putInFilm(p) } : where ? { label: t('desktopNavigation.libSeeInLibrary'), run: where } : undefined);
  };
  /* a thing alone got: in the library under 社区 */
  /* a pack taken out of the library: let go (media saved into a folder of the person's stay theirs) */
  const removePack = (p: LibraryPack) => {
    setAdded(p.id, false);
  };
  /* a community pack got, whose catalog has a newer version than the one the person got */
  const packNewer = (p: LibraryPack) => packIn(p) && Boolean(p.version) && (p.version ?? 0) > seenPackVersion(p);
  /* got again at its newer version: read from the catalog as it is */
  const updatePack = (p: LibraryPack) => {
    seePackVersion(p);
    setAdded(p.id, true);
  };
  /* one of the library's things shown large over the page, among those it was opened from (stepped through by arrows) */
  const [preview, setPreview] = React.useState<{ items: readonly LibraryItem[]; at: number } | null>(null);
  /* one of the library's things asked for by its page (`asset:<id>`, from elsewhere): shown large over its kind's page */
  React.useEffect(() => {
    const it = opened?.startsWith(ASSET_PAGE) ? library?.items.find((x) => x.id === opened.slice(ASSET_PAGE.length)) : undefined;
    if (!it) return;
    setPreview({ items: [it], at: 0 });
    onOpen(null);
    showPluginsLine(`kind:${it.cat}`);
  }, [opened, library, onOpen]);
  const skillPanel = React.useId();
  const searchPanel = React.useId();
  const searchPacksPanel = React.useId();
  const [searchTab, setSearchTab] = React.useState<{ query: string; kind: SearchKind } | null>(null);
  const [searchPackTab, setSearchPackTab] = React.useState<{ query: string; kind: FeatureKind | 'all' } | null>(null);
  /* what is typed in a store's search: the window's when it holds it (PluginsWindow), else this pane's own, let go
     when another place is shown */
  const [ownStoreQuery, setOwnStoreQuery] = React.useState('');
  React.useEffect(() => { setOwnStoreQuery(''); }, [line]);
  const storeQuery = storeSearch?.value ?? ownStoreQuery;
  const setStoreQuery = storeSearch?.onChange ?? setOwnStoreQuery;
  const pluginPanel = React.useId();
  /* what can be published, for the assets' store: its sorts (CommunityFrame usePublishItems) */
  const packPublish = usePublishItems(false).find((x): x is Extract<CommunityMenuItem, { id: string }> => 'id' in x && x.id === 'pack')?.submenu;
  const assetPanel = React.useId();
  /* the order the person put their workbenches in */
  const benchOrder = useWorkbenchOrder();
  const lang = useLanguage();
  const q = query.trim().toLowerCase();
  const matches = (...said: (string | undefined)[]) => Boolean(searchResults) || !q || said.some((w) => w?.toLowerCase().includes(q));
  const found = skills
    .filter((k) => !k.core)
    .filter((k) => matches(words(k).title, words(k).summary, k.name, k.uid))
    .sort(byOrder);
  const ownMatched = own.filter((p) => matches(pluginWords(p).title, pluginWords(p).summary, p.id));
  const listed = found.filter((k) => installedOf(k));
  /* what the Community lists, which anyone can get: one its maker retired is the person's still (the Library says so), never offered */
  const offered = found.filter((k) => k.source === 'official' && !k.retired);
  const pluginCounts = (plugin: Plugin) => {
    const uid = plugin.skill ?? `openfilm/${plugin.id}`;
    const entry = skillEntry(uid);
    const installs = stats[uid]?.installs ?? null;
    const listed = installs !== null || offered.some(item => !item.from && item.uid === uid);
    return { likes: social.counts[entry]?.likes ?? (listed ? 0 : null), installs };
  };
  const agentsOwn = agents.groups
    .map((g) => ({ ...g, skills: g.skills.filter((k) => matches(k.name, k.description)) }))
    .filter((g) => g.skills.length);

  /* a plugin with a workbench turned on: where it now is said, with the way to show it */
  const workbenchOn = (plugin: Plugin) => { if (plugin.workbench) onWorkbenchOn?.(plugin); };
  /* one of OpenFilm's own plugins: its skills go on and off with it, so what was last seen of them is let go and read again */
  const turnPlugin = (plugin: Plugin, on: boolean) => {
    setError(null);
    /* got here (not turned on again): where it now is, said once, with the way to it */
    const getting = on && !isInstalled(plugin) && !plugin.mcpServers;
    void setPluginOn(plugin.id, on).then(() => {
      if (getting && plugin.commandLine) {
        const tried = tryOwn(plugin);
        consent.told(t('assetDrawer.installedSkill').replace('{name}', pluginWords(plugin).title), tried ? { label: t('gallery.tryNow'), run: tried } : undefined);
      } else if (getting) consent.told(t('assetDrawer.installedEditor').replace('{name}', pluginWords(plugin).title),
        plugin.workbench && onShowWorkbench ? { label: t('assetDrawer.workbenchOpen'), run: () => onShowWorkbench(plugin) } : undefined);
      else if (on) workbenchOn(plugin);
      forgetSeenSkills();
      return sourcesApi.skills(projectId).then(setSkills);
    }).catch((e: unknown) => setError(e instanceof Error && e.message !== 'failed' ? e.message : t('assetDrawer.pluginFailed')));
  };
  /* a connector got: turned on, and its sign-in opened in the browser at once */
  const getConnector = (plugin: Plugin) => { turnPlugin(plugin, true); void connectConnector(connectorIdOf(plugin)); };
  /* one of OpenFilm's own the person got, removed: back in the store to get (one OpenFilm comes with is only turned off) */
  const dropPlugin = (plugin: Plugin) => {
    setError(null);
    void removePlugin(plugin.id).then(() => { forgetSeenSkills(); return sourcesApi.skills(projectId).then(setSkills); })
      .catch((e: unknown) => setError(e instanceof Error && e.message !== 'failed' ? e.message : t('assetDrawer.pluginFailed')));
  };
  /* a skill (or a plugin someone made) removed: an official one back in the store, the person's own or a project's to the trash */
  const dropSkill = (skill: SkillEntry) => {
    setSkills((list) => (skill.source === 'official' ? list.map((k) => (k.uid === skill.uid ? { ...k, installed: false } : k)) : list.filter((k) => k.uid !== skill.uid)));
    const done = skill.source === 'official' ? sourcesApi.setSkillInstalled(skill.uid, false) : sourcesApi.removeSkill(skill.uid, projectId);
    void Promise.resolve(done).catch(() => {}).finally(() => { void sourcesApi.skills(projectId).then(setSkills); });
  };
  /* a connector's own lines in its gear: connect (again), or disconnect */
  const connectorItems = (p: Plugin): ContextMenuEntry[] => {
    const id = connectorIdOf(p);
    const state = connectorStates?.get(id);
    return state?.connected
      ? [{ id: 'disconnect', label: t('assetDrawer.connectorDisconnect'), icon: <Unplug size={15} />, onSelect: () => { void studioHost?.connectors?.disconnect(id); } }, { id: 'sep-c', separator: true }]
      : [{ id: 'connect', label: t(state?.expired ? 'assetDrawer.connectorReconnect' : 'assetDrawer.connectorConnect'), icon: <Plug size={15} />, onSelect: () => { void connectConnector(id); } }, { id: 'sep-c', separator: true }];
  };
  /* what can be done with one of the person's own, from its gear: turn it off or on, remove it, see its page */
  const manageItems = (o: { on: boolean; title: string; onTurn: (on: boolean) => void; onRemove?: (() => void) | undefined; onOpen: () => void; trash?: boolean }): ContextMenuEntry[] => [
    { id: 'turn', label: t(o.on ? 'assetDrawer.manageOff' : 'assetDrawer.manageOn'), icon: <Power size={15} />, onSelect: () => o.onTurn(!o.on) },
    { id: 'page', label: t('assetDrawer.managePage'), icon: <ArrowUpRight size={15} />, onSelect: o.onOpen },
    ...(o.onRemove ? [{ id: 'sep', separator: true } as ContextMenuEntry, { id: 'remove', label: t(o.trash ? 'gallery.remove' : 'assetDrawer.manageRemove'), icon: <Trash2 size={15} />, danger: true, onSelect: o.onRemove }] : []),
  ];
  /* a skill, or a plugin someone made (turned as the skill it is) */
  const turnSkill = (skill: SkillEntry, on: boolean) => {
    setSkills((list) => list.map((k) => (k.uid === skill.uid ? (on ? { ...k, off: undefined, plugin: undefined } : { ...k, off: true as const }) : k)));
    void sourcesApi.setSkillOn(skill.uid, on).then(() => { if (on && isPlugin(skill)) workbenchOn(pluginOfSkill(skill)); },
      () => { void sourcesApi.skills(projectId).then(setSkills); });
  };
  /* named in the message as agents know it (`as`: another of its name is beside it) */
  const tryIt = (skill: SkillEntry, say?: string) => studioHost?.useSkill?.({ name: skill.as ?? skill.uid.replace('/', '-'), description: skill.description, title: words(skill).title, newConversation: true, ...(say ? { say } : {}) });
  /* Try now of a connector through a company's command line: a new conversation with its skill named, where the agent
     helps install it and sign in (none: no chat here to name it in) */
  const tryOwn = (plugin: Plugin): (() => void) | undefined => {
    const skill = plugin.commandLine && studioHost?.useSkill ? skills.find((k) => k.core && k.uid === `openfilm/${plugin.id}`) : undefined;
    return skill ? () => { tryIt(skill); } : undefined;
  };
  /* installed from Discover's list, as its page installs it: it stays there, said installed */
  const [installing, setInstalling] = React.useState<string | null>(null);
  /* one made by someone else that brings scripts: asked before it is installed (SkillPage useScriptsConsent) */
  const consent = useScriptsConsent();
  /* the Library's 插件和技能: what updated by itself since the person last looked, said once (知道了 lets it go) */
  const [selfUpdates, setSelfUpdates] = React.useState<SelfUpdate[]>([]);
  const [selfSeen, setSelfSeen] = React.useState(() => { try { return localStorage.getItem(SELF_SEEN_KEY) ?? ''; } catch { return ''; } });
  React.useEffect(() => { if (line === 'tools') void sourcesApi.selfUpdates().then(setSelfUpdates, () => {}); }, [line]);
  /* installed: where it now is and what to do with it, said once (a skill: in the conversation, Try now; a plugin someone
     made: the top right, Open) */
  const installedNotice = (skill: SkillEntry) => {
    /* a connector: its sign-in follows, in the browser (getSkillConnector) */
    if (skill.connector) return;
    const name = words(skill).title;
    const bench = isPlugin(skill) ? pluginOfSkill(skill) : null;
    if (bench) consent.told(t('assetDrawer.installedEditor').replace('{name}', name), bench.workbench && onShowWorkbench ? { label: t('assetDrawer.workbenchOpen'), run: () => onShowWorkbench(bench) } : undefined);
    else consent.told(t('assetDrawer.installedSkill').replace('{name}', name), studioHost?.useSkill ? { label: t('gallery.tryNow'), run: () => tryIt(skill) } : undefined);
  };
  /** installed from Discover; whether it was */
  const install = (skill: SkillEntry): Promise<boolean> => {
    setInstalling(skill.uid);
    setError(null);
    return sourcesApi.setSkillInstalled(skill.uid, true).then(
      () => { installedNotice(skill); return sourcesApi.skills(projectId).then(setSkills).then(() => true, () => true); },
      (e: unknown) => { setError(installError(e, t)); return false; },
    ).finally(() => setInstalling(null));
  };
  /* a connector from the Community (or the person's own, off): got, and its sign-in opened in the browser at once, as
     one of OpenFilm's own is (getConnector) */
  const getSkillConnector = (skill: SkillEntry) => {
    const got = installedOf(skill) ? (skill.off ? sourcesApi.setSkillOn(skill.uid, true).then(() => sourcesApi.skills(projectId).then(setSkills)).then(() => true, () => false) : Promise.resolve(true)) : install(skill);
    return got.then((ok) => { if (ok && skill.connector) void connectConnector(skill.connector); });
  };
  /* to its newer version, as its page does it; one that asks for more than it had is updated from its page, where that is said */
  const updateOne = (skill: SkillEntry) => {
    if (skill.update?.adds) { open(skill.uid); return; }
    setInstalling(skill.uid);
    setError(null);
    void sourcesApi.updateSkill(skill.uid).then(() => sourcesApi.skills(projectId).then(setSkills),
      (e: unknown) => setError(installError(e, t))).finally(() => setInstalling(null));
  };
  /* a retired one to the one that takes its place, as its page does it; one that takes more is moved from its page,
     where that is said, and another maker's that runs code is asked as installing it would be */
  const replaceOne = (skill: SkillEntry) => {
    const to = skill.replacedBy;
    if (!to) return;
    if (!to.installed && to.adds) { open(skill.uid); return; }
    const go = () => {
      setInstalling(skill.uid);
      setError(null);
      void sourcesApi.replaceSkill(skill.uid).then(() => sourcesApi.skills(projectId).then(setSkills),
        (e: unknown) => setError(installError(e, t))).finally(() => setInstalling(null));
    };
    const next = skills.find((k) => k.uid === to.uid);
    if (next && !to.installed) consent.ask(next, go); else go();
  };
  /* taken as it is: asking for nothing more, needing no newer OpenFilm (a move: its maker's own too) */
  const plainUpdate = (k: SkillEntry) => Boolean(k.update ? !k.update.adds && !k.update.needsOpenFilm
    : k.replacedBy && (k.replacedBy.installed || (!k.replacedBy.adds && !k.replacedBy.needsOpenFilm && !k.replacedBy.otherAuthor)));
  /* every update that can be taken as it is, one after another, moves to what took a retired one's place with them */
  const updateAll = (list: readonly SkillEntry[]) => {
    const plain = list.filter(plainUpdate);
    if (!plain.length) return;
    setInstalling(plain[0]!.uid);
    setError(null);
    void (async () => {
      for (const k of plain) {
        setInstalling(k.uid);
        await (k.update ? sourcesApi.updateSkill(k.uid) : sourcesApi.replaceSkill(k.uid)).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      }
    })().then(() => sourcesApi.skills(projectId).then(setSkills)).finally(() => setInstalling(null));
  };

  /* a page's related ones, at its side's end: a skill's, of its category first, then the most used; a plugin's, the
     other plugins (OpenFilm's own, then the catalog's), three at most */
  const byUse = (a: SkillEntry, b: SkillEntry) => (stats[b.uid]?.installs ?? 0) - (stats[a.uid]?.installs ?? 0);
  const relatedSkill = (k: SkillEntry) => ({ key: k.uid, icon: isPlugin(k) ? <WorkbenchMark plugin={pluginOfSkill(k)} size={32} /> : <SkillMark skill={k} size={32} />,
    title: words(k).title, note: communityOf(k) ? <MakerName name={authorOf(k)} {...(k.by ? {} : { shown: makerOf(k) })} /> : 'OpenFilm', onOpen: () => open(k.uid) });
  const relatedOwn = (p: Plugin) => ({ key: `plugin:${p.id}`, icon: <WorkbenchMark plugin={p} size={32} />, title: pluginWords(p).title, note: 'OpenFilm', onOpen: () => open(`${PLUGIN_PAGE}${p.id}`) });
  const ownShown = (p: Plugin) => !p.soon && !p.skill && Boolean(p.workbench || p.tab || isConnector(p));
  const relatedFor = (o: { skill: SkillEntry } | { plugin: Plugin }) => {
    if ('plugin' in o) return [...own.filter((p) => p.id !== o.plugin.id && ownShown(p)).map(relatedOwn), ...offered.filter((k) => isPlugin(k)).sort(byUse).map(relatedSkill)].slice(0, 3);
    const k = o.skill;
    if (isPlugin(k)) return [...offered.filter((x) => isPlugin(x) && x.uid !== k.uid).sort(byUse).map(relatedSkill), ...own.filter(ownShown).map(relatedOwn)].slice(0, 3);
    const pool = offered.filter((x) => !isPlugin(x) && !x.core && x.uid !== k.uid);
    const category = categoryOfSkill(k);
    return [...pool.filter((x) => categoryOfSkill(x) === category).sort(byUse), ...pool.filter((x) => categoryOfSkill(x) !== category).sort(byUse)].slice(0, 3).map(relatedSkill);
  };
  const related = (items: ReturnType<typeof relatedFor>) => (items.length ? <RelatedList items={items} /> : undefined);

  /* the page opened, by its name (the Library's bar shows it after the place) */
  const openedTitle = !opened ? null : opened.startsWith(COLLECTION_PAGE) ? collections.find((c) => c.id === opened.slice(COLLECTION_PAGE.length))?.title ?? null
    : opened.startsWith(EXAMPLE_PAGE) ? examples.find((e) => e.id === opened.slice(EXAMPLE_PAGE.length))?.title ?? null
    : opened.startsWith(PACK_PAGE) ? (() => { const p = (library?.packs ?? []).find((x) => x.id === opened.slice(PACK_PAGE.length)); return p ? nameOf(p.name, lang) : null; })()
    : opened.startsWith(PLUGIN_PAGE)
    ? (() => { const p = own.find((x) => x.id === opened.slice(PLUGIN_PAGE.length)); return p ? pluginWords(p).title : null; })()
    : (() => { const k = skills.find((x) => x.uid === opened) ?? skills.find((x) => x.uid.toLowerCase() === opened.toLowerCase()) ?? skills.find((x) => (x.as ?? x.name) === opened); return k ? words(k).title : null; })();
  React.useEffect(() => { onPageTitle?.(openedTitle); }, [openedTitle, onPageTitle]);
  /* a page asked for by its maker and name alone, as an openfilm:// link from openfilm.dev names one (Open in OpenFilm
     says no kind): a film's page when the Community lists a film of that name and no skill has it, among the films */
  React.useEffect(() => {
    if (!opened || opened.includes(':')) return;
    const [owner, name, ...more] = opened.toLowerCase().split('/');
    if (!owner || !name || more.length || skills.some((k) => k.uid.toLowerCase() === opened.toLowerCase())) return;
    const film = examples.find((e) => e.id.toLowerCase() === `${owner}.${name}`);
    if (film) openExample(film.id);
  }, [opened, skills, examples]);
  /* an example film's page: the Community's, where it is watched, copied into a project or pointed at */
  /* a maker's collection of their films: its films in order, to play one after another */
  if (opened?.startsWith(COLLECTION_PAGE)) return <CollectionPage id={opened.slice(COLLECTION_PAGE.length)} />;
  if (opened?.startsWith(EXAMPLE_PAGE)) return <ExamplePage id={opened.slice(EXAMPLE_PAGE.length)} projectId={projectId} onBack={() => open(null)} />;
  /* a page: one of OpenFilm's own plugins, or a skill asked for by uid or by the name agents know it by (the chat's) */
  const ownPage = opened?.startsWith(PLUGIN_PAGE) ? own.find((p) => p.id === opened.slice(PLUGIN_PAGE.length)) : undefined;
  if (ownPage) {
    return <>{consent.dialog}<PluginPage plugin={ownPage} counts={pluginCounts(ownPage)} error={error} onBack={() => open(null)}
      onShow={ownPage.workbench && onShowWorkbench ? () => onShowWorkbench(ownPage) : undefined}
      related={related(relatedFor({ plugin: ownPage }))} onTry={tryOwn(ownPage)}
      onTurn={ownPage.soon ? undefined : (on) => turnPlugin(ownPage, on)} onRemove={ownPage.builtIn || !isInstalled(ownPage) ? undefined : () => dropPlugin(ownPage)}
      {...(ownPage.mcpServers && connectorStates ? { connector: { state: isInstalled(ownPage) ? connectorStates.get(connectorIdOf(ownPage)) : undefined, onGet: () => getConnector(ownPage) } } : {})} /></>;
  }
  /* (a Community entry names it in lowercase: `skill:webgrs/beat-cut` for WEBGRS/beat-cut) */
  const asked = opened && !opened.startsWith(PLUGIN_PAGE) ? skills.find((k) => k.uid === opened) ?? skills.find((k) => k.uid.toLowerCase() === opened.toLowerCase()) ?? skills.find((k) => (k.as ?? k.name) === opened) : undefined;
  /* one retired and no longer here (moved from, or never had): the one that took its place, said so */
  const instead = !asked && opened && !opened.startsWith(PLUGIN_PAGE) ? replacedWith(opened) : null;
  const page = asked ?? (instead ? skills.find((k) => k.uid === instead) : undefined);
  /* a connector from the Community or the person's own: its page as OpenFilm's own connectors' (its sign-in, its tools) */
  if (page?.connector) {
    const plugin = { ...pluginOfSkill(page), installed: installedOf(page) };
    return <>{consent.dialog}<PluginPage plugin={plugin} counts={pluginCounts(plugin)} error={error} onBack={() => open(from)}
      related={page.source === 'official' ? related(relatedFor({ skill: page })) : undefined}
      onTurn={(on) => { if (!installedOf(page)) void install(page); else turnSkill(page, on); }}
      onRemove={installedOf(page) ? () => dropSkill(page) : undefined}
      {...(connectorStates ? { connector: { state: installedOf(page) ? connectorStates.get(page.connector) : undefined, onGet: () => { void getSkillConnector(page); } } } : {})} /></>;
  }
  if (page) {
    /* one the person published themselves and has their own copy of: its page does to that copy what is done there */
    const copy = ownCopyOf(page, skills, isMine);
    const here = copy ?? page;
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <SkillPage key={page.uid} skill={page} {...(copy ? { copy } : {})} setSkills={setSkills} projectId={projectId} onBack={() => open(from)} onAuthor={(owner) => showPluginsLine(`author:${owner}`)}
          onSkill={(uid) => open(uid)} opensReplaced={page !== asked}
          onOn={() => { if (isPlugin(here)) workbenchOn(pluginOfSkill(here)); }} {...(studioHost?.useSkill ? { onTry: tryIt } : {})}
          onShow={isPlugin(here) && pluginOfSkill(here).workbench && onShowWorkbench ? () => onShowWorkbench(pluginOfSkill(here)) : undefined}
          related={page.source === 'official' && !page.core ? related(relatedFor({ skill: page })) : undefined} />
      </div>
    );
  }
  /* in the film's order (the category each says it is in), else as they were */
  const inOrder = <T,>(list: T[], categoryOf: (item: T) => Category) => list
    .map((item, i) => ({ item, i, c: CATEGORIES.indexOf(categoryOf(item)) })).sort((x, y) => x.c - y.c || x.i - y.i).map((x) => x.item);
  /* a skill installed (or a workbench someone made, turned as the skill it is), on its switch */
  /* a line's words after its name: where it comes from; retired by its maker (it still works, no longer updates) */
  const rowBadges = (k: SkillEntry) => (fromOf(k) || k.retired || k.version || k.update ? <>
    {fromOf(k) ? <span className="shrink-0 truncate text-[12px] text-[var(--text-faint)]">{fromOf(k)}</span> : null}
    {k.version ? <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-faint)]">v{k.version}</span> : null}
    {k.update && !k.revoked ? <span data-row-update="" title={t('gallery.update').replace('{version}', k.update.version)}
      className="shrink-0 rounded-full bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-[var(--accent)]">{t('assetDrawer.update')} v{k.update.version}</span> : null}
    {k.retired ? <span data-retired="" title={t('gallery.retired')} className="shrink-0 rounded-full bg-[var(--bg-pressed)] px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-[var(--text-muted)]">{t('gallery.retiredMark')}</span> : null}
  </> : undefined);
  const fromOf = (skill: SkillEntry) => (communityOf(skill) ? <MakerName name={authorOf(skill)} {...(skill.by ? {} : { shown: makerOf(skill) })} />
    : skill.source === 'mine' ? t('assetDrawer.source_mine') : skill.source === 'project' ? t('assetDrawer.skillProject') : undefined);
  /* a workbench is what shows outside the conversation: OpenFilm's with a workbench or a tab of the library, anyone's with a page */
  /* a plugin, not a skill: it brings an editor (a workbench, a tab) or connects the agent to a service */
  const ownBench = (p: Plugin) => Boolean(p.workbench || p.tab || isConnector(p));

  /* a pack's line under its name: its kinds and how many things it holds */
  const packMeta = (p: LibraryPack, n: number) => t('communityHome.packMeta').replace('{kinds}', p.cats.map((c) => t(`assetDrawer.cat_${c}`)).join(t('assetDrawer.listSep'))).replace('{n}', String(n || p.count));
  /* a work of the person's as the Community lists it (its name in their language, its picture, its page), for 作品管理 */
  const lookOfWork = (w: Work): WorkLook => {
    const entry = w.entry?.toLowerCase() ?? null;
    if ((w.kind === 'pack' || w.kind === 'media') && entry) {
      /* a pack, by its entry, or by the first of its things (one shared as things with their pack named by the review) */
      /* the Community's id of a thing (`effect/snowfall`) is its library id's middle (`community/v1/effect/snowfall-v1-…`) */
      const sub = entry.startsWith('asset:') ? entry.slice('asset:'.length) : null;
      const thing = sub ? (library?.items ?? []).find((it) => { const id = it.id.toLowerCase(); return id === sub || id.startsWith(`community/v1/${sub}-v`) || id.startsWith(`community/v2/${sub}-v`); }) : undefined;
      const p = (library?.packs ?? []).find((x) => packEntry(x) === entry) ?? (thing ? packOf(library, thing) : undefined);
      if (p && !p.lone) { const held = packItems(library, p); return { title: nameOf(p.name, lang), entry: packEntry(p), cover: <PackCover pack={p} first={held[0]} lang={lang} />, meta: packMeta(p, held.length), gets: stats[p.id]?.installs ?? null, onView: () => open(`${PACK_PAGE}${p.id}`) }; }
      if (thing) return { title: nameOf(thing.name, lang), cover: <AssetCover item={thing} lang={lang} />, meta: t(`assetDrawer.cat_${thing.cat}`) };
    }
    if (w.kind === 'film' && entry) {
      const e = examples.find((x) => x.owner && exampleEntry({ id: x.id, owner: x.owner, ...(x.shared ? { shared: true as const } : {}) }) === entry);
      if (e) return { title: wordIn(e.words, 'title', lang, e.title), cover: <ExampleCover example={e} playing={false} />, meta: e.category ? filmCategoryLabel(e.category, t) : undefined, onView: () => openExample(e.id) };
    }
    /* a film's notes: read as people read them on their own (the Tutorials place lists none) */
    if (w.kind === 'tutorial' && entry?.startsWith('tutorial:')) {
      const [owner = '', name = ''] = entry.slice('tutorial:'.length).split('/');
      return { title: w.title, cover: <img src={tutorialsApi.cover({ owner, name })} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />, onView: () => openTutorial(owner, name) };
    }
    if (entry?.startsWith('skill:')) {
      const k = skills.find((x) => skillEntry(x.uid) === entry);
      if (k) return { title: words(k).title, gets: stats[k.uid]?.installs ?? null, onView: () => open(k.uid),
        cover: <span className="absolute inset-0 grid place-items-center bg-[var(--bg-field)]">{isPlugin(k) ? <WorkbenchMark plugin={pluginOfSkill(k)} size={36} /> : <SkillMark skill={k} size={36} />}</span> };
    }
    return { title: w.title, cover: <span className="absolute inset-0 grid place-items-center text-[var(--text-faint)]"><Boxes size={20} aria-hidden /></span> };
  };

  /* Publish: library files a menu asked to share are shared here, with the person's OpenFilm account (ShareFlow);
     else what they shared so far with how each review went. A plugin or a skill is published on a page of its own
     (`code-publish:…`). The community's other indexes are under Sources (from Added's foot) */
  if (line === 'publish') {
    /* 作品管理: what the person published, by work (MyWorks), a work opened by its entry (`sub`); publishing's steps in a
       window over it (PublishFlows), which, sent, leaves the person among their works, read again */
    const ownSkills = skills.filter((k) => k.source === 'mine' && !k.core);
    const ended = () => { endSharing(); setShared((n) => n + 1); };
    const closed = () => { endSharing(); };
    const asOwn = ownSkills.map((k) => ({ uid: k.uid, name: k.name, title: words(k).title, plugin: isPlugin(k) }));
    const body = (
      <>
        <MyWorksPage stamp={shared} focus={sub} look={lookOfWork} ownSkills={asOwn} onShareSkill={(uid) => showPluginsLine(`code-publish:${uid}`)} onFocus={(key) => showPluginsLine('publish', key)} {...(onWorkTitle ? { onTitle: onWorkTitle } : {})} />
        {sharing ? (
          <PublishWindow asked={sharing} onClose={closed} onDone={ended}
            renderTutorial={(done) => <TutorialShareFlow key={'tutorial' in sharing ? sharing.tutorial?.name ?? 'new' : 'new'} start={'tutorial' in sharing ? sharing.tutorial : null} onDone={done} />} />
        ) : null}
      </>
    );
    /* in the desktop's page: the creator studio's Works (its side, Publish in it) */
    if (inPage) return <CreatorStudio section="works" profile={me.profile} noHead={Boolean(sub)}>{body}</CreatorStudio>;
    return <PluginsPage title={t('works.title')} note={t('works.note')} noHead={Boolean(sub)}>{body}</PluginsPage>;
  }

  /* the creator studio (创作者中心): its dashboard, the comments on the person's works, their followers (`sub`); its
     works are 'publish' above. It needs their Community page: with none, the way to make one, as their profile has */
  if (line === 'studio') {
    const section = sub === 'comments' ? 'comments' : sub === 'followers' ? 'followers' : sub === 'collections' ? 'collections' : sub?.startsWith('guide') ? 'guide' : 'overview';
    /* a page of the guide (`guide:<kind>`, or `guide:rules`): its own page, the way back to the guide at its top */
    const asked = sub?.startsWith('guide:') ? sub.slice('guide:'.length) : '';
    const guidePage: GuidePage | undefined = asked === 'rules' || (GUIDE_KINDS as readonly string[]).includes(asked) ? asked as GuidePage : undefined;
    const guide = <PublishGuide {...(guidePage ? { kind: guidePage } : {})} />;
    if (me.making || !me.read) return <div className="grid min-h-0 flex-1 place-items-center text-[var(--text-muted)]" role="status" aria-label={t('gallery.loading')}><Loader2 size={20} className="animate-spin" /></div>;
    /* how to publish is read before deciding to: with no account or Community page yet, on a page of its own */
    if (!me.profile && section === 'guide') return <PluginsPage title={t('studio.guide')} noHead={Boolean(guidePage)} {...(guidePage ? {} : { note: t('studio.guideNote') })}>{guide}</PluginsPage>;
    if (!me.profile) return <ProfileStart signedIn={me.signedIn} failed={me.failed} avatar={me.avatar} shownName={me.shownName} suggested={me.randomName}
      onSignIn={() => void providers.signIn('openfilm')} onMake={me.make} onRetry={me.retry} />;
    return (
      <CreatorStudio section={section} profile={me.profile} noHead={section === 'guide' && Boolean(guidePage)}
        {...(section === 'guide' && !guidePage ? { note: t('studio.guideNote') } : {})} {...(section === 'overview' ? { actions: <StudioProfileLink /> } : section === 'collections' ? { actions: <NewCollectionButton /> } : {})}>
        {section === 'guide' ? guide
          : section === 'comments' ? <StudioComments profile={me.profile} look={lookOfWork} />
          : section === 'followers' ? <StudioFollowers profile={me.profile} />
          : section === 'collections' ? <StudioCollections />
            : <StudioOverview profile={me.profile} look={lookOfWork} />}
      </CreatorStudio>
    );
  }

  /* the other community indexes the person added, beside OpenFilm's own */
  if (line === 'sources') {
    return (
      <PluginsPage title={t('assetDrawer.sourcesTitle')} note={t('assetDrawer.note_sources')}>
        <SourcesPanel onChanged={() => setRetry((n) => n + 1)} />
      </PluginsPage>
    );
  }

  /* Discover: the catalog, as cards. OpenFilm's workbenches are here too, to turn on; what is installed or on stays,
     said so */
  const read = seenCatalog();
  const note = discover === 'partial' ? t('assetDrawer.discoverPartial') : discover === 'failed'
    ? (!read ? t('assetDrawer.discoverNever')
      : Date.now() - Date.parse(read) < SAID_OLD_MS ? null
      : t('assetDrawer.discoverOffline').replace('{when}', new Date(read).toLocaleString()))
    : null;
  const waiting = discover === 'reading' && !offered.length && !q;
  /* The author and the source warning for plugins from added catalogs. */
  const publisher = (k?: SkillEntry) => (
    <span className="inline-flex min-w-0 items-center gap-1.5"><Byline owner={k && communityOf(k) ? authorOf(k) : 'openfilm'} />
      {k && communityOf(k) ? <TrustMark skill={k} /> : null}</span>
  );
  /* how many like it and use it, as a card's line says it: only what there is (none: nothing, never a dash) */
  const countsOf = (likes: number | null | undefined, installs: number | null | undefined) => (likes || installs
    ? <span className="inline-flex items-center gap-2.5">{likes ? <WorkCount kind="likes" value={likes} /> : null}{installs ? <WorkCount kind="installs" value={installs} /> : null}</span>
    : undefined);
  /* a card's line after whose it is: its kind's word (a skill's category), then its counts */
  const metaOf = (kind: string | undefined, counts: React.ReactNode) => (kind && counts
    ? <span className="inline-flex min-w-0 items-center gap-2"><span className="truncate">{kind}</span><span aria-hidden className="opacity-60">·</span>{counts}</span>
    : kind ?? counts);
  /* a card's button, the next step with it: Install; once here Open (an editor), Try now (a skill), Connect, Add a key;
     Turn on when it is off; Update when the Community has a newer one; with nothing left to do, said installed */
  const step = (text: string, title: string, run: () => void, o: { busy?: boolean; disabled?: boolean } = {}) =>
    <AddButton label={`${text} ${title}`} text={text} onClick={run} busy={Boolean(o.busy)} disabled={Boolean(o.disabled)} />;
  const openBench = (plugin: Plugin, title: string) => (plugin.workbench && onShowWorkbench ? step(t('assetDrawer.workbenchOpen'), title, () => onShowWorkbench(plugin)) : <StateMark />);
  /* one of OpenFilm's own plugins' next step: Install; once here, Open (an editor), Connect (a connector) or Try now (a
     connector through a company's command line); Turn on when off */
  const pluginAction = (p: Plugin, title: string) => (p.soon ? <SoonMark />
    : !isInstalled(p) ? step(t('gallery.install'), title, () => (p.mcpServers && connectorStates ? getConnector(p) : turnPlugin(p, true)))
    : !p.on ? step(t('assetDrawer.manageOn'), title, () => turnPlugin(p, true))
    : p.mcpServers && connectorStates ? <ConnectorMark state={connectorStates.get(connectorIdOf(p))} onConnect={() => { void connectConnector(connectorIdOf(p)); }} />
    : tryOwn(p) ? step(t('gallery.tryNow'), title, tryOwn(p)!)
    : openBench(p, title));
  const pluginBadges = (p: Plugin) => (p.builtIn || (p.beta && !p.soon) ? <>{p.builtIn ? <Beta>{t('assetDrawer.factBuiltIn')}</Beta> : null}{p.beta && !p.soon ? <Beta>{t('assetDrawer.pluginBeta')}</Beta> : null}</> : null);
  const pluginCard = (p: Plugin) => {
    const { title, summary } = pluginWords(p);
    const got = isInstalled(p);
    const { likes, installs } = pluginCounts(p);
    /* a connector is OpenFilm's as a provider is, of no account in the Community: no byline, as a provider's card has none */
    return <StoreCard key={p.id} icon={<WorkbenchMark plugin={p} size={48} />} title={title} summary={summary} onOpen={() => open(`${PLUGIN_PAGE}${p.id}`)}
      by={isConnector(p) ? undefined : publisher()} meta={p.soon ? undefined : countsOf(likes, installs)} dim={got && !p.on}
      badges={pluginBadges(p)} action={pluginAction(p, title)} />;
  };
  /* a plugin or a skill of the catalog (OpenFilm's or the community's): Install, asked first when it runs code of
     someone else's; once here, Open (a plugin) or Try now (a skill), Update, Turn on. A skill says its category before
     its counts. `onShelf`: among other kinds of things on a picked shelf, where each has a picture (a plugin its mark
     large) and says what kind of thing it is */
  /* what is to be done next with a skill (or a plugin someone made), on its card and in the first page's banner:
     Install, Update, Turn on, Try now; null: a connector's or an editor's own, or nothing */
  const skillNext = (k: SkillEntry): { kind: 'install' | 'update' | 'on' | 'try'; text: string; run: () => void; busy?: boolean; disabled?: boolean } | null => {
    const waits = { busy: installing === k.uid, disabled: installing != null };
    if (!installedOf(k)) return { kind: 'install', text: t('gallery.install'), run: () => consent.ask(k, () => { void (k.connector ? getSkillConnector(k) : install(k)); }), ...waits };
    if (k.update && !k.update.needsOpenFilm && !k.revoked) return { kind: 'update', text: t('assetDrawer.update'), run: () => updateOne(k), ...waits };
    if (k.off) return { kind: 'on', text: t('assetDrawer.manageOn'), run: () => turnSkill(k, true) };
    if (k.revoked || k.waits || k.connector || isPlugin(k) || !studioHost?.useSkill) return null;
    return { kind: 'try', text: t('gallery.tryNow'), run: () => consent.ask(k, () => tryIt(k)) };
  };
  /* that step as its card's button; else a connector's sign-in, an editor's Open, or said here */
  const skillAction = (listed: SkillEntry) => {
    const title = words(listed).title;
    /* one the person published themselves and has their own copy of: that copy is what is here */
    const k = ownCopyOf(listed, skills, isMine) ?? listed;
    const next = skillNext(k);
    if (next?.kind === 'update') return <UpdatePill label={`${next.text} ${title}`} busy={Boolean(next.busy)} disabled={Boolean(next.disabled)} onClick={next.run} />;
    if (next) return step(next.text, title, next.run, next);
    if (k.revoked || k.waits) return <StateMark />;
    if (k.connector && connectorStates) return <ConnectorMark state={connectorStates.get(k.connector)} onConnect={() => { void connectConnector(k.connector!); }} />;
    return isPlugin(k) ? openBench(pluginOfSkill(k), title) : <StateMark />;
  };
  const skillCard = (k: SkillEntry, onShelf: boolean, row = !onShelf) => {
    const title = words(k).title;
    const plugin = isPlugin(k);
    const bench = plugin ? pluginOfSkill(k) : null;
    const copy = ownCopyOf(k, skills, isMine);
    const here = installedOf(copy ?? k);
    const counts = countsOf(social.counts[skillEntry(k.uid)]?.likes, stats[k.uid]?.installs);
    return (
    <StoreCard key={k.uid} icon={bench ? <WorkbenchMark plugin={bench} size={48} /> : <SkillMark skill={k} size={48} />}
      cover={row ? undefined : bench ? () => <span className="absolute inset-0 grid place-items-center bg-[var(--bg-field)]"><WorkbenchMark plugin={bench} size={64} /></span>
        : k.cover ? () => <img src={k.cover} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
        : () => <span className="absolute inset-0 grid place-items-center bg-[var(--bg-field)]"><SkillMark skill={k} size={72} /></span>}
      title={title} summary={words(k).summary} onOpen={() => open(k.uid)} by={publisher(k)} dim={here && Boolean((copy ?? k).off)}
      /* a row says whose it is, then how many like and use it; a card with a picture its category too */
      meta={onShelf && !plugin ? t('assetDrawer.featuredKind_skill') : metaOf(plugin || (inPage && row) ? undefined : t(`assetDrawer.skillCat_${categoryOfSkill(k)}`), counts)}
      action={skillAction(k)} />
    );
  };
  const catalogCard = (k: SkillEntry) => skillCard(k, false);
  /* how many a pack holds, in its kind's words (12 sounds, 9 tracks) */
  const packCount = (cat: string, n: number) => {
    const key = `assetDrawer.packCount_${cat}`;
    const said = t(key);
    return (said === key ? t('assetDrawer.countItems') : said).replace('{n}', n.toLocaleString());
  };
  /* one of the library's things large over the page: what to do with it is its pack's, got whole */
  const lightbox = <>{preview ? (
    <AssetDetail items={preview.items} at={preview.at} lang={lang} onAt={(at) => setPreview({ ...preview, at })} onClose={() => setPreview(null)}
      packOf={(it) => packOf(library, it)} packIn={packIn} packCover={(p) => <PackCover pack={p} first={packItems(library, p)[0]} lang={lang} />}
      onGetPack={addPack} onPack={(p) => { setPreview(null); open(`${PACK_PAGE}${p.id}`); }}
      onAuthor={(who) => { setPreview(null); showPluginsLine(`author:${who.toLowerCase()}`); }}
      {...(studioHost?.conversations ? { onSeeInLibrary: (p: LibraryPack) => { setPreview(null); seeInLibraryOf(p)?.(); } } : {})}
      {...(putInFilm ? { onUse: (p: LibraryPack) => { setPreview(null); putInFilm(p); } } : {})} />
  ) : null}<Toast toast={savedNote.current} /></>;
  /* the Community's packs of a kind (none: of every kind); a thing listed alone is among the things, not here */
  const packsOf = (kind: FeatureKind | null) => (library?.packs ?? [])
    .filter((p) => !p.retired && (!kind || (p.cats as readonly string[]).includes(kind)) && matches(nameOf(p.name, lang), p.by, p.by ? makerName(p.by) : undefined));
  const assetPick = (key: string, packs: readonly LibraryPack[]): AssetPick | null => {
    if (key.startsWith('pack:')) {
      const pack = packs.find(p => `pack:${p.id}` === key);
      if (pack) return { key, pack };
    }
    if (key.startsWith('asset:')) {
      const item = assetNamed(library?.items ?? [], key.slice(6));
      if (item) return { key, item };
    }
    return null;
  };
  const creatorAssets = () => {
    const packs = library?.packs ?? [];
    const inPacks = new Set(packs.filter(pack => !pack.lone || pack.retired).flatMap(pack => pack.items ?? []));
    return {
      packs: packs.filter(pack => !pack.lone && !pack.retired),
      items: (library?.items ?? []).filter(item => item.by && !inPacks.has(item.id)),
    };
  };
  /* the library's things as what they are: moving pictures, stickers, words in a grid; sounds and music in a list;
     each with one thing to do, adding it to the library */
  const assetTile = (it: LibraryItem, i: number, list: readonly LibraryItem[], maker = true) => (
    <AssetTile key={it.id} item={it} lang={lang} maker={maker} onOpen={() => setPreview({ items: list, at: i })} />
  );
  const status = (
    <>
      {note ? (
        <div role="status" className="mb-6 flex items-start gap-3 rounded-[14px] bg-[var(--bg-field)] px-4 py-3 text-[13.5px] leading-relaxed text-[var(--text-muted)]">
          <p className="min-w-0 flex-1">{note}</p>
          <SettingsButton onClick={() => setRetry((n) => n + 1)}><RefreshCw size={14} />{t('assetDrawer.discoverRetry')}</SettingsButton>
        </div>
      ) : null}
      {error ? <p role="alert" className="mb-4 text-[13.5px] text-[var(--warn)]">{error}</p> : null}
    </>
  );
  /* the way to share what one made, wherever a shelf has nothing yet and at the foot of Discover */
  /* its own band under the shelf, a row's gap above it, not against the last cards (River, 2026-12-08) */
  const publishCall = (text: string) => (
    <div className="mt-8">
      <CallOut icon={<Upload size={18} strokeWidth={1.7} aria-hidden />} text={text}
        action={<AddButton label={t('assetDrawer.publishAction')} text={t('assetDrawer.publishAction')} onClick={() => showPluginsLine('publish')} />} />
    </div>
  );
  const kindName = (kind: FeatureKind) => (inPage && kind === 'media' ? t('communityHome.mediaKind') : t(isCodeKind(kind) ? `assetDrawer.view_${kind}` : `assetDrawer.cat_${kind}`));
  /* the kind of film an example is, in words (none: Other) */
  const exampleKind = (c: string | null) => filmCategoryLabel(c, t);
  /* a thing on a picked shelf (the Community's featured.json), whatever its kind: its picture, its name, what kind of
     thing it is and whose; a click opens it as its own page does (an example's page, a thing of the library large over
     the page) */
  const shelfCard = (thing: ShelfThing<SkillEntry, Example, LibraryPack, LibraryItem>) => {
    if (thing.kind === 'skill') return skillCard(thing.skill, true);
    if (thing.kind === 'example') {
      const e = thing.example;
      return <StoreCard key={thing.key} icon={null} cover={(hover) => <ExampleCover example={e} playing={hover} />} title={e.title} summary={e.description || exampleKind(e.category)}
        by={<Publisher owner={e.owner} />} meta={e.owner ? <WorkCount kind="likes" value={social.counts[filmKey(e)]?.likes ?? 0} /> : t('assetDrawer.featuredKind_example')} onOpen={() => openExample(e.id)} />;
    }
    if (thing.kind === 'pack') {
      const p = thing.pack;
      const name = nameOf(p.name, lang);
      return <StoreCard key={thing.key} icon={null} cover={() => <PackCover pack={p} first={packItems(library, p)[0]} lang={lang} />} title={name} summary={p.about ?? ''}
        by={p.by ? makerName(p.by) : undefined} meta={packCount(p.cats[0] ?? '', p.count)} onOpen={() => open(`${PACK_PAGE}${p.id}`)}
        action={packIn(p) ? <InMark label={t('assetDrawer.stateGot')} /> : <AddButton label={t('assetDrawer.getNamed').replace('{name}', name)} onClick={() => addPack(p)} />} />;
    }
    const it = thing.asset;
    return <StoreCard key={thing.key} icon={null} cover={() => <AssetCover item={it} lang={lang} />} title={nameOf(it.name, lang)} summary={(it.tags ?? []).slice(0, 4).join(' · ')}
      by={it.by ? makerName(it.by) : undefined} meta={kindName(it.cat as FeatureKind)} onOpen={() => setPreview({ items: [it], at: 0 })} />;
  };

  /* what the assets' places do (library/CommunityAssets): save and open a pack, open a thing among others */
  const hands: AssetsHands = {
    lang, packIn, packNewer, onSave: addPack, onPack: (p) => open(`${PACK_PAGE}${p.id}`), onItem: (list, at) => setPreview({ items: list, at }),
    kindName, saves: (p) => stats[p.id]?.installs ?? null,
  };
  /* a pack: what it holds, each seen or heard large; got whole, removed, or got again when the Community has a newer one (`pack:<id>`) */
  const packPage = opened?.startsWith(PACK_PAGE) ? library?.packs?.find((p) => p.id === opened.slice(PACK_PAGE.length)) : undefined;
  if (packPage) {
    const things = packItems(library, packPage);
    const shape = shapeOf(things[0]?.cat ?? packPage.cats[0] ?? '');
    /* a page of its things: moving pictures, stickers and words in a grid, its maker said once at its head; sounds and
       music in a list, heard in place as the library drawer hears them */
    return (
      <>
        <PackPage pack={packPage} items={things} lang={lang} here={packIn(packPage)} newer={packNewer(packPage)} own={isMine(packPage.by)}
          shape={shape} view={(shown, all, from) => (shape === 'sound' ? <AudioRows items={shown} hands={hands} inPack />
            : <div className={ASSET_GRID[shape]}>{shown.map((it, i) => assetTile(it, from + i, all, false))}</div>)}
          onBack={() => open(null)}
          onAdd={() => addPack(packPage)} onRemove={() => removePack(packPage)} onUpdate={() => updatePack(packPage)}
          {...(putInFilm ? { onUse: () => putInFilm(packPage) } : {})}
          more={<MakerPacks pack={packPage} hands={hands} {...(packPage.by ? { onMaker: () => showPluginsLine(`author:${(packPage.by ?? '').toLowerCase()}`) } : {})} />}
          {...(packPage.by ? { onAuthor: () => showPluginsLine(`author:${(packPage.by ?? '').toLowerCase()}`) } : {})} />
        {lightbox}
      </>
    );
  }

  /* one's own profile (the account menu's way to it): their page as anyone's, or, with none yet, made here */
  if (line === 'me' && !me.profile) {
    if (me.making || !me.read) return <div className="grid min-h-0 flex-1 place-items-center text-[var(--text-muted)]" role="status" aria-label={t('gallery.loading')}><Loader2 size={20} className="animate-spin" /></div>;
    return me.read ? <ProfileStart signedIn={me.signedIn} failed={me.failed} avatar={me.avatar} shownName={me.shownName} suggested={me.randomName}
      onSignIn={() => void providers.signIn('openfilm')} onMake={me.make} onRetry={me.retry} /> : null;
  }
  /* an author's page: what they made, plugins and skills as Discover lists them, then the library's things */
  const authorWho = line.startsWith('author:') ? line.slice('author:'.length) : line === 'me' ? me.profile?.name ?? null : null;
  if (authorWho) {
    const who = authorWho;
    /* theirs under any name they have had: a rename leaves what was shared under the name it had then (issue 718) */
    const whose = new Set([who.toLowerCase(), ...authorNames]);
    const byWho = (name: string | null | undefined) => Boolean(name && whose.has(name.toLowerCase()));
    const theirs = found.filter((k) => communityOf(k) && byWho(authorOf(k)));
    const theirThings = (library?.items ?? []).filter((it) => byWho(it.by) && matches(nameOf(it.name, lang), ...(it.tags ?? [])));
    /* the films they shared as examples */
    const theirFilms = examples.filter((e) => byWho(e.owner) && matches(e.title, e.description));
    /* in the desktop's Community page: their page, as a community's makers have (CommunityHome CreatorPage) */
    if (inPage) {
      const mine = found.filter((k) => byWho(authorOf(k)));
      const assets = creatorAssets();
      const theirPacks = assets.packs.filter(p => byWho(p.by) && matches(nameOf(p.name, lang), p.by));
      const alone = assets.items.filter(item => byWho(item.by) && matches(nameOf(item.name, lang), ...(item.tags ?? [])));
      const filmWork = (e: Example): CreatorResource => ({ key: `film:${e.id}`, kind: 'films', film: e, title: wordIn(e.words, 'title', lang, e.title), meta: exampleKind(e.category), corner: lengthOf(e.duration), entry: e.owner ? exampleEntry({ id: e.id, owner: e.owner, ...(e.shared ? { shared: true as const } : {}) }) : null, cover: (hover) => <ExampleCover example={e} playing={hover} />, onOpen: () => open(`${EXAMPLE_PAGE}${e.id}`) });
      const skillWork = (k: SkillEntry): CreatorResource => ({
        key: k.uid, kind: isPlugin(k) ? 'plugins' : 'skills', title: words(k).title, meta: t(`assetDrawer.skillCat_${categoryOfSkill(k)}`), users: stats[k.uid]?.installs ?? null, entry: skillEntry(k.uid), onOpen: () => open(k.uid),
        /* a row: its mark, what it does */
        icon: isPlugin(k) ? <WorkbenchMark plugin={pluginOfSkill(k)} size={56} /> : <SkillMark skill={k} size={56} />, summary: words(k).summary,
        /* a skill has no picture of its own: the one mark every skill has, large, as a plugin its icon */
        cover: () => (!isPlugin(k) && k.cover ? <img src={k.cover} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
          : <span className="absolute inset-0 grid place-items-center bg-[var(--bg-field)]">{isPlugin(k) ? <WorkbenchMark plugin={pluginOfSkill(k)} size={64} /> : <SkillMark skill={k} size={64} />}</span>),
      });
      /* a pack is one work: what it holds is its own page */
      const packWork = (p: LibraryPack): CreatorResource => {
        const held = packItems(library, p);
        return {
          key: `pack:${p.id}`, kind: 'assets', title: nameOf(p.name, lang), entry: packEntry(p),
          meta: p.cats.map((c) => t(`assetDrawer.cat_${c}`)).join(t('assetDrawer.listSep')),
          corner: t('communityHome.cardItems').replace('{n}', String(held.length || p.count)),
          users: stats[p.id]?.installs ?? null,
          cover: () => <PackCover pack={p} first={held[0]} lang={lang} />, onOpen: () => open(`${PACK_PAGE}${p.id}`),
        };
      };
      const articleWork = (a: CommunityTutorial): CreatorResource => ({
        key: `article:${a.owner}/${a.name}`, kind: 'articles', title: articleTitle(a, lang), entry: articleEntry(a), article: a,
        cover: () => <img src={tutorialsApi.cover(a)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />,
        onOpen: () => showPluginsLine('tutorials', `${a.owner}/${a.name}`),
      });
      const theirArticles = (articles ?? []).filter((a) => byWho(a.owner) && matches(articleTitle(a, lang), a.description))
        /* the newest first, as a maker's page lists what they wrote */
        .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
      const resources: CreatorResource[] = [
        ...theirFilms.map(filmWork),
        ...theirArticles.map(articleWork),
        ...mine.map(skillWork),
        /* OpenFilm's own plugins (those it comes with, none someone else made: its workbenches, not those still to come)
           are its works too, on its page as anyone's plugins are on theirs, each opening its own page; a connector is
           OpenFilm's as a provider is, of no account */
        ...(byOpenFilm(who) ? own.filter((p) => !p.skill && ownBench(p) && !isConnector(p) && !p.soon && matches(pluginWords(p).title, pluginWords(p).summary, p.id)).map((p): CreatorResource => {
          const { likes, installs } = pluginCounts(p);
          return {
            key: `plugin:${p.id}`, kind: 'plugins', title: pluginWords(p).title, summary: pluginWords(p).summary,
            entry: p.builtIn || likes !== null ? skillEntry(`openfilm/${p.id}`) : null, users: installs,
            meta: t('assetDrawer.shelfEditors'), icon: <WorkbenchMark plugin={p} size={56} />,
            cover: () => <span className="absolute inset-0 grid place-items-center bg-[var(--bg-field)]"><WorkbenchMark plugin={p} size={64} /></span>,
            onOpen: () => open(`${PLUGIN_PAGE}${p.id}`),
          };
        }) : []),
        ...theirPacks.map(packWork),
        /* and what they shared on its own, in no pack of theirs */
        ...alone.map((it, i, list): CreatorResource => ({ key: `asset:${it.id}`, kind: 'assets', title: nameOf(it.name, lang), meta: t(`assetDrawer.cat_${it.cat}`), cover: () => <AssetCover item={it} lang={lang} />, onOpen: () => setPreview({ items: list, at: i }) })),
      ];
      /* one's own page: what they bookmarked and what they liked, each work as the Community lists it (whoever made it),
         the newest first; one the Community no longer lists is left out */
      const byEntry = new Map<string, CreatorResource>();
      if (line === 'me') {
        for (const e of examples) { const r = filmWork(e); if (r.entry) byEntry.set(r.entry, r); }
        for (const a of articles ?? []) { const r = articleWork(a); byEntry.set(r.entry!, r); }
        for (const k of skills) if (k.source === 'official' && !k.core) byEntry.set(skillEntry(k.uid), skillWork(k));
        /* and OpenFilm's own plugins the Community lists, @openfilm's entries (the browser too, got from its page) */
        for (const p of own) if ((p.builtIn || pluginCounts(p).likes !== null) && !p.soon && ownBench(p)) {
          byEntry.set(skillEntry(`openfilm/${p.id}`), {
            key: `plugin:${p.id}`, kind: 'plugins', title: pluginWords(p).title, summary: pluginWords(p).summary, entry: skillEntry(`openfilm/${p.id}`),
            meta: t(isConnector(p) ? 'assetDrawer.shelfConnectors' : 'assetDrawer.shelfEditors'), icon: <WorkbenchMark plugin={p} size={56} />,
            cover: () => <span className="absolute inset-0 grid place-items-center bg-[var(--bg-field)]"><WorkbenchMark plugin={p} size={64} /></span>,
            onOpen: () => open(`${PLUGIN_PAGE}${p.id}`),
          });
        }
        for (const p of library?.packs ?? []) { const entry = packEntry(p); if (entry && !p.retired) byEntry.set(entry, packWork(p)); }
      }
      const worksOf = (entries: Iterable<string>) => [...entries].map((entry) => byEntry.get(entry)).filter((r): r is CreatorResource => Boolean(r));
      const savedWorks = worksOf(social.saved);
      const likedWorks = worksOf(social.liked);
      return (
        <>
          {consent.dialog}
          <CreatorView key={line} name={who} resources={resources} {...(line === 'me' ? { saved: savedWorks, liked: likedWorks } : {})} />
          {lightbox}
        </>
      );
    }
    return (
      <PluginsPage key={line} title={who} note={t('assetDrawer.note_author').replace('{n}', String(theirs.length + theirFilms.length + theirThings.length))}>
        {consent.dialog}
        <AuthorHead name={who} />
        {theirFilms.length ? <div className={`mb-10 ${EXAMPLE_GRID}`}>{theirFilms.map((e) => <ExampleTile key={e.id} example={e} kind={exampleKind(e.category)} />)}</div> : null}
        {theirs.length ? <div className={`mb-10 ${STORE_GRID}`}>{theirs.map(catalogCard)}</div> : null}
        {theirThings.length ? <div className={ASSET_GRID.video}>{theirThings.map(assetTile)}</div> : null}
        {lightbox}
      </PluginsPage>
    );
  }

  /* what there is of each sort: OpenFilm's own plugins (turned on here), the catalog's plugins and skills (installed
     here), what is still being made */
  const ownPlugins = ownMatched.filter(ownBench);
  const catalogPlugins = offered.filter((k) => isPlugin(k));
  const catalogSkills = offered.filter((k) => !isPlugin(k));
  const byInstalls = <T extends SkillEntry>(list: T[]) => [...list].sort((a, b) => (stats[b.uid]?.installs ?? 0) - (stats[a.uid]?.installs ?? 0));

  /* Mine: what the person has, managed as Settings lists things. What can be updated first; their plugins in their
     order (dragged to change it: the top right's menu and its keys follow), each on its switch; their skills, each on
     its switch; what an agent brings of its own and what it connects to, folded into a line each */
  /* the Community's 已收藏 (`mine`) is what was bookmarked there only; what the person has is the Library's: its Tools
     (`tools`: plugins, skills, connectors, their updates) and its packs (`packs`: the Community's saved) */
  if (line === 'mine' || line === 'tools' || line === 'packs') {
    const tools = line === 'tools';
    /* one sort of them, as the Library's side lists them: the editors (plugins with a workbench), the connectors, the
       skills (the services and the models on this computer are Settings') */
    const sort = tools ? sub : null;
    const showEditors = tools && (!sort || sort === 'editors');
    const showConnectors = tools && (!sort || sort === 'connectors');
    const showSkills = tools && (!sort || sort === 'skills');
    const group = (title: string, note: string | undefined, children: React.ReactNode) => sort && bare
      ? <div className="library-pane-group">{note ? <p className="library-pane-hint">{note}</p> : null}{children}</div>
      : <Shelf title={title} note={note}>{children}</Shelf>;
    const theirBenches = listed.filter((k) => isPlugin(k) && !k.connector);
    /* connectors from the Community, and the person's own (added by their address) */
    const theirConnectors = listed.filter((k) => k.connector);
    const skillOf = new Map(theirBenches.map((k) => [k.uid, k]));
    /* the workbenches, in the order the top right shows them; the connectors apart, with the agents' own (no place up there) */
    const benchList = inPersonsOrder([...ownPlugins.filter((p) => isInstalled(p) && !isConnector(p)), ...theirBenches.map(pluginOfSkill)], benchOrder);
    const connectorRows = [...ownPlugins.filter((p) => isInstalled(p) && isConnector(p)).map((p): GroupItem => {
      const { title, summary } = pluginWords(p);
      /* connected or not is said of one the app connects; through a company's command line, there is nothing here to connect */
      const states = p.mcpServers ? connectorStates : undefined;
      return { key: p.id, icon: <WorkbenchMark plugin={p} size={36} />, title, summary, dim: !p.on, onOpen: () => open(`${PLUGIN_PAGE}${p.id}`),
        badges: p.beta ? <Beta>{t('assetDrawer.pluginBeta')}</Beta> : undefined,
        control: <MineControl off={!p.on} label={t('assetDrawer.manageNamed').replace('{name}', title)}
          note={states ? t(states.get(connectorIdOf(p))?.connected ? 'assetDrawer.connectorConnected' : 'assetDrawer.connectorNotConnected') : undefined}
          items={[...(states ? connectorItems(p) : []),
            ...manageItems({ on: p.on, title, onTurn: (on) => turnPlugin(p, on), onRemove: () => dropPlugin(p), onOpen: () => open(`${PLUGIN_PAGE}${p.id}`) })]} /> };
    }), ...theirConnectors.map((k): GroupItem => {
      const p = pluginOfSkill(k);
      const title = words(k).title;
      return { key: k.uid, icon: <WorkbenchMark plugin={p} size={36} />, title, summary: words(k).summary, dim: Boolean(k.off), onOpen: () => open(k.uid),
        badges: rowBadges(k),
        control: <MineControl off={Boolean(k.off)} label={t('assetDrawer.manageNamed').replace('{name}', title)}
          note={connectorStates ? t(connectorStates.get(connectorIdOf(p))?.connected ? 'assetDrawer.connectorConnected' : 'assetDrawer.connectorNotConnected') : undefined}
          items={[...(connectorStates ? connectorItems(p) : []),
            ...manageItems({ on: !k.off, title, onTurn: (on) => turnSkill(k, on), onRemove: () => dropSkill(k), onOpen: () => open(k.uid), trash: k.source !== 'official' })]} /> };
    })];
    /* the keys the top right's menu gives them */
    const keyed = benchList.filter((p) => p.on && p.workbench);
    const benchItems = benchList.map((p): BenchTileItem => {
      const k = skillOf.get(p.id);
      const at = keyed.indexOf(p);
      const keyHint = at >= 0 && at < 9 ? `${MAC ? '⌥' : 'Alt+'}${at + 1}` : undefined;
      if (k) {
        const title = words(k).title;
        return { plugin: p, title, summary: words(k).summary, keyHint, onOpen: () => open(k.uid),
          badges: rowBadges(k),
          control: <MineControl off={Boolean(k.off)} label={t('assetDrawer.manageNamed').replace('{name}', title)}
            items={manageItems({ on: !k.off, title, onTurn: (on) => turnSkill(k, on), onRemove: () => dropSkill(k), onOpen: () => open(k.uid), trash: k.source !== 'official' })} /> };
      }
      const { title, summary } = pluginWords(p);
      return { plugin: p, title, summary, keyHint, onOpen: () => open(`${PLUGIN_PAGE}${p.id}`),
        badges: p.beta ? <Beta>{t('assetDrawer.pluginBeta')}</Beta> : undefined,
        control: <MineControl off={!p.on} label={t('assetDrawer.manageNamed').replace('{name}', title)}
          items={manageItems({ on: p.on, title, onTurn: (on) => turnPlugin(p, on), onRemove: p.builtIn ? undefined : () => dropPlugin(p), onOpen: () => open(`${PLUGIN_PAGE}${p.id}`) })} /> };
    });
    const connectors = agents.mcp.map((g) => ({ ...g, servers: g.servers.filter((k) => matches(k.name, k.detail)) })).filter((g) => g.servers.length);
    const mineSkills = inOrder(listed.filter((k) => !isPlugin(k)), categoryOfSkill);
    const ownSkills = ownMatched.filter((p) => !ownBench(p) && !p.soon && isInstalled(p));
    const updates = listed.filter((k) => ((k.update && !k.revoked) || k.replacedBy) && (sort === 'editors' ? isPlugin(k) : sort === 'skills' ? !isPlugin(k) : !sort));
    const skillRows: GroupItem[] = [
      ...ownSkills.map((p): GroupItem => {
        const { title, summary } = pluginWords(p);
        return { key: p.id, icon: <WorkbenchMark plugin={p} size={36} />, title, summary, dim: !p.on, onOpen: () => open(`${PLUGIN_PAGE}${p.id}`),
          badges: p.beta ? <Beta>{t('assetDrawer.pluginBeta')}</Beta> : undefined,
          control: <MineControl off={!p.on} label={t('assetDrawer.manageNamed').replace('{name}', title)}
            items={manageItems({ on: p.on, title, onTurn: (on) => turnPlugin(p, on), onRemove: p.builtIn ? undefined : () => dropPlugin(p), onOpen: () => open(`${PLUGIN_PAGE}${p.id}`) })} /> };
      }),
      ...mineSkills.map((k): GroupItem => ({
        key: k.uid, icon: <SkillMark skill={k} size={36} />, title: words(k).title, dim: Boolean(k.off), onOpen: () => open(k.uid),
        summary: k.revoked ? t('gallery.revokedNote').replace('{reason}', t(`gallery.revoked_${k.revoked.reason}`)) : k.waits ? t('assetDrawer.waitsNote') : words(k).summary,
        badges: rowBadges(k),
        control: k.revoked ? <span className="text-[13px] font-medium text-[var(--err)]">{t('gallery.revokedShort')}</span>
          : k.waits ? <AddButton label={t('assetDrawer.reviewAndAllow')} text={t('assetDrawer.reviewAndAllow')} onClick={() => open(k.uid)} />
          : <MineControl off={Boolean(k.off)} label={t('assetDrawer.manageNamed').replace('{name}', words(k).title)}
            items={manageItems({ on: !k.off, title: words(k).title, onTurn: (on) => turnSkill(k, on), onRemove: k.core ? undefined : () => dropSkill(k), onOpen: () => open(k.uid), trash: k.source !== 'official' })} />,
      })),
    ];
    /* the library's packs the person got from the Community (OpenFilm's own taken out are put back from the drawer's + 添加) */
    const packThumb = (p: LibraryPack) => (
      <span className="relative block h-9 w-9 overflow-hidden rounded-[9px] bg-[var(--bg-pressed)]"><PackCover pack={p} first={packItems(library, p)[0]} lang={lang} /></span>
    );
    const packRows: GroupItem[] = [
      ...(library?.packs ?? []).filter((p) => !p.lone && added.includes(p.id) && matches(nameOf(p.name, lang), p.by)).map((p): GroupItem => {
        const name = nameOf(p.name, lang);
        const newer = packNewer(p);
        return { key: `pack:${p.id}`, icon: packThumb(p), title: name, onOpen: () => open(`${PACK_PAGE}${p.id}`),
          summary: [p.by ? makerName(p.by) : '', t('assetDrawer.countItems').replace('{n}', p.count.toLocaleString()), p.version ? `v${p.version}` : ''].filter(Boolean).join(' · '),
          badges: newer ? <span className="shrink-0 rounded-full bg-[var(--text)] px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-[var(--dialog-main)]">{t('assetDrawer.packNewer')}</span> : undefined,
          control: (
            <span className="flex items-center gap-1.5">
              {newer ? <AddButton label={t('assetDrawer.packUpdate').replace('{v}', String(p.version))} text={t('assetDrawer.update')} onClick={() => updatePack(p)} /> : null}
              <ManageButton label={t('assetDrawer.manageNamed').replace('{name}', name)} items={[
                { id: 'page', label: t('assetDrawer.managePage'), icon: <ArrowUpRight size={15} />, onSelect: () => open(`${PACK_PAGE}${p.id}`) },
                { id: 'sep', separator: true },
                { id: 'remove', label: t('assetDrawer.packRemove'), icon: <Trash2 size={15} />, danger: true, onSelect: () => removePack(p) },
              ]} />
            </span>
          ) };
      }),
    ];
    /* the Library's filter: those on, or those off (what an agent brings of its own: under all only) */
    const kept = (on: boolean) => state === 'all' || (state === 'on') === on;
    const benchShown = benchItems.filter((it) => kept(it.plugin.on));
    const connectorShown = connectorRows.filter((it) => kept(!it.dim));
    const skillShown = skillRows.filter((it) => kept(!it.dim));
    const agentSkills = state === 'all' ? agentsOwn : [];
    const agentConnectors = state === 'all' ? connectors : [];
    /* dragged while some are filtered out: those keep their places, the ones shown take theirs in the new order */
    const orderWith = (ids: string[]) => {
      const shownIds = new Set(ids);
      let i = 0;
      return benchItems.map((it) => (shownIds.has(it.plugin.id) ? ids[i++]! : it.plugin.id));
    };
    const selfFresh = selfUpdates.filter((u) => u.at > selfSeen);
    /* a connector of the person's own, added by its address: in the app, among their tools */
    const canAddConnector = tools && Boolean(studioHost?.connectors?.add);
    const nothing = line === 'mine' ? !social.saved.length : line === 'packs' ? !packRows.length
      : !(showEditors && benchShown.length) && !(showConnectors && (connectorShown.length || agentConnectors.length || canAddConnector))
        && !(showSkills && (skillShown.length || agentSkills.length));
    const count = t('assetDrawer.mineCount').replace('{plugins}', String(benchItems.length + connectorRows.length)).replace('{skills}', String(skillRows.length));
    return (
      <PluginsPage key={`${line}:${sort ?? ''}`} bare={bare} title={line === 'tools' ? t(sort === 'editors' ? 'desktopNavigation.libEditors' : sort === 'connectors' ? 'desktopNavigation.libConnectors'
          : sort === 'skills' ? 'desktopNavigation.libSkills' : 'desktopNavigation.libTools')
        : line === 'packs' ? t('desktopNavigation.libPacks') : t('communityHome.saved')} note={nothing || !tools || sort ? undefined : count}>
        {consent.dialog}
        {status}
        {/* what the person bookmarked in the Community to come back to, the newest first */}
        {line === 'mine' ? <SavedShelf card={shelfCard} find={(entry) => {
          const skill = listed.find((k) => skillEntry(k.uid) === entry);
          if (skill) return { kind: 'skill', key: entry, skill };
          const example = examples.find((e) => e.owner && exampleEntry({ id: e.id, owner: e.owner, ...(e.shared ? { shared: true as const } : {}) }) === entry);
          if (example) return { kind: 'example', key: entry, example };
          const pack = (library?.packs ?? []).find((p) => packEntry(p) === entry);
          return pack ? { kind: 'pack', key: entry, pack } : null;
        }} /> : null}
        {/* what updated by itself since the person last looked: said once */}
        {tools && selfFresh.length ? (
          <div role="status" data-self-updates="" className="mb-6 flex items-start gap-3 rounded-[12px] bg-[var(--bg-field)] px-4 py-3">
            <RefreshCw size={15} strokeWidth={1.8} aria-hidden className="mt-0.5 shrink-0 text-[var(--text-muted)]" />
            <ul className="m-0 min-w-0 flex-1 list-none p-0 text-[13px] leading-[19px] text-[var(--text-muted)]">
              {selfFresh.slice(0, 5).map((u) => {
                const k = listed.find((s) => s.uid === u.uid);
                return <li key={`${u.uid}@${u.version}`}><span className="font-medium text-[var(--text)]">{k ? words(k).title : u.uid}</span>{' '}
                  {(u.replaced ? t('gallery.verReplaced').replace('{old}', u.replaced.version ?? u.replaced.uid)
                    : u.notes ? t('gallery.verSelf').replace('{notes}', u.notes) : t('gallery.verSelfPlain')).replace('{version}', u.version)}</li>;
              })}
            </ul>
            <button type="button" onClick={() => { const at = selfFresh[0]!.at; setSelfSeen(at); try { localStorage.setItem(SELF_SEEN_KEY, at); } catch { /* private window */ } }}
              className="shrink-0 rounded-md px-2 py-1 text-[12.5px] text-[var(--text)] hover:bg-[var(--bg-hover)]">{t('gallery.verSeen')}</button>
          </div>
        ) : null}
        {tools && updates.length ? (
          <Shelf title={t('assetDrawer.updates')}>
            {updates.filter(plainUpdate).length > 1 ? (
              <div className="mb-3 flex justify-end"><UpdatePill label={t('assetDrawer.updateAll')} text={t('assetDrawer.updateAll')} busy={installing != null} onClick={() => updateAll(updates)} /></div>
            ) : null}
            <GroupList items={updates.map((k): GroupItem => {
              /* retired, another in its place: a move, said as one */
              const to = !k.update ? k.replacedBy : undefined;
              if (to) {
                const next = skills.find((s) => s.uid === to.uid);
                return {
                  key: `replace:${k.uid}`, icon: <SkillMark skill={k} size={36} />, title: words(k).title, onOpen: () => open(k.uid),
                  summary: t('gallery.replacedRow').replace('{name}', next ? words(next).title : to.uid).replace('{version}', to.version),
                  control: to.needsOpenFilm && !to.installed ? <span className="text-[12.5px] text-[var(--text-faint)]">{t('gallery.verNeeds').replace('{version}', to.needsOpenFilm)}</span>
                    : <AddButton label={t('gallery.replace')} text={t('gallery.replace')} busy={installing === k.uid} onClick={() => replaceOne(k)} />,
                };
              }
              return {
                key: `update:${k.uid}`, icon: <SkillMark skill={k} size={36} />, title: words(k).title, onOpen: () => open(k.uid),
                summary: k.update!.notes ? t('gallery.verNotes').replace('{version}', k.update!.version).replace('{notes}', k.update!.notes) : t('gallery.updateOut').replace('{version}', k.update!.version),
                control: k.update!.needsOpenFilm ? <span className="text-[12.5px] text-[var(--text-faint)]">{t('gallery.verNeeds').replace('{version}', k.update!.needsOpenFilm)}</span> : <AddButton label={t('assetDrawer.update')} text={t('assetDrawer.update')} busy={installing === k.uid}
                  onClick={() => updateOne(k)} />,
              };
            })} />
          </Shelf>
        ) : null}
        {showEditors && benchShown.length ? (
          group(t('assetDrawer.tab_plugins'), undefined, <>
            <BenchGrid items={benchShown} onOrder={(ids) => { void setWorkbenchOrder(orderWith(ids)); }} />
          </>)
        ) : null}
        {showConnectors && (connectorShown.length || agentConnectors.length || canAddConnector) ? (
          group(t('assetDrawer.connectors'), undefined, <>
            {connectorShown.length ? <GroupList items={connectorShown} /> : null}
            {canAddConnector ? (
              <button type="button" onClick={() => setAddingConnector(true)} data-add-connector-open=""
                className="mt-1 inline-flex h-9 items-center gap-2 rounded-[8px] px-2 text-[13.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                <Plus size={15} strokeWidth={1.8} aria-hidden />{t('assetDrawer.connectorAdd')}
              </button>
            ) : null}
            <AddConnectorDialog open={addingConnector} onClose={() => setAddingConnector(false)} onAdded={() => { forgetSeenSkills(); void sourcesApi.skills(projectId).then(setSkills); }} />
            {agentConnectors.map((g) => (
              <FoldedGroup key={`mcp:${g.id}`} icon={Puzzle} title={t('assetDrawer.agentConnectorsTitle').replace('{name}', g.name)}
                count={t('assetDrawer.agentConnectorsCount').replace('{n}', String(g.servers.length))}
                footnote={g.filtered ? t('assetDrawer.connectorsNote').replace('{name}', g.name) : t('assetDrawer.connectorsAll').replace('{name}', g.name)}>
                {g.servers.map((k) => (
                  <AgentLine key={k.name} title={k.name} detail={k.detail}
                    control={g.filtered ? <SettingsSwitch checked={k.allowed} onChange={(on) => agents.allowMcp(g.id, k.name, on)} label={t(k.allowed ? 'gallery.turnOff' : 'gallery.turnOn').replace('{name}', k.name)} /> : null} />
                ))}
              </FoldedGroup>
            ))}
          </>)
        ) : null}
        {showSkills && (skillShown.length || agentSkills.length) ? (
          group(t('assetDrawer.tab_skills'), undefined, <>
            {skillShown.length ? <GroupList items={skillShown} /> : null}
            {agentSkills.map((g) => (
              <FoldedGroup key={`skills:${g.id}`} icon={BookOpenText} title={t('assetDrawer.agentSkillsTitle').replace('{name}', g.name)}
                count={t('assetDrawer.agentSkillsCount').replace('{n}', String(g.skills.length)).replace('{on}', String(g.skills.filter((k) => k.allowed).length))}
                footnote={t('assetDrawer.agentOwnNote').replace('{name}', g.name)}>
                {g.skills.map((k) => (
                  <AgentLine key={k.name} title={k.name} detail={k.description}
                    control={<SettingsSwitch checked={k.allowed} onChange={(on) => agents.allow(g.id, k.name, on)} label={t(k.allowed ? 'gallery.turnOff' : 'gallery.turnOn').replace('{name}', k.name)} />} />
                ))}
              </FoldedGroup>
            ))}
          </>)
        ) : null}
        {line === 'packs' && packRows.length ? (
          <Shelf title={t('assetDrawer.minePacks')} note={t('assetDrawer.note_minePacks')}>
            <GroupList items={packRows} />
          </Shelf>
        ) : null}
        {nothing ? (line === 'mine' ? <Empty text={t('social.savedNone')} action={{ label: t('assetDrawer.place_featured'), run: () => showPluginsLine('featured') }} />
          : line === 'packs' ? <Empty text={t('desktopNavigation.libPacksNone')} action={{ label: t('assetDrawer.getMore'), run: () => openPlugins({ line: 'assets' }) }} />
          : <Empty text={t(q || state !== 'all' ? 'desktopNavigation.libToolsNoneHere' : sort === 'connectors' ? 'libraryPage.noConnectors' : sort === 'skills' ? 'libraryPage.noSkills' : 'assetDrawer.mineNone')}
            action={q || state !== 'all' ? undefined : { label: t(sort === 'connectors' ? 'libraryPage.fromCommunity' : sort === 'skills' ? 'libraryPage.othersSkills' : 'assetDrawer.tab_plugins'),
              run: () => openPlugins(sort === 'skills' ? { line: 'skills' } : { line: 'plugins', sub: sort }) }} />) : null}
      </PluginsPage>
    );
  }

  /* Count the same catalog works as the creator page. A pack counts once. */
  const creatorsOf = () => {
    const counts = new Map<string, number>();
    const assets = creatorAssets();
    const owners = [
      ...offered.map(authorOf),
      /* OpenFilm's own plugins are @openfilm's works, its connectors not (OpenFilm's as its providers are) */
      ...ownPlugins.filter(plugin => !plugin.skill && !plugin.soon && !isConnector(plugin)).map(() => 'openfilm'),
      ...examples.map(example => example.owner),
      /* their posts, which their page counts among their works too */
      ...(articles ?? []).map(article => article.owner),
      ...assets.packs.map(pack => pack.by),
      ...assets.items.map(item => item.by),
    ];
    for (const owner of owners) {
      if (!owner) continue;
      const name = owner.toLowerCase();
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts].map(([name, count]) => ({ name, count })).filter((m) => matches(m.name, makerName(m.name))).sort((a, b) => b.count - a.count);
  };
  /* Each result type shows its full set of matches in the same place under the search tabs. */
  if ((inPage || line === 'featured') && q && searchResults) {
    const result = searchResults.term === query.trim() ? searchResults.matches : null;
    const matchedCode = [...(result?.plugins ?? []), ...(result?.skills ?? [])];
    const films = searchHits(result?.films ?? [], examples, filmKey);
    const posts = searchHits(result?.posts ?? [], articles ?? [], articleEntry);
    const openPost = (a: CommunityTutorial) => { onQuery?.(''); openTutorial(a.owner, a.name); };
    const skillsFound = searchHits(matchedCode, catalogSkills, k => skillEntry(k.uid));
    const pluginsFound = [...searchHits(result?.plugins ?? [], ownPlugins.filter(p => !p.soon), p => `${PLUGIN_PAGE}${p.id}`).map(pluginCard),
      ...searchHits(matchedCode, catalogPlugins, k => skillEntry(k.uid)).map(catalogCard)];
    const packsFound = searchHits(result?.packs ?? [], packsOf(null).filter(p => !p.lone), p => packEntry(p) ?? '');
    const packCategories = [
      { key: 'all' as const, label: t('assetDrawer.allItems'), count: packsFound.length },
      ...[...new Set([...IN_PAGE_KINDS, ...packsFound.flatMap(p => p.cats)])].flatMap(key => {
        const count = packsFound.filter(p => p.cats.some(cat => cat === key)).length;
        return count ? [{ key, label: kindName(key), count }] : [];
      }),
    ];
    const selectedPackCategory = (searchPackTab?.query === q ? packCategories.find(category => category.key === searchPackTab.kind) : undefined) ?? packCategories[0]!;
    const visiblePacks = selectedPackCategory.key === 'all' ? packsFound : packsFound.filter(p => p.cats.some(cat => cat === selectedPackCategory.key));
    const people = result?.creators ?? [];
    const filmTile = (e: Example) => <ExampleTile key={e.id} example={e} kind={exampleKind(e.category)} />;
    const packCard = (p: LibraryPack) => shelfCard({ kind: 'pack', key: `pack:${p.id}`, pack: p });
    /* the collections whose title, words or maker hold what was searched for */
    const collectionsFound = collections.filter((c) => [c.title, c.description, c.owner].some((x) => x.toLowerCase().includes(q)));
    const person = (m: SearchCreator) => <CreatorCard key={m.name} name={m.name} identity={m} onOpen={() => { onQuery?.(''); showPluginsLine(`author:${m.name}`); }} />;
    const sections: { key: SearchKind; label: string; count: number; render: () => React.ReactNode }[] = [
      { key: 'films', label: t('communityHome.films'), count: films.length, render: () => <div className={home.gridFilms}>{films.map(filmTile)}</div> },
      { key: 'collections', label: t('collection.many'), count: collectionsFound.length, render: () => <CollectionGrid collections={collectionsFound} /> },
      { key: 'skills', label: t('assetDrawer.tab_skills'), count: skillsFound.length, render: () => <div className={STORE_GRID}>{skillsFound.map(k => skillCard(k, false, true))}</div> },
      { key: 'assets', label: t('communityHome.assets'), count: packsFound.length, render: () => <>
        <BrowseTabs variant="capsule" label={t('communityHome.assets')} choices={packCategories} value={selectedPackCategory.key}
          onChange={kind => setSearchPackTab({ query: q, kind })} panel={searchPacksPanel} />
        <div id={searchPacksPanel} role="tabpanel" aria-label={selectedPackCategory.label} tabIndex={0} className={COVER_GRID}>
          {visiblePacks.map(packCard)}
        </div>
      </> },
      { key: 'plugins', label: t('assetDrawer.tab_plugins'), count: pluginsFound.length, render: () => <div className={STORE_GRID}>{pluginsFound}</div> },
      { key: 'posts', label: t('articles.title'), count: posts.length, render: () => <div className={home.gridPosts}>
        {posts.map(a => <ArticleTile key={articleEntry(a)} article={a} onOpen={openPost} />)}
      </div> },
      { key: 'creators', label: t('communityHome.creators'), count: people.length,
        render: () => <div className={home.searchCreators}>{people.map(person)}</div> },
    ];
    const groups = orderSearchGroups(sections.filter(group => group.count > 0), query, people);
    const selected = (searchTab?.query === q ? groups.find(group => group.key === searchTab.kind) : undefined) ?? groups[0];
    return (
      <div key={q} className={home.page} data-community-scroll="" data-community-search={q}>
        <div className={`${home.column} ${home.searchColumn}`}>
          <CommunityPageHead title={t('communityHome.searchTitle').replace('{q}', query.trim())} />
          {!result ? <Empty text={t(searchResults.failed ? 'communityHome.searchUnavailable' : 'gallery.loading')}
            action={searchResults.failed ? { label: t('assetDrawer.discoverRetry'), run: searchResults.retry } : undefined} />
            : selected ? <>
              <BrowseTabs variant="search" label={t('communityHome.searchCrumb')} choices={groups} value={selected.key}
                onChange={kind => setSearchTab({ query: q, kind })} panel={searchPanel} />
              <div id={searchPanel} role="tabpanel" aria-label={selected.label} tabIndex={0} className={home.searchPanel}>
                {selected.render()}
              </div>
            </> : <Empty text={t('communityHome.searchNone').replace('{q}', query.trim())} action={onQuery ? { label: t('communityHome.searchClear'), run: () => onQuery('') } : undefined} />}
        </div>
        {consent.dialog}
        {lightbox}
      </div>
    );
  }

  /* the desktop page's own places: OpenFilm's guides, the model leaderboard, the makers */
  if (line === 'tutorials') return <TutorialsPage />;
  /* a post: a new one each time (`new:…`), or a draft of the person's taken up again (`draft:<id>`) */
  if (line === 'write') return <ArticleWritePage key={sub ?? 'write'} start={sub} />;
  if (line.startsWith('write:')) return <ArticleWritePage key={line} of={line.slice('write:'.length)} />;
  /* a project published as a film (`film-publish:<project>`), or one of the person's films edited (`film-publish:@<owner>/<name>`) */
  if (line.startsWith('film-publish:')) {
    const edited = editedFilm(line);
    return edited ? <FilmEditPage key={line} owner={edited.owner} name={edited.name} /> : <FilmPublishPage key={line} projectId={line.slice('film-publish:'.length)} />;
  }
  if (line.startsWith('pack-publish:')) { const paths = packPublishPaths(line); return paths ? <PackPublishPage key={line} paths={paths} /> : null; }
  /* a plugin or a skill published: which one first (`code-publish:plugin`, `code-publish:skill`), then its page (its uid) */
  if (line.startsWith('code-publish:')) {
    const what = line.slice('code-publish:'.length);
    return what.includes('/') ? <CodePublishPage key={line} uid={what} /> : <CodeSourcePage key={line} kind={what === 'skill' ? 'skill' : 'plugin'} />;
  }
  if (line === 'benchmark') return <BenchmarkPage />;
  /* the creators' store (library/CommunityStores CreatorsFront): each maker with the sorts of work they made and some of
     their works, counted as creatorsOf counts them; Admin's maker (the home's first, else Featured's) large */
  if (line === 'creators' && inPage) {
    type Made = { kinds: Map<CreatorKind, number>; works: Array<MakerWork & { rank: number }> };
    const byMaker = new Map<string, Made>();
    const add = (owner: string | null | undefined, kind: CreatorKind, work: MakerWork, rank: number) => {
      if (!owner) return;
      const name = owner.toLowerCase();
      const m: Made = byMaker.get(name) ?? { kinds: new Map(), works: [] };
      m.kinds.set(kind, (m.kinds.get(kind) ?? 0) + 1);
      m.works.push({ ...work, rank });
      byMaker.set(name, m);
    };
    const picture = (src: string) => <img src={src} alt="" loading="lazy" decoding="async" draggable={false} />;
    const assets = creatorAssets();
    /* pictures first, the films before the rest; a skill or a plugin by how many use it */
    for (const e of examples) add(e.owner, 'films', { key: `film:${e.id}`, title: wordIn(e.words, 'title', lang, e.title), meta: exampleKind(e.category), corner: lengthOf(e.duration),
      ...(e.poster ? { picture: picture(e.poster) } : { icon: <Clapperboard size={18} aria-hidden /> }), onOpen: () => open(`${EXAMPLE_PAGE}${e.id}`) }, e.poster ? 0 : 3);
    for (const p of assets.packs) add(p.by, 'assets', { key: `pack:${p.id}`, title: nameOf(p.name, lang), meta: p.cats.map((c) => kindName(c as FeatureKind)).join(t('assetDrawer.listSep')),
      picture: <PackCover pack={p} first={packItems(library, p)[0]} lang={lang} />, onOpen: () => open(`${PACK_PAGE}${p.id}`) }, 1);
    for (const it of assets.items) add(it.by, 'assets', { key: `asset:${it.id}`, title: nameOf(it.name, lang), meta: kindName(it.cat as FeatureKind),
      picture: <AssetCover item={it} lang={lang} />, onOpen: () => setPreview({ items: [it], at: 0 }) }, 1);
    for (const a of articles ?? []) add(a.owner, 'articles', { key: `article:${a.owner}/${a.name}`, title: articleTitle(a, lang), meta: t('communityHome.creatorKind_articles'),
      ...(a.cover !== false ? { picture: picture(tutorialsApi.cover(a)) } : { icon: <BookOpenText size={18} aria-hidden /> }), onOpen: () => showPluginsLine('tutorials', `${a.owner}/${a.name}`) }, a.cover !== false ? 2 : 3);
    for (const k of offered) {
      const users = stats[k.uid]?.installs ?? 0;
      add(authorOf(k), isPlugin(k) ? 'plugins' : 'skills', { key: k.uid, title: words(k).title,
        meta: [t(isPlugin(k) ? 'communityHome.creatorKind_plugins' : 'communityHome.creatorKind_skills'), users ? t('stores.users').replace('{n}', users.toLocaleString()) : ''].filter(Boolean).join(' · '),
        icon: isPlugin(k) ? <WorkbenchMark plugin={pluginOfSkill(k)} size={40} /> : <SkillMark skill={k} size={40} />, onOpen: () => open(k.uid) }, 4 - Math.min(1, users / 1e6));
    }
    for (const p of ownPlugins.filter((plugin) => !plugin.skill && !plugin.soon && !isConnector(plugin))) {
      add('openfilm', 'plugins', { key: `plugin:${p.id}`, title: pluginWords(p).title, meta: t('assetDrawer.shelfEditors'), icon: <WorkbenchMark plugin={p} size={40} />,
        onOpen: () => open(`${PLUGIN_PAGE}${p.id}`) }, 4);
    }
    const makers: MakerShown[] = [...byMaker].map(([name, m]) => ({
      name, count: m.works.length,
      kinds: [...m.kinds].map(([kind, n]) => ({ kind, n })).sort((a, b) => b.n - a.n),
      works: [...m.works].sort((a, b) => a.rank - b.rank),
    })).sort((a, b) => b.count - a.count);
    const spotName = (featured?.homeItems?.creators?.[0] ?? featured?.makers?.[0])?.toLowerCase();
    return (
      <>
        <CreatorsFront title={t('communityHome.creators')} note={t('communityHome.creatorsNote')} makers={makers} spot={makers.find((m) => m.name === spotName) ?? null}
          search={storeQuery} searchLabel={storeSearch?.placeholder ?? t('stores.searchCreators')}
          field={<StoreSearch asked={storeQuery} onAsk={setStoreQuery} placeholder={storeSearch?.placeholder ?? t('stores.searchCreators')} kind="creators" projectId={projectId} />}
          kindName={(k) => t(`communityHome.creatorKind_${k}`)} say={(text) => savedNote.show(text)} onMaker={(name) => showPluginsLine(`author:${name}`)}
          make={{ title: t('stores.makeWorks'), text: t('stores.makeWorksNote'), docs: { label: t('stores.guide'), run: () => showPluginsLine('studio', 'guide') },
            publish: { label: t('communityHome.publish'), run: () => showPluginsLine('publish') } }} />
        {lightbox}
      </>
    );
  }
  if (line === 'creators') return <CreatorsPage makers={creatorsOf()} onMaker={(name) => showPluginsLine(`author:${name}`)} />;

  /* the plugins' and skills' pages in the desktop's Community page (River, 2026-12-07: plugins and skills back to their first
     versions, as there are too few yet): their search and Publish at their head, as the Community's bar holds crumbs only; what
     is typed narrows the page */
  const storeAsked = inPage ? storeQuery.trim().toLowerCase() : '';
  const storeHit = (...said: Array<string | undefined>) => !storeAsked || said.some((w) => w?.toLowerCase().includes(storeAsked));
  /* a store's kinds, its search and its Publish in one line, as the films' (library/StoreBar; River, 2026-12-19: "其他页面的也是
     一样的"); in a page of its own, outside the Community page, its kinds alone */
  const storeBar = <K extends string,>({ label, chips, chosen, onChip, panel, placeholder, kind, publish }: {
    label: string; chips: readonly BrowseChoice<K>[]; chosen: K; onChip: (key: K) => void; panel: string;
    placeholder: string; kind: QuickKind; publish: { label: string; items: readonly CommunityMenuItem[] } | null;
  }) => {
    const said = storeSearch?.placeholder ?? t(placeholder);
    return inPage
      ? <StoreBar className="-mt-3 mb-5" label={label} chips={chips} chosen={chosen} onChip={onChip} panel={panel} searchLabel={said} publish={publish}
        search={<StoreSearch asked={storeQuery} onAsk={setStoreQuery} placeholder={said} kind={kind} projectId={projectId} />} />
      : <div className="mb-8"><BrowseTabs label={label} choices={chips} value={chosen} panel={panel} onChange={onChip} /></div>;
  };
  const storeNone = storeAsked ? <Empty text={t('stores.noneFound').replace('{q}', storeQuery.trim())} action={{ label: t('communityHome.searchClear'), run: () => setStoreQuery('') }} /> : null;
  const catalogEditors = (found: (k: SkillEntry) => boolean = () => true) => [
    ...byInstalls(catalogPlugins.filter(k => !communityOf(k) && !k.connector && found(k))),
    ...byInstalls(catalogPlugins.filter(k => communityOf(k) && !k.connector && found(k))),
  ];
  const pluginGroups = (listed: Plugin[], hit: (...said: Array<string | undefined>) => boolean = () => true) => {
    const found = (k: SkillEntry) => hit(words(k).title, words(k).summary, k.uid);
    /* the catalogue's connectors (internal: openfilm/src/connector-list.mjs), OpenFilm's then everyone's, the most used first */
    const catalogConnectors = [...byInstalls(catalogPlugins.filter((k) => k.connector && !communityOf(k) && found(k))), ...byInstalls(catalogPlugins.filter((k) => k.connector && communityOf(k) && found(k)))];
    const editors = listed.filter((p) => !isConnector(p) && hit(pluginWords(p).title, pluginWords(p).summary, p.id));
    const connectors = listed.filter((p) => isConnector(p) && hit(pluginWords(p).title, pluginWords(p).summary, p.id));
    /* the services and the models on this computer are Settings' (Settings › Services), not the Community's */
    const cards = {
      editors: () => [...editors.map(pluginCard), ...catalogEditors(found).map(catalogCard)],
      connectors: () => [...connectors.map(pluginCard), ...catalogConnectors.map(catalogCard)],
    };
    return PLUGIN_CATEGORIES.map(({ key, title }) => {
      const list = cards[key]();
      return { key, label: t(title), count: list.length, cards: () => list };
    });
  };

  if (line === 'featured') {
    const packs = packsOf(null).filter(p => !p.lone);
    const homeItems = featured?.homeItems;
    const picked = shelvesShown(featured, { skills: offered, examples, packs, assets: library?.items ?? [] });
    /* The first ten films can be placed directly, ahead of the shelves. */
    const featuredFirst = <T,>(items: readonly T[], key: (item: T) => string) => featuredOnShelves(items, key, picked);
    const newest = [...examples].sort((a, b) => (Date.parse(b.at ?? '') || 0) - (Date.parse(a.at ?? '') || 0));
    const homeFilms = homeFirst(featuredFirst(newest, film => `example:${film.id}`), filmKey, homeItems?.films);
    const libraryPicks = picked.flatMap(shelf => shelf.things).filter(thing => thing.kind === 'pack' || thing.kind === 'asset');
    const sortedSkills = homeFirst(featuredFirst(byInstalls(catalogSkills), skill => skillEntry(skill.uid)), skill => skillEntry(skill.uid), homeItems?.skills);

    /* Editors to add, then a few of the apps people already work in. The built-in editors are in every project, so they are not here. */
    type Editor = Plugin | SkillEntry;
    const editorKey = (p: Editor) => skillEntry('uid' in p ? p.uid : p.skill ?? `openfilm/${p.id}`);
    const addable = ownPlugins.filter(p => !p.soon && !p.builtIn);
    const homeApps = HOME_APPS[lang.startsWith('zh') ? 'zh' : 'other'].flatMap(id => addable.find(p => isConnector(p) && p.id === id) ?? []);
    const editors = featuredFirst<Editor>([...addable.filter(p => !isConnector(p)), ...catalogEditors()], editorKey);
    const homePlugins = homeFirst<Editor>([...editors, ...homeApps], editorKey, homeItems?.plugins, [...addable, ...catalogPlugins])
      .slice(0, SHELF_MOST).map(p => 'uid' in p ? catalogCard(p) : pluginCard(p));

    const libraryTiles = new Map<string, AssetPick>();
    for (const id of homeItems?.assets ?? []) {
      const pick = assetPick(id, packs);
      if (pick) libraryTiles.set(id, pick);
    }
    for (const thing of libraryPicks) {
      if (libraryTiles.has(thing.key)) continue;
      libraryTiles.set(thing.key, thing.kind === 'pack' ? { key: thing.key, pack: thing.pack } : { key: thing.key, item: thing.asset });
    }
    const homePacks = packs.filter(p => !libraryTiles.has(`pack:${p.id}`)).sort((a, b) => Number(packIn(a)) - Number(packIn(b)));
    const libraryRow = [...libraryTiles.values()].slice(0, SHELF_MOST);
    for (const pack of packsApart(homePacks, SHELF_MOST - libraryRow.length)) libraryRow.push({ key: packEntry(pack)!, pack });
    const homeAssets = libraryRow.map(({ key, pack, item }) => pack ? <PackCard key={key} pack={pack} hands={hands} /> : assetTile(item, 0, [item]));

    /* The banner can promote a work outside the visible shelf. */
    const banner = <T,>(row: readonly T[], key: (item: T) => string, extra: readonly T[] = []) =>
      homeFirst(row, key, homeItems?.hero, extra).slice(0, 5);
    const posterFilms = homeFilms.filter((f: FilmExample) => f.picture || f.poster);
    const filmRow = posterFilms.length ? posterFilms : homeFilms;
    /* The film the banner opens on is not on the shelf under it too, which shows up to the next five. The homepage
       picks past those stand beside it before any cover is shown twice. */
    const moreFilms = homeItems?.films?.slice(6);
    const bannerFilms = banner(filmRow[0] && moreFilms?.length
      ? homeFirst(filmRow, filmKey, [filmKey(filmRow[0]), ...moreFilms]) : filmRow, filmKey, homeFilms);
    const shelfFilms = homeFilms.length > 1 ? homeFilms.filter(film => film !== bannerFilms[0]) : homeFilms;
    const heroSlides = homeHero<HeroTile>({
      films: bannerFilms.map((film: FilmExample) => ({
        key: filmKey(film), kind: 'film', title: wordIn(film.words, 'title', lang, film.title), owner: film.owner,
        description: wordIn(film.words, 'description', lang, film.description), length: lengthOf(film.duration),
        src: film.picture ?? film.poster, direct: film.pictureAt, look: film.look, onOpen: () => openExample(film.id),
        ...(canRemix(film) ? { act: { text: t('film.remix'), title: t('film.remixHow'), icon: CopyPlus, run: () => remix(film) } } : {}),
      })),
      skills: banner(sortedSkills, skill => skillEntry(skill.uid)).map((skill) => {
        const next = skillNext(ownCopyOf(skill, skills, isMine) ?? skill);
        return {
          key: skillEntry(skill.uid), kind: 'skill', title: words(skill).title, description: words(skill).summary, owner: authorOf(skill),
          src: skill.cover, mark: size => <AppIcon src={skill.appIcon} kind="skill" size={size} />, onOpen: () => open(skill.uid),
          ...(next ? { act: { ...next, icon: next.kind === 'install' ? Plus : next.kind === 'update' ? RefreshCw : next.kind === 'on' ? Power : Sparkles } } : {}),
        };
      }),
    });
    return (
      <>
        {consent.dialog}
        {remixing}
        <CommunityHome status={status} waiting={!homeReady} held={remixing !== null} homeOrder={featured?.homeOrder} heroSlides={heroSlides}
          films={shelfFilms.slice(0, SHELF_MOST).map(film => <FilmCard key={film.id} film={film} onRemix={remix} />)}
          skills={waiting ? null : sortedSkills.slice(0, SHELF_MOST).map(catalogCard)}
          assets={homeAssets}
          plugins={homePlugins} />
        {lightbox}
      </>
    );
  }

  if (line === 'examples') return <ExamplesStore examples={filmCatalog} query={q} projectId={projectId} />;
  if (line === 'plugins') {
    const title = t('assetDrawer.tab_plugins');
    const groups = pluginGroups(ownPlugins, storeHit);
    const all = { key: 'all' as const, label: t('assetDrawer.allItems'), count: groups.reduce((n, group) => n + group.count, 0) };
    const category = groups.find(({ key }) => key === sub);
    /* All: each kind in its own group, its first two rows, its name the way to all of it */
    return (
      <PluginsPage key={line} title={title}>
        {storeBar({ label: title, chips: [all, ...groups.map(({ key, label, count }) => ({ key, label, count }))], chosen: category?.key ?? all.key, panel: pluginPanel,
          onChip: (key) => showPluginsLine('plugins', key === all.key ? null : key), placeholder: 'stores.searchPlugins', kind: 'plugins',
          publish: { label: t('stores.publishPlugin'), items: [{ id: 'plugin', label: t('stores.publishPlugin'), onPick: () => askPublishKind('code', 'plugin') }] } })}
        {status}
        <div id={pluginPanel} role="tabpanel" aria-label={category?.label ?? all.label} tabIndex={0} data-plugin-groups={category ? undefined : ''}>
          {category ? (category.count ? <div className={home.gridRows}>{category.cards()}</div> : storeNone ?? <Empty text={t('communityHome.emptyCategory')} />)
            : groups.some((group) => group.count) ? groups.map((group) => (group.count ? (
              <KindShelf key={group.key} title={group.label} all={() => showPluginsLine('plugins', group.key)}>
                <ShelfCards grid={home.gridRows} cards={group.cards().slice(0, 4)} />
              </KindShelf>
            ) : null)) : storeNone ?? <Empty text={t('communityHome.emptyCategory')} />}
        </div>
        {consent.dialog}
      </PluginsPage>
    );
  }

  /* Skills: filter one catalog by the kind of work they help with. */
  if (line === 'skills') {
    const title = t('assetDrawer.tab_skills');
    const pick = CATEGORIES.find(category => category === sub) ?? 'all';
    const list = byInstalls(catalogSkills.filter(skill => (pick === 'all' || categoryOfSkill(skill) === pick) && storeHit(words(skill).title, words(skill).summary, skill.uid)));
    const tabs = [
      { key: 'all' as const, label: t('assetDrawer.allItems') },
      ...CATEGORIES.map(key => ({ key, label: t(`assetDrawer.skillCat_${key}`) })),
    ];
    return (
      <PluginsPage key={line} title={title}>
        {consent.dialog}
        {storeBar({ label: title, chips: tabs, chosen: pick, panel: skillPanel, onChip: (key) => showPluginsLine('skills', key === 'all' ? null : key),
          placeholder: 'stores.searchSkills', kind: 'skills',
          publish: { label: t('stores.publishSkill'), items: [{ id: 'skill', label: t('stores.publishSkill'), onPick: () => askPublishKind('code', 'skill') }] } })}
        {status}
        <div id={skillPanel} role="tabpanel" aria-label={tabs.find(tab => tab.key === pick)?.label} tabIndex={0}>
          {waiting ? (
            <div role="status" aria-label={t('assetDrawer.discoverReading')} className={STORE_GRID}>
              {Array.from({ length: 6 }, (_, i) => <StoreCardSkeleton key={i} />)}
            </div>
          ) : list.length ? <div className={home.gridRows}>{list.map(catalogCard)}</div>
            : storeNone ?? <Empty text={t(q || !catalogSkills.length ? 'assetDrawer.noSkillsFound' : 'communityHome.emptyCategory')} />}
        </div>
        {q ? null : publishCall(t('assetDrawer.publishCall'))}
      </PluginsPage>
    );
  }

  /* The library's things there are to get (library/CommunityAssets): 素材 is one page, its kinds the tabs over it, as
     Plugins and Skills have theirs (River: "as with plugins: open it, switch at the top"). All, a row of each kind's things; a kind, its
     sections, its packs, then every one of its things. A pack is what is saved, and kept in step */
  const kind = line.startsWith('kind:') ? line.slice('kind:'.length) as FeatureKind : null;
  const assetKinds = inPage ? IN_PAGE_KINDS : ASSET_KINDS;
  /* the assets' store front (library/CommunityAssets AssetsGallery): its own search narrows it to the packs and things
     whose names say it; Admin's picks on the wall (the home's, then its shelves'), its shelves of several kinds as sets */
  if (inPage && !kind) {
    const packsHere = (library?.packs ?? []).filter((p) => !p.retired);
    const itemsHere = library?.items ?? [];
    const thingPick = (thing: ShelfThing<SkillEntry, Example, LibraryPack, LibraryItem>): AssetPick | null =>
      (thing.kind === 'pack' ? { key: thing.key, pack: thing.pack } : thing.kind === 'asset' ? { key: thing.key, item: thing.asset } : null);
    const shelves = shelvesShown(featured, { skills: [] as SkillEntry[], examples: [] as Example[], packs: packsHere, assets: itemsHere });
    const sets: AssetSet[] = [];
    const picks = new Map<string, AssetPick>();
    for (const id of featured?.homeItems?.assets ?? []) { const pick = assetPick(id, packsHere); if (pick) picks.set(pick.key, pick); }
    for (const { shelf, things } of shelves) {
      const own = things.map(thingPick).filter((x): x is AssetPick => Boolean(x));
      const kinds = new Set(own.map((x) => x.item?.cat ?? x.pack?.cats[0] ?? ''));
      /* a shelf of the library's things alone, of several kinds: a set (a trip film's template, looks, music), not single picks */
      if (shelf.items.every((x) => x.kind === 'pack' || x.kind === 'asset') && kinds.size >= 2 && own.length >= 3) {
        sets.push({ key: shelf.id, title: inLanguage(shelf.title, lang) ?? '', text: inLanguage(shelf.text, lang) ?? '', picks: own });
      } else for (const pick of own) if (!picks.has(pick.key)) picks.set(pick.key, pick);
    }
    const asked = storeQuery.trim();
    return (
      <StorePage title={t('communityAssets.title')} note={t('communityAssets.note')} data="assets"
        aside={<StoreTools field={<StoreSearch asked={storeQuery} onAsk={setStoreQuery} placeholder={storeSearch?.placeholder ?? t('stores.searchAssets')} kind="assets" projectId={projectId} />}
          publish={packPublish ? { label: t('stores.publishAssets'), items: packPublish } : null} />}>
        {status}
        {asked ? <AssetsPlace hands={hands} kinds={assetKinds} query={asked} onKind={(k) => showPluginsLine(`kind:${k}`)} />
          : <AssetsGallery hands={hands} kinds={assetKinds} picks={[...picks.values()]} sets={sets} onKind={(k) => showPluginsLine(`kind:${k}`)}
            onGuide={() => showPluginsLine('studio', 'guide:assets')} />}
        {lightbox}
      </StorePage>
    );
  }
  const assetTabs = [{ key: 'all', label: t('assetDrawer.allItems') }, ...assetKinds.map((k) => ({ key: k as string, label: kindName(k) }))];
  return (
    <PluginsPage key="assets" title={t('communityAssets.title')} note={q ? undefined : kind ? t('communityAssets.kindNote').replaceAll('{kind}', kindName(kind)) : t('communityAssets.note')}>
      {storeBar({ label: t('communityAssets.title'), chips: assetTabs, chosen: kind ?? 'all', panel: assetPanel,
        onChip: (key) => showPluginsLine(key === 'all' ? 'assets' : `kind:${key}` as PluginsLine), placeholder: 'stores.searchAssets', kind: 'assets',
        publish: packPublish ? { label: t('stores.publishAssets'), items: packPublish } : null })}
      {status}
      <div id={assetPanel} role="tabpanel" aria-label={kind ? kindName(kind) : t('assetDrawer.allItems')} tabIndex={0}>
        {kind ? <KindPlace key={kind} kind={kind} hands={hands} query={q} />
          : <AssetsPlace hands={hands} kinds={assetKinds} query={q} onKind={(k) => showPluginsLine(`kind:${k}`)} />}
      </div>
      {q ? null : publishCall(t('communityAssets.publishCall').replaceAll('{kind}', kind ? kindName(kind) : t('communityAssets.title')))}
      {lightbox}
    </PluginsPage>
  );
}

/** The Films place (library/FilmsPage): the published picks first, then the latest films. */
function ExamplesStore({ examples, query, projectId }: { examples?: Example[] | null; query: string; projectId: string | null }) {
  return <FilmsPage {...(examples !== undefined ? { examples } : {})} query={query} projectId={projectId} />;
}

/** A film on a shelf or in a grid, as every place lists one (library/FilmCard). */
function ExampleTile({ example }: { example: Example; kind?: string }) {
  return <FilmCard film={example} />;
}

/** How long a film is, as m:ss (none: not known). */
const lengthOf = (seconds: number | null): string | null => (seconds ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : null);

/** An example's picture, filling its frame: its poster, its preview playing over it while pointed at. */
function ExampleCover({ example, playing }: { example: Example; playing: boolean }) {
  return (
    <>
      {example.poster ? <img src={example.poster} alt="" loading="lazy" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
        : <span className="absolute inset-0 grid place-items-center text-[var(--text-faint)]"><Clapperboard size={24} strokeWidth={1.5} /></span>}
      {playing && example.video ? <video src={example.video} autoPlay muted loop playsInline className="absolute inset-0 h-full w-full object-cover" /> : null}
    </>
  );
}

/** The kinds of what a search finds in the Community. */
export type SearchKind = 'films' | 'posts' | 'collections' | 'skills' | 'plugins' | 'assets' | 'creators';

/** Examples side by side, as wide as the window allows. */
const EXAMPLE_GRID = 'example-grid grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-x-6 gap-y-8';

/** Update, as a card's button: filled, the one thing there is new to do with it. */
function UpdatePill({ label, text, busy = false, disabled = false, onClick }: { label: string; text?: string; busy?: boolean; disabled?: boolean; onClick: () => void }) {
  const t = useT();
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled || busy} onClick={onClick} data-update-button=""
      className="inline-flex h-7 min-w-[64px] items-center justify-center rounded-full bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-[var(--on-accent,#fff)] transition hover:brightness-110 active:scale-[0.97] disabled:opacity-50">
      {busy ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" /> : text ?? t('assetDrawer.update')}
    </button>
  );
}

/**
 * One of OpenFilm's own plugins on its page, as an editor's extension page: its mark, name, whose and what it is for;
 * what to do (Get; once got Turn off or Turn on, and Remove, which one OpenFilm comes with has not: it is turned off);
 * then what it does, how to use it and what it brings, its facts at the side.
 */
function PluginPage({ plugin, counts, error, onBack, onTurn, onRemove, onShow, onTry, related, connector }: {
  plugin: Plugin; counts: { likes: number | null; installs: number | null }; error: string | null; onBack: () => void;
  /** related plugins, at its side's end */
  related?: React.ReactNode;
  /** Open: its workbench shown in the project (none: no project here) */
  onShow?: (() => void) | undefined;
  /** Try now, of a connector through a company's command line: a conversation with its skill named (none: no chat here) */
  onTry?: (() => void) | undefined;
  /** a connector in the app: its sign-in's state, and Get (connecting follows) */
  connector?: { state: HostConnector | undefined; onGet: () => void } | undefined;
  /** got and turned on, or off (none: not made yet) */
  onTurn?: ((on: boolean) => void) | undefined;
  /** removed (none: OpenFilm comes with it) */
  onRemove?: (() => void) | undefined;
}) {
  const t = useT();
  const lang = useLanguage();
  const inPage = useInSidePage();
  const { title, summary } = usePluginWords()(plugin);
  const keyHint = useKeyHint();
  const actionName = useActionName();
  const details = inLanguage(plugin.details, lang);
  const how = plugin.workbench ? 'assetDrawer.howWorkbench' : plugin.tab ? 'assetDrawer.howTab' : null;
  const got = isInstalled(plugin);
  const connects = isConnector(plugin);
  const onThisComputer = Object.values(plugin.mcpServers ?? {}).some((server) => server.type === 'stdio');
  const kind = t(connects ? 'assetDrawer.kind_connector' : plugin.workbench || plugin.tab ? 'assetDrawer.kind_editor' : 'assetDrawer.kind_skill');
  const needs = inLanguage(plugin.needs, lang);
  /* a request of its can be put in the chat, once the agent is given it (one that works by its skill: not while off) */
  const sayable = !plugin.commandLine || (got && plugin.on);
  /* what to do: Get when it is not here; once here, Turn off (or on); a connector, its own (connect, sign in) */
  const main = plugin.soon ? <SoonMark /> : !onTurn ? null : connector
    ? <ConnectorActions plugin={plugin} title={title} state={connector.state} got={got} onGet={connector.onGet} onTurn={onTurn} onRemove={onRemove} />
    : !got ? <WorkButton onClick={() => onTurn(true)}>{t('gallery.install')}</WorkButton>
    : !plugin.on ? <WorkButton onClick={() => onTurn(true)}>{t('assetDrawer.manageOn')}</WorkButton>
    : onShow ? <WorkButton onClick={onShow}>{t('assetDrawer.workbenchOpen')}</WorkButton>
    : onTry ? <WorkButton onClick={onTry}><MessageSquarePlus size={15} strokeWidth={1.9} aria-hidden />{t('gallery.tryNow')}</WorkButton>
    : <WorkButton kind="secondary" onClick={() => onTurn(false)}>{t('assetDrawer.manageOff')}</WorkButton>;
  /* turning it off and removing it are in its More, once Open or Try now is the button */
  const more: ContextMenuEntry[] = connector || !got ? [] : [
    ...(onTurn && plugin.on && (onShow || onTry) ? [{ id: 'off', label: t('assetDrawer.manageOff'), icon: <Power size={15} />, onSelect: () => onTurn(false) }] : []),
    ...(onRemove ? [{ id: 'rule-remove', separator: true as const }, { id: 'remove', label: t('assetDrawer.manageRemove'), icon: <Trash2 size={15} />, danger: true, onSelect: onRemove }] : []),
  ];
  const status = plugin.soon ? t('assetDrawer.pluginSoonNote') : !got ? t('work.comesWith') : t(plugin.on ? 'assetDrawer.stateInstalled' : 'assetDrawer.stateOff');
  const highlights = plugin.showcase?.highlights?.[lang] ?? plugin.showcase?.highlights?.en ?? [];
  const video = plugin.showcase?.video;
  const pictures = plugin.showcase?.pictures ?? [];
  const sorted = sortDetails(details);
  const steps = [...(how && !plugin.soon ? [t(how)] : []), ...sorted.how];
  const examples = plugin.examples?.[lang] ?? plugin.examples?.en ?? [];
  /* what its words say of working with the agent is said by the conversation below, when it has one */
  const about = examples.length ? sorted.about.filter((line) => !/智能体|agent|エージェント|에이전트|agente/i.test(line.lead ?? '')) : sorted.about;
  const keys = (plugin.showcase?.keys ?? []).flatMap((k) => {
    if (typeof k !== 'string') return [{ keys: k.keys, label: inLanguage(k.label, lang) ?? '' }];
    /* an action, its keys as the person set them; one of a plugin that is off, as its manifest declares them */
    const own = plugin.shortcuts?.actions?.find((a) => a.id === k);
    const hint = keyHint(k) ?? (own?.keys?.[0] ? comboText(own.keys[0], MAC) : undefined);
    const label = actionName(k) ?? inLanguage(own?.title, lang);
    return hint && label ? [{ keys: [hint], label }] : [];
  }).filter((k) => k.label);
  const profile = plugin.profile;
  const audience = inLanguage(profile?.audience, lang);
  /* one OpenFilm comes with, or one of its own the Community lists (the browser, got from its page), is @openfilm's entry
     in the Community (skill:openfilm/<id>): liked, saved and talked about there */
  const entry = plugin.builtIn || counts.likes !== null ? skillEntry(plugin.skill ?? `openfilm/${plugin.id}`) : null;
  const social = useSocial();
  const [tab, setTab] = React.useState<'about' | 'comments'>('about');
  React.useEffect(() => { setTab('about'); }, [plugin.id]);
  return (
    <WorkPage data={{ 'data-plugin-page': plugin.id }} scrollKey={plugin.id} {...(inPage ? {} : { onBack })}
      head={{
        name: title,
        mark: <WorkbenchMark plugin={plugin} size={64} />,
        title,
        badges: plugin.builtIn || plugin.beta ? <>{plugin.builtIn ? <Beta>{t('assetDrawer.factBuiltIn')}</Beta> : null}{plugin.beta ? <Beta>{t('assetDrawer.pluginBeta')}</Beta> : null}</> : null,
        facts: [
          { key: 'kind', icon: connects ? Plug : Blocks, text: kind },
          { key: 'free', text: t('work.free') },
          !plugin.soon && counts.likes ? { key: 'likes', text: <WorkCount kind="likes" value={counts.likes} /> } : null,
          !plugin.soon && counts.installs ? { key: 'users', text: <WorkCount kind="installs" value={counts.installs} /> } : null,
        ],
        /* a connector is OpenFilm's as a provider is, of no account in the Community: no maker, as a provider's page */
        ...(connects ? {} : { maker: <WorkMaker name="openfilm" mark={<MakerMark name="openfilm" size={24} />} onOpen={() => showPluginsLine('author:openfilm')} /> }),
        actions: <>{main}{entry ? <WorkSocial entry={entry} /> : null}<WorkMore items={more} /></>,
        status,
        notice: error ? <p role="alert" className="text-[13.5px] text-[var(--warn)]">{error}</p> : undefined,
      }}
      /* its recording at work and its pictures of it at work (its interface), else its mark large with its highlights */
      media={video || pictures.length
        ? <MediaGallery items={[
          ...(video ? [{ key: 'video', kind: 'video' as const, src: pluginFileUrl(plugin.id, video.src), ...(video.poster ? { poster: pluginFileUrl(plugin.id, video.poster) } : {}) }] : []),
          ...pictures.map((file) => ({ key: `picture:${file}`, kind: 'image' as const, src: pluginFileUrl(plugin.id, file) })),
        ]} />
        : <MediaStage><PluginPoster mark={<WorkbenchMark plugin={plugin} size={128} />} glow={<WorkbenchMark plugin={plugin} size={128} />} points={highlights.map((h) => h.title)} /></MediaStage>}
      bar={main && !connector ? <>{main}{entry ? <WorkSocial entry={entry} compact /> : null}</> : undefined}
      tabs={entry ? <WorkTabs tabs={[{ id: 'about' as const, label: t('work.aboutTab') }, { id: 'comments' as const, label: t('social.comments'), count: social.counts[entry]?.comments ?? null }]} at={tab} onAt={setTab} /> : undefined}
      side={
        <>
          <SideBlock title={t('work.details')} data="details">
            <SideRows rows={[
              /* one on this computer (a program, as Blender's) works with the person's own app, not a service far off */
              { key: 'kind', icon: connects ? Plug : Blocks, text: kind, note: t(!connects ? 'work.editorNote' : onThisComputer ? 'work.connectorLocalNote' : 'work.connectorNote') },
              /* one that needs a program of a company's is not all here once it is installed: what it needs is said instead */
              { key: 'comes', icon: Download, text: t('work.comesWith'), ...(needs ? {} : { note: t(onThisComputer ? 'work.comesWithLocalNote' : 'work.comesWithNote') }) },
              needs ? { key: 'needs', icon: Puzzle, text: <><span className="font-medium">{t('gallery.needs')}</span> {needs}</> } : null,
              profile?.difficulty ? { key: 'difficulty', icon: Gauge, text: <span className="inline-flex items-center gap-2"><Meter value={profile.difficulty} mark="dot" /></span>, note: `${t('assetDrawer.metric_difficulty')} · ${t(`assetDrawer.difficulty_${profile.difficulty}`)}` } : null,
              profile?.ease ? { key: 'ease', icon: Sparkles, text: <span className="inline-flex items-center gap-2"><Meter value={profile.ease} mark="bolt" /></span>, note: `${t('assetDrawer.metric_ease')} · ${t(`assetDrawer.ease_${profile.ease}`)}` } : null,
              audience ? { key: 'audience', icon: UsersRound, text: audience, note: t('assetDrawer.metric_audience') } : null,
              connector ? { key: 'state', icon: connector.state?.connected ? Plug : Unplug, text: t(connector.state?.connected ? 'assetDrawer.connectorConnected' : 'assetDrawer.connectorNotConnected') } : null,
            ]} />
          </SideBlock>
          {related ? <SideBlock title={t('work.related')} data="related">{related}</SideBlock> : null}
        </>
      }>
      {/* a connector: connected or not, what to say, how it works and what it can do */}
      {tab === 'comments' && entry ? <CommentsSection entry={entry} inTab /> : connector ? <ConnectorBody plugin={plugin} title={title} state={connector.state} /> : (
        <div className="flex max-w-[760px] flex-col" data-plugin-about="">
          {summary ? <p className="mb-8 text-[16px] leading-[1.7] text-[var(--text)]">{summary}</p> : null}
          {highlights.length || about.length ? (
            <DocSection title={t('assetDrawer.docAbout')}>
              {about.length ? <DocLines lines={about} /> : null}
              {highlights.length ? <div className={about.length ? 'mt-6' : ''}><DocHighlights items={highlights} /></div> : null}
            </DocSection>
          ) : null}
          {examples.length ? <DocSection title={t('assetDrawer.docAgent')} note={t(sayable ? 'assetDrawer.docAgentNote' : 'assetDrawer.docAgentNoteGet')}><DocAgent examples={examples} put={t('assetDrawer.docPut')} sayable={sayable} /></DocSection> : null}
          {steps.length ? <DocSection title={t('assetDrawer.connectorHow')}><DocSteps steps={steps} /></DocSection> : null}
          {keys.length ? <DocSection title={t('assetDrawer.docKeys')}><DocKeys items={keys} /></DocSection> : null}
          <DocOff text={plugin.soon ? t('assetDrawer.pluginSoonNote') : sorted.off ?? t('assetDrawer.pluginOffNote')} />
        </div>
      )}
    </WorkPage>
  );
}

/** Related plugins or skills at a page's side's end: each its mark, its name, whose; a click opens its page. */
function RelatedList({ items }: { items: ReadonlyArray<{ key: string; icon: React.ReactNode; title: string; note: React.ReactNode; onOpen: () => void }> }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-0.5 p-0" data-related="">
      {items.map((it) => (
        <li key={it.key}>
          <button type="button" onClick={it.onOpen} className="-mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-[9px] px-2 py-1.5 text-left outline-none transition hover:bg-[var(--bg-hover)] focus-visible:shadow-[inset_0_0_0_1.5px_var(--accent)]">
            <span className="shrink-0 [&>*]:!h-8 [&>*]:!w-8">{it.icon}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] font-medium text-[var(--text)]">{it.title}</span><span className="block truncate text-[12px] text-[var(--text-faint)]">{it.note}</span></span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** One of what an agent brings of its own, in its folded group: its name, what it is, its switch. */
function AgentLine({ title, detail, control }: { title: string; detail: string; control: React.ReactNode }) {
  return (
    <div className="flex min-h-[48px] items-center gap-3 border-b border-[var(--border)] py-2 last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] text-[var(--text)]">{title}</div>
        {detail ? <div className="truncate text-[12.5px] text-[var(--text-faint)]" title={detail}>{detail}</div> : null}
      </div>
      {control}
    </div>
  );
}

/* the library's kinds in the desktop's Community page, as its 素材 menu lists them: pictures, then sounds */
const IN_PAGE_KINDS: readonly FeatureKind[] = ['template', 'media', 'sticker', 'text', 'effect', 'transition', 'filter', 'music', 'sound'];

/** Nothing to list: a word under the title, and where to go instead. */
function Empty({ text, action }: { text: string; action?: { label: string; run: () => void } | undefined }) {
  return (
    <div className="mb-10 flex flex-col items-center gap-4 rounded-[14px] border border-dashed border-[var(--border-strong)] px-6 py-12 text-center" data-store-empty="">
      <p className="max-w-[420px] text-[14px] leading-[21px] text-[var(--text-muted)]">{text}</p>
      {action ? <SettingsButton onClick={action.run}>{action.label}</SettingsButton> : null}
    </div>
  );
}

/** A list's page: its title, what the list is in one line, then the list, in the middle of the room the window gives. */
function PluginsPage({ title, note, badge, aside, bare = false, noHead = false, children }: { title: string; note?: string; badge?: string; /** at its head's end, in the desktop's Community page (its search, Publish) */ aside?: React.ReactNode | undefined; bare?: boolean; /** a page of one thing within the place (a work in 作品管理): no head over it */ noHead?: boolean; children: React.ReactNode }) {
  /* a page of the Library's: its head is the page's */
  if (bare) return <div className="library-pane-body" data-library-pane-body="">{children}</div>;
  /* in the desktop's Community page: a place of its own, its name large over it (no row of places: those are the first
     page's, components/CommunityFrame), its own sub-levels the list's first chips */
  if (useInSidePage()) return (
    <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${PAGE_INSET} pb-14`} data-community-scroll="">
      {noHead ? <div className="h-8" /> : <CommunityPageHead title={title} note={note} badge={badge} aside={aside} />}
      {children}
    </div>
  );
  return (
    /* a page of its own: another place starts at its top (its key, given by whoever shows it) */
    <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${PAGE_INSET} pb-14 pt-10`}>
      <h2 className="flex items-center gap-2.5 text-[28px] font-semibold leading-[1.15] tracking-[-0.025em] text-[var(--text)]">
        {title}
        {badge ? <span className="rounded-full bg-[var(--bg-field)] px-2 text-[12px] font-medium leading-[20px] tracking-normal text-[var(--text-muted)]">{badge}</span> : null}
      </h2>
      {note ? <p className="mt-2 max-w-[600px] text-[14px] leading-[21px] text-[var(--text-muted)]">{note}</p> : null}
      <div className="mt-8">{children}</div>
    </div>
  );
}



/**
 * A plugin or a skill as a row of Settings: its mark, its title (a word after it: Beta, or where it comes from), what it
 * is for under it, its control on the right (a switch, Install, a word); a click beside the control opens its page.
 */
function PluginRow({ mark, title, note, summary, control, onOpen, dim = false }: {
  mark: React.ReactNode; title: string; note?: string | undefined; summary: string; control: React.ReactNode; onOpen?: () => void; dim?: boolean;
}) {
  return (
    <div role={onOpen ? 'button' : undefined} tabIndex={onOpen ? 0 : undefined} data-plugin-line={title}
      onClick={onOpen} onKeyDown={(e) => { if (onOpen && e.key === 'Enter' && e.target === e.currentTarget) onOpen(); }}
      className={`-mx-3 flex min-h-[72px] items-center gap-4 rounded-[10px] px-3 py-3.5 outline-none transition ${onOpen ? 'cursor-pointer hover:bg-[var(--bg-hover)] focus-visible:shadow-[inset_0_0_0_1px_var(--accent)]' : ''}`}>
      <span className={`shrink-0 ${dim ? 'opacity-50' : ''}`}>{mark}</span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className={`truncate text-[15px] ${dim ? 'text-[var(--text-muted)]' : 'text-[var(--text)]'}`}>{title}</span>
          {note ? <span className="shrink-0 text-[12.5px] text-[var(--text-faint)]">{note}</span> : null}
        </div>
        {summary ? <p className="mt-1 line-clamp-2 text-[14px] leading-[1.55] text-[var(--text-muted)]">{summary}</p> : null}
      </div>
      {/* the control is its own: a press there does not open the page */}
      <div className="flex shrink-0 items-center" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>{control}</div>
    </div>
  );
}

/**
 * What each of the person's agents brings of its own, for the agents that can be told which to leave out (read when
 * `shown`): its skills, and its connectors (the MCP servers the person added to it; an agent that cannot be told has
 * them all, said so).
 */
function useAgentExtras(shown: boolean) {
  const [groups, setGroups] = React.useState<AgentGroup[]>([]);
  const [mcp, setMcp] = React.useState<McpGroup[]>([]);
  const host = studioHost?.agents;
  const read = React.useCallback(async () => {
    if (!host) return;
    const agents = (await host.list().catch(() => [])).filter((a) => a.status === 'ready' && a.shown);
    const skills = await Promise.all(agents.map(async (a) => {
      const own = host.skills ? await host.skills(a.id).catch(() => null) : null;
      return own?.filtered && own.skills.length ? { id: a.id, name: a.name, skills: own.skills } : null;
    }));
    const servers = await Promise.all(agents.map(async (a) => {
      const own = host.mcp ? await host.mcp(a.id).catch(() => null) : null;
      return own?.servers.length ? { id: a.id, name: a.name, filtered: own.filtered, servers: own.servers } : null;
    }));
    setGroups(skills.filter((g): g is AgentGroup => g != null));
    setMcp(servers.filter((g): g is McpGroup => g != null));
  }, [host]);
  React.useEffect(() => { if (shown) void read(); }, [shown, read]);
  const allow = (id: HostAgentId, name: string, allowed: boolean) => {
    setGroups((list) => list.map((g) => (g.id === id ? { ...g, skills: g.skills.map((k) => (k.name === name ? { ...k, allowed } : k)) } : g)));
    void host?.allowSkill?.(id, name, allowed)?.catch(() => {}).finally(() => { void read(); });
  };
  const allowMcp = (id: HostAgentId, name: string, allowed: boolean) => {
    setMcp((list) => list.map((g) => (g.id === id ? { ...g, servers: g.servers.map((k) => (k.name === name ? { ...k, allowed } : k)) } : g)));
    void host?.allowMcp?.(id, name, allowed)?.catch(() => {}).finally(() => { void read(); });
  };
  return { groups: shown ? groups : [], mcp: shown ? mcp : [], allow, allowMcp };
}




/** The page of one of the library's things: `asset:` and its id. */
/** the last of what updated by itself the person has seen (its `at`): newer ones said in the Library's 插件和技能 */
const SELF_SEEN_KEY = 'openfilm.library.self-updates-seen';
const ASSET_PAGE = 'asset:';
/** The page of a pack: `pack:` and its id. */
const PACK_PAGE = 'pack:';

/* the version of each community pack the person last saw (added, or told of a newer one): a newer one is said in Mine */
const SEEN_KEY = (id: string) => `openfilm.pack.seen.${id}`;
function seePackVersion(pack: LibraryPack): void {
  try { if (pack.version) localStorage.setItem(SEEN_KEY(pack.id), String(pack.version)); } catch { /* not kept: said again */ }
}
/** The version of a community pack the person got (none kept: the one they see now, so nothing is said). */
function seenPackVersion(pack: LibraryPack): number {
  try { const v = Number(localStorage.getItem(SEEN_KEY(pack.id))); if (v > 0) return v; } catch { /* none kept */ }
  return pack.version ?? 0;
}

/** Where a saved pack is on the Library page (its kind's place, the pack picked), as the way there; none outside the desktop. */
function seeInLibraryOf(pack: LibraryPack): (() => void) | null {
  const cat = pack.cats[0] as string | undefined;
  if (!studioHost?.conversations || !cat) return null;
  return () => { closePlugins(); sideHistory.open({ page: 'library', place: cat === 'media' ? `cat:media:${pack.group}` : `cat:${cat}:${pack.group}`, at: '' }); };
}

/** A pack's picture: its own, a sheet of its stickers, else its first thing's. */
export function PackCover({ pack, first, lang }: { pack: LibraryPack; first: LibraryItem | undefined; lang: ReturnType<typeof useLanguage> }) {
  const library = useLibraryIndex();
  const cat = pack.cats[0] ?? first?.cat ?? 'sound';
  if (pack.cover) return <CoverPicture src={libraryUrl(pack.cover)} cat={cat} />;
  /* stickers as a sheet of four of them, as an icon site's packs are shown (one alone read as a picture of one) */
  if (cat === 'sticker') {
    const some = packItems(library, pack).slice(0, 4);
    if (some.length === 4) return <StickerSheet items={some} lang={lang} />;
  }
  if (first?.cover) return <CoverPicture src={libraryUrl(first.cover)} cat={cat} />;
  /* sounds and music, or nothing to show: its kind's own cover */
  if (!first || first.kind === 'sound' || (first.kind === 'file' && first.media === 'audio')) return <KindCover cat={cat} seed={pack.id} />;
  return <AssetCover item={first} lang={lang} frame={shapeOf(cat) === 'sticker' ? 1 : 16 / 9} />;
}

/* how many of a pack's things a page of it shows: small squares more, a list of sounds fewer */
const PACK_PAGE_SIZE: Record<ReturnType<typeof shapeOf>, number> = { sticker: 120, video: 60, words: 48, sound: 50 };

/**
 * What a pack holds, on its page: its parts (二级, as its maker named them) as chips, All first, each with how many;
 * a search over its things' names and words; the page of them shown (PACK_PAGE_SIZE), each opening among all that are
 * found (`view`: the page, all found, where the page starts among them); its pages under them.
 */
function PackItems({ pack, items, shape, lang, view }: {
  pack: LibraryPack; items: LibraryItem[]; shape: ReturnType<typeof shapeOf>; lang: ReturnType<typeof useLanguage>;
  view: (shown: LibraryItem[], all: LibraryItem[], from: number) => React.ReactNode;
}) {
  const t = useT();
  const held = new Set(items.map((it) => it.id));
  const parts = (pack.sections ?? []).map((sec) => ({ id: sec.id, name: nameOf(sec.name, lang), ids: new Set(sec.items.filter((id) => held.has(id))) })).filter((sec) => sec.ids.size);
  const [part, setPart] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(0);
  const top = React.useRef<HTMLDivElement>(null);
  const ids = part ? parts.find((sec) => sec.id === part)?.ids : undefined;
  const words = query.trim().toLowerCase();
  const found = items.filter((it) => (!ids || ids.has(it.id)) && (!words || [...Object.values(it.name), ...(it.tags ?? [])].some((w) => typeof w === 'string' && w.toLowerCase().includes(words))));
  const size = PACK_PAGE_SIZE[shape];
  const pages = Math.max(1, Math.ceil(found.length / size));
  const at = Math.min(page, pages - 1);
  const go = (n: number) => { setPage(n); top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
  const chip = (id: string | null, label: string, count: number) => (
    <button key={id ?? ''} type="button" role="tab" aria-selected={part === id} onClick={() => { setPart(id); setPage(0); }} data-pack-part={id ?? ''}
      className={`inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-[8px] border px-3.5 text-[13px] text-[var(--text)] outline-none transition-colors focus-visible:shadow-[0_0_0_1px_var(--accent)] ${part === id ? 'border-[color-mix(in_srgb,var(--text)_32%,transparent)] bg-[color-mix(in_srgb,var(--text)_10%,transparent)]' : 'border-[color-mix(in_srgb,var(--text)_16%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)]'}`}>
      {label}<span className="text-[12px] tabular-nums text-[var(--text-faint)]">{count.toLocaleString()}</span>
    </button>
  );
  return (
    <div ref={top} className="scroll-mt-4" data-pack-items="">
      <div className={detail.toolbar}>
        <div role="tablist" aria-label={t('assetDrawer.packTabItems')} className={detail.parts}>
          {parts.length > 1 ? [chip(null, t('assetDrawer.all'), items.length), ...parts.map((sec) => chip(sec.id, sec.name, sec.ids.size))] : null}
        </div>
        {items.length > 12 ? (
          <label className={detail.find}>
            <Search size={15} aria-hidden />
            <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} placeholder={t('assetDrawer.packSearch')} aria-label={t('assetDrawer.packSearch')} spellCheck={false} data-pack-search="" />
          </label>
        ) : null}
      </div>
      {found.length ? view(found.slice(at * size, at * size + size), found, at * size) : <p className={detail.empty}>{t('assetDrawer.packNoMatch')}</p>}
      <Pager page={at} pages={pages} onPage={go} />
    </div>
  );
}

/**
 * A pack's page, laid out as every work's: its picture, name, whose it is, what it holds, its
 * version and licence; what to do (Get; once got, where it is in the Library and Remove; Get the new version when the
 * Community has one), liking and saving it; then its parts as tabs: what it holds (PackItems), and what people said.
 */
function PackPage({ pack, items, shape, view, lang, here, newer, own = false, onBack, onAdd, onRemove, onUpdate, onAuthor, onUse, more }: {
  pack: LibraryPack; items: LibraryItem[]; shape: ReturnType<typeof shapeOf>; view: (shown: LibraryItem[], all: LibraryItem[], from: number) => React.ReactNode;
  lang: ReturnType<typeof useLanguage>; here: boolean; newer: boolean;
  /** the person's own pack: its maker likes and saves it as anyone does, and manages it from ⋯ */
  own?: boolean;
  onBack: () => void; onAdd: () => void; onRemove: () => void; onUpdate: () => void; onAuthor?: () => void;
  /** opened over a project: used in its film (saved first), its Assets opened on it */
  onUse?: (() => void) | undefined;
  /** under its things: its maker's other packs */
  more?: React.ReactNode;
}) {
  const t = useT();
  const inPage = useInSidePage();
  const kinds = pack.cats.map((c) => t(`assetDrawer.cat_${c}`)).join(t('assetDrawer.listSep'));
  /* one the Community lists (not OpenFilm's own library, not a thing listed alone): liked, saved and talked about there */
  const entry = packEntry(pack);
  const social = useSocial();
  const [tab, setTab] = React.useState<'items' | 'comments'>('items');
  const [reporting, setReporting] = React.useState(false);
  const tabsAt = React.useRef<HTMLDivElement>(null);
  const seeInLibrary = seeInLibraryOf(pack);
  /* what to do: over a project, use it in the film (saving it is beside it until it is saved); else get it into the
     Library; once there, see it there, and its update */
  const update = newer ? <WorkButton kind={onUse ? 'secondary' : 'primary'} onClick={onUpdate}><RefreshCw size={14} aria-hidden />{t('assetDrawer.packUpdate').replace('{v}', String(pack.version ?? ''))}</WorkButton> : null;
  const main = onUse ? <><WorkButton onClick={onUse} data-pack-use=""><Clapperboard size={15} aria-hidden />{t('communityAssets.useInFilm')}</WorkButton>{!here ? <WorkButton kind="secondary" onClick={onAdd}>{t('assetDrawer.get')}</WorkButton> : update}</>
    : !here ? <WorkButton onClick={onAdd}>{t('assetDrawer.get')}</WorkButton>
    : newer ? update
    : seeInLibrary ? <WorkButton onClick={seeInLibrary}><ArrowUpRight size={15} aria-hidden />{t('desktopNavigation.libSeeInLibrary')}</WorkButton> : null;
  const menu: ContextMenuEntry[] = [
    ...(here && (newer || onUse) && seeInLibrary ? [{ id: 'library', label: t('desktopNavigation.libSeeInLibrary'), icon: <ArrowUpRight size={15} />, onSelect: seeInLibrary }] : []),
    ...(own && entry ? [{ id: 'manage', label: t('ownWork.manage'), icon: <Boxes size={15} />, onSelect: () => showPluginsLine('publish', entry) }] : []),
    ...(entry && !own ? [{ id: 'rule-report', separator: true as const }, { id: 'report', label: t('report.title'), icon: <Flag size={15} />, onSelect: () => setReporting(true) }] : []),
    ...(here ? [{ id: 'rule-remove', separator: true as const }, { id: 'remove', label: t('assetDrawer.packRemove'), icon: <Trash2 size={15} />, danger: true, onSelect: onRemove }] : []),
  ];
  const likes = entry ? social.counts[entry]?.likes ?? 0 : 0;
  const toItems = () => { setTab('items'); tabsAt.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const name = nameOf(pack.name, lang);
  return (
    <WorkPage data={{ 'data-pack-page': pack.id }} scrollKey={pack.id} {...(inPage ? {} : { onBack })}
      head={{
        name,
        title: name,
        facts: [
          { key: 'kind', icon: Boxes, text: kinds },
          { key: 'count', text: t('assetDrawer.countItems').replace('{n}', items.length.toLocaleString()) },
          likes ? { key: 'likes', icon: Heart, text: compactCount(likes, lang) } : null,
        ],
        maker: <WorkMaker name={pack.by ?? 'openfilm'} mark={<MakerMark name={pack.by ?? 'openfilm'} size={24} />} {...(onAuthor ? { onOpen: onAuthor } : {})} />,
        actions: <>{main}{entry ? <WorkSocial entry={entry} /> : null}<WorkMore items={menu} /></>,
        status: here && own ? t('ownWork.yours') : undefined,
        notice: pack.about ? <p className="max-w-[760px] text-[15px] leading-[1.7] text-[var(--text)]"><SaidIn words={pack.words} field="about" text={pack.about} /></p> : undefined,
      }}
      media={<MediaStage ratio="16 / 9"><PackSheet items={items} shape={shape} lang={lang} all={t('work.allItems').replace('{n}', items.length.toLocaleString())} onAll={toItems} /></MediaStage>}
      bar={<>{main}{entry ? <WorkSocial entry={entry} compact /> : null}</>}
      tabs={<div ref={tabsAt}><WorkTabs tabs={[{ id: 'items' as const, label: t('assetDrawer.packTabItems'), count: items.length }, ...(entry ? [{ id: 'comments' as const, label: t('social.comments'), count: social.counts[entry]?.comments ?? null }] : [])]} at={tab} onAt={setTab} /></div>}
      side={
        <>
          <SideBlock title={t('work.details')} data="details">
            <SideRows rows={[
              { key: 'kind', icon: Boxes, text: kinds, note: t('assetDrawer.countItems').replace('{n}', items.length.toLocaleString()) },
              pack.version ? { key: 'version', icon: Tag, text: `${t('work.version')} ${pack.version}` } : null,
              { key: 'license', icon: Scale, text: pack.license ?? t('assetDrawer.licenseFree'), note: licenseNote(pack.license, t) },
              here ? { key: 'here', icon: Check, text: t('assetDrawer.stateGot'), note: t('communityAssets.syncNote') } : null,
            ]} />
          </SideBlock>
          {entry ? <SideBlock title={t('work.share')} data="share"><ShareRow url={workUrl(entry)} title={name} /></SideBlock> : null}
          {entry && !own ? <SideBlock data="report"><QuietLink onClick={() => setReporting(true)}><Flag size={13} aria-hidden />{t('report.title')}</QuietLink></SideBlock> : null}
        </>
      }>
      {tab === 'comments' && entry ? <CommentsSection entry={entry} inTab /> : <PackItems pack={pack} items={items} shape={shape} lang={lang} view={view} />}
      {more}
      {reporting && entry ? <ReportDialog entry={entry} onClose={() => setReporting(false)} /> : null}
    </WorkPage>
  );
}

/**
 * One of the person's own in Mine: a switch that turns it on or off (its menu's "turn"); removing it and its page are
 * on the page it opens. A connector says whether it is connected beside it.
 */
function MineControl({ off, label, items, note }: { off: boolean; label: string; items: readonly ContextMenuEntry[]; note?: string | undefined }) {
  const turn = items.find((item): item is ContextMenuEntry & { onSelect: () => void } => 'id' in item && item.id === 'turn' && 'onSelect' in item);
  return (
    <span className="flex items-center gap-2.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {note && !off ? <span className="rounded-full bg-[var(--bg-pressed)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--text-muted)]">{note}</span> : null}
      {turn ? <SettingsSwitch checked={!off} label={label} onChange={() => turn.onSelect()} /> : null}
    </span>
  );
}

/** Not out yet: a word where its button will be. */
function SoonMark() {
  const t = useT();
  return <span className="inline-flex h-7 items-center rounded-full bg-[var(--bg-field)] px-2.5 text-[12.5px] text-[var(--text-muted)]">{t('assetDrawer.comingSoon')}</span>;
}

/** A kind's mark (or `icon`) in a row's place for one that has no mark of its own (a connector, a way to publish). */
function KindMark({ kind, icon, size = 36 }: { kind: FeatureKind; icon?: LucideIcon; size?: number }) {
  return <AppIcon kind={kind === 'plugins' ? 'plugin' : 'skill'} mark={icon} size={size} />;
}




/** The account's own picture, the only one the Community keeps (its address on the account site). */
export const accountPicture = (url: string | null | undefined): string | undefined => (url && /^https:\/\/img\.clerk\.com\//.test(url) ? url : undefined);

/**
 * The person's own profile in the Community, read when it is asked for: signed in or not, their page (null: none yet)
 * and a free name for one; `make`, the page made with the name they chose (then read again).
 *
 * Signed in with no page yet, it is made at once, as a social network makes one with the account: the account's name
 * shown, an @name the system draws at random (nothing of the person in it: their email, their name), the account's
 * picture. The page is then theirs to change (Edit profile: the @name once in 30 days). Only when that cannot be done
 * is the person asked (`making` false).
 */
/** A new @name, the system's own: `user_` and eight letters and digits drawn at random, nothing of the person in it. */
const randomHandle = (): string => `user_${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')}`;

function useOwnProfile(wanted: boolean) {
  const t = useT();
  const { own } = useOpenFilmAccount();
  /* the page being made on its own (null: not tried; false: it could not be) */
  const [autoMade, setAutoMade] = React.useState<boolean | null>(null);
  /* what was read before (lib/community-profiles, kept on this computer): shown at once, read afresh under it */
  const [state, setState] = React.useState(() => (profilesSeen.own() ? { read: true, ...profilesSeen.own()!, failed: null as 'unavailable' | 'offline' | null }
    : { read: false, signedIn: false, profile: null as CommunityProfile | null, suggested: '', failed: null as 'unavailable' | 'offline' | null }));
  const [again, setAgain] = React.useState(0);
  /* signed in here (the account menu's own say): the Community not answering is not being signed out */
  const accountIn = Boolean(own?.source);
  const service = useCommunityService();
  React.useEffect(() => {
    if (!wanted || service === 'checking') return undefined;
    /* a service with no Community: no profile to ask for, and none to try again */
    if (service === 'unavailable') { setState({ read: true, signedIn: accountIn, profile: null, suggested: '', failed: 'unavailable' }); return undefined; }
    let live = true;
    void shareApi.profile().then((r) => {
      /* not kept once this page is gone (drawn afresh for another account: lib/community-profiles reads that one's) */
      if (!live) return;
      const signedIn = r.signedIn || accountIn;
      profilesSeen.setOwn(r.signedIn ? { signedIn, profile: r.profile, suggested: r.suggested ?? '' } : null);
      setState({ read: true, signedIn, profile: r.profile, suggested: r.suggested ?? '', failed: !r.signedIn && accountIn ? 'offline' : null });
    }, (e) => {
      /* not reached: what was read before stays shown */
      if (live && !profilesSeen.own()) setState({ read: true, signedIn: accountIn, profile: null, suggested: '', failed: e instanceof SourceError && e.code === 'unavailable' ? 'unavailable' : 'offline' });
    });
    return () => { live = false; };
  }, [wanted, again, accountIn, service]);
  const make = async (words: { name: string; displayName: string }) => {
    try { await shareApi.saveProfile(words); } catch (e) {
      const code = e instanceof SourceError ? e.code : null;
      throw code === 'name_taken' ? new Error(t('assetDrawer.shareError_name_taken')) : e;
    }
    setAgain((n) => n + 1);
  };
  const retry = () => { void recheckCommunityService().finally(() => setAgain((n) => n + 1)); };
  const shownName = own?.profile?.name || own?.account || '';
  const picture = accountPicture(own?.profile?.avatar);
  const missing = wanted && state.read && !state.profile && state.signedIn && !state.failed;
  React.useEffect(() => {
    if (!missing || autoMade !== null) return;
    setAutoMade(true);
    const names = Array.from({ length: 4 }, randomHandle);
    void (async () => {
      for (const name of names) {
        for (const avatar of picture ? [picture, undefined] : [undefined]) {
          try {
            await shareApi.saveProfile({ name, displayName: shownName || name, ...(avatar ? { avatar } : {}) });
            setAgain((n) => n + 1);
            return;
          } catch (e) {
            if (e instanceof SourceError && e.code === 'name_taken') break;
          }
        }
      }
      setAutoMade(false);
    })();
  }, [missing, autoMade, shownName, picture]);
  const [randomName] = React.useState(randomHandle);
  return { ...state, make, retry, making: missing && autoMade !== false, avatar: own?.profile?.avatar ?? null, shownName, randomName };
}

/** A maker's page in the desktop's Community page: their profile read (and whether it is the person's own), then CreatorPage. */
function CreatorView({ name, resources, saved, liked }: { name: string; resources: CreatorResource[]; saved?: CreatorResource[]; liked?: CreatorResource[] }) {
  /* what was read of them before, shown at once; read afresh under it */
  const seen = profilesSeen.of(name);
  const [profile, setProfile] = React.useState<CommunityProfile | null>(seen?.profile ?? null);
  /* whether the name has an account in the Community: true once its page is read, false once the service said it has
     none (a GitHub author's: followed on GitHub), null while not known (being read, or the service not reached, which
     is not "no account": the page keeps Follow) */
  const [account, setAccount] = React.useState<boolean | null>(seen?.profile ? true : null);
  /* whose page it is and whether the person is signed in: as this computer keeps who they are (lib/community-profiles),
     at once, so one's own page never shows Follow nor another's lacks it while the service is asked */
  const ownSeen = useOwnProfileSeen();
  const [ownRead, setOwn] = React.useState(seen?.own ?? false);
  const [signedInRead, setSignedIn] = React.useState(seen?.signedIn ?? false);
  /* their own under any name they have had: a page asked for by an old name is theirs too (issue 718) */
  const own = ownSeen?.profile ? namesOf(ownSeen.profile).has(name.toLowerCase()) : ownRead;
  const signedIn = Boolean(ownSeen?.signedIn) || signedInRead;
  const [following, setFollowing] = React.useState<boolean | null>(seen?.following ?? null);
  React.useEffect(() => { if (profile) profilesSeen.set(name, { profile, own, signedIn, following }); }, [name, profile, own, signedIn, following]);
  const readPage = React.useCallback((live: () => boolean) => shareApi.authorRead(name).then((r) => {
    if (!live()) return;
    if (r.profile) { setProfile(r.profile); setAccount(true); } else if (!r.unreached) setAccount(false);
  }), [name]);
  /* read again when someone was followed or not from their lists */
  const [again, setAgain] = React.useState(0);
  React.useEffect(() => {
    if (!again) return undefined;
    let live = true;
    void readPage(() => live);
    return () => { live = false; };
  }, [readPage, again]);
  React.useEffect(() => {
    let live = true;
    void readPage(() => live);
    void shareApi.profile().then((r) => { if (live) { setOwn(namesOf(r.profile).has(name.toLowerCase())); setSignedIn(r.signedIn); } }, () => {});
    void shareApi.follow(name).then((r) => { if (live) setFollowing(r.following ?? null); }, () => {});
    return () => { live = false; };
  }, [name, readPage]);
  /* who follows them and whom they follow, read as the page opens when there is anyone (each list kept as last read):
     the lists open at once (CommunityHome PeopleList reads the same, one read for both) */
  const followerCount = profile?.followers ?? 0, followingCount = profile?.following ?? 0;
  React.useEffect(() => {
    for (const [which, n] of [['followers', followerCount], ['following', followingCount]] as const) {
      const key = `people:${name}:${which}`;
      if (n > 0 && cached(key) === undefined) void readCached(key, () => shareApi.people(name, which), true).catch(() => {});
    }
  }, [name, followerCount, followingCount]);
  const t = useT();
  const onEdit = async (words: CommunityProfileWords) => {
    let saved;
    try { saved = await shareApi.saveProfile(words); } catch (e) {
      /* in the editor's words when it knows why */
      const code = e instanceof SourceError ? e.code : null;
      throw code === 'too_soon' ? new Error(t('communityHome.renameTooSoon')) : code === 'name_taken' ? new Error(t('assetDrawer.shareError_name_taken')) : e;
    }
    setProfile(saved.profile);
    /* a new name: its page is under it now */
    if (words.name && saved.profile.name !== name) showPluginsLine(`author:${saved.profile.name}`);
  };
  /* followed or not at once, the count with it, then as the service says (back as it was if it says no) */
  const onFollow = async (on: boolean) => {
    const before = { following, followers: profile?.followers };
    setFollowing(on);
    setProfile((p) => (p ? { ...p, followers: Math.max(0, (p.followers ?? 0) + (on === before.following ? 0 : on ? 1 : -1)) } : p));
    try {
      const r = await shareApi.follow(name, on);
      setFollowing(r.following ?? on);
      if (typeof r.followers === 'number') setProfile((p) => (p ? { ...p, followers: r.followers } : p));
      dropCached(`people:${name}:`);
    } catch (e) {
      setFollowing(before.following);
      setProfile((p) => (p ? { ...p, ...(before.followers === undefined ? {} : { followers: before.followers }) } : p));
      throw e;
    }
  };
  /* one's own page with no picture: the account's, shown at once and kept on the page */
  /* the picture shown is the one given (ProfileSettings), as everyone sees it; none, the first letter of the name */
  const shown = profile;
  /* asked for by a name they had before: the page is theirs as they are named now (its link, its collections) */
  const named = profile && namesOf(profile).has(name.toLowerCase()) ? profile.name : name;
  return <CreatorPage name={named} resources={resources} {...(saved ? { saved } : {})} {...(liked ? { liked } : {})} profile={shown} account={account} own={own} signedIn={signedIn} following={following} onEdit={onEdit} onFollow={onFollow}
    onPictured={() => setAgain((n) => n + 1)} onFollowsChanged={() => setAgain((n) => n + 1)} />;
}

/**
 * The community indexes Discover reads: OpenFilm's own (always, reviewed), then the ones the person added, each to
 * remove; and one more to add, after being told plainly that OpenFilm does not review what it lists.
 */
function SourcesPanel({ onChanged }: { onChanged: () => void }) {
  const t = useT();
  const [sources, setSources] = React.useState<string[] | null>(null);
  const [draft, setDraft] = React.useState('');
  const [asking, setAsking] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => { void sourcesApi.communitySources().then(setSources, () => setSources([])); }, []);
  const save = (next: string[]) => {
    setError(null);
    void sourcesApi.setCommunitySources(next).then((kept) => { setSources(kept); setDraft(''); onChanged(); }, (e) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <>
      <SettingsGroup title={t('assetDrawer.sourcesOfficial')}>
        <PluginRow mark={<KindMark kind="plugins" icon={COMMUNITY_ICON} />} title={t('assetDrawer.sourcesOfficial')} summary={t('assetDrawer.sourcesOfficialNote')} control={null} />
      </SettingsGroup>
      <SettingsGroup title={t('assetDrawer.sourcesAdded')} footnote={t('assetDrawer.sourcesWarning')}>
        {(sources ?? []).map((address) => (
          <PluginRow key={address} mark={<KindMark kind="plugins" icon={Globe} />} title={hostOf(address)} summary={address}
            control={<SettingsButton variant="quiet" onClick={() => save((sources ?? []).filter((a) => a !== address))}>{t('assetDrawer.sourcesRemove')}</SettingsButton>} />
        ))}
        <div className="flex gap-2 py-4">
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="https://example.com/openfilm-index.json"
            className="h-9 min-w-0 flex-1 rounded-[8px] border border-[var(--border)] bg-transparent px-3 font-mono text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--text-muted)]" />
          <SettingsButton disabled={!draft.trim()} onClick={() => setAsking(true)}>{t('assetDrawer.sourcesAdd')}</SettingsButton>
        </div>
        {error ? <p role="alert" className="pb-3 text-[13.5px] text-[var(--warn)]">{error}</p> : null}
      </SettingsGroup>
      <ConfirmDialog open={asking} title={t('assetDrawer.sourcesAddTitle')} description={t('assetDrawer.sourcesAddNote').replace('{host}', hostOf(draft.trim()))}
        confirmLabel={t('assetDrawer.sourcesAdd')} onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); save([...(sources ?? []), draft.trim()]); }} />
    </>
  );
}

/** What the person saved in the Community, as cards (the newest first); none: nothing shown. */
function SavedShelf({ find, card }: {
  find: (entry: string) => ShelfThing<SkillEntry, Example, LibraryPack, LibraryItem> | null;
  card: (thing: ShelfThing<SkillEntry, Example, LibraryPack, LibraryItem>) => React.ReactNode;
}) {
  const t = useT();
  const social = useSocial();
  const things = social.saved.map(find).filter((x): x is ShelfThing<SkillEntry, Example, LibraryPack, LibraryItem> => Boolean(x));
  if (!things.length) return null;
  return (
    <Shelf title={t('social.savedShelf')}>
      <div className={COVER_GRID} data-saved-shelf="">{things.map(card)}</div>
    </Shelf>
  );
}

/**
 * The Community's search as it is typed (components/PluginsWindow draws it under the field): the places whose names
 * match, then a few films, skills, plugins, assets and people that do, each opened from here (library/
 * CommunitySearchMenu). What it reads is what the Community's pages read, shown at once from what was read last.
 * `only`: a store's own search (library/StoreSearch), its kind alone and more of it.
 */
export function QuickSearch({ anchor, results, projectId, onSeeAll, onClose, only }: {
  anchor: () => HTMLElement | null; results: CommunitySearchState; projectId: string | null; onSeeAll: () => void; onClose: (picked: boolean) => void;
  only?: QuickKind | undefined;
}) {
  const most = only ? 6 : 3;
  const { articles } = useArticles();
  const t = useT();
  const lang = useLanguage();
  const words = useSkillWords();
  const pluginWords = usePluginWords();
  const own = usePlugins();
  const library = useLibraryIndex();
  const [skills, setSkills] = React.useState<SkillEntry[]>(() => seenSkills(projectId) ?? []);
  const [examples, setExamples] = React.useState<Example[]>(() => seenExamples() ?? []);
  const indexEra = useCommunityIndexEra();
  React.useEffect(() => {
    let live = true;
    const stop = watchSkills(projectId, list => { if (live) setSkills(list); });
    void sourcesApi.examples().then(list => { if (live) setExamples(list); });
    return () => { live = false; stop(); };
  }, [projectId, indexEra]);
  const matches = results.matches;
  const matchedCode = [...(matches?.plugins ?? []), ...(matches?.skills ?? [])];
  const catalog = searchHits(matchedCode, skills.filter(skill => !skill.core && skill.source === 'official'), k => skillEntry(k.uid));
  const films = searchHits(matches?.films ?? [], examples, filmKey).slice(0, most);
  const by = (name?: string | null) => <SearchCredit name={name ?? 'openfilm'} />;
  const posts = searchHits(matches?.posts ?? [], articles ?? [], articleEntry).slice(0, most);
  const plugins = searchHits(matches?.plugins ?? [], own, p => `${PLUGIN_PAGE}${p.id}`);
  const packs = searchHits(matches?.packs ?? [], (library?.packs ?? []).filter(p => !p.lone && !p.retired), p => packEntry(p) ?? '').slice(0, most);
  const groups = [
    { key: 'films', title: t('communityHome.films'), rows: films.map(e => ({ key: e.id, shape: 'wide' as const,
      title: wordIn(e.words, 'title', lang, e.title), by: by(e.owner),
      picture: e.poster ? <img src={e.poster} alt="" draggable={false} /> : <Clapperboard size={18} strokeWidth={1.6} />, onOpen: () => openExample(e.id) })) },
    { key: 'skills', title: t('assetDrawer.tab_skills'), rows: catalog.filter(k => !isPlugin(k)).slice(0, most).map(k =>
      ({ key: k.uid, shape: 'square' as const, title: words(k).title, by: by(communityOf(k) ? authorOf(k) : null),
        picture: <SkillMark skill={k} size={32} />, onOpen: () => showPluginsPage(k.uid) })) },
    { key: 'assets', title: t('communityHome.assets'), rows: packs.map(p => ({ key: `pack:${p.id}`, shape: 'wide' as const, title: nameOf(p.name, lang), by: by(p.by),
      picture: <PackCover pack={p} first={packItems(library, p)[0]} lang={lang} />, onOpen: () => showPluginsPage(`${PACK_PAGE}${p.id}`) })) },
    { key: 'plugins', title: t('assetDrawer.tab_plugins'), rows: [
      ...plugins.map(p => ({ key: p.id, shape: 'square' as const, title: pluginWords(p).title, by: by(),
        picture: <WorkbenchMark plugin={p} size={32} />, onOpen: () => showPluginsPage(`${PLUGIN_PAGE}${p.id}`) })),
      ...catalog.filter(isPlugin).map(k => ({ key: k.uid, shape: 'square' as const, title: words(k).title, by: by(communityOf(k) ? authorOf(k) : null),
        picture: <WorkbenchMark plugin={pluginOfSkill(k)} size={32} />, onOpen: () => showPluginsPage(k.uid) })),
    ].slice(0, most) },
    { key: 'posts', title: t('articles.title'), rows: posts.map(a => ({ key: articleEntry(a), shape: 'wide' as const,
      title: articleTitle(a, lang), by: by(a.owner),
      picture: hasPicture(a) ? <img src={tutorialsApi.cover(a)} alt="" draggable={false} /> : <BookOpenText size={18} strokeWidth={1.6} />,
      onOpen: () => openTutorial(a.owner, a.name) })) },
    { key: 'creators', title: t('communityHome.creators'), rows: (matches?.creators ?? []).slice(0, most).map(({ name, displayName, avatar }) =>
      ({ key: name, shape: 'round' as const, title: displayName || makerName(name), by: <CreatorSearchCaption name={name} />,
        picture: <MakerPicture name={name} avatar={avatar} size={32} fallback={<MakerMark name={name} size={32} />} />,
        onOpen: () => showPluginsLine(`author:${name}`) })) },
  ];
  const shown = only ? groups.filter(group => group.key === only) : orderSearchGroups(groups, results.term, matches?.creators ?? []);
  return <CommunitySearchMenu anchor={anchor} {...results} groups={shown} onSeeAll={onSeeAll} onClose={onClose} />;
}

/** The kinds the Community's quick search shows, each a store's. */
export type QuickKind = 'films' | 'plugins' | 'skills' | 'assets' | 'creators';

function SearchCredit({ name }: { name: string }) {
  const profile = usePublicMaker(name);
  return <>{profile?.displayName || makerName(name)}</>;
}

function filmKey(film: Example): string {
  return exampleEntry({ ...film, owner: film.owner ?? '' });
}
