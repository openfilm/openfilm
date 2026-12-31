/**
 * The library of the project's page: its pane and the drawer in it (components/library/LibraryDrawer), which the
 * shell draws once for whichever workbench is shown. What is browsed without a workbench is held here: the media pane
 * on the project's media or on Saved, a file asked to be found there, a file kept in Saved or pointed at for the agent. The files themselves and the operations on them are the frame's
 * (shell/ProjectFrame).
 *
 * What a workbench does with the library (a file put in its film or taken in hand, a thing of the library added or
 * tried over its picture, captions, voices) it gives through the wiring (shell/frame `library`); without it those are
 * left out, and the library is only browsed. While another workbench is shown in that one's place, nothing is tried
 * over its picture, and "+" puts files into the one shown when it takes them (`provide`'s `add`: the canvas), else
 * into the film as before.
 *
 * Where the pane is and whether it is open are the layout's (shell/layout): the pane is drawn there with a workbench
 * in the page or none.
 */
import { onRevealInLibrary, takeRevealed, type Revealed } from '@/lib/library-reveal';
import { FrontContext } from '@/lib/page-front';
import * as React from 'react';
import { api, type MediaMade } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { hostPanelWidth, workspaceOrigin, type HostPanel } from '@/lib/host';
import { chat } from '@/studio';
import { BUILT_IN, fromLibrary, useLibraryIndex } from '@/lib/library';
import { inOwnPacks, OWN_PACKS, packTitle, useOwnPacks } from '@/lib/own-packs';
import { importIntoSaved, refreshSaved, SAVED, savedActions, savedSources, starSaved, useSavedListing, useStarredSaved } from '@/lib/saved';
import { matchesRule, searchWordsOf, useProjectAssets, useLibraryShelf } from '@/lib/library-meta';
import { libraryFileItems } from '@/components/library/LibraryInspector';
import { Folders, Star } from 'lucide-react';
import { askShare } from '@/lib/community-share';
import { relOf, useLibraryPlaces } from '@/lib/library-places';
import { fileRef, stillUrl } from '@/lib/file-refs';
import type { MediaListing, MediaSources, WorkspaceResource } from '@/lib/workspace-resources';
import type { ResourceKind } from '@/lib/resource-drag';
import { LibraryDrawer, type LibraryActions } from '@/components/library/LibraryDrawer';
import { LibraryPage } from '@/components/LibraryPage';
import { PluginsWindow } from '@/components/PluginsWindow';
import { CommunityBoundary } from '@/components/CommunityBoundary';
import { closePlugins, openYourSkills } from '@/lib/plugins-window';
import { sourcesApi } from '@/lib/project-sources';
import { MediaPool, type ImportProgress } from '@/components/MediaPool';
import type { ContextMenuEntry } from '@/components/ContextMenu';
import { OtherProjectMedia } from '@/components/OtherProjectMedia';
import { ownInHand } from '@/components/film-library/in-hand';
import type { useToast } from '@/components/Toast';
import { AssetViewer, type Viewed } from '@/components/viewer/AssetViewer';
import { useOtherProjects } from '@/lib/other-projects';
import { WorkspaceLibraryPane } from '@/components/WorkspaceLibraryPane';
import { FilmLibraryPlace } from './film-library';
import { ShareIcon } from '@/components/ShareIcon';
import type { useProjectFrame } from './ProjectFrame';
import { useWiring, useWiringsOf, wiringStore, type Wiring } from './frame';
import { fileTakers } from '@/studio/hub';

/* no template's try failed, and no way out of a try: what the drawer is given when no workbench tries anything */
const NO_STATUS: Partial<Record<string, 'failed'>> = {};
const nothing = () => {};

/**
 * What the library shows of the project `projectId`, whichever workbench is shown. `of`: what the frame holds that it
 * reads (the project's files, where their pictures come from, how they were made, the toast, the workbench whose
 * element is shown, the layout's way to open the pane).
 */
