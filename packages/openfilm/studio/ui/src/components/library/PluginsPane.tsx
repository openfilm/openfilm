/**
 * Personal tools and saved packs share actions and detail views with works opened
 * from creator profiles. Community browsing starts at Home.
 */
import React from 'react';
import { ArrowUpRight, BookOpenText, Boxes, Check, Clapperboard, Download, Flag, Gauge, Globe, Heart, Loader2, MessageSquarePlus, Plug, Plus, Puzzle, RefreshCw, Scale, Search, Sparkles, Tag, Trash2, type LucideIcon, Unplug, UsersRound } from 'lucide-react';
import { LibraryIcon } from '../LibraryIcon';
import { useLanguage, useT } from '@/i18n';
import { studioHost, type HostAgentId, type HostConnector } from '@/lib/host';
import { sideHistory } from '@/lib/side-history';
import { preconnect } from '@/lib/film-stream';
import { useFilmKind, type FilmExample } from '@/lib/film-pages';
import { inPersonsOrder, isConnector, isInstalled, pluginFileUrl, pluginHere, removePlugin, setPluginOn, setWorkbenchOrder, usePlugins, useWorkbenchOrder, type Plugin } from '@/lib/plugins';
import { MAC, useActionName, useKeyHint } from '@/lib/keymap-store';
import { comboText } from '@/lib/keymap';
import { browseMaterials, browsePlugins, browseTools, closePlugins, COLLECTION_PAGE, EXAMPLE_PAGE, openExample, openTutorial, showPluginsLine, type PluginsLine } from '@/lib/plugins-window';
import { CommunitySearchMenu } from './CommunitySearchMenu';
import { orderSearchGroups, searchHits, type CommunitySearchState, type SearchCreator } from '@/lib/community-search';
import { ExamplePage } from './ExamplePage';
import { connectorIdOf, isPlugin, pluginOfSkill, toolKindOfSkill } from '@/lib/project-plugins';
import { subjectOfPack } from '@/lib/subject-share';
import { authorOf, communityOf, forgetSeenSkills, makerOf, ownCopyOf, seenExamples, seenFeatured, seenSkills, seenStats, replacedWith, sourcesApi, SourceError, watchSkills, type Example, type SelfUpdate, type SkillEntry } from '@/lib/project-sources';
import type { Featured } from '@/lib/community-featured';
import { installError } from '@/lib/install-error';
import { ConfirmDialog } from '../ConfirmDialog';
import { FilmCard } from './FilmCard';
import { FilmsPage } from './FilmsPage';
import type { ContextMenuEntry } from '../ContextMenu';
import { byOrder, SkillMark, SkillPage } from '../SkillPage';
import { CATEGORIES, categoryOfSkill, type Category } from '@/lib/plugin-profile';
import { Meter } from './PluginProfile';
import { AudioRows, MakerPacks, type AssetsHands } from './CommunityAssets';
import { openInAssets } from '@/lib/library-reveal';
import { DocAgent, DocHighlights, DocKeys, DocLines, DocOff, DocSection, DocSteps, sortDetails } from './DocSections';
import { SettingsButton, SettingsGroup, SettingsSwitch } from '../settings/ui';
import { useInSidePage } from '../SidePage';
import { CommunityPageHead } from '../CommunityFrame';
import { StoreSearch } from './StoreSearch';
import { BrowseTabs } from './CommunityShelf';
import { CreatorsFront, type MakerShown, type MakerWork } from './CommunityStores';
import home from './CommunityHome.module.css';
import { CreatorCard, CreatorPage, CreatorSearchCaption, MakerMark, ProfileStart, TutorialsPage, type CreatorKind, type CreatorResource } from './CommunityHome';
import { CreatorStudio, StudioComments, StudioFollowers, StudioOverview, StudioProfileLink } from './CreatorStudio';
import { CollectionGrid, CollectionPage, NewCollectionButton, StudioCollections } from './FilmCollections';
import { useCollections } from '@/lib/film-collections';
import { AssetDetail } from './AssetDetail';
import { cached, dropCached, readCached } from '@/lib/community-cache';
import { ActivitiesPage } from './ActivitiesPage';
import { festivalPrefix, listedOffer, useFestival } from '../festival/campaign';
import { getEvent } from '../festival/catalog';
import { FestivalDetail } from '../festival/FestivalDetail';
import { ActivityPage } from './ActivityPage';
import { BenchmarkPage } from './ModelBenchmark';
import { COMMUNITY_ICON, CONNECTOR_ICON, PLUGIN_ICON, SKILL_ICON as SkillIcon, isCodeKind, type FeatureKind } from '../feature-kinds';
import { packPlace } from '@/lib/library-kinds';
import { byOpenFilm, isMediaPack, libraryUrl, makerName, nameOf, packItems, packOf, setAdded, useLibraryAdded, useLibraryIndex, type LibraryItem, type LibraryPack } from '@/lib/library';

import { inLanguage, usePluginWords, useSkillWords } from '../PluginWords';
import { hostOf, useScriptsConsent } from '../scripts-consent';
import { WorkbenchMark } from '../WorkbenchMark';
import { AppIcon } from '../AppIcon';
import { AddConnectorDialog, ConnectorActions, ConnectorBody, ConnectorKeyDialog, ConnectorMark, connectConnector, useConnectorStates } from './ConnectorPanel';
import { ManageButton, Pager, StateMark, WorkTabs } from './Store';
import detail from './DetailPage.module.css';
import { SkillSwitch } from './SkillSwitch';
import { SKILL_OF } from '../chat-home/things';
import installed from './InstalledTools.module.css';
import { GUIDE_KINDS, PublishGuide, type GuidePage } from './PublishGuide';
import { ReportDialog } from './ReportDialog';
import { TutorialShareFlow } from './CommunityShare';
import { MyWorksPage, type WorkLook } from './MyWorks';
import { workFilterForFocus, workType } from './my-works';
import { usePackText } from '@/i18n/media-packs';
import { PublishWindow } from './PublishFlows';
import { ENTRY_TAG, shareApi, useAskedShare, type CommunityProfile, type CommunityProfileWords, type Work } from '@/lib/community-share';
import { articleEntry, articleTitle, hasPicture, tutorialsApi, useArticles, type CommunityTutorial } from '@/lib/community-tutorials';
import { ArticleTile } from './ArticlesPage';
import { ArticleWritePage } from './ArticleWritePage';
import { FilmEditPage, FilmPublishPage } from './FilmPublishPage';
import { CodePublishPage } from './CodePublishPage';
import { CodeSourcePage } from './CodeSourcePage';
import { PackPublishPage } from './PackPublishPage';
import { editedFilm, packPublishPaths } from '@/lib/community-share';
import { useOpenFilmAccount, useProviders } from '@/lib/providers';
import { namesOf, profilesSeen, useIsMine, useOwnProfileSeen, usePublicMaker } from '@/lib/community-profiles';
import { recheckCommunityService, useCommunityService } from '@/lib/community-service';
import { exampleEntry, packEntry, skillEntry, useSocial } from '@/lib/community-social';
import { compactCount, MakerName, MakerPicture, MediaGallery, MediaStage, PluginPoster, QuietLink, ShareRow, SideBlock, SideRows, WorkButton, WorkCount, WorkMaker, WorkMore, WorkPage, WorkSocial } from './WorkPage';
import { workUrl } from '@/lib/work-links';
import { SaidIn } from './CommunitySocial';
import { CommentsSection } from './WorkComments';
import { wordIn } from '@/lib/community-words';
import { AddButton, ASSET_GRID, AssetCover, CoverPicture, KindCover, AssetTile, Badge, BenchGrid, GroupList, FoldedGroup, PackSheet, Shelf, shapeOf, StickerSheet, type BenchTileItem, type GroupItem } from './CommunityViews';
import { assetLicense } from '@/lib/asset-license';
import { Toast, useToast } from '../Toast';
import { useCommunityIndexEra } from '@/lib/community-live';

const Beta = Badge;
const StudioHome = React.lazy(() => import('./social/StudioHome').then(m => ({ default: m.StudioHome })));

/** A page asked for of one of OpenFilm's own plugins: `plugin:<id>` (anything else names a skill). */
export const PLUGIN_PAGE = 'plugin:';

/** One of Discover's not installed is there only; the person's own and a project's are installed already. */
const installedOf = (skill: SkillEntry) => skill.installed !== false;

