/**
 * The assets drawer's library (in the app's panel, over the chat, its composer under it), laid out as an editor's
 * library is: the categories along the top — the media (the project's and Saved, the media pane as it was), the
 * voices to speak a voice-over in or a recording from the microphone (VoicesPane, RecordPane), the captions a caption
 * track is made with (CaptionsPane), then OpenFilm's own templates, sounds, music, text, stickers, filters, effects and
 * transitions (lib/library),
 * then the tabs plugins bring (plugin-tabs) — and down the left the starred ones and the library's own,
 * its groups under it (a plugin's tab is its own, whole). What is shown is in
 * the accent color; a category's icon fills faintly too.
 *
 * A click picks a thing and tries it in the viewer. Hovering previews inside the library.
 * Enter or its "+" puts it in the film where the try showed it; a drag puts it where it is let go. A star keeps
 * it among the favorites, for every project.
 */
import { BIN_DAYS } from '@/lib/library-binned';
import { onRevealInLibrary, takeRevealed, type Revealed } from '@/lib/library-reveal';
import React from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ArrowUpRight, AudioLines, BookmarkPlus, LibraryBig, ChevronDown, ChevronsLeft, ChevronsRight, FolderOpen, Package, Pencil, Plus, Search, Star, Trash2, Upload, X, Clapperboard, Clock, Folder, HardDrive, LayoutGrid, Info, RotateCcw, type LucideIcon } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { carryLocalMedia } from '@/lib/local-media';
import { copyFromLibrary, inOrder, packKey, saveToEntry, shelfActions, useLibraryPlaces } from '@/lib/library-places';
import { refreshSaved, SAVED, savedActions, savedSources, starSaved, useSavedListing } from '@/lib/saved';
import type { Viewed } from '../viewer/AssetViewer';
import { safeName, type MediaLink, type WorkspaceResource } from '@/lib/workspace-resources';
import {
  BUILT_IN, TEXT_COMPONENT, askHere, toggleFavorite, builtInItem, prepareLibraryItem, isLibraryItemReady, libraryDragItem, libraryUrl, mayNeedFetch, nameOf, posterUrl, prepareTemplatePreview, previewUrl, setAdded, templateExamplePath, templatePreviewUrl,
  byOpenFilm, inLibrary, makerName, savePack, useLibraryAdded, useLibraryFavorites, useLibraryHere, useLibraryIndex, type HereState, type LibraryCategory, type LibraryItem, type LibraryPack,
} from '@/lib/library';
import { openPlugins } from '@/lib/plugins-window';
import { sideHistory } from '@/lib/side-history';
import { askShare } from '@/lib/community-share';
import { OWN_KINDS, OWN_PACKS, ownPacks, packTitle, useOwnPacks, ownPacksKnown } from '@/lib/own-packs';
import { COMMUNITY_ICON as Community, FEATURE_KINDS } from '../feature-kinds';
import { ConfirmDialog } from '../ConfirmDialog';
import { ContextMenu, type ContextMenuItem } from '../ContextMenu';
import { clearResourceDrag, dragPicture, setResourceDragData, type ResourceKind } from '@/lib/resource-drag';
import { ADD_COLOR, AudioArtwork, FOOT_ROOM, HereButton, MiniPlayer, MusicCard, ROUND, SoundRow, usePlayer, type LibraryHover } from './AudioList';
import { Empty } from './icons';
import { CategoryMark, useCategoryName, usePluginTabs, withTabs } from './plugin-tabs';
import { PluginSurface } from '../surfaces';
import { SourceBadge, sourcesIn, type Source } from './SourceChips';
import { useSavedLooks } from '@/lib/saved-looks';
import { arrangedCategories } from '@/lib/library-categories';
import { PLAIN } from '@/lib/plain-picture';
import { isClipMotion } from '@/lib/library';
import { usePart } from '@/studio/parts';
import { hideItems, setPackName, useHiddenItems, useLibraryArrangement, usePackNames } from './arrangement';
import { Tooltip } from '../Tooltip';
import { RecordPane, type Recorder } from '../RecordPane';
import { useLibraryVoices, type SpeakVoice } from '@/lib/library-voices';
import { useOtherProjects } from '@/lib/other-projects';
import { MY_VOICES } from '@/lib/private-voices';
import { providerName } from '@/lib/providers';
import { STARRED, VoicesPane, type VoiceSample } from './VoicesPane';
import { GENERATABLE, type GenerationActions } from '@/lib/asset-generation';
import { GenerationPane } from './GenerationPane';
import { packEntry, useSocial } from '@/lib/community-social';

type OwnCategory = 'media' | 'voice' | 'captions' | 'cover' | 'coverPicture' | LibraryCategory;
/* what the shown workbench gives the captions and the covers panes (the frame's `captions` and `covers`), which the
   plugin that fills them reads (studio/parts `drawer.captions`, `drawer.covers`); of the covers' the drawer reads the
   looks' categories, its lines */
type CaptionsActions = unknown;
type CoversActions = { looks?: { categories?: readonly { id: string; name: Parameters<typeof nameOf>[0] }[] } | null };
/** One of OpenFilm's own categories, or a plugin's tab (by its plugin's id). */
type Category = OwnCategory | (string & {});
/* OpenFilm's order (the person's own in Settings › Advanced, lib/library-categories): the media, the voice-over and the
   captions, then the templates, the most a film is made with at once; the plugins' tabs come after these (the plugins
   themselves have a window of their own, PluginsWindow) */
export const CATEGORIES: OwnCategory[] = ['media', 'voice', 'captions', 'cover', 'coverPicture', 'template', 'sound', 'music', 'text', 'sticker', 'filter', 'effect', 'transition'];
/** What a cover is made with (the cover studio's library), its own two first: its looks and its picture. */
const COVER_CATEGORIES: string[] = ['cover', 'text', 'sticker', 'coverPicture'];
/** The voice-over's line that records from the microphone. */
const RECORD = 'record';
/** the media's other projects, a section of the rail (its lines `other:<id>`) */
const OTHER_PROJECTS = 'other-projects';

/** What of a folder a category shows: all of it for the media; sounds for music and sound effects; pictures for
 * stickers; pages (and clips saved as pages) for what goes on the film as a page. */
const kindsOf = (cat: Category): readonly ResourceKind[] | null =>
  cat === 'media' ? null : cat === 'music' || cat === 'sound' ? ['audio'] : cat === 'sticker' ? ['image'] : ['mg'];
/** Where the Community says how to make a thing of the library and send it in. */

/* a pack of the person's own as a line (lib/own-packs): `library:ownpack:<pack>[/<part>]` */
const OWN_LINE = 'library:ownpack:';
/** A key the shelf keeps for a pack of one's own (its names are any words): a short sum of its name. */
const orderId = (id: string) => { let h = 5381; for (const ch of id) h = ((h * 33) ^ ch.codePointAt(0)!) >>> 0; return h.toString(36); };

/* no line at all (a kind with nothing in it yet) */
const NO_LINE = { key: '', kind: 'pack', name: '' } as const;

/** A line of the side bar: a new line of words, this project, the person's text looks, one of their folders, a pack. */
type Line = { key: string; kind: 'new' | 'project' | 'presets' | 'folder' | 'pack' | 'view'; name: string; group?: string; link?: MediaLink; official?: boolean;
  /** a pack of OpenFilm's own in the Community: its maker's mark beside its name, nothing else */
  mark?: boolean;
  /** the mark the Library page gives the same place (the media's This film and Library lines) */
  icon?: LucideIcon };

/* rows of a long list drawn at first, and more each time it is scrolled near its end */
const PAGE = 80;
const STICKER_PAGE = 32;
const HOVER_PREVIEW_MS = 280;

/* the text category's lines: a new line of words; the person's own (starred, presets); the library's looks (word art,
   `art:<group>` one of its groups) and its templates (`tpl:<group>`). Its motions are not here: they go on a line of
   words in the timeline, from the Text inspector */
/* a clip's motions (how it comes in, goes out, moves while shown) are not among the effects either: they are put on a
   clip from the inspector's Animation (ClipMotionSection); a camera move on a cut stays a transition */
const NEW_TEXT = 'new';
/* a namespace of the side bar shown whole: OpenFilm's own things of the category, or those got from the Community */
const OFFICIAL_ALL = '@official';
const COMMUNITY_ALL = '@community';
const GENERATE = '@generate';
/* everything of the category in the person's library (OpenFilm's own, the Community's got), and what the Community has
   of it that they have not got yet (`@get`, or one of its packs: `@get:<pack>`) */
const HAVE = '@have';
const GET = '@get';
/* 社区's packs the person bookmarked there (not saved: a bookmark is not the Library's) */
const BOOKMARKED = `${GET}:@bookmarked`;
/* 资源库's 一级 (where a kind's packs come from, as the Library page has it): all of a source's things (`@src:official`,
   `@src:creators`, `@src:mine`); all of them is HAVE, the starred STARRED */
const SRC = '@src:';
type Src = 'all' | 'star' | 'official' | 'creators' | 'mine';
/** Where a thing of the library comes from: OpenFilm's (its own, @openfilm's in the Community) or another maker's. */
const itemSource = (item: LibraryItem): Src => (!item.by || byOpenFilm(item.by) ? 'official' : 'creators');
const PRESETS = 'presets';
const ART = 'art';
const TEMPLATES = 'tpl';
type TextSection = typeof ART | typeof TEMPLATES;
/** What a thing of the text category is to its lines: the new line, a look, a template, or none (a motion). */
const textKind = (item: LibraryItem): 'new' | typeof ART | typeof TEMPLATES | null =>
  item.id === TEXT_COMPONENT ? 'new' : item.kind === 'textstyle' ? ART : item.kind === 'page' ? TEMPLATES : null;
/** The section a line of the text category is under. */
const sectionOf = (line: string): TextSection | null =>
  line === ART || line.startsWith(`${ART}:`) ? ART : line === TEMPLATES || line.startsWith(`${TEMPLATES}:`) ? TEMPLATES : null;

/* the category shown and the line picked in each, kept while the drawer closes and opens again */
const SHOWN = {
  cat: 'media' as Category, group: {} as Partial<Record<Category, string>>,
  /* the line picked in each category, by its key */
  line: {} as Partial<Record<Category, string>>,
  /* where in the Library each category was last (a line by its key, or a group), opened again from its side bar */
  library: {} as Partial<Record<Category, { line?: string; group?: string }>>,
  /* the media's 文件: the place of the person's files it was on last */
  files: undefined as string | undefined,
};
/* the line a category opens on the first time: a new line of words for the text, captions of what is said */
const firstLine = (cat: Category) => SHOWN.group[cat] ?? (cat === 'text' ? NEW_TEXT : cat === 'captions' ? 'speech' : cat === 'coverPicture' ? 'film' : '');

export interface LibraryActions {
  /** Enter or "+": a page or a sound at the playhead (a transition on the cut), a look on the clip. */
  add: (item: LibraryItem) => void;
  /** A click: tried in the viewer (null: no longer). */
  tryOut: (item: LibraryItem | null) => void;
  generation?: GenerationActions;
}


/**
 * How far the side's foot (its 32 px way out: the Resource Center, more in the Community) stands off the drawer's
 * bottom. Under the app's chat, the way back to it stands in the composer's top row (`under` less `beside`: 4 px over
 * the button, 8 px under it), and the foot's middle meets that button's middle; elsewhere 10 px over what covers it.
 */
export const footInset = (under: number, beside: number): number => (under > beside ? Math.round((under + beside) / 2 - 14) : beside + 10);