export function useLibraryShown(projectId: string, of: {
  listing: MediaListing | null; mediaSources: MediaSources; mediaMade: Record<string, MediaMade>; toast: ReturnType<typeof useToast>; showing: string | null;
  openLibrary: (open: boolean) => void;
}) {
  const t = useT();
  const { listing, mediaSources, mediaMade, toast, showing, openLibrary } = of;
  /* the workbenches the library works in (their wiring's `library`: the edit's), and whether the one shown is one: while
     another is shown in its place, nothing is tried over that one's picture, a file found is taken in hand there only
     quietly, and "+" puts files into the one shown when it takes them (`provide`'s `add`: the canvas) */
  const libraries = useWiringsOf('library');
  const takers = React.useSyncExternalStore(fileTakers.subscribe, fileTakers.get);
  const libraryHere = showing == null || libraries.has(showing);
  const filesTo = !libraryHere && showing != null && takers.has(showing) ? showing : null;
  const libraryOwner: string | null = libraries.keys().next().value ?? null;
  const { show: showToast } = toast;
  /* a file of the media pane as a reference: shown by its poster (a video, a page) or itself (a still, on Studio's
     origin: see stillUrl) */
  const refOfFile = React.useCallback((file: WorkspaceResource, made: MediaMade | undefined = mediaMade[file.path]) => fileRef(file, file.kind === 'mg' ? mediaSources.pagePoster?.(file)
    : file.kind === 'image' ? stillUrl(projectId, file.path, Math.round(file.mtimeMs)) : file.kind === 'video' ? mediaSources.poster?.(file) : undefined, made), [mediaSources, projectId, mediaMade]);
  /* a file of the media library or of Saved pointed at for the agent: brought into the project first (how it was made comes
     with it), so what the agent is given is a file of the project it can use as it is */
  const referOutside = React.useCallback(async (file: WorkspaceResource) => {
    if (!chat.refer) return;
    try {
      const taken = await api.takeSaved(projectId, file.path);
      if (!('path' in taken)) return;
      const made = (await api.mediaMade(projectId).catch(() => ({} as Record<string, MediaMade>)))[taken.path];
      const { bundle: _bundle, ...rest } = file;
      chat.refer?.(refOfFile({ ...rest, path: taken.path }, made));
    } catch (e) { toast.showError(e instanceof Error ? e.message : String(e)); }
  }, [projectId, refOfFile, toast]);
  /* a sound, a piece of music or a template's music of the library could not be fetched: said */
  const onLibraryDownloadFailed = React.useCallback(() => showToast(t('assetDrawer.networkRetry')), [showToast, t]);
  /* clips (and files) kept to use again in any project (lib/saved, studio/server/saved.mjs): the timeline's, the
     picture's and the media pane's "Add to Saved" */
  const saveThings = React.useCallback(async (what: Parameters<typeof api.save>[1], n: number) => {
    if (!n) return;
    try {
      await api.save(projectId, what);
      refreshSaved();
      const place = what.into?.split('/').at(-1) ?? '';
      toast.show((n === 1 ? t('saved.added') : t('saved.addedMany')).replace('{n}', String(n)).replace('{place}', place));
    } catch (e) {
      toast.showError(t('saved.failed').replace('{error}', e instanceof Error ? e.message : String(e)));
    }
  }, [projectId, t, toast]);
  const saveFiles = React.useCallback((files: WorkspaceResource[], into: string) => {
    const list = files.map((f) => ({ path: f.path, name: f.name, ...(f.durationMs ? { durationMs: f.durationMs } : {}), ...(f.w ? { w: f.w } : {}), ...(f.h ? { h: f.h } : {}) }));
    void saveThings({ files: list, into }, list.length);
  }, [saveThings]);
  /* Each project opens on its own files, even if the previous project was browsing another film. */
  const [asked, switchMedia] = React.useState('project');
  const { ready: placesRead, folders } = useLibraryPlaces();
  /* Removing a shared folder falls back to All files within Files. `other:<id>`: another project's files (`others`). */
  const others = asked.startsWith('other:');
  const mediaScope = asked === 'project' || others || asked.startsWith('library:') || !placesRead || folders.some((p) => p.path === asked) ? asked : 'library:all';
  /* the Library's own places are scopes too (`library:all`, `library:recent`, `library:collection:<id>`,
     `library:smart:<id>`: the drawer's 资产, as the Library's page has them) */
  const libraryPlace = mediaScope.startsWith('library:') ? mediaScope.slice('library:'.length) : null;
  const shelf = useLibraryShelf(mediaScope !== 'project' && !others);
  const smart = libraryPlace?.startsWith('smart:') ? shelf?.collections.find((c) => c.id === libraryPlace.slice('smart:'.length)) ?? null : null;
  const [revealMedia, setRevealMedia] = React.useState<{ path: string; seq: number; highlight: boolean; folder?: boolean; done?: boolean } | null>(null);
  const mediaRevealed = React.useCallback((seq: number) => {
    setRevealMedia((request) => request?.seq === seq && !request.done ? { ...request, done: true } : request);
  }, []);
  /* the drawer's media: only the project's own; what it took from the library (lib/library fromLibrary) is shown in
     the library's own category, tried there without being listed here */
  const libraryIndex = useLibraryIndex();
  const scopedListing = React.useMemo(() => {
    if (!listing || mediaScope !== 'project') return listing;
    const keep = (f: { path: string }) => f.path === revealMedia?.path || !fromLibrary(f.path, libraryIndex?.items ?? null);
    return { ...listing, files: listing.files.filter(keep), pages: listing.pages.filter(keep) };
  }, [listing, mediaScope, libraryIndex, revealMedia?.path]);
  const [savedDirectory, setSavedDirectory] = React.useState('');
  const [savedQuery, setSavedQuery] = React.useState('');
  const libraryView = libraryPlace ? (libraryPlace === 'recent' ? 'recent' : libraryPlace === 'starred' ? 'starred' : libraryPlace.startsWith('collection:') ? libraryPlace : 'all') : '';
  /* a pack of the person's own (lib/own-packs), or one of its parts: every file in its folder */
  const ownPackAt = libraryPlace?.startsWith('ownpack:') ? libraryPlace.slice('ownpack:'.length) : null;
  const savedRead = useSavedListing(mediaScope !== 'project' && !others, true, ownPackAt ? { base: `${OWN_PACKS.slice(SAVED.length + 1)}/${ownPackAt}`, view: 'all' }
    : libraryPlace ? { view: libraryView } : { base: relOf(mediaScope), at: savedDirectory, query: savedQuery });
  const ownPacksAll = useOwnPacks();
  const lang = useLanguage();
  const ownPackName = ownPackAt ? (() => { const [id, part] = ownPackAt.split('/'); const pack = ownPacksAll.find((p) => p.id === id); return part ?? (pack ? packTitle(pack, lang) : id); })() : null;
  const starredNow = useStarredSaved();
  /* As in the full Library, packs have dedicated entries and don't also appear in All files or Recently added. */
  const savedListing = React.useMemo(() => {
    if (!savedRead.ready || ownPackAt || !libraryPlace) return savedRead;
    const keep = (f: WorkspaceResource) => !inOwnPacks(f.path) && (!smart?.rule || matchesRule(f, savedRead.meta[f.path], smart.rule, starredNow));
    return { ...savedRead, files: savedRead.files.filter(keep), pages: savedRead.pages.filter(keep) };
  }, [savedRead, ownPackAt, libraryPlace, smart, starredNow]);
  const savedImport = React.useCallback((files: File[], into: string, onProgress: ImportProgress) => importIntoSaved(files, into, onProgress, t('assets.uploadFailed')), [t]);
  /* the file a workbench was just asked to take in hand (showFile), with what it gave the library then: the media
     pane is told that file is in hand until the workbench says what is. The shell and a workbench are drawn one after
     the other, so without it the pane could be drawn on the file asked for before it is known to be the one in hand */
  const [askedInHand, setAskedInHand] = React.useState<{ path: string; of: NonNullable<Wiring['library']> } | null>(null);
  /**
   * Find a file in Assets; another workbench shown points it out without replacing the editing selection. The pane is
   * opened, and the file is taken in hand by the workbench the library works in (with another shown over it, in hand only).
   */
  const showFolder = React.useCallback((path: string) => {
    if (!listing || typeof path !== 'string') return;
    const rel = path.startsWith('assets/') ? path.slice('assets/'.length) : null;
    if (rel !== null ? !listing.dirs.includes(rel) : !listing.otherDirs?.includes(path)) return;
    openLibrary(true);
    switchMedia('project');
    setRevealMedia(cur => ({ path, folder: true, seq: (cur?.seq ?? 0) + 1, highlight: false }));
  }, [listing, switchMedia, openLibrary]);
  const showFile = React.useCallback((path: string, highlight = false) => {
    const file = listing?.pages.find((f) => f.path === path) ?? listing?.files.find((f) => f.path === path) ?? listing?.others?.find((f) => f.path === path);
    if (!file) return;
    const library = wiringStore.get()?.library;
    openLibrary(true);
    switchMedia('project');
    if (!highlight && library) { setAskedInHand({ path: file.path, of: library }); library.pick(file, libraryHere ? undefined : { quiet: true }); }
    setRevealMedia((cur) => ({ path: file.path, seq: (cur?.seq ?? 0) + 1, highlight }));
  }, [listing, libraryHere, switchMedia, openLibrary]);

  return {
    refOfFile, referOutside, onLibraryDownloadFailed, saveThings, saveFiles,
    mediaScope, switchMedia, folders, revealMedia, setRevealMedia, mediaRevealed, libraryIndex, scopedListing, savedListing, savedImport, setSavedDirectory, setSavedQuery, libraryPlace, shelf, ownPackAt, ownPackName,
    showFile, showFolder, askedInHand, libraryHere, filesTo, libraryOwner,
  };
}

