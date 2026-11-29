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
import { ArrowUpRight, BadgeCheck, Blocks, BookOpenText, Boxes, Check, Clapperboard, Download, Flag, Gauge, Globe, Heart, Layers, Loader2, Plug, Power, Puzzle, RefreshCw, Scale, Search, ShieldCheck, Sparkles, Tag, Trash2, type LucideIcon, Unplug, Upload, UserRound, UsersRound } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost, type HostAgentId, type HostConnector } from '@/lib/host';
import { sideHistory } from '@/lib/side-history';
import { inPersonsOrder, isInstalled, removePlugin, setPluginOn, setWorkbenchOrder, useLibraries, usePlugins, useWorkbenchOrder, type Plugin } from '@/lib/plugins';
import { MAC, useActionName, useKeyHint } from '@/lib/keymap-store';
import { comboText } from '@/lib/keymap';
import { closePlugins, EXAMPLE_PAGE, openExample, openPlugins, openTutorial, showPluginsLine, showPluginsPage, type PluginsLine } from '@/lib/plugins-window';
import { CommunitySearchMenu } from './CommunitySearchMenu';
import { ExamplePage } from './ExamplePage';
import { isPlugin, pluginOfSkill } from '@/lib/project-plugins';
import { communityOf, forgetSeenSkills, makerOf, ownerOf, seenCatalog, seenExamples, seenFeatured, seenSkills, sourcesApi, SourceError, watchSkills, type Example, type PublishCheck, type SelfUpdate, type SkillEntry } from '@/lib/project-sources';
import { makersShown, shelvesShown, type Featured, type ShelfThing } from '@/lib/community-featured';
import { ConfirmDialog } from '../ConfirmDialog';
import { Publisher } from '../ExamplesGallery';
import type { ContextMenuEntry } from '../ContextMenu';
import {
  byOrder, TrustMark, hostOf, useScriptsConsent, inLanguage, SkillMark, SkillPage, useSkillWords,
} from '../SkillPage';
import { CATEGORIES, categoryOfSkill, type Category } from '@/lib/plugin-profile';
import { Meter } from './PluginProfile';
import { GhostPacks, GhostThings, SoonPill } from './StorePlaceholders';
import { StoreAudio } from './StoreAudio';
import { KindTile } from './StoreKinds';
import { DocAgent, DocHighlights, DocKeys, DocLines, DocOff, DocSection, DocSteps, sortDetails } from './DocSections';
import { SettingsButton, SettingsGroup, SettingsSwitch } from '../settings/ui';
import { LARGE_DIALOG_COLUMN as PAGE_INSET } from '../dialog-chrome';
import { useInSidePage } from '../SidePage';
import { CommunityPageHead } from '../CommunityFrame';
import { CommunityHome, CreatorCard, CreatorPage, MakerMark, CreatorsPage, ProfileStart, Shelf as HomeShelf, TutorialsPage, type CreatorResource } from './CommunityHome';
import { CreatorStudio, StudioComments, StudioFollowers, StudioOverview } from './CreatorStudio';
import { AssetDetail } from './AssetDetail';
import { dropCached } from '@/lib/community-cache';
import { BenchmarkPage } from './ModelBenchmark';
import { ASSET_KINDS, COMMUNITY_ICON, KindIcon, isCodeKind, type FeatureKind } from '../feature-kinds';
import { byOpenFilm, libraryUrl, makerName, nameOf, packItems, packOf, setAdded, useLibraryAdded, useLibraryIndex, type LibraryItem, type LibraryPack } from '@/lib/library';

export { PLUGIN_ICONS } from '../WorkbenchMark';
import { WorkbenchMark } from '../WorkbenchMark';
import { foldGroups, isInstalled as serviceInstalled, membersOf, providerOrder, type OwnProvider } from '@/lib/providers';
import { SERVICE_PAGE, ServicePage } from './ServicePage';
import { BrandIcon, makerMarkOf } from './BrandIcon';

/** A company's site from one of its pages' addresses: its name and where it is (platform.openai.com: openai.com). */
const siteOf = (url: string | undefined): string | null => {
  if (!url) return null;
  try {
    const labels = new URL(url).hostname.replace(/^www\./, '').split('.');
    const two = labels.slice(-2).join('.');
    return /^(com|co|net|org)\.[a-z]{2}$/.test(two) ? labels.slice(-3).join('.') : two;
  } catch { return null; }
};
import { LocalModelPage, MODEL_PAGE } from './LocalModelPage';
import { sizeText, useLocalModels, type LocalModel } from '@/lib/local-models';
import { AppIcon } from '../AppIcon';
import { ConnectorActions, ConnectorBody, ConnectorMark, connectConnector, useConnectorStates } from './ConnectorPanel';
import { CallOut, COVER_GRID, ManageButton, Pager, StateMark, STORE_GRID, StoreCardSkeleton, StoreChips, StoreCard, StoreSection, WorkTabs } from './Store';
import detail from './DetailPage.module.css';
import { GUIDE_KINDS, PublishGuide, type GuideKind } from './PublishGuide';
import { ReportDialog } from './ReportDialog';
import { AuthorHead, CodeShareFlow, TutorialShareFlow } from './CommunityShare';
import { MyWorksPage, type WorkLook } from './MyWorks';
import { CodeWindow, PublishWindow } from './PublishFlows';
import { askShareFilm, shareApi, useAskedShare, type CommunityProfile, type CommunityProfileWords, type Work } from '@/lib/community-share';
import { articleEntry, articleTitle, tutorialsApi, useArticles, type CommunityTutorial } from '@/lib/community-tutorials';
import { ArticleWritePage } from './ArticleWritePage';
import { PublishStart } from './PublishStart';
import { useOpenFilmAccount, useProviders } from '@/lib/providers';
import { profilesSeen, useMyName } from '@/lib/community-profiles';
import { recheckCommunityService, useCommunityService } from '@/lib/community-service';
import { exampleEntry, packEntry, skillEntry, useSocial } from '@/lib/community-social';
import { compactCount, MakerPicture, MediaGallery, MediaStage, PackMosaic, PluginPoster, QuietLink, ShareRow, SideBlock, SideRows, WorkButton, WorkMaker, WorkMore, WorkPage, WorkSocial } from './WorkPage';
import { workUrl } from '@/lib/work-links';
import { CommentsSection, SaidIn } from './CommunitySocial';
import { wordIn } from '@/lib/community-words';
import { AddButton, ASSET_GRID, AssetCover, KindCover, AssetTile, Badge, BenchGrid, GroupList, FoldedGroup, InMark, PackTile, packGrid, Shelf, shapeOf, type BenchTileItem, type GroupItem } from './CommunityViews';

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
/* Discover could not be read when last asked, while Studio is open */
let discoverFailed: 'failed' | 'partial' | null = null;
let discoverRequest = 0;

/** One of an agent's own skills, and whether OpenFilm lets it in. */
type AgentSkill = { name: string; description: string; allowed: boolean };
type AgentGroup = { id: HostAgentId; name: string; skills: AgentSkill[] };
/** An agent's connectors (its own MCP servers): `filtered` false, it cannot be told, and has them all. */
type McpGroup = { id: HostAgentId; name: string; filtered: boolean; servers: Array<{ name: string; detail: string; allowed: boolean }> };