/** One of an agent's own skills, and whether OpenFilm lets it in. */
type AgentSkill = { name: string; description: string; allowed: boolean };
type AgentGroup = { id: HostAgentId; name: string; skills: AgentSkill[] };
/** An agent's connectors (its own MCP servers): `filtered` false, it cannot be told, and has them all. */
type McpGroup = { id: HostAgentId; name: string; filtered: boolean; servers: Array<{ name: string; detail: string; allowed: boolean }> };

export type ToolFilter = 'community' | 'all' | 'builtIn' | 'other' | 'on' | 'off' | 'own';

/** The Library's plugin pages, with the dialog a connector's key is asked in (any of their Connects may open it). */
export function PluginsPane(props: React.ComponentProps<typeof PluginsPaneBody>) {
  const body = <><PluginsPaneBody {...props} /><ConnectorKeyDialog /></>;
  return props.toolFilter ? <div className={installed.tools} data-installed-tools={props.toolFilter}>{body}</div> : body;
}

function PluginsPaneBody({ line, sub = null, query, onQuery, projectId, opened, onOpen, onShowWorkbench, bare = false, toolFilter, builtIns = [], onPageTitle, onWorkTitle, searchResults, storeSearch }: {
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
  /** an editor's Open: its workbench shown in the project (none: no project here, so it is said to be installed) */
  onShowWorkbench?: ((plugin: Plugin) => void) | undefined;
  /** drawn as a page of the Library (its head and search are the page's): its things only, in the Library's margins */
  bare?: boolean;
  /** The desktop Tools page combines installed skills and the built-ins in one list. */
  toolFilter?: ToolFilter | undefined;
  builtIns?: readonly GroupItem[];
  /** the name of the page opened (a plugin's, a skill's), none: the list; the Library's bar shows it */
  onPageTitle?: (title: string | null) => void;
  /** the name of the work opened in the creator studio's Works (`publish` and its entry), for the way to it at the top */
  onWorkTitle?: (title: string | null) => void;
}) {
  const festival = useFestival();
  const t = useT();
  const packText = usePackText();
  const managing = toolFilter !== undefined;
  const filmKind = useFilmKind();
  /* drawn as the desktop sidebar's page (components/CommunityFrame): its first page and its own places are laid out
     as a community of makers' work is (library/CommunityHome) */
  const words = useSkillWords();
  const pluginWords = usePluginWords();
  const own = usePlugins();
  /* the makers' collections of their films the Community lists (library/FilmCollections) */
  const collections = useCollections();
  /* what is liked in the Community: how many like each, and what the person does */
  const social = useSocial();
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
  React.useEffect(() => {
    let live = true;
    /* watching reads them at once too: one read, not two */
    const stop = watchSkills(projectId, (list) => { if (live) setSkills(list); });
    return () => { live = false; stop(); };
  }, [projectId]);
  const [error, setError] = React.useState<string | null>(null);
  /* the plugin's page a skill's page was opened from, which its Back returns to */
  const [from, setFrom] = React.useState<string | null>(null);
  const open = (key: string | null) => {
    const pack = key?.startsWith(PACK_PAGE) ? library?.packs?.find(p => key === PACK_PAGE + p.id) : null;
    if (studioHost?.conversations && pack && isMediaPack(pack)) {
      closePlugins();
      sideHistory.open({ page: 'library', place: 'files', at: packPlace(pack.id) });
      return;
    }
    setError(null);
    setFrom(key && opened?.startsWith(PLUGIN_PAGE) && !key.startsWith(PLUGIN_PAGE) ? opened : null);
    onOpen(key);
  };

  const [featured, setFeatured] = React.useState<Featured | null>(() => seenFeatured());
  const [filmCatalog, setFilmCatalog] = React.useState<Example[] | null>(seenExamples);
  const examples = filmCatalog ?? [];
  const searching = Boolean(query.trim());
  /* read again when what the Community lists changes */
  const indexEra = useCommunityIndexEra();
  const picksRead = line === 'creators';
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
  React.useEffect(() => { let live = true; void sourcesApi.communityStats().then((r) => { if (live) setStats(r); }); return () => { live = false; }; }, []);
  const library = useLibraryIndex();
  /* the community's packs and things added to the library; OpenFilm's own are in it unless taken out of the drawer */
  const added = useLibraryAdded();
  const packIn = (p: LibraryPack) => added.includes(p.id);
  /* a pack used in the film underneath, the Community opened over a project: saved if it is not, then the project's
     Assets opened on it (lib/library-reveal openInAssets, as the Library's 在素材中使用), the Community put away */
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
  const searchPanel = React.useId();
  const [searchTab, setSearchTab] = React.useState<{ query: string; kind: SearchKind } | null>(null);
  /* what is typed in a store's search: the window's when it holds it (PluginsWindow), else this pane's own, let go
     when another place is shown */
  const [ownStoreQuery, setOwnStoreQuery] = React.useState('');
  React.useEffect(() => { setOwnStoreQuery(''); }, [line]);
  const storeQuery = storeSearch?.value ?? ownStoreQuery;
  const setStoreQuery = storeSearch?.onChange ?? setOwnStoreQuery;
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
  const includesState = (on: boolean) => toolFilter === 'on' ? on : toolFilter === 'off' ? !on : true;
  const agentsOwn = (toolFilter === 'builtIn' ? [] : agents.groups)
    .map((g) => ({ ...g, skills: g.skills.filter((k) => includesState(k.allowed) && matches(k.name, k.description)) }))
    .filter((g) => g.skills.length);

  /* Use from the community also enables a skill. */
  const awake = (skill: SkillEntry): Promise<void> => skill.off ? sourcesApi.setSkillOn(skill.uid, true).then(() => sourcesApi.skills(projectId)).then(setSkills) : Promise.resolve();
  /* an editor's Open: its workbench shown in the project */
  const showEditor = (plugin: Plugin) => plugin.workbench && pluginHere(plugin) && onShowWorkbench ? () => onShowWorkbench(plugin) : undefined;
  const editorNotice = (plugin: Plugin) => {
    const run = showEditor(plugin);
    return run ? { label: t('assetDrawer.workbenchOpen'), run } : undefined;
  };
  /* one of OpenFilm's own plugins got, or let go: its skills come and go with it, so what was last seen of them is let go and read again */
  const turnPlugin = (plugin: Plugin, on: boolean) => {
    setError(null);
    /* got: where it now is, said once, with the way to it */
    const getting = on && !isInstalled(plugin) && !plugin.mcpServers;
    void setPluginOn(plugin.id, on).then(() => {
      if (getting && plugin.commandLine) {
        const tried = tryOwn(plugin);
        consent.told(t('assetDrawer.installedSkill').replace('{name}', pluginWords(plugin).title), tried ? { label: t('homePage.use'), run: tried } : undefined);
      } else if (getting) consent.told(t('assetDrawer.installedEditor').replace('{name}', pluginWords(plugin).title), editorNotice(plugin));
      forgetSeenSkills();
      return sourcesApi.skills(projectId).then(setSkills);
    }).catch((e: unknown) => setError(e instanceof Error && e.message !== 'failed' ? e.message : t('assetDrawer.pluginFailed')));
  };
  /* a connector got: its sign-in opened in the browser at once (none while it is still signed in to) */
  const signIn = (id: string) => { if (!connectorStates?.get(id)?.connected) void connectConnector(id); };
  const getConnector = (plugin: Plugin) => { turnPlugin(plugin, true); signIn(connectorIdOf(plugin)); };
  /* one of OpenFilm's own taken out: in the store again, there at once when it is installed */
  const dropPlugin = (plugin: Plugin) => {
    setError(null);
    void (plugin.builtIn ? setPluginOn(plugin.id, false) : removePlugin(plugin.id)).then(() => { forgetSeenSkills(); return sourcesApi.skills(projectId).then(setSkills); })
      .catch((e: unknown) => setError(e instanceof Error && e.message !== 'failed' ? e.message : t('assetDrawer.pluginFailed')));
  };
  /* a skill (or a plugin someone made) removed: an official one back in the store, the person's own or a project's to the trash */
  const dropSkill = (skill: SkillEntry) => {
    setSkills((list) => (skill.source === 'official' ? list.map((k) => (k.uid === skill.uid ? { ...k, installed: false } : k)) : list.filter((k) => k.uid !== skill.uid)));
    const done = skill.source === 'official' ? sourcesApi.setSkillInstalled(skill.uid, false) : sourcesApi.removeSkill(skill.uid, projectId);
    void Promise.resolve(done).catch(() => {}).finally(() => { void sourcesApi.skills(projectId).then(setSkills); });
  };
  /* a connector let go: signed out of, and out of the person's (one they added themselves goes to the trash) */
  const dropConnector = (plugin: Plugin, skill?: SkillEntry) => {
    void Promise.resolve(connectorStates?.get(connectorIdOf(plugin))?.connected ? studioHost?.connectors?.disconnect(connectorIdOf(plugin)) : undefined)
      .catch(() => {}).then(() => (skill ? dropSkill(skill) : dropPlugin(plugin)));
  };
  /* what goes to the trash is asked about first; what is in a store can be got again, so it is not */
  const [leaving, setLeaving] = React.useState<{ title: string; go: () => void } | null>(null);
  const letGo = (title: string, skill: SkillEntry | undefined, go: () => void) => { if (skill && skill.source !== 'official') setLeaving({ title, go }); else go(); };
  const leavingDialog = <ConfirmDialog open={leaving !== null} danger title={t('gallery.removeTitle').replace('{name}', leaving?.title ?? '')} description={t('gallery.removeHint')} confirmLabel={t('gallery.remove')}
    onCancel={() => setLeaving(null)} onConfirm={() => { leaving?.go(); setLeaving(null); }} />;
  /* one of the person's own in the list: what it is for (Open, Use, Connect), and its More: its page, and taking it out */
  const mineControl = (o: { title: string; does?: React.ReactNode; onOpen: () => void; onLeave?: (() => void) | undefined; leave?: string }) => (
    <span className="flex items-center gap-1.5">{o.does ?? null}<ManageButton label={t('assetDrawer.manageNamed').replace('{name}', o.title)} items={[
      { id: 'page', label: t('assetDrawer.managePage'), icon: <ArrowUpRight size={15} />, onSelect: o.onOpen },
      ...(o.onLeave ? [{ id: 'sep', separator: true } as ContextMenuEntry, { id: 'remove', label: o.leave ?? t('assetDrawer.manageRemove'), icon: <Trash2 size={15} />, danger: true, onSelect: o.onLeave }] : []),
    ]} /></span>
  );
  /* named in the message as agents know it (`as`: another of its name is beside it) */
  const tryIt = (skill: SkillEntry, say?: string) => studioHost?.useSkill?.({ name: skill.as ?? skill.uid.replace('/', '-'), description: skill.description, title: words(skill).title, newConversation: true, ...(say ? { say } : {}) });
  /* Use of a connector through a company's command line: a new conversation with its skill named, where the agent
     helps install it and sign in (none: no chat here to name it in) */
  const tryOwn = (plugin: Plugin): (() => void) | undefined => {
    const skill = plugin.commandLine && studioHost?.useSkill ? skills.find((k) => k.core && k.uid === `openfilm/${plugin.id}`) : undefined;
    return skill ? () => { tryIt(skill); } : undefined;
  };
  const use = (skill: SkillEntry) => consent.ask(skill, () => { void awake(skill).then(() => tryIt(skill), (e: unknown) => setError(e instanceof Error ? e.message : String(e))); });
  /* installed from Discover's list, as its page installs it: it stays there, said installed */
  const [installing, setInstalling] = React.useState<string | null>(null);
  /* one made by someone else that brings scripts: asked before it is installed (scripts-consent) */
  const consent = useScriptsConsent();
  const [changing, setChanging] = React.useState<ReadonlySet<string>>(() => new Set());
  const skillSwitch = (skill: SkillEntry) => {
    const change = async (on: boolean) => {
      setChanging(before => new Set(before).add(skill.uid));
      setError(null);
      try {
        await sourcesApi.setSkillOn(skill.uid, on);
        setSkills(await sourcesApi.skills(projectId));
      } catch (e) {
        setError(e instanceof Error ? e.message : t('assetDrawer.pluginFailed'));
      } finally {
        setChanging(before => { const next = new Set(before); next.delete(skill.uid); return next; });
      }
    };
    return <SkillSwitch id={`skill:${skill.uid}`} name={words(skill).title} on={!skill.off} busy={changing.has(skill.uid)}
      change={on => { if (on) consent.ask(skill, () => { void change(true); }); else void change(false); }} />;
  };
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
    if (bench) consent.told(t('assetDrawer.installedEditor').replace('{name}', name), editorNotice(bench));
    else consent.told(t('assetDrawer.installedSkill').replace('{name}', name), studioHost?.useSkill ? { label: t('homePage.use'), run: () => tryIt(skill) } : undefined);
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
    const got = installedOf(skill) ? awake(skill).then(() => true, () => false) : install(skill);
    return got.then((ok) => { if (ok && skill.connector) signIn(skill.connector); });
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

  /* a page: one of OpenFilm's own plugins, or a skill asked for by uid or by the name agents know it by (the chat's) */
  const ownPage = opened?.startsWith(PLUGIN_PAGE) ? own.find((p) => p.id === opened.slice(PLUGIN_PAGE.length))
    : opened?.startsWith('openfilm/') ? own.find((p) => ownShown(p) && p.id.toLowerCase() === opened.slice('openfilm/'.length)) : undefined;
  /* (a Community entry names it in lowercase: `skill:webgrs/beat-cut` for WEBGRS/beat-cut) */
  const asked = opened && !opened.startsWith(PLUGIN_PAGE) ? skills.find((k) => k.uid === opened) ?? skills.find((k) => k.uid.toLowerCase() === opened.toLowerCase()) ?? skills.find((k) => (k.as ?? k.name) === opened) : undefined;
  /* one retired and no longer here (moved from, or never had): the one that took its place, said so */
  const instead = !asked && opened && !opened.startsWith(PLUGIN_PAGE) ? replacedWith(opened) : null;
  const page = asked ?? (instead ? skills.find((k) => k.uid === instead) : undefined);
  const copy = page && !page.connector ? ownCopyOf(page, skills, isMine) : undefined;
  const here = copy ?? page;
  /* the page opened, by its name (the Library's bar shows it after the place) */
  const openedTitle = !opened ? null : opened.startsWith(COLLECTION_PAGE) ? collections.find((c) => c.id === opened.slice(COLLECTION_PAGE.length))?.title ?? null
    : opened.startsWith(EXAMPLE_PAGE) ? examples.find((e) => e.id === opened.slice(EXAMPLE_PAGE.length))?.title ?? null
    : opened.startsWith(PACK_PAGE) ? (() => { const p = (library?.packs ?? []).find((x) => x.id === opened.slice(PACK_PAGE.length)); return p ? nameOf(p.name, lang) : null; })()
    : ownPage ? pluginWords(ownPage).title : page ? words(page).title : null;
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
  if (ownPage) {
    return <>{consent.dialog}<PluginPage plugin={ownPage} counts={pluginCounts(ownPage)} error={error} onBack={() => open(null)}
      compact={managing} onShow={showEditor(ownPage)}
      related={managing ? undefined : related(relatedFor({ plugin: ownPage }))} onTry={tryOwn(ownPage)}
      onGet={ownPage.soon ? undefined : () => turnPlugin(ownPage, true)} onRemove={isInstalled(ownPage) ? () => {
        if (isConnector(ownPage)) dropConnector(ownPage); else dropPlugin(ownPage);
        if (managing) open(null);
      } : undefined}
      {...(ownPage.mcpServers && connectorStates ? { connector: { state: isInstalled(ownPage) ? connectorStates.get(connectorIdOf(ownPage)) : undefined, onGet: () => getConnector(ownPage) } } : {})} /></>;
  }
  /* a connector from the Community or the person's own: its page as OpenFilm's own connectors' (its sign-in, its tools) */
  if (page?.connector) {
    const plugin = { ...pluginOfSkill(page), installed: installedOf(page) };
    return <>{consent.dialog}{leavingDialog}<PluginPage plugin={plugin} counts={pluginCounts(plugin)} error={error} onBack={() => open(from)}
      related={page.source === 'official' ? related(relatedFor({ skill: page })) : undefined}
      onGet={() => { void getSkillConnector(page); }}
      onRemove={installedOf(page) ? () => letGo(words(page).title, page, () => dropConnector(plugin, page)) : undefined} {...(page.source === 'official' ? {} : { leave: t('gallery.remove') })}
      {...(connectorStates ? { connector: { state: installedOf(page) ? connectorStates.get(page.connector) : undefined, onGet: () => { void getSkillConnector(page); } } } : {})} /></>;
  }
  if (page && here) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {managing ? consent.dialog : null}
        {managing && error ? <p role="alert" className="text-[13px] text-[var(--warn)]">{error}</p> : null}
        <SkillPage key={page.uid} compact={managing}
          toggle={managing && installedOf(here) && !isPlugin(here) && !here.revoked && !here.waits ? skillSwitch(here) : null} skill={page} {...(copy ? { copy } : {})} setSkills={setSkills} projectId={projectId} onBack={() => open(from)} onAuthor={(owner) => showPluginsLine(`author:${owner}`)}
          onSkill={(uid) => open(uid)} opensReplaced={page !== asked}
          {...(studioHost?.useSkill ? { onTry: tryIt } : {})}
          onShow={isPlugin(here) ? showEditor(pluginOfSkill(here)) : undefined}
          related={!managing && page.source === 'official' && !page.core ? related(relatedFor({ skill: page })) : undefined} />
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
  const fileCount = (n: number) => t(n === 1 ? 'libraryPage.inFolder_one' : 'libraryPage.inFolder_many').replace('{n}', n.toLocaleString(lang));
  const packMeta = (p: LibraryPack, n: number) => isMediaPack(p) ? fileCount(n || p.count)
    : t('communityHome.packMeta').replace('{kinds}', p.cats.map((c) => t(`assetDrawer.cat_${c}`)).join(t('assetDrawer.listSep'))).replace('{n}', String(n || p.count));
  /* a work of the person's as the Community lists it (its name in their language, its picture, its page), for 作品管理 */
  const lookOfWork = (w: Work): WorkLook => {
    const entry = w.entry?.toLowerCase() ?? null;
    if ((w.kind === 'pack' || w.kind === 'media') && entry) {
      /* a pack, by its entry, or by the first of its things (one shared as things with their pack named by the review) */
      /* the Community's id of a thing (`effect/snowfall`) is its library id's middle (`community/v1/effect/snowfall-v1-…`) */
      const sub = entry.startsWith('asset:') ? entry.slice('asset:'.length) : null;
      const thing = sub ? (library?.items ?? []).find((it) => { const id = it.id.toLowerCase(); return id === sub || id.startsWith(`community/v1/${sub}-v`) || id.startsWith(`community/v2/${sub}-v`); }) : undefined;
      const p = (library?.packs ?? []).find((x) => packEntry(x) === entry) ?? (thing ? packOf(library, thing) : undefined);
      if (p && !p.lone) {
        const held = packItems(library, p);
        const subjectKind = w.subjectKind ?? subjectOfPack([{ tags: held[0]?.tags ?? [] }]);
        const filePack = !subjectKind && isMediaPack(p);
        return {
          title: nameOf(p.name, lang), entry: packEntry(p), cover: <PackCover pack={p} first={held[0]} lang={lang} />,
          ...(subjectKind ? { subjectKind } : { meta: packMeta(p, held.length) }),
          ...(filePack && !w.mediaKinds ? { mediaKinds: [...new Set(held.flatMap(item => item.media ?? []))] } : {}),
          gets: stats[p.id]?.installs ?? null, onView: () => open(`${PACK_PAGE}${p.id}`),
        };
      }
      if (thing) return { title: nameOf(thing.name, lang), cover: <AssetCover item={thing} lang={lang} />, meta: t(`assetDrawer.cat_${thing.cat}`) };
    }
    if (w.kind === 'film' && entry) {
      const e = examples.find((x) => x.owner && exampleEntry({ id: x.id, owner: x.owner, ...(x.shared ? { shared: true as const } : {}) }) === entry);
      if (e) return { title: wordIn(e.words, 'title', lang, e.title), cover: <ExampleCover example={e} playing={false} />, meta: filmKind(e) ?? undefined, onView: () => openExample(e.id) };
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
    return { title: w.title, ...(workType(w) === 'pack' && w.items > 0 ? { meta: fileCount(w.items) } : {}),
      cover: <span className="absolute inset-0 grid place-items-center text-[var(--text-faint)]"><Boxes size={20} aria-hidden /></span> };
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
    const asOwn = ownSkills.map((k) => ({ uid: k.uid, name: k.name, title: words(k).title, tool: toolKindOfSkill(k) } as const));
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
    return <CreatorStudio section="works" profile={me.profile} title={packText('mine')} noHead={workFilterForFocus(sub) === undefined}>{body}</CreatorStudio>;
  }

  // Local publishing works before sign-in. Only the community sections below depend on the profile.
  if (line === 'studio') {
    if (studioHost?.social && (!sub || sub.startsWith('social:'))) {
      return (
        <React.Suspense fallback={<div className="grid flex-1 place-items-center" role="status" aria-label={t('gallery.loading')}><Loader2 size={20} className="animate-spin" /></div>}>
          <StudioHome profile={me.profile} projectId={projectId} sub={sub ?? ''} />
        </React.Suspense>
      );
    }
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
        <SourcesPanel />
      </PluginsPage>
    );
  }

  const step = (text: string, title: string, run: () => void, o: { busy?: boolean; disabled?: boolean } = {}) =>
    <AddButton label={`${text} ${title}`} text={text} onClick={run} busy={Boolean(o.busy)} disabled={Boolean(o.disabled)} />;
  const openBench = (plugin: Plugin, title: string, skill?: SkillEntry) => {
    const run = showEditor(plugin);
    return run ? step(t('assetDrawer.workbenchOpen'), title, () => (skill?.off ? void awake(skill).then(run, () => {}) : run())) : managing ? null : <StateMark />;
  };
  /* one of OpenFilm's own plugins' next step: Install; once here, Open (an editor), Connect (a connector) or Use (a
     connector through a company's command line) */
  const pluginAction = (p: Plugin, title: string) => (p.soon ? <SoonMark />
    : !isInstalled(p) ? step(t('gallery.install'), title, () => (p.mcpServers && connectorStates ? getConnector(p) : turnPlugin(p, true)))
    : p.mcpServers && connectorStates ? <ConnectorMark state={connectorStates.get(connectorIdOf(p))} onConnect={() => { void connectConnector(connectorIdOf(p)); }} />
    : tryOwn(p) ? step(t('homePage.use'), title, tryOwn(p)!)
    : openBench(p, title));
  const skillNext = (k: SkillEntry): { kind: 'install' | 'update' | 'use'; text: string; run: () => void; busy?: boolean; disabled?: boolean } | null => {
    const waits = { busy: installing === k.uid, disabled: installing != null };
    if (!installedOf(k)) return { kind: 'install', text: t('gallery.install'), run: () => consent.ask(k, () => { void (k.connector ? getSkillConnector(k) : install(k)); }), ...waits };
    if (k.update && !k.update.needsOpenFilm && !k.revoked) return { kind: 'update', text: t('assetDrawer.update'), run: () => updateOne(k), ...waits };
    if (k.revoked || k.waits || k.connector || isPlugin(k) || !studioHost?.useSkill) return null;
    return { kind: 'use', text: t('homePage.use'), run: () => use(k) };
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
    if (k.connector && connectorStates) return <ConnectorMark state={k.off ? undefined : connectorStates.get(k.connector)} onConnect={() => { void getSkillConnector(k); }} />;
    return isPlugin(k) ? openBench(pluginOfSkill(k), title, k) : managing ? null : <StateMark />;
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
  const kindName = (kind: FeatureKind) => (kind === 'media' ? t('communityHome.mediaKind') : t(isCodeKind(kind) ? `assetDrawer.view_${kind}` : `assetDrawer.cat_${kind}`));
  /* the kind of film an example is, in words (none: Other) */
  const exampleKind = (e: Example) => filmKind(e) ?? t('assetDrawer.examplesOther');
  /* what the assets' places do (library/CommunityAssets): save and open a pack, open a thing among others */
  const hands: AssetsHands = {
    lang, packIn, packNewer, onSave: addPack, onPack: (p) => open(`${PACK_PAGE}${p.id}`), saves: (p) => stats[p.id]?.installs ?? null,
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
    /* the films they shared as examples */
    const theirFilms = examples.filter((e) => byWho(e.owner) && matches(e.title, e.description));
    const mine = found.filter((k) => byWho(authorOf(k)));
    const assets = creatorAssets();
    const theirPacks = assets.packs.filter(p => byWho(p.by) && matches(nameOf(p.name, lang), p.by));
    const alone = assets.items.filter(item => byWho(item.by) && matches(nameOf(item.name, lang), ...(item.tags ?? [])));
    const filmWork = (e: Example): CreatorResource => ({ key: `film:${e.id}`, kind: 'films', film: e, title: wordIn(e.words, 'title', lang, e.title), meta: exampleKind(e), corner: lengthOf(e.duration), entry: e.owner ? exampleEntry({ id: e.id, owner: e.owner, ...(e.shared ? { shared: true as const } : {}) }) : null, cover: (hover) => <ExampleCover example={e} playing={hover} />, onOpen: () => open(`${EXAMPLE_PAGE}${e.id}`) });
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
    /* one's own page: what they liked, each work as the Community lists it (whoever made it),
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
    const likedWorks = worksOf(social.liked);
    return (
      <>
        {consent.dialog}
        <CreatorView key={line} name={who} resources={resources} {...(line === 'me' ? { liked: likedWorks } : {})} />
        {lightbox}
      </>
    );
  }

  // Browse editors in the Plugins column. The user's installed list alone can be reordered.
  if (toolFilter === 'community' && line === 'tools' && sub === 'editors') {
    const plugins: GroupItem[] = [
      ...ownMatched.filter(p => !isConnector(p) && !p.skill && !p.soon).map(p => {
        const { title, summary } = pluginWords(p);
        return { key: p.id, icon: <WorkbenchMark plugin={p} size={36} />, title, summary,
          onOpen: () => open(PLUGIN_PAGE + p.id), control: pluginAction(p, title) ?? <StateMark /> };
      }),
      ...offered.filter(k => isPlugin(k) && !k.connector).map(k => ({
        key: k.uid, icon: <WorkbenchMark plugin={pluginOfSkill(k)} size={36} />, title: words(k).title, summary: words(k).summary,
        onOpen: () => open(k.uid), control: skillAction(k) ?? <StateMark />,
      })),
    ];
    return <div className="library-pane-body" data-library-pane-body="">
      {consent.dialog}
      {error && <p role="alert" className="text-[13px] text-[var(--warn)]">{error}</p>}
      {plugins.length ? <GroupList items={plugins} /> : <Empty text={t('desktopNavigation.libToolsNoneHere')} />}
    </div>;
  }

  const ownPlugins = managing && sub === 'editors' ? ownMatched : ownMatched.filter(ownBench);
  /* Mine: what the person has, managed as Settings lists things. What can be updated first; their plugins in their
     order (dragged to change it: the top right's menu and its keys follow), each on its switch; their skills, each on
     its switch; what an agent brings of its own and what it connects to, folded into a line each */
  /* what the person has is the Library's: its Tools (`tools`: plugins, skills, connectors, their updates) and its packs
     (`packs`: got from the Community) */
  if (line === 'tools' || line === 'packs') {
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
    /* Filtering must leave shortcut numbers and the positions of hidden workbenches intact. */
    const benches = inPersonsOrder([
      ...(managing ? own : ownPlugins).filter((p) => isInstalled(p) && !isConnector(p)),
      ...(managing ? skills.filter((k) => !k.core && installedOf(k) && isPlugin(k) && !k.connector).sort(byOrder) : theirBenches).map(pluginOfSkill).filter(pluginHere),
    ], benchOrder);
    const matched = new Set([...ownPlugins.map((p) => p.id), ...skillOf.keys()]);
    const benchList = managing ? benches.filter((p) => matched.has(p.id) && (toolFilter === 'all' || Boolean(p.builtIn) === (toolFilter === 'builtIn'))) : benches;
    const reorder = (ids: string[]) => {
      const visible = new Set(ids);
      let next = 0;
      void setWorkbenchOrder(benches.map((p) => visible.has(p.id) ? ids[next++]! : p.id));
    };
    const skillIcon = <SkillIcon size={18} strokeWidth={1.7} aria-hidden />;
    const rowIcon = (k: SkillEntry) => !managing ? <SkillMark skill={k} size={36} />
      : isPlugin(k) ? <WorkbenchMark plugin={pluginOfSkill(k)} size={36} /> : skillIcon;
    const benchBadges = (p: Plugin) => !managing && p.beta ? <Beta>{t('assetDrawer.pluginBeta')}</Beta> : undefined;
    const connectorRows = [...ownPlugins.filter((p) => isInstalled(p) && isConnector(p)).map((p): GroupItem => {
      const { title, summary } = pluginWords(p);
      const onOpen = () => open(`${PLUGIN_PAGE}${p.id}`);
      return { key: p.id, icon: <WorkbenchMark plugin={p} size={36} />, title, summary, onOpen,
        badges: p.beta ? <Beta>{t('assetDrawer.pluginBeta')}</Beta> : undefined,
        control: mineControl({ title, onOpen, does: pluginAction(p, title), onLeave: () => dropConnector(p), leave: t('assetDrawer.connectorDisconnect') }) };
    }), ...theirConnectors.map((k): GroupItem => {
      const p = pluginOfSkill(k);
      const title = words(k).title;
      return { key: k.uid, icon: <WorkbenchMark plugin={p} size={36} />, title, summary: words(k).summary, onOpen: () => open(k.uid),
        badges: rowBadges(k),
        control: mineControl({ title, onOpen: () => open(k.uid), does: skillAction(k), onLeave: () => letGo(title, k, () => dropConnector(p, k)), leave: t(k.source === 'official' ? 'assetDrawer.connectorDisconnect' : 'gallery.remove') }) };
    })];
    /* the keys the top right's menu gives them */
    const keyed = benches.filter((p) => p.on && p.workbench);
    const benchItems = benchList.map((p): BenchTileItem => {
      const k = skillOf.get(p.id);
      const at = keyed.indexOf(p);
      const keyHint = at >= 0 && at < 9 ? `${MAC ? '⌥' : 'Alt+'}${at + 1}` : undefined;
      if (k) {
        const title = words(k).title;
        return { plugin: p, title, summary: words(k).summary, keyHint, onOpen: () => open(k.uid),
          badges: managing ? undefined : rowBadges(k),
          control: mineControl({ title, onOpen: () => open(k.uid), does: skillAction(k), onLeave: () => letGo(title, k, () => dropSkill(k)), ...(k.source === 'official' ? {} : { leave: t('gallery.remove') }) }) };
      }
      const { title, summary } = pluginWords(p);
      return { plugin: p, title, summary, keyHint, onOpen: () => open(`${PLUGIN_PAGE}${p.id}`),
        badges: benchBadges(p),
        control: mineControl({ title, onOpen: () => open(`${PLUGIN_PAGE}${p.id}`), does: pluginAction(p, title), onLeave: () => dropPlugin(p) }) };
    });
    const connectors = agents.mcp.map((g) => ({ ...g, servers: g.servers.filter((k) => matches(k.name, k.detail)) })).filter((g) => g.servers.length);
    const mineSkills = inOrder(listed.filter(k => !isPlugin(k) && (!managing || (
      toolFilter !== 'builtIn' && !Object.values(SKILL_OF).includes(k.uid) &&
      includesState(!k.off && !k.revoked && !k.waits)
    ))), categoryOfSkill);
    const ownSkills = managing ? [] : ownMatched.filter((p) => !ownBench(p) && !p.soon && isInstalled(p));
    const shownTools = new Set(sort === 'editors' ? benchList.map((p) => p.id) : mineSkills.map((k) => k.uid));
    const updates = listed.filter((k) => ((k.update && !k.revoked) || k.replacedBy)
      && (sort === 'editors' ? isPlugin(k) : sort === 'skills' ? !isPlugin(k) : !sort)
      && (!managing || shownTools.has(k.uid)));
    const skillRows: GroupItem[] = [
      ...ownSkills.map((p): GroupItem => {
        const { title, summary } = pluginWords(p);
        return { key: p.id, icon: <WorkbenchMark plugin={p} size={36} />, title, summary, onOpen: () => open(`${PLUGIN_PAGE}${p.id}`),
          badges: benchBadges(p),
          control: mineControl({ title, onOpen: () => open(`${PLUGIN_PAGE}${p.id}`), does: pluginAction(p, title), onLeave: () => dropPlugin(p) }) };
      }),
      ...mineSkills.map((k): GroupItem => ({
        key: k.uid, icon: rowIcon(k), title: words(k).title, dim: managing && !!k.off, onOpen: () => open(k.uid),
        summary: k.revoked ? t('gallery.revokedNote').replace('{reason}', t(`gallery.revoked_${k.revoked.reason}`)) : k.waits ? t('assetDrawer.waitsNote') : words(k).summary,
        badges: managing ? undefined : rowBadges(k),
        control: k.revoked ? <span className="text-[13px] font-medium text-[var(--err)]">{t('gallery.revokedShort')}</span>
          : k.waits ? <AddButton label={t('assetDrawer.reviewAndAllow')} text={t('assetDrawer.reviewAndAllow')} onClick={() => open(k.uid)} />
          : mineControl({ title: words(k).title, onOpen: () => open(k.uid), does: managing ? skillSwitch(k) : skillAction(k), onLeave: k.core ? undefined : () => letGo(words(k).title, k, () => dropSkill(k)), ...(k.source === 'official' ? {} : { leave: t('gallery.remove') }) }),
      })),
      ...builtIns,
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
    const selfFresh = selfUpdates.filter((u) => u.at > selfSeen && (!managing || shownTools.has(u.uid)));
    /* a connector of the person's own, added by its address: in the app, among their tools */
    const canAddConnector = tools && Boolean(studioHost?.connectors?.add);
    const narrowed = q || (managing && toolFilter !== 'all');
    const nothing = line === 'packs' ? !packRows.length
      : !(showEditors && benchItems.length) && !(showConnectors && (connectorRows.length || connectors.length || canAddConnector))
        && !(showSkills && (skillRows.length || agentsOwn.length));
    const count = t('assetDrawer.mineCount').replace('{plugins}', String(benchItems.length + connectorRows.length)).replace('{skills}', String(skillRows.length));
    return (
      <PluginsPage key={`${line}:${sort ?? ''}`} bare={bare} title={line === 'tools' ? t(sort === 'editors' ? 'desktopNavigation.libEditors' : sort === 'connectors' ? 'desktopNavigation.libConnectors'
          : sort === 'skills' ? 'desktopNavigation.libSkills' : 'desktopNavigation.libTools')
        : t('desktopNavigation.libPacks')} note={nothing || !tools || sort ? undefined : count}>
        {consent.dialog}{leavingDialog}
        {error && <p role="alert" className="mb-4 text-[13.5px] text-[var(--warn)]">{error}</p>}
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
                  key: `replace:${k.uid}`, icon: rowIcon(k), title: words(k).title, onOpen: () => open(k.uid),
                  summary: t('gallery.replacedRow').replace('{name}', next ? words(next).title : to.uid).replace('{version}', to.version),
                  control: to.needsOpenFilm && !to.installed ? <span className="text-[12.5px] text-[var(--text-faint)]">{t('gallery.verNeeds').replace('{version}', to.needsOpenFilm)}</span>
                    : <AddButton label={t('gallery.replace')} text={t('gallery.replace')} busy={installing === k.uid} onClick={() => replaceOne(k)} />,
                };
              }
              return {
                key: `update:${k.uid}`, icon: rowIcon(k), title: words(k).title, onOpen: () => open(k.uid),
                summary: k.update!.notes ? t('gallery.verNotes').replace('{version}', k.update!.version).replace('{notes}', k.update!.notes) : t('gallery.updateOut').replace('{version}', k.update!.version),
                control: k.update!.needsOpenFilm ? <span className="text-[12.5px] text-[var(--text-faint)]">{t('gallery.verNeeds').replace('{version}', k.update!.needsOpenFilm)}</span> : <AddButton label={t('assetDrawer.update')} text={t('assetDrawer.update')} busy={installing === k.uid}
                  onClick={() => updateOne(k)} />,
              };
            })} />
          </Shelf>
        ) : null}
        {showEditors && benchItems.length ? (
          group(t('assetDrawer.tab_plugins'), undefined, <>
            <BenchGrid items={benchItems} onOrder={reorder} />
          </>)
        ) : null}
        {showConnectors && (connectorRows.length || connectors.length || canAddConnector) ? (
          group(t('assetDrawer.connectors'), undefined, <>
            {connectorRows.length ? <GroupList items={connectorRows} /> : null}
            {canAddConnector ? (
              <button type="button" onClick={() => setAddingConnector(true)} data-add-connector-open=""
                className="mt-1 inline-flex h-9 items-center gap-2 rounded-[8px] px-2 text-[13.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                <Plus size={15} strokeWidth={1.8} aria-hidden />{t('assetDrawer.connectorAdd')}
              </button>
            ) : null}
            <AddConnectorDialog open={addingConnector} onClose={() => setAddingConnector(false)} onAdded={() => { forgetSeenSkills(); void sourcesApi.skills(projectId).then(setSkills); }} />
            {connectors.map((g) => (
              <FoldedGroup key={`mcp:${g.id}`} icon={CONNECTOR_ICON} title={t('assetDrawer.agentConnectorsTitle').replace('{name}', g.name)}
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
        {showSkills && (skillRows.length || agentsOwn.length) ? (
          group(t('assetDrawer.tab_skills'), undefined, <>
            {skillRows.length ? <GroupList items={skillRows} /> : null}
            {agentsOwn.map((g) => (
              <FoldedGroup key={`skills:${g.id}`} icon={SkillIcon} title={t('assetDrawer.agentSkillsTitle').replace('{name}', g.name)}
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
        {nothing ? (line === 'packs' ? <Empty text={t('desktopNavigation.libPacksNone')} action={{ label: t('assetDrawer.getMore'), run: () => browseMaterials() }} />
          : <Empty text={t(narrowed ? 'desktopNavigation.libToolsNoneHere' : sort === 'connectors' ? 'libraryPage.noConnectors' : sort === 'skills' ? 'libraryPage.noSkills' : 'assetDrawer.mineNone')}
            action={narrowed ? undefined : { label: t(sort === 'connectors' ? 'libraryPage.fromCommunity' : sort === 'skills' ? 'libraryPage.othersSkills' : 'assetDrawer.tab_plugins'),
              run: () => sort === 'editors' ? browsePlugins() : browseTools(sort === 'connectors' ? 'connectors' : 'skills') }} />) : null}
      </PluginsPage>
    );
  }

  /* Each result type shows its full set of matches in the same place under the search tabs. */
  if (q && searchResults) {
    const result = searchResults.term === query.trim() ? searchResults.matches : null;
    const films = searchHits(result?.films ?? [], examples, filmKey);
    const posts = searchHits(result?.posts ?? [], articles ?? [], articleEntry);
    const openPost = (a: CommunityTutorial) => { onQuery?.(''); openTutorial(a.owner, a.name); };
    const people = result?.creators ?? [];
    const filmTile = (e: Example) => <ExampleTile key={e.id} example={e} kind={exampleKind(e)} />;
    /* the collections whose title, words or maker hold what was searched for */
    const collectionsFound = collections.filter((c) => [c.title, c.description, c.owner].some((x) => x.toLowerCase().includes(q)));
    const person = (m: SearchCreator) => <CreatorCard key={m.name} name={m.name} identity={m} onOpen={() => { onQuery?.(''); showPluginsLine(`author:${m.name}`); }} />;
    const sections: { key: SearchKind; label: string; count: number; render: () => React.ReactNode }[] = [
      { key: 'films', label: t('communityHome.films'), count: films.length, render: () => <div className={home.gridFilms}>{films.map(filmTile)}</div> },
      { key: 'collections', label: t('collection.many'), count: collectionsFound.length, render: () => <CollectionGrid collections={collectionsFound} /> },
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
              <BrowseTabs label={t('communityHome.searchCrumb')} choices={groups} value={selected.key}
                onChange={kind => setSearchTab({ query: q, kind })} panel={searchPanel} />
              <div id={searchPanel} role="tabpanel" aria-label={selected.label} tabIndex={0} className={home.searchPanel}>
                {selected.render()}
              </div>
            </> : <Empty text={t('communityHome.searchNone').replace('{q}', query.trim())} action={onQuery ? { label: t('communityHome.searchClear'), run: () => onQuery('') } : undefined} />}
          {result ? <p className={home.searchElsewhere}>{t('communityHome.toolsElsewhere')}<button type="button" onClick={() => { closePlugins(); sideHistory.open({ page: 'library', place: 'skill', at: '' }); }} data-search-library=""><SkillIcon size={15} aria-hidden />{t('libraryKinds.skill')}</button></p> : null}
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
    return edited ? <FilmEditPage key={line} owner={edited.owner} name={edited.name} /> : <FilmPublishPage key={line} projectId={line.slice('film-publish:'.length)} entry={sub?.startsWith(ENTRY_TAG) ? sub.slice(ENTRY_TAG.length) : null} />;
  }
  if (line.startsWith('pack-publish:')) { const paths = packPublishPaths(line); return paths ? <PackPublishPage key={line + (sub ?? '')} paths={paths} sub={sub ?? null} /> : null; }
  /* a plugin or a skill published: which one first (`code-publish:plugin`, `code-publish:skill`), then its page (its uid) */
  if (line.startsWith('code-publish:')) {
    const what = line.slice('code-publish:'.length);
    return what.includes('/') ? <CodePublishPage key={line} uid={what} /> : <CodeSourcePage key={line} kind={what === 'skill' ? 'skill' : 'plugin'} />;
  }
  if (line === 'benchmark') return <BenchmarkPage />;
  if (line === 'activities') return <ActivitiesPage />;
  if (line.startsWith('activity:' + festivalPrefix)) {
    const id = line.slice('activity:'.length + festivalPrefix.length);
    if (!listedOffer(id, festival)) return <ActivitiesPage />;
    if (getEvent(id)) return <FestivalDetail key={id} id={id} />;
  }
  if (line.startsWith('activity:')) return <ActivityPage key={line} id={line.slice('activity:'.length)} />;
  /* everyone who shared something, each with the sorts of work they made and some of their works, counted as creatorsOf
     counts them */
  const makersHere = (): MakerShown[] => {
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
    for (const e of examples) add(e.owner, 'films', { key: `film:${e.id}`, title: wordIn(e.words, 'title', lang, e.title), meta: exampleKind(e), corner: lengthOf(e.duration),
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
    return [...byMaker].map(([name, m]) => ({
      name, count: m.works.length,
      kinds: [...m.kinds].map(([kind, n]) => ({ kind, n })).sort((a, b) => b.n - a.n),
      works: [...m.works].sort((a, b) => a.rank - b.rank),
    })).sort((a, b) => b.count - a.count);
  };
  /* the creators' store (library/CommunityStores CreatorsFront); Admin's maker (the home's first, else Featured's) large */
  if (line === 'creators') {
    const makers = makersHere();
    const spotName = (featured?.homeItems?.creators?.[0] ?? featured?.makers?.[0])?.toLowerCase();
    return (
      <>
        <CreatorsFront title={t('communityHome.creators')} note={t('communityHome.creatorsNote')} makers={makers} spot={makers.find((m) => m.name === spotName) ?? null}
          search={storeQuery} searchLabel={storeSearch?.placeholder ?? t('stores.searchCreators')}
          field={<StoreSearch asked={storeQuery} onAsk={setStoreQuery} placeholder={storeSearch?.placeholder ?? t('stores.searchCreators')} kind="creators" />}
          kindName={(k) => t(`communityHome.creatorKind_${k}`)} say={(text) => savedNote.show(text)} onMaker={(name) => showPluginsLine(`author:${name}`)}
          make={{ title: t('stores.makeWorks'), text: t('stores.makeWorksNote'), docs: { label: t('stores.guide'), run: () => showPluginsLine('studio', 'guide') },
            publish: { label: t('communityHome.publish'), run: () => showPluginsLine('publish') } }} />
        {lightbox}
      </>
    );
  }

  return <ExamplesStore examples={filmCatalog} query={q} projectId={projectId} />;
}

/** The Films place (library/FilmsPage): the week's most liked, then the latest films. */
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
export type SearchKind = 'films' | 'collections' | 'posts' | 'creators';

/** Examples side by side, as wide as the window allows. */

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
 * what to do (Install; once here Open or Use, and taking it out in its More); then what it does, how to use it and what
 * it brings, its facts at the side.
 */
function PluginPage({ plugin, counts, error, onBack, onGet, onRemove, leave, onShow, onTry, related, connector, compact = false }: {
  compact?: boolean;
  plugin: Plugin; counts: { likes: number | null; installs: number | null }; error: string | null; onBack: () => void;
  /** related plugins, at its side's end */
  related?: React.ReactNode;
  /** Open: its workbench shown in the project (none: no project here) */
  onShow?: (() => void) | undefined;
  /** Use, of a connector through a company's command line: a conversation with its skill named (none: no chat here) */
  onTry?: (() => void) | undefined;
  /** a connector in the app: its sign-in's state, and Get (connecting follows) */
  connector?: { state: HostConnector | undefined; onGet: () => void } | undefined;
  /** installed (none: not made yet) */
  onGet?: (() => void) | undefined;
  /** taken out: in the store again (none: not here) */
  onRemove?: (() => void) | undefined;
  /** its word, where it goes to the trash instead */
  leave?: string | undefined;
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
  /* a request of its can be put in the chat, once the agent is given it (one that works by its skill: once it is here) */
  const sayable = !plugin.commandLine || got;
  /* what to do: Install when it is not here; once here, Open or Use; a connector, its own (connect, sign in) */
  const main = plugin.soon ? <SoonMark /> : !onGet ? null : connector
    ? <ConnectorActions plugin={plugin} title={title} state={connector.state} got={got} onGet={connector.onGet} onLeave={onRemove} leave={leave} />
    : !got ? <WorkButton onClick={onGet}>{t('gallery.install')}</WorkButton>
    : onShow ? <WorkButton onClick={onShow}>{t('assetDrawer.workbenchOpen')}</WorkButton>
    : onTry ? <WorkButton onClick={onTry}><MessageSquarePlus size={15} strokeWidth={1.9} aria-hidden />{t('homePage.use')}</WorkButton>
    : null;
  /* taking it out is in its More */
  const more: ContextMenuEntry[] = connector || !got || !onRemove ? [] : [
    { id: 'remove', label: leave ?? t(connects ? 'assetDrawer.connectorDisconnect' : 'assetDrawer.manageRemove'), icon: <Trash2 size={15} />, danger: true, onSelect: onRemove },
  ];
  const status = plugin.soon ? t('assetDrawer.pluginSoonNote') : !got ? t('work.comesWith') : t('assetDrawer.stateInstalled');
  const highlights = compact ? [] : plugin.showcase?.highlights?.[lang] ?? plugin.showcase?.highlights?.en ?? [];
  const video = plugin.showcase?.video;
  const pictures = plugin.showcase?.pictures ?? [];
  const sorted = sortDetails(details);
  const steps = [...(how && !plugin.soon ? [t(how)] : []), ...sorted.how];
  const examples = plugin.examples?.[lang] ?? plugin.examples?.en ?? [];
  /* what its words say of working with the agent is said by the conversation below, when it has one */
  const about = examples.length ? sorted.about.filter((line) => !/智能体|agent|エージェント|에이전트|agente/i.test(line.lead ?? '')) : sorted.about;
  const keys = (plugin.showcase?.keys ?? []).flatMap((k) => {
    if (typeof k !== 'string') return [{ keys: k.keys, label: inLanguage(k.label, lang) ?? '' }];
    /* an action, its keys as the person set them; one of a plugin that is not here, as its manifest declares them */
    const own = plugin.shortcuts?.actions?.find((a) => a.id === k);
    const hint = keyHint(k) ?? (own?.keys?.[0] ? comboText(own.keys[0], MAC) : undefined);
    const label = actionName(k) ?? inLanguage(own?.title, lang);
    return hint && label ? [{ keys: [hint], label }] : [];
  }).filter((k) => k.label);
  const profile = plugin.profile;
  const audience = inLanguage(profile?.audience, lang);
  /* one OpenFilm comes with, or one of its own the Community lists (the browser, got from its page), is @openfilm's entry
     in the Community (skill:openfilm/<id>): liked, saved and talked about there */
  const entry = !compact && (plugin.builtIn || counts.likes !== null) ? skillEntry(plugin.skill ?? `openfilm/${plugin.id}`) : null;
  const social = useSocial();
  const [tab, setTab] = React.useState<'about' | 'comments'>('about');
  React.useEffect(() => { setTab('about'); }, [plugin.id]);
  return (
    <WorkPage data={{ 'data-plugin-page': plugin.id, ...(compact ? { 'data-installed-detail': '' } : {}) }} scrollKey={plugin.id} {...(compact || inPage ? {} : { onBack })}
      head={{
        name: title,
        mark: <WorkbenchMark plugin={plugin} size={compact ? 48 : 64} />,
        title,
        badges: !compact && (plugin.builtIn || plugin.beta) ? <>{plugin.builtIn ? <Beta>{t('assetDrawer.factBuiltIn')}</Beta> : null}{plugin.beta ? <Beta>{t('assetDrawer.pluginBeta')}</Beta> : null}</> : null,
        facts: compact ? [] : [
          { key: 'kind', icon: connects ? CONNECTOR_ICON : PLUGIN_ICON, text: kind },
          { key: 'free', text: t('work.free') },
          !plugin.soon && counts.likes ? { key: 'likes', text: <WorkCount kind="likes" value={counts.likes} /> } : null,
          !plugin.soon && counts.installs ? { key: 'users', text: <WorkCount kind="installs" value={counts.installs} /> } : null,
        ],
        /* a connector is OpenFilm's as a provider is, of no account in the Community: no maker, as a provider's page */
        ...(compact || connects ? {} : { maker: <WorkMaker name="openfilm" mark={<MakerMark name="openfilm" size={24} />} onOpen={() => showPluginsLine('author:openfilm')} /> }),
        actions: <>{main}{entry ? <WorkSocial entry={entry} /> : null}<WorkMore items={more} /></>,
        status: compact ? null : status,
        notice: error ? <p role="alert" className="text-[13.5px] text-[var(--warn)]">{error}</p> : undefined,
      }}
      /* its recording at work and its pictures of it at work (its interface), else its mark large with its highlights */
      media={compact ? null : video || pictures.length
        ? <MediaGallery items={[
          ...(video ? [{ key: 'video', kind: 'video' as const, src: pluginFileUrl(plugin.id, video.src), ...(video.poster ? { poster: pluginFileUrl(plugin.id, video.poster) } : {}) }] : []),
          ...pictures.map((file) => ({ key: `picture:${file}`, kind: 'image' as const, src: pluginFileUrl(plugin.id, file) })),
        ]} />
        : <MediaStage><PluginPoster mark={<WorkbenchMark plugin={plugin} size={128} />} glow={<WorkbenchMark plugin={plugin} size={128} />} points={highlights.map((h) => h.title)} /></MediaStage>}
      bar={!compact && main && !connector ? <>{main}{entry ? <WorkSocial entry={entry} /> : null}</> : undefined}
      tabs={entry ? <WorkTabs tabs={[{ id: 'about' as const, label: t('work.aboutTab') }, { id: 'comments' as const, label: t('social.comments'), count: social.counts[entry]?.comments ?? null }]} at={tab} onAt={setTab} /> : undefined}
      side={compact ? null :
        <>
          <SideBlock title={t('work.details')} data="details">
            <SideRows rows={[
              /* one on this computer (a program, as Blender's) works with the person's own app, not a service far off */
              { key: 'kind', icon: connects ? CONNECTOR_ICON : PLUGIN_ICON, text: kind, note: t(!connects ? 'work.editorNote' : onThisComputer ? 'work.connectorLocalNote' : 'work.connectorNote') },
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
          {compact && needs ? <DocSection title={t('gallery.needs')}><p className="text-[13px] text-[var(--text-muted)]">{needs}</p></DocSection> : null}
          {summary ? <p className={compact ? "mb-4 text-[13px] text-[var(--text-muted)]" : "mb-8 text-[16px] leading-[1.7] text-[var(--text)]"}>{summary}</p> : null}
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

/** Nothing to list: a word under the title, and where to go instead. */
function Empty({ text, action }: { text: string; action?: { label: string; run: () => void } | undefined }) {
  return (
    <div className="mb-10 flex flex-col items-center gap-4 rounded-[14px] border border-dashed border-[var(--border-strong)] px-6 py-12 text-center" data-store-empty="">
      <p className="max-w-[420px] text-[14px] leading-[21px] text-[var(--text-muted)]">{text}</p>
      {action ? <SettingsButton onClick={action.run}>{action.label}</SettingsButton> : null}
    </div>
  );
}

/** Tools supplies its own heading and scroll area. Standalone lists use the Community layout. */
function PluginsPage({ title, note, bare, noHead, children }: {
  title: string; note?: string | undefined; bare?: boolean; noHead?: boolean; children: React.ReactNode;
}) {
  if (bare) return <div className="library-pane-body" data-library-pane-body="">{children}</div>;
  return (
    <div className={home.page} data-community-scroll="">
      <div className={home.column}>
        {noHead ? <div className="h-8" /> : <CommunityPageHead title={title} note={note} />}
        {children}
      </div>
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

/** the last of what updated by itself the person has seen (its `at`): newer ones said in the Library's 插件和技能 */
const SELF_SEEN_KEY = 'openfilm.library.self-updates-seen';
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
  return () => { closePlugins(); sideHistory.open({ page: 'library', place: `cat:${cat}:${pack.group}`, at: '' }); };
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
    : seeInLibrary ? <WorkButton onClick={seeInLibrary}><LibraryIcon size={15} />{t('desktopNavigation.libSeeInLibrary')}</WorkButton> : null;
  const menu: ContextMenuEntry[] = [
    ...(here && (newer || onUse) && seeInLibrary ? [{ id: 'library', label: t('desktopNavigation.libSeeInLibrary'), icon: <LibraryIcon size={15} />, onSelect: seeInLibrary }] : []),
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
      bar={<>{main}{entry ? <WorkSocial entry={entry} /> : null}</>}
      tabs={<div ref={tabsAt}><WorkTabs tabs={[{ id: 'items' as const, label: t('assetDrawer.packTabItems'), count: items.length }, ...(entry ? [{ id: 'comments' as const, label: t('social.comments'), count: social.counts[entry]?.comments ?? null }] : [])]} at={tab} onAt={setTab} /></div>}
      side={
        <>
          <SideBlock title={t('work.details')} data="details">
            <SideRows rows={[
              { key: 'kind', icon: Boxes, text: kinds, note: t('assetDrawer.countItems').replace('{n}', items.length.toLocaleString()) },
              pack.version ? { key: 'version', icon: Tag, text: `${t('work.version')} ${pack.version}` } : null,
              { key: 'license', icon: Scale, ...assetLicense(pack.license, t) },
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
function SourcesPanel() {
  const t = useT();
  const [sources, setSources] = React.useState<string[] | null>(null);
  const [draft, setDraft] = React.useState('');
  const [asking, setAsking] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => { void sourcesApi.communitySources().then(setSources, () => setSources([])); }, []);
  const save = (next: string[]) => {
    setError(null);
    void sourcesApi.setCommunitySources(next).then((kept) => { setSources(kept); setDraft(''); void sourcesApi.readDiscover().catch(e => setError(e instanceof Error ? e.message : t('assetDrawer.discoverNever'))); }, (e) => setError(e instanceof Error ? e.message : String(e)));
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

/**
 * The Community's search as it is typed (components/PluginsWindow draws it under the field): a few films,
 * posts and people that match, each opened from here (library/CommunitySearchMenu). What it reads is what the Community's pages read, shown at once from what was read last.
 * `only`: a store's own search (library/StoreSearch), its kind alone and more of it.
 */
export function QuickSearch({ anchor, results, onSeeAll, onClose, only }: {
  anchor: () => HTMLElement | null; results: CommunitySearchState; onSeeAll: () => void; onClose: (picked: boolean) => void;
  only?: QuickKind | undefined;
}) {
  const most = only ? 6 : 3;
  const { articles } = useArticles();
  const t = useT();
  const lang = useLanguage();
  const [examples, setExamples] = React.useState<Example[]>(() => seenExamples() ?? []);
  const indexEra = useCommunityIndexEra();
  React.useEffect(() => {
    let live = true;
    void sourcesApi.examples().then(list => { if (live) setExamples(list); });
    return () => { live = false; };
  }, [indexEra]);
  const matches = results.matches;
  const films = searchHits(matches?.films ?? [], examples, filmKey).slice(0, most);
  const by = (name?: string | null) => <SearchCredit name={name ?? 'openfilm'} />;
  const posts = searchHits(matches?.posts ?? [], articles ?? [], articleEntry).slice(0, most);
  const groups = [
    { key: 'films', title: t('communityHome.films'), rows: films.map(e => ({ key: e.id, shape: 'wide' as const,
      title: wordIn(e.words, 'title', lang, e.title), by: by(e.owner),
      picture: e.poster ? <img src={e.poster} alt="" draggable={false} /> : <Clapperboard size={18} strokeWidth={1.6} />, onOpen: () => openExample(e.id) })) },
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
export type QuickKind = 'films' | 'creators';

function SearchCredit({ name }: { name: string }) {
  const profile = usePublicMaker(name);
  return <>{profile?.displayName || makerName(name)}</>;
}

function filmKey(film: Example): string {
  return exampleEntry({ ...film, owner: film.owner ?? '' });
}