/**
 * The library's pane with its drawer, and the seam that sizes the app's panel while the pane covers it: drawn over the
 * page, where the layout says the pane is (shell/layout), once the project was read. It is the same drawer whichever
 * workbench is shown, so what is open in it stays as one workbench gives way to another.
 */
export function LibraryPlace({ frame }: { frame: ReturnType<typeof useProjectFrame> }) {
  const t = useT();
  /* of a project's timelines kept in the window (lib/page-front), whether this one is in front */
  const front = React.useContext(FrontContext);
  const library = useWiring('library')?.library;
  const {
    projectId, loaded, failure, mediaSources,
    onPick, onBring, onRelink, onCollect, onImport, onMove, onMoveCheck, onDelete, onExtractAudio, onNewFolder, reveal,
    missingMedia, findMissing, madeWords,
    libraryHere, filesTo, libraryOwner, requestFiles,
    refOfFile, referOutside, onLibraryDownloadFailed, saveFiles,
    mediaScope, switchMedia, folders, revealMedia, mediaRevealed, scopedListing, savedListing, savedImport, setSavedDirectory, setSavedQuery, askedInHand, libraryPlace, shelf, ownPackAt, ownPackName,
    toast, showWorkbench, setSettingsOpen,
    libraryPane: pane, openLibrary, updateWorkspace, setPanelWidth,
  } = frame;
  /* One receiver for the active film, including before its library has ever been opened. The selected
     kind consumes its own request once it mounts, even when the drawer was showing a different tab. */
  const [openRequest, setOpenRequest] = React.useState<Revealed>();
  React.useEffect(() => {
    if (!front) return;
    const reveal = () => {
      const request = takeRevealed();
      if (request) { setOpenRequest(request); openLibrary(true); }
    };
    reveal();
    return onRevealInLibrary(reveal);
  }, [front, openLibrary]);
  const paneOpen = pane.open && (pane.dock === 'chat' || pane.dock === 'top' || frame.newWorkbenchTab !== 'active');
  /* Settings › Services, where a voice's service is connected */
  const openServices = React.useCallback(() => { setSettingsOpen('models'); }, [setSettingsOpen]);
  /* a file of the media pane clicked is taken in hand by the workbench shown (its viewer shows it): by none, nothing */
  const pickFile = React.useCallback((file: WorkspaceResource | null) => { wiringStore.get()?.library?.pick(file); }, []);
  const pickSavedFile = React.useCallback((file: WorkspaceResource | null) => { wiringStore.get()?.library?.pick(file, { saved: true }); }, []);
  const pauseWorkbench = React.useCallback(() => { wiringStore.get()?.pause?.(); }, []);
  const { show: showToast } = toast;
  /* a project that brings skills not allowed in it yet says so as it opens, once, with the way to look at them
     (src/skills.mjs projectSkillAllowed): nothing of them reaches an agent until then. They are looked at among the
     person's skills, each waiting one with its own button to look at it and allow it (lib/plugins-window openYourSkills) */
  React.useEffect(() => {
    if (!projectId) return;
    let live = true;
    void sourcesApi.skills(projectId).then((list) => {
      const waiting = list.filter((k) => k.waits).length;
      if (live && waiting) showToast(t('assetDrawer.projectSkillsWaiting').replace('{n}', String(waiting)), { label: t('assetDrawer.reviewAndAllow'), run: openYourSkills });
    }, () => {});
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);
  /* the person's own files starred: the file menu stars them (or no longer), and they are under 收藏 */
  const starred = useStarredSaved();
  const starMenu = (files: WorkspaceResource[]) => {
    const all = files.length > 0 && files.every((f) => starred.has(f.path));
    /* plain media of the person's own is theirs to share with the Community (several: as a pack); a saved clip or a page is not media */
    const media = files.filter((f) => f.kind === 'video' || f.kind === 'image' || f.kind === 'audio');
    return files.length ? [{ id: 'star', label: t(all ? 'assetDrawer.unstar' : 'assetDrawer.star'), icon: <Star size={14} />,
      onSelect: () => { for (const f of files) void starSaved(f.path, !all); } },
    ...(media.length && media.length === files.length ? [{ id: 'share', label: t('assetDrawer.shareToCommunity'), icon: <ShareIcon size={14} />, onSelect: () => askShare(media.map((f) => f.path)) }] : []),
    { id: 'star-sep', separator: true } as const] : [];
  };
  /* a file of the library here is the Library's too: its stars on its tile, its stars and a collection on its
     right-click (as on the Library's page) */
  const libraryMenu = (files: WorkspaceResource[]) => [
    ...starMenu(files),
    ...(files.length ? [...libraryFileItems(shelf, files.map((f) => f.path),
      { rating: t('desktopNavigation.libRating'), none: t('desktopNavigation.libNoRating'), collection: t('desktopNavigation.libAddToCollection'), newName: t('desktopNavigation.libNewCollectionName') },
      (id) => switchMedia(`library:collection:${id}`)), { id: 'lib-sep', separator: true } as const] : []),
  ];
  /* what of the library this film has taken: the Library's files in it, the film's files from it (marked both ways) */
  const film = useProjectAssets(projectId, scopedListing);
  const kindWord = (file: WorkspaceResource) => file.kind === 'mg' ? t('assets.kindPage') : file.name.includes('.') ? file.name.split('.').pop()!.toUpperCase() : '';
  const libraryBadge = (file: WorkspaceResource) => {
    const stars = savedListing.meta[file.path]?.rating ?? 0;
    const said = stars ? `${kindWord(file)} · ${'★'.repeat(stars)}` : kindWord(file);
    return film.inProject.has(file.path) ? `${t('assetDrawer.mediaProject')} · ${said}` : said;
  };
  /* the film's files that came from the Library: said so on their tiles */
  const filmBadge = (file: WorkspaceResource) => film.fromLibrary.has(file.path) ? `${t('assetDrawer.railLibrary')} · ${kindWord(file)}` : undefined;
  const libraryPlaceName = ownPackName ? ownPackName : libraryPlace === 'all' ? t('desktopNavigation.libAllFiles') : libraryPlace === 'recent' ? t('desktopNavigation.libRecent') : libraryPlace === 'starred' ? t('desktopNavigation.libStarred')
    : shelf?.collections.find((c) => libraryPlace?.endsWith(`:${c.id}`))?.name;
  const otherProjects = useOtherProjects(projectId, front && (paneOpen ? 'shown' : 'ready'));
  /* another project's files opened (a double click): the asset viewer over the page, among the others of it */
  const [viewing, setViewing] = React.useState<{ list: Viewed[]; at: number } | null>(null);
  const language = useLanguage();
  /* where the drawer writes the way out of a try when no workbench has a place for it */
  const noDismiss = React.useRef<() => boolean>(() => false);
  if (!loaded || failure) return null;
  /* the file the workbench was just asked to take in hand, until it says what is in hand (see `askedInHand`) */
  const asked = askedInHand && askedInHand.of === library ? askedInHand.path : null;
  /* another workbench shown in the place of the one the library works in: nothing is tried over that one's picture; with
     one shown that takes files, a page, a sound or a template goes to it, anything else to the film, which is shown */
  const actions: LibraryActions = filesTo ? {
    ...library?.actions,
    add: (item) => {
      if (['page', 'sound', 'group'].includes(item.kind)) void requestFiles(filesTo, `${BUILT_IN}/${item.id}`, true);
      else if (library) { if (libraryOwner) showWorkbench(libraryOwner); library.actions.add(item); }
    },
    tryOut: () => {},
  } : !libraryHere && library ? { ...library.actions, tryOut: nothing } : library?.actions ?? { add: nothing, tryOut: nothing };
  /* what of the files a category of the drawer shows (`kinds`, null: all of them) */
  const only = (kinds: readonly ResourceKind[] | null, of: MediaListing | null): MediaListing | null => (!of || !kinds ? of
    : { ...of, files: of.files.filter((f) => kinds.includes(f.kind)), pages: kinds.includes('mg') ? of.pages : [] });
  /* a file of this project's used: by the editor shown, by the film that is only played there, or by another workbench
     that takes files (an editor out of sight would put it into a film nobody sees) */
  const addOwn = (file: WorkspaceResource) => {
    const hand = libraryHere ? null : wiringStore.get()?.hand, held = hand && ownInHand(file);
    if (held) void hand!.put(held);
    else if (filesTo) void requestFiles(filesTo, file.path);
    else library?.add(file, false);
  };
  /* a file of another project added here: copied into this one's assets, then added as one of its own */
  const otherProject = mediaScope.startsWith('other:') ? mediaScope.slice('other:'.length) : null;
  const addFromOther = (file: WorkspaceResource) => {
    if (!otherProject) return;
    void api.fromProject(projectId, otherProject, file.path).then(
      (path) => addOwn({ ...file, path }),
      (e: unknown) => toast.showError(e instanceof Error ? e.message : String(e)));
  };
  const otherImports: ContextMenuEntry[] = otherProjects?.length ? [{
    id: 'other-projects', label: t('filmLibrary.otherFilms'), icon: <Folders size={14} />,
    submenu: otherProjects.map(({ id, name }): ContextMenuEntry => ({ id, label: name, onSelect: () => switchMedia(`other:${id}`) })),
  }] : [];
  const media = (kinds: readonly ResourceKind[] | null) => otherProject ? (
    <OtherProjectMedia projectId={otherProject} name={otherProjects?.find((p) => p.id === otherProject)?.name} kinds={kinds}
      /* a click shows it in the viewer, from its project (placed from there, it is copied in); a double click opens it */
      selectedPath={library?.pickedFrom === otherProject ? library.pickedPath : null}
      onSelectFile={(file, sources) => library?.pick(file, file ? { from: { project: otherProject, sources } } : undefined)}
      onOpen={(files, file, sources) => setViewing({ list: files.map((f): Viewed => ({ kind: 'file', file: f, sources })), at: Math.max(0, files.findIndex((f) => f.path === file.path)) })}
      onAdd={addFromOther} />
  ) : mediaScope !== 'project' ? (
    <MediaPool
      key={mediaScope}
      projectId={mediaScope}
      rootName={libraryPlace ? libraryPlaceName : folders.find((p) => p.path === mediaScope)?.name}
      listing={only(kinds, savedListing)}
      wordsOf={(f) => searchWordsOf(savedListing.meta[f.path])}
      onFolderChange={setSavedDirectory} onSearchChange={setSavedQuery}
      sources={savedSources}
      selectedPath={library?.pickedSaved ? library.pickedPath : null}
      onSelectFile={pickSavedFile}
      onImport={savedImport}
      onMove={savedActions.move}
      onDelete={savedActions.remove}
      onNewFolder={savedActions.newFolder}
      onReveal={savedActions.reveal}
      onPick={onPick}
      onBring={(paths, into, mode) => savedActions.bring(paths, into, mode)}
      {...(chat.refer ? { onReferFile: (file: WorkspaceResource) => void referOutside(file) } : {})}
      scope="saved"
      browser={{ menu: libraryMenu, badge: libraryBadge, ...(libraryPlace ? { flat: true, ...(libraryPlace === 'recent' ? { recent: true } : {}) } : {}),
        /* a pack of one's own, empty: what goes in it, and the way to */
        ...(ownPackAt ? { empty: { title: t('assetDrawer.packEmpty'), body: t('assetDrawer.packEmptyNote') } } : {}) }}
      onAdd={filesTo ? (file) => { void requestFiles(filesTo, file.path, true); } : library ? (file) => library.add(file, true) : undefined}
    />
  ) : (
    <MediaPool
      key={mediaScope}
      projectId={projectId}
      listing={only(kinds, scopedListing)}
      sources={mediaSources}
      usedSrcs={library?.usedSrcs}
      selectedPath={asked ?? (library && !library.pickedSaved ? library.pickedPath : null)}
      onSelectFile={pickFile}
      onImport={onImport}
      onMove={onMove}
      onMoveCheck={onMoveCheck}
      onDelete={onDelete}
      onExtractAudio={onExtractAudio}
      onNewFolder={onNewFolder}
      onDropClips={library?.onDropClipsForAssets}
      onReveal={reveal}
      onPick={onPick}
      onBring={onBring}
      onRelink={onRelink}
      onCollect={onCollect}
      missing={missingMedia.length}
      onFindMissing={() => void findMissing()}
      wordsOf={madeWords}
      onSave={folders.length ? saveFiles : undefined}
      saveFolders={folders}
      scope="project"
      badgeOf={filmBadge}
      {...(chat.refer ? { fileRef: refOfFile, onRefer: chat.refer } : {})}
      reveal={revealMedia}
      onRevealed={mediaRevealed}
      shown={paneOpen}
      litPath={library?.litPath ?? null}
      moreImports={otherImports}
      onAdd={filesTo || library || !libraryHere ? addOwn : undefined}
    />
  );
  const docked: React.ComponentProps<typeof LibraryDrawer> = {
    projectId, folder: loaded.project.path, media, mediaScope, onMediaScope: switchMedia,
    mediaRequest: revealMedia?.done ? undefined : revealMedia?.seq,
    openRequest, onRequestShown: request => setOpenRequest(current => current === request ? undefined : current),
    actions, tried: library?.tried ?? null, templateStatus: library?.templateStatus ?? NO_STATUS,
    previewBar: libraryHere ? library?.preview.bar ?? null : null,
    previewPicture: libraryHere ? library?.preview.picture ?? null : null,
    dismissRef: library?.preview.dismissRef ?? noDismiss,
    onPreviewStart: libraryHere ? library?.preview.begin ?? nothing : pauseWorkbench,
    onDownloadFailed: onLibraryDownloadFailed, shown: paneOpen && front, under: pane.under, beside: pane.beside,
    onUpload: (files, into) => {
      if (into === 'project') void onImport(files, 'assets', () => {});
      else void savedImport(files, into, () => {}).catch((e: unknown) => toast.showError(e instanceof Error ? e.message : String(e)));
    },
    onKeep: (path, name, into) => saveFiles([{ path, name } as WorkspaceResource], into),
    captions: library?.captions, covers: library?.covers, speak: library?.speak, recorder: library?.recorder, onServices: openServices,
    onPickSaved: pickSavedFile, onReferFile: chat.refer ? (file) => void referOutside(file) : undefined,
    onAddSaved: filesTo ? (file) => { void requestFiles(filesTo, file.path, true); } : library ? (file) => library.add(file, true) : undefined,
  };
  return (
    <>
      {pane.seam ? <PanelSeam panel={{ label: pane.seam.label, width: pane.seam.width, setWidth: setPanelWidth }} bottom={pane.seam.bottom} side={pane.seam.side} workspaceLeft={frame.workspaceLeft} /> : null}
      <WorkspaceLibraryPane open={paneOpen} dock={pane.dock} side={'side' in pane ? pane.side : undefined}
        rect={pane.rect}
        onResize={updateWorkspace}>
        {/* in the app's chat column it is the Library itself, beside the film (components/film-library) */}
        {(pane.dock === 'chat' || pane.dock === 'top') && !docked.covers ? <FilmLibraryPlace frame={frame} front={front} open={paneOpen && front} files={media(null)} />
          : docked.covers ? <LibraryDrawer {...docked} /> : <LibraryPage projectId={projectId} docked={docked} />}
      </WorkspaceLibraryPane>
      {viewing ? <AssetViewer list={viewing.list} at={viewing.at} lang={language} onAt={(at) => setViewing({ ...viewing, at })} onClose={() => setViewing(null)} /> : null}
      {/* the plugins, in a window of their own (lib/plugins-window opens it): the window's one, drawn by the page in
          front only (lib/page-front; each kept page drew it, the Community twice, one under the other) */}
      {front ? <CommunityBoundary><PluginsWindow projectId={projectId}
        onShowWorkbench={(plugin) => { if (plugin.workbench) { closePlugins(); showWorkbench(plugin.workbench); } }} /></CommunityBoundary> : null}
    </>
  );
}

/**
 * The seam that sizes the app's panel while Studio's assets drawer covers it (the panel's own seam is under the
 * drawer then): the same 10 px strip over the column's right edge, dragged or moved with the arrow keys.
 */
function PanelSeam({ panel, bottom, side, workspaceLeft }: { panel: Pick<HostPanel, 'label' | 'width' | 'setWidth'>; bottom: number; side: 'left' | 'right'; workspaceLeft: number }) {
  const drag = React.useRef<{ x: number; width: number } | null>(null);
  return (
    <div role="separator" aria-orientation="vertical" aria-label={panel.label} tabIndex={0} data-host-panel=""
      className="workspace-resize-handle fixed z-[38] w-[9px] cursor-col-resize touch-none outline-none"
      style={{ top: workspaceOrigin().top, bottom, left: side === 'right' ? `calc(100vw - ${hostPanelWidth()} - 4px)` : `calc(${workspaceLeft}px + ${hostPanelWidth()} - 5px)` }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, width: panel.width };
        document.body.style.cursor = 'col-resize';
      }}
      onPointerMove={(e) => { if (drag.current) panel.setWidth(drag.current.width + (e.clientX - drag.current.x) * (side === 'right' ? -1 : 1)); }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        panel.setWidth(drag.current.width + (e.clientX - drag.current.x) * (side === 'right' ? -1 : 1), true);
        drag.current = null;
        document.body.style.cursor = '';
      }}
      onLostPointerCapture={() => { drag.current = null; document.body.style.cursor = ''; }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        panel.setWidth(panel.width + (e.key === 'ArrowRight' ? 24 : -24) * (side === 'right' ? -1 : 1), true);
      }} />
  );
}