export function LibraryDrawer({ media, mediaScope, onMediaScope, onUpload, onKeep: _onKeep, onPickSaved, onAddSaved, mediaRequest, actions, tried, templateStatus, previewBar, previewPicture, dismissRef, onPreviewStart, onDownloadFailed, captions, covers, speak, recorder, onServices, projectId = null, folder = '', under = 0, beside = under, shown: isShown = true, only, browse = false, newPackRef, onView, onPicked, searchEnd }: {
  /** in the Library: a thing double-clicked opened in the asset viewer (components/viewer), among those shown with it */
  onView?: (list: Viewed[], at: number) => void;
  /** in the Library: a thing picked (a click), for its preview at the page's right */
  onPicked?: (item: LibraryItem) => void;
  /** in the Library: at the end of the search's row (the right-side preview's switch) */
  searchEnd?: React.ReactNode;
  /** in the Library: its head's 新建素材包 starts naming a new pack of the kind shown here (none for a kind that holds no files) */
  newPackRef?: React.MutableRefObject<(() => void) | null>;
  /** the media pane on the project's files or one of the person's folders (`mediaScope`), showing only `kinds` (null: all) */
  media: (kinds: readonly ResourceKind[] | null) => React.ReactNode;
  /** the project's own media, or a place of the person's shelf (lib/library-places), by its `saved/` path */
  mediaScope: string;
  onMediaScope: (next: string) => void;
  /** files of this computer put in the project (`project`) or one of the person's folders (its `saved/` path) */
  onUpload: (files: File[], into: string) => void;
  /** a file of the project kept in one of the person's folders (dropped on it) */
  onKeep: (path: string, name: string, into: string) => void;
  /** one of the person's own files starred, under the media's 收藏: taken in hand (clicked), put in the film ("+") */
  onPickSaved?: (file: WorkspaceResource | null) => void;
  onAddSaved?: (file: WorkspaceResource) => void;
  mediaRequest?: number;
  actions: LibraryActions;
  tried?: string | null;
  templateStatus: Partial<Record<string, 'failed'>>;
  previewBar: HTMLDivElement | null;
  previewPicture: HTMLDivElement | null;
  dismissRef: React.RefObject<() => boolean>;
  onPreviewStart: () => void;
  onDownloadFailed: () => void;
  /** where a caption track comes from: what is said, a file, or by hand (none: no workbench makes captions, and they are not shown) */
  captions?: CaptionsActions;
  /** a cover is open (the cover studio): its looks and its picture, and only what a cover is made with beside them */
  covers?: CoversActions;
  /** words spoken in a voice of the library, put on the film at the playhead (VoicesPane): null, or why not */
  speak?: SpeakVoice;
  /** recording from the microphone, the workbench's own so it goes on while another category is shown (RecordPane) */
  recorder?: Recorder;
  /** Settings › Services: where a voice's service is connected */
  onServices: () => void;
  /** the project shown, for its own skills */
  projectId?: string | null;
  /** its folder on this computer, told to a plugin's tab */
  folder?: string;
  /** how much of its foot the app's composer floats over: the lists run on under it, their ends scrolled clear of it
      (--drawer-under) */
  under?: number;
  /** as much beside the app's way back to the chat (over the middle only): the side bar's foot runs on down to it */
  beside?: number;
  shown?: boolean;
  /** one kind only, its bar of kinds left out (the Library page's 素材 › a kind) */
  only?: Category;
  /** browsed, not used in a film (the Library page): no 本片 or new line, nothing made; "+" opens the Assets on it */
  browse?: boolean;
}) {
  /* the captions and the covers panes, as the plugin that makes them gives them (studio/parts) */
  const CaptionsPane = usePart('drawer.captions');
  const CoversPane = usePart('drawer.covers');
  const t = useT();
  const lang = useLanguage();
  const index = useLibraryIndex(true);
  /* the community's packs and things the person added: in the library beside OpenFilm's own */
  const added = useLibraryAdded();
  /* the person's folders, the order of the side bar, OpenFilm's own packs taken out */
  const { folders, order, hidden } = useLibraryPlaces();
  /* the categories shown, in the person's order, the tabs of the plugins on among them */
  const arranged = useLibraryArrangement();
  const tabs = usePluginTabs(projectId);
  const categoryName = useCategoryName(tabs);
  const categories = arrangedCategories(withTabs(CATEGORIES, tabs), arranged)
    .filter((c) => c.on && c.id !== 'captions' && (c.id !== 'voice' || speak) && (covers ? COVER_CATEGORIES.includes(c.id) : c.id !== 'cover' && c.id !== 'coverPicture'))
    .sort((a, b) => (covers ? COVER_CATEGORIES.indexOf(a.id) - COVER_CATEGORIES.indexOf(b.id) : 0)).map((c) => c.id);
  const [shownCat, setCat] = React.useState<Category>(SHOWN.cat);
  /* one turned off while it was shown: the media in its place */
  const cat: Category = only ?? (categories.includes(shownCat) ? shownCat : categories.includes('media') ? 'media' : categories[0] ?? 'media');
  /* the plugin whose tab is shown */
  const tab = tabs.find((p) => p.id === cat);
  const [group, setGroup] = React.useState<string>(() => { const g = firstLine(only ?? SHOWN.cat); return browse && (g === NEW_TEXT || g === GENERATE) ? '' : g; });
  /* the line picked in this category, by its key (the media's is the media pane's: `mediaScope`) */
  const [lineKey, setLineKey] = React.useState<string | undefined>(SHOWN.line[only ?? SHOWN.cat]);
  const [presets, , dropPreset] = useSavedLooks();
  const [query, setQuery] = React.useState('');
  /* the source the list is narrowed to (SourceChips), all of them by default */
  const [source, setSource] = React.useState<Source | ''>('');
  const [picked, setPicked] = React.useState<string | null>(null);
  const intent = React.useRef(0);
  const tryOut = React.useRef(actions.tryOut);
  tryOut.current = actions.tryOut;
  const player = usePlayer<LibraryItem>(onDownloadFailed);
  /* the voices: the services' (each a line), the person's own, the starred; one heard plays over the picture */
  const voices = useLibraryVoices();
  const favorites = useLibraryFavorites();
  const voicePlayer = usePlayer<VoiceSample>(onDownloadFailed, (sample) => sample.voice.sample ?? sample.id, true);
  const recording = recorder?.state === 'recording';
  const [hoverVisual, setHoverVisual] = React.useState<string | null>(null);
  const hovering = React.useRef<{ id: string; timer: number } | null>(null);
  const stopHover = React.useCallback(() => {
    if (hovering.current) window.clearTimeout(hovering.current.timer);
    hovering.current = null;
    setHoverVisual(null);
  }, []);
  React.useEffect(() => {
    window.addEventListener('blur', stopHover);
    return () => { window.removeEventListener('blur', stopHover); if (hovering.current) window.clearTimeout(hovering.current.timer); hovering.current = null; };
  }, [stopHover]);
  const hoverProps = (id: string, start: () => void): LibraryHover => ({
    onPointerEnter: (e) => {
      if (!isShown || e.pointerType !== 'mouse' || e.buttons) return;
      stopHover();
      hovering.current = { id, timer: window.setTimeout(start, HOVER_PREVIEW_MS) };
    },
    onPointerLeave: () => { if (hovering.current?.id === id) stopHover(); },
  });
  const prepareCard = async (item: LibraryItem): Promise<boolean> => {
    if (item.kind !== 'group') return !mayNeedFetch(item) || isLibraryItemReady(item.id) || prepareLibraryItem(item.id);
    await prepareTemplatePreview(item);
    // An unavailable example still has its bundled preview. Insertion prepares its music separately.
    return true;
  };
  const hoverCard = (item: LibraryItem): LibraryHover => hoverProps(item.id, () => {
    const request = hovering.current;
    void prepareCard(item).then((ok) => {
      if (ok && hovering.current === request && !item.still && ['page', 'group', 'motion'].includes(item.kind)) setHoverVisual(item.id);
    });
  });
  const closePreview = React.useCallback(() => {
    intent.current += 1;
    stopHover();
    player.close();
    voicePlayer.close();
    setPicked(null);
    tryOut.current(null);
  }, [player.close, voicePlayer.close, stopHover]);
  React.useLayoutEffect(() => {
    dismissRef.current = () => {
      stopHover();
      if (!picked && !tried && !player.item && !voicePlayer.item) return false;
      closePreview();
      return true;
    };
    return () => { dismissRef.current = () => false; };
  }, [dismissRef, closePreview, stopHover, picked, tried, player.item, voicePlayer.item]);
  /* the voice-over opened while recording: on the recording */
  const show = (next: Category) => {
    SHOWN.cat = next; setCat(next); setGroup(next === 'voice' && recording ? RECORD : firstLine(next)); setLineKey(SHOWN.line[next]); setQuery(''); setSource(''); closePreview();
  };
  /* a category asked for from elsewhere (the Community's page of a thing in it): shown, as the drawer opens or after */
  const showRef = React.useRef<(asked: Revealed) => void>(() => {});
  showRef.current = (asked: Revealed) => {
    /* a line of its side bar (the text's 个人预设, a pack of one's own): shown as it would be picked there */
    if (asked.line) SHOWN.line[asked.category as Category] = asked.line;
    show(asked.category);
    if (asked.group) { SHOWN.group[asked.category] = asked.group; setGroup(asked.group); }
  };
  React.useEffect(() => {
    /* the Library page's is not the film's: asked for nothing */
    if (browse) return undefined;
    const asked = takeRevealed();
    if (asked) showRef.current(asked);
    return onRevealInLibrary((next) => { takeRevealed(); showRef.current(next); });
  }, [browse]);
  const pickGroup = (next: string) => { SHOWN.group[cat] = next; setGroup(next); setQuery(''); closePreview(); };
  React.useEffect(() => {
    if (mediaRequest == null) return;
    if (cat !== 'media') show('media');
    /* the project's files, not a namespace of the media's */
    SHOWN.group.media = ''; setGroup('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaRequest]);
  const bar = useSideways();
  const [rail, setRail] = React.useState(railWidth);
  /* the drawer closed: what was tried goes with it */
  React.useEffect(() => () => { intent.current += 1; tryOut.current(null); }, []);
  React.useLayoutEffect(() => { if (!isShown) closePreview(); }, [isShown, closePreview]);

  const q = query.trim().toLowerCase();
  /* the groups all of whose things are stills (the emoji's) */
  const stillGroups = React.useMemo(() => {
    const moving = new Set<string>();
    const seen = new Set<string>();
    for (const item of index?.items ?? []) {
      if (item.cat !== cat || !item.group) continue;
      seen.add(item.group);
      if (!item.still) moving.add(item.group);
    }
    return new Set([...seen].filter((g) => !moving.has(g)));
  }, [index, cat]);
  const stillGroup = (id: string) => stillGroups.has(id);
  /* the groups that hold only a clip's motions (In, Out, Loop): not lines here */
  const clipMotionGroups = React.useMemo(() => {
    const other = new Set<string>();
    const seen = new Set<string>();
    for (const item of index?.items ?? []) {
      if (item.cat !== cat || !item.group) continue;
      seen.add(item.group);
      if (!isClipMotion(item)) other.add(item.group);
    }
    return new Set([...seen].filter((g) => !other.has(g)));
  }, [index, cat]);
  const getting = group === GET || group.startsWith(`${GET}:`);
  /* the groups of the packs bookmarked in the Community */
  const social = useSocial();
  const bookmarked = React.useMemo(() => new Set((index?.packs ?? []).filter((p) => { const entry = packEntry(p); return entry !== null && social.saved.includes(entry); }).map((p) => p.group)),
    [index, social.saved]);
  const removedItems = useHiddenItems();
  const shown = React.useMemo(() => {
    const [section, of] = group.split(':');
    const named = (item: LibraryItem) => Object.values(item.name).some((n) => n?.toLowerCase().includes(q)) || item.tags?.some((tag) => tag.toLowerCase().includes(q));
    return (index?.items ?? []).filter((item) => {
      if (item.cat !== cat || isClipMotion(item) || hidden.includes(packKey(item.group))) return false;
      /* 社区: the Community's not got yet; anywhere else: what is in the library */
      const got = inLibrary(item, added);
      if (getting ? !item.by || got : !got) return false;
      /* one the person took out of the pack (right-click › 删除): not theirs any more, the pack's details put it back */
      if (!getting && removedItems.includes(item.id)) return false;
      const text = cat === 'text' ? textKind(item) : null;
      if (cat === 'text' && !text) return false;
      /* a part of a pack (its 二级): the things it names */
      if (group.includes('#') && !getting) {
        const at = group.indexOf('#');
        const pack = (index?.packs ?? []).find((p) => p.group === group.slice(0, at).replace(/^(?:art|tpl):/, '')) as (LibraryPack & { sections?: { id: string; items: string[] }[] }) | undefined;
        return Boolean(pack?.sections?.find((sec) => sec.id === group.slice(at + 1))?.items.includes(item.id));
      }
      if (getting) return (cat !== 'text' || text === ART || text === TEMPLATES)
        && (group === GET || (group === BOOKMARKED ? bookmarked.has(item.group) : item.group === group.slice(GET.length + 1))) && (!q || named(item));
      if (q) return named(item);
      if (group === HAVE) return cat !== 'text' || text === ART || text === TEMPLATES;
      if (group.startsWith(SRC)) return (cat !== 'text' || text === ART || text === TEMPLATES) && itemSource(item) === group.slice(SRC.length);
      /* the starred of this category, whatever their groups */
      if (group === STARRED) return favorites.includes(item.id);
      /* a namespace whole: OpenFilm's own, or the Community's got (the text's looks and templates, not its new line) */
      if (group === OFFICIAL_ALL || group === COMMUNITY_ALL) return Boolean(item.by) === (group === COMMUNITY_ALL) && (cat !== 'text' || text === ART || text === TEMPLATES);
      /* the text's looks or templates: OpenFilm's own all (a section alone), or a pack's */
      if (cat === 'text') return text === section && (of ? item.group === of : !item.by);
      return item.group === group;
    }).sort((a, b) => Number(Boolean(a.still)) - Number(Boolean(b.still)));
  }, [index, cat, q, group, added, hidden, favorites, getting, bookmarked, removedItems]);
  /* the person's own files starred: under the media's 收藏, beside the library's things starred */
  const mineStarred = false;
  const starredListing = useSavedListing(mineStarred && isShown, true, { view: 'starred' });
  const starredFiles = React.useMemo(() => (mineStarred ? [...starredListing.pages, ...starredListing.files] : [])
    .filter((f) => !q || f.name.toLowerCase().includes(q)), [mineStarred, starredListing, q]);
  const sources = React.useMemo(() => sourcesIn([...shown.map(sourceOf), ...(starredFiles.length ? ['mine' as const] : [])]), [shown, starredFiles]);
  const items = React.useMemo(() => source && sources.includes(source) ? shown.filter((item) => sourceOf(item) === source) : shown, [source, sources, shown]);
  const mineItems = source && sources.includes(source) && source !== 'mine' ? [] : starredFiles;
  /* clips saved as a preset of text (the editor's "Add to my presets"): the bundles of the text's presets pack */
  const presetPack = useOwnPacks('text').find((p) => p.presets) ?? null;
  const presetListing = useSavedListing(cat === 'text' && group === PRESETS && isShown && Boolean(presetPack), true, { at: presetPack ? presetPack.path.slice(SAVED.length + 1) : '' });
  const presetClips = React.useMemo(() => (presetPack ? [...presetListing.pages, ...presetListing.files].filter((f) => f.bundle) : []), [presetPack, presetListing]);
  const presetItems = React.useMemo(() => presets.map((p, i): LibraryItem => ({
    id: `presets/${p.id}`, cat: 'text', group: PRESETS, kind: 'textstyle',
    name: { en: t('assetDrawer.textPreset').replace('{n}', String(i + 1)) }, vars: p.vars,
  })), [presets, t]);
  const pickedItem = picked ? index?.items.find((i) => i.id === picked) ?? presetItems.find((i) => i.id === picked) : null;
  /* what of it still needs fetching (a sound, a piece of music, a template's music): its download shown first, then "+" */
  const hereOf = useLibraryHere();
  const cardHere = (item: LibraryItem): HereState => {
    const asset = hereOf(item.id);
    if (item.kind !== 'group') return asset;
    const example = hereOf(templateExamplePath(item));
    if (asset === 'fetching' || example === 'fetching') return 'fetching';
    return templateStatus[item.id] ?? (example === 'missing' ? 'missing' : 'here');
  };
  const pick = (item: LibraryItem) => {
    onPicked?.(item);
    /* a media file of the Community's: picked and fetched (it goes in with "+" or a drag), nothing tried over the picture */
    if (item.kind === 'file') {
      setPicked(item.id);
      if (mayNeedFetch(item) && !isLibraryItemReady(item.id)) void prepareLibraryItem(item.id).then((ok) => { if (!ok) onDownloadFailed(); });
      return;
    }
    if (item.kind === 'sound') {
      setPicked(item.id);
      onPreviewStart();
      return;
    }
    if (!previewBar) { setPicked(item.id); return; }
    const state = cardHere(item);
    if (picked === item.id && state === 'fetching') return;
    if (tried === item.id && item.cat !== 'transition' && state !== 'failed') { closePreview(); return; }
    const round = ++intent.current;
    setPicked(item.id);
    onPreviewStart();
    if (item.kind !== 'group' && (!mayNeedFetch(item) || isLibraryItemReady(item.id))) { tryOut.current(item); return; }
    tryOut.current(null);
    void prepareCard(item).then((ok) => {
      if (round !== intent.current) return;
      if (ok) tryOut.current(item);
      else onDownloadFailed();
    });
  };
  /* prepare any required assets before adding */
  const addWhenHere = (it: LibraryItem) => {
    closePreview();
    if (!mayNeedFetch(it) || isLibraryItemReady(it.id)) { actions.add(it); return; }
    void prepareLibraryItem(it.id).then((ok) => { if (ok) actions.add(it); else onDownloadFailed(); });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, button, [role="slider"]') || !pickedItem) return;
    if (e.key === 'Escape') { e.preventDefault(); closePreview(); }
    if (e.key === 'Enter') { e.preventDefault(); addWhenHere(pickedItem); }
  };

  /* OpenFilm's own groups of this category (each a pack of the library), the moving ones before the stills; a group its
     things name that the index does not list is a pack too, by its id, so nothing of the library is out of reach */
  const listed = index?.groups[cat as LibraryCategory] ?? [];
  const unlisted = [...new Set((index?.items ?? []).filter((it) => it.cat === cat && !it.by && it.group && !isClipMotion(it)).map((it) => it.group))]
    .filter((id) => !listed.some((g) => g.id === id));
  const own = [...listed.filter((g) => !g.by && !clipMotionGroups.has(g.id)).map((g) => ({ id: g.id, name: nameOf(g.name, lang) })),
    ...unlisted.map((id) => ({ id, name: id }))]
    .sort((a, b) => Number(stillGroup(a.id)) - Number(stillGroup(b.id)));
  /* the community's packs added (one the index does not list, by its id) */
  const addedPacks = [...listed
    .filter((g) => g.by && (index?.items ?? []).some((it) => it.cat === cat && it.group === g.id && inLibrary(it, added)))
    .map((g) => ({ id: g.id, name: nameOf(g.name, lang), mark: byOpenFilm(g.by) })),
    ...[...new Set((index?.items ?? []).filter((it) => it.cat === cat && it.by && it.group && inLibrary(it, added)).map((it) => it.group))]
      .filter((id) => !listed.some((g) => g.id === id)).map((id) => ({ id, name: id }))];
  /* a kind the Community has: more of it found there, and a thing's page there (its preview, its pack) */
  const inCommunity = (FEATURE_KINDS as readonly string[]).includes(cat);
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null);
  /* the side bar's own: a line's menu (or the "+" one), a folder being renamed, one being made */
  const [railMenu, setRailMenu] = React.useState<{ x: number; y: number; flipTo?: number; items: ContextMenuItem[] } | null>(null);
  const [, setRenaming] = React.useState<string | null>(null);
  const [making, setMaking] = React.useState(false);
  const [gone, setGone] = React.useState<Line | null>(null);
  const uploadRef = React.useRef<HTMLInputElement>(null);
  const onListMenu = (e: React.MouseEvent) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-library-card], [data-library-audio]');
    const thing = id?.dataset.libraryCard ?? id?.dataset.libraryAudio;
    const item = thing ? index?.items.find((it) => it.id === thing) : undefined;
    if (!item) return;
    /* the Library: the person's library made to measure: kept as a favourite, or taken out of its pack */
    if (browse) {
      const kept = favorites.includes(item.id);
      e.preventDefault();
      setMenu({ x: e.clientX, y: e.clientY, items: [
        { id: 'favorite', label: t(kept ? 'assetDrawer.unstar' : 'assetDrawer.star'), icon: <Star size={14} />, onSelect: () => toggleFavorite(item.id) },
        { id: 'remove', label: t('assetDrawer.removeItem'), icon: <Trash2 size={14} />, danger: true, onSelect: () => { void hideItems([item.id], true); setNotice(t('assetDrawer.itemRemoved')); } },
      ] });
      return;
    }
    /* a media file of the Community's: kept as a file of the person's own too (a copy, theirs to change) */
    const keep = item.kind === 'file' ? saveToEntry(folders, { id: 'save', label: t('saved.add'), many: t('saved.addTo'), icon: <BookmarkPlus size={14} />,
      pick: (into) => keepInMine(`${BUILT_IN}/${item.id}`, into, nameOf(item.name, lang)) }) : [];
    const details = inCommunity ? [{ id: 'details', label: t('assetDrawer.seeDetails'),
      onSelect: () => openPlugins({ line: `kind:${cat as LibraryCategory}`, page: `asset:${item.id}` }) }] : [];
    if (!keep.length && !details.length) return;
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, items: [...keep, ...details] });
  };
  /* a thing of the library copied into one of the person's folders, said once it is there */
  const keepInMine = (from: string, into: string, name?: string) => {
    void copyFromLibrary(from, into, name).then(
      () => setNotice(t('saved.added').replace('{n}', '1').replace('{place}', folders.find((f) => f.path === into)?.name ?? '')),
      (error: unknown) => setNotice(error instanceof Error ? error.message : String(error)));
  };
  /* the text category's groups, word art or templates by what they hold */
  const textGroups = React.useMemo(() => {
    const of = { [ART]: new Set<string>(), [TEMPLATES]: new Set<string>() };
    for (const item of index?.items ?? []) {
      const kind = item.cat === 'text' ? textKind(item) : null;
      if (kind === ART || kind === TEMPLATES) of[kind].add(item.group);
    }
    const named = (ids: Set<string>) => (index?.groups.text ?? []).filter((g) => ids.has(g.id)).map((g) => ({ id: g.id, name: nameOf(g.name, lang), by: g.by }));
    return { [ART]: named(of[ART]), [TEMPLATES]: named(of[TEMPLATES]) };
  }, [index, lang]);
  const railNav = React.useRef<HTMLElement>(null);
  /* the side bar's lines: first what is the person's here (a new line of words, this project, their looks), then their
     folders and the packs as one list in their order */
  /* the media's side bar is where the person's files are (this project, their folders); every other category's is its
     groups, in folding sections (OpenFilm's, the Community's added packs; the text's looks and templates) */
  const sectioned = cat !== 'media' && cat !== 'voice' && cat !== 'captions' && cat !== 'cover' && cat !== 'coverPicture';
  const head: Line[] = [
    ...(cat === 'text' && !browse ? [{ key: NEW_TEXT, kind: 'new' as const, name: t('assetDrawer.textNew') }] : []),
    ...(sectioned || browse ? [] : [{ key: 'project', kind: 'project' as const, name: t('assetDrawer.railImport'), ...(cat === 'media' ? { icon: Clapperboard } : {}) }]),
    ...(cat === 'text' ? [{ key: PRESETS, kind: 'presets' as const, name: t('assetDrawer.textPresets') }] : []),
  ];
  const packs: Line[] = cat === 'text'
    ? [ART, TEMPLATES].flatMap((section) => textGroups[section as TextSection]
      /* OpenFilm's own text is under 官方 as its looks and its templates, not pack by pack: the Community's packs got */
      .filter((g) => g.by && (added.includes(g.id) || (index?.items ?? []).some((it) => it.cat === 'text' && it.group === g.id && inLibrary(it, added))))
      .map((g) => ({ key: packKey(g.id), kind: 'pack' as const, name: g.name, group: `${section}:${g.id}` })))
    /* the media's too: OpenFilm's own packs of footage, pictures and sounds, and the Community's got (lines under 社区,
       not copies in 我的; one is kept there as well from its menu or by a drag) */
    : [...own.map((g) => ({ key: packKey(g.id), kind: 'pack' as const, name: g.name, group: g.id, official: true })),
      ...addedPacks.map((g) => ({ key: packKey(g.id), kind: 'pack' as const, name: g.name, group: g.id, ...('mark' in g && g.mark ? { mark: true } : {}) }))];
  const packsShown = packs.filter((p, i) => !hidden.includes(p.key) && packs.findIndex((o) => o.key === p.key) === i);
  /* the person's folders (the media's 我的), in their order; a category's packs (under 官方 and 社区) */
  const movable = sectioned ? packsShown : inOrder(
    folders.map((f): Line => ({ key: f.path, kind: 'folder', name: f.name, icon: f.link ? HardDrive : Folder, ...(f.link ? { link: f.link } : {}) })),
    (line) => line.key, order);
  /* the packs of a category, under its namespaces: OpenFilm's own (官方), those got from the Community (社区) */
  const communityPacks = packsShown.filter((p) => !p.official);
  /* the other projects folded until opened (a person has many) */
  const [folded, setFolded] = React.useState<Record<string, boolean>>(() => ({ [`media:${OTHER_PROJECTS}`]: true, ...readFolded() }));
  const fold = (id: string, closed?: boolean) => setFolded((was) => { const next = { ...was, [`${cat}:${id}`]: closed ?? !was[`${cat}:${id}`] }; keepFolded(next); return next; });
  /* the Library's own places in the media's side bar, as its page has them (components/LibraryPage): All, Recently
     added, every collection (the smart ones too); the media pane shows them as it shows a folder (shell/library) */
  const libraryViews: Line[] = cat === 'media' ? [
    { key: 'library:all', kind: 'view', name: t('assetDrawer.all'), icon: LayoutGrid },
    { key: 'library:recent', kind: 'view', name: t('desktopNavigation.libRecent'), icon: Clock },
    { key: 'library:starred', kind: 'view', name: t('desktopNavigation.libStarred'), icon: Star },
  ] : [];
  /* the person's own packs (资源库 › 我的), the media's for now */
  /* the person's own packs of this kind (lib/own-packs): each a line, its parts (its folders) lines under it; the media
     pane shows what one holds (shell/library's `library:ownpack:<pack>[/<part>]`) */
  const ownAll = useOwnPacks(cat);
  /* the pack the text's presets of clips are kept in (lib/own-packs presetsPack) is shown in 个人预设, no line of its own */
  const ownOfKind = React.useMemo(() => (cat === 'text' ? ownAll.filter((p) => !p.presets) : ownAll), [cat, ownAll]);
  const minePacks: Line[] = ownOfKind.map((pack): Line => ({ key: `${OWN_LINE}${pack.id}`, kind: 'view', name: packTitle(pack, lang), icon: Package }));
  const partLines: Line[] = ownOfKind.flatMap((pack) => pack.parts.map((part): Line => ({ key: `${OWN_LINE}${pack.id}/${part}`, kind: 'view', name: part })));
  /* the media's other projects (lib/other-projects), each a line: its files looked at, one added copied in first */
  const others = useOtherProjects(projectId, cat === 'media' && !browse && Boolean(projectId));
  /* the media's only: the projects once read stay read, and no other kind has them */
  const otherLines: Line[] = cat === 'media' && !browse ? (others ?? []).map((p): Line => ({ key: `other:${p.id}`, kind: 'view', name: p.name, icon: Folder })) : [];
  const lines = [...head, ...libraryViews, ...minePacks, ...partLines, ...otherLines, ...movable];
  /* the parts a pack names (its 二级: pack.json's optional sections, each its things), by its line */
  type Part = { id: string; name: string; items: string[] };
  const partsOf = (line: Line): Part[] => {
    const id = line.group?.replace(/^(?:art|tpl):/, '');
    const pack = (index?.packs ?? []).find((p) => p.group === id) as (LibraryPack & { sections?: { id: string; name: LibraryItem['name']; items: string[] }[] }) | undefined;
    return (pack?.sections ?? []).map((sec) => ({ id: sec.id, name: nameOf(sec.name, lang), items: sec.items }));
  };
  /* the voice-over and the captions have lines of their own, not the library's folders */
  const ownLines = cat === 'voice' || cat === 'captions' || cat === 'cover' || cat === 'coverPicture';
  /* the line picked: the media's is the media pane's; elsewhere the one picked last, else the first pack */
  const picking = cat === 'media' ? mediaScope : lineKey;
  /* (browsed, the media has no 本片: its first pack) */
  const current = lines.find((line) => line.key === picking)
    ?? (cat === 'media' ? head[0] ?? packsShown[0] ?? minePacks[0] : lines.find((line) => line.kind === 'new') ?? movable.find((line) => line.kind === 'pack') ?? head[0])
    ?? NO_LINE;
  /* the media's files (this project's, a folder of the person's), unless one of its namespaces is shown (`group`) */
  const ownShown = !ownLines && (current.kind === 'project' || current.kind === 'folder' || current.kind === 'view') && !(cat === 'media' && group !== '');
  /* a namespace shown whole (or the text's looks or templates, OpenFilm's): no line in it lit */
  const wholeShown = group === STARRED || group === GENERATE || group === HAVE || getting || group.startsWith(SRC) || group === OFFICIAL_ALL || group === COMMUNITY_ALL || (cat === 'text' && (group === ART || group === TEMPLATES));
  const lineOn = (line: Line) => !(q && !ownShown) && (cat === 'media'
    ? (line.kind === 'pack' ? group === line.group : group === '' && line.key === current.key)
    : line.key === current.key && !(sectioned && wholeShown));
  const pickLine = (line: Line) => {
    SHOWN.line[cat] = line.key; setLineKey(line.key);
    if (line.kind === 'project' || line.kind === 'folder' || line.kind === 'view') { onMediaScope(line.key); pickGroup(''); }
    else pickGroup(line.kind === 'new' ? NEW_TEXT : line.kind === 'presets' ? PRESETS : line.group ?? '');
  };
  /* in the Library: the pack picked last is gone (one of the person's own taken away): the first one picked instead,
     its things shown (not an empty page with nothing lit); only once the packs are known */
  const stale = browse && Boolean(picking) && !lines.some((line) => line.key === picking) && current !== NO_LINE
    && Boolean(index) && (!(picking ?? '').startsWith(OWN_LINE) || ownPacksKnown());
  React.useEffect(() => { if (stale) pickLine(current); }, [stale]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the side bar as namespaces (all but the media's): a box picks, or opens to the lines it holds */
  type RailNode = { key: string; name: string; on?: boolean; onPick?: () => void; line?: Line; children?: RailNode[]; grip?: boolean;
    /** whose, said after its name (only when another pack of the side has the same name) */ by?: string;
    /** its maker took it out of the Community: said on its line (it still works, no longer updates) */ retired?: boolean;
    /** said under the pointer after a moment (its name, whose, how many) */ tip?: string };
  const railPick = (id: string): RailNode => ({ key: id || 'all', name: '', on: group === id && !(q && id !== RECORD), onPick: () => pickGroup(id) });
  const generationCategory = !browse && actions.generation && GENERATABLE.find((value) => value === cat);
  const generationNode = { ...railPick(GENERATE), name: t('assetGeneration.title') };
  const ofLine = (line: Line): RailNode => ({ key: line.key, name: line.name, on: lineOn(line), onPick: () => pickLine(line), line });
  /* the voice-over's own: the person's (recording, then their voices cloned), the starred, the services */
  const inMine = cat === 'voice' && (group === MY_VOICES || group === RECORD);
  /* a category's namespaces: OpenFilm's own (shown only when it has some), then the Community's (always: the way to
     get more); each box shows all it holds, its lines below it one pack each */
  /* nothing is built in (0.5.0): OpenFilm's own are @openfilm's packs among the Community's */
  const spaces: RailNode[] = [
    { ...railPick(COMMUNITY_ALL), key: 'community', name: t('assetDrawer.railCommunity'), children: communityPacks.map(ofLine) },
  ];
  const nodes: RailNode[] = cat === 'voice' ? [
    { ...railPick(STARRED), name: t('assetDrawer.favorites') },
    ...(generationCategory ? [generationNode] : []),
    { key: 'mine', name: t('assetDrawer.railMine'), on: inMine && !q, onPick: () => pickGroup(MY_VOICES) },
    { key: 'services', name: t('assetDrawer.railServices'), children: [
      { ...railPick(''), name: t('assetDrawer.all') },
      ...(voices?.providers ?? []).map((s) => ({ ...railPick(s.id), name: providerName(s, lang) })),
    ] },
  ] : cat === 'cover' ? [
    { ...railPick(''), name: t('covers.allLooks') },
    ...(covers?.looks?.categories ?? []).map((c) => ({ ...railPick(c.id), name: nameOf(c.name, lang) })),
  ] : cat === 'coverPicture' ? [
    { ...railPick('film'), name: t('covers.fromFilm') },
    { ...railPick('local'), name: t('covers.fromLocal') },
    { ...railPick('color'), name: t('covers.fromColor') },
    { ...railPick('ai'), name: t('covers.fromAi') },
  ] : cat === 'captions' ? [
    { ...railPick('speech'), name: t('assetDrawer.captionsFromSpeech') },
    ...(generationCategory ? [generationNode] : []),
    { ...railPick('file'), name: t('assetDrawer.captionsFromFile') },
    { ...railPick('hand'), name: t('assetDrawer.captionsByHand') },
  ] : [
    /* the same order in every category: (the text's new line), 收藏, (the text's 我的: its looks saved), 官方, 社区 */
    ...head.filter((l) => l.kind === 'new').map(ofLine),
    { ...railPick(STARRED), name: t('assetDrawer.favorites') },
    ...(generationCategory ? [generationNode] : []),
    ...head.filter((l) => l.kind === 'presets').map((l) => ({ ...ofLine(l), name: t('assetDrawer.railMine') })),
    ...spaces,
  ];

  /* the line shown is the pack's or the folder's it says (as the drawer opens, as the category changes) */
  React.useEffect(() => {
    if (ownLines || wholeShown) return;
    if ((current.kind === 'project' || current.kind === 'folder' || current.kind === 'view') && mediaScope !== current.key) onMediaScope(current.key);
    const want = current.kind === 'pack' ? current.group ?? '' : current.kind === 'new' ? NEW_TEXT : current.kind === 'presets' ? PRESETS : null;
    if (want != null && want !== group && !group.startsWith(`${want}#`)) { SHOWN.group[cat] = want; setGroup(want); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.key, cat]);
  const makeFolder = async (raw: string) => {
    const name = safeName(raw);
    if (!name) return;
    if (await savedActions.newFolder(`${SAVED}/${name}`) === 'ok') pickLine({ key: `${SAVED}/${name}`, kind: 'folder', name });
  };
  /* a line's menu: a folder of the person's renamed, shown in the file manager, taken away (a linked one: its link
     only), sent to the Community; a pack taken out of the library (the Community's go back to it) */
  const lineMenu = (line: Line): ContextMenuItem[] => ownOf(line) ? (() => {
    const pack = ownOf(line)!;
    return [
      { id: 'rename', label: t('assets.rename'), icon: <Pencil size={14} />, onSelect: () => setNaming({ what: 'rename', id: pack.id }) },
      { id: 'details', label: t('assetDrawer.packDetails'), icon: <Info size={14} />, onSelect: () => { const f = factsOf(line); if (f) setDetails(f); } },
      /* made in the Library only (the chat's Assets is for using) */
      ...(browse ? [{ id: 'part', label: t('assetDrawer.newPart'), icon: <FolderOpen size={14} />, onSelect: () => setNaming({ what: 'part', id: pack.id }) }] : []),
      { id: 'reveal', label: t('projects.revealFolder'), icon: <FolderOpen size={14} />, onSelect: () => savedActions.reveal(pack.path) },
      /* shared as it is: the Community's own kind of pack */
      { id: 'share', label: t('assetDrawer.sharePackOne'), icon: <Upload size={14} />, onSelect: () => askShare([pack.path]) },
      { id: 'delete', label: t('libraryPage.trash'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void savedActions.remove(pack.path) },
    ];
  })() : line.kind === 'view' && line.key.startsWith(OWN_LINE) ? [
    { id: 'reveal', label: t('projects.revealFolder'), icon: <FolderOpen size={14} />, onSelect: () => savedActions.reveal(`${OWN_PACKS}/${line.key.slice(OWN_LINE.length)}`) },
    { id: 'delete', label: t('libraryPage.trash'), icon: <Trash2 size={14} />, danger: true, onSelect: () => void savedActions.remove(`${OWN_PACKS}/${line.key.slice(OWN_LINE.length)}`) },
  ] : line.kind === 'folder' ? [
    ...(studioHost?.conversations ? [{ id: 'library', label: t('assetDrawer.manageInLibrary'), icon: <LibraryBig size={14} />, onSelect: () => sideHistory.open({ page: 'library', place: line.key, at: '' }) }] : []),
    { id: 'rename', label: t('assets.rename'), icon: <Pencil size={14} />, onSelect: () => setRenaming(line.key) },
    { id: 'reveal', label: t('projects.revealFolder'), icon: <FolderOpen size={14} />, onSelect: () => savedActions.reveal(line.key, Boolean(line.link)) },
    /* a folder of the person's own: its media files, shared with the Community as a pack */
    { id: 'publish', label: t('assetDrawer.shareToCommunity'), icon: <Upload size={14} />, onSelect: () => askShare([line.key]) },
    { id: 'delete', label: t(line.link ? 'resourceCenter.removeLink' : 'assets.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => setGone(line) },
  ] : line.kind === 'pack' ? [
    /* named for the person alone (the pack keeps its own name: its details say it, and put it back) */
    ...(line.group ? [{ id: 'rename', label: t('assets.rename'), icon: <Pencil size={14} />, onSelect: () => setNaming({ what: 'alias', id: line.group!.replace(/^(?:art|tpl):/, '') }) }] : []),
    { id: 'details', label: t('assetDrawer.packDetails'), icon: <Info size={14} />, onSelect: () => { const f = factsOf(line); if (f) setDetails(f); } },
    /* the Community's packs only: OpenFilm's own are not in the Community (they are its 官方) */
    ...(inCommunity && !line.official ? [{ id: 'community', label: t('assetDrawer.seeInCommunity'), icon: <Community size={14} />, onSelect: () => openPlugins({ line: `kind:${cat as LibraryCategory}` }) }] : []),
    /* a pack of the Community's media: its files kept as a folder of the person's own too */
    ...(cat === 'media' && !line.official && line.group ? [{ id: 'save', label: t('assetDrawer.saveToMine'), icon: <BookmarkPlus size={14} />,
      onSelect: () => { const id = line.group!; void savePack(id, lang).then((path) => { refreshSaved(); setNotice(t('saved.added').replace('{n}', '1').replace('{place}', path.split('/').at(-1) ?? '')); },
        (error: unknown) => setNotice(error instanceof Error && error.message !== 'failed' ? error.message : t('assetDrawer.mediaSaveFailed'))); } }] : []),
    { id: 'remove', label: t('assetDrawer.removePack'), icon: <Trash2 size={14} />, onSelect: () => { if (line.official) void shelfActions.hide(line.key, true); else setAdded(line.key.slice(5), false); } },
  ] : [];
  /* where "Upload files…" puts them: the folder or the project shown, else the project */
  const uploadInto = ownShown && current.kind !== 'view' ? current.key : 'project';
  const kindName = categoryName(cat);
  const [notice, setNotice] = React.useState('');
  /* square cards for the looks (and the person's), wide ones for the templates */
  const textSquare = cat === 'text' && (sectionOf(group) === ART || group === PRESETS || group === NEW_TEXT);
  const askMusic = studioHost?.ask;
  const groupName = (id: string) => own.find((g) => g.id === id)?.name ?? '';
  const dragProps = (item: LibraryItem) => ({ onDragStart: dragOf(item, nameOf(item.name, lang)), onDragEnd: () => clearResourceDrag() });
  /* a long list (thousands of sounds) is drawn a page at a time, from its top again when what it lists changes */
  const pageSize = cat === 'sticker' ? STICKER_PAGE : PAGE;
  const pageKey = JSON.stringify([cat, group, query, source]);
  const [page, setPage] = React.useState({ key: pageKey, count: pageSize });
  const drawn = page.key === pageKey ? page.count : pageSize;
  const list = React.useRef<HTMLDivElement>(null);
  const nextPage = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
    setPage((prior) => prior.key === pageKey ? prior : { key: pageKey, count: pageSize });
  }, [pageKey, pageSize]);
  React.useEffect(() => {
    if (!isShown || drawn >= items.length || !list.current || !nextPage.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        observer.disconnect();
        setPage({ key: pageKey, count: drawn + pageSize });
      }
    }, { root: list.current, rootMargin: `0px 0px ${cat === 'sticker' ? 120 : 600}px` });
    observer.observe(nextPage.current);
    return () => observer.disconnect();
  }, [isShown, cat, drawn, items.length, pageKey, pageSize]);
  React.useEffect(() => {
    if (!isShown) return;
    const visible = items.slice(0, drawn);
    askHere([...visible.filter(mayNeedFetch).map((i) => i.id),
      ...visible.filter((i) => i.kind === 'group').map(templateExamplePath)]);
  }, [isShown, items, drawn]);

  /* the side bar of every kind but the voice-over's, the captions' and the cover's (internal/community-library-assets.md):
     its own first (the media's 本片, the text's new line), the starred, making some, then a line for each pack the
     person has (OpenFilm's, others', their own), each opening to the parts its pack names (二级), and at its end the
     Community (what it has of this kind not got yet). The Library page's 素材 is this same side, browsed. */
  const place: 'community' | 'other' = getting ? 'community' : 'other';
  /* the Community's packs of this kind not got yet (社区's chips) */
  const morePacks = (() => {
    const ids = new Set<string>();
    for (const it of index?.items ?? []) {
      if (it.cat !== cat || !it.by || !it.group || isClipMotion(it) || inLibrary(it, added)) continue;
      if (cat === 'text' && textKind(it) !== ART && textKind(it) !== TEMPLATES) continue;
      ids.add(it.group);
    }
    return [...ids].map((id) => { const g = listed.find((x) => x.id === id); return { id, name: g ? nameOf(g.name, lang) : id }; });
  })();
  /* a pack of the Community got: in the side bar, shown */
  const getPack = (id: string) => {
    setAdded(id, true);
    const first = (index?.items ?? []).find((it) => it.cat === cat && it.group === id);
    const at = cat === 'text' && first ? `${textKind(first)}:${id}` : id;
    SHOWN.line[cat] = packKey(id); setLineKey(packKey(id));
    pickGroup(at);
    setNotice(t('assetDrawer.gotToLibrary'));
  };
  /* "+" on a thing of the Community not got yet: got (its pack, or it alone), then put in the film */
  const takeIn = (it: LibraryItem) => {
    if (it.by && !inLibrary(it, added)) setAdded(it.group || it.id, true);
    addWhenHere(it);
  };
  const presetsLine = head.find((l) => l.kind === 'presets');
  /* 一级: each pack, a line of the side (pressed, all of it); its 二级 (the parts it names, if it names any) under it in
     the side, as CapCut's filter library has them: no 全部 among them, the pack's own line is all of it (River, 2026-11-25) */
  const packNode = (line: Line, name = line.name): RailNode => {
    const parts = partsOf(line);
    const whole = lineOn(line) && !group.includes('#');
    return {
      key: line.key, name, line, on: whole, onPick: () => pickLine(line),
      ...(parts.length ? { children: [
        ...parts.map((part) => ({ key: `${line.key}#${part.id}`, name: part.name, on: group === `${line.group}#${part.id}`,
          onPick: () => { pickLine(line); SHOWN.group[cat] = `${line.group}#${part.id}`; setGroup(`${line.group}#${part.id}`); } })),
      ] } : {}),
    };
  };
  /* above the packs: the kind's own (本片, the new line), the starred, making some */
  /* the media's: this film's (导入), the starred, the Library's files, the other projects' (folded, one line each) */
  const libraryLine = libraryViews.find((l) => l.key === 'library:all');
  const railTop: RailNode[] = [
    ...head.filter((l) => l.kind === 'project' || l.kind === 'new').map(ofLine),
    { ...railPick(STARRED), name: t('assetDrawer.favorites') },
    ...(cat === 'media' && !browse && libraryLine ? [{ ...ofLine(libraryLine), name: t('assetDrawer.railLibrary') }] : []),
    ...(otherLines.length ? [{ key: OTHER_PROJECTS, name: t('assetDrawer.otherProjects'), children: otherLines.map(ofLine) }] : []),
    ...(generationCategory ? [generationNode] : []),
  ];
  /* the packs, every one a line however it came (OpenFilm's, others' from the Community, the person's own), in the
     order the person dragged them to (OpenFilm's, others', their own until then); kept by a key the shelf keeps */
  const packOrder = (line: Line) => (line.kind === 'pack' ? line.key : line.kind === 'presets' ? 'pack:mine/presets' : `pack:mine/${orderId(line.key.slice(OWN_LINE.length))}`);
  const ownOf = (line: Line) => (line.key.startsWith(OWN_LINE) && !line.key.slice(OWN_LINE.length).includes('/') ? ownOfKind.find((p) => p.id === line.key.slice(OWN_LINE.length)) ?? null : null);
  /* one of the person's own: its parts (its folders) under it; its own line all of it */
  const ownNode = (line: Line): RailNode => {
    const pack = ownOf(line);
    const parts = partLines.filter((l) => l.key.startsWith(`${line.key}/`));
    return { ...ofLine(line), ...(pack && parts.length ? { children: parts.map(ofLine) } : {}) };
  };
  /* a pack's facts: whose, how many, its version and licence, where it came from, its own name and the one shown (the
     person may name others' packs as they like, for themselves: prefs' packNames, by the pack's id) */
  const packNames = usePackNames();
  type PackFacts = { id: string; mine: boolean; by: string; count: number; version?: number | undefined; license?: string | undefined;
    source: 'official' | 'community' | 'mine'; original: string; shown: string; renamed: boolean;
    /** its things the person took out (right-click › 删除), put back from its details */ removed?: string[];
    /** got from the Community, which no longer has it (its maker took it out): it still works, no longer updates */ retired?: boolean };
  const factsOf = (line: Line): PackFacts | null => {
    const mine = ownOf(line);
    if (mine) {
      const name = packTitle(mine, lang);
      return { id: mine.id, mine: true, by: '', count: mine.count, version: mine.version, source: 'mine', original: name, shown: name, renamed: false };
    }
    if (line.kind !== 'pack' || !line.group) return null;
    const id = line.group.replace(/^(?:art|tpl):/, '');
    const pack = (index?.packs ?? []).find((p) => p.group === id);
    const by = pack?.by ?? listed.find((g) => g.id === id)?.by ?? (line.official ? 'openfilm' : '');
    const count = pack?.count ?? (index?.items ?? []).filter((it) => it.cat === cat && it.group === id).length;
    const given = packNames[id];
    const removed = (index?.items ?? []).filter((it) => it.cat === cat && it.group === id && removedItems.includes(it.id)).map((it) => it.id);
    return { id, mine: false, by, count, version: pack?.version, license: pack?.license, source: line.official || byOpenFilm(by) ? 'official' : 'community',
      original: line.name, shown: given ?? line.name, renamed: Boolean(given), removed,
      retired: Boolean(pack?.retired) };
  };
  const [details, setDetails] = React.useState<PackFacts | null>(null);
  React.useEffect(() => {
    if (!details) return undefined;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); setDetails(null); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [details]);
  /* a pack's details (its right-click's 详情): whose (their page a click away), its version, how many, its licence,
     where it came from; a pack the person named for themselves: its own name, and the way back to it */
  const detailsBox = details ? (() => {
    const by = details.by || (details.mine ? t('assetDrawer.source_mine') : '');
    const row = (label: string, value: React.ReactNode) => <><dt className="text-[var(--text-muted)]">{label}</dt><dd className="m-0 min-w-0 text-right text-[var(--text)]">{value}</dd></>;
    return createPortal(
      <div role="dialog" aria-modal="true" aria-label={details.shown} data-pack-details={details.id}
        onMouseDown={(e) => { if (e.target === e.currentTarget) setDetails(null); }}
        className="fixed inset-0 z-[400] grid place-items-center bg-[var(--dialog-shade)] p-6">
        <div className="w-[min(380px,100%)] rounded-[14px] border border-[var(--dialog-line)] bg-[var(--dialog-bg)] p-5 shadow-[var(--dialog-shadow)]">
          <div className="flex items-start gap-2">
            <h3 className="m-0 min-w-0 flex-1 truncate text-[15px] font-semibold text-[var(--text)]">{details.shown}</h3>
            <button type="button" aria-label={t('switcher.close')} onClick={() => setDetails(null)} className="-mr-1.5 -mt-1 grid h-7 w-7 shrink-0 place-items-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><X size={15} /></button>
          </div>
          <dl className="m-0 mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-[12.5px] leading-5">
            {row(t('assetDrawer.packAuthor'), details.by && !details.mine
              ? <button type="button" onClick={() => { setDetails(null); openPlugins({ line: `author:${details.by}` }); }} className="truncate text-[var(--text)] underline-offset-2 hover:underline">@{details.by}</button>
              : by || '—')}
            {row(t('assetDrawer.packVersionLabel'), details.version ? `v${details.version}` : '—')}
            {row(t('assetDrawer.packCount'), t('assetDrawer.countItems').replace('{n}', details.count.toLocaleString()))}
            {row(t('assetDrawer.packLicense'), details.license || '—')}
            {row(t('assetDrawer.packSource'), t(details.source === 'official' ? 'assetDrawer.source_official' : details.source === 'mine' ? 'assetDrawer.source_mine' : 'assetDrawer.source_community'))}
            {details.renamed ? row(t('assetDrawer.packOriginal'), `${details.original}${details.by ? ` · @${details.by}` : ''}`) : null}
          </dl>
          {details.retired ? <p data-pack-retired="" className="m-0 mt-3 text-[12.5px] leading-[18px] text-[var(--text-muted)]">{t('gallery.retired')}</p> : null}
          {details.renamed || details.removed?.length ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {details.renamed ? (
                <button type="button" data-pack-restore="" onClick={() => { void setPackName(details.id, null); setDetails(null); }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--bg-field)] px-3 text-[12.5px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
                  <RotateCcw size={13} aria-hidden />{t('assetDrawer.packRestoreName')}
                </button>
              ) : null}
              {details.removed?.length ? (
                <button type="button" data-pack-restore-items="" onClick={() => { void hideItems(details.removed!, false); setDetails(null); }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--bg-field)] px-3 text-[12.5px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
                  <RotateCcw size={13} aria-hidden />{t('assetDrawer.packRestoreItems').replace('{n}', String(details.removed.length))}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>, document.body);
  })() : null;
  /* the order just dropped, shown at once until the shelf has it (else the packs jump back, then over again) */
  const [dropped, setDropped] = React.useState<string[] | null>(null);
  const orderKey = JSON.stringify(order);
  React.useEffect(() => { setDropped(null); }, [orderKey]);
  const packLines = inOrder([
    ...packsShown.filter((l) => l.official || l.mark), ...packsShown.filter((l) => !l.official && !l.mark),
    ...minePacks, ...(presetsLine ? [presetsLine] : []),
  ], packOrder, dropped ?? order);
  /* two packs of the side named alike (in any case): whose after each of their names, as an editor's tabs say a file's
     folder only when two files are named alike */
  const factsBy = new Map(packLines.map((l) => [l.key, factsOf(l)]));
  const alike = new Map<string, number>();
  for (const l of packLines) { const n = (factsBy.get(l.key)?.shown ?? l.name).toLocaleLowerCase(); alike.set(n, (alike.get(n) ?? 0) + 1); }
  const packRail: RailNode[] = packLines.map((l) => {
    const facts = factsBy.get(l.key);
    const node = l.kind === 'pack' ? packNode(l, facts?.shown) : ownOf(l) ? ownNode(l) : ofLine(l);
    const by = facts?.by ? `@${facts.by}` : facts?.mine ? t('assetDrawer.source_mine') : '';
    return { ...node, grip: packLines.length > 1, ...(facts?.retired ? { retired: true } : {}),
      ...(facts && (alike.get(facts.shown.toLocaleLowerCase()) ?? 0) > 1 && by ? { by } : {}),
      ...(facts ? { tip: [facts.shown, by, t('assetDrawer.countItems').replace('{n}', facts.count.toLocaleString())].filter(Boolean).join(' · ') } : {}) };
  });
  /* a pack of one's own being named (a new one, `new`), renamed, or given a part */
  const [naming, setNaming] = React.useState<{ what: 'new' } | { what: 'rename' | 'part' | 'alias'; id: string } | null>(null);
  /* a name one of the person's own packs of this kind has already (in any case): not taken twice */
  const ownNamed = (name: string, but?: string) => ownOfKind.some((p) => p.id !== but && packTitle(p, lang).trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase());
  React.useEffect(() => {
    if (!newPackRef) return undefined;
    newPackRef.current = (OWN_KINDS as readonly string[]).includes(cat) ? () => setNaming({ what: 'new' }) : null;
    return () => { newPackRef.current = null; };
  }, [newPackRef, cat]);
  const ownMade = (name: string) => {
    setNaming(null);
    void ownPacks.create(name, cat).then((made) => { if (made) pickLine({ key: `${OWN_LINE}${made.id}`, kind: 'view', name }); }, (error: unknown) => setNotice(error instanceof Error ? error.message : String(error)));
  };
  /* a pack held and moved up or down the side: it is lifted and follows the pointer, the others make room for it;
     let go, it takes its place (Esc: back where it was) */
  const [packDrag, setPackDrag] = React.useState<{ key: string; dy: number; from: number; to: number; size: number } | null>(null);
  const packDragged = React.useRef(false);
  const holdPack = (e: React.PointerEvent<HTMLElement>, key: string) => {
    if (e.button !== 0 || packLines.length < 2) return;
    const keys = packLines.map(packOrder);
    const boxes = keys.map((k) => railNav.current?.querySelector<HTMLElement>(`[data-rail-pack="${CSS.escape(k)}"]`)?.getBoundingClientRect());
    const from = keys.indexOf(key);
    if (from < 0 || boxes.some((b) => !b)) return;
    const mids = boxes.map((b) => b!.top + b!.height / 2);
    const size = boxes[from]!.height + 8;
    const y = e.clientY;
    let to = from, started = false;
    const move = (ev: PointerEvent) => {
      const dy = ev.clientY - y;
      if (!started && Math.abs(dy) < 4) return;
      if (!started) { started = true; document.body.style.cursor = 'grabbing'; }
      const middle = mids[from]! + dy;
      to = mids.filter((m, i) => i !== from && m < middle).length;
      setPackDrag({ key, dy, from, to, size });
    };
    const end = (commit: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', escape, true);
      if (!started) return;
      document.body.style.cursor = '';
      packDragged.current = true;
      window.setTimeout(() => { packDragged.current = false; });
      if (commit && to !== from) {
        const next = keys.filter((k) => k !== key);
        next.splice(to, 0, key);
        setDropped([...next, ...order.filter((k) => !next.includes(k))]);
        void shelfActions.arrange(next);
      }
      setPackDrag(null);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const escape = (ev: KeyboardEvent) => { if (ev.key === 'Escape' && started) { ev.preventDefault(); ev.stopPropagation(); end(false); } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', escape, true);
  };
  /* where a pack is drawn while one is held: the one held under the pointer, lifted; those it passed, a place over */
  const packShift = (i: number, key: string): React.CSSProperties | undefined => {
    if (!packDrag) return undefined;
    const { from, to, size, dy } = packDrag;
    if (key === packDrag.key) return { transform: `translateY(${dy}px) scale(1.02)`, position: 'relative', zIndex: 10, boxShadow: '0 8px 22px rgba(0,0,0,0.32)', borderRadius: 6, opacity: 0.96 };
    const by = from < to && i > from && i <= to ? -size : from > to && i >= to && i < from ? size : 0;
    return { transform: `translateY(${by}px)`, transition: 'transform 160ms cubic-bezier(.2,.8,.2,1)' };
  };
  const chipOn = (on: boolean) => `flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 text-[11px] transition ${on ? 'border-[var(--accent)] text-[var(--accent)]' : 'border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text)]'}`;
  const groupChip = (id: string, label: string, onPick: () => void) => (
    <button key={id} type="button" aria-pressed={group === id && !q} onClick={onPick} className={chipOn(group === id && !q)}>{label}</button>
  );
  const morePack = getting && group !== GET && group !== BOOKMARKED ? group.slice(GET.length + 1) : null;
  /* the Community's: its packs of this kind not got yet, as chips over what they hold */
  const chipRow = place === 'community' ? (
    <div className="flex shrink-0 items-center gap-1.5 px-3 pb-1 pt-2.5" data-drawer-chips="community">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {[
          groupChip(GET, t('assetDrawer.all'), () => pickGroup(GET)),
          /* what was bookmarked in the Community, at hand where it is used (saved as it is put in the film) */
          groupChip(BOOKMARKED, t('social.saved'), () => pickGroup(BOOKMARKED)),
          ...morePacks.map((p) => groupChip(`${GET}:${p.id}`, p.name, () => pickGroup(`${GET}:${p.id}`))),
        ]}
      </div>
      {morePack ? <button type="button" onClick={() => getPack(morePack)} className="flex h-6 shrink-0 items-center rounded-md bg-[var(--accent)] px-2 text-[11px] font-medium text-[var(--accent-fg,#fff)]">{t('assetDrawer.getPack')}</button> : null}
      <button type="button" title={t('assetDrawer.openInCommunity')} onClick={() => openPlugins(inCommunity ? { line: `kind:${cat as LibraryCategory}` } : {})}
        className="flex h-6 shrink-0 items-center gap-0.5 rounded-md px-1.5 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
        {t('assetDrawer.openInCommunity')}<ArrowUpRight size={12} strokeWidth={2} aria-hidden />
      </button>
    </div>
  ) : null;

  /* The heading opens the first child. The arrow only folds the group. */
  const railNode = (node: RailNode): React.ReactNode => {
    if (!node.children) {
      return (
        <Tooltip key={node.key} label={node.tip} wrap>
        <button type="button" onClick={node.onPick} aria-pressed={node.on} {...(node.tip ? {} : { title: node.name })}
          data-rail-line={node.line?.key} data-rail-kind={node.line?.kind}
          onContextMenu={node.line ? (e) => { const items = lineMenu(node.line!); if (!items.length) return; e.preventDefault(); setRailMenu({ x: e.clientX, y: e.clientY, items }); } : undefined}
          className={`group ${RAIL_BOX} ${node.on ? RAIL_ON : RAIL_OFF} ${node.grip ? 'cursor-grab active:cursor-grabbing' : ''}`}>
          {/* the name first: whose gives way sooner when the side is narrow (all of it under the pointer) */}
          <span className="min-w-[2em] shrink truncate">{node.name}</span>
          {node.by ? <span data-rail-by="" className="min-w-0 shrink-[4] truncate font-normal text-[var(--text-faint)]">{node.by}</span> : null}
          {node.retired ? <span data-retired="" className="shrink-0 rounded-full bg-[var(--bg-pressed)] px-1.5 py-[1px] text-[10px] font-medium leading-none text-[var(--text-muted)]">{t('gallery.retiredMark')}</span> : null}
          <span className="flex-1" />
        </button>
        </Tooltip>
      );
    }
    const open = !folded[`${cat}:${node.key}`];
    /* what it holds is shown: it, or a line under it */
    const shown = Boolean(node.on) || node.children.some((c) => c.on);
    /* lit while open with what it holds shown: a click on it opens it and shows it, another folds it and
       its light goes */
    const lit = open && shown;
    const whole = Boolean(node.onPick);
    return (
      <div key={node.key} className="flex flex-col" data-rail-section={node.key}>
        <button type="button" aria-expanded={node.children.length ? open : undefined} aria-pressed={whole ? Boolean(node.on) : undefined} title={node.name}
          onClick={() => {
            if (!node.children?.length) { node.onPick?.(); return; }
            /* the whole line: open and showing what is its own, it folds; else it opens and shows it (a
               pack all of it, even with a part of it shown; a section its first line, unless one of its lines is) */
            const own = node.onPick ? Boolean(node.on) : shown;
            if (open && own) { fold(node.key, true); return; }
            if (!open) fold(node.key, false);
            if (node.onPick) { if (!node.on) node.onPick(); } else if (!shown) node.children[0]?.onPick?.();
          }}
          onContextMenu={node.line ? (e) => { const items = lineMenu(node.line!); if (!items.length) return; e.preventDefault(); setRailMenu({ x: e.clientX, y: e.clientY, items }); } : undefined}
          className={`group ${RAIL_BOX} ${lit ? RAIL_ON : RAIL_OFF} ${node.grip ? 'cursor-grab active:cursor-grabbing' : ''}`}>
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
          {node.children.length ? (
            /* the head's own mark, no hover of its own: the whole line is the one thing to press */
            <span data-rail-fold="" className="-mr-1 grid h-5 w-5 shrink-0 place-items-center">
              <ChevronDown size={13} aria-hidden className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
            </span>
          ) : null}
        </button>
        {open && node.children.length ? (
          <div className={RAIL_CHILDREN}>
            {node.children.map((child) => (
              <button key={child.key} type="button" onClick={child.onPick} aria-pressed={child.on} title={child.name} data-rail-child=""
                data-rail-line={child.line?.key} data-rail-kind={child.line?.kind}
                onContextMenu={child.line ? (e) => { e.preventDefault(); setRailMenu({ x: e.clientX, y: e.clientY, items: lineMenu(child.line!) }); } : undefined}
                className={`${RAIL_CHILD} ${child.on ? RAIL_ON : RAIL_OFF}`}>
                <span className="min-w-0 flex-1 truncate">{child.name}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  /* the bars and the library's things are the app's panel's (data-studio-host-panel): a press there keeps what is
     picked on the timeline and the picture, which a look or a transition goes on */
  return (
    /* a drag let go back in the drawer ends at once (lib/resource-drag) */
    <div className="flex h-full min-h-0 min-w-0 flex-col outline-none" tabIndex={-1} onKeyDown={onKey} onPointerDownCapture={stopHover} onDragStartCapture={stopHover} data-drag-home="" data-studio-library=""
      style={{ '--drawer-under': `${under}px`, '--drawer-beside': `${beside}px`, '--drawer-foot': `${footInset(under, beside)}px` } as React.CSSProperties}>
      {isShown && previewPicture && player.item ? (
        <AudioArtwork target={previewPicture} item={player.item} name={nameOf(player.item.name, lang)} playing={player.playing}
          progress={player.duration > 0 ? Math.min(1, player.time / player.duration) : 0} />
      ) : null}
      {isShown && previewPicture && voicePlayer.item ? (
        <AudioArtwork target={previewPicture} voice={voicePlayer.item.voice} name={voicePlayer.item.voice.name} playing={voicePlayer.playing} readLevel={voicePlayer.readLevel} />
      ) : null}
      {/* the categories, as high as the inspector's tabs beside it (40 px) so their lines meet; they keep their own
          spacing however wide the panel is, and more than fit scroll sideways (a wheel too), fading at the edge while
          the line under them runs whole; a button at the end takes them to their last (») and back to their first («),
          for a mouse without a sideways wheel */}
      {/* the kinds, as CapCut's bar: 41 high over its line, each kind 49 wide (a longer name widens its own); its icon
          seen 16 high (a 20 box in a 15 row: the icons are drawn in about 18 of their 24) 7 under the top, its name 3
          under it (11 on a 12 line, bold, white; the one shown both in the accent, its icon filled), 4 left under the
          line; a narrow drawer scrolls it (the wheel too), » at its end taking it there and back */}
      {only ? null : <div className="box-content flex h-[41px] shrink-0 items-stretch border-b border-[var(--border)] bg-[var(--bg-panel)]" data-studio-host-panel="">
        <nav
          ref={bar.ref}
          onScroll={bar.read}
          onWheel={(e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY; }}
          className={`flex h-full min-w-0 flex-1 overflow-x-auto px-1 [scrollbar-width:none] ${bar.end || !bar.over ? '' : '[mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]'}`}
        >
          <div className="flex h-full w-max shrink-0">
          {categories.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => show(id)}
              aria-pressed={cat === id}
              className={`relative flex h-full min-w-[49px] shrink-0 flex-col items-center gap-[3px] whitespace-nowrap px-1 pb-[4px] pt-[7px] text-[11px] font-bold leading-[12px] outline-none focus-visible:text-[var(--accent)] ${cat === id ? 'text-[var(--accent)]' : 'text-[var(--text)] hover:text-[var(--accent)]'}`}
            >
              {/* the one shown: its icon and name in the accent, nothing else; the voice-over's with a red dot while it records */}
              <span className="relative flex h-[15px] items-center justify-center">
                <CategoryMark id={id} tabs={tabs} on={cat === id} size={20} />
                {id === 'voice' && recording ? <span data-recording="" className="absolute -right-[3px] -top-[1px] h-[7px] w-[7px] animate-pulse rounded-full bg-[var(--err)]" aria-hidden /> : null}
              </span>
              {categoryName(id)}
            </button>
          ))}
          </div>
        </nav>
        {bar.over ? (
          <button type="button" onClick={bar.toggle} title={t(bar.end ? 'assetDrawer.catsStart' : 'assetDrawer.catsMore')}
            aria-label={t(bar.end ? 'assetDrawer.catsStart' : 'assetDrawer.catsMore')}
            className="grid w-8 shrink-0 place-items-center text-[var(--text-muted)] hover:text-[var(--text)]">
            {bar.end ? <ChevronsLeft size={16} /> : <ChevronsRight size={16} />}
          </button>
        ) : null}
      </div>}
      {/* a plugin's tab: its surface, the whole of the drawer under the categories */}
      {tab ? (
        <div className="flex min-h-0 flex-1" data-library-tab={tab.id}>
          {projectId ? <PluginSurface id={tab.id} page={tab.page} files={tab.files} inApp={tab.inApp} element={tab.element} projectId={projectId} folder={folder} keep /> : null}
        </div>
      ) : (
      <div className="flex min-h-0 flex-1">
        {/* as wide as the person dragged its edge (RAIL), kept for next time */}
        <div className="relative flex shrink-0" data-drawer-rail="" style={{ width: rail }}>
          <RailEdge width={rail} onWidth={setRail} />
          <nav ref={railNav} data-studio-host-panel="" className="flex min-w-0 flex-1 flex-col gap-1 overflow-y-auto border-r border-[var(--border)] px-2.5 pb-[var(--drawer-foot)] pt-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {/* the side bar is the library's folders: this project's, the person's own (the library folder's), the packs
                of the Community (OpenFilm's own among them), as one list in the person's order; the right side shows
                what of this category the line picked holds */}
            {/* the voice-over's, the captions' and every category's but the media's: namespaces, as boxes; one that holds
                others opens to them, each a line of its words (the media's are its folders, below) */}
            {ownLines ? <div className="flex flex-col gap-2" data-rail-top="">{nodes.map(railNode)}</div> : <>
              <div className="flex flex-col gap-2" data-rail-packs="">
                {railTop.map(railNode)}
                {packRail.map((node, i) => {
                  const key = packOrder(packLines[i]!);
                  const pack = ownOf(packLines[i]!);
                  return (
                    <div key={node.key} data-rail-pack={key} style={packShift(i, key)} onPointerDown={naming ? undefined : (e) => holdPack(e, key)}
                      onClickCapture={(e) => { if (packDragged.current) { e.preventDefault(); e.stopPropagation(); } }}>
                      {pack && naming?.what === 'rename' && naming.id === pack.id
                        ? <RailName value={node.name} taken={(name) => ownNamed(name, pack.id)} onDone={(name) => { setNaming(null); if (name.trim() && name.trim() !== node.name) void ownPacks.rename(pack.id, name.trim()); }} onCancel={() => setNaming(null)} />
                        : naming?.what === 'alias' && factsBy.get(packLines[i]!.key)?.id === naming.id && !pack
                        ? <RailName value={node.name} onDone={(name) => { setNaming(null); const f = factsBy.get(packLines[i]!.key)!; void setPackName(f.id, !name.trim() || name.trim() === f.original ? null : name.trim()); }} onCancel={() => setNaming(null)} />
                        : railNode(node)}
                      {pack && naming?.what === 'part' && naming.id === pack.id ? (
                        <div className="mt-2 pl-3"><RailName value={t('assetDrawer.newPartName')} onDone={(name) => { setNaming(null); const safe = safeName(name); if (safe) void savedActions.newFolder(`${pack.path}/${safe}`); }} onCancel={() => setNaming(null)} /></div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              {/* a pack of one's own made here (of the kinds that hold files): named, then filled */}
              {(OWN_KINDS as readonly string[]).includes(cat) ? (naming?.what === 'new'
                ? <div className="mt-2"><RailName value={t('assetDrawer.newPackName')} taken={(name) => ownNamed(name)} onDone={ownMade} onCancel={() => setNaming(null)} /></div>
                : null) : null}
            </>}
            {making ? <RailName value={t('assets.newFolder')} onDone={(name) => { setMaking(false); void makeFolder(name); }} onCancel={() => setMaking(false)} /> : null}
            {railMenu ? <ContextMenu x={railMenu.x} y={railMenu.y} flipTo={railMenu.flipTo} items={railMenu.items} onClose={() => setRailMenu(null)} /> : null}
            {detailsBox}
            {notice ? <div role="status" className="rounded-md bg-[var(--bg-hover)] px-2 py-1.5 text-[11px] text-[var(--text-muted)]" onClick={() => setNotice('')}>{notice}</div> : null}
            <ConfirmDialog open={Boolean(gone)} danger={!gone?.link}
              title={gone?.link ? t('resourceCenter.removeLink') : t('media.deleteFolderTitle').replace('{name}', gone?.name ?? '')}
              description={gone?.link ? t('resourceCenter.removeLinkHint') : t('libraryPage.goesToBin').replace('{n}', String(BIN_DAYS))}
              confirmLabel={gone?.link ? t('resourceCenter.removeLink') : t('assets.delete')} cancelLabel={t('confirm.cancel')}
              onCancel={() => setGone(null)}
              onConfirm={() => { const line = gone; setGone(null); if (line) void savedActions.remove(line.key).then((result) => { if (result === 'ok' && current.key === line.key) pickLine(head.find((l) => l.kind === 'project')!); }); }} />
            {/* at the side bar's foot: adding to the library (files, a folder, a linked one, more from the Community) */}
            <input ref={uploadRef} type="file" multiple className="hidden" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) onUpload(files, uploadInto); }} />
          </nav>
        </div>
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" data-studio-host-panel={ownShown ? undefined : ''}>
          {group === GENERATE && generationCategory && actions.generation ? (
            <GenerationPane key={generationCategory} category={generationCategory} actions={actions.generation} />
          ) : ownShown ? <>{chipRow}{media(current.key.startsWith(OWN_LINE) ? null : kindsOf(cat))}</> : cat === 'captions' ? (captions && CaptionsPane ? <CaptionsPane actions={captions} source={group} /> : null)
            : cat === 'cover' || cat === 'coverPicture' ? (covers && CoversPane ? <CoversPane actions={covers} category={cat === 'cover' ? 'cover' : 'coverPicture'} line={group} /> : null)
            : (
            <>
              {/* the person's own voice-over: recording at the top, then cloning their voice (and those cloned) */}
              {inMine ? (
                <div className="min-h-0 flex-1 overflow-y-auto pb-4" data-voice-mine="">
                  <h3 className="px-3 pb-2 pt-3 text-[12px] font-semibold text-[var(--text)]">{t('assetDrawer.voiceRecord')}</h3>
                  {recorder ? <RecordPane recorder={recorder} compact /> : null}
                  <h3 className="px-3 pb-2 pt-5 text-[12px] font-semibold text-[var(--text)]">{t('assetDrawer.mineClone')}</h3>
                  <VoicesPane group={MY_VOICES} query="" favorites={favorites} onServices={onServices} onAll={() => pickGroup('')} speak={speak}
                    onMyVoices={() => pickGroup(MY_VOICES)} projectId={projectId}
                    player={voicePlayer} previewBar={previewBar} picked={picked} onPick={(id) => { setPicked(id); onPreviewStart(); }} onClosePreview={closePreview} />
                </div>
              ) : (
            <>
              {chipRow}
              {/* a page has its own way back instead */}
              <div className="flex gap-2 px-3 pb-2 pt-2.5">
                <label data-drawer-search="" className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-[var(--bg-field)] px-2.5 text-[var(--text-faint)] focus-within:ring-1 focus-within:ring-[var(--accent)]">
                  <Search size={14} />
                  <input
                    value={query}
                    onChange={(e) => { stopHover(); setQuery(e.target.value); }}
                    placeholder={t('assetDrawer.search').replace('{what}', categoryName(cat))}
                    className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
                  />
                </label>
                {searchEnd}
              </div>
              {cat === 'voice' ? <VoicesPane group={group} query={query} favorites={favorites} onServices={onServices} onAll={() => pickGroup('')} speak={speak}
                  onMyVoices={() => pickGroup(MY_VOICES)} projectId={projectId}
                  player={voicePlayer} previewBar={previewBar} picked={picked} onPick={(id) => { setPicked(id); onPreviewStart(); }} onClosePreview={closePreview} /> : (
              <>
              {/* a click on nothing lets the picked thing go */}
              <div
                ref={list}
                className={`min-h-0 flex-1 overflow-y-auto px-3 pt-0.5 ${!previewBar && player.item ? 'pb-3' : FOOT_ROOM}`}
                onClick={(e) => { if (e.target === e.currentTarget) closePreview(); }}
                /* a thing double-clicked: the asset viewer (the Library's), among the things shown here */
                onDoubleClick={onView ? (e) => {
                  const card = (e.target as Element).closest<HTMLElement>('[data-library-card], [data-library-audio], [data-saved-card]');
                  if (!card) return;
                  const shownList: Viewed[] = [...mineItems.map((file): Viewed => ({ kind: 'file', file, sources: savedSources })), ...items.slice(0, drawn).map((item): Viewed => ({ kind: 'item', item }))];
                  const id = card.dataset.libraryCard ?? card.dataset.libraryAudio ?? card.dataset.savedCard;
                  const at = shownList.findIndex((v) => (v.kind === 'item' ? v.item.id : v.file.path) === id);
                  if (at >= 0) { e.preventDefault(); onView(shownList, at); }
                } : undefined}
                onContextMenu={onListMenu}
              >
                {cat === 'text' && group === PRESETS && !q ? (
                  presets.length || presetClips.length ? (
                    <div className="flex flex-col gap-2" data-text-presets="">
                      {/* its looks (a "T" each), then the clips saved as one (a picture each) */}
                      {presets.length ? <>
                        {presetClips.length ? <h3 className="pt-1 text-[11.5px] font-medium text-[var(--text-muted)]">{t('assetDrawer.textPresetLooks')}</h3> : null}
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-x-2.5 gap-y-3">
                          {presetItems.map((item) => <PresetCard key={item.id} item={item} lang={lang} picked={picked === item.id}
                            onPick={() => pick(item)} onAdd={() => addWhenHere(item)} onDrop={() => dropPreset(item.id.slice('presets/'.length))} />)}
                        </div>
                      </> : null}
                      {presetClips.length ? <>
                        <h3 className={`${presets.length ? 'pt-3' : 'pt-1'} text-[11.5px] font-medium text-[var(--text-muted)]`}>{t('assetDrawer.textPresetClips')}</h3>
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-x-2.5 gap-y-3">
                          {presetClips.map((file) => (
                            <PresetClipCard key={file.path} file={file} picked={picked === `saved:${file.path}`}
                              onPick={() => { setPicked(`saved:${file.path}`); onPickSaved?.(file); }} onAdd={onAddSaved ? () => onAddSaved(file) : undefined}
                              onDrop={() => { void savedActions.remove(file.path).catch((e: unknown) => setNotice(e instanceof Error ? e.message : String(e))); }} />
                          ))}
                        </div>
                      </> : null}
                    </div>
                  ) : <Empty icon="star" text={t('assetDrawer.textNoPresets')} />
                ) : !items.length && !mineItems.length ? (
                  q ? <Empty icon="search" text={t('assetDrawer.nothing').replace('{q}', query.trim())} />
                    : group === STARRED ? <Empty icon="star" text={t('assetDrawer.noFavorites')} />
                    : group === BOOKMARKED ? <Empty icon="community" text={t('social.savedNone')} />
                    : getting ? <Empty icon="community" text={t('assetDrawer.communityMoreNone').replace('{kind}', kindName)}
                        action={t('assetDrawer.openInCommunity')} block onAction={() => openPlugins(inCommunity ? { line: `kind:${cat as LibraryCategory}` } : {})} />
                    /* nothing got from the Community yet: the way to get some, its kind's page there */
                    : group === COMMUNITY_ALL ? <Empty icon="community" text={t('assetDrawer.communityNone').replace('{kind}', kindName)}
                        action={t('assetDrawer.getMore')} block onAction={() => openPlugins(inCommunity ? { line: `kind:${cat as LibraryCategory}` } : {})} />
                    : cat === 'music' ? <Empty icon="music" text={t('assetDrawer.musicSoon')} action={askMusic ? t('assetDrawer.musicMake') : undefined}
                        onAction={() => askMusic?.({ text: t('assetDrawer.musicAsk'), refs: [] })} />
                        : null
                ) : cat === 'sound' ? (
                  <div className="flex flex-col gap-0.5">
                    {items.slice(0, drawn).map((it) => (
                      <SoundRow key={it.id} item={it} name={nameOf(it.name, lang)} group={groupName(it.group)} picked={picked === it.id} player={player} kept={favorites.includes(it.id)}
                        addTip={addTip(it, t)} onPick={() => pick(it)} onAdd={browse ? undefined : () => takeIn(it)} drag={dragProps(it)}
                        here={hereOf(it.id)} />
                    ))}
                  </div>
                ) : cat === 'music' ? (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
                    {items.slice(0, drawn).map((it) => (
                      <MusicCard key={it.id} item={it} name={nameOf(it.name, lang)} group={groupName(it.group)} picked={picked === it.id} player={player} kept={favorites.includes(it.id)}
                        addTip={addTip(it, t)} onPick={() => pick(it)} onAdd={browse ? undefined : () => takeIn(it)} drag={dragProps(it)}
                        here={hereOf(it.id)} />
                    ))}
                  </div>
                ) : (
                  <div className={`grid gap-x-2.5 gap-y-3 ${cat === 'sticker' ? 'grid-cols-[repeat(auto-fill,minmax(104px,1fr))]' : cat === 'template' ? 'grid-cols-[repeat(auto-fill,minmax(150px,1fr))]' : textSquare || ON_FILM.has(cat) ? 'grid-cols-[repeat(auto-fill,minmax(84px,1fr))]' : cat === 'text' ? 'grid-cols-[repeat(auto-fill,minmax(120px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(96px,1fr))]'}`}>
                    {/* the person's own files starred (the media's 收藏), then the library's */}
                    {mineItems.map((file) => (
                      <SavedCard key={file.path} file={file} picked={picked === `saved:${file.path}`}
                        onPick={() => { setPicked(`saved:${file.path}`); onPickSaved?.(file); }} onAdd={onAddSaved ? () => onAddSaved(file) : undefined} />
                    ))}
                    {/* a page at a time as it is scrolled, as the sounds are (the emoji alone are some 1,600) */}
                    {items.slice(0, drawn).map((it) => (
                      <Card key={it.id} item={it} lang={lang} picked={picked === it.id} kept={favorites.includes(it.id)} mark={group === STARRED}
                        /* a template as wide as its film (16:9, two a row: its places, length and buttons side by side) */
                        square={cat === 'sticker' || textSquare || (ON_FILM.has(cat) && cat !== 'template')}
                        here={cardHere(it)} hover={hoverCard(it)} previewing={hoverVisual === it.id}
                        onPick={() => pick(it)} onAdd={browse ? undefined : () => takeIn(it)} />
                    ))}
                  </div>
                )}
                {drawn < items.length ? <div ref={nextPage} className="h-px" aria-hidden /> : null}
              </div>
              <MiniPlayer target={previewBar} player={player} name={player.item ? nameOf(player.item.name, lang) : ''} />
              {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}
              </>
              )}
            </>
              )}
            </>
          )}
        </div>
      </div>
      )}
    </div>
  );
}

/** A thing's star: kept among the favorites of its category, for every project. */
function StarButton({ item, kept, className }: { item: LibraryItem; kept: boolean; className: string }) {
  const t = useT();
  return (
    <button type="button" aria-label={t(kept ? 'assetDrawer.unstar' : 'assetDrawer.star')} aria-pressed={kept}
      onClick={(e) => { e.stopPropagation(); toggleFavorite(item.id); }} className={className}>
      {/* hollow until starred, then filled in the star's own color */}
      <Star size={11} fill={kept ? 'currentColor' : 'none'} strokeWidth={kept ? 0 : 2.2} />
    </button>
  );
}

/** A namespace of the side bar, as a box (one that opens, its heading); a line under one that opened. */
/* the line shown: in the accent */
const RAIL_ON = 'text-[var(--accent)]';
const RAIL_OFF = 'text-[var(--text)]';
const RAIL_BOX = 'flex h-[26px] w-full shrink-0 select-none items-center gap-1 rounded-[4px] bg-[var(--bg-field)] px-2.5 text-left text-[11.5px] font-semibold hover:bg-[var(--bg-pressed)]';
const RAIL_CHILDREN = 'mt-2 flex flex-col gap-2';
const RAIL_CHILD = 'flex h-6 w-full shrink-0 select-none items-center rounded-[4px] px-2.5 text-left text-[11.5px] font-semibold hover:bg-[var(--bg-pressed)] focus-visible:bg-[var(--bg-pressed)]';

/** The sections of the side bars folded, by category and section, kept on this computer. */
const FOLDED_KEY = 'openfilm.library.folded';
function readFolded(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '{}') as Record<string, boolean>; } catch { return {}; }
}
function keepFolded(folded: Record<string, boolean>): void {
  try { localStorage.setItem(FOLDED_KEY, JSON.stringify(folded)); } catch { /* for this time only */ }
}

/** How wide the side bar may be dragged, and where its width is kept on this computer. */
const RAIL = { min: 88, max: 220, start: 112, key: 'openfilm.library.rail' };
const clampRail = (w: number) => Math.round(Math.min(RAIL.max, Math.max(RAIL.min, w)));
function railWidth(): number {
  try { const w = Number(localStorage.getItem(RAIL.key)); return w ? clampRail(w) : RAIL.start; } catch { return RAIL.start; }
}

/** The side bar's right edge: dragged (or arrowed) to make it wider or narrower, within RAIL. */
function RailEdge({ width, onWidth }: { width: number; onWidth: (w: number) => void }) {
  const drag = React.useRef<{ x: number; width: number } | null>(null);
  const keep = (w: number) => { try { localStorage.setItem(RAIL.key, String(w)); } catch { /* kept for this time only */ } };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-valuemin={RAIL.min}
      aria-valuemax={RAIL.max}
      aria-valuenow={width}
      tabIndex={0}
      data-studio-host-panel=""
      className="absolute inset-y-0 -right-[4px] z-10 w-[7px] cursor-col-resize outline-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, width };
        document.body.style.cursor = 'col-resize';
      }}
      onPointerMove={(e) => { if (drag.current) onWidth(clampRail(drag.current.width + e.clientX - drag.current.x)); }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        const w = clampRail(drag.current.width + e.clientX - drag.current.x);
        drag.current = null;
        document.body.style.cursor = '';
        onWidth(w);
        keep(w);
      }}
      onPointerCancel={() => { drag.current = null; document.body.style.cursor = ''; }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const w = clampRail(width + (e.key === 'ArrowRight' ? 12 : -12));
        onWidth(w);
        keep(w);
      }}
    />
  );
}

/**
 * A line of the media's side bar, its name alone: a box (Import; Mine when it is one folder, `label`) or a line under
 * Mine (each of the person's folders). A folder is held and moved to another place among them (`onHold`; `held` while it
 * is, drawn where `style` says), and takes what is dropped on it (`drop`).
 */
/** A folder's name typed in the side bar: a new one's, or one renamed. Enter or leaving it keeps it; Esc does not. */
function RailName({ value, onDone, onCancel, taken }: { value: string; onDone: (name: string) => void; onCancel: () => void;
  /** a name that may not be given (one of the person's own packs of the kind has it): said under the box, kept being written */
  taken?: (name: string) => boolean }) {
  const t = useT();
  const done = React.useRef(false);
  const [clash, setClash] = React.useState(false);
  /* Enter keeps the name as it is; a click elsewhere keeps it only when it was written (the name offered, untouched,
     is no pack: one is never made by looking away) */
  const entered = React.useRef(false);
  /* kept: Enter, or a name written; a name taken is said and the box stays to be written in */
  const keep = (input: HTMLInputElement) => {
    const name = input.value;
    if (taken?.(name)) { setClash(true); done.current = false; entered.current = false; requestAnimationFrame(() => input.focus()); return; }
    onDone(name);
  };
  return (
    <div className="flex w-full min-w-0 flex-col">
    <input autoFocus defaultValue={value} aria-label={t('assets.rename')} maxLength={120} aria-invalid={clash || undefined}
      onFocus={(e) => { if (!clash) e.currentTarget.select(); }}
      onChange={() => { if (clash) setClash(false); }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done.current = true; onCancel(); }
        if (e.key === 'Enter') { e.preventDefault(); entered.current = true; e.currentTarget.blur(); }
      }}
      onBlur={(e) => {
        if (done.current) return;
        done.current = true;
        if (entered.current || e.currentTarget.value.trim() !== value.trim()) keep(e.currentTarget); else onCancel();
      }}
      /* the side's own box (RAIL_BOX), its name being written in it: as wide as the side, never wider */
      className={`h-[26px] w-full min-w-0 shrink-0 rounded-[4px] bg-[var(--bg-field)] px-2.5 text-[11.5px] font-semibold text-[var(--text)] outline-none ring-1 ring-inset ${clash ? 'ring-[var(--err,#e5484d)]' : 'ring-[var(--accent)]'}`} />
    {clash ? <p role="alert" className="m-0 mt-1 px-0.5 text-[11px] leading-4 text-[var(--err,#e5484d)]">{t('assetDrawer.packNameTaken')}</p> : null}
    </div>
  );
}

/** Where its "+" puts it, said in its tooltip. */
function addTip(item: LibraryItem, t: (path: string) => string): string {
  return t(item.cat === 'transition' ? 'assetDrawer.addCut' : item.kind === 'motion' ? 'assetDrawer.addLook' : 'assetDrawer.addPlayhead');
}

/** What a drag of `item` carries to the timeline (or the chat). */
function dragOf(item: LibraryItem, name: string) {
  const drag = libraryDragItem(item, name);
  return drag ? (e: React.DragEvent) => { setResourceDragData(e.dataTransfer, drag); dragPicture(e); e.dataTransfer.effectAllowed = 'copyMove'; } : undefined;
}

/**
 * A look the person saved (in the Text inspector's word art, or a caption's): drawn as it is; a drag or "+"
 * puts a new line of words in it (`onAdd` with it as a text style), "×" lets it go.
 */
function PresetCard({ item, lang, picked, onPick, onAdd, onDrop }: {
  item: LibraryItem; lang: ReturnType<typeof useLanguage>; picked: boolean;
  onPick: () => void; onAdd: () => void; onDrop: () => void;
}) {
  const t = useT();
  const TextStyleSample = usePart('library.textSample');
  const { vars } = item;
  const name = nameOf(item.name, lang);
  const text = builtInItem(`${BUILT_IN}/${TEXT_COMPONENT}`);
  const drag = text ? libraryDragItem(text, name) : null;
  return (
    <div className="group relative min-w-0 cursor-default select-none" aria-label={name} data-library-card={item.id} draggable={Boolean(drag)}
      onDragStart={drag ? (e) => { setResourceDragData(e.dataTransfer, { ...drag, vars }); dragPicture(e); e.dataTransfer.effectAllowed = 'copyMove'; } : undefined}
      onDragEnd={() => clearResourceDrag()} onClick={(e) => { if (e.detail < 2) onPick(); }}>
      <div className={`relative aspect-square overflow-hidden rounded-md ${picked ? 'ring-2 ring-[var(--accent)]' : 'ring-1 ring-transparent group-hover:ring-[var(--text-faint)]'}`}>
        {TextStyleSample ? <TextStyleSample vars={vars} lang={lang} /> : null}
        <span className="absolute bottom-1 right-1 flex items-center gap-1">
          <button type="button" aria-label={t('assetDrawer.textDropPreset')} onClick={(e) => { e.stopPropagation(); onDrop(); }}
            className={`${ROUND} hidden bg-black/55 text-white group-hover:grid`}><X size={11} strokeWidth={2.6} /></button>
          <AddButton item={item} onAdd={onAdd} className={`${ROUND} ${ADD_COLOR} ${picked ? 'grid' : 'hidden group-hover:grid'}`} />
        </span>
      </div>
      <div className="mt-1.5 truncate px-0.5 text-[11.5px] text-[var(--text-muted)] group-hover:text-[var(--text)]">{name}</div>
    </div>
  );
}



function AddButton({ item, onAdd, className }: { item: LibraryItem; onAdd: () => void; className: string }) {
  const t = useT();
  return (
    <button type="button" aria-label={addTip(item, t)} onClick={(e) => { e.stopPropagation(); onAdd(); }} className={className}>
      <Plus size={12} strokeWidth={2.6} />
    </button>
  );
}

/** A template's clips for the person's own pictures, and how long it runs. */
/** Where a thing of the library comes from: the community's when someone sent it (`by`), else OpenFilm's own. */
/* OpenFilm's own in the Community is official, as its own were */
const sourceOf = (item: LibraryItem): Source => (item.by && !byOpenFilm(item.by) ? 'community' : 'official');

function TemplateBadge({ item }: { item: LibraryItem }) {
  const t = useT();
  const secs = Math.round((item.durationMs ?? 0) / 1000);
  return (
    <span className="pointer-events-none absolute bottom-1 left-1 rounded-[4px] bg-black/55 px-1.5 py-[1px] text-[10px] font-medium tabular-nums text-white">
      {item.slots ? `${t('assetDrawer.slots').replace('{n}', String(item.slots))} · ` : ''}{secs}s
    </span>
  );
}

/**
 * Clips the person saved as one preset (the editor's "Add to my presets"), among the text's 个人预设: its picture, its
 * name, how many clips and how long; "+" puts it in the film, × takes it away (to the computer's bin, as the library's
 * files go); dragged as a thing of Saved is, it goes in as one compound clip.
 */
function PresetClipCard({ file, picked, onPick, onAdd, onDrop }: { file: WorkspaceResource; picked: boolean; onPick: () => void; onAdd?: () => void; onDrop: () => void }) {
  const t = useT();
  const picture = savedSources.poster?.(file) ?? savedSources.pagePoster?.(file);
  const count = file.bundle?.count ?? 1;
  const secs = file.durationMs ? `${(file.durationMs / 1000).toFixed(1)}` : null;
  return (
    <div data-saved-card={file.path} data-preset-clip="" className="group relative min-w-0 cursor-default select-none" draggable aria-label={file.name}
      onDragStart={(e) => { setResourceDragData(e.dataTransfer, { ...file, saved: file.path }); carryLocalMedia(e.dataTransfer, [file.path]); dragPicture(e); e.dataTransfer.effectAllowed = 'copyMove'; }}
      onDragEnd={() => clearResourceDrag()} onClick={(e) => { if (e.detail < 2) onPick(); }}>
      <div className={`relative aspect-video overflow-hidden rounded-md bg-[var(--bg-field)] ${picked ? 'ring-2 ring-[var(--accent)]' : 'ring-1 ring-transparent group-hover:ring-[var(--text-faint)]'}`}>
        {picture ? <img src={picture} alt="" draggable={false} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" /> : null}
        <span className="absolute bottom-1 right-1 flex items-center gap-1">
          <button type="button" aria-label={t('assetDrawer.textDropPreset')} onClick={(e) => { e.stopPropagation(); onDrop(); }}
            className={`${ROUND} hidden bg-black/55 text-white group-hover:grid`}><X size={11} strokeWidth={2.6} /></button>
          {onAdd ? (
            <button type="button" aria-label={t('assetDrawer.addPlayhead')} onClick={(e) => { e.stopPropagation(); onAdd(); }}
              className={`${ROUND} ${ADD_COLOR} ${picked ? 'grid' : 'hidden group-hover:grid'}`}><Plus size={12} strokeWidth={2.6} /></button>
          ) : null}
        </span>
      </div>
      <div className={`mt-1.5 truncate px-0.5 text-[11.5px] ${picked ? 'text-[var(--accent)]' : 'text-[var(--text-muted)] group-hover:text-[var(--text)]'}`}>{file.name}</div>
      <div className="truncate px-0.5 text-[10.5px] text-[var(--text-faint)]">
        {(secs ? t('assetDrawer.presetFacts').replace('{s}', secs) : t('assetDrawer.presetCount')).replace('{n}', String(count))}
      </div>
    </div>
  );
}

/**
 * One of the person's own files starred, among the media's 收藏: its picture (a recording, its sign), its name, its star
 * (taken off here), "+" to put it in the film; dragged as a file of theirs is from the media pane.
 */
function SavedCard({ file, picked, onPick, onAdd }: { file: WorkspaceResource; picked: boolean; onPick: () => void; onAdd?: () => void }) {
  const t = useT();
  const picture = file.kind === 'video' || file.kind === 'mg' ? savedSources.poster?.(file) ?? savedSources.pagePoster?.(file)
    : file.kind === 'image' ? savedSources.still?.(file) ?? savedSources.file(file) : undefined;
  return (
    <div data-saved-card={file.path} className="group relative min-w-0 cursor-default select-none" draggable aria-label={file.name}
      onDragStart={(e) => { setResourceDragData(e.dataTransfer, { ...file, saved: file.path }); carryLocalMedia(e.dataTransfer, [file.path]); dragPicture(e); e.dataTransfer.effectAllowed = 'copyMove'; }}
      onDragEnd={() => clearResourceDrag()} onClick={(e) => { if (e.detail < 2) onPick(); }}>
      <div className={`relative aspect-video overflow-hidden rounded-md bg-[var(--bg-field)] ${picked ? 'ring-2 ring-[var(--accent)]' : 'ring-1 ring-transparent group-hover:ring-[var(--text-faint)]'}`}>
        {picture ? <img src={picture} alt="" draggable={false} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
          : <span className="absolute inset-0 grid place-items-center text-[var(--text-faint)]"><AudioLines size={22} aria-hidden /></span>}
        <span className="absolute bottom-1 right-1 flex items-center gap-1">
          <button type="button" aria-label={t('assetDrawer.unstar')} aria-pressed onClick={(e) => { e.stopPropagation(); void starSaved(file.path, false); }}
            className={`${ROUND} grid bg-black/55 text-[#ffd35a]`}><Star size={11} fill="currentColor" strokeWidth={0} /></button>
          {onAdd ? (
            <button type="button" aria-label={t('assetDrawer.addPlayhead')} onClick={(e) => { e.stopPropagation(); onAdd(); }}
              className={`${ROUND} ${ADD_COLOR} ${picked ? 'grid' : 'hidden group-hover:grid'}`}><Plus size={12} strokeWidth={2.6} /></button>
          ) : null}
        </span>
        <SourceBadge source="mine" />
      </div>
      <div className={`mt-1.5 truncate px-0.5 text-[11.5px] ${picked ? 'text-[var(--accent)]' : 'text-[var(--text-muted)] group-hover:text-[var(--text)]'}`}>{file.name}</div>
    </div>
  );
}

/**
 * A row that scrolls sideways: whether it holds more than it shows (`over`) and is scrolled to its end, kept as it
 * scrolls and as it is sized; `toggle` takes it to its end, or from there back to its start.
 */
function useSideways() {
  const ref = React.useRef<HTMLElement>(null);
  const [state, setState] = React.useState({ over: false, end: false });
  const read = React.useCallback(() => {
    const el = ref.current;
    /* put away (the drawer hidden while the chat shows), it measures nothing: what it was stays, so the drawer opened
       again is drawn as it was, not first without its » and then with it */
    if (!el || !el.getClientRects().length) return;
    const over = el.scrollWidth > el.clientWidth + 1;
    const end = over && el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
    setState((s) => (s.over === over && s.end === end ? s : { over, end }));
  }, []);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    read();
    /* answered before the frame is painted (a ResizeObserver runs then; flushSync draws its answer in that frame) */
    const seen = new ResizeObserver(() => flushSync(read));
    seen.observe(el);
    return () => seen.disconnect();
  }, [read]);
  const toggle = () => ref.current?.scrollTo({ left: state.end ? 0 : ref.current.scrollWidth, behavior: 'smooth' });
  return { ref, read, toggle, ...state };
}

/* what is put on the film itself (a filter, an effect, a transition, a template): square cards, shown on the film's
   own picture where they can be */
const ON_FILM = new Set<Category>(['filter', 'effect', 'transition', 'template']);

export function Card({ item, lang, picked, kept, square, here, hover, previewing, onPick, onAdd, mark = false }: {
  item: LibraryItem; lang: ReturnType<typeof useLanguage>; picked: boolean; kept: boolean; square: boolean; here: HereState; hover: LibraryHover; previewing: boolean;
  /** none (the Library): its favourite alone */
  onPick: () => void; onAdd?: (() => void) | undefined;
  /** its source on its corner (官方, 社区 · who made it): in 收藏, where things of every source are side by side */
  mark?: boolean;
}) {
  const t = useT();
  const TextStyleSample = usePart('library.textSample');
  /* Static posters keep the grid from running pages or decoding video before a click. */
  const fit = item.cat === 'sticker' ? 'object-contain' : 'object-cover';
  const name = nameOf(item.name, lang);
  /* a text style and the line of words in the page's own: drawn in the app's language */
  const drawn = item.kind === 'textstyle' || item.kind === 'textmotion' || item.id === TEXT_COMPONENT;
  return (
    <div
      data-library-card={item.id}
      {...hover}
      aria-busy={here === 'fetching'}
      className="group relative min-w-0 cursor-default select-none"
      draggable
      onDragStart={dragOf(item, name)}
      onDragEnd={() => clearResourceDrag()}
      onClick={(e) => { if (e.detail < 2) onPick(); }}
      aria-label={name}
    >
      <div className={`relative overflow-hidden rounded-md bg-[var(--bg-field)] ${square ? 'aspect-square' : 'aspect-video'} ${picked ? 'ring-2 ring-[var(--accent)]' : 'ring-1 ring-transparent group-hover:ring-[var(--text-faint)]'}`}>
        {item.kind === 'look'
          ? <img src={item.sample ? libraryUrl(item.sample) : PLAIN} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" style={{ filter: item.filter }} />
          /* a recording of the Community's media: no picture of its own */
          : item.kind === 'file' && item.media === 'audio' ? <span className="absolute inset-0 grid place-items-center text-[var(--text-faint)]"><AudioLines size={22} aria-hidden /></span>
          /* a sticker whole in its square card (a wide one is not cut at its ends); loaded as it comes into view */
          : drawn ? (TextStyleSample ? <TextStyleSample lang={lang} vars={item.vars} {...(item.id === TEXT_COMPONENT ? { words: name } : {})} /> : null)
          : <img src={posterUrl(item)} alt="" draggable={false} loading="lazy" decoding="async" className={`absolute inset-0 h-full w-full ${fit}`} />}
        {previewing ? (
          <video src={item.kind === 'group' ? templatePreviewUrl(item) : previewUrl(item)} data-library-hover-preview="" autoPlay muted loop playsInline
            onPlaying={(e) => { e.currentTarget.style.opacity = '1'; }}
            className={`pointer-events-none absolute inset-0 h-full w-full opacity-0 ${fit}`} />
        ) : null}
        {/* the star and the download or add control side by side */}
        <span className="absolute bottom-1 right-1 flex items-center gap-1">
          {/* the download badge changes to an add button when the asset is ready */}
          <StarButton item={item} kept={kept} className={`${ROUND} bg-black/55 ${kept ? 'grid text-[#ffd35a]' : 'hidden text-white group-hover:grid'}`} />
          {onAdd ? <HereButton here={here} addTip={addTip(item, t)} onAdd={onAdd} onRetry={onPick} className={`${ROUND} bg-black/55 text-white`} show={picked ? 'grid' : 'hidden group-hover:grid'} /> : null}
        </span>
        {item.kind === 'group' ? <TemplateBadge item={item} /> : null}
        {mark ? <SourceBadge source={sourceOf(item)} by={item.by && !byOpenFilm(item.by) ? `${t('assetDrawer.source_community')} · ${makerName(item.by)}` : undefined} always /> : null}
      </div>
      {/* the new line's card says its name itself */}
      {item.id === TEXT_COMPONENT ? null : <div className={`mt-1.5 truncate px-0.5 text-[11.5px] ${picked ? 'text-[var(--accent)]' : 'text-[var(--text-muted)] group-hover:text-[var(--text)]'}`}>{name}</div>}
    </div>
  );
}