export function PluginsPane({ line, sub = null, query, onQuery, projectId, opened, onOpen, onWorkbenchOn, bare = false, state = 'all', onPageTitle, onWorkTitle }: {
  line: PluginsLine;
  /** the place's sub-level asked for (a kind of plugin, a category of skill), from the desktop page's chip menus */
  sub?: string | null;
  query: string;
  /** the search changed from the page (cleared from its results) */
  onQuery?: (value: string) => void;
  projectId: string | null;
  /** the page shown (a skill's uid or the name agents know it by; `plugin:<id>` one of OpenFilm's own plugins), none: the list */
  opened: string | null;
  onOpen: (key: string | null) => void;
  /** a plugin with a workbench was turned on here */
  onWorkbenchOn?: (plugin: Plugin) => void;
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
  /* what the person bookmarked in the Community (its 已收藏) */
  const social = useSocial();
  /* the Community's articles, for a maker's page (their articles, after their films) */
  const { articles } = useArticles();
  /* library files a menu asked to share (Publish shows them being shared), and how many shares ended here (the list of
     submissions is read again after each) */
  const [sharing, endSharing] = useAskedShare();
  /* one of the person's own plugins or skills being published (its uid), or one from GitHub */
  const [codeShare, setCodeShare] = React.useState<string | null>(null);
  const [shared, setShared] = React.useState(0);
  /* the connectors' sign-ins (the desktop app's; none in a browser) */
  const connectorStates = useConnectorStates();
  const [skills, setSkills] = React.useState<SkillEntry[]>(() => seenSkills(projectId) ?? []);
  React.useEffect(() => {
    let live = true;
    void sourcesApi.skills(projectId).then((list) => { if (live) setSkills(list); }, () => {});
    const stop = watchSkills(projectId, (list) => { if (live) setSkills(list); });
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
    if (!line.startsWith('kind:')) return;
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
  const [examples, setExamples] = React.useState<Example[]>(() => seenExamples() ?? []);
  React.useEffect(() => {
    if (line !== 'featured' && line !== 'creators' && line !== 'me' && !line.startsWith('author:')) return undefined;
    let live = true;
    void sourcesApi.examples().then((list) => { if (live) setExamples(list); });
    if (line === 'featured') void sourcesApi.featured().then((read) => { if (live) setFeatured(read); });
    return () => { live = false; };
  }, [line]);

  const agents = useAgentExtras(line === 'plugins' || line === 'skills');
  /* one's own profile, for the account menu's way to it (`me`) */
  const providers = useProviders();
  /* the person's own Community page: theirs to show, and the creator studio's (who they are at its side, their followers) */
  const me = useOwnProfile(line === 'me' || line === 'studio' || line === 'publish');
  /* the person's @name: their own works' pages are theirs to manage, not to get */
  const myName = useMyName();
  /* how many use each community item (anonymous counts; none when unknown) */
  const [stats, setStats] = React.useState<Record<string, { installs: number }>>({});
  React.useEffect(() => { let live = true; void sourcesApi.communityStats().then((r) => { if (live) setStats(r); }); return () => { live = false; }; }, []);
  const library = useLibraryIndex();
  /* the community's packs and things added to the library; OpenFilm's own are in it unless taken out of the drawer */
  const added = useLibraryAdded();
  const packIn = (p: LibraryPack) => added.includes(p.id);
  /* a pack got: in the library under 社区, media too (kept in 我的 as well only when the person says so, from the drawer) */
  const addPack = (p: LibraryPack) => {
    setAdded(p.id, true); seePackVersion(p);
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
  /* the kind of plugin, the category of skill picked on their pages (none: all) */
  /* the services the person has (the Services kind: `providers`) and this computer's models (the Models kind) */
  const localModels = useLocalModels();
  const [pluginSort, setPluginSort] = React.useState<'editors' | 'connectors' | 'services' | 'models' | null>(null);
  const [skillSort, setSkillSort] = React.useState<Category | null>(null);
  /* searched: which kind of what matches is shown (all: some of each) */
  const [searchKind, setSearchKind] = React.useState<SearchKind>('all');
  /* the sub-level asked for, each time it is asked */
  React.useEffect(() => {
    if (line === 'plugins') setPluginSort(sub === 'editors' || sub === 'connectors' || sub === 'services' || sub === 'models' ? sub : null);
    if (line === 'skills') setSkillSort((CATEGORIES as readonly string[]).includes(sub ?? '') ? sub as Category : null);
  }, [line, sub]);
  /* the order the person put their workbenches in */
  const benchOrder = useWorkbenchOrder();
  const lang = useLanguage();
  const q = query.trim().toLowerCase();
  /* a new search starts on all of what matches */
  React.useEffect(() => { if (!q) setSearchKind('all'); }, [q]);
  const matches = (...said: (string | undefined)[]) => !q || said.some((w) => w?.toLowerCase().includes(q));
  const found = skills
    .filter((k) => !k.core)
    .filter((k) => matches(words(k).title, words(k).summary, k.name, k.uid))
    .sort(byOrder);
  const ownMatched = own.filter((p) => matches(pluginWords(p).title, pluginWords(p).summary, p.id));
  const listed = found.filter((k) => installedOf(k));
  const offered = found.filter((k) => k.source === 'official');
  const agentsOwn = agents.groups
    .map((g) => ({ ...g, skills: g.skills.filter((k) => matches(k.name, k.description)) }))
    .filter((g) => g.skills.length);

  /* a plugin with a workbench turned on: where it now is said, with the way to show it */
  const workbenchOn = (plugin: Plugin) => { if (plugin.workbench) onWorkbenchOn?.(plugin); };
  /* one of OpenFilm's own plugins: its skills go on and off with it, so what was last seen of them is let go and read again */
  const turnPlugin = (plugin: Plugin, on: boolean) => {
    setError(null);
    void setPluginOn(plugin.id, on).then(() => {
      if (on) workbenchOn(plugin);
      forgetSeenSkills();
      return sourcesApi.skills(projectId).then(setSkills);
    }).catch((e: unknown) => setError(e instanceof Error && e.message !== 'failed' ? e.message : t('assetDrawer.pluginFailed')));
  };
  /* a connector got: turned on, and its sign-in opened in the browser at once */
  const getConnector = (plugin: Plugin) => { turnPlugin(plugin, true); void connectConnector(plugin.id); };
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
    const state = connectorStates?.get(p.id);
    return state?.connected
      ? [{ id: 'disconnect', label: t('assetDrawer.connectorDisconnect'), icon: <Unplug size={15} />, onSelect: () => { void studioHost?.connectors?.disconnect(p.id); } }, { id: 'sep-c', separator: true }]
      : [{ id: 'connect', label: t(state?.expired ? 'assetDrawer.connectorReconnect' : 'assetDrawer.connectorConnect'), icon: <Plug size={15} />, onSelect: () => { void connectConnector(p.id); } }, { id: 'sep-c', separator: true }];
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
  const tryIt = (skill: SkillEntry) => studioHost?.useSkill?.({ name: skill.as ?? skill.uid.replace('/', '-'), description: skill.description, title: words(skill).title, newConversation: true });
  /* installed from Discover's list, as its page installs it: it stays there, said installed */
  const [installing, setInstalling] = React.useState<string | null>(null);
  /* one made by someone else that brings scripts: asked before it is installed (SkillPage useScriptsConsent) */
  const consent = useScriptsConsent();
  /* the Library's 插件和技能: what updated by itself since the person last looked, said once (知道了 lets it go) */
  const [selfUpdates, setSelfUpdates] = React.useState<SelfUpdate[]>([]);
  const [selfSeen, setSelfSeen] = React.useState(() => { try { return localStorage.getItem(SELF_SEEN_KEY) ?? ''; } catch { return ''; } });
  React.useEffect(() => { if (line === 'tools') void sourcesApi.selfUpdates().then(setSelfUpdates, () => {}); }, [line]);
  const install = (skill: SkillEntry) => {
    setInstalling(skill.uid);
    setError(null);
    void sourcesApi.setSkillInstalled(skill.uid, true).then(
      () => sourcesApi.skills(projectId).then(setSkills),
      (e: unknown) => setError(t('gallery.installFailed').replace('{why}', e instanceof Error ? e.message : String(e))),
    ).finally(() => setInstalling(null));
  };

  /* the page opened, by its name (the Library's bar shows it after the place) */
  const openedModel = opened?.startsWith(MODEL_PAGE) ? localModels.models?.find((m) => m.id === opened.slice(MODEL_PAGE.length)) : undefined;
  const openedTitle = !opened ? null : opened.startsWith(MODEL_PAGE) ? (openedModel ? `${openedModel.by}/${openedModel.name}` : null)
    : opened.startsWith(SERVICE_PAGE) ? foldGroups(membersOf(opened.slice(SERVICE_PAGE.length), providers.state?.providers ?? []))[0]?.name ?? null
    : opened.startsWith(EXAMPLE_PAGE) ? examples.find((e) => e.id === opened.slice(EXAMPLE_PAGE.length))?.title ?? null
    : opened.startsWith(PACK_PAGE) ? (() => { const p = (library?.packs ?? []).find((x) => x.id === opened.slice(PACK_PAGE.length)); return p ? nameOf(p.name, lang) : null; })()
    : opened.startsWith(PLUGIN_PAGE)
    ? (() => { const p = own.find((x) => x.id === opened.slice(PLUGIN_PAGE.length)); return p ? pluginWords(p).title : null; })()
    : (() => { const k = skills.find((x) => x.uid === opened) ?? skills.find((x) => x.uid.toLowerCase() === opened.toLowerCase()) ?? skills.find((x) => (x.as ?? x.name) === opened); return k ? words(k).title : null; })();
  React.useEffect(() => { onPageTitle?.(openedTitle); }, [openedTitle, onPageTitle]);
  /* a local model's page (the Community's Models) */
  if (opened?.startsWith(MODEL_PAGE)) return <LocalModelPage id={opened.slice(MODEL_PAGE.length)} onBack={() => open(null)} />;
  /* a service provider's page (the Community's Providers) */
  if (opened?.startsWith(SERVICE_PAGE)) return <ServicePage id={opened.slice(SERVICE_PAGE.length)} onBack={() => open(null)} />;
  /* an example film's page: the Community's, where it is watched, copied into a project or pointed at */
  if (opened?.startsWith(EXAMPLE_PAGE)) return <ExamplePage id={opened.slice(EXAMPLE_PAGE.length)} projectId={projectId} onBack={() => open(null)} />;
  /* a page: one of OpenFilm's own plugins, or a skill asked for by uid or by the name agents know it by (the chat's) */
  const ownPage = opened?.startsWith(PLUGIN_PAGE) ? own.find((p) => p.id === opened.slice(PLUGIN_PAGE.length)) : undefined;
  if (ownPage) {
    return <PluginPage plugin={ownPage} error={error} onBack={() => open(null)}
      onTurn={ownPage.soon ? undefined : (on) => turnPlugin(ownPage, on)} onRemove={ownPage.builtIn || !isInstalled(ownPage) ? undefined : () => dropPlugin(ownPage)}
      {...(ownPage.mcpServers && connectorStates ? { connector: { state: isInstalled(ownPage) ? connectorStates.get(ownPage.id) : undefined, onGet: () => turnPlugin(ownPage, true) } } : {})} />;
  }
  /* (a Community entry names it in lowercase: `skill:webgrs/beat-cut` for WEBGRS/beat-cut) */
  const page = opened && !opened.startsWith(PLUGIN_PAGE) ? skills.find((k) => k.uid === opened) ?? skills.find((k) => k.uid.toLowerCase() === opened.toLowerCase()) ?? skills.find((k) => (k.as ?? k.name) === opened) : undefined;
  if (page) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <SkillPage key={page.uid} skill={page} setSkills={setSkills} projectId={projectId} onBack={() => open(from)} onAuthor={(owner) => showPluginsLine(`author:${owner}`)}
          onOn={() => { if (isPlugin(page)) workbenchOn(pluginOfSkill(page)); }} {...(studioHost?.useSkill ? { onTry: tryIt } : {})} />
      </div>
    );
  }
  /* in the film's order (the category each says it is in), else as they were */
  const inOrder = <T,>(list: T[], categoryOf: (item: T) => Category) => list
    .map((item, i) => ({ item, i, c: CATEGORIES.indexOf(categoryOf(item)) })).sort((x, y) => x.c - y.c || x.i - y.i).map((x) => x.item);
  /* a skill installed (or a workbench someone made, turned as the skill it is), on its switch */
  /* a line's words after its name: where it comes from; retired by its maker (it still works, no longer updates) */
  const rowBadges = (k: SkillEntry) => (fromOf(k) || k.retired ? <>
    {fromOf(k) ? <span className="shrink-0 truncate text-[12px] text-[var(--text-faint)]">{fromOf(k)}</span> : null}
    {k.retired ? <span data-retired="" title={t('gallery.retired')} className="shrink-0 rounded-full bg-[var(--bg-pressed)] px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-[var(--text-muted)]">{t('gallery.retiredMark')}</span> : null}
  </> : undefined);
  const fromOf = (skill: SkillEntry) => (communityOf(skill) ? makerOf(skill)
    : skill.source === 'mine' ? t('assetDrawer.source_mine') : skill.source === 'project' ? t('assetDrawer.skillProject') : undefined);
  /* a workbench is what shows outside the conversation: OpenFilm's with a workbench or a tab of the library, anyone's with a page */
  /* a plugin, not a skill: it brings an editor (a workbench, a tab) or connects the agent to a service */
  const ownBench = (p: Plugin) => Boolean(p.workbench || p.tab || p.mcpServers);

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
      if (e) return { title: wordIn(e.words, 'title', lang, e.title), cover: <ExampleCover example={e} playing={false} />, meta: e.category ? t(`gallery.cat.${e.category}`) : undefined, onView: () => openExample(e.id) };
    }
    /* a film's notes: read as people read them on their own (the Tutorials place lists none) */
    if (w.kind === 'tutorial' && entry?.startsWith('tutorial:')) {
      const [owner = '', name = ''] = entry.slice('tutorial:'.length).split('/');
      return { title: w.title, cover: <img src={tutorialsApi.cover({ owner, name })} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />, onView: () => openTutorial(owner, name) };
    }
    if (entry?.startsWith('skill:')) {
      const k = skills.find((x) => skillEntry(x.uid) === entry);
      if (k) return { title: words(k).title, gets: stats[k.uid]?.installs ?? null, onView: () => open(k.uid),
        cover: <span className="absolute inset-0 grid place-items-center bg-[var(--bg-field)]">{isPlugin(k) ? <WorkbenchMark plugin={pluginOfSkill(k)} size={36} /> : <SkillMark size={36} />}</span> };
    }
    return { title: w.title, cover: <span className="absolute inset-0 grid place-items-center text-[var(--text-faint)]"><Boxes size={20} aria-hidden /></span> };
  };

  /* Publish: library files a menu asked to share are shared here, with the person's OpenFilm account (ShareFlow);
     else what they shared so far with how each review went, then one's own plugins and skills published from here
     (SkillShare) and the other ways. The community's other indexes are under Sources (from Added's foot) */
  if (line === 'publish') {
    /* 作品管理: what the person published, by work (MyWorks), a work opened by its entry (`sub`); publishing's steps in a
       window over it (PublishFlows), which, sent, leaves the person among their works, read again */
    const ownSkills = skills.filter((k) => k.source === 'mine' && !k.core);
    const ended = () => { endSharing(); setCodeShare(null); setShared((n) => n + 1); };
    const closed = () => { endSharing(); setCodeShare(null); };
    const coding = codeShare === 'github' ? 'github' : ownSkills.find((k) => k.uid === codeShare) ?? null;
    const asOwn = ownSkills.map((k) => ({ uid: k.uid, name: k.name, title: words(k).title, plugin: isPlugin(k) }));
    /* asked to publish with no account, or its Community page not there yet: a page of its own to sign in on (not a
       step in a window over 作品管理); signed in and its page made, what was asked carries on by itself */
    if ((sharing || codeShare) && !me.profile) {
      const assetName = (sort: string) => (sort === 'media' ? t('communityHome.mediaKind') : t(`assetDrawer.cat_${sort}`));
      const kind = codeShare ? { icon: Blocks, name: t('works.choose_code') }
        : !sharing ? { icon: Boxes, name: t('communityHome.creatorKind_assets') }
        : 'film' in sharing ? { icon: Clapperboard, name: t('works.choose_film') }
        : 'tutorial' in sharing ? { icon: BookOpenText, name: t('works.choose_lesson') }
        : 'paths' in sharing ? { icon: Boxes, name: t('communityHome.creatorKind_assets') }
        : sharing.pick === 'film' ? { icon: Clapperboard, name: t('works.choose_film') }
        : sharing.pick === 'code' ? (sharing.sort === 'skill' ? { icon: Sparkles, name: t('assetDrawer.tab_skills') } : sharing.sort === 'plugin' ? { icon: Blocks, name: t('assetDrawer.tab_plugins') } : { icon: Blocks, name: t('works.choose_code') })
        : { icon: Boxes, name: sharing.sort ? `${t('communityHome.creatorKind_assets')} › ${assetName(sharing.sort)}` : t('communityHome.creatorKind_assets') };
      return <PublishStart kind={kind} signedIn={me.signedIn} waiting={!me.read || me.making} failed={me.failed} onRetry={me.retry} onBack={() => { closed(); showPluginsLine('featured'); }} />;
    }
    const body = (
      <>
        <MyWorksPage stamp={shared} focus={sub} look={lookOfWork} ownSkills={asOwn} onShareSkill={(uid) => setCodeShare(uid)} onFocus={(key) => showPluginsLine('publish', key)} {...(onWorkTitle ? { onTitle: onWorkTitle } : {})} />
        {coding ? (
          <CodeWindow onClose={closed}>
            {coding === 'github' ? <CodeShareFlow onDone={ended} /> : <SkillShare skill={coding} title={words(coding).title} about={words(coding).summary} onDone={ended} />}
          </CodeWindow>
        ) : sharing ? (
          <PublishWindow asked={sharing} ownSkills={asOwn} onShareSkill={(uid) => { endSharing(); setCodeShare(uid); }} onGithub={() => { endSharing(); setCodeShare('github'); }}
            onClose={closed} onDone={ended}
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
    const section = sub === 'comments' ? 'comments' : sub === 'followers' ? 'followers' : sub?.startsWith('guide') ? 'guide' : 'overview';
    const guideKind = sub?.startsWith('guide:') ? sub.slice('guide:'.length) as GuideKind : undefined;
    const guide = <PublishGuide {...(guideKind && GUIDE_KINDS.includes(guideKind) ? { kind: guideKind } : {})} />;
    if (me.making || !me.read) return <div className="grid min-h-0 flex-1 place-items-center text-[var(--text-muted)]" role="status" aria-label={t('gallery.loading')}><Loader2 size={20} className="animate-spin" /></div>;
    /* how to publish is read before deciding to: with no account or Community page yet, on a page of its own */
    if (!me.profile && section === 'guide') return <PluginsPage title={t('studio.guide')} note={t('studio.guideNote')}>{guide}</PluginsPage>;
    if (!me.profile) return <ProfileStart signedIn={me.signedIn} failed={me.failed} avatar={me.avatar} shownName={me.shownName} suggested={me.randomName}
      onSignIn={() => void providers.signIn('openfilm')} onMake={me.make} onRetry={me.retry} />;
    return (
      <CreatorStudio section={section} profile={me.profile} {...(section === 'guide' ? { note: t('studio.guideNote') } : {})}>
        {section === 'guide' ? guide
          : section === 'comments' ? <StudioComments profile={me.profile} look={lookOfWork} />
          : section === 'followers' ? <StudioFollowers profile={me.profile} />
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
    ? (read ? t('assetDrawer.discoverOffline').replace('{when}', new Date(read).toLocaleString()) : t('assetDrawer.discoverNever'))
    : null;
  const waiting = discover === 'reading' && !offered.length && !q;
  /* whose it is: OpenFilm's own with its tick, else its maker and how far the community vouches for it */
  const publisher = (k?: SkillEntry) => (k && communityOf(k)
    ? <span className="inline-flex min-w-0 items-center gap-1.5"><MakerPicture name={ownerOf(k)} size={16} fallback={<MakerMark name={ownerOf(k)} size={16} />} /><span className="truncate">{makerOf(k)}</span><TrustMark skill={k} /></span>
    : <span className="inline-flex items-center gap-1.5"><MakerMark name="openfilm" size={16} />OpenFilm<BadgeCheck size={13} strokeWidth={2} aria-label={t('gallery.trustOfficial')} className="text-[var(--text-muted)]" /></span>);
  /* how many like it and use it, as Figma's rows say it (a heart, a person); with neither, its kind */
  const statsOf = (k: SkillEntry, kind: string) => {
    const likes = social.counts[skillEntry(k.uid)]?.likes ?? 0;
    const users = stats[k.uid]?.installs ?? 0;
    if (!likes && !users) return kind;
    return (
      <span className="inline-flex items-center gap-2.5">
        {likes ? <span className="inline-flex items-center gap-1" title={t('social.likes')}><Heart size={12} strokeWidth={2} aria-hidden />{compactCount(likes, lang)}</span> : null}
        {users ? <span className="inline-flex items-center gap-1" title={t('assetDrawer.installs').replace('{n}', users.toLocaleString())}><UserRound size={12} strokeWidth={2} aria-hidden />{compactCount(users, lang)}</span> : null}
      </span>
    );
  };
  /* one of OpenFilm's own plugins in the store: Get, or said here (installed, or off) */
  const pluginCard = (p: Plugin) => {
    const { title, summary } = pluginWords(p);
    const got = isInstalled(p);
    return <StoreCard key={p.id} icon={<WorkbenchMark plugin={p} size={44} />} title={title} summary={summary} onOpen={() => open(`${PLUGIN_PAGE}${p.id}`)}
      by={publisher()} badges={p.beta && !p.soon ? <Beta>{t('assetDrawer.pluginBeta')}</Beta> : null} dim={got && !p.on}
      action={p.soon ? <SoonMark /> : p.mcpServers && connectorStates
        ? (!got ? <AddButton label={t('assetDrawer.getNamed').replace('{name}', title)} onClick={() => getConnector(p)} />
          : !p.on ? <StateMark off /> : <ConnectorMark state={connectorStates.get(p.id)} onConnect={() => { void connectConnector(p.id); }} />)
        : got ? <StateMark off={!p.on} />
          : <AddButton label={t('assetDrawer.getNamed').replace('{name}', title)} onClick={() => turnPlugin(p, true)} />} />;
  };
  /* a service provider (makes media with the person's own key): its page, and Install (it is the person's then: their
     key on its page, or in Settings › Services) */
  /* as every plugin's row (Figma's): its icon (the company's mark on its colour), its name, where it is (its site) and
     how many models it brings, what it makes */
  const serviceCard = (p: OwnProvider) => {
    const models = new Set(Object.values(p.models).flatMap((list) => (list ?? []).map((m) => m.id))).size;
    return (
    <StoreCard key={`service:${p.id}`} icon={<BrandIcon id={p.id} name={p.name} size={48} />}
      title={p.name} summary={p.verbs.filter((v) => v !== 'voice' && v !== 'web-fetch').map((v) => t(`settings.providers.verbs.${v}`)).join(t('assetDrawer.listSep'))}
      by={siteOf(p.pricingUrl || p.keysUrl) ? <span className="inline-flex min-w-0 items-center gap-1.5"><Globe size={12} strokeWidth={2} aria-hidden className="shrink-0" /><span className="truncate">{siteOf(p.pricingUrl || p.keysUrl)}</span></span> : undefined}
      meta={models ? t('communityHome.statModels').replace('{n}', String(models)) : undefined}
      onOpen={() => open(`${SERVICE_PAGE}${p.id}`)}
      action={serviceInstalled(providers.state, p) ? <StateMark />
        : <AddButton label={t('assetDrawer.getNamed').replace('{name}', p.name)} text={t('assetDrawer.serviceInstall')}
          onClick={() => { void (async () => { for (const m of membersOf(p.id, providers.state?.providers ?? [])) await providers.install(m.id); })(); }} />} />
    );
  };
  /* a model that runs on this computer: its page, and Install (it downloads; then it is one of the person's services) */
  /* named by its maker, as models are ("OpenAI/Whisper Small"), its icon its maker's; what it does, its size and
     license; what it is good for */
  const modelCard = (m: LocalModel) => (
    <StoreCard key={`model:${m.id}`} icon={<BrandIcon id={makerMarkOf(m.by)} name={m.by} size={48} />} prefix={m.by}
      title={m.name} meta={[t(`settings.providers.verbs.${m.kind}`), sizeText(m.bytes), m.license, t('work.free')].join(' · ')}
      summary={t(`settings.local.about.${m.id}`)}
      onOpen={() => open(`${MODEL_PAGE}${m.id}`)}
      action={m.installed ? <StateMark off={!m.on} />
        : <AddButton label={t('assetDrawer.getNamed').replace('{name}', m.name)} text={t('assetDrawer.modelInstall')} busy={Boolean(m.installing)} onClick={() => void localModels.install(m.id)} />} />
  );
  /* a plugin or a skill of the catalog (OpenFilm's or the community's): Get installs it, asked first when it brings
     scripts. `onShelf`: among other kinds of things on a picked shelf, where each has a picture (a plugin its mark
     large) and says what kind of thing it is */
  const skillCard = (k: SkillEntry, onShelf: boolean, row = !onShelf) => (
    <StoreCard key={k.uid} icon={isPlugin(k) ? <WorkbenchMark plugin={pluginOfSkill(k)} size={48} /> : <SkillMark size={48} />}
      cover={row ? undefined : isPlugin(k) ? () => <span className="absolute inset-0 grid place-items-center bg-[var(--bg-field)]"><WorkbenchMark plugin={pluginOfSkill(k)} size={64} /></span>
        : () => <span className="absolute inset-0 grid place-items-center bg-[var(--bg-field)]"><SkillMark size={72} /></span>}
      title={words(k).title} summary={words(k).summary} onOpen={() => open(k.uid)} by={publisher(k)} dim={installedOf(k) && Boolean(k.off)}
      meta={onShelf ? t(isPlugin(k) ? 'assetDrawer.featuredKind_plugin' : 'assetDrawer.featuredKind_skill') : statsOf(k, t(`assetDrawer.skillCat_${categoryOfSkill(k)}`))}
      action={installedOf(k) ? <StateMark off={Boolean(k.off)} />
        : <AddButton label={t('assetDrawer.getNamed').replace('{name}', words(k).title)} busy={installing === k.uid} disabled={installing != null} onClick={() => consent.ask(k, () => install(k))} />} />
  );
  const catalogCard = (k: SkillEntry) => skillCard(k, false);
  /* how many a pack holds, in its kind's words (12 sounds, 9 tracks) */
  const packCount = (cat: string, n: number) => {
    const key = `assetDrawer.packCount_${cat}`;
    const said = t(key);
    return (said === key ? t('assetDrawer.countItems') : said).replace('{n}', n.toLocaleString());
  };
  /* a pack among its kind's things: its picture, its name, how many it holds; added whole to the library from here */
  const packTile = (p: LibraryPack) => (
    <PackTile key={p.id} cat={p.cats[0] ?? 'sound'} name={nameOf(p.name, lang)} count={packCount(p.cats[0] ?? '', p.count)} by={p.by ? makerName(p.by) : t('assetDrawer.skillsOfficial')}
      cover={<PackCover pack={p} first={packItems(library, p)[0]} lang={lang} />} here={packIn(p)} newer={packNewer(p)}
      onOpen={() => open(`${PACK_PAGE}${p.id}`)} onAdd={() => addPack(p)} />
  );
  /* one of the library's things large over the page: what to do with it is its pack's, got whole */
  const lightbox = preview ? (
    <AssetDetail items={preview.items} at={preview.at} lang={lang} onAt={(at) => setPreview({ ...preview, at })} onClose={() => setPreview(null)}
      packOf={(it) => packOf(library, it)} packIn={packIn} packCover={(p) => <PackCover pack={p} first={packItems(library, p)[0]} lang={lang} />}
      onGetPack={addPack} onPack={(p) => { setPreview(null); open(`${PACK_PAGE}${p.id}`); }}
      onAuthor={(who) => { setPreview(null); showPluginsLine(`author:${who.toLowerCase()}`); }}
      {...(studioHost?.conversations ? { onSeeInLibrary: (p: LibraryPack) => { setPreview(null); closePlugins(); sideHistory.open({ page: 'library', place: (p.cats[0] as string) === 'media' ? `cat:media:${p.group}` : `cat:${p.cats[0]}:${p.group}`, at: '' }); } } : {})} />
  ) : null;
  /* the Community's packs of a kind (none: of every kind); a thing listed alone is among the things, not here */
  const packsOf = (kind: FeatureKind | null) => (library?.packs ?? [])
    .filter((p) => !p.retired && (!kind || (p.cats as readonly string[]).includes(kind)) && matches(nameOf(p.name, lang), p.by, p.by ? makerName(p.by) : undefined));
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
  const publishCall = (text: string) => (
    <CallOut icon={<Upload size={18} strokeWidth={1.7} aria-hidden />} text={text}
      action={<AddButton label={t('assetDrawer.publishAction')} text={t('assetDrawer.publishAction')} onClick={() => showPluginsLine('publish')} />} />
  );
  const kindName = (kind: FeatureKind) => (inPage && kind === 'media' ? t('communityHome.mediaKind') : t(isCodeKind(kind) ? `assetDrawer.view_${kind}` : `assetDrawer.cat_${kind}`));
  /* the kind of film an example is, in words (none: Other) */
  const exampleKind = (c: string | null) => { if (!c) return t('assetDrawer.examplesOther'); const key = `gallery.cat.${c === 'music-video' ? 'music' : c}`; const said = t(key); return said === key ? c : said; };
  /* a thing on a picked shelf (the Community's featured.json), whatever its kind: its picture, its name, what kind of
     thing it is and whose; a click opens it as its own page does (an example's page, a thing of the library large over
     the page) */
  const shelfCard = (thing: ShelfThing<SkillEntry, Example, LibraryPack, LibraryItem>) => {
    if (thing.kind === 'skill') return skillCard(thing.skill, true);
    if (thing.kind === 'example') {
      const e = thing.example;
      return <StoreCard key={thing.key} icon={null} cover={(hover) => <ExampleCover example={e} playing={hover} />} title={e.title} summary={e.description || exampleKind(e.category)}
        by={<Publisher owner={e.owner} />} meta={[t('assetDrawer.featuredKind_example'), lengthOf(e.duration)].filter(Boolean).join(' · ')} onOpen={() => openExample(e.id)} />;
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

  /* a pack: what it holds, each seen or heard large; got whole, removed, or got again when the Community has a newer one (`pack:<id>`) */
  const packPage = opened?.startsWith(PACK_PAGE) ? library?.packs?.find((p) => p.id === opened.slice(PACK_PAGE.length)) : undefined;
  if (packPage) {
    const things = packItems(library, packPage);
    const shape = shapeOf(things[0]?.cat ?? packPage.cats[0] ?? '');
    /* a page of its things: moving pictures, stickers and words in a grid, its maker said once at its head; sounds and
       music in a list, heard in place as the library drawer hears them */
    return (
      <>
        <PackPage pack={packPage} items={things} lang={lang} here={packIn(packPage)} newer={packNewer(packPage)} own={Boolean(myName && packPage.by?.toLowerCase() === myName.toLowerCase())}
          shape={shape} view={(shown, all, from) => (shape === 'sound' ? <StoreAudio items={shown} lang={lang} />
            : <div className={ASSET_GRID[shape]}>{shown.map((it, i) => assetTile(it, from + i, all, false))}</div>)}
          onBack={() => open(null)}
          onAdd={() => addPack(packPage)} onRemove={() => removePack(packPage)} onUpdate={() => updatePack(packPage)}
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
    const theirs = found.filter((k) => communityOf(k) && ownerOf(k) === who);
    const theirThings = (library?.items ?? []).filter((it) => it.by?.toLowerCase() === who && matches(nameOf(it.name, lang), ...(it.tags ?? [])));
    /* the films they shared as examples */
    const theirFilms = examples.filter((e) => e.owner?.toLowerCase() === who && matches(e.title, e.description));
    /* in the desktop's Community page: their page, as a community's makers have (CommunityHome CreatorPage) */
    if (inPage) {
      const mine = found.filter((k) => ownerOf(k) === who);
      const theirPacks = (library?.packs ?? []).filter((p) => p.by?.toLowerCase() === who && !p.lone && matches(nameOf(p.name, lang), p.by));
      const packed = new Set((library?.packs ?? []).filter((p) => p.by?.toLowerCase() === who && !p.lone).flatMap((p) => packItems(library, p).map((it) => it.id)));
      const alone = theirThings.filter((it) => !packed.has(it.id));
      const filmWork = (e: Example): CreatorResource => ({ key: `film:${e.id}`, kind: 'films', title: wordIn(e.words, 'title', lang, e.title), meta: exampleKind(e.category), corner: lengthOf(e.duration), entry: e.owner ? exampleEntry({ id: e.id, owner: e.owner, ...(e.shared ? { shared: true as const } : {}) }) : null, cover: (hover) => <ExampleCover example={e} playing={hover} />, onOpen: () => open(`${EXAMPLE_PAGE}${e.id}`) });
      const skillWork = (k: SkillEntry): CreatorResource => ({
        key: k.uid, kind: isPlugin(k) ? 'plugins' : 'skills', title: words(k).title, meta: t(`assetDrawer.skillCat_${categoryOfSkill(k)}`), users: stats[k.uid]?.installs ?? null, entry: skillEntry(k.uid), onOpen: () => open(k.uid),
        /* a row, as Figma lists plugins and skills: its mark, what it does */
        icon: isPlugin(k) ? <WorkbenchMark plugin={pluginOfSkill(k)} size={56} /> : <SkillMark skill={k} size={56} />, summary: words(k).summary,
        /* a skill has no picture of its own: the one mark every skill has, large, as a plugin its icon */
        cover: () => <span className="absolute inset-0 grid place-items-center bg-[var(--bg-field)]">{isPlugin(k) ? <WorkbenchMark plugin={pluginOfSkill(k)} size={64} /> : <SkillMark size={64} />}</span>,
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
      const theirArticles = (articles ?? []).filter((a) => a.owner.toLowerCase() === who && matches(articleTitle(a, lang), a.description))
        /* the newest first, as a maker's page lists what they wrote */
        .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
      const resources: CreatorResource[] = [
        ...theirFilms.map(filmWork),
        ...theirArticles.map(articleWork),
        ...mine.map(skillWork),
        /* OpenFilm's own plugins (those it comes with, none someone else made: its workbenches and connectors, not those
           still to come) are its works too, on its page as anyone's plugins are on theirs, each opening its own page */

        ...mine.map(skillWork),
        /* OpenFilm's own plugins (those it comes with, none someone else made: its workbenches and connectors, not those
           still to come) are its works too, on its page as anyone's plugins are on theirs, each opening its own page */
        ...(byOpenFilm(who) ? own.filter((p) => !p.skill && ownBench(p) && !p.soon && matches(pluginWords(p).title, pluginWords(p).summary, p.id)).map((p): CreatorResource => ({
          key: `plugin:${p.id}`, kind: 'plugins', title: pluginWords(p).title, summary: pluginWords(p).summary,
          meta: t(p.mcpServers ? 'assetDrawer.shelfConnectors' : 'assetDrawer.shelfEditors'), icon: <WorkbenchMark plugin={p} size={56} />,
          cover: () => <span className="absolute inset-0 grid place-items-center bg-[var(--bg-field)]"><WorkbenchMark plugin={p} size={64} /></span>,
          onOpen: () => open(`${PLUGIN_PAGE}${p.id}`),
        })) : []),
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
    /* one sort of them, as the Library's side lists them: the editors (plugins with a workbench), the connectors, the skills */
    const sort = tools ? sub : null;
    const showEditors = tools && (!sort || sort === 'editors');
    const showConnectors = tools && (!sort || sort === 'connectors');
    const showSkills = tools && (!sort || sort === 'skills');
    const group = (title: string, note: string | undefined, children: React.ReactNode) => sort && bare
      ? <div className="library-pane-group">{note ? <p className="library-pane-hint">{note}</p> : null}{children}</div>
      : <Shelf title={title} note={note}>{children}</Shelf>;
    const theirBenches = listed.filter((k) => isPlugin(k));
    const skillOf = new Map(theirBenches.map((k) => [k.uid, k]));
    /* the workbenches, in the order the top right shows them; the connectors apart, with the agents' own (no place up there) */
    const benchList = inPersonsOrder([...ownPlugins.filter((p) => isInstalled(p) && !p.mcpServers), ...theirBenches.map(pluginOfSkill)], benchOrder);
    const connectorRows = ownPlugins.filter((p) => isInstalled(p) && p.mcpServers).map((p): GroupItem => {
      const { title, summary } = pluginWords(p);
      return { key: p.id, icon: <WorkbenchMark plugin={p} size={36} />, title, summary, dim: !p.on, onOpen: () => open(`${PLUGIN_PAGE}${p.id}`),
        badges: p.beta ? <Beta>{t('assetDrawer.pluginBeta')}</Beta> : undefined,
        control: <MineControl off={!p.on} label={t('assetDrawer.manageNamed').replace('{name}', title)}
          note={connectorStates ? t(connectorStates.get(p.id)?.connected ? 'assetDrawer.connectorConnected' : 'assetDrawer.connectorNotConnected') : undefined}
          items={[...(connectorStates ? connectorItems(p) : []),
            ...manageItems({ on: p.on, title, onTurn: (on) => turnPlugin(p, on), onRemove: () => dropPlugin(p), onOpen: () => open(`${PLUGIN_PAGE}${p.id}`) })]} /> };
    });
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
    const updates = listed.filter((k) => k.update && !k.revoked && (sort === 'editors' ? isPlugin(k) : sort === 'skills' ? !isPlugin(k) : sort !== 'connectors'));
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
    const nothing = line === 'mine' ? !social.saved.length : line === 'packs' ? !packRows.length
      : !(showEditors && benchShown.length) && !(showConnectors && (connectorShown.length || agentConnectors.length)) && !(showSkills && (skillShown.length || agentSkills.length));
    const count = t('assetDrawer.mineCount').replace('{plugins}', String(benchItems.length + connectorRows.length)).replace('{skills}', String(skillRows.length));
    return (
      <PluginsPage key={`${line}:${sort ?? ''}`} bare={bare} title={line === 'tools' ? t(sort === 'editors' ? 'desktopNavigation.libEditors' : sort === 'connectors' ? 'desktopNavigation.libConnectors' : sort === 'skills' ? 'desktopNavigation.libSkills' : 'desktopNavigation.libTools')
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
                  {(u.notes ? t('gallery.verSelf').replace('{notes}', u.notes) : t('gallery.verSelfPlain')).replace('{version}', u.version)}</li>;
              })}
            </ul>
            <button type="button" onClick={() => { const at = selfFresh[0]!.at; setSelfSeen(at); try { localStorage.setItem(SELF_SEEN_KEY, at); } catch { /* private window */ } }}
              className="shrink-0 rounded-md px-2 py-1 text-[12.5px] text-[var(--text)] hover:bg-[var(--bg-hover)]">{t('gallery.verSeen')}</button>
          </div>
        ) : null}
        {tools && updates.length ? (
          <Shelf title={t('assetDrawer.updates')}>
            <GroupList items={updates.map((k): GroupItem => ({
              key: `update:${k.uid}`, icon: <SkillMark skill={k} size={36} />, title: words(k).title, onOpen: () => open(k.uid),
              summary: k.update!.notes ? t('gallery.verNotes').replace('{version}', k.update!.version).replace('{notes}', k.update!.notes) : t('gallery.updateOut').replace('{version}', k.update!.version),
              control: k.update!.needsOpenFilm ? <span className="text-[12.5px] text-[var(--text-faint)]">{t('gallery.verNeeds').replace('{version}', k.update!.needsOpenFilm)}</span> : <AddButton label={t('assetDrawer.update')} text={t('assetDrawer.update')} busy={installing === k.uid}
                onClick={() => { setInstalling(k.uid); void sourcesApi.updateSkill(k.uid).then(() => sourcesApi.skills(projectId).then(setSkills), (e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setInstalling(null)); }} />,
            }))} />
          </Shelf>
        ) : null}
        {showEditors && benchShown.length ? (
          group(t('assetDrawer.tab_plugins'), undefined, <>
            <BenchGrid items={benchShown} onOrder={(ids) => { void setWorkbenchOrder(orderWith(ids)); }} />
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
        {showConnectors && (connectorShown.length || agentConnectors.length) ? (
          group(t('assetDrawer.connectors'), undefined, <>
            {connectorShown.length ? <GroupList items={connectorShown} /> : null}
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
        {nothing ? (line === 'mine' ? <Empty text={t('social.savedNone')} action={{ label: t('assetDrawer.place_featured'), run: () => showPluginsLine('featured') }} />
          : line === 'packs' ? <Empty text={t('desktopNavigation.libPacksNone')} action={{ label: t('assetDrawer.getMore'), run: () => openPlugins({ line: 'assets' }) }} />
          : <Empty text={t(q || state !== 'all' ? 'desktopNavigation.libToolsNoneHere' : 'assetDrawer.mineNone')} action={q || state !== 'all' ? undefined : { label: t(sort === 'skills' ? 'assetDrawer.tab_skills' : 'assetDrawer.tab_plugins'), run: () => openPlugins({ line: sort === 'skills' ? 'skills' : 'plugins' }) }} />) : null}
      </PluginsPage>
    );
  }

  /* everyone with work here, the most first: their plugins and skills, their films, their packs */
  const creatorsOf = () => {
    const counts = new Map<string, number>();
    const owners = [...offered.map(ownerOf), ...examples.map((e) => e.owner?.toLowerCase() ?? ''), ...(library?.packs ?? []).filter((p) => !p.retired).map((p) => p.by?.toLowerCase() ?? '')];
    for (const who of owners) if (who) counts.set(who, (counts.get(who) ?? 0) + 1);
    return [...counts].map(([name, count]) => ({ name, count })).filter((m) => matches(m.name, makerName(m.name))).sort((a, b) => b.count - a.count);
  };
  /* Searched, in the desktop's Community page: what matches, of every kind, on a page of its own (the place one was on
     stays under it and is back once the search is cleared): its words as the page's name and how many match; the kinds
     as chips (all: some of each kind, each with the way to all of it; a kind: all of it); nothing found said, with the
     way to clear the search. A thing opened shows its page over the results, which Back returns to. */
  if (inPage && q) {
    const films = examples.filter((e) => matches(e.title, e.description, exampleKind(e.category), e.owner, e.owner ? makerName(e.owner) : undefined));
    const skillsFound = byInstalls(catalogSkills);
    const pluginsFound = [...ownPlugins.filter((p) => !p.soon).map(pluginCard), ...byInstalls(catalogPlugins).map(catalogCard)];
    const packsFound = packsOf(null).filter((p) => !p.lone);
    const thingsFound = (library?.items ?? []).filter((it) => matches(nameOf(it.name, lang), it.by, ...(it.tags ?? [])));
    const people = creatorsOf();
    const filmTile = (e: Example) => <ExampleTile key={e.id} example={e} kind={exampleKind(e.category)} />;
    const packCard = (p: LibraryPack) => shelfCard({ kind: 'pack', key: `pack:${p.id}`, pack: p });
    const person = (m: { name: string; count: number }) => <CreatorCard key={m.name} name={m.name} count={m.count} onOpen={() => showPluginsLine(`author:${m.name}`)} />;
    const groups: { key: Exclude<SearchKind, 'all'>; label: string; n: number; some: React.ReactNode; all: React.ReactNode }[] = [
      { key: 'films', label: t('communityHome.examples'), n: films.length,
        some: <div className="@container"><div className={EXAMPLE_ROW}>{films.slice(0, 4).map(filmTile)}</div></div>, all: <div className={EXAMPLE_GRID}>{films.map(filmTile)}</div> },
      { key: 'skills', label: t('assetDrawer.tab_skills'), n: skillsFound.length,
        some: <div className={STORE_GRID}>{skillsFound.slice(0, 4).map((k) => skillCard(k, false, true))}</div>, all: <div className={STORE_GRID}>{skillsFound.map((k) => skillCard(k, false, true))}</div> },
      { key: 'plugins', label: t('assetDrawer.tab_plugins'), n: pluginsFound.length,
        some: <div className={STORE_GRID}>{pluginsFound.slice(0, 4)}</div>, all: <div className={STORE_GRID}>{pluginsFound}</div> },
      { key: 'assets', label: t('communityHome.assets'), n: packsFound.length + thingsFound.length,
        some: packsFound.length ? <div className="@container"><div className={COVER_ROW}>{packsFound.slice(0, 4).map(packCard)}</div></div> : <div className={ASSET_GRID.video}>{thingsFound.slice(0, 8).map(assetTile)}</div>,
        all: <>{packsFound.length ? <div className={`mb-8 ${COVER_GRID}`}>{packsFound.map(packCard)}</div> : null}{thingsFound.length ? <div className={ASSET_GRID.video}>{thingsFound.map(assetTile)}</div> : null}</> },
      { key: 'creators', label: t('communityHome.creators'), n: people.length,
        some: <div className={COVER_GRID}>{people.slice(0, 4).map(person)}</div>, all: <div className={COVER_GRID}>{people.map(person)}</div> },
    ];
    const total = groups.reduce((n, g) => n + g.n, 0);
    const shownKind = searchKind !== 'all' && groups.some((g) => g.key === searchKind && g.n) ? searchKind : 'all';
    return (
      <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${PAGE_INSET} pb-14`} data-community-scroll="" data-community-search={q}>
        {consent.dialog}
        <CommunityPageHead title={t('communityHome.searchTitle').replace('{q}', query.trim())}
          note={total ? t(total === 1 ? 'communityHome.searchCountOne' : 'communityHome.searchCount').replace('{n}', String(total)) : undefined} />
        {total ? <>
          <StoreChips label={t('communityHome.searchCrumb')} value={shownKind === 'all' ? null : shownKind} onChange={(k) => setSearchKind(k ?? 'all')}
            items={[{ key: null, label: t('assetDrawer.allItems'), count: total }, ...groups.filter((g) => g.n).map((g) => ({ key: g.key, label: g.label, count: g.n }))]} />
          {shownKind === 'all'
            ? groups.filter((g) => g.n).map((g) => <HomeShelf key={g.key} title={`${g.label} · ${g.n}`} all={() => setSearchKind(g.key)}>{g.some}</HomeShelf>)
            : groups.find((g) => g.key === shownKind)?.all}
        </> : <Empty text={t('communityHome.searchNone').replace('{q}', query.trim())} action={onQuery ? { label: t('communityHome.searchClear'), run: () => onQuery('') } : undefined} />}
        {lightbox}
      </div>
    );
  }

  /* the desktop page's own places: OpenFilm's guides, the model leaderboard, the makers */
  if (line === 'tutorials') return <TutorialsPage />;
  if (line === 'write') return <ArticleWritePage />;
  if (line === 'benchmark') return <BenchmarkPage />;
  if (line === 'creators') return <CreatorsPage makers={creatorsOf()} onMaker={(name) => showPluginsLine(`author:${name}`)} />;

  /* Featured: the Community's first page. The shelves a maintainer picked (the Community's featured.json), each thing
     by its picture whatever its kind; the makers put forward; then some of each kind there is, less what a shelf
     above shows already, each with the way to all of it: the page stands with no shelf picked at all. Searched: what
     matches, of every kind */
  if (line === 'featured') {
    /* what the Community lists now: one its maker took out stays only in the libraries that have it */
    const communityPacks = (library?.packs ?? []).filter((p) => !p.retired);
    const picked = q ? [] : shelvesShown(featured, { skills: offered, examples, packs: communityPacks, assets: library?.items ?? [] });
    const onShelf = new Set(picked.flatMap((x) => x.things.map((thing) => thing.key)));
    /* how many things of theirs are here: their plugins and skills, their films, their packs and the things listed alone */
    const makers = q ? [] : makersShown(featured, [...offered.map(ownerOf), ...examples.map((e) => e.owner?.toLowerCase() ?? ''), ...communityPacks.map((p) => p.by?.toLowerCase() ?? '')]);
    const moreExamples = examples.filter((e) => !onShelf.has(`example:${e.id}`) && matches(e.title, e.description, exampleKind(e.category)));
    const moreSkills = byInstalls(catalogSkills).filter((k) => !onShelf.has(`skill:${k.uid}`));
    const morePlugins = [...ownPlugins.filter((p) => !p.soon).map(pluginCard), ...byInstalls(catalogPlugins).filter((k) => !onShelf.has(`skill:${k.uid}`)).map(catalogCard)];
    const morePacks = packsOf(null).filter((p) => !p.lone && !onShelf.has(`pack:${p.id}`));
    /* the desktop page: laid out as a community of makers' work is browsed (library/CommunityHome) */
    if (inPage) {
      const packCard = (p: LibraryPack) => shelfCard({ kind: 'pack', key: `pack:${p.id}`, pack: p });
      /* the banner's pictures: films and packs by turns, those a maintainer picked first (a skill has no picture: its
         row says what it is, on its own shelf) */
      const filmTiles = examples.filter((e) => e.poster).map((e) => ({ key: `example:${e.id}`, label: e.title, picture: <img src={e.poster!} alt="" draggable={false} />, onOpen: () => openExample(e.id) }));
      const skillTiles: Array<{ key: string; label: string; picture: React.ReactNode; onOpen: () => void }> = [];
      const packTiles = communityPacks.map((p) => ({ key: `pack:${p.id}`, label: nameOf(p.name, lang), picture: <PackCover pack={p} first={packItems(library, p)[0]} lang={lang} />, onOpen: () => open(`${PACK_PAGE}${p.id}`) }));
      const pickedKeys = new Set(picked.flatMap((x) => x.things.map((thing) => thing.key)));
      const turns = Math.max(filmTiles.length, skillTiles.length, packTiles.length);
      const heroTiles = Array.from({ length: turns }, (_, i) => [filmTiles[i], skillTiles[i], packTiles[i]]).flat()
        .filter((tile): tile is NonNullable<typeof tile> => Boolean(tile))
        .sort((a, b) => Number(pickedKeys.has(b.key)) - Number(pickedKeys.has(a.key))).slice(0, 10);
      const music = (library?.items ?? []).find((it) => it.cat === 'music');
      /* plugins of every kind on the first page, a few of each: editors and connectors, then service providers (those
         the person has first), then the models that run on this computer */
      const homeServices = providerOrder(foldGroups(providers.state?.providers ?? []).filter((p) => p.id !== 'openfilm' && !p.noKey));
      const homePlugins = q ? morePlugins.slice(0, 6) : [
        ...morePlugins.slice(0, 4),
        ...[...homeServices.connected, ...homeServices.recommended, ...homeServices.more].slice(0, 2).map(serviceCard),
        ...(localModels.models ?? []).slice(0, 2).map(modelCard),
      ];
      /* packs to get, templates first, a row of them */
      const homePacks = [...new Map([...packsOf('template'), ...packsOf(null)].filter((p) => !p.lone && !onShelf.has(`pack:${p.id}`)).map((p) => [p.id, p])).values()].slice(0, 4);
      const shownMakers = makers.length ? makers : creatorsOf().slice(0, 6);
      return (
        <>
          {consent.dialog}
          <CommunityHome searching={Boolean(q)} status={status} heroTiles={heroTiles}
            films={moreExamples.slice(0, 8)} filmKind={(e) => exampleKind(e.category)} onFilm={(e) => openExample(e.id)} onFilms={() => showPluginsLine('examples')}
            picked={picked.map(({ shelf, things }) => ({ id: shelf.id, title: inLanguage(shelf.title, lang) ?? shelf.id, note: inLanguage(shelf.text, lang), cards: things.map(shelfCard) }))}
            skills={(q ? byInstalls(catalogSkills) : moreSkills).slice(0, 6).map((k) => skillCard(k, false, true))} onSkills={() => showPluginsLine('skills')}
            plugins={homePlugins} onPlugins={() => showPluginsLine('plugins')}
            packs={homePacks.map(packCard)} onPacks={() => showPluginsLine('assets')}
            stickers={(library?.items ?? []).filter((it) => it.cat === 'sticker').slice(0, 16).map((it) => <AssetCover key={it.id} item={it} lang={lang} />)}
            track={music ? { title: nameOf(music.name, lang), by: music.by ? makerName(music.by) : 'OpenFilm' } : null}
            panelPlugins={ownPlugins.filter((p) => !p.mcpServers && !p.soon).slice(0, 6).map((p) => ({ key: p.id, title: pluginWords(p).title, mark: <WorkbenchMark plugin={p} size={24} /> }))}
            onAssets={() => showPluginsLine('assets')} onMusic={() => showPluginsLine('kind:music')}
            makers={shownMakers} onMaker={(name) => showPluginsLine(`author:${name}`)} onMakers={() => showPluginsLine('creators')}
            onTutorials={() => showPluginsLine('tutorials')} onBenchmark={() => showPluginsLine('benchmark')} onPublish={() => showPluginsLine('publish')}
            results={q && morePacks.length ? <HomeShelf title={t('communityHome.assets')}><div className={COVER_GRID}>{morePacks.slice(0, 8).map(packCard)}</div></HomeShelf> : null} />
          {lightbox}
        </>
      );
    }
    const nothing = !picked.length && !moreExamples.length && !moreSkills.length && !morePlugins.length && !morePacks.length;
    return (
      <PluginsPage key={line} title={t('assetDrawer.place_featured')} note={q ? undefined : t('assetDrawer.note_featured')}>
        {consent.dialog}
        {error ? <p role="alert" className="mb-4 text-[13.5px] text-[var(--warn)]">{error}</p> : null}
        {picked.map(({ shelf, things }) => (
          <StoreSection key={shelf.id} title={inLanguage(shelf.title, lang) ?? shelf.id} note={inLanguage(shelf.text, lang)}>
            <div className={COVER_GRID} data-featured-shelf={shelf.id}>{things.map(shelfCard)}</div>
          </StoreSection>
        ))}
        {makers.length ? (
          <StoreSection title={t('assetDrawer.featuredMakers')} note={t('assetDrawer.featuredMakersNote')}>
            <div className="flex flex-wrap gap-3">
              {makers.map((m) => (
                <button key={m.name} type="button" onClick={() => showPluginsLine(`author:${m.name}`)} data-featured-maker={m.name}
                  className="flex min-w-[210px] max-w-full items-center gap-3 rounded-[14px] border border-[var(--border)] px-4 py-3 text-left outline-none transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] focus-visible:shadow-[inset_0_0_0_1.5px_var(--accent)]">
                  <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--bg-field)] text-[15px] font-semibold uppercase text-[var(--text-muted)]">{makerName(m.name).slice(0, 1)}</span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1 text-[14px] font-semibold tracking-[-0.01em] text-[var(--text)]"><span className="truncate">{makerName(m.name)}</span>{byOpenFilm(m.name) ? <BadgeCheck size={13} strokeWidth={2} aria-hidden className="shrink-0 text-[var(--text-muted)]" /> : null}</span>
                    {m.count ? <span className="block text-[12px] tabular-nums text-[var(--text-faint)]">{t('assetDrawer.featuredMakerCount').replace('{n}', m.count.toLocaleString())}</span> : null}
                  </span>
                </button>
              ))}
            </div>
          </StoreSection>
        ) : null}
        {moreExamples.length ? (
          <StoreSection title={t('assetDrawer.tab_examples')} all={() => showPluginsLine('examples')}>
            <div className="@container"><div className={EXAMPLE_ROW}>{moreExamples.slice(0, 4).map((e) => <ExampleTile key={e.id} example={e} kind={exampleKind(e.category)} />)}</div></div>
          </StoreSection>
        ) : null}
        {moreSkills.length ? (
          <StoreSection title={t('assetDrawer.tab_skills')} all={() => showPluginsLine('skills')}>
            <div className={STORE_GRID}>{moreSkills.slice(0, 4).map(catalogCard)}</div>
          </StoreSection>
        ) : null}
        {morePlugins.length ? (
          <StoreSection title={t('assetDrawer.tab_plugins')} all={() => showPluginsLine('plugins')}>
            <div className={STORE_GRID}>{morePlugins.slice(0, 6)}</div>
          </StoreSection>
        ) : null}
        {morePacks.length ? (
          <StoreSection title={t('assetDrawer.tab_assets')} all={() => showPluginsLine('assets')}>
            {/* packs of every kind side by side: each by a picture of one shape, as on a picked shelf */}
            <div className="@container"><div className={COVER_ROW}>{morePacks.slice(0, 4).map((p) => shelfCard({ kind: 'pack', key: `pack:${p.id}`, pack: p }))}</div></div>
          </StoreSection>
        ) : null}
        {nothing ? <Empty text={t('assetDrawer.featuredNone')} /> : null}
        {q ? null : publishCall(t('assetDrawer.publishCall'))}
        {lightbox}
      </PluginsPage>
    );
  }

  /* Plugins: a banner of what is put forward, OpenFilm's own (turned on here), the catalog's (installed here), each
     on a shelf */
  if (line === 'examples') return <ExamplesStore query={q} projectId={projectId} />;
  /* Plugins: of two kinds, by what each is (editors: a way of working on the film; connectors: a service the agent
     reaches), each a grid of cards; OpenFilm's own first, then the catalog's (the community's among them: a plugin got
     from the catalog brings its own place to work, an editor). Get, then it is the person's */
  if (line === 'plugins') {
    const officialCatalog = byInstalls(catalogPlugins.filter((k) => !communityOf(k)));
    const community = byInstalls(catalogPlugins.filter((k) => communityOf(k)));
    const editors = ownPlugins.filter((p) => !p.mcpServers);
    const connectors = ownPlugins.filter((p) => p.mcpServers);
    /* the services that make media with the person's own key (not OpenFilm's, whose credits are the account's), and
       the models that run on this computer */
    const serviceOrder = providerOrder(foldGroups(providers.state?.providers ?? []).filter((p) => p.id !== 'openfilm' && !p.noKey));
    const serviceList = [...serviceOrder.connected, ...serviceOrder.recommended, ...serviceOrder.more].filter((p) => !q || p.name.toLowerCase().includes(q));
    const modelList = (localModels.models ?? []).filter((m) => !q || m.name.toLowerCase().includes(q));
    const allSorts = [
      { key: 'editors' as const, label: t('assetDrawer.shelfEditors'), note: t('assetDrawer.note_shelfEditors'), cards: [...editors.map(pluginCard), ...officialCatalog.map(catalogCard), ...community.map(catalogCard)] },
      { key: 'connectors' as const, label: t('assetDrawer.shelfConnectors'), note: t('assetDrawer.note_shelfConnectors'), cards: connectors.map(pluginCard) },
      { key: 'services' as const, label: t('assetDrawer.shelfServices'), note: t('assetDrawer.note_shelfServices'), cards: serviceList.map(serviceCard) },
      { key: 'models' as const, label: t('assetDrawer.shelfModels'), note: t('assetDrawer.note_shelfModels'), cards: modelList.map(modelCard) },
    ];
    const sorts = allSorts.filter((x) => x.cards.length);
    const pick = (inPage ? allSorts : sorts).some((x) => x.key === pluginSort) ? pluginSort : null;
    return (
      <PluginsPage key={line} title={t('assetDrawer.tab_plugins')} note={q ? undefined : t('assetDrawer.note_plugins')}>
        {consent.dialog}
        {status}
        <StoreChips label={t('assetDrawer.tab_plugins')} value={pick} onChange={(k) => showPluginsLine('plugins', k)}
          items={inPage ? [{ key: null, label: t('assetDrawer.allItems') }, ...allSorts.map((x) => ({ key: x.key, label: x.label, ...(x.cards.length ? { count: x.cards.length } : {}) }))]
            : sorts.length > 1 ? [{ key: null, label: t('assetDrawer.allItems') }, ...sorts.map((x) => ({ key: x.key, label: x.label, count: x.cards.length }))] : []} />
        {sorts.filter((x) => !pick || x.key === pick).map((x) => (
          <StoreSection key={x.key} title={x.label} note={x.note}><div className={STORE_GRID}>{x.cards}</div></StoreSection>
        ))}
        {!sorts.length ? <Empty text={t('assetDrawer.noSkillsFound')} />
          : pick && !sorts.some((x) => x.key === pick) ? <Empty text={q ? t('assetDrawer.noSkillsFound') : t('communityHome.emptyCategory')} /> : null}
        {q ? null : publishCall(t('assetDrawer.publishCall'))}
      </PluginsPage>
    );
  }

  /* Skills: a grid for each kind of work they help with (OpenFilm's and the community's together, the most used
     first), one kind at a time when picked */
  if (line === 'skills') {
    const allShelves = CATEGORIES.map((c) => ({ c, list: byInstalls(catalogSkills.filter((k) => categoryOfSkill(k) === c)) }));
    const shelves = allShelves.filter((x) => x.list.length);
    const pick = (inPage ? allShelves : shelves).some((x) => x.c === skillSort) ? skillSort : null;
    return (
      <PluginsPage key={line} title={t('assetDrawer.tab_skills')} note={q ? undefined : t('assetDrawer.note_skills')}>
        {consent.dialog}
        {status}
        <StoreChips label={t('assetDrawer.tab_skills')} value={pick} onChange={(k) => showPluginsLine('skills', k)}
          items={inPage ? [{ key: null, label: t('assetDrawer.allItems') }, ...allShelves.map(({ c, list }) => ({ key: c, label: t(`assetDrawer.skillCat_${c}`), ...(list.length ? { count: list.length } : {}) }))]
            : shelves.length > 1 ? [{ key: null, label: t('assetDrawer.allItems') }, ...shelves.map(({ c, list }) => ({ key: c, label: t(`assetDrawer.skillCat_${c}`), count: list.length }))] : []} />
        {waiting ? (
          <div role="status" aria-label={t('assetDrawer.discoverReading')} className={STORE_GRID}>
            {Array.from({ length: 6 }, (_, i) => <StoreCardSkeleton key={i} />)}
          </div>
        ) : null}
        {shelves.filter((x) => !pick || x.c === pick).map(({ c, list }) => (
          <StoreSection key={c} title={t(`assetDrawer.skillCat_${c}`)} note={t(`assetDrawer.skillCatNote_${c}`)}><div className={STORE_GRID}>{list.map(catalogCard)}</div></StoreSection>
        ))}
        {!catalogSkills.length && !waiting ? <Empty text={t('assetDrawer.noSkillsFound')} />
          : pick && !waiting && !shelves.some((x) => x.c === pick) ? <Empty text={q ? t('assetDrawer.noSkillsFound') : t('communityHome.emptyCategory')} /> : null}
        {q ? null : publishCall(t('assetDrawer.publishCall'))}
      </PluginsPage>
    );
  }

  /* The library's things there are to get, a kind at a time or all of them: packs are what is got (and kept in step
     with the Community), each thing seen large over the page and stepped through. All: each kind's packs, a row each;
     one kind (`kind:<kind>`): its packs, then every one of its things. No banner, no coloured tiles: their own pictures */
  const kind = line.startsWith('kind:') ? line.slice('kind:'.length) as FeatureKind : null;
  /* every kind of the library, each with its place: what the Community has of it, else its place drawn empty (each kind's
     way in and way to publish are still being settled) */
  const kinds: readonly FeatureKind[] = inPage ? IN_PAGE_KINDS : ASSET_KINDS;
  const kindChips = (
    <StoreChips label={t('assetDrawer.tab_assets')} value={kind} onChange={(k) => showPluginsLine(k ? `kind:${k}` : 'assets')}
      items={[{ key: null, label: t('assetDrawer.allItems') }, ...kinds.map((k) => {
        /* how many packs: the Community's unit */
        const n = packsOf(k).length;
        return { key: k, label: kindName(k), ...(n ? { count: n } : {}), icon: <KindIcon kind={k} size={14} /> };
      })]} />
  );
  /* a kind's packs by name (音效包, Sound packs) */
  const kindPacks = (k: FeatureKind) => t('assetDrawer.kindPacks').replaceAll('{kind}', kindName(k));
  /* how many packs a row shows: more where their pictures are square */
  const rowOf = (k: FeatureKind) => (k !== 'music' && (shapeOf(k) === 'sound' || shapeOf(k) === 'sticker') ? 6 : 4);
  if (!kind) {
    /* the home: every kind a card of its own, then the packs of each kind that has some */
    const rows = kinds.map((k) => ({ k, packs: packsOf(k) })).filter((x) => x.packs.length);
    return (
      <PluginsPage key={line} title={t('assetDrawer.tab_assets')} note={q ? undefined : t('assetDrawer.note_assets')}>
        {status}
        {q ? null : (
          <div className="mb-12 grid grid-cols-1 gap-3 min-[720px]:grid-cols-2 min-[1040px]:grid-cols-3" data-store-kinds="">
            {kinds.map((k) => {
              const list = packsOf(k);
              /* the covers of its packs, the first three that have one */
              const covers = list.flatMap((p) => (p.cover ? [libraryUrl(p.cover)] : [])).slice(0, 3);
              return <KindTile key={k} kind={k} name={kindName(k)} packs={list.length} covers={covers} onOpen={() => showPluginsLine(`kind:${k}`)} />;
            })}
          </div>
        )}
        {rows.map(({ k, packs }) => (
          <StoreSection key={k} title={kindPacks(k)} note={t(`assetDrawer.kindAbout_${k}`)} all={() => showPluginsLine(`kind:${k}`)}>
            <div className={packGrid(k)}>{packs.slice(0, rowOf(k)).map(packTile)}</div>
          </StoreSection>
        ))}
        {q && !rows.length ? <Empty text={t('assetDrawer.noSkillsFound')} /> : null}
        {q ? null : publishCall(t('assetDrawer.kindNone').replaceAll('{kind}', t('assetDrawer.tab_assets')))}
        {lightbox}
      </PluginsPage>
    );
  }
  const packs = packsOf(kind);
  return (
    <PluginsPage key={line} title={kindName(kind)} note={q ? undefined : t('assetDrawer.note_kindAsset').replaceAll('{kind}', kindName(kind))}>
      {status}
      {kindChips}
      {packs.length ? (
        <StoreSection title={kindPacks(kind)} note={t('assetDrawer.kindPacksCount').replace('{n}', packs.length.toLocaleString()).replaceAll('{kind}', kindName(kind))}>
          <div className={packGrid(kind)}>{packs.map(packTile)}</div>
        </StoreSection>
      ) : q ? <Empty text={t('assetDrawer.noSkillsFound')} />
        : (
          <>
            {/* nothing of it yet: its packs and its things drawn empty, in its own shape */}
            <StoreSection title={t('assetDrawer.packs')} badge={<SoonPill />} note={t(`assetDrawer.kindAbout_${kind}`)}>
              <GhostPacks kind={kind} count={rowOf(kind)} />
            </StoreSection>
            <StoreSection title={t('assetDrawer.allItems')} badge={<SoonPill />} note={t('assetDrawer.kindPlaceholder').replaceAll('{kind}', kindName(kind))}>
              <GhostThings kind={kind} count={shapeOf(kind) === 'sound' ? 8 : shapeOf(kind) === 'sticker' ? 14 : 8} />
            </StoreSection>
            {publishCall(t('assetDrawer.kindNone').replaceAll('{kind}', kindName(kind)))}
          </>
        )}
      {lightbox}
    </PluginsPage>
  );
}

/**
 * Examples: whole projects made with OpenFilm, to start from or learn from. A grid for each kind of film, each film by
 * its poster (its preview playing under the pointer); one opened is its page here (library/ExamplePage). Anyone can share one: the foot shares the film open now (`projectId`), or with
 * none open leads to Publish.
 */
function ExamplesStore({ query, projectId }: { query: string; projectId: string | null }) {
  const t = useT();
  const [examples, setExamples] = React.useState<Example[] | null>(() => seenExamples());
  React.useEffect(() => { let live = true; void sourcesApi.examples().then((list) => { if (live) setExamples(list); }); return () => { live = false; }; }, []);
  const all = examples ?? [];
  /* the kind of film each is; those without one are Other beside the kinds, or All when no example has a kind */
  const sorted = all.some((e) => e.category);
  const kindLabel = (c: string | null) => { if (!c) return t(sorted ? 'assetDrawer.examplesOther' : 'assetDrawer.allItems'); const key = `gallery.cat.${c}`; const label = t(key); return label === key ? c : label; };
  const list = all.filter((e) => !query || [e.title, e.description, kindLabel(e.category)].some((w) => w.toLowerCase().includes(query)));
  const kinds = [...new Set(list.map((e) => e.category))].sort((a, b) => (a == null ? 1 : 0) - (b == null ? 1 : 0));
  return (
    <PluginsPage key="examples" title={t('assetDrawer.tab_examples')} note={query ? undefined : t('assetDrawer.note_examples')}>
      {examples == null ? (
        <div role="status" aria-label={t('gallery.loading')} className={EXAMPLE_GRID}>
          {Array.from({ length: 6 }, (_, i) => <StoreCardSkeleton key={i} cover />)}
        </div>
      ) : null}
      {kinds.map((k) => (
        <Shelf key={k ?? ''} title={kindLabel(k)}>
          <div className={EXAMPLE_GRID}>{list.filter((e) => e.category === k).map((e) => <ExampleTile key={e.id} example={e} kind={kindLabel(e.category)} />)}</div>
        </Shelf>
      ))}
      {examples && !list.length ? <Empty text={query ? t('assetDrawer.noSkillsFound') : t('gallery.empty')} /> : null}
      {query ? null : (
        <CallOut icon={<Clapperboard size={18} strokeWidth={1.7} aria-hidden />} text={t('assetDrawer.examplesCall')}
          /* the film open now is shared from here; with none open, Publish says how */
          action={<AddButton label={t('assetDrawer.examplesSend')} text={t('assetDrawer.examplesSend')} onClick={() => { if (projectId) askShareFilm(projectId); else showPluginsLine('publish'); }} />} />
      )}
    </PluginsPage>
  );
}

/** An example on a shelf: its poster (its preview playing under the pointer), its title, its kind and length. */
function ExampleTile({ example, kind }: { example: Example; kind: string }) {
  const [hover, setHover] = React.useState(false);
  const length = lengthOf(example.duration);
  /* in a desktop sidebar page (the Community's): a card as the store's are there, its picture then its name and whose */
  if (useInSidePage()) return (
    <button type="button" onClick={() => openExample(example.id)} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} title={example.description || undefined}
      className="group flex w-full min-w-0 flex-col overflow-hidden rounded-[10px] border border-[var(--frame-line)] bg-[color-mix(in_srgb,var(--text)_3.5%,transparent)] text-left outline-none transition-colors hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] focus-visible:border-[var(--accent)]" data-community-example={example.id}>
      <span className="relative block aspect-video w-full overflow-hidden bg-[var(--bg-field)]">
        <ExampleCover example={example} playing={hover} />
        {length ? <span className="absolute bottom-2 right-2 rounded-[5px] bg-black/60 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white backdrop-blur-sm">{length}</span> : null}
      </span>
      <span className="block min-w-0 px-3 py-2.5">
        <span className="block truncate text-[13px] font-medium text-[var(--text)]">{example.title}</span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] leading-[17px] text-[var(--text-muted)]">
          <Publisher owner={example.owner} /><span aria-hidden className="opacity-60">·</span><span className="truncate">{kind}</span>
        </span>
      </span>
    </button>
  );
  return (
    <button type="button" onClick={() => openExample(example.id)} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      className="group flex w-full flex-col text-left outline-none" data-community-example={example.id}>
      <span className="relative block aspect-video w-full overflow-hidden rounded-[12px] bg-[var(--bg-field)] ring-1 ring-inset ring-[var(--border)] transition group-hover:ring-[var(--border-strong)] group-focus-visible:ring-2 group-focus-visible:ring-[var(--text-muted)]">
        <ExampleCover example={example} playing={hover} />
        {length ? <span className="absolute bottom-2 right-2 rounded-[5px] bg-black/60 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white backdrop-blur-sm">{length}</span> : null}
      </span>
      <span className="mt-3 line-clamp-1 text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--text)]">{example.title}</span>
      <span className="mt-0.5 line-clamp-2 text-[13px] leading-[18px] text-[var(--text-muted)]">{example.description || kind}</span>
      <Publisher owner={example.owner} className="mt-1.5 text-[12px] text-[var(--text-faint)]" />
    </button>
  );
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
type SearchKind = 'all' | 'films' | 'skills' | 'plugins' | 'assets' | 'creators';

/** Examples side by side, as wide as the window allows. */
const EXAMPLE_GRID = 'example-grid grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-x-6 gap-y-8';
/*
 * One row of a grid, for a shelf that shows some of a kind and leads to all of it: of four things, those that would
 * start a second row are left out (three columns fit: the fourth; two: the third too). Each width is the least at
 * which its grid has one more column (that many of its columns' least width, and the gaps between them), and below it
 * the thing is left out; the row sits in a `@container`.
 */
const EXAMPLE_ROW = `${EXAMPLE_GRID} @max-[1112px]:[&>*:nth-child(n+4)]:hidden @max-[828px]:[&>*:nth-child(n+3)]:hidden`;
const COVER_ROW = `${COVER_GRID} @max-[912px]:[&>*:nth-child(n+4)]:hidden @max-[678px]:[&>*:nth-child(n+3)]:hidden`;

/**
 * One of OpenFilm's own plugins on its page, as an editor's extension page: its mark, name, whose and what it is for;
 * what to do (Get; once got Turn off or Turn on, and Remove, which one OpenFilm comes with has not: it is turned off);
 * then what it does, how to use it and what it brings, its facts at the side.
 */
function PluginPage({ plugin, error, onBack, onTurn, onRemove, connector }: {
  plugin: Plugin; error: string | null; onBack: () => void;
  /** a connector in the app: its sign-in's state, and Get (connecting follows) */
  connector?: { state: HostConnector | undefined; onGet: () => void } | undefined;
  /** got and turned on, or off (none: not made yet) */
  onTurn?: ((on: boolean) => void) | undefined;
  /** removed (none: OpenFilm comes with it) */
  onRemove?: (() => void) | undefined;
}) {
  const t = useT();
  const lang = useLanguage();
  const libraries = useLibraries();
  const basedOn = libraries.filter((l) => plugin.requires?.includes(l.id)).map((l) => inLanguage(l.title, lang) ?? l.id);
  const inPage = useInSidePage();
  const { title, summary } = usePluginWords()(plugin);
  const keyHint = useKeyHint();
  const actionName = useActionName();
  const details = inLanguage(plugin.details, lang);
  const how = plugin.workbench ? 'assetDrawer.howWorkbench' : plugin.tab ? 'assetDrawer.howTab' : null;
  const got = isInstalled(plugin);
  const isConnector = Boolean(plugin.mcpServers);
  const kind = t(isConnector ? 'assetDrawer.kind_connector' : plugin.workbench || plugin.tab ? 'assetDrawer.kind_editor' : 'assetDrawer.kind_skill');
  /* what to do: Get when it is not here; once here, Turn off (or on); a connector, its own (connect, sign in) */
  const main = plugin.soon ? <SoonMark /> : !onTurn ? null : connector
    ? <ConnectorActions plugin={plugin} title={title} state={connector.state} got={got} onGet={connector.onGet} onTurn={onTurn} onRemove={onRemove} />
    : !got ? <WorkButton onClick={() => onTurn(true)}>{t('assetDrawer.get')}</WorkButton>
    : plugin.on ? <WorkButton kind="secondary" onClick={() => onTurn(false)}>{t('assetDrawer.manageOff')}</WorkButton>
    : <WorkButton onClick={() => onTurn(true)}>{t('assetDrawer.manageOn')}</WorkButton>;
  const more: ContextMenuEntry[] = !connector && got && onRemove ? [{ id: 'remove', label: t('assetDrawer.manageRemove'), icon: <Trash2 size={15} />, danger: true, onSelect: onRemove }] : [];
  const status = plugin.soon ? t('assetDrawer.pluginSoonNote') : !got ? t('work.comesWith') : t(plugin.on ? 'assetDrawer.stateInstalled' : 'assetDrawer.stateOff');
  const highlights = plugin.showcase?.highlights?.[lang] ?? plugin.showcase?.highlights?.en ?? [];
  const video = plugin.showcase?.video;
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
  return (
    <WorkPage data={{ 'data-plugin-page': plugin.id }} scrollKey={plugin.id} {...(inPage ? {} : { onBack })}
      head={{
        name: title,
        mark: <WorkbenchMark plugin={plugin} size={64} />,
        title,
        badges: plugin.beta ? <Beta>{t('assetDrawer.pluginBeta')}</Beta> : null,
        facts: [{ key: 'kind', icon: isConnector ? Plug : Blocks, text: kind }, { key: 'free', text: t('work.free') }],
        maker: <WorkMaker name="openfilm" mark={<MakerMark name="openfilm" size={24} />} onOpen={() => showPluginsLine('author:openfilm')} />,
        actions: <>{main}<WorkMore items={more} /></>,
        status,
        notice: error ? <p role="alert" className="text-[13.5px] text-[var(--warn)]">{error}</p> : undefined,
      }}
      media={video
        ? <MediaGallery items={[{ key: 'video', kind: 'video', src: `/api/plugin-preview/${encodeURIComponent(plugin.id)}/${video.src.split('/').map(encodeURIComponent).join('/')}`, ...(video.poster ? { poster: `/api/plugin-preview/${encodeURIComponent(plugin.id)}/${video.poster.split('/').map(encodeURIComponent).join('/')}` } : {}) }]} />
        : <MediaStage><PluginPoster mark={<WorkbenchMark plugin={plugin} size={128} />} glow={<WorkbenchMark plugin={plugin} size={128} />} points={highlights.map((h) => h.title)} /></MediaStage>}
      bar={main && !connector ? main : undefined}
      side={
        <>
          <SideBlock title={t('work.details')} data="details">
            <SideRows rows={[
              { key: 'kind', icon: isConnector ? Plug : Blocks, text: kind, note: t(isConnector ? 'work.connectorNote' : 'work.editorNote') },
              { key: 'trust', icon: BadgeCheck, text: t('work.byOpenFilm') },
              { key: 'comes', icon: Download, text: t('work.comesWith'), note: t('work.comesWithNote') },
              /* what it builds on: the libraries it requires (the film), which come with it */
              basedOn.length ? { key: 'based', icon: Layers, text: t('work.basedOn').replace('{names}', basedOn.join(t('work.listJoin'))), note: t('work.basedOnNote') } : null,
              profile?.difficulty ? { key: 'difficulty', icon: Gauge, text: <span className="inline-flex items-center gap-2"><Meter value={profile.difficulty} mark="dot" /></span>, note: `${t('assetDrawer.metric_difficulty')} · ${t(`assetDrawer.difficulty_${profile.difficulty}`)}` } : null,
              profile?.ease ? { key: 'ease', icon: Sparkles, text: <span className="inline-flex items-center gap-2"><Meter value={profile.ease} mark="bolt" /></span>, note: `${t('assetDrawer.metric_ease')} · ${t(`assetDrawer.ease_${profile.ease}`)}` } : null,
              audience ? { key: 'audience', icon: UsersRound, text: audience, note: t('assetDrawer.metric_audience') } : null,
              connector ? { key: 'state', icon: connector.state?.connected ? Plug : Unplug, text: t(connector.state?.connected ? 'assetDrawer.connectorConnected' : 'assetDrawer.connectorNotConnected') } : null,
            ]} />
          </SideBlock>
        </>
      }>
      {/* a connector: connected or not, what to say, how it works and what it can do */}
      {connector ? <ConnectorBody plugin={plugin} title={title} state={connector.state} /> : (
        <div className="flex max-w-[760px] flex-col" data-plugin-about="">
          {summary ? <p className="mb-8 text-[16px] leading-[1.7] text-[var(--text)]">{summary}</p> : null}
          {highlights.length || about.length ? (
            <DocSection title={t('assetDrawer.docAbout')}>
              {about.length ? <DocLines lines={about} /> : null}
              {highlights.length ? <div className={about.length ? 'mt-6' : ''}><DocHighlights items={highlights} /></div> : null}
            </DocSection>
          ) : null}
          {examples.length ? <DocSection title={t('assetDrawer.docAgent')} note={t('assetDrawer.docAgentNote')}><DocAgent examples={examples} put={t('assetDrawer.docPut')} /></DocSection> : null}
          {steps.length ? <DocSection title={t('assetDrawer.connectorHow')}><DocSteps steps={steps} /></DocSection> : null}
          {keys.length ? <DocSection title={t('assetDrawer.docKeys')}><DocKeys items={keys} /></DocSection> : null}
          <DocOff text={plugin.soon ? t('assetDrawer.pluginSoonNote') : sorted.off ?? t('assetDrawer.pluginOffNote')} />
        </div>
      )}
    </WorkPage>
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
const IN_PAGE_KINDS: readonly FeatureKind[] = ['template', 'text', 'sticker', 'effect', 'transition', 'filter', 'media', 'music', 'sound'];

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
function PluginsPage({ title, note, badge, bare = false, noHead = false, children }: { title: string; note?: string; badge?: string; bare?: boolean; /** a page of one thing within the place (a work in 作品管理): no head over it */ noHead?: boolean; children: React.ReactNode }) {
  /* a page of the Library's: its head is the page's */
  if (bare) return <div className="library-pane-body" data-library-pane-body="">{children}</div>;
  /* in the desktop's Community page: a place of its own, its name large over it (no row of places: those are the first
     page's, components/CommunityFrame), its own sub-levels the list's first chips */
  if (useInSidePage()) return (
    <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${PAGE_INSET} pb-14`} data-community-scroll="">
      {noHead ? <div className="h-8" /> : <CommunityPageHead title={title} note={note} badge={badge} />}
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

/** A pack's picture: its own, else its first thing's. */
export function PackCover({ pack, first, lang }: { pack: LibraryPack; first: LibraryItem | undefined; lang: ReturnType<typeof useLanguage> }) {
  if (pack.cover) return <img src={libraryUrl(pack.cover)} alt="" loading="lazy" draggable={false} className="absolute inset-0 h-full w-full object-cover" />;
  if (first?.cover) return <img src={libraryUrl(first.cover)} alt="" loading="lazy" draggable={false} className="absolute inset-0 h-full w-full object-cover" />;
  /* sounds and music, or nothing to show: its kind's own cover */
  if (!first || first.kind === 'sound' || (first.kind === 'file' && first.media === 'audio')) return <KindCover cat={pack.cats[0] ?? first?.cat ?? 'sound'} seed={pack.id} />;
  return <AssetCover item={first} lang={lang} />;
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
 * A pack's page, laid out as every work's (Figma's resource page): its picture, name, whose it is, what it holds, its
 * version and licence; what to do (Get; once got, where it is in the Library and Remove; Get the new version when the
 * Community has one), liking and saving it; then its parts as tabs: what it holds (PackItems), and what people said.
 */
function PackPage({ pack, items, shape, view, lang, here, newer, own = false, onBack, onAdd, onRemove, onUpdate, onAuthor }: {
  pack: LibraryPack; items: LibraryItem[]; shape: ReturnType<typeof shapeOf>; view: (shown: LibraryItem[], all: LibraryItem[], from: number) => React.ReactNode;
  lang: ReturnType<typeof useLanguage>; here: boolean; newer: boolean;
  /** the person's own pack: what its maker does in place of what a visitor does (OwnWorkActions) */
  own?: boolean;
  onBack: () => void; onAdd: () => void; onRemove: () => void; onUpdate: () => void; onAuthor?: () => void;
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
  const seeInLibrary = studioHost?.conversations && pack.cats[0] ? () => { closePlugins(); sideHistory.open({ page: 'library', place: (pack.cats[0] as string) === 'media' ? `cat:media:${pack.group}` : `cat:${pack.cats[0]}:${pack.group}`, at: '' }); } : null;
  /* what to do: get it into the Library; once there, see it there, and its update */
  const main = !here ? <WorkButton onClick={onAdd}>{t('assetDrawer.get')}</WorkButton>
    : newer ? <WorkButton onClick={onUpdate}><RefreshCw size={14} aria-hidden />{t('assetDrawer.packUpdate').replace('{v}', String(pack.version ?? ''))}</WorkButton>
    : seeInLibrary ? <WorkButton onClick={seeInLibrary}><ArrowUpRight size={15} aria-hidden />{t('desktopNavigation.libSeeInLibrary')}</WorkButton> : null;
  const more: ContextMenuEntry[] = [
    ...(here && newer && seeInLibrary ? [{ id: 'library', label: t('desktopNavigation.libSeeInLibrary'), icon: <ArrowUpRight size={15} />, onSelect: seeInLibrary }] : []),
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
        actions: <>{main}{entry && !own ? <WorkSocial entry={entry} /> : null}<WorkMore items={more} /></>,
        status: here ? (own ? t('ownWork.yours') : t('assetDrawer.packSyncNote')) : undefined,
        notice: pack.about ? <p className="max-w-[760px] text-[15px] leading-[1.7] text-[var(--text)]"><SaidIn words={pack.words} field="about" text={pack.about} /></p> : undefined,
      }}
      media={<MediaStage><PackMosaic pictures={items.slice(0, 5).map((it) => <AssetCover key={it.id} item={it} lang={lang} />)} all={t('work.allItems').replace('{n}', items.length.toLocaleString())} onAll={toItems} /></MediaStage>}
      bar={<>{main}{entry && !own ? <WorkSocial entry={entry} compact /> : null}</>}
      tabs={<div ref={tabsAt}><WorkTabs tabs={[{ id: 'items' as const, label: t('assetDrawer.packTabItems'), count: items.length }, ...(entry ? [{ id: 'comments' as const, label: t('social.comments'), count: social.counts[entry]?.comments ?? null }] : [])]} at={tab} onAt={setTab} /></div>}
      side={
        <>
          <SideBlock title={t('work.details')} data="details">
            <SideRows rows={[
              { key: 'kind', icon: Boxes, text: kinds, note: t('assetDrawer.countItems').replace('{n}', items.length.toLocaleString()) },
              pack.by && !byOpenFilm(pack.by) ? { key: 'trust', icon: ShieldCheck, text: t('work.checked'), note: t('work.checkedNote') } : { key: 'trust', icon: BadgeCheck, text: t('work.byOpenFilm') },
              { key: 'license', icon: Scale, text: pack.license ?? t('assetDrawer.licenseFree'), note: t('work.licenseNote_assets') },
              pack.version ? { key: 'version', icon: Tag, text: `${t('work.version')} ${pack.version}` } : null,
              here ? { key: 'here', icon: Check, text: t('assetDrawer.stateGot'), note: t('assetDrawer.packSyncNote') } : null,
            ]} />
          </SideBlock>
          {entry ? <SideBlock title={t('work.share')} data="share"><ShareRow url={workUrl(entry)} title={name} /></SideBlock> : null}
          {entry && !own ? <SideBlock data="report"><QuietLink onClick={() => setReporting(true)}><Flag size={13} aria-hidden />{t('report.title')}</QuietLink></SideBlock> : null}
        </>
      }>
      {tab === 'comments' && entry ? <CommentsSection entry={entry} inTab /> : <PackItems pack={pack} items={items} shape={shape} lang={lang} view={view} />}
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
/** A new @name, the system's own: `user-` and eight letters and digits drawn at random, nothing of the person in it. */
const randomHandle = (): string => `user-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')}`;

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
  const [own, setOwn] = React.useState(seen?.own ?? false);
  const [signedIn, setSignedIn] = React.useState(seen?.signedIn ?? false);
  const [following, setFollowing] = React.useState<boolean | null>(seen?.following ?? null);
  React.useEffect(() => { if (profile) profilesSeen.set(name, { profile, own, signedIn, following }); }, [name, profile, own, signedIn, following]);
  /* read again when someone was followed or not from their lists */
  const [again, setAgain] = React.useState(0);
  React.useEffect(() => {
    if (!again) return undefined;
    let live = true;
    void shareApi.author(name).then((p) => { if (live && p) setProfile(p); });
    return () => { live = false; };
  }, [name, again]);
  React.useEffect(() => {
    let live = true;
    void shareApi.author(name).then((p) => { if (live && p) setProfile(p); });
    void shareApi.profile().then((r) => { if (live) { setOwn(r.profile?.name === name); setSignedIn(r.signedIn); } }, () => {});
    void shareApi.follow(name).then((r) => { if (live) setFollowing(r.following ?? null); }, () => {});
    return () => { live = false; };
  }, [name]);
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
  return <CreatorPage name={name} resources={resources} {...(saved ? { saved } : {})} {...(liked ? { liked } : {})} profile={shown} own={own} signedIn={signedIn} following={following} onEdit={onEdit} onFollow={onFollow}
    onPictured={() => setAgain((n) => n + 1)} onFollowsChanged={() => setAgain((n) => n + 1)} />;
}

/**
 * Publish: one's own workbenches and skills, each shared from here (SkillShare: uploaded, or from its repository on
 * GitHub); one only on GitHub, shared by its address; then the command, and how media is shared (from the library).
 */

/** One of the person's own, read as the Community's checks will (its findings said before it goes), then shared. */
function SkillShare({ skill, title, about, onDone }: { skill: SkillEntry; title: string; about: string; onDone: () => void }) {
  const [check, setCheck] = React.useState<PublishCheck | null | 'failed'>(null);
  React.useEffect(() => { void sourcesApi.publishCheck(skill.uid).then(setCheck, () => setCheck('failed')); }, [skill.uid]);
  if (check === null) return <p className="py-6"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>;
  const found = check === 'failed' ? null : check;
  return (
    <CodeShareFlow skill={{ uid: skill.uid, name: skill.name, title, about: about || skill.description || '', kind: found?.kind ?? 'skill' }}
      findings={found?.findings ?? []} missing={found?.missing ?? []} onDone={onDone} />
  );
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
        <PluginRow mark={<KindMark kind="plugins" icon={COMMUNITY_ICON} />} title={t('assetDrawer.sourcesOfficial')} note={t('gallery.trustReviewed')} summary={t('assetDrawer.sourcesOfficialNote')} control={null} />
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
 */
export function QuickSearch({ anchor, term, projectId, onSeeAll, onClose }: {
  anchor: () => HTMLElement | null; term: string; projectId: string | null; onSeeAll: () => void; onClose: (picked: boolean) => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const words = useSkillWords();
  const pluginWords = usePluginWords();
  const own = usePlugins();
  const library = useLibraryIndex();
  const [skills, setSkills] = React.useState<SkillEntry[]>(() => seenSkills(projectId) ?? []);
  const [examples, setExamples] = React.useState<Example[]>(() => seenExamples() ?? []);
  React.useEffect(() => {
    let live = true;
    if (!skills.length) void sourcesApi.skills(projectId).then((list) => { if (live) setSkills(list); }, () => {});
    if (!examples.length) void sourcesApi.examples().then((list) => { if (live) setExamples(list); });
    return () => { live = false; };
  }, [projectId]);
  const q = term.toLowerCase();
  const hit = (...said: (string | null | undefined)[]) => said.some((w) => w?.toLowerCase().includes(q));
  const catalog = skills.filter((k) => !k.core && k.source === 'official');
  const by = (owner: string | null | undefined) => (owner ? makerName(owner) : 'OpenFilm');
  const exampleKind = (c: string | null) => { if (!c) return ''; const key = `gallery.cat.${c}`; const said = t(key); return said === key ? c : said; };
  /* the places: a skill's kind of work, a kind of asset, a kind of plugin, the Community's own pages */
  const assetKind = (kind: string) => (kind === 'media' ? t('communityHome.mediaKind') : t(`assetDrawer.cat_${kind}`));
  const places = [
    ...CATEGORIES.map((c) => ({ key: `skills:${c}`, label: t(`assetDrawer.skillCat_${c}`), within: t('assetDrawer.tab_skills'), onPick: () => showPluginsLine('skills', c) })),
    ...['template', 'media', 'sticker', 'text', 'effect', 'transition', 'filter', 'music', 'sound'].map((k) => ({ key: `kind:${k}`, label: assetKind(k), within: t('communityHome.assets'), onPick: () => showPluginsLine(`kind:${k}`) })),
    { key: 'plugins:editors', label: t('assetDrawer.shelfEditors'), within: t('assetDrawer.tab_plugins'), onPick: () => showPluginsLine('plugins', 'editors') },
    { key: 'plugins:connectors', label: t('assetDrawer.shelfConnectors'), within: t('assetDrawer.tab_plugins'), onPick: () => showPluginsLine('plugins', 'connectors') },
    { key: 'plugins:services', label: t('assetDrawer.shelfServices'), within: t('assetDrawer.tab_plugins'), onPick: () => showPluginsLine('plugins', 'services') },
    { key: 'plugins:models', label: t('assetDrawer.shelfModels'), within: t('assetDrawer.tab_plugins'), onPick: () => showPluginsLine('plugins', 'models') },
    ...(['examples', 'tutorials', 'creators', 'benchmark'] as const).map((line) => ({ key: line, label: t(`communityHome.${line}`), within: t('assetDrawer.pluginsWindow'), onPick: () => showPluginsLine(line) })),
  ].filter((p) => { const label = p.label.toLowerCase(); return label.includes(q) || (q.length >= 2 && q.includes(label)); }).slice(0, 6);
  const films = examples.filter((e) => hit(e.title, e.description, exampleKind(e.category), e.owner, e.owner ? makerName(e.owner) : null)).slice(0, 3);
  const skillsFound = catalog.filter((k) => !isPlugin(k) && hit(words(k).title, words(k).summary, k.name, k.uid)).slice(0, 3);
  const ownPlugins = own.filter((p) => !p.soon && Boolean(p.workbench || p.tab || p.mcpServers) && hit(pluginWords(p).title, pluginWords(p).summary, p.id));
  const theirPlugins = catalog.filter((k) => isPlugin(k) && hit(words(k).title, words(k).summary, k.name, k.uid));
  const packs = (library?.packs ?? []).filter((p) => !p.retired && !p.lone && hit(nameOf(p.name, lang), p.by, p.by ? makerName(p.by) : null)).slice(0, 3);
  /* the people: everyone with work here, the most first */
  const counts = new Map<string, number>();
  for (const who of [...catalog.filter((k) => communityOf(k)).map(ownerOf), ...examples.map((e) => e.owner?.toLowerCase() ?? ''), ...(library?.packs ?? []).filter((p) => !p.retired).map((p) => p.by?.toLowerCase() ?? '')]) {
    if (who) counts.set(who, (counts.get(who) ?? 0) + 1);
  }
  const people = [...counts].filter(([name]) => hit(name, makerName(name))).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const groups = [
    { key: 'films', title: t('communityHome.examples'), rows: films.map((e) => ({ key: `film:${e.id}`, shape: 'wide' as const, title: e.title, by: by(e.owner),
      picture: e.poster ? <img src={e.poster} alt="" draggable={false} /> : <Clapperboard size={18} strokeWidth={1.6} />, onOpen: () => openExample(e.id) })) },
    { key: 'skills', title: t('assetDrawer.tab_skills'), rows: skillsFound.map((k) => ({ key: k.uid, shape: 'square' as const, title: words(k).title, by: communityOf(k) ? by(makerOf(k)) : 'OpenFilm',
      picture: <SkillMark size={44} />, onOpen: () => showPluginsPage(k.uid) })) },
    { key: 'plugins', title: t('assetDrawer.tab_plugins'), rows: [
      ...ownPlugins.map((p) => ({ key: p.id, shape: 'square' as const, title: pluginWords(p).title, by: 'OpenFilm', picture: <WorkbenchMark plugin={p} size={44} />, onOpen: () => showPluginsPage(`${PLUGIN_PAGE}${p.id}`) })),
      ...theirPlugins.map((k) => ({ key: k.uid, shape: 'square' as const, title: words(k).title, by: by(makerOf(k)), picture: <WorkbenchMark plugin={pluginOfSkill(k)} size={44} />, onOpen: () => showPluginsPage(k.uid) })),
    ].slice(0, 3) },
    { key: 'assets', title: t('communityHome.assets'), rows: packs.map((p) => ({ key: `pack:${p.id}`, shape: 'wide' as const, title: nameOf(p.name, lang), by: by(p.by),
      picture: <PackCover pack={p} first={packItems(library, p)[0]} lang={lang} />, onOpen: () => showPluginsPage(`${PACK_PAGE}${p.id}`) })) },
    { key: 'creators', title: t('communityHome.creators'), rows: people.map(([name, n]) => ({ key: `@${name}`, shape: 'round' as const, title: makerName(name),
      by: `@${name} · ${t(n === 1 ? 'communityHome.searchWorksOne' : 'communityHome.searchWorks').replace('{n}', String(n))}`,
      picture: <MakerMark name={name} size={44} />, onOpen: () => showPluginsLine(`author:${name}`) })) },
  ];
  return <CommunitySearchMenu anchor={anchor} term={term} chips={places} groups={groups} onSeeAll={onSeeAll} onClose={onClose} />;
}
