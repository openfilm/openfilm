// @ts-check
/**
 * OpenFilm Studio's server: one process for the whole editor. Three origins, so a web page can never reach the editor:
 *
 *   http://127.0.0.1:<port>      the editor's pages and its API. The API needs the launch key: as a cookie, set by
 *                                any page's address with ?key=… (/open?key=… too), or as `x-studio-key` (the CLI).
 *                                The key stays in the pages' address, so a copied address opens Studio anywhere on
 *                                this machine (another browser, an agent's preview). Writes from a browser must come
 *                                from this origin.
 *   http://localhost:<port + 1>  the film itself: project files, read only, for the preview (see pages.mjs).
 *   http://localhost:<port + 2>  the plugins people made: their pages, and the project's files for them, written only
 *                                with the person's leave (see plugin-pages.mjs); any free port when that one is taken.
 *
 * Each answers only requests addressed to 127.0.0.1, localhost or [::1] at its own port (ownHost): another site
 * whose name is pointed at this machine (DNS rebinding) gets nothing, not even /api/health.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, normalize, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { whenFree, writingFor, writingSession } from './atomic.mjs';
import { pipeline } from 'node:stream';
import { readdir, readFile, symlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { readPage, writePage } from './page-text.mjs';
import { colorFileGroups } from './color-file-groups.mjs';
import { beginIn, beginning } from './begin.mjs';
import { pagePicture } from './page-picture.mjs';
import { FileError, bringIn, collect, extractAudio, freezeFrame, importFile, inside, listFiles, makeFolder, moveCheck, moveFile, readable, relink, trashFile } from './files.mjs';
import { withLinksNow } from './library-links.mjs';
import { bringIntoLibrary, dropEmptyFolder, elsewhere, importLibraryFile, keepFrame, moveLibraryFile, moveLibraryFiles, shownAt, trashLibraryFile } from './library-files.mjs';
import { mediaReferences } from '../../src/media-links.mjs';
import { MediaError, firstPage, frame, loudness, playableSound, playsAsIs, poster, probe, sceneCuts, soundsOfVideoFiles, strip, stripPicture, soundAhead, waveform } from './derived.mjs';
import { followed } from './follow.mjs';
import {
  HistoryError, checkoutVersion, copyVersion, deleteVersions, discardChanges, log, nameVersion, recoverVersions, restoreFiles, restoreLost, saveVersion,
  status as historyStatus, versionChanges,
} from './history.mjs';
import { emptyDeleted, historySize, tidyHistory } from './history-tidy.mjs';
import { keepTurn, turnsKept, undoTurn } from './history-turns.mjs';
import { createTurnJournal } from './turn-journal.mjs';
import { createAutoVersions } from './auto-versions.mjs';
import { createHistoryPreviews } from './history-previews.mjs';
import { previewPressure } from './preview-pressure.mjs';
import { ownHost, servable, startPages } from './pages.mjs';
import { transferLibraryEntries } from './library-transfer.mjs';
import { HttpError, asking, cookie, errorText, json, readJson } from './http.mjs';
import { acceptWebSocket } from './websocket.mjs';
import {
  ProjectError, createFolder, createProject, deleteFolder, deleteProject, duplicateProject, libraryRoot, listFolders, listProjects, locateProject, markOpened, moveFolder, moveLibrary,
  agentKeyOf, moveProjectToFolder, openProject, projectById, projectSnapshot, renameFolder, renameProject, studioHome, studioKey, TOOL_DIR, unlistProject,
} from './projects.mjs';
import { FetchError, createFetches } from './fetch-repo.mjs';
import { onDesktopAccountChanged, envNames, providerKey, readSettings, sealKeysWith, sealPlainKeys } from './keys.mjs';
/* the app's Studio seals the person's keys with it (startStudio `sealer`) */
export { vaultSealer } from './keys.mjs';
import { BrowseError, browseFolder, browsePlaces } from './browse.mjs';
import { exampleFolder, exampleVideo, forgetIndex, listCollections, listExamples, listFeatured, listMore, listNews, listTutorials, refreshIndex } from './examples.mjs';
import { myCollections, removeCollection, saveCollection } from './community-collections.mjs';
import { FeedError, readFeed } from './community-feed.mjs';
import { startCommunityLive } from './community-live.mjs';
import { indexCurrent, indexIs } from './community-index.mjs';
import { communityActivities, pictureKind } from './community-activities.mjs';
import { homeCards } from './home-cards.mjs';
import { activityJoin } from './community-share.mjs';
import { festivalBodyLimit, festivalRequest, screeningPreviews } from './festival.mjs';
import { festivalBadges } from './festival-badges.mjs';
import { festivalKey } from './festival-account.mjs';
import { desktopEvents } from './community-events.mjs';
import { signInState } from './sign-in.mjs';
import { pickFiles, pickFolder } from './folder-picker.mjs';
import { PROXY_HEIGHTS, readPrefs, writePrefs } from './prefs.mjs';
import { deleteBeautyPreset, readBeautyPresets, renameBeautyPreset, saveBeautyPreset } from './beauty-presets.mjs';
import { MAX_COLOR_PRESET_BODY, colorPresetFile, deleteColorPreset, readColorPresets, renameColorPreset, saveColorPreset } from './color-presets.mjs';
import { lookPresetsRoute } from './look-presets.mjs';
import { ensurePlayback, previewPlaying, proxyScan, readyProxy } from './proxies.mjs';
import { stopVisionDownloads } from '../../src/vision-assets.mjs';
import { npmOpenfilm, olderThanThis } from '../client.mjs';
import { createWatchers } from './watch.mjs';
import { projectMissing } from './project-presence.mjs';
import { installedFonts } from './fonts.mjs';
import { addTextFont, isFontFile, projectFonts, resolveIn } from './project-fonts.mjs';
import { busyInPlugins, closePlugins, fromPlugins, historyHooks, noteFor, noteSaid, openedByPlugins, playedByPlugins, projectCoverReader, tellPlugins, watchedByPlugins } from './plugin-hooks.mjs';
import { CoverError, clearCover, readCover, readCoverBody, setCover, setCoverFromFile } from './cover.mjs';
import { BUILT_IN, catalogNow, fetchItem, forgetMaterialsFolder, libraryAdded, libraryFavorites, libraryFileFetched, libraryIndex, libraryVoices, listAsSaid, notHere, withPairs, refreshCommunity, setLibraryAdded, setLibraryFavorites, streamLibrary } from './library.mjs';
import { addedRecord } from './media-added.mjs';
import { createMediaIndexer, mediaSummary } from './media-index.mjs';
import { carryMade, madeView } from './media-made.mjs';
import { pluginOfSkill, PLUGINS, pluginStates, pluginsDir, removePlugin, setPluginOn, setWorkbenchOrder, setWorkbenchStart, workbenchOrder, workbenchStart } from '../../src/plugins.mjs';
import { createReconnector, missingMedia, reconnect } from './media-reconnect.mjs';
import { AUTO, appParts, assetParts, autoClean, autoCleanOn, cacheBudget, checkRoom, clearAppCache, clearProjectCache, lastAutoClean, setAutoClean, skillParts, storage, storageHint, sweepProjectCopies } from './storage.mjs';
import { bringKept, bringMaterials } from './assets-move.mjs';
import { chooseSaved, chooseStorage, replaceSaved } from './saved-location.mjs';
import { moveToTrash } from './trash.mjs';
import { SavedError, TEXT_COMPONENT, TEXT_OWN_FONTS, bundlePoster, copyFromLibrary, libraryPath, savePack, libraryRel, libraryRoot as savedLibrary, prepareSaveFile, takeSaved } from './saved.mjs';
import { editOwnPack, ownPacks } from './own-packs.mjs';
import { sourceLine, addLibraryAsset, assetCatalog, assetUsage, projectAssets, catalogListing, editAssets, editCollection, libraryShelf, existingLibraryAsset, moveAssetCatalog, moveAssets, refreshLibraryReferences, registerLibraryLinks, registerLibraryFolder, repairLibraryReferences, forgetAssets, forgetLibraryPath, savedStarKey, starredListing, starredPaths, usesChanged, leaveOut } from './asset-library.mjs';
import { libraryTidy } from './library-looks.mjs';
import { librarySorted } from './library-sort.mjs';
import { libraryWall } from './library-wall.mjs';
import { binFollows, putBack, sweepBin, throwAway } from './library-bin.mjs';
import { carrySources, takenApart } from './library-liked.mjs';
import { aboutFile, librarySays } from './library-words.mjs';
import { libraryColours } from './library-colours.mjs';
import { seenLike, seenThings, seenWords } from './library-seen.mjs';
import { brandsRoute } from './brands.mjs';
import { tryOut } from './tried.mjs';
import { boardsRoute } from './boards.mjs';
import { rolesRoute } from './roles.mjs';
import { stockRoute } from './stock.mjs';
import { webRoute } from './web-finds.mjs';
import { sweepWatched, watchedRoute } from './watched.mjs';
import { addCredits } from './credits.mjs';
import { copyOut } from './library-export.mjs';
import { defaultPlace, ensureShelf, readColors, readHidden, readNotes, readShelf, readSites, readSmart, shelfMoved, shelfRemoved, writeColors, writeNotes, writeShelf, writeSites, writeSmart } from './library-places.mjs';
import { editFileSpaces, fileSpaces, protectSpaces } from './file-spaces.mjs';
import { clipKind, isPage, soundOnly } from '../../src/media-kind.mjs';
import { PROJECT_DIR, isProjectFolder, namesPath, outerProject, projectMarks, projectParts } from '../../src/project-folder.mjs';
import { listenLocal } from '../../src/listen-local.mjs';
import { binDelete, binList, binProject, binRestore, recycle } from './recycle-bin.mjs';
import { allowProjectSkill, appIconIn, revocationOf, revokedNow, trustedNow, pluginTrusted, skillFiles, commandsIn, coreSkills, elementIn, keeps, listSkills, moveToMine, offeredSkills, ownSkills, pluginRuns, projectSkillAllowed, pluginWrites, removeSkill, setPluginRuns, setPluginWrites, setSkillCover, setSkillOn, skillOrigins, skillsOff, thisPlatform } from '../../src/skills.mjs';
import { startPluginPages } from './plugin-pages.mjs';
import { startPluginHost } from './plugin-host.mjs';
import { doorRoute, serviceRunRoute, useServicePrograms } from './service-programs.mjs';
import { useProgramHooks } from './program-hooks.mjs';
import { programHelper } from './program-studio.mjs';
import { connectorId } from '../../src/connector-list.mjs';
import { createPluginServers } from './plugin-servers.mjs';
import { communityStats, countInstall, keepStatsIn } from './community-stats.mjs';
import { searchCommunity } from './community-search.mjs';
import { badgeInbox, creatorBadges, creatorBadgeArt } from './community-badges.mjs';
import { badgeKey, communityMember, offerKeepsakes } from './community-keepsakes.mjs';
import { keepSocialIn, socialChanged, sendViews, addComment, keepCommentPicture, communityProfile, communityService, entryComments, likedComments, setCommentLike, follow, mySubmissions, notifications, readNotifications, unreadNotifications, people, readPublicProfile, readPublicProfiles, PROFILES_AT_ONCE, removeComment, reportEntry, setLike, socialCounts, socialMine, saveCommunityProfile, shareJob, shareJobs, shareAgain, cancelShare, putShareAway, shareKinds, shareables, sharesRunning, holdShares, resumeShares, README, startCodeShare, startShare, withdrawSubmission, deleteWork, communityTutorial, keepTutorialPicture, keepTutorialPictureFrom, keepTutorialMedia, startTutorialShare, tutorialMediaFile, tutorialPictureFile, tutorialAgain, articleAgain, myWorks, setAvatar, removeAvatar, workWords, setWorkWords } from './community-share.mjs';
import { fetchHostedFile, fetchHostedProject, hostedAddress, parseHosted } from './fetch-hosted.mjs';
import { communityPictures, tutorialCover, tutorialPictureKey } from './community-pictures.mjs';
import { publishCheck } from '../../src/publish-cli.mjs';
import { autoUpdateSkills, communitySources, entrySharers, entrySources, setCommunitySources, catalogSkills, installSkill, installedStanding, readCatalog, readDiscover, replaceSkill, rollbackSkill, setAutoUpdate, skillVersions, uninstallSkill } from './skill-catalog.mjs';
import { createLogoutRetries } from './logout-retries.mjs';
import { freshProviders, listProviders, providersRoute, servicesReady } from './providers/index.mjs';
import { voicesRoute } from './voices.mjs';
import { speechRoute } from './speech.mjs';
import { localModelsRoute } from './local-models.mjs';
import { agentWriteRoute } from './agent-write.mjs';
import { clipToolsRoute } from './clip-tools.mjs';
import { colorProvenanceRoute } from './color-provenance.mjs';
import { createAsks, getRoute, subtitleTranscriber, subtitleTranslator } from './get.mjs';
import { chosenFolder, locations, savedRoot, sharedHome, sharedPref } from '../../src/locations.mjs';
import { doctor } from '../../src/doctor.mjs';
import { recentProblems, recordProblem } from '../../src/problems.mjs';
import { exportDiagnostics } from './diagnostics.mjs';
import { reveal } from './reveal.mjs';

/** @typedef {import('./http.mjs').Req} Req @typedef {import('./http.mjs').Res} Res */

/* the session cookie's name carries the port: cookies are per host, not per port, so two Studios on 127.0.0.1 (an
   installed one and a checkout, say) would otherwise sign each other's pages out */
const cookieName = (/** @type {number} */ port) => `openfilm_studio_${port}`;
/* and its twin for a page shown inside another site's frame (an agent's preview pane): a SameSite=Strict cookie is
   neither kept nor sent there, so Studio would say "open it from the address…" however it was opened. This one is
   Partitioned (CHIPS): kept for that frame's top-level site only, so a page elsewhere never has it unless it framed the
   address with the key itself; and a write still has to come from the editor's own origin (authorize) */
const framedCookieName = (/** @type {number} */ port) => `${cookieName(port)}_framed`;
/** How long `/open` waits, after a restart, for the pages of the Studio before to come back (they retry every second). */
const PAGES_BACK_MS = 3000;
/** The project's website (package.json `homepage`). */
const HOMEPAGE = (() => { try { return String(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).homepage ?? ''); } catch { return ''; } })();
/** Where the desktop app's installers are (product.json `desktop.updates`): empty in a build from source. */
const DESKTOP_FILES = (() => { try { return String(JSON.parse(readFileSync(new URL('../../product.json', import.meta.url), 'utf8')).desktop?.updates ?? '').replace(/\/+$/, ''); } catch { return ''; } })();

/** The card retries a poster that is still being drawn. @param {Res} res @param {Buffer | null} picture @param {string} cache */
function sendPoster(res, picture, cache) {
  if (!picture) {
    res.writeHead(503, { 'retry-after': '5', 'cache-control': 'no-store', 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: 'the poster is being drawn; ask again in a few seconds', code: 'drawing' }));
  }
  res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': cache, 'content-length': picture.length });
  return res.end(picture);
}

/**
 * The desktop app's installer for a system and chip, as the release publishes it, or null: an unknown system or chip,
 * or a build that names no place for installers.
 * @param {unknown} os @param {unknown} arch @param {string} [base]
 */
export function desktopInstaller(os, arch, base = DESKTOP_FILES) {
  if (!base || (arch !== 'arm64' && arch !== 'x64')) return null;
  if (os === 'mac') return `${base}/mac/${arch}/OpenFilm-${arch}.dmg`;
  if (os === 'win') return `${base}/win/${arch}/OpenFilm-Setup-${arch}.exe`;
  return null;
}

/** What an agent is told when it asks for what is the person's own say (personsSay). */
const ONLY_THE_PERSON = "only the person does this, in Studio: it is their security or their money. Tell them what to do and why";

/** What a skill or plugin is let do that changes the code and instructions that run here (skills/<uid>/…). */
const SKILL_SAY = new Set(['installed', 'update', 'replace', 'rollback', 'auto-update', 'on', 'writes', 'runs', 'allow']);

/**
 * Whether a request is the person's own to say, which an agent may not: their security and their money (River,
 * 2026-12-03: agents work beside people across the whole product, except on security and payment). Everything else is open to the agents
 * working beside them, the Community (sharing, posts, comments, likes, follows) and Studio's preferences among it.
 * The person's:
 * - Settings → Services (`providers/…`): a service's key, a sign-in, which account is used or signed out, a custom
 *   service (its address and the key sent there), whether the library is searched at OpenFilm's service (what of it
 *   leaves this computer), and which service and model make each kind of media and translate, or none (which keys pay,
 *   and how much; generation turned off is the person's to turn on: get.mjs)
 * - the code and instructions that run here: a plugin turned on, off or removed (plugins/<id>), a skill or plugin
 *   installed, updated, moved to the one in its place, rolled back, set to update itself, turned on, let write, let
 *   run or let in a project (SKILL_SAY), the models that run on this computer (local-models)
 * - where Studio reads and writes the person's work: the projects' and saved folders (PUT locations/…, and prefs'
 *   `projectsFolder`, refused where prefs are written), and whether what was thrown away is cleaned by itself
 *   (PUT storage/auto)
 * - a voice made from a recording (POST voices), which says they may use whoever speaks in it
 * - money: those services, a service's billing page (providers/<id>/billing), the answer to a paid video request
 *   (get/asks/<id>)
 * - private submission previews, including reads
 * A plugin's own route (plugins/<id>/…, plugin-servers.mjs) is judged as Studio's own at the same
 * path, so no plugin opens one of these to an agent.
 * @param {string[]} parts the path after /api/ @param {string} method @returns {boolean}
 */
export function personsSay(parts, method) {
  if (parts[0] === 'festival') return true;
  if (parts[0] === 'plugins' && parts[1] === 'film' && parts[2] === 'festival') return true;
  if (parts[0] === 'community' && parts[1] === 'badges') return true;
  if (parts[0] === 'plugins' && parts[1] === 'film' && parts[2] === 'community' && parts[3] === 'preview') return true;
  if (method === 'GET' || method === 'HEAD') return false;
  const [head, second] = parts;
  if (head === 'providers' || head === 'local-models') return true;
  if (head === 'locations') return method === 'PUT';
  if (head === 'storage' && second === 'auto') return true;
  if (head === 'voices') return parts.length === 1 && method === 'POST';
  if (head === 'get') return second === 'asks';
  if (head === 'plugins') return parts.length === 2 || (parts.length > 2 && personsSay(parts.slice(2), method));
  if (head === 'skills') return parts.length === 3 && SKILL_SAY.has(parts[2]);
  return false;
}

/** Public listings and their artwork use no account key. Match the whole route so private
 * paths such as social/mine and activities/:id/join still require a desktop sign-in.
 * @param {string[]} parts @param {string | undefined} method */
function publicCommunityRead(parts, method) {
  if (method !== 'GET') return false;
  const [head, group] = parts;
  if (head === 'activities') return parts.length === 1 || (parts.length === 3 && parts[2] === 'picture');
  if (head !== 'community') return false;
  if (parts.length === 2) return [
    'service', 'refresh', 'featured', 'feed', 'search', 'stats', 'collections',
    'profiles', 'social', 'comments', 'tutorials',
  ].includes(group);
  if (group === 'profiles') return parts.length === 3;
  if (group === 'tutorials') return parts.length === 4 || (parts.length === 5 && parts[4] === 'cover');
  return group === 'films' && parts.length === 5 && parts[4] === 'poster';
}

/** A project's history is tidied this long after a version was saved in it, or it was opened (history-tidy.mjs). */
const TIDY_AFTER_MS = 5 * 60_000;
/** How long Studio waits, closing, for a tidy under way: one cut short harms nothing, and is done the next day. */
const TIDY_CLOSE_MS = 3_000;
/** What went wrong with a history action, as the pages word it ('': no word of its own). @param {Error} e */
const errorCode = (e) => (e instanceof HistoryError && e.code) || '';
/* how long after the Community's index changed Studio reads it again behind (see readDiscoverSoon): a page shown, else none */
const SHOWN_SPREAD_MS = 2000;
const HIDDEN_SPREAD_MS = 30_000;


/**
 * Start Studio. `port` 0 picks a free one. `advertise`:
 * write where it listens to ~/.openfilm/run.json (removed on close), which is how the CLI finds this machine's Studio,
 * and open with the machine's key (see studioKey); otherwise the key is new each launch.
 * `onQuit`: what `POST /api/quit` does (by default, close); `stays`: it does nothing and says so (an app's Studio,
 * which its window needs). `editorDir`: the built editor to serve (by default studio/ui/dist); an app that builds
 * Studio's editor into a page of its own (its chat beside it) serves that one. `working`: the folders an app's agent
 * is working in right now (an app with a chat), which cannot be renamed or deleted meanwhile. `askAgent`: in an app with
 * a chat, one question answered by the person's agent's own model, for Studio's own work that needs a model
 * (translating subtitles); without it, that goes to a service connected for it. `sealer`: the person's service keys
 * are kept sealed with it (keys.mjs), those found plain sealed now. `keepKey`: Studio's own `key` is the app's, kept in
 * its memory only: run.json names the agents' key (projects.mjs agentKeyOf, `keyKind: 'agent'`), so no file holds a
 * key to the person's say. `release`: an app's own processes in a project folder (its agent between turns) let go of
 * it, before the folder is renamed. `openPath`: a project file opened in its app (`played`), or shown in the file manager. Resolves once both servers listen.
 * @param {{ port?: number, key?: string, openBrowser?: (url: string) => void, openPath?: (file: string, played: boolean) => void, advertise?: boolean, onQuit?: () => void, stays?: boolean, editorDir?: string, working?: () => string[], askAgent?: import('./get.mjs').AskAgent, indexMedia?: boolean, onPluginDisabled?: (uid: string) => void, onPluginEvent?: (event: import('./watch.mjs').FolderEvent) => void, sealer?: import('./keys.mjs').Sealer, keepKey?: boolean, waitForFfmpeg?: (signal: AbortSignal) => Promise<void>, release?: (path: string) => Promise<void> }} [options]
 */
export async function startStudio({ port = 4747, key, openBrowser = systemBrowser, openPath = (/** @type {string} */ file, /** @type {boolean} */ played) => (played ? openFile : reveal)(file), advertise = false, onQuit, stays = false, editorDir = EDITOR_DIR, working = () => [], askAgent, indexMedia = false, onPluginDisabled, onPluginEvent, sealer, keepKey = false, release, waitForFfmpeg } = {}) {
  void refreshCommunity();
  let COOKIE = cookieName(port);
  let FRAMED = framedCookieName(port);
  /** The key a browser session holds, Studio's or the agents', from either session cookie (null: none). */
  const cookieKey = (/** @type {Req} */ req) => [cookie(req, COOKIE), cookie(req, FRAMED)].find((k) => sameKey(k) || matches(k, agentKey)) ?? null;
  key ??= advertise ? studioKey() : randomBytes(24).toString('hex');
  if (sealer) {
    sealKeysWith(sealer);
    await sealPlainKeys().catch((e) => console.warn(`service keys: not sealed yet (${e instanceof Error ? e.message : String(e)})`));
  }
  const logoutRetries = sealer ? createLogoutRetries() : undefined;
  const privatePreviews = screeningPreviews();
  /* the files the plugins on follow on their own in a watched project (plugin-hooks.mjs `watch`: the film library's
     film.html), read again when a plugin is turned on or off */
  let follows = /** @type {import('./watch.mjs').Follow[]} */ ([]);
  const followAgain = () => watchedByPlugins().then((w) => { follows = w; }, (e) => console.warn(`plugins' watch: ${e instanceof Error ? e.message : String(e)}`));
  const followsRead = followAgain();
  /* a plugin turned on or off: what the plugins follow of a project's folder, and serve of it on the projects' origin
     (their page sources, pages.mjs), read again */
  let pagesTold = () => {};
  const pluginsTurned = (/** @type {string} */ changed) => {
    void followAgain(); pagesTold();
    /* one of OpenFilm's own whose code the plugin host runs, turned off: it is asked nothing more, as anyone's (a
       service is no plugin turned on or off: it is connected in Settings › Services) */
    for (const p of pluginStates()) {
      if (p.on) continue;
      if (p.program && !p.service) pluginHost.stop(`openfilm/${p.id}`);
      /* The desktop app may own resources for a workbench even when the plugin has no MCP server. */
      if (p.mcpServers || (p.id === changed && p.workbench)) onPluginDisabled?.(`openfilm/${p.id}`);
    }
  };
  const watchers = createWatchers({ follows: () => follows, onChange: (root, e) => {
    if (e.type === 'files' || (e.type === 'followed' && !e.missing)) autoVersions.changed(root);
    if (e.type === 'files') mediaIndex.soon(root);
  } });
  /* who wrote what while an agent's turns run in a project (turn-journal.mjs): a turn's record keeps its own writes */
  const turnJournal = createTurnJournal({
    subscribe: (root, listener) => watchers.subscribe(root, listener),
    settle: async (root) => { for (const hooks of await historyHooks()) await hooks.settle?.(root); },
    emit: (root, event) => watchers.emit(root, event),
  });
  /* what is known of the person's media (media-index.mjs): a project's, a moment after its files changed or it was
     opened; `indexMedia` (the Studio the person runs, not one a test starts): every project's, once Studio is up */
  const mediaIndex = createMediaIndexer({
    onError: (root, e) => console.warn(`media index: ${root}: ${e instanceof Error ? e.message : String(e)}`),
    /* media that went missing is looked for unasked (media-reconnect.mjs): the pages hear how many came back */
    onProject: createReconnector({ onFound: (root, found) => watchers.emit(root, { type: 'files', reconnected: found.length }) }),
  });
  const sweepMedia = indexMedia ? setTimeout(() => { void mediaIndex.sweep().catch(() => {}); }, 20_000) : null;
  sweepMedia?.unref();
  /* the copies of footage no one used for a month, and those of footage changed since (storage.mjs
     sweepProjectCopies): every listed project's, a few minutes after Studio is up and a few times a day after that,
     each folder swept once a day; the Studio the person runs only, as the media index */
  /** @type {NodeJS.Timeout | null} */
  let sweepCopies = null;
  /* a project an export or an agent is at work in: what a render reads back there is left */
  const busy = async (/** @type {string} */ path) => {
    const id = (await listProjects()).find((p) => p.path === path)?.id;
    return agentIn(path) || Boolean(id && await busyInPlugins(id));
  };
  const sweepCopiesIn = (/** @type {number} */ ms) => {
    /* and what cleans by itself (storage.mjs autoClean), after them */
    sweepCopies = setTimeout(() => {
      void sweepProjectCopies().catch(() => {}).then(() => autoClean({ busy })).catch(() => {})
        /* and what was kept for Undo of what was thrown away in the library (library-bin.mjs) */
        .then(async () => { if (existsSync(savedRoot())) await sweepBin(await savedLibrary()); }).catch(() => {})
        .finally(() => { if (sweepCopies) sweepCopiesIn(6 * 3600_000); });
    }, ms);
    sweepCopies.unref();
  };
  if (indexMedia) sweepCopiesIn(5 * 60_000);
  /* between them, every few minutes: the caches of a day's work kept within their budget while a project is open, and a
     disk short of room given it back (storage.mjs checkRoom), rather than at the next clean hours later */
  const watchRoom = indexMedia ? setInterval(() => {
    void checkRoom({ working: watchers.roots().length > 0, busy }).catch(() => {});
    /* a video of the web played for an agent goes when its day is over (watched.mjs) */
    void sweepWatched().catch(() => {});
  }, 10 * 60_000) : null;
  watchRoom?.unref();
  /* the routes OpenFilm's own plugins bring (plugin-servers.mjs), each told to the pages of a project as it says */
  const pluginServers = createPluginServers({
    waitForFfmpeg,
    emit: (root, event) => { watchers.emit(root, event); onPluginEvent?.(event); }, exampleFolder: exampleFolderHere,
    projectCoverChanged: (projectId) => toPages({ type: 'project-cover', projectId }),
    translator: (root) => subtitleTranslator(root, { askAgent }), transcriber: subtitleTranscriber,
    folderOf: (project) => pages.folderUrl(project), preview: (root, check) => pages.preview(root, check), open: openFile,
  });
  /** the same for the plugins whose code the plugin host runs (program-studio.mjs), what may spend only for one that says it may */
  /** @type {import('./program-studio.mjs').Helpers} */
  const programHelpers = {
    exampleFolder: exampleFolderHere, projectCoverChanged: (projectId) => toPages({ type: 'project-cover', projectId }),
    translator: (root) => subtitleTranslator(root, { askAgent }), transcriber: subtitleTranscriber,
    folderOf: (project) => pages.folderUrl(project), open: openFile,
    spends: (uid, root) => Boolean(listSkills({ project: root }).find((k) => k.uid === uid)?.spend),
    projectOf: (named) => projectNamed(named, { unlisted: true }),
  };
  /** Whether one of OpenFilm's plugins is on now (src/plugins.mjs: the person's switches, a library while one needs it). */
  /** questions about spending for the person, in the pages showing a project (see get.mjs) */
  const asks = createAsks({ emit: (root, event) => watchers.emit(root, event), roots: watchers.roots });
  /** the editor pages open right now, and whether each is in sight: `/open` switches them to a project */
  /** @type {Map<(event: unknown) => void, { visible: boolean }>} */
  const editorPages = new Map();
  /** a page connected: what `/open` waits on after a restart, while the pages of the Studio before come back */
  let pageCame = () => {};
  /** media being made for an agent's `openfilm media get` right now (it would be lost, and paid for, if Studio stopped) */
  let making = 0;
  /** the update run from the top bar: `{ status: 'updating' | 'failed', version, error? }` (see /api/update) */
  let updating = /** @type {{ status: 'updating' | 'failed', version: string, error?: string } | null} */ (null);
  /** whether an app's agent is working in the project at `path` now */
  const agentIn = (/** @type {string} */ path) => working().some((folder) => resolve(folder) === resolve(path));
  const activities = communityActivities(), cards = homeCards();
  const events = desktopEvents({ busy: () => Boolean(making || updating?.status === 'updating' || working().length || signInState().provider) });
  /* the person's edits kept over an agent's writes, the texts a merge read and wrote kept aside in the history */
  /** The project at `root`'s history changed: its pages hear of it. `moved`: the folder's files were put back as a version
      had them, the plugins' state too (a canvas's boards, history.mjs workbenchState), so every workbench reads what it
      shows again (its `restored`), its undo starting there. */
  const historyChanged = (/** @type {string} */ root, { moved = false } = {}) => watchers.emit(root, { type: 'history', ...(moved ? { moved: true } : {}) });
  /* An editor follows the jobs it asked for until its files, film or preferences change. Bound the scans kept
     for windows that leave without asking again. A stale token simply starts a fresh scan. */
  /** @type {Map<string, { root: string, height: number, on: boolean, next: ReturnType<typeof proxyScan> }>} */
  const proxyScans = new Map();
  let autoVersionsOn = readPrefs().autoVersions;
  const autoVersions = createAutoVersions({
    on: () => autoVersionsOn,
    working: agentIn,
    roots: watchers.roots,
    save: async (root, kind) => { if (await saveVersion(root, { kind })) { historyChanged(root); tidySoon(root); } },
    /* why it could not (a full disk, a folder it may not write): its pages say so, once, until one is saved again */
    failed: (root, error) => watchers.emit(root, { type: 'history-auto', ok: !error, ...(error ? { error: error.message, code: errorCode(error) } : {}) }),
  });
  /* a project's history tidied (history-tidy.mjs, once a day at most) a while after a version was saved in it or it was
     opened, and not while an agent is at work in it */
  /** @type {Map<string, NodeJS.Timeout>} */
  const tidies = new Map();
  let tidying = Promise.resolve();
  const tidySoon = (/** @type {string} */ root) => {
    if (closing || tidies.has(root)) return;
    const timer = setTimeout(() => {
      tidies.delete(root);
      if (agentIn(root)) return tidySoon(root);
      tidying = tidying.then(() => tidyHistory(root, { stop: () => Boolean(closing) })).then(() => {}, (e) => console.warn(`history of ${root}: ${e instanceof Error ? e.message : String(e)}`));
    }, TIDY_AFTER_MS);
    timer.unref?.();
    tidies.set(root, timer);
  };
  if (autoVersionsOn) autoVersions.start();
  /** how many editor pages have connected since Studio started: whether one opened an address `/open` gave out */
  let pagesConnected = 0;
  /** @type {(event: unknown) => void} */
  const toPages = (event) => { for (const send of editorPages.keys()) send(event); };
  let origin = '';
  let pagesOrigin = '';

  /** where each project's exports report their progress: the pages watching it */
  const exportRoots = new Map();
  /** films fetched from GitHub into the library (fetch-repo.mjs), each opened as a project when it lands */
  const fetches = createFetches({ library: libraryRoot, preview: (root, check) => pages.preview(root, check), open: async (folder) => {
    const project = await openProject(folder);
    await tellPlugins('created', [project.path, {}]);
    return project;
  } });
  /** the Community's pictures as this Studio keeps them (community-pictures.mjs), stopped when it closes */
  const pictures = communityPictures();

  const matches = (/** @type {string | null | undefined} */ given, /** @type {string} */ want) => {
    if (typeof given !== 'string') return false;
    const a = Buffer.from(given), b = Buffer.from(want);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const sameKey = (/** @type {string | null | undefined} */ given) => matches(given, key);
  /* the key an agent the app runs comes with (projects.mjs agentKeyOf): Studio's all but the person's own say */
  const agentKey = agentKeyOf(key);
  /**
   * The caller holds the key; a browser write must also come from the editor's own origin. Says who it is: the
   * person (the pages, their CLI), or an agent the app runs (`x-studio-key` its key, or a browser it opened Studio
   * in with its key).
   * @returns {'person' | 'agent'}
   */
  function authorize(/** @type {Req} */ req) {
    const given = /** @type {string | undefined} */ (req.headers['x-studio-key']);
    if (sameKey(given)) return 'person';
    if (matches(given, agentKey)) return 'agent';
    const session = cookieKey(req);
    if (!session) throw new HttpError(401, 'open Studio from the address `openfilm open` prints');
    /* the cookie goes with every request from this machine's other ports too (a browser counts 127.0.0.1 as one site,
       whatever the port): a film's or a plugin's page reads nothing of Studio with it, as the browser says where a
       request came from (none: an address typed or opened; same-origin: Studio's own pages) */
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'not from Studio');
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== origin) throw new HttpError(403, 'not from Studio');
    return sameKey(session) ? 'person' : 'agent';
  }

  /*
   * The editor pages' streams of events, over WebSockets (websocket.mjs): `/api/events`, what the CLI's `open` sends
   * (and how many pages are open), and `/api/projects/:id/events`, a project's changes and the questions for the
   * person. Each returns how it stops.
   */
  /*
   * What changes in the Community, heard as it changes (community-live.mjs) from the first page on: what Studio keeps
   * of it is dropped (the index it read, the counts) and the pages are told, so they read again only what changed. A
   * page connecting is told whether it is heard now (while it is not, the pages ask as before).
   */
  /** @type {ReturnType<typeof startCommunityLive> | null} */
  let communityLive = null;
  /*
   * Discover read again after the index changed, not by every OpenFilm at the same moment (each is told at once): in
   * a moment while a page is shown, within half a minute otherwise. The first to ask leaves the new index at its
   * Cloudflare edge, where the rest find it.
   */
  /** @type {ReturnType<typeof setTimeout> | null} */
  let discoverAgain = null;
  const readDiscoverSoon = () => {
    if (discoverAgain) return;
    const shown = [...editorPages.values()].some((page) => page.visible);
    discoverAgain = setTimeout(() => {
      discoverAgain = null;
      void readDiscover({ again: true }).catch(() => { /* offline: as read before */ });
    }, Math.random() * (shown ? SHOWN_SPREAD_MS : HIDDEN_SPREAD_MS));
    discoverAgain.unref?.();
  };
  /* the account's submissions' version as the stream said it last: another on connecting again, their outcome read */
  /** @type {string | null} */
  let submissionsSaid = null;
  /** @param {{ event: string, data: any }} heard */
  const heardFromCommunity = ({ event, data }) => {
    if (event === 'hello' || event === 'index') {
      const tag = event === 'hello' ? data?.index : data?.tag;
      indexIs(typeof tag === 'string' ? tag : null);
      /* changed (or, connecting, not the one read last): read again, the lists with it */
      if (event === 'index' || !indexCurrent()) {
        events.invalidate(typeof tag === 'string' ? tag : null);
        forgetIndex();
        readDiscoverSoon();
        toPages({ type: 'community', change: 'index' });
      }
    }
    if (event === 'hello') {
      /* what changed while no one listened is not known: the counts read again */
      socialChanged(null);
      toPages({ type: 'community', change: 'social', ids: ['*'] });
    }
    if (event === 'social') {
      const ids = Array.isArray(data?.ids) ? data.ids.filter((/** @type {unknown} */ id) => typeof id === 'string') : ['*'];
      /* the counts now, when the Community said them: put in place, nothing read */
      const items = data?.items && typeof data.items === 'object' && !ids.includes('*') ? data.items : null;
      socialChanged(items);
      toPages({ type: 'community', change: 'social', ids, ...(items ? { items } : {}) });
    }
    if ((event === 'notifications' || (event === 'hello' && data?.signedIn)) && typeof data?.unread === 'number') toPages({ type: 'community', change: 'notifications', unread: data.unread });
    if (event === 'badges') toPages({ type: 'community', change: 'badges' });
    if (event === 'submissions') toPages({ type: 'community', change: 'submissions' });
    if (event === 'hello') {
      /* one of the person's submissions changed while no one listened: its outcome read */
      const said = data?.signedIn && typeof data.submissions === 'string' ? data.submissions : null;
      if (said && submissionsSaid && said !== submissionsSaid) toPages({ type: 'community', change: 'submissions' });
      submissionsSaid = said;
    }
  };
  const stopNotices = onDesktopAccountChanged(() => communityLive?.again());
  const listenToCommunity = () => {
    communityLive ??= startCommunityLive({
      key: communityMember, signedInOnly: true,
      told: heardFromCommunity,
      changed: ({ live }) => {
        /* no longer heard: read as before, by the tag (no index taken as current) */
        if (!live) indexIs(null);
        toPages({ type: 'community', live });
      },
    });
  };

  /** @param {(event: unknown) => void} send @param {{ visible: boolean }} page */
  const editorStream = (send, page) => {
    editorPages.set(send, page);
    pagesConnected += 1;
    pageCame();
    /* the machine's own Studio only (a test's, a scratch one, asks as before) */
    if (advertise) listenToCommunity();
    if (communityLive?.state().live) send({ type: 'community', live: true });
    return () => { editorPages.delete(send); };
  };
  /** @param {Awaited<ReturnType<typeof projectSnapshot>>} snapshot @param {(event: any) => void} send */
  const projectStream = (snapshot, send) => {
    const { project } = snapshot;
    const own = watchers.subscribe(project.path, send);
    /* a part of a project (a timeline, a compound clip's film) lists the project's media (filesFrom), and what is
       brought in, made or removed there lands in the project's folder, which the part's own watch does not see: its
       pages hear of it too. Unheard, a file imported and a folder made in a second timeline were shown for a few
       seconds and then given up, as if deleted (people, 2026-12-08 and 2026-12-10, with a recording) */
    const outer = outerProject(project.path);
    const folder = relative(outer, resolve(project.path)).split(sep).join('/');
    const theirs = folder ? watchers.subscribe(outer, (event) => { const told = partFilesEvent(event, folder); if (told) send(told); }) : () => {};
    /* A page reconnecting after a rename takes the current path even if it missed the live event. */
    send({ type: 'project', ...snapshot });
    const pressure = previewPressure.subscribe(low => send({ type: 'preview-pressure', low }));
    const stop = () => { pressure(); own(); theirs(); };
    /* a file a plugin follows missing as the page connects (or reconnects): said at once, not only when it goes */
    for (const f of follows) if (!statSync(join(project.path, f.file), { throwIfNoEntry: false })?.isFile()) send({ type: 'followed', file: f.file, missing: true });
    for (const ask of asks.pending(project.path)) send(ask);
    return stop;
  };

  /** @type {Set<Promise<unknown>>} */
  const savedRequests = new Set();
  /** @type {Promise<unknown> | null} */
  let movingStorage = null;
  /* what of the person's Assets was kept elsewhere before comes into their folder (assets-move.mjs): the materials
     behind the rest, which nothing waits for */
  let assetsComing = Promise.resolve();
  let materialsComing = Promise.resolve();
  const bringAssets = () => {
    const failed = (/** @type {string} */ what, /** @type {unknown} */ e) => console.warn(`assets: ${what} stays where it was: ${e instanceof Error ? e.message : String(e)}`);
    assetsComing = bringKept(failed).catch((e) => failed('the rest', e));
    materialsComing = assetsComing.then(() => bringMaterials(failed)).catch((e) => failed('the rest', e));
  };

  /** The library moved from `oldSaved`: its pages and references follow, then the old copy goes to the trash. @param {string} oldSaved */
  async function savedMoved(oldSaved) {
    forgetMaterialsFolder();
    pages.folderUrl({ id: SAVED_ORIGIN_ID, path: savedRoot() });
    let recycled = false;
    try {
      await refreshLibraryReferences('saved');
      await moveToTrash(oldSaved);
      recycled = true;
    } catch { /* Keep the previous copy when references or the trash could not be updated. */ }
    return { recycled, from: oldSaved };
  }

  /**
   * `saved`: the asset library is what changes, to a place of its own (`asked`, a folder; null: back with the
   * projects), and the projects folder stays. Else the projects folder changes (`asked`; null: its default; undefined:
   * as it is, the library going where it belongs), with its projects when `move`. `lost`: the library is not where it
   * was, and `asked` is where it is now, or where an empty one begins (saved-location.mjs replaceSaved).
   * @param {unknown} asked @param {boolean} [move] @param {boolean} [saved] @param {'find' | 'fresh'} [lost]
   */
  async function changeStorage(asked, move = false, saved = false, lost = undefined) {
    if (asked != null && (typeof asked !== 'string' || !isAbsolute(asked))) throw new HttpError(400, 'Choose a folder by its full path.');
    if (movingStorage) throw new HttpError(409, 'The asset library is already moving.');
    const to = typeof asked === 'string' ? resolve(asked) : asked === null ? null : chosenFolder('projectsFolder');
    const change = (async () => {
      await materialsComing;
      await Promise.allSettled(savedRequests);
      if (lost) {
        await replaceSaved(asked, lost);
        pages.folderUrl({ id: SAVED_ORIGIN_ID, path: savedRoot() });
        /* what films link to in it is where it is now; an empty one has none of it, and they keep what they had */
        if (lost === 'find') await refreshLibraryReferences('saved').catch(() => {});
        return { moved: 0, failed: [], left: [], savedMove: null, locations: locations() };
      }
      if (saved) {
        const oldSaved = await chooseSaved(to);
        return { moved: 0, failed: [], left: [], savedMove: oldSaved ? await savedMoved(oldSaved) : null, locations: locations() };
      }
      /** @type {string | null} */
      let oldSaved = null;
      const done = await moveLibrary(to, { move, choose: async (folder) => { oldSaved = await chooseStorage(folder); } });
      return { ...done, savedMove: oldSaved ? await savedMoved(oldSaved) : null, locations: locations() };
    })();
    movingStorage = change;
    try { return await change; }
    finally { movingStorage = null; forgetMaterialsFolder(); bringAssets(); }
  }

  /** @param {Req} req @param {Res} res */
  async function route(req, res) {
    const url = new URL(req.url ?? '/', origin);
    const path = url.pathname;

    /* which Studio this is: the CLI replaces an older one, and finds its own home's when run.json is gone. Asked
       without the key, so it says nothing of the machine: its home only as a digest (homeTag), no process id */
    /* `app`: the desktop app's Studio, which updates with the app (`openfilm update` says so instead) */
    if (path === '/api/health') return json(res, 200, { product: 'openfilm-studio', version: VERSION, home: homeTag(), pagesOrigin, ...(stays ? { app: true } : {}) });
    /* a browser signs in with the key it was given: Studio's (the person's), or the agents' (a browser an agent opened
       Studio in, which has all but the person's say) */
    const signIn = (/** @type {string} */ k) => [`${COOKIE}=${k}; Path=/; HttpOnly; SameSite=Strict`, `${FRAMED}=${k}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`];
    const given = url.searchParams.get('key');
    const signingIn = sameKey(given) || matches(given, agentKey) ? /** @type {string} */ (given) : null;
    /** A page's address with the key in it (the address bar is what a person copies). */
    const keyed = (/** @type {string} */ to, /** @type {string} */ k) => {
      const at = new URL(to, origin);
      at.searchParams.set('key', k);
      return at.pathname + at.search;
    };
    // The exact public document belongs to this editor build. Serve it before
    // the page fallback, without a sign-in redirect or a project key.
    if (path === '/THIRD_PARTY_LICENSES.txt') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { allow: 'GET, HEAD' }).end();
      const file = join(editorDir, 'THIRD_PARTY_LICENSES.txt');
      if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return res.writeHead(404).end();
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff', 'content-length': body.length });
      return res.end(body);
    }
    /* Opened as localhost or [::1] (ownHost lets both in): go to Studio's own address, which its cookie, its writes'
       Origin and its projects' origin's CORS are all of. A key the caller showed travels along; one it did not is not added. */
    const canonical = new URL(origin);
    if (!path.startsWith('/api/') && String(req.headers.host ?? '').toLowerCase() !== canonical.host.toLowerCase() && ownHost(req, Number(canonical.port || 80))) {
      const here = `${path}${url.search}`;
      const cookie = cookieKey(req);
      const shown = signingIn ?? (sameKey(cookie) || matches(cookie, agentKey) ? cookie : null);
      const to = shown ? `${origin}${keyed(here, shown)}` : `${origin}${here}`;
      res.writeHead(302, { location: to, 'referrer-policy': 'no-referrer' });
      return res.end();
    }
    if (path === '/open') {
      if (!signingIn) throw new HttpError(403, 'this link is from another Studio launch; use the one `openfilm open` printed');
      const to = url.searchParams.get('to') ?? '/';
      res.writeHead(302, { location: keyed(/^\/(?!\/)[^\s\\]*$/.test(to) ? to : '/', signingIn), 'set-cookie': signIn(signingIn), 'referrer-policy': 'no-referrer' });
      return res.end();
    }
    /* the door a plugin reaches the service it brings by (service-programs.mjs): by its own token, to that service's
       own hosts only, the person's key put in by Studio */
    if (path.startsWith('/door/')) {
      return doorRoute(req, res, path.slice('/door/'.length), url.search, {
        told: (token) => pluginHost.told(token),
        provider: async (uid) => {
          const of = () => /** @type {import('./providers/contract.mjs').Provider | undefined} */ (listProviders().find((p) => /** @type {{ host?: { uid: string } }} */ (p).host?.uid === uid));
          return of() ?? (await freshProviders(), of()) ?? null;
        },
        keyOf: async (provider) => providerKey(provider, await readSettings())?.key ?? '',
      });
    }
    if (!path.startsWith('/api/')) {
      if (path.startsWith('/assets/')) return sendEditor(req, res, editorDir, path);
      /* a page with the key in its address signs this browser in; one signed in without it gets it in its address */
      if (signingIn) return sendEditor(req, res, editorDir, path, { 'set-cookie': signIn(signingIn) });
      const session = cookieKey(req);
      if (session) {
        res.writeHead(302, { location: keyed(path + url.search, session), 'referrer-policy': 'no-referrer' });
        return res.end();
      }
      return sendEditor(req, res, editorDir, path);
    }

    /* what a plugin's code in the plugin host tells the project's pages (its `studio.emit`): by the plugin's own token,
       which reaches nothing else of Studio */
    if (path === '/api/plugin-events' && req.method === 'POST') {
      const run = pluginHost.told(req.headers['x-openfilm-token']);
      if (!run) throw new HttpError(403, 'not a plugin that runs');
      const data = await readJson(req, 1 << 20);
      /* the project it names (`?project=`, the request's it answers), never another by a plugin a project brings */
      const named = url.searchParams.get('project');
      let project = run.project;
      if (named && named !== project?.id && named !== project?.path) {
        if (run.source === 'project') throw new HttpError(403, 'A plugin a project brings works in that project alone.');
        project = await projectNamed(named, { unlisted: true });
      }
      if (!project) throw new HttpError(400, 'Which project: this run is for none; name one (?project=<its folder>).');
      /* OpenFilm's own plugins are told by their id, as their server code's emit is (their pages' pluginApi(id)) */
      watchers.emit(project.path, { type: 'plugin', plugin: run.source === 'shipped' ? run.uid.replace(/^openfilm\//, '') : run.uid, data });
      return json(res, 200, {});
    }
    /* Studio's helpers for a plugin's code in the plugin host, its `studio.*` (program-studio.mjs), and what a run of
       the service it brings asks back (service-programs.mjs): by its token too */
    if (path.startsWith('/api/plugin-studio/')) {
      const run = pluginHost.told(req.headers['x-openfilm-token']);
      if (!run) throw new HttpError(403, 'not a plugin that runs');
      if (path.startsWith('/api/plugin-studio/run/')) return serviceRunRoute(req, res, path.slice('/api/plugin-studio/run/'.length), url, run);
      return programHelper(req, res, path.slice('/api/plugin-studio/'.length), url, run, programHelpers);
    }
    /* the plugin host's watchdog: a plugin held the host (plugin-host-watchdog.mjs), by the host's own secret */
    if (path === '/api/plugin-host/stuck' && req.method === 'POST') {
      if (!pluginHost.isHost(req.headers['x-openfilm-host'])) throw new HttpError(403, 'not the plugin host');
      pluginHost.stuck(/** @type {any} */ (await readJson(req, 64 << 10)));
      return json(res, 200, {});
    }
    const caller = authorize(req);
    const parts = path.slice('/api/'.length).split('/').map(decodeURIComponent);
    /* the person's own say is theirs (their security and their money): an agent uses the services they connected, and
       does not change them */
    if (caller === 'agent' && personsSay(parts, req.method ?? 'GET')) {
      throw new HttpError(403, ONLY_THE_PERSON);
    }
    const [head, group, action] = parts;
    // Account-only pages must not be reachable through direct routes or stale navigation after sign-out.
    const pluginCommunity = head === 'plugins' && group &&
      (action === 'community' || (action === 'projects' && parts[4] === 'community'));
    const communityRoute = pluginCommunity || (head === 'community' && group !== 'badges') || head === 'activities';
    if (communityRoute && !publicCommunityRead(parts, req.method) && !(await communityMember())) {
      // 401 locks the entire local project. A guest still has full access to its editor.
      throw new HttpError(403, 'Sign in to OpenFilm first.', { code: 'sign-in' });
    }
    if (head === 'community' && group === 'badges' && (req.method === 'GET' || req.method === 'PUT')) {
      const inbox = action === 'inbox' && parts.length === 3;
      const changes = req.method === 'PUT' && (parts.length === 2 || inbox) ? await readJson(req, 8 << 10) : undefined;
      const owner = req.headers['x-openfilm-account'];
      const key = await badgeKey(owner);
      res.setHeader('cache-control', 'private, no-store');
      const who = url.searchParams.get('who');
      if (inbox || parts.length === 2) {
        if (inbox && url.search) throw new HttpError(400, 'The badge inbox belongs to the active account only.');
        const result = inbox ? await badgeInbox(key, changes) : await creatorBadges(key, who, changes);
        // A sign-out or account switch during the request must not expose the previous owner's collection.
        await badgeKey(owner);
        return json(res, 200, result);
      }
      if (parts.length === 4 && action === 'art' && req.method === 'GET') {
        const { type, data } = await creatorBadgeArt(key, who, parts[3]);
        await badgeKey(owner);
        res.writeHead(200, { 'content-type': type, 'x-content-type-options': 'nosniff' });
        res.end(data);
        return;
      }
      throw new HttpError(404, 'Unknown badge request.');
    }
    if (head === 'community' && group === 'badges' && action === 'personal' && parts.length === 3 && req.method === 'POST') {
      // The largest 32-fact batch can be just under 49 KiB. Resolve the owner after reading the body,
      // in case the account changed while the editor was sending it.
      const body = await readJson(req, 64 << 10);
      const key = await badgeKey(req.headers['x-openfilm-account']);
      if (url.search) throw new HttpError(400, 'Editing facts belong to the active account only.');
      return json(res, 200, await offerKeepsakes(body, key));
    }
    const usesSaved = head === 'saved' || (head === 'locations' && group === 'saved' && req.method === 'POST')
      || (head === 'library' && ((group === 'packs' && action === 'save') || (group === 'stock' && req.method === 'POST')))
      || (head === 'projects' && (action === 'saved' || (action === 'library' && parts[3] === 'add')
        || (group && !action && req.method === 'GET' && (movingStorage || chosenFolder('savedFolder')))));
    /* a subject, a brand or a board made or changed: in the folder they are all in, once they are */
    const changes = (req.method ?? 'GET') !== 'GET';
    const changesAssets = changes && head === 'library' && ['roles', 'brands', 'boards'].includes(group);
    if (changesAssets) await assetsComing;
    /* a plugin may keep one too (openfilm/plugin-server assetFolder); how long it takes over the rest is its own */
    if (changes && head === 'plugins') { await assetsComing; while (movingStorage) await movingStorage.catch(() => {}); }
    /* answered as the request it is: a share it begins keeps it (http.mjs asking) */
    const asked = { req, method: req.method ?? 'GET', path: `${path}${url.search}` };
    if (!usesSaved && !changesAssets) return asking.run(asked, () => apiRoute(req, res, url, parts, caller));
    while (movingStorage) await movingStorage.catch(() => {});
    const run = asking.run(asked, () => apiRoute(req, res, url, parts, caller));
    savedRequests.add(run);
    try { return await run; } finally { savedRequests.delete(run); }
  }

  /** @param {Req} req @param {Res} res @param {URL} url @param {string[]} parts @param {'person' | 'agent'} caller */
  async function apiRoute(req, res, url, parts, caller) {
    /* stop: another app is taking over this machine's Studio, or `openfilm open` starts it afresh (`whenIdle`: not
       while an export runs or media is made — it would be lost). `pages`: how many were open, to come back */
    if (parts[0] === 'quit' && parts.length === 1 && req.method === 'POST') {
      const { whenIdle = false } = /** @type {{ whenIdle?: boolean }} */ ((await readJson(req).catch(() => null)) ?? {});
      const busy = whenIdle ? await busyInPlugins() : null;
      if (busy) return json(res, 409, { error: busy.error });
      if (whenIdle && making) return json(res, 409, { error: 'media is being made' });
      if (whenIdle && sharesRunning()) return json(res, 409, { error: 'a work is being sent to the Community' });
      /* not busy, but kept (423, not 409: the app asks its own Studio whether it is busy this way) */
      if (stays) return json(res, 423, { error: 'it is the OpenFilm app\'s, which keeps it' });
      json(res, 200, { pages: editorPages.size });
      setImmediate(() => (onQuit ?? (() => { void studio.close(); }))());
      return;
    }
    /* `openfilm open [folder]`: open it (no folder: the project opened last, else the Projects window) and show it.
       Every Studio page open already switches to it; when one is in sight (not a tab behind others, a window
       minimized, an agent's hidden browser), nothing more opens: one window is enough. Else in a browser: the
       agent's own when it opens the address within `fallback` seconds, else the person's (`now`: at once, for a
       person at a terminal, who has no other). `pages`: how many the Studio before this one had, waited for up to a
       few seconds while they come back (Studio was just started afresh) */
    if (parts[0] === 'open' && req.method === 'POST') {
      const { path: folder, fallback = 15, now = false, pages: before = 0 } = /** @type {{ path?: string, fallback?: number, now?: boolean, pages?: number }} */ (await readJson(req));
      if (folder != null && (typeof folder !== 'string' || !folder)) throw new HttpError(400, 'which folder?');
      /* a relative path would be read from Studio's own folder, not the caller's */
      if (folder != null && !isAbsolute(folder)) throw new HttpError(400, 'the folder\'s full path, please');
      /* the last one still there as a project (src/project-folder.mjs): a folder that is no longer one is not made one again */
      const last = folder == null ? (await listProjects({ listedOnly: true })).find((p) => !p.missing && isProjectFolder(p.path)) : null;
      const project = folder != null ? await openProject(folder) : last ? await openProject(last.path) : null;
      const to = project ? `/projects/${encodeURIComponent(project.id)}` : '/';
      /* an agent is given an address with its own key; a browser Studio opens itself, Studio's */
      const addressWith = (/** @type {string} */ k) => `${origin}/open?key=${k}&to=${encodeURIComponent(to)}`;
      const address = addressWith(String(key));
      for (const end = Date.now() + PAGES_BACK_MS; editorPages.size < before && Date.now() < end;) {
        await new Promise((done) => { pageCame = () => done(undefined); setTimeout(done, end - Date.now()).unref(); });
      }
      pageCame = () => {};
      const open = [...editorPages.values()].filter((page) => page.visible).length;
      toPages({ type: 'open', to });
      if (!open) {
        const before = pagesConnected;
        if (now) openBrowser(address);
        else if (fallback > 0) setTimeout(() => { if (pagesConnected === before) openBrowser(address); }, fallback * 1000).unref();
      }
      return json(res, 200, { project, url: caller === 'agent' ? addressWith(agentKey) : address, pages: open });
    }

    /* this Studio's version, and the latest on npm (Settings → General; `?check=1` asks npm now) */
    if (parts[0] === 'version' && parts.length === 1 && req.method === 'GET') {
      const now = url.searchParams.get('check') === '1';
      const { latest, checkedAt } = await npmOpenfilm({ force: now, waitMs: 4000 });
      return json(res, 200, { version: VERSION, latest, newer: Boolean(latest && olderThanThis(VERSION, latest)), checkedAt, checking: !process.env.OPENFILM_NO_UPDATE_CHECK && !FROM_SOURCE, source: FROM_SOURCE,
        ...(updating ? { update: updating } : {}) });
    }
    /* Settings → MCP: how an agent outside runs this OpenFilm (src/outside-command.mjs), and what the
       plugins on let it do, by plugin */
    if (parts[0] === 'outside' && parts.length === 1 && req.method === 'GET') {
      const { actionTable } = await import('../../src/actions.mjs');
      const { outsideCommand } = await import('../../src/outside-command.mjs');
      const table = (await actionTable({ project: null })).filter((a) => a.where !== 'app');
      return json(res, 200, { ...outsideCommand(), can: [...new Set(table.map((a) => a.plugin))].map((id) => ({
        id, title: PLUGINS.find((p) => p.id === id)?.title ?? { en: id }, actions: table.filter((a) => a.plugin === id).map((a) => a.title),
      })) });
    }
    /* Settings → Developer's diagnostic report: `openfilm doctor` (src/doctor.mjs), as this Studio sees the computer */
    if (parts[0] === 'doctor' && parts.length === 1 && req.method === 'GET') {
      const report = await doctor({ studio: { origin, version: VERSION, ...(stays ? { app: true } : {}) } });
      return json(res, 200, { ok: report.ok, text: report.text });
    }
    /* Settings → Developer: the problems of the last two weeks (src/problems.mjs), newest first */
    if (parts[0] === 'diagnostics' && parts[1] === 'problems' && parts.length === 2 && req.method === 'GET') {
      return json(res, 200, { problems: recentProblems().reverse() });
    }
    /* Settings → Developer's diagnostic file (diagnostics.mjs): the report the page made, and the rest, as a zip in the
       exports folder, shown in the file manager */
    if (parts[0] === 'diagnostics' && parts[1] === 'export' && parts.length === 2 && req.method === 'POST') {
      const { report, conversations } = /** @type {{ report?: unknown, conversations?: unknown }} */ ((await readJson(req).catch(() => null)) ?? {});
      const text = typeof report === 'string' && report.trim() ? report
        : (await doctor({ studio: { origin, version: VERSION, ...(stays ? { app: true } : {}) } })).text;
      const made = await exportDiagnostics({ report: text, conversations: conversations === true });
      reveal(made.path);
      return json(res, 200, made);
    }
    /* the top bar's Update (Studio run with npm, not the app's nor a checkout): the newest openfilm run in the
       background as `openfilm update` (client.mjs updateOpenfilm), which starts Studio again on it; the pages come back
       on the new version and reload. Not while an export runs or media is made. `/api/version` says how it goes */
    if (parts[0] === 'update' && parts.length === 1 && req.method === 'POST') {
      if (stays || FROM_SOURCE) return json(res, 409, { error: 'this Studio does not update itself', code: stays ? 'app' : 'source' });
      const busy = await busyInPlugins();
      if (busy) return json(res, 409, busy);
      if (making) return json(res, 409, { error: 'media is being made', code: 'making' });
      if (updating?.status === 'updating') return json(res, 202, { update: updating });
      const { latest } = await npmOpenfilm({ waitMs: 4000 });
      if (!latest || !olderThanThis(VERSION, latest)) return json(res, 409, { error: 'this is the newest openfilm', code: 'newest' });
      updating = runUpdate(latest, (next) => { updating = next; });
      return json(res, 202, { update: updating });
    }
    /* the fonts installed here (what a web page can draw with, in the preview and the export alike) */
    if (parts[0] === 'fonts' && parts.length === 1 && req.method === 'GET') return json(res, 200, { fonts: await installedFonts() });

    /* the top bar's Desktop button: the installer for this computer ({ os, arch }) opened in the person's browser,
       else the website, where the download is */
    if (parts[0] === 'desktop' && parts.length === 1 && req.method === 'POST') {
      const { os, arch } = /** @type {{ os?: unknown, arch?: unknown }} */ (await readJson(req).catch(() => ({})) ?? {});
      const to = desktopInstaller(os, arch) ?? HOMEPAGE;
      if (to) openBrowser(to);
      return json(res, 200, {});
    }
    /* ── own keys and who makes each kind of media (Settings → Services): never a key back; see providers/index.mjs ── */
    if (parts[0] === 'providers') return providersRoute(req, res, parts.slice(1), { openBrowser, logoutRetries });
    if (parts[0] === 'voices') return voicesRoute(req, res, parts.slice(1));
    /* what a person says into the composer's microphone, as text (speech.mjs) */
    if (parts[0] === 'speech' && parts.length === 1) return speechRoute(req, res);
    /* the models that run on this computer (Settings → Services → Local services; local-models.mjs) */
    if (parts[0] === 'local-models') return localModelsRoute(req, res, parts.slice(1));
    /* what the person changed in a project while an agent worked, kept over its writes: the note for the agent named
       `agent`, which its `openfilm` command prints, answered at once ({ id, line }, line null when nothing); it counts
       as told once the command says it printed it (POST kept/said { id }; person-edits.mjs) */
    if (parts[0] === 'kept' && parts.length === 1 && req.method === 'GET') {
      const folder = url.searchParams.get('folder');
      if (!folder || !isAbsolute(folder)) return json(res, 200, { line: null });
      /* as projects are named: by the folder's real path */
      let root = resolve(folder);
      try { root = realpathSync(root); } catch { /* as given */ }
      return json(res, 200, await noteFor(root, (url.searchParams.get('agent') || 'pid:unknown').slice(0, 200)) ?? { line: null });
    }
    if (parts[0] === 'kept' && parts[1] === 'said' && parts.length === 2 && req.method === 'POST') {
      const { id } = /** @type {{ id?: unknown }} */ (await readJson(req));
      return json(res, 200, { ok: typeof id === 'string' && await noteSaid(id) });
    }
    /* the files an action of an agent's wrote, said by `openfilm` with its conversation (src/actions.mjs): that
       conversation's turn wrote them, for the turn journal (turn-journal.mjs touchSession) */
    if (parts[0] === 'touched' && parts.length === 1 && req.method === 'POST') {
      const { folder, session, paths } = /** @type {{ folder?: unknown, session?: unknown, paths?: unknown }} */ (await readJson(req));
      if (typeof folder !== 'string' || !isAbsolute(folder) || typeof session !== 'string' || !/^[\w:.-]{1,120}$/.test(session) || !Array.isArray(paths)) return json(res, 400, { error: 'touched: { folder, session, paths }' });
      let root = resolve(folder);
      try { root = realpathSync(root); } catch { /* as given */ }
      turnJournal.touchSession(root, session, paths.filter((x) => typeof x === 'string').slice(0, 200).map((p) => (isAbsolute(p) ? p : join(root, p))));
      return json(res, 200, { ok: true });
    }
    /* ── `openfilm media get`: media from a provider, landed in the project; spending is asked here first (see get.mjs) ── */
    if (parts[0] === 'get') {
      making += req.method === 'POST' ? 1 : 0;
      try { return await getRoute(req, res, parts.slice(1), asks, caller, (root) => watchers.emit(root, { type: 'files', made: true })); } finally { making -= req.method === 'POST' ? 1 : 0; }
    }


    /* the system's folder dialog, opened here for a page in a browser (folder-picker.mjs): { path } (null: cancelled);
       501 when this system has none Studio can open */
    if (parts[0] === 'pick-folder' && parts.length === 1 && req.method === 'POST') {
      const { title, at } = /** @type {{ title?: unknown, at?: unknown }} */ (await readJson(req).catch(() => ({})) ?? {});
      try {
        const path = await pickFolder({ title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Choose a folder', at: typeof at === 'string' ? at : null });
        return json(res, 200, { path });
      } catch (e) {
        throw new HttpError(501, /** @type {Error} */ (e).message);
      }
    }
    /* a picture the page cannot draw (a HEIC photo, a TIFF), sent as it is: back as a JPEG it can (page-picture.mjs);
       501 where this system cannot read it either */
    if (parts[0] === 'picture' && parts.length === 1 && req.method === 'POST') {
      const jpeg = await pagePicture(req);
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': jpeg.length, 'cache-control': 'no-store' });
      return res.end(jpeg);
    }
    /* Saved, the person's own library for every project (saved.mjs): its files and folders as a project's media are
       (files.mjs), by their `saved/` paths; a file's bytes, a bundle's picture, and what Studio works out from a file */
    /* OpenFilm's recycle bin (recycle-bin.mjs): what is in it, put back (a project is listed again), deleted for good,
       emptied */
    if (parts[0] === 'recycle') {
      if (parts.length === 1 && req.method === 'GET') {
        const readDesign = await projectCoverReader();
        const items = await Promise.all((await binList()).map(async ({ path, ...item }) => {
          const cover = await readDesign(path).catch(() => null);
          return { ...item, ...(cover ? { coverVersion: cover.version } : {}) };
        }));
        return json(res, 200, { items });
      }
      if (parts.length === 3 && parts[2] === 'poster' && req.method === 'GET') {
        const project = await binProject(parts[1]);
        const readDesign = await projectCoverReader();
        const design = project && await readDesign(project.path).catch(() => null);
        if (!project || !design) throw new HttpError(404, 'there is no designed cover to show');
        const folder = pages.folderUrl({ id: `recycle:${project.id}`, path: project.path });
        const picture = await design.draw(folder).catch(() => undefined);
        if (picture === undefined) throw new HttpError(404, 'there is no designed cover to show');
        return sendPoster(res, picture, 'private, no-cache');
      }
      const { ids } = /** @type {{ ids?: unknown }} */ (req.method === 'POST' ? await readJson(req) ?? {} : {});
      if (parts[1] === 'restore' && req.method === 'POST') {
        const back = await binRestore(ids);
        for (const item of back) if (item.kind === 'project') await openProject(item.path).catch(() => null);
        return json(res, 200, { restored: back });
      }
      if (parts[1] === 'delete' && req.method === 'POST') { await binDelete(ids); return json(res, 200, {}); }
      if (parts[1] === 'empty' && req.method === 'POST') { await binDelete(); return json(res, 200, {}); }
    }
    /* a video one wants a film like, taken apart (watched.mjs) */
    if (parts[0] === 'watched') return watchedRoute(req, res, parts.slice(1), url, sendMedia);
    if (parts[0] === 'saved') {
      const sub = parts.slice(1).join('/');
      const lib = await savedLibrary();
      const rel = (/** @type {unknown} */ path) => { try { return libraryRel(path); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); } };
      const at = url.searchParams.get('path') ?? '';
      /* what a linked folder has is known from the last time it was read: one something was just put in is read again */
      const nowIn = async (/** @type {string[]} */ paths) => { for (const folder of new Set(paths.filter((path) => elsewhere(lib, rel(path))).map((path) => path.slice(0, path.lastIndexOf('/'))))) await catalogListing(folder); };
      if (sub === 'catalog' && req.method === 'GET') return json(res, 200, await assetCatalog());
      if (sub === 'spaces' && req.method === 'GET') return json(res, 200, await fileSpaces(lib));
      if (sub === 'spaces' && req.method === 'POST') return json(res, 200, await editFileSpaces(lib, await readJson(req, 4096)));
      /* the places at the library's top (folders made here, folders linked from elsewhere), the person's shelf of them,
         the colours and notes of folders, those that fill themselves, the websites (library-places.mjs); `name`: the person's word for the
         first place, made the first time, and what lay loose put into it (`first`: just now) */
      if (sub === 'places' && req.method === 'GET') {
        const first = !readShelf();
        const shelf = await ensureShelf(url.searchParams.get('name') ?? undefined, moveAssetCatalog);
        const top = await withLinksNow(() => catalogListing('saved'));
        const places = top.folders.filter((path) => path.split('/').length === 2).map((path) => ({ path, ...(top.links[path] ? { link: top.links[path] } : {}) }));
        return json(res, 200, { places, shelf, hidden: readHidden(), smart: readSmart(), colors: readColors(), notes: readNotes(), sites: readSites(), ...(first ? { first } : {}) });
      }
      if (sub === 'shelf' && req.method === 'PUT') {
        /* any of them by itself; `colors` and `notes`: only those that change */
        const { shelf, hidden, smart, colors, notes, sites } = /** @type {{ shelf?: unknown, hidden?: unknown, smart?: unknown, colors?: unknown, notes?: unknown, sites?: unknown }} */ (await readJson(req, 8 * 1024 * 1024) ?? {});
        try {
          if (shelf !== undefined || [smart, colors, notes, sites].every((one) => one === undefined)) writeShelf(shelf, hidden);
          if (smart !== undefined) writeSmart(smart);
          if (colors !== undefined) writeColors(colors);
          if (notes !== undefined) writeNotes(notes);
          if (sites !== undefined) writeSites(sites);
        } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); }
        return json(res, 200, { shelf: readShelf() ?? [], hidden: readHidden(), smart: readSmart(), colors: readColors(), notes: readNotes(), sites: readSites() });
      }
      /* a thing of OpenFilm's library or a Community pack copied into one of the person's folders (dropped on it in
         the drawer): a file as itself, a page with what it loads as the folder it is kept in. { path } */
      if (sub === 'files/from-library' && req.method === 'POST') {
        const { from, into, name } = /** @type {{ from?: unknown, into?: unknown, name?: unknown }} */ (await readJson(req) ?? {});
        return json(res, 200, { path: libraryPath(await savedCall(() => copyFromLibrary(from, rel(into), name))) });
      }
      /* the person's own files and folders starred: their places (GET); one starred or no longer, { path, on } (PUT),
         answered with the favorites and those places */
      if (sub === 'star' && req.method === 'GET') return json(res, 200, { paths: await starredPaths(libraryFavorites()) });
      if (sub === 'star' && req.method === 'PUT') {
        const { path: starred, on } = /** @type {{ path?: unknown, on?: unknown }} */ (await readJson(req) ?? {});
        const key = await savedStarKey(starred);
        /* the favorites as they are now (after the wait), the star put in or taken out */
        const now = libraryFavorites();
        const ids = setLibraryFavorites(on !== false ? [...new Set([...now, key])] : now.filter((id) => id !== key));
        return json(res, 200, { ids, paths: await starredPaths(ids) });
      }
      if (sub === 'usage' && req.method === 'GET') return json(res, 200, await assetUsage(at));
      /* what is behind a link, and keeping it (web-finds.mjs) */
      if (sub.startsWith('web/')) return webRoute(req, res, sub.slice(4), url, { lib, landed: nowIn });
      /* the person's own packs (own-packs.mjs): every one, one made or renamed */
      if (sub === 'packs' && req.method === 'GET') return json(res, 200, await ownPacks());
      if (sub === 'packs' && req.method === 'POST') return json(res, 200, await editOwnPack(await readJson(req)));
      if (sub === 'in-project' && req.method === 'GET') return json(res, 200, await projectAssets(url.searchParams.get('project')));
      /* the library page's shelf (tags, collections, how much it holds), what the person says of files (tags, stars, a
         note), and its collections */
      if (sub === 'shelf' && req.method === 'GET') return json(res, 200, await libraryShelf());
      if (sub === 'meta' && req.method === 'PATCH') return json(res, 200, await editAssets(await readJson(req)));
      if (sub === 'collections' && req.method === 'POST') return json(res, 200, await editCollection(await readJson(req)));
      if (sub === 'relink' && req.method === 'POST') {
        const { path: linked, to } = await readJson(req) ?? {};
        if (typeof to !== 'string') throw new HttpError(400, 'Choose the new source folder.');
        await relink(lib, rel(linked), to);
        await registerLibraryLinks([libraryPath(rel(linked))]);
        await refreshLibraryReferences(libraryPath(rel(linked)));
        return json(res, 200, {});
      }
      /* every file of the person's own with what is known of each, and those of linked folders (library-wall.mjs): what
         the Library's page is laid out from; `wait`: once there is more of it */
      if (sub === 'wall' && req.method === 'GET') return json(res, 200, { ...await libraryWall({ wait: url.searchParams.has('wait') }), folder: pages.folderUrl({ id: SAVED_ORIGIN_ID, path: lib }) });
      /* what the files show and say, by words (library-words.mjs); and what there is to put in order (library-looks.mjs) */
      if (sub === 'says' && req.method === 'GET') return json(res, 200, await librarySays(url.searchParams.get('q') ?? '', url.searchParams.get('lang') ?? undefined));
      /* what is in one's own pictures, a few things of it to look for, or all of it file by file (`files`); and those that look like one (library-seen.mjs) */
      if (sub === 'seen' && req.method === 'GET') return json(res, 200, await (url.searchParams.has('files') ? seenThings : seenWords)((await catalogListing('saved', 'all')).files, url.searchParams.get('lang') ?? 'en'));
      if (sub === 'like' && req.method === 'GET') return json(res, 200, { shown: await seenLike(libraryPath(rel(at)), (await catalogListing('saved', 'all')).files, Number(url.searchParams.get('ms')) || undefined) });
      /* the colours they are made of (library-colours.mjs); and of one of them what is known beside its file (library-words.mjs) */
      if (sub === 'colours' && req.method === 'GET') return json(res, 200, await libraryColours((await catalogListing('saved', 'all')).files));
      if (sub === 'about' && req.method === 'GET') return json(res, 200, await aboutFile(libraryPath(rel(at)), url.searchParams.get('lang') ?? 'en'));
      if (sub === 'tidy' && req.method === 'GET') return json(res, 200, await libraryTidy({ wait: url.searchParams.has('wait') }));
      /* where what lies in no folder would go, and what the numbered ones could be called (library-sort.mjs). `inbox`: the
         folder things land in; `known`: no picture is looked at for it */
      if (sub === 'sort' && req.method === 'GET') return json(res, 200, await librarySorted({ lang: url.searchParams.get('lang') ?? 'en', inbox: url.searchParams.get('inbox') ?? '', wait: url.searchParams.has('wait'), look: !url.searchParams.has('known') }));
      /* one saved to look at, taken apart: its shots, its colours, the page it is from (library-liked.mjs) */
      if (sub === 'look' && req.method === 'GET') return json(res, 200, await takenApart(libraryPath(rel(at))));
      if (sub === 'files/transfer' && req.method === 'POST') return json(res, 200, await transferLibraryEntries(await readJson(req)));
      if (sub === 'files') {
        /* `folder`: the library as the film's origin serves it, so a saved page plays in the media pane's viewer as a
           project's does */
        /* `view=starred`: the person's own files and folders starred, flat, wherever they are */
        if (req.method === 'GET' && url.searchParams.get('view') === 'starred') return json(res, 200, { ...await starredListing(libraryFavorites()), folder: pages.folderUrl({ id: SAVED_ORIGIN_ID, path: lib }) });
        if (req.method === 'GET') return json(res, 200, { ...await catalogListing(url.searchParams.get('at') ?? '', url.searchParams.get('view') ?? '', url.searchParams.get('q') ?? ''), folder: pages.folderUrl({ id: SAVED_ORIGIN_ID, path: lib }) });
        /* `there`: it was in the library already */
        if (req.method === 'PUT') { let there = false; const path = libraryPath(await importLibraryFile(lib, rel(at), req, () => { there = true; })); await nowIn([path]); return json(res, 200, { path, ...(there ? { there } : {}) }); }
        /* `copied`: it went to another disk, and the original stays where it is (library-files.mjs). Many at once: { moves:
           [[from, to], …] }, answered with those that went and those that did not; `empties`: folders taken away after
           that, if nothing is in them */
        if (req.method === 'PATCH') {
          const { from, to, moves, empties } = /** @type {{ from?: unknown, to?: unknown, moves?: unknown, empties?: unknown }} */ (await readJson(req, 32 << 20) ?? {});
          if (Array.isArray(moves)) {
            if (moves.length > 100_000 || moves.some((one) => !Array.isArray(one) || !rel(one[0]) || !rel(one[1]))) throw new HttpError(400, 'Files of the library, each with where it goes.');
            await protectSpaces(lib, [...moves.map(([was]) => rel(was)), ...(Array.isArray(empties) ? empties.map(rel) : [])]);
            const { moved, failed } = await moveLibraryFiles(lib, moves.map(([was, now]) => [rel(was), rel(now)]));
            const went = moved.filter((one) => !one.copied);
            await moveAssets(went.map((one) => [libraryPath(one.from), libraryPath(one.path)]));
            for (const one of went) { shelfMoved(libraryPath(one.from), libraryPath(one.path)); await binFollows(lib, one.from, one.path); }
            await nowIn(moved.filter((one) => one.copied).map((one) => libraryPath(one.path)));
            for (const path of Array.isArray(empties) ? empties : []) if (rel(path)) await dropEmptyFolder(lib, rel(path)).catch(() => false);
            return json(res, 200, { moved: moved.map((one) => ({ from: libraryPath(one.from), path: libraryPath(one.path), ...(one.copied ? { copied: true } : {}) })), failed: failed.map((one) => ({ ...one, from: libraryPath(one.from) })) });
          }
          await protectSpaces(lib, [rel(from)]);
          const done = await moveLibraryFile(lib, rel(from), rel(to));
          const path = libraryPath(done.path);
          if (done.copied) { await nowIn([path]); return json(res, 200, { path, copied: true }); }
          await moveAssetCatalog(libraryPath(rel(from)), path);
          shelfMoved(libraryPath(rel(from)), path);
          await binFollows(lib, rel(from), done.path);
          return json(res, 200, { path });
        }
        /* what was only just brought in, copied or made, taken back again: into the system's trash. What the person throws
           away goes to the library's own (`bin`) */
        if (req.method === 'DELETE') {
          if (!rel(at)) throw new HttpError(403, 'The asset-library root cannot be deleted.');
          await protectSpaces(lib, [rel(at)]);
          await trashLibraryFile(lib, rel(at));
          await forgetLibraryPath(libraryPath(rel(at)));
          await forgetAssets([libraryPath(rel(at))]);
          shelfRemoved(libraryPath(rel(at)));
          return json(res, 200, {});
        }
      }
      /* files and folders of a folder kept elsewhere, out of the library and left where they are ({ out: false }: back in it) */
      if (sub === 'left' && req.method === 'POST') {
        const { paths, out } = /** @type {{ paths?: unknown, out?: unknown }} */ (await readJson(req, 32 << 20) ?? {});
        if (!Array.isArray(paths) || !paths.length || paths.length > 100_000 || paths.some((path) => !rel(path))) throw new HttpError(400, 'Files or folders of the library, by their paths.');
        return json(res, 200, await leaveOut(paths.map((path) => libraryPath(rel(path))), out !== false));
      }
      /* files and folders thrown away, { paths }, into the system's trash; Undo has them back where they were, { ids }
         (library-bin.mjs) */
      if (sub === 'bin' && req.method === 'POST') {
        const { paths } = /** @type {{ paths?: unknown }} */ (await readJson(req, 32 << 20) ?? {});
        if (!Array.isArray(paths) || !paths.length || paths.length > 100_000 || paths.some((path) => !rel(path))) throw new HttpError(400, 'Files or folders of the library, by their paths.');
        const pending = paths.map(rel);
        await protectSpaces(lib, pending);
        return json(res, 200, await throwAway(lib, pending));
      }
      if (sub === 'bin/restore' && req.method === 'POST') {
        const { ids } = /** @type {{ ids?: unknown }} */ (await readJson(req, 32 << 20) ?? {});
        return json(res, 200, await putBack(lib, ids));
      }
      /* a clip's frame at `ms` as a picture of its own beside it; `into`: the folder for it where nothing can be written there */
      if (sub === 'still' && req.method === 'POST') {
        const { path: of, ms, taken, into } = /** @type {{ path?: unknown, ms?: unknown, taken?: unknown, into?: unknown }} */ (await readJson(req) ?? {});
        const path = libraryPath(await keepFrame(lib, rel(of), Number(ms), { ...(typeof taken === 'number' && taken > 0 ? { taken } : {}), ...(typeof into === 'string' ? { otherwise: rel(into) } : {}) }));
        await nowIn([path]);
        return json(res, 200, { path });
      }
      if (sub === 'folders' && req.method === 'POST') {
        const { path: folder } = /** @type {{ path?: unknown }} */ (await readJson(req) ?? {});
        const path = libraryPath(await makeFolder(lib, rel(folder)));
        await registerLibraryFolder(path);
        return json(res, 200, { path });
      }
      /* files or folders of this computer copied in, or (`mode: link`) linked where they are kept (`own`: files as the
         person has it in Settings, kept here or where they are): the paths given,
         else the person's pick. { landed }, with where each is in `came` (`stays`: where it was, only pointed at;
         `card`: copied from the card of that name). `each`: one that can not come does not keep the rest out, and is
         answered for in `failed` by its name. `there`: those of them that were linked already. `ticket`: a name of the page's own to ask by how far a card is copied */
      if (sub === 'files/bring' && req.method === 'GET') return json(res, 200, cardsComing.get(url.searchParams.get('ticket') ?? '') ?? {});
      if (sub === 'files/bring' && req.method === 'POST') {
        const { into, paths, folder, title, mode, each, ticket } = /** @type {{ into?: unknown, paths?: unknown, folder?: unknown, title?: unknown, mode?: unknown, each?: unknown, ticket?: unknown }} */ (await readJson(req) ?? {});
        const ask = { title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Choose', at: null };
        const picked = Array.isArray(paths) ? paths.map(String)
          : await (folder === true ? pickFolder(ask).then((p) => (p ? [p] : [])) : pickFiles(ask)).catch((e) => { throw new HttpError(501, String(e?.message ?? e)); });
        /** @type {[from: string, to: string][]} */ const came = [];
        /** @type {{ name: string, error: string }[]} */ const failed = [];
        /** @type {string[]} */ const there = [];
        /** @type {Record<string, string>} */ const cards = {};
        const asked = typeof ticket === 'string' ? ticket.slice(0, 80) : '';
        for (const path of picked) {
          try {
            const bring = (/** @type {'copy' | 'link' | 'auto'} */ how) => bringIntoLibrary(lib, rel(into ?? 'saved'), [path], how, { anywhere: true,
              makeLink: (source, destination, kind) => symlink(source, destination, process.platform === 'win32' && kind === 'dir' ? 'junction' : kind),
              onThere: (had) => { if (!came.some(([, to]) => to === had)) there.push(libraryPath(had)); },
              onCard: (at, card) => { cards[at] = card; },
              onCopied: (done, all) => { if (asked) cardsComing.set(asked, { done, all }); },
            });
            /* where a link can not be made (a folder kept elsewhere, Windows without the right to), it is kept as files are */
            const [to] = mode === 'own' && readPrefs().filesStay ? await bring('link').catch((e) => { if (e instanceof FileError) return bring('auto'); throw e; })
              : await bring(mode === 'link' ? 'link' : mode === 'auto' || mode === 'own' ? 'auto' : 'copy');
            came.push([path, to]);
          } catch (e) {
            if (each !== true) throw e;
            failed.push({ name: basename(path), error: errorText(e) });
          } finally { cardsComing.delete(asked); }
        }
        void carrySources(came.map(([from, to]) => [from, join(lib, to)]));
        const landed = came.map(([, to]) => libraryPath(to));
        await registerLibraryLinks(landed);
        await nowIn(landed);
        const stands = came.map(([, to]) => ({ ...(lstatSync(join(lib, to), { throwIfNoEntry: false })?.isSymbolicLink() ? { stays: realpathSync.native(join(lib, to)) } : {}), ...(cards[to] ? { card: cards[to] } : {}) }));
        return json(res, 200, { landed, came: stands, ...(there.length ? { there } : {}), ...(failed.length ? { failed } : {}) });
      }
      if (sub === 'reveal' && req.method === 'POST') {
        const { path: shown, original } = /** @type {{ path?: unknown, original?: boolean }} */ (await readJson(req) ?? {});
        const where = rel(shown ?? 'saved');
        if (where) reveal(original ? realpathSync.native(readable(lib, where)) : shownAt(lib, where)); else openFile(lib);
        return json(res, 200, {});
      }
      /* files copied out into a folder of this computer, as they are; one of the same name there stays, the copy numbered */
      if (sub === 'export' && req.method === 'POST') {
        const { paths, to } = /** @type {{ paths?: unknown, to?: unknown }} */ (await readJson(req) ?? {});
        if (!Array.isArray(paths) || !paths.length || paths.length > 5000 || typeof to !== 'string') throw new HttpError(400, 'Files of the library and a folder, please.');
        return json(res, 200, await copyOut(paths.map((path) => readable(lib, rel(path))), to));
      }
      /* a file's bytes; a sound file a browser does not play as it is (AIFF, CAF, Apple Lossless) as its WAV, made once */
      if (sub === 'file' && req.method === 'GET') {
        const file = rel(at);
        const played = await playsAsIs(lib, file).catch(() => true) ? null : await playableSound(lib, file).catch(() => null);
        return sendMedia(req, res, played ?? readable(lib, file));
      }
      if (sub === 'playback' && (req.method === 'GET' || req.method === 'POST')) return sendPlayback(req, res, lib, rel(at), url);
      if (sub === 'poster' && req.method === 'GET') return sendMedia(req, res, await savedCall(() => bundlePoster(at)));
      if (sub === 'media' && req.method === 'GET') {
        const what = url.searchParams.get('what');
        const file = rel(at);
        if (what === 'probe') return json(res, 200, isPage(file) ? {} : await probe(lib, file));
        if (what === 'wave') return json(res, 200, await waveform(lib, file));
        const picture = async (/** @type {boolean} */ keptOnly) => (what === 'poster' && !isPage(file) ? poster(lib, file, keptOnly)
          : what === 'frame' && !isPage(file) ? frame(lib, file, Number(url.searchParams.get('ms')), Number(url.searchParams.get('w')), null, keptOnly)
          : null);
        if (url.searchParams.get('kept') === '1') return json(res, 200, { kept: await madeAlready(what, () => picture(true)) });
        const jpeg = what === 'page' ? await firstPage(lib, file) : await picture(false);
        if (!jpeg) throw new HttpError(400, 'what: probe, poster, frame, page or wave, of a media file');
        res.writeHead(200, { 'content-type': pictureType(jpeg), 'cache-control': 'private, max-age=86400', 'content-length': jpeg.length });
        return res.end(jpeg);
      }
    }
    /* OpenFilm's library (library.mjs): what is in it, its voices, its files (a poster, a preview, a page, a sound, a waveform, a voice's sample), and
       the things the person starred */
    if (parts[0] === 'library') {
      if (parts.length === 1 && req.method === 'GET') {
        // Only the refresh button waits for the network. Its status belongs to this response, never the cached index.
        if (url.searchParams.get('refresh') === '1') {
          if (!await refreshCommunity(true)) return json(res, 200, { .../** @type {object} */ (libraryIndex()), refreshFailed: true });
        } else await catalogNow();
        return json(res, 200, libraryIndex());
      }
      if (parts[1] === 'voices' && parts.length === 2 && req.method === 'GET') return json(res, 200, withPairs(libraryVoices(), listProviders()));
      if (parts[1] === 'file' && parts.length === 2 && req.method === 'GET') {
        /* a Community sound or piece of music heard before it is here: passed on as it arrives */
        if (await streamLibrary(url.searchParams.get('path'), res)) return undefined;
        return sendMedia(req, res, await libraryFileFetched(url.searchParams.get('path')), { check: true });
      }
      /* which of these things still need fetching before they go in (a sound, an emoji, a template's music): { ids } */
      if (parts[1] === 'missing' && parts.length === 2 && req.method === 'POST') return json(res, 200, { ids: notHere((/** @type {{ ids?: unknown }} */ (await readJson(req) ?? {})).ids) });
      /* an asset or a template example fetched now: { ok } */
      if (parts[1] === 'fetch' && parts.length === 2 && req.method === 'POST') return json(res, 200, { ok: await fetchItem((/** @type {{ id?: unknown }} */ (await readJson(req) ?? {})).id) });
      /* a page of it, as a page: what a click tries over the viewer's picture */
      if (parts[1] === 'pages' && parts.length > 2 && req.method === 'GET') {
        /* a page of it, as a page, and what it loads beside it by its own place (its fonts, its pictures): what a click
           tries over the viewer's picture */
        const file = await libraryFileFetched(parts.slice(2).join('/'));
        if (!file) throw new HttpError(404, 'no such file');
        const type = /** @type {Record<string, string>} */ ({ '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf' })[extname(file).toLowerCase()];
        if (!type) return sendMedia(req, res, file, { check: true });
        res.writeHead(200, { 'content-type': type, 'cache-control': 'private, no-cache' });
        return res.end(readFileSync(file));
      }
      /* the packs and things in the person's library, OpenFilm's among them (its starter packs put in as they are known): { ids } */
      if (parts[1] === 'added' && parts.length === 2) {
        if (req.method === 'GET') { await catalogNow(); return json(res, 200, { ids: libraryAdded() }); }
        if (req.method === 'PUT') { const said = await readJson(req) ?? {}; await refreshCommunity(); return json(res, 200, { ids: setLibraryAdded(listAsSaid(libraryAdded(), said)) }); }
      }
      /* a pack of the Community's media kept as a folder of the person's own, and it is added: { path } */
      if (parts[1] === 'packs' && parts[2] === 'save' && parts.length === 3 && req.method === 'POST') {
        const { pack, lang } = /** @type {{ pack?: unknown, lang?: unknown }} */ (await readJson(req) ?? {});
        await refreshCommunity();
        const path = libraryPath(await savedCall(() => savePack(pack, lang)));
        setLibraryAdded([...libraryAdded(), pack]);
        return json(res, 200, { path });
      }
      /* free footage of the collections and sites that can be looked at first; one got, into the library or a project
         (stock.mjs) */
      if (parts[1] === 'stock') {
        const to = url.searchParams.get('project');
        const project = to ? await projectById(to) : null;
        return stockRoute(req, res, parts.slice(2), url, { ...(project ? { project: project.path } : {}), library: savedLibrary, made: (root) => watchers.emit(root, { type: 'files', made: true }),
          folderOf: (folder) => { try { return libraryRel(folder); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); } } });
      }
      /* the people, things and places that come back in the person's films (roles.mjs) */
      if (parts[1] === 'roles') return rolesRoute(req, res, parts.slice(2), url, { made: (root) => watchers.emit(root, { type: 'files', made: true }) });
      /* pictures of the library laid out by hand (boards.mjs) */
      if (parts[1] === 'boards') return boardsRoute(req, res, parts.slice(2));
      /* what every film of the person's has in common (brands.mjs) */
      if (parts[1] === 'brands') return brandsRoute(req, res, parts.slice(2), { made: (root) => watchers.emit(root, { type: 'files', made: true }), send: (path) => sendMedia(req, res, path, { keep: true }) });
      if (parts[1] === 'favorites' && parts.length === 2) {
        if (req.method === 'GET') return json(res, 200, { ids: libraryFavorites() });
        if (req.method === 'PUT') { const said = await readJson(req) ?? {}; return json(res, 200, { ids: setLibraryFavorites(listAsSaid(libraryFavorites(), said)) }); }
      }
    }
    /* Studio's own preferences, the same for every project (prefs.mjs) */
    if (parts[0] === 'prefs' && parts.length === 1) {
      if (req.method === 'GET') return json(res, 200, readPrefs());
      if (req.method === 'PATCH') {
        const patch = /** @type {Record<string, unknown>} */ (await readJson(req) ?? {});
        /* the rest of the preferences are open to agents; where the projects are is the person's (personsSay) */
        if (Object.hasOwn(patch, 'projectsFolder') && caller === 'agent') throw new HttpError(403, ONLY_THE_PERSON);
        if (Object.hasOwn(patch, 'projectsFolder')) {
          await changeStorage(patch.projectsFolder);
          delete patch.projectsFolder;
        }
        const prefs = writePrefs(patch);
        if (prefs.autoVersions !== autoVersionsOn) {
          autoVersionsOn = prefs.autoVersions;
          if (autoVersionsOn) {
            autoVersions.poll();
            autoVersions.start();
          } else autoVersions.stop();
        }
        return json(res, 200, prefs);
      }
    }
    /* Custom face retouching presets, shared across every project (beauty-presets.mjs) */
    if (parts[0] === 'beauty-presets') {
      if (parts.length === 1 && req.method === 'GET') return json(res, 200, { presets: readBeautyPresets() });
      if (parts.length === 1 && req.method === 'POST') return json(res, 200, saveBeautyPreset(await readJson(req)));
      if (parts.length === 2 && req.method === 'PATCH') {
        const { name } = /** @type {{ name?: unknown }} */ (await readJson(req) ?? {});
        return json(res, 200, renameBeautyPreset(parts[1], name));
      }
      if (parts.length === 2 && req.method === 'DELETE') return json(res, 200, deleteBeautyPreset(parts[1]));
    }
    /* a person's own color presets, shared across every project (color-presets.mjs); a file one wears is read when it is put on */
    if (parts[0] === 'color-presets') {
      if (parts.length === 1 && req.method === 'GET') return json(res, 200, { presets: readColorPresets() });
      if (parts.length === 1 && req.method === 'POST') return json(res, 200, saveColorPreset(await readJson(req, MAX_COLOR_PRESET_BODY)));
      if (parts.length === 3 && parts[1] === 'files' && req.method === 'GET') return json(res, 200, { text: colorPresetFile(parts[2]) });
      if (parts.length === 2 && req.method === 'PATCH') {
        const { name } = /** @type {{ name?: unknown }} */ (await readJson(req) ?? {});
        return json(res, 200, renameColorPreset(parts[1], name));
      }
      if (parts.length === 2 && req.method === 'DELETE') return json(res, 200, deleteColorPreset(parts[1]));
    }
    /* Custom color look presets, shared across every project (look-presets.mjs) */
    if (parts[0] === 'look-presets') {
      if (await lookPresetsRoute(parts.slice(1), req, res)) return;
    }
    /* where new projects go (src/locations.mjs): the folder, its default, and its disk's free space; a POST opens it
       in the system's file manager */
    if (parts[0] === 'locations' && parts.length === 1 && req.method === 'GET') return json(res, 200, locations());
    /* the room every project takes, and what of it can be cleared (storage.mjs); a POST clears one project's cache
       (`id`) or every project's, and says how much came back. What a render reads back is left in a project where
       an export or an agent is at work */
    if (parts[0] === 'storage' && parts.length === 1 && req.method === 'GET') return json(res, 200, await storage({ fresh: url.searchParams.has('fresh') }));
    /* cleaning by itself (storage.mjs autoClean): whether it is on, its rules, what it freed last; turned on or off */
    if (parts[0] === 'storage' && parts[1] === 'auto' && parts.length === 2 && (req.method === 'GET' || req.method === 'PUT')) {
      if (req.method === 'PUT') {
        const { on } = /** @type {{ on?: unknown }} */ (await readJson(req) ?? {});
        if (typeof on !== 'boolean') throw new HttpError(400, 'on: true or false');
        setAutoClean(on);
      }
      return json(res, 200, { on: autoCleanOn(), ...AUTO, budget: cacheBudget(), last: lastAutoClean() });
    }
    /* what the desktop sidebar says of the room OpenFilm takes (storage.mjs storageHint); a POST clears every listed
       project's cache, the library's and OpenFilm's own, as Settings does, and says how much came back */
    if (parts[0] === 'storage' && parts[1] === 'hint' && parts.length === 2 && req.method === 'GET') return json(res, 200, await storageHint());
    if (parts[0] === 'storage' && parts[1] === 'hint' && parts[2] === 'clear' && parts.length === 3 && req.method === 'POST') {
      let freed = 0;
      for (const p of (await listProjects()).filter((p) => !p.missing)) freed += await clearProjectCache(p.path, { busy: await busy(p.path) });
      freed += await clearProjectCache(savedRoot());
      freed += await clearAppCache();
      return json(res, 200, { freed, hint: await storageHint({ fresh: true }) });
    }
    /* what OpenFilm keeps for itself, part by part (storage.mjs appParts); its cache of examples and pictures cleared */
    if (parts[0] === 'storage' && parts[1] === 'app' && parts.length === 2 && req.method === 'GET') return json(res, 200, { parts: await appParts() });
    if (parts[0] === 'storage' && parts[1] === 'app' && parts[2] === 'clear' && parts.length === 3 && req.method === 'POST') {
      const freed = await clearAppCache();
      return json(res, 200, { freed, parts: await appParts() });
    }
    /* one of those parts' folders, shown in the system's file manager */
    if (parts[0] === 'storage' && parts[1] === 'app' && parts[2] === 'open' && parts.length === 3 && req.method === 'POST') {
      const { key } = /** @type {{ key?: unknown }} */ (await readJson(req) ?? {});
      const found = (await appParts()).find((p) => p.key === key);
      if (!found?.paths.length) throw new HttpError(404, 'there is no such part');
      openFile(found.paths[0]);
      return json(res, 200, { ok: true });
    }
    /* the person's Assets and their skills, part by part (storage.mjs); one's folder shown in the system's file manager */
    if (parts[0] === 'storage' && (parts[1] === 'assets' || parts[1] === 'skills') && parts.length <= 3) {
      const list = parts[1] === 'assets' ? await assetParts() : await skillParts();
      if (parts.length === 2 && req.method === 'GET') return json(res, 200, { parts: list });
      if (parts[2] === 'open' && req.method === 'POST') {
        const { path } = /** @type {{ path?: unknown }} */ (await readJson(req) ?? {});
        const found = list.find((p) => p.path === path);
        if (!found) throw new HttpError(404, 'there is no such part');
        openPath(found.path, true);
        return json(res, 200, { ok: true });
      }
    }
    /* a project's cache cleared ({ id }), the library's ({ saved: true }), or every one's ({}) */
    if (parts[0] === 'storage' && parts[1] === 'clear' && parts.length === 2 && req.method === 'POST') {
      const { id, saved } = /** @type {{ id?: unknown, saved?: unknown }} */ (await readJson(req));
      const listed = saved === true ? [] : (await listProjects()).filter((p) => !p.missing && (id == null || p.id === id));
      let freed = 0;
      for (const p of listed) {
        const busy = agentIn(p.path) || Boolean(await busyInPlugins(p.id));
        freed += await clearProjectCache(p.path, { busy });
      }
      if (saved === true || id == null) freed += await clearProjectCache(savedRoot());
      return json(res, 200, { freed, ...await storage({ fresh: true }) });
    }
    /* OpenFilm's plugins (src/plugins.mjs): each with whether it is on; one turned on or off (PUT plugins/:id { on }),
       answered with them all. 409 for one not made yet */
    if (parts[0] === 'plugins' && parts.length === 1 && req.method === 'GET') return json(res, 200, { plugins: pluginsShown(), order: workbenchOrder(), start: workbenchStart() });
    /* the plugins' actions (src/actions.mjs), for a project: listed (GET /api/actions?project=<id>), and run, as a page or
       another plugin asks (POST /api/actions/<plugin>/<action>?project=<id>, { input, confirmed }), apart, in the
       project's folder. Paid video generation is checked separately by getRoute. */
    if (parts[0] === 'actions' && (parts.length === 1 && req.method === 'GET' || (parts.length === 3 || parts.length === 4) && req.method === 'POST')) {
      const id = url.searchParams.get('project');
      const folder = url.searchParams.get('folder');
      let root = folder;
      if (folder) {
        try { root = realpathSync(folder); } catch { throw new HttpError(404, 'no such project'); }
      }
      const project = id || root ? (await listProjects()).find((p) => !p.missing && (id ? p.id === id : p.path === root)) ?? null : null;
      if ((id || folder) && !project) throw new HttpError(404, 'no such project');
      const { input, confirmed } = /** @type {{ input?: unknown, confirmed?: unknown }} */ (req.method === 'POST' ? await readJson(req) ?? {} : {});
      const { actionTable, externalAction, inputProblems, runAction } = await import('../../src/actions.mjs');
      const table = (await actionTable({ project: project?.path ?? null })).filter(a => caller !== 'agent' || a.where !== 'terminal');
      if (req.method === 'GET') {
        return json(res, 200, { actions: table.map((a) => ({ id: a.id, plugin: a.plugin, name: a.name, title: a.title, description: a.description, effects: a.effects, input: a.input })) });
      }
      /* a plugin someone made is named by its uid, `owner/name`: two parts of the path */
      const plugin = parts.length === 4 ? `${parts[1]}/${parts[2]}` : parts[1];
      const action = table.find((a) => a.plugin === plugin && a.name === parts[parts.length - 1]);
      if (!action) throw new HttpError(404, 'no such action, or its plugin is off');
      const stop = new AbortController();
      res.once('close', () => { if (!res.writableEnded) stop.abort(); });
      // The person already enabled the plugin. An agent still needs a registered project and valid input.
      const inApp = caller === 'agent' && externalAction(action);
      if (inApp) {
        if (!project) throw new HttpError(403, 'Open the project in OpenFilm to run this action.');
        const problems = inputProblems(action, input ?? {});
        if (problems.length) throw new HttpError(400, problems.join('\n'));
      }
      const said = /** @type {string[]} */ ([]);
      const { written, ...answer } = await runAction(action, input ?? {}, {
        project: project?.path ?? null, cwd: project?.path ?? studioHome(), run: 'openfilm', say: (line) => said.push(line),
        confirmed: inApp || confirmed === true, apart: true, signal: stop.signal,
        agentSession: caller === 'agent' ? writingSession() : null,
      });
      /* run for an agent's conversation (`x-openfilm-session`): what it wrote is that conversation's turn's */
      const session = writingSession();
      if (session && project && written?.length) turnJournal.touchSession(project.path, session, written);
      return json(res, 200, { ...answer, said });
    }
    /* one of OpenFilm's own plugins' app icon (icon.svg, .png or .webp in its folder: src/skills.mjs appIconIn) */
    if (parts[0] === 'plugin-icon' && parts.length === 2 && req.method === 'GET') {
      const id = decodeURIComponent(parts[1]);
      const folder = /^[a-z][a-z0-9-]{0,31}$/.test(id) ? join(pluginsDir(), id) : null;
      const file = folder ? appIconIn(folder) : undefined;
      return sendMedia(req, res, folder && file ? join(folder, file) : null, { keep: true });
    }
    /* one of OpenFilm's own plugins' recording at work, its poster, or a picture of it at work: only the files its
       showcase names (src/plugins.mjs); asked about each time, as its address stays when an update brings a new one */
    if (parts[0] === 'plugin-preview' && parts.length === 3 && req.method === 'GET') {
      const id = decodeURIComponent(parts[1]), name = decodeURIComponent(parts[2]);
      const showcase = /^[a-z][a-z0-9-]{0,31}$/.test(id) ? pluginsShown().find((p) => p.id === id)?.showcase : undefined;
      const named = Boolean(showcase && (name === showcase.video?.src || name === showcase.video?.poster || showcase.pictures?.includes(name)));
      return sendMedia(req, res, named ? join(pluginsDir(), id, name) : null, { check: true });
    }
    /* the order the person put the workbenches in (PUT plugin-order { order: ids }), answered with it as kept */
    if (parts[0] === 'plugin-order' && parts.length === 1 && req.method === 'PUT') {
      const { order } = /** @type {{ order?: unknown }} */ (await readJson(req) ?? {});
      try { setWorkbenchOrder(order); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); }
      return json(res, 200, { order: workbenchOrder() });
    }
    if (parts[0] === 'plugin-start' && parts.length === 1 && req.method === 'PUT') {
      const { start } = /** @type {{ start?: unknown }} */ (await readJson(req) ?? {});
      try { setWorkbenchStart(start); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); }
      return json(res, 200, { start: workbenchStart() });
    }
    /* an own plugin's routes, `plugins/<id>/…`, from its server.mjs, while it is on (plugin-servers.mjs) */
    if (parts[0] === 'plugins' && parts.length > 2) {
      /* a plugin someone made (its uid, `owner/name`): its server.mjs answers in the plugin host */
      if (parts[1].includes('/')) return pluginRoute(req, res, parts[1], parts.slice(2), url);
      /* one of OpenFilm's own whose code the plugin host runs, as anyone's (all but the libraries, §17.6) */
      const shipped = pluginStates().find((p) => p.id === parts[1] && p.on && p.program);
      if (shipped) return pluginRoute(req, res, `openfilm/${shipped.id}`, parts.slice(2), url, shipped);
      return pluginServers.route(req, res, parts[1], parts.slice(2), url);
    }
    if (parts[0] === 'plugins' && parts.length === 2 && req.method === 'PUT') {
      const { on } = /** @type {{ on?: unknown }} */ (await readJson(req) ?? {});
      /* on: true or false; null: removed (one that comes with OpenFilm is only turned off) */
      if (typeof on !== 'boolean' && on !== null) throw new HttpError(400, 'on: true, false or null');
      try { if (on === null) removePlugin(parts[1]); else setPluginOn(parts[1], on); pluginsTurned(parts[1]); } catch (e) { throw new HttpError(/there is no plugin/i.test(/** @type {Error} */ (e).message) ? 404 : 409, /** @type {Error} */ (e).message); }
      return json(res, 200, { plugins: pluginsShown(), order: workbenchOrder() });
    }
    /* the person's media in numbers (media-index.mjs): places, files, the room they take and the room copies take */
    if (parts[0] === 'media-index' && parts.length === 1 && req.method === 'GET') return json(res, 200, { ...await mediaSummary(), scanning: mediaIndex.busy() });
    if (parts[0] === 'locations' && parts.length === 2 && (parts[1] === 'projects' || parts[1] === 'saved')) {
      if (req.method === 'PUT') {
        if (parts[1] === 'saved') {
          /* { path }: a place of its own (null: back with the projects); no body: where it belongs now. With `lost`, it
             is not where it was: `path` is where it is ('find'), or where an empty one begins ('fresh') */
          const body = /** @type {{ path?: unknown, lost?: unknown } | null} */ (await readJson(req).catch(() => null));
          const lost = body?.lost === 'find' || body?.lost === 'fresh' ? body.lost : undefined;
          return json(res, 200, body && 'path' in body ? await changeStorage(body.path ?? null, false, true, lost) : await changeStorage(undefined));
        }
        const { path: asked, move } = /** @type {{ path?: unknown, move?: unknown }} */ (await readJson(req) ?? {});
        return json(res, 200, await changeStorage(asked ?? null, move === true));
      }
      if (req.method === 'POST') {
        const folder = parts[1] === 'saved' ? await savedLibrary() : locations().projects.path;
        if (parts[1] === 'projects') mkdirSync(folder, { recursive: true });
        openFile(folder);
        return json(res, 200, { ok: true });
      }
    }
    /* the system's file dialog (folder-picker.mjs pickFiles), several at once: { paths } (none: cancelled); 501 when
       this system has none */
    if (parts[0] === 'pick-files' && parts.length === 1 && req.method === 'POST') {
      const { title } = /** @type {{ title?: unknown }} */ (await readJson(req).catch(() => ({})) ?? {});
      try {
        return json(res, 200, { paths: await pickFiles({ title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Choose files', at: null }) });
      } catch (e) {
        throw new HttpError(501, /** @type {Error} */ (e).message);
      }
    }
    /* the web editor's folder browser (browse.mjs): `path`'s folders, only under the home folder, and where to start */
    if (parts[0] === 'browse' && parts.length === 1 && req.method === 'GET') {
      const listing = await browseFolder(url.searchParams.get('path'));
      const places = await browsePlaces({ library: libraryRoot(), recent: (await listProjects({ listedOnly: true })).filter((p) => !p.missing).map((p) => p.path) });
      return json(res, 200, { ...listing, ...places });
    }
    /* the example films (examples.mjs): none when the index cannot be read */
    if (parts[0] === 'examples' && parts.length === 1 && req.method === 'GET') {
      /* each with where Studio keeps its poster and, once kept, its look (community-pictures.mjs) */
      /* past what the index carries, how many there are in all (`more`): the rest read a page at a time (community/feed) */
      const [examples, more] = await Promise.all([listExamples(), listMore()]);
      return json(res, 200, { examples: await pictures.withFilmPictures(examples, (owner, name) => `${hostedAddress(owner, name)}/poster`), ...(more ? { more: { films: more.examples, head: more.head } } : {}) });
    }
    /* the Community's films or posts a page at a time, past what its index carries (community-feed.mjs), each as the
       lists read them, with its picture as Studio keeps it */
    if (parts[0] === 'community' && parts[1] === 'feed' && parts.length === 2 && req.method === 'GET') {
      try {
        const page = await readFeed(url.searchParams);
        const items = url.searchParams.get('kind') === 'films'
          ? await pictures.withFilmPictures(/** @type {any} */ (page.items), (owner, name) => `${hostedAddress(owner, name)}/poster`)
          : await pictures.withTutorialPictures(/** @type {any} */ (page.items), (owner, name) => tutorialCover(owner, name, communityTutorial));
        return json(res, 200, { ...page, items });
      } catch (e) {
        if (e instanceof FeedError) return json(res, 400, { error: e.message });
        return json(res, /** @type {{ status?: number }} */ (e).status ?? 502, { error: errorText(e) });
      }
    }
    /* the Community's news that is now (examples.mjs listNews): the projects window's card */
    if (parts[0] === 'news' && parts.length === 1 && req.method === 'GET') return json(res, 200, { news: await listNews() });
    if (parts[0] === 'news' && parts[1] === 'events') {
      res.setHeader('cache-control', 'no-store');
      if (parts.length === 2 && req.method === 'GET') return json(res, 200, { events: await events.list() });
      if (parts.length === 3 && req.method === 'GET') return json(res, 200, { active: await events.active(parts[2]) });
      if (parts.length === 3 && req.method === 'POST') return json(res, 200, { claimed: events.claim(parts[2]) });
      if (parts.length === 4 && parts[3] === 'image' && req.method === 'GET') {
        const bytes = await events.picture(parts[2]).catch(() => null);
        if (!bytes) return json(res, 404, {});
        res.writeHead(200, { 'content-type': pictureType(bytes), 'x-content-type-options': 'nosniff', 'content-length': bytes.length });
        return res.end(bytes);
      }
    }
    /* what one takes part in in the Community (community-activities.mjs), and a picture of one */
    if (parts[0] === 'festival' && !url.search) {
      res.setHeader('cache-control', 'private, no-store');
      const body = req.method === 'POST' ? await readJson(req, festivalBodyLimit(parts.slice(1))) : undefined;
      const owner = req.headers['x-openfilm-account'];
      const identify = () => owner ? festivalKey(owner) : Promise.resolve(null);
      if (parts[1] === 'screenings' && parts[2] === 'preview') {
        if (parts.length === 3 && req.method === 'POST') return json(res, 200, await privatePreviews.issue(body, identify));
        if (parts.length === 4 && parts[3] && (req.method === 'GET' || req.method === 'HEAD')) {
          const site = req.headers['sec-fetch-site'], given = req.headers['x-studio-key'];
          const direct = site === undefined && typeof given === 'string' && sameKey(given);
          if ((req.headers.origin !== undefined && req.headers.origin !== origin) ||
              (site !== 'same-origin' && !direct)) {
            throw new HttpError(403, 'not from Studio');
          }
          return privatePreviews.play(parts[3], req, res);
        }
      }
      if (parts[1] === 'badges') {
        const result = await festivalBadges(parts.slice(2), req.method ?? '', identify);
        if (result.data) {
          res.writeHead(200, { 'content-type': result.type, 'content-length': result.data.length,
            'x-content-type-options': 'nosniff', 'content-disposition': 'attachment; filename="' + result.file + '"' });
          return res.end(result.data);
        }
        return json(res, 200, result);
      }
      return json(res, 200, await festivalRequest(parts.slice(1), req.method ?? '', body, identify));
    }
    if (parts[0] === 'activities' && parts.length === 1 && req.method === 'GET') return json(res, 200, { activities: await activities.list() });
    if (parts[0] === 'activities' && parts[2] === 'join' && parts.length === 3 && (req.method === 'GET' || req.method === 'POST' || req.method === 'DELETE')) {
      res.setHeader('cache-control', 'no-store');
      return json(res, 200, await activityJoin(decodeURIComponent(parts[1]), req.method, req.method === 'POST' ? await readJson(req) : undefined));
    }
    /* the two rows of cards on the home of the app (home-cards.mjs), and the picture one brings */
    if (parts[0] === 'home-cards' && parts.length === 1 && req.method === 'GET') return json(res, 200, await cards.list());
    if (parts.length === 3 && parts[2] === 'picture' && (parts[0] === 'activities' || parts[0] === 'home-cards') && req.method === 'GET') {
      const bytes = await (parts[0] === 'activities' ? activities : cards).picture(decodeURIComponent(parts[1])).catch(() => null);
      if (!bytes) return json(res, 404, {});
      res.writeHead(200, { 'content-type': pictureKind(bytes) ?? 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=3600', 'content-length': bytes.length });
      return res.end(bytes);
    }
    /* the shelves the Community opens on and the makers it puts forward (examples.mjs listFeatured): its first page */
    if (parts[0] === 'community' && parts[1] === 'refresh' && parts.length === 2 && req.method === 'GET') return json(res, 200, await refreshIndex());
    if (parts[0] === 'community' && parts[1] === 'featured' && parts.length === 2 && req.method === 'GET') return json(res, 200, { featured: await listFeatured() });
    /* Do not serve a stale project or light copy for a video-only listing. */
    if (parts[0] === 'examples' && parts.length >= 3 && ['folder', 'video', 'readme', 'kept', 'files'].includes(parts[2])) {
      const id = decodeURIComponent(parts[1]);
      if ((await listExamples()).some((e) => e.id === id && e.videoOnly)) throw new HttpError(404, 'This film has no shared project.');
    }
    /* an example's folder on this computer, to point an agent at (examples.mjs exampleFolder) */
    if (parts[0] === 'examples' && parts.length === 3 && parts[2] === 'folder' && req.method === 'POST') {
      return json(res, 200, { folder: await exampleFolderHere(decodeURIComponent(parts[1])) });
    }
    /* the film an example renders to (examples.mjs exampleVideo), played on its page: its path in its folder, or null */
    if (parts[0] === 'examples' && parts.length === 3 && parts[2] === 'video' && req.method === 'GET') {
      return json(res, 200, { path: exampleVideo(await exampleFolderHere(decodeURIComponent(parts[1]))) });
    }
    /* an example's description (README.md at its top, any case), read on its page; its pictures are its `files` below.
       Written in other languages beside it too (README.zh-CN.md, as GitHub's projects write them): the one in `lang`
       when there is one (its language said), and which there are (`languages`) */
    if (parts[0] === 'examples' && parts.length === 3 && parts[2] === 'readme' && req.method === 'GET') {
      return json(res, 200, await readmeIn(await exampleLight(decodeURIComponent(parts[1])), url.searchParams.get('lang')));
    }
    /* what plugins keep of an example beside its pages (in its folder's TOOL_DIR): for each plugin on whose workbench
       shows such a file (its `opens`), the first of them it shows, as the file holds it, for that plugin to draw it to
       be looked at (its Preview), and the files it shows (below): looked at, not changed */
    if (parts[0] === 'examples' && parts.length === 3 && parts[2] === 'kept' && req.method === 'GET') {
      const folder = await exampleLight(decodeURIComponent(parts[1]));
      const kept = (await readdir(join(folder, TOOL_DIR), { recursive: true }).catch(() => []))
        .map((name) => `${TOOL_DIR}/${String(name).split(sep).join('/')}`)
        .filter((path) => statSync(join(folder, path), { throwIfNoEntry: false })?.isFile());
      const out = [];
      for (const plugin of pluginStates()) {
        if (!plugin.on || !plugin.workbench || !plugin.opens?.length) continue;
        const path = plugin.opens.flatMap((pattern) => kept.filter((p) => namesPath(pattern, p)))[0];
        if (!path || statSync(join(folder, path)).size > 8 * 1024 * 1024) continue;
        const text = await readFile(join(folder, path), 'utf8').catch(() => null);
        if (text === null) continue;
        let content = text;
        if (path.endsWith('.json')) { try { content = JSON.parse(text); } catch { continue; } }
        out.push({ plugin: plugin.id, workbench: plugin.workbench, path, content });
      }
      return json(res, 200, { kept: out });
    }
    if (parts[0] === 'examples' && parts[2] === 'files' && parts.length > 3 && req.method === 'GET') {
      return sendMedia(req, res, await exampleFile(decodeURIComponent(parts[1]), parts.slice(3).map(decodeURIComponent).join('/')), { keep: true });
    }
    /* the skills a project can be made with (../../src/skills.mjs): OpenFilm's own first (`core`, which can only be
       turned off), then the project's, the person's, those installed, then Discover's not installed (skill-catalog.mjs,
       `installed: false`). Each is told by its uid (owner/name) here and in every route below, so two of the same name
       are both there; `as` is the name agents are given it by. An installed one says when Discover has a newer commit
       of it (`update`) or no longer has it (`retired`); `catalog`: when Discover's index was last read */
    if (parts[0] === 'skills' && parts.length === 1 && req.method === 'GET') {
      const id = url.searchParams.get('project');
      const project = id ? (await listProjects()).find((p) => p.id === id && !p.missing) : null;
      const skills = listSkills({ project: project?.path ?? null });
      const catalog = readCatalog();
      const standing = installedStanding(catalog);
      /* listed by another community index the person added, not OpenFilm's: its address (skill-catalog.mjs communitySources) */
      const fromOther = entrySources(catalog);
      /* one read from GitHub that an account of the Community shared, not its repository's owner: that account, its maker there */
      const sharedBy = entrySharers(catalog);
      const had = new Set(skills.map((k) => k.uid));
      const offered = catalogSkills(catalog).filter((k) => !had.has(k.uid));
      const origins = skillOrigins();
      const off = new Set(skillsOff());
      const given = new Set(ownSkills().skills.map((k) => k.name));
      const agentsCall = new Map(offeredSkills({ project: project?.path ?? null }).named.map((k) => [k.uid, k.as]));
      const media = (/** @type {string} */ uid, /** @type {'cover' | 'preview' | 'icon' | 'video' | 'poster'} */ which) => `/api/skills/${encodeURIComponent(uid)}/${which}${id ? `?project=${encodeURIComponent(id)}` : ''}`;
      /* a project's own the person has not allowed in it (src/skills.mjs projectSkillAllowed): listed, waiting, with
         nothing of it shown or run (no page, element, program, tab or commands) until it is allowed */
      const waits = (/** @type {typeof skills[number]} */ k) => k.source === 'project' && !projectSkillAllowed(k, project?.path ?? null);
      /* one OpenFilm withdrew (its index's `revoked`): nothing of it shown or run, its program stopped, and why said */
      const revoked = revokedNow();
      const withheld = (/** @type {typeof skills[number]} */ k) => {
        const withdrawn = revocationOf(k, revoked);
        if (withdrawn) { pluginHost.stop(k.uid); onPluginDisabled?.(k.uid); }
        return withdrawn || waits(k)
          ? { ...k, page: undefined, element: undefined, program: undefined, tab: undefined, blocks: undefined, commands: undefined,
            start: undefined, view: undefined, kept: undefined, web: undefined, extends: undefined,
            ...(withdrawn ? { revoked: { reason: withdrawn.reason, ...(withdrawn.note ? { note: withdrawn.note } : {}), ...(withdrawn.advisory ? { advisory: withdrawn.advisory } : {}) } } : { waits: true }) }
          : k;
      };
      /* what OpenFilm trusts (its index's `trusted`), read once for the list */
      const trusting = trustedNow();
      const all = [...coreSkills().map((k) => ({ ...k, core: true, installed: true })), ...skills.map((k) => ({ ...withheld(k), core: false, installed: true })),
        ...offered.map((k) => ({ ...k, core: false, installed: false }))];
      return json(res, 200, {
        catalog: catalog ? { read: catalog.read } : null,
        /* what took the place of what, by the old one's uid (skill-catalog.mjs replacements): its page opens the new one's */
        ...(catalog?.replaced?.length ? { replaced: Object.fromEntries(catalog.replaced.map((r) => [r.uid, r.successor])) } : {}),
        skills: all.map((k) => ({
          ...(k.core ? { core: true } : {}), uid: k.uid, name: k.name, description: k.description, source: k.source, scripts: k.scripts.length,
          ...(agentsCall.has(k.uid) ? { as: agentsCall.get(k.uid) } : {}),
          ...(k.shown ? { shown: k.shown } : {}), ...(k.version ? { version: k.version } : {}), ...(k.kind ? { kind: k.kind } : {}),
          ...(k.order != null ? { order: k.order } : {}), ...(k.icon ? { icon: k.icon } : {}), ...(k.repository ? { repository: k.repository } : {}),
          /* how it is listed and rated for people (src/plugins.mjs profileOf) */
          ...(k.profile ? { profile: k.profile } : {}),
          /* its page as a plugin's: what to say to use it, its highlights, a recording of it at work (src/skills.mjs lookOf) */
          ...(k.examples ? { examples: k.examples } : {}), ...(k.showcase?.highlights ? { highlights: k.showcase.highlights } : {}),
          ...(k.showcase?.video ? { video: { src: media(k.uid, 'video'), ...(k.showcase.video.poster ? { poster: media(k.uid, 'poster') } : {}) } } : {}),
          ...(k.source === 'official' && fromOther.get(k.uid) ? { from: fromOther.get(k.uid) } : {}),
          ...(k.source === 'official' && !k.core && sharedBy.get(k.uid) ? { by: sharedBy.get(k.uid) } : {}),
          /* the hosts its page may reach (src/skills.mjs networkOf), none but these */
          ...(k.network ? { network: k.network } : {}), ...(k.filesWritten ? { filesWritten: k.filesWritten } : {}), ...(k.spend ? { spend: k.spend } : {}),
          /* what it needs beyond OpenFilm, the computers it runs on, and whether this one is not among them */
          ...(k.needs ? { needs: k.needs } : {}), ...(k.platforms ? { platforms: k.platforms, ...(k.platforms.includes(thisPlatform()) ? {} : { elsewhere: true }) } : {}),
          ...(k.cover ? { cover: `${media(k.uid, 'cover')}${id ? '&' : '?'}v=${encodeURIComponent(k.cover)}` } : {}), ...(k.preview ? { preview: media(k.uid, 'preview') } : {}),
          /* its app icon (src/skills.mjs appIconIn): none, the default for its kind */
          ...(k.appIcon ? { appIcon: `${media(k.uid, 'icon')}${id ? '&' : '?'}v=${encodeURIComponent(k.appIcon)}` } : {}),
          /* one with a surface (a page of its own, src/skills.mjs SKILL_PAGE) is a plugin: where its page is, on the
             plugins' origin (plugin-pages.mjs); listed for a project, where that project's files are for it; and
             whether the person lets it change them */
          /* a plugin's surface shown as a tab of the library instead of as a workbench (src/plugins.mjs tabOf) */
          ...(k.tab && k.installed && !k.core ? { tab: k.tab } : {}),
          /* the blocks its workbench is laid out in among the page's panels (src/plugin-blocks.mjs) */
          ...(k.blocks && k.installed && !k.core ? { blocks: k.blocks } : {}),
          /* where the page has its workbench: the one a project opens on, a view of another's, one kept in a box of
             its own, one Studio in a browser offers too (src/plugins.mjs placingOf) */
          ...(k.installed && !k.core ? { ...(k.start ? { start: true } : {}), ...(k.view ? { view: k.view } : {}), ...(k.kept ? { kept: true } : {}), ...(k.web ? { web: true } : {}), ...(k.fixedLayout ? { fixedLayout: true } : {}), ...(k.home ? { home: true } : {}) } : {}),
          /* the workbenches it adds to (src/plugins.mjs extendsOf): its module is loaded while one of them is in the page */
          ...(k.extends?.length && k.installed && !k.core ? { extends: k.extends } : {}),
          /* the commands it brings (src/skills.mjs commandsIn), by name: `openfilm <its name> <command>` */
          ...(k.commands && k.installed && !k.core ? { commands: Object.keys(k.commands) } : {}),
          /* what a plugin brings is said before it is installed too: one of Discover's is listed and shown as the
             plugin it is (lib/project-plugins isPlugin), and its page says what it adds before it is got; what lets
             it run (`runs`, its module's or its page's address) only once it is installed */
          /* the code it brings that runs on this computer (src/skills.mjs programIn: its server.mjs, in the plugin
             host), which the person lets run or not */
          ...(k.program && !k.core ? { program: true, ...(k.installed && pluginRuns(k, project ?? null) ? { runs: true } : {}) } : {}),
          /* the service it brings (service-programs.mjs): Settings › Services lists it, its program runs it; no workbench
             of its own for that (said before it is got too) */
          ...(k.service && !k.core ? { service: true } : {}),
          /* a connector (src/connector-list.mjs): its id at the app's door, where the person signs in to it, and its
             server (said before it is got too) */
          ...(!k.core ? connectorOf(k) : {}),
          /* OpenFilm trusts it (src/skills.mjs pluginTrusted): one installed runs from the start, as OpenFilm's own do */
          ...(!k.core && pluginTrusted(k, trusting) ? { trusted: true } : {}),
          /* the element it brings (src/skills.mjs elementIn) is put in the editor's own page: `inApp`, and once the
             person lets it run, where its module is (`element`, by the version of its file, so a changed one is
             loaded anew) and where the project's files are for it */
          ...(k.element && !k.core ? (() => {
            const runs = k.installed && pluginRuns(k, project ?? null);
            if (!runs) return { inApp: true };
            const at = pluginPages.surface({ uid: k.uid, source: k.source, folder: k.folder, page: k.element, ...(k.network ? { network: k.network } : {}), ...(k.filesWritten ? { writes: k.filesWritten } : {}) }, project ?? null);
            let version = '';
            try { const stat = statSync(join(k.folder, k.element)); version = `${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}`; } catch { /* gone since it was listed */ }
            return { inApp: true, runs: true, element: `${at.page}?v=${version}`, ...(at.project ? { files: at.project } : {}) };
          })() : {}),
          /* a page of its own: where it is once installed (`surface`); before, that it has one (`page`) */
          ...(k.page && !k.element && !k.core && !k.installed ? { page: true } : {}),
          ...(k.page && !k.element && k.installed && !k.core ? (() => {
            const at = pluginPages.surface({ uid: k.uid, source: k.source, folder: k.folder, page: k.page, ...(k.network ? { network: k.network } : {}), ...(k.filesWritten ? { writes: k.filesWritten } : {}) }, project ?? null);
            return { surface: at.page, ...(at.project ? { files: at.project } : {}), ...(pluginWrites(k, project ?? null) ? { writes: true } : {}) };
          })() : {}),
          /* a project's own, not allowed in it yet; one OpenFilm withdrew, and why (`withheld` above) */
          ...('waits' in k && k.waits ? { waits: true } : {}),
          ...('revoked' in k && k.revoked ? { revoked: k.revoked } : {}),
          /* the person's own: where it came from (none kept: made where it is) */
          ...(k.source === 'mine' ? { origin: origins[basename(k.folder)] ?? { from: 'made' } } : {}),
          /* in Discover only, installed to be used; the person's own and a project's are theirs already */
          installed: k.installed,
          ...(k.installed && k.source === 'official' && !k.core ? standing.get(k.uid) ?? {} : {}),
          /* turned off: offered to no agent until it is turned on again */
          ...(k.installed && !k.core && keeps(off, k) ? { off: true } : {}),
          /* one of OpenFilm's own that goes with a plugin now off (src/plugins.mjs): off with it, and on again with it */
          /* one of OpenFilm's own that no plugin on brings or requires (src/skills.mjs ownSkills): given to no agent until
             one does; turning its plugin on (the plugin it goes with, when it has one) gives it again */
          ...(k.core && !given.has(k.name) ? { off: true, ...(pluginOfSkill(k.name) ? { plugin: pluginOfSkill(k.name) } : {}) } : {}),
        })),
      });
    }
    /* Discover's index read again (POST { fresh? }: unless read less than `fresh` ms ago), the skills it names fetched
       at their commits: → { catalog }, or 502 saying why, what was read before staying */
    if (parts[0] === 'skills' && parts.length === 2 && parts[1] === 'catalog' && req.method === 'POST') {
      const fresh = Number((await readJson(req).catch(() => ({})))?.fresh) || 0;
      try {
        const catalog = await readDiscover({ fresh });
        /* what updates by itself, after the answer */
        void autoUpdateSkills(catalog).catch(() => {});
        return json(res, 200, { catalog: { read: catalog.read, incomplete: catalog.incomplete?.length ?? 0 } });
      } catch (e) {
        throw new HttpError(502, `Discover could not be read now: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    /* a skill of the project shown (`?project=`), or the library's, by its uid; OpenFilm's own with `core` */
    const skillAt = async (/** @type {string} */ uid, { core = false } = {}) => {
      const id = url.searchParams.get('project');
      const project = id ? (await listProjects()).find((p) => p.id === id && !p.missing) : null;
      return [...(core ? coreSkills() : []), ...listSkills({ project: project?.path ?? null })].find((k) => k.uid === uid)
        ?? (core ? catalogSkills().find((k) => k.uid === uid) ?? null : null);
    };
    /* one of Discover's installed, at the commit it shows, or uninstalled to the trash (PUT { installed }); updated to
       Discover's commit (POST `update`), the old one to the trash */
    /* why it could not be, with the code the page says it by in the person's language (skill-catalog.mjs installSkill) */
    const installRefused = (/** @type {any} */ e) => new HttpError(e?.status ?? 500, e instanceof Error ? e.message : String(e),
      typeof e?.code === 'string' ? { code: e.code, ...(typeof e.needsOpenFilm === 'string' ? { needsOpenFilm: e.needsOpenFilm } : {}) } : undefined);
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'installed' && req.method === 'PUT') {
      const installed = (await readJson(req))?.installed;
      if (typeof installed !== 'boolean') throw new HttpError(400, 'installed: true or false');
      const uid = decodeURIComponent(parts[1]);
      if (installed) {
        try { await installSkill(uid); } catch (e) { throw installRefused(e); }
        /* one more counted, for one OpenFilm's community lists (not another index's): its uid alone (community-stats.mjs) */
        if (!entrySources().has(uid)) countInstall(uid);
      } else if (!(await uninstallSkill(uid))) throw new HttpError(404, 'no such installed skill');
      return json(res, 200, { installed });
    }
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'update' && req.method === 'POST') {
      const uid = decodeURIComponent(parts[1]);
      if (!installedStanding().get(uid)?.update) throw new HttpError(404, 'no newer commit of that skill in Discover');
      try {
        const skill = await installSkill(uid);
        return json(res, 200, { version: skill.version ?? null });
      } catch (e) { throw installRefused(e); }
    }
    /* a retired one moved to the one that takes its place (skill-catalog.mjs replaceSkill: that one installed, the old one
       to the trash): → { uid, version, replaced: { uid, version } } */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'replace' && req.method === 'POST') {
      try { return json(res, 200, await replaceSkill(decodeURIComponent(parts[1]))); }
      catch (e) { throw installRefused(e); }
    }
    /* the plugins and skills that updated by themselves, the newest first (skill-catalog.mjs autoUpdateSkills, at most
       twenty): → { updates: [{ uid, version, notes?, at, replaced?: { uid, version } }] } */
    if (parts[0] === 'skills' && parts.length === 2 && parts[1] === 'updated' && req.method === 'GET') {
      const updates = sharedPref('skillUpdatedByItself');
      return json(res, 200, { updates: Array.isArray(updates) ? updates : [] });
    }
    /* every version of an installed one the Community keeps, newest first, what changed in each, and how it updates
       here: → { installed, auto, pinned, versions: [{ version, at, notes?, minOpenFilm?, here, meets }] } */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'versions' && req.method === 'GET') {
      try { return json(res, 200, await skillVersions(decodeURIComponent(parts[1]))); }
      catch (e) { throw new HttpError(502, `The versions could not be read now: ${e instanceof Error ? e.message : String(e)}`); }
    }
    /* an earlier version put back (POST { version }): it stays at it, not updating by itself, until that is on again */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'rollback' && req.method === 'POST') {
      const version = (await readJson(req))?.version;
      if (typeof version !== 'string') throw new HttpError(400, 'version: as the skill gives it, 1.2.0');
      try {
        const skill = await rollbackSkill(decodeURIComponent(parts[1]), version);
        return json(res, 200, { version: skill.version ?? version });
      } catch (e) { throw new HttpError(/** @type {any} */ (e).status ?? 500, e instanceof Error ? e.message : String(e)); }
    }
    /* whether it updates by itself (PUT { on }); on again, it is no longer held at a version gone back to */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'auto-update' && req.method === 'PUT') {
      const on = (await readJson(req))?.on;
      if (typeof on !== 'boolean') throw new HttpError(400, 'on: true or false');
      setAutoUpdate(decodeURIComponent(parts[1]), on);
      return json(res, 200, { on });
    }
    /* one of the person's own skills, or a project's, moved to the trash (an official one is uninstalled instead) */
    if (parts[0] === 'skills' && parts.length === 2 && req.method === 'DELETE') {
      const skill = await skillAt(decodeURIComponent(parts[1]));
      if (!skill) throw new HttpError(404, 'no such skill');
      if (skill.source === 'official') throw new HttpError(400, 'An official skill is uninstalled, not removed.');
      if (skill.source === 'mine') { await removeSkill(skill.uid); onPluginDisabled?.(skill.uid); }
      else await recycle(skill.folder, 'skill');
      return json(res, 200, {});
    }
    /* a plugin someone made (a skill with a surface) let change projects, or no longer (PUT { on }); one a project
       brings is let in that project (`?project=`) */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'writes' && req.method === 'PUT') {
      const on = (await readJson(req))?.on;
      if (typeof on !== 'boolean') throw new HttpError(400, 'on: true or false');
      const skill = await skillAt(decodeURIComponent(parts[1]));
      if (!skill?.page) throw new HttpError(404, 'no such plugin');
      const id = url.searchParams.get('project');
      const project = id ? (await listProjects()).find((p) => p.id === id && !p.missing) ?? null : null;
      try { setPluginWrites(skill, project, on); } catch (e) { throw new HttpError(409, /** @type {Error} */ (e).message); }
      return json(res, 200, { writes: on });
    }
    /* a plugin with code of its own let run it on this computer, or no longer (PUT { on }), as `writes` is kept; no
       longer let, the plugin host asks it nothing more */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'runs' && req.method === 'PUT') {
      const on = (await readJson(req))?.on;
      if (typeof on !== 'boolean') throw new HttpError(400, 'on: true or false');
      const skill = await skillAt(decodeURIComponent(parts[1]));
      if (!skill?.program && !skill?.element) throw new HttpError(404, 'no such plugin');
      const id = url.searchParams.get('project');
      const project = id ? (await listProjects()).find((p) => p.id === id && !p.missing) ?? null : null;
      try { setPluginRuns(skill, project, on); } catch (e) { throw new HttpError(409, /** @type {Error} */ (e).message); }
      if (!on) pluginHost.stop(skill.uid);
      return json(res, 200, { runs: on });
    }
    /* how many use each community item (community-stats.mjs): { stats: { uid: { installs } } }, none when unknown */
    if (parts[0] === 'community' && parts[1] === 'stats' && parts.length === 2 && req.method === 'GET') {
      return json(res, 200, { stats: await communityStats() });
    }
    /* sharing with the Community under the person's OpenFilm account (community-share.mjs): their name and page there
       (GET, PUT `profile`), anyone's page (GET `profiles/<name>`), a library file as it would be shared (POST
       `share/check` { paths }), sharing itself in the background (POST `share` → { job }; GET `share/<job>` says how
       far it is), and what they shared with how each review went (GET `submissions`) */
    if (parts[0] === 'community' && parts[1] === 'profile' && parts.length === 2 && (req.method === 'GET' || req.method === 'PUT')) {
      return json(res, 200, req.method === 'PUT' ? await saveCommunityProfile(await readJson(req)) : await communityProfile());
    }
    /* liking and commenting on what the Community lists (community-share.mjs): the counts (GET `social`), what the
       person liked (GET `social/mine`), a like (PUT/DELETE `likes?id=`), an entry's comments (GET `comments?id=`), one more (POST `comments` { id, body, parent? }), one's own taken back (DELETE
       `comments/<id>`) */
    if (parts[0] === 'community' && parts[1] === 'social' && parts.length === 2 && req.method === 'GET') return json(res, 200, { items: await socialCounts() });
    if (parts[0] === 'community' && parts[1] === 'social' && parts[2] === 'mine' && parts.length === 3 && req.method === 'GET') return json(res, 200, await socialMine());
    /* views of films and posts (lib/community-views.ts), sent on and not waited for */
    if (parts[0] === 'community' && parts[1] === 'views' && parts.length === 2 && req.method === 'POST') { void sendViews(await readJson(req)); return json(res, 200, { ok: true }); }
    if (parts[0] === 'community' && parts[1] === 'likes' && parts.length === 2 && (req.method === 'PUT' || req.method === 'DELETE')) {
      return json(res, 200, await setLike(url.searchParams.get('id'), req.method === 'PUT'));
    }
    if (parts[0] === 'community' && parts[1] === 'comments' && parts.length === 2 && req.method === 'GET') return json(res, 200, await entryComments(url.searchParams.get('id')));
    /* which of an entry's comments the person liked (GET `comments/liked?id=`); a comment liked or not (PUT/DELETE `comment-likes?comment=`) */
    if (parts[0] === 'community' && parts[1] === 'comments' && parts[2] === 'liked' && parts.length === 3 && req.method === 'GET') return json(res, 200, await likedComments(url.searchParams.get('id')));
    if (parts[0] === 'community' && parts[1] === 'comment-likes' && parts.length === 2 && (req.method === 'PUT' || req.method === 'DELETE')) return json(res, 200, await setCommentLike(url.searchParams.get('comment'), req.method === 'PUT'));
    if (parts[0] === 'community' && parts[1] === 'comments' && parts.length === 2 && req.method === 'POST') return json(res, 200, await addComment(await readJson(req)));
    /* a report of something the Community lists, or of a comment on it (community-share.mjs reportEntry) */
    if (parts[0] === 'community' && parts[1] === 'reports' && parts.length === 2 && req.method === 'POST') return json(res, 200, await reportEntry(await readJson(req)));
    if (parts[0] === 'community' && parts[1] === 'comments' && parts.length === 3 && req.method === 'DELETE') return json(res, 200, await removeComment(parts[2]));
    /* what the person is told about in the Community (community-share.mjs): the latest (GET `notifications`), how many
       are unread (GET `notifications/unread`), these or all read (POST `notifications/read` { ids? }) */
    if (parts[0] === 'community' && parts[1] === 'notifications' && parts.length === 2 && req.method === 'GET') return json(res, 200, await notifications());
    if (parts[0] === 'community' && parts[1] === 'notifications' && parts[2] === 'unread' && parts.length === 3 && req.method === 'GET') return json(res, 200, await unreadNotifications());
    if (parts[0] === 'community' && parts[1] === 'notifications' && parts[2] === 'read' && parts.length === 3 && req.method === 'POST') return json(res, 200, await readNotifications(await readJson(req)));
    /* the makers' collections of their films (community-collections.mjs): everyone's, as the index carries them (GET
       `collections`); the person's own, every one (GET `collections/mine`); a new one (POST `collections`), one of
       theirs changed (PUT `collections/<id>`) or gone (DELETE `collections/<id>`) */
    if (parts[0] === 'community' && parts[1] === 'collections' && parts.length === 2 && req.method === 'GET') return json(res, 200, { collections: await listCollections() });
    if (parts[0] === 'community' && parts[1] === 'collections' && parts[2] === 'mine' && parts.length === 3 && req.method === 'GET') return json(res, 200, await myCollections());
    if (parts[0] === 'community' && parts[1] === 'collections' && parts.length === 2 && req.method === 'POST') return json(res, 200, await saveCollection(null, await readJson(req)));
    if (parts[0] === 'community' && parts[1] === 'collections' && parts.length === 3 && req.method === 'PUT') return json(res, 200, await saveCollection(parts[2], await readJson(req)));
    if (parts[0] === 'community' && parts[1] === 'collections' && parts.length === 3 && req.method === 'DELETE') return json(res, 200, await removeCollection(parts[2]));
    /* following someone in the Community (GET: whether; PUT: follow; DELETE: stop), community-share.mjs follow */
    if (parts[0] === 'community' && parts[1] === 'follows' && parts.length === 3 && (req.method === 'GET' || req.method === 'PUT' || req.method === 'DELETE')) {
      return json(res, 200, await follow(decodeURIComponent(parts[2]), req.method === 'GET' ? null : req.method === 'PUT'));
    }
    /* whether the service here has the Community at all (community-share.mjs communityService) */
    if (parts[0] === 'community' && parts[1] === 'service' && parts.length === 2 && req.method === 'GET') return json(res, 200, await communityService());
    if (parts[0] === 'community' && parts[1] === 'search' && parts.length === 2 && req.method === 'GET') {
      const query = url.searchParams.get('q') ?? '';
      if (query.length > 120) throw new HttpError(400, 'Expected a search term of at most 120 characters.');
      return json(res, 200, await searchCommunity(query, pluginStates()));
    }
    /* several people's pages at once (`?names=a,b`: a list's bylines and pictures), one request rather than one each */
    if (parts[0] === 'community' && parts[1] === 'profiles' && parts.length === 2 && req.method === 'GET') {
      const names = String(url.searchParams.get('names') ?? '').split(',').filter(Boolean);
      if (names.length > PROFILES_AT_ONCE) throw new HttpError(400, `At most ${PROFILES_AT_ONCE} names at once.`);
      return json(res, 200, await readPublicProfiles(names, { timeoutMs: 10_000 }));
    }
    if (parts[0] === 'community' && parts[1] === 'profiles' && parts.length === 3 && req.method === 'GET') {
      /* `unreached`: the service did not answer now (`profile` what was read before, if anything), which is not a name
         with no account: its page keeps Follow */
      const { profile, reached } = await readPublicProfile(parts[2], { timeoutMs: 10_000 });
      return json(res, 200, { profile, ...(reached ? {} : { unreached: true }) });
    }
    /* who follows someone, whom they follow (community-share.mjs people) */
    if (parts[0] === 'community' && parts[1] === 'profiles' && parts.length === 4 && (parts[3] === 'followers' || parts[3] === 'following') && req.method === 'GET') {
      return json(res, 200, await people(decodeURIComponent(parts[2]), parts[3], url.searchParams.get('before')));
    }
    if (parts[0] === 'community' && parts[1] === 'share' && parts.length === 3 && parts[2] === 'check' && req.method === 'POST') {
      const { paths, category } = (await readJson(req)) ?? {};
      if (!Array.isArray(paths) || !paths.length || paths.length > 200 || paths.some((path) => typeof path !== 'string')) throw new HttpError(400, 'paths: the library files to share');
      const lib = await savedLibrary();
      return json(res, 200, await savedCall(() => shareables(lib, paths, typeof category === 'string' ? category : undefined)));
    }
    /* what the Community takes of a person now (community-share.mjs shareKinds) */
    if (parts[0] === 'community' && parts[1] === 'share' && parts.length === 3 && parts[2] === 'kinds' && req.method === 'GET') return json(res, 200, await shareKinds());
    if (parts[0] === 'community' && parts[1] === 'share' && parts.length === 2 && req.method === 'POST') {
      return json(res, 200, await startShare(await savedLibrary(), await readJson(req)));
    }
    if (parts[0] === 'community' && parts[1] === 'share' && parts.length === 3 && req.method === 'GET') {
      const job = shareJob(parts[2]);
      if (!job) throw new HttpError(404, 'no such share');
      return json(res, 200, job);
    }
    /* every share this Studio knows (the sidebar's card in each window): on its way, failed until put away, just done */
    if (parts[0] === 'community' && parts[1] === 'share' && parts.length === 2 && req.method === 'GET') return json(res, 200, { shares: shareJobs() });
    /* one that failed begun again as it was asked (only what the service lacks is sent); one that ended put away */
    if (parts[0] === 'community' && parts[1] === 'share' && parts.length === 4 && parts[3] === 'again' && req.method === 'POST') return json(res, 200, await shareAgain(parts[2]));
    /* one on its way stopped by the person, and what the service was told of it taken back */
    if (parts[0] === 'community' && parts[1] === 'share' && parts.length === 4 && parts[3] === 'cancel' && req.method === 'POST') return json(res, 200, cancelShare(parts[2]));
    if (parts[0] === 'community' && parts[1] === 'share' && parts.length === 3 && req.method === 'DELETE') return json(res, 200, putShareAway(parts[2]));
    if (parts[0] === 'community' && parts[1] === 'submissions' && parts.length === 2 && req.method === 'GET') {
      return json(res, 200, await mySubmissions());
    }
    /* taking back one of them (POST `submissions/<id>/withdraw`): in review, it is closed; listed, its removal is proposed */
    if (parts[0] === 'community' && parts[1] === 'submissions' && parts.length === 4 && parts[3] === 'withdraw' && req.method === 'POST') {
      return json(res, 200, await withdrawSubmission(parts[2]));
    }
    /* deleting for good the work one of them is of (DELETE `submissions/<id>`): every version, its likes, comments and saves */
    if (parts[0] === 'community' && parts[1] === 'submissions' && parts.length === 3 && req.method === 'DELETE') {
      const gone = await deleteWork(parts[2]);
      /* a skill or plugin: Discover read again now, without it, so the Community's lists here no longer offer it */
      if (gone.deleted.entries?.some((e) => e.startsWith('skill:'))) await readDiscover({ again: true }).catch(() => { /* offline: left out anyway */ });
      return json(res, 200, gone);
    }
    /* the other community indexes the person added (GET: { sources }; PUT { sources }): read after OpenFilm's own, the
       next time Discover is read (skill-catalog.mjs communitySources) */
    if (parts[0] === 'community' && parts[1] === 'sources' && parts.length === 2 && (req.method === 'GET' || req.method === 'PUT')) {
      if (req.method === 'PUT') {
        const sources = (await readJson(req))?.sources;
        if (!Array.isArray(sources)) throw new HttpError(400, 'sources: a list of index addresses');
        try { setCommunitySources(sources); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); }
      }
      return json(res, 200, { sources: communitySources() });
    }
    /* one of the person's own shared with the Community (POST { language, agreed, kind, title, about, from: { kind: 'upload' }
       or { kind: 'github', repo, path, ref? } }): its folder's files uploaded, or read from the repository; answers with a
       job, as a share of media does (community-share.mjs startCodeShare) */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'share' && req.method === 'POST') {
      const skill = await skillAt(decodeURIComponent(parts[1]));
      if (!skill || skill.source !== 'mine') throw new HttpError(404, 'Only one of your own is shared.');
      const asked = /** @type {Record<string, any>} */ ((await readJson(req)) ?? {});
      const from = asked.from?.kind === 'github' ? asked.from : { kind: 'folder', folder: skill.folder };
      return json(res, 200, await startCodeShare({ ...asked, name: skill.name, from }));
    }
    /* a skill, workbench or connector shared from a public GitHub repository, with none of it here (POST { language,
       agreed, kind, name, title, about, from: { kind: 'github', repo, path, ref? } }) */
    /* tutorials: those the Community lists (GET), one with its Markdown (GET …/:owner/:name), its cover (…/cover: 302);
       a picture for one being written kept here (PUT tutorial-pictures: any picture → { id }, GET …/:id its JPEG);
       one shared (POST: in the background, as media is: → { job }) */
    /* the account's picture in the Community: any picture (PUT, its bytes), made square and given; DELETE takes it away */
    if (parts[0] === 'community' && parts[1] === 'profile' && parts[2] === 'avatar' && parts.length === 3 && (req.method === 'PUT' || req.method === 'DELETE')) {
      if (req.method === 'DELETE') return json(res, 200, { profile: await removeAvatar() });
      const chunks = [];
      let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 40 << 20) throw new HttpError(413, 'A picture of at most 40 MB.'); chunks.push(chunk); }
      return json(res, 200, { profile: await setAvatar(Buffer.concat(chunks)) });
    }
    /* the person's works, by work: how each stands, its versions, its likes and comments (community-share.mjs myWorks) */
    if (parts[0] === 'community' && parts[1] === 'mine' && parts.length === 2 && req.method === 'GET') return json(res, 200, await myWorks());
    /* a work's words in every language, as its author edits them in 作品管理 */
    if (parts[0] === 'community' && parts[1] === 'works' && parts[2] === 'words' && parts.length === 3) {
      if (req.method === 'GET') return json(res, 200, { words: await workWords(String(url.searchParams.get('entry') ?? '')) });
      if (req.method === 'PUT') return json(res, 200, { words: await setWorkWords(await readJson(req)) });
    }
    if (parts[0] === 'community' && parts[1] === 'tutorials' && parts.length === 2 && req.method === 'GET') {
      /* each with its cover's look once kept (community-pictures.mjs) */
      const [tutorials, more] = await Promise.all([listTutorials(), listMore()]);
      return json(res, 200, { tutorials: await pictures.withTutorialPictures(tutorials, (owner, name) => tutorialCover(owner, name, communityTutorial)), ...(more ? { more: { posts: more.tutorials, head: more.head } } : {}) });
    }
    /* a listed film's poster and an article's cover as Studio keeps them (community-pictures.mjs): from this computer at
       once, fetched from OpenFilm's service and kept the first time; asked for by its version (`v`), kept for good. A
       poster not kept yet whose own address on the Community's media a list gave is sent there (the card fetches it
       from the CDN at once) while it is kept behind; `wait=1` (a card that could not have it there: not copied yet)
       waits for it here */
    if (parts[0] === 'community' && parts.length === 5 && ((parts[1] === 'films' && parts[4] === 'poster') || (parts[1] === 'tutorials' && parts[4] === 'cover')) && req.method === 'GET') {
      const owner = decodeURIComponent(parts[2]);
      const name = decodeURIComponent(parts[3]);
      if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(owner) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 40) throw new HttpError(400, 'Whose picture?');
      const v = (url.searchParams.get('v') ?? '').slice(0, 64);
      const posterKey = `film:${owner}.${name}@${v}`;
      if (parts[1] === 'films' && v && url.searchParams.get('wait') !== '1') {
        const got = await pictures.keptOrAt(posterKey, `${hostedAddress(owner, name)}/poster`, { versioned: true });
        /* This redirect is only for the first load. Let the next request reach Studio's checked thumbnail. */
        if (got && 'at' in got) { res.writeHead(302, { location: got.at, 'cache-control': 'no-store' }); res.end(); return; }
        if (!got) throw new HttpError(404, 'There is no picture to show.');
        res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': got.jpeg.length, 'cache-control': 'public, max-age=31536000, immutable' });
        return res.end(got.jpeg);
      }
      const jpeg = parts[1] === 'films'
        ? await pictures.picture(posterKey, `${hostedAddress(owner, name)}/poster`, { versioned: Boolean(v) })
        : await pictures.picture(tutorialPictureKey(owner, name, v), () => tutorialCover(owner, name, communityTutorial), { versioned: Boolean(v) });
      if (!jpeg) throw new HttpError(404, 'There is no picture to show.');
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': jpeg.length, 'cache-control': v ? 'public, max-age=31536000, immutable' : 'private, max-age=300' });
      return res.end(jpeg);
    }
    if (parts[0] === 'community' && parts[1] === 'tutorials' && (parts.length === 4 || (parts.length === 5 && parts[4] === 'cover')) && req.method === 'GET') {
      /* in the language asked for (`?lang=`) when its author wrote it in that one too */
      const lang = parts.length === 4 ? url.searchParams.get('lang') ?? undefined : undefined;
      const tutorial = await communityTutorial(decodeURIComponent(parts[2]), decodeURIComponent(parts[3]), { ...(lang ? { lang } : {}) });
      if (!tutorial) throw new HttpError(404, 'No such tutorial is listed in the Community.');
      if (parts.length === 5) { res.writeHead(302, { location: tutorial.cover, 'cache-control': 'private, max-age=600' }); res.end(); return; }
      return json(res, 200, { tutorial });
    }
    if (parts[0] === 'community' && parts[1] === 'tutorials' && parts.length === 2 && req.method === 'POST') return json(res, 200, await startTutorialShare(await readJson(req, 1 << 20)));
    /* one of the person's listed tutorials made a draft again, its pictures kept here: to share its next version */
    /* one of the person's listed articles made the article editor's draft again, its media kept here: its next version */
    if (parts[0] === 'community' && parts[1] === 'tutorials' && parts.length === 5 && parts[4] === 'article-again' && req.method === 'POST') {
      const draft = await articleAgain(decodeURIComponent(parts[2]), decodeURIComponent(parts[3]));
      if (!draft) throw new HttpError(404, 'No such article is listed in the Community.');
      return json(res, 200, { draft });
    }
    if (parts[0] === 'community' && parts[1] === 'tutorials' && parts.length === 5 && parts[4] === 'again' && req.method === 'POST') {
      const draft = await tutorialAgain(decodeURIComponent(parts[2]), decodeURIComponent(parts[3]));
      if (!draft) throw new HttpError(404, 'No such tutorial is listed in the Community.');
      return json(res, 200, { draft });
    }
    /* a post's or a comment's words put in another language (POST `translate` { lines, language } → { lines }): by the
       agent, model and thinking chosen in Settings › Services › Translate (else the chat's agent), as subtitles are;
       409 { code: 'no-translator' } when nothing can */
    if (parts[0] === 'community' && parts[1] === 'translate' && parts.length === 2 && req.method === 'POST') {
      const { lines, language } = /** @type {{ lines?: unknown, language?: unknown }} */ (await readJson(req, 1 << 20));
      if (!Array.isArray(lines) || !lines.length || lines.length > 300 || lines.some((l) => typeof l !== 'string') || lines.join('').length > 40_000) throw new HttpError(400, 'lines: up to 300 strings, 40,000 characters in all');
      if (typeof language !== 'string' || !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/.test(language)) throw new HttpError(400, 'language: a code such as zh-CN, de or fil');
      const translator = await subtitleTranslator(studioHome(), { askAgent });
      if (!translator) throw new HttpError(409, 'Choose an agent to translate with in Settings › Services.', { code: 'no-translator' });
      const controller = new AbortController();
      res.once('close', () => { if (!res.writableEnded) controller.abort(); });
      try {
        const got = await translator(/** @type {Parameters<NonNullable<typeof translator>>[0]} */ (/** @type {unknown} */ ({ src: 'community', language, lines, times: [], text: lines.join('\n'), words: [], dur: 0, signal: controller.signal, kind: 'text' })));
        return json(res, 200, { lines: got });
      } catch (e) {
        const err = /** @type {{ code?: unknown, status?: unknown, message?: unknown }} */ (e);
        if (err?.code === 'not-connected' || err?.status === 401) throw new HttpError(409, 'Choose an agent to translate with in Settings › Services.', { code: 'no-translator' });
        throw new HttpError(502, String(err?.message ?? e));
      }
    }
    /* a picture for a comment (community-share.mjs keepCommentPicture): made a JPEG, given to the Community → { picture } */
    if (parts[0] === 'community' && parts[1] === 'comment-pictures' && parts.length === 2 && req.method === 'PUT') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 40 << 20) throw new HttpError(413, 'A picture of at most 40 MB.'); chunks.push(chunk); }
      return json(res, 200, { picture: await keepCommentPicture(Buffer.concat(chunks)) });
    }
    if (parts[0] === 'community' && parts[1] === 'tutorial-pictures' && parts.length === 2 && req.method === 'PUT') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 40 << 20) throw new HttpError(413, 'A picture of at most 40 MB.'); chunks.push(chunk); }
      return json(res, 200, await keepTutorialPicture(Buffer.concat(chunks)));
    }
    /* a clip or a sound for an article being written, kept as it is (PUT, its bytes; x-file-name its name) → { id, ext };
       GET …/<id>.<ext> it, a range at a time; a picture on the web for one brought in (POST …/from { url }) → { id } */
    if (parts[0] === 'community' && parts[1] === 'tutorial-media' && parts.length === 2 && req.method === 'PUT') {
      return json(res, 200, await keepTutorialMedia(req, { name: decodeURIComponent(String(req.headers['x-file-name'] ?? '')), type: String(req.headers['content-type'] ?? '') }));
    }
    if (parts[0] === 'community' && parts[1] === 'tutorial-media' && parts.length === 3 && req.method === 'GET') {
      return sendMedia(req, res, tutorialMediaFile(parts[2]), { keep: true });
    }
    if (parts[0] === 'community' && parts[1] === 'tutorial-pictures' && parts[2] === 'from' && parts.length === 3 && req.method === 'POST') {
      return json(res, 200, await keepTutorialPictureFrom((await readJson(req))?.url));
    }
    if (parts[0] === 'community' && parts[1] === 'tutorial-pictures' && parts.length === 3 && req.method === 'GET') {
      const file = tutorialPictureFile(parts[2]);
      if (!file || !existsSync(file)) throw new HttpError(404, 'No such picture is kept.');
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' });
      createReadStream(file).pipe(res);
      return;
    }
    if (parts[0] === 'community' && parts[1] === 'code' && parts.length === 2 && req.method === 'POST') {
      const asked = /** @type {Record<string, any>} */ ((await readJson(req)) ?? {});
      if (asked.from?.kind !== 'github') throw new HttpError(400, 'from: a repository on GitHub');
      return json(res, 200, await startCodeShare(asked));
    }
    /* one of the person's own, read as the Community's checks will (POST: src/publish-cli.mjs publishCheck) */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'publish' && req.method === 'POST') {
      const skill = await skillAt(decodeURIComponent(parts[1]));
      if (!skill || skill.source !== 'mine') throw new HttpError(404, 'Only one of your own is published.');
      const check = publishCheck(skill.folder);
      if (!check) throw new HttpError(404, 'no such skill');
      return json(res, 200, check);
    }
    /* a skill as a person reviews it before letting it in: its SKILL.md whole and its files (GET ?project=) */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'text' && req.method === 'GET') {
      /* Discover's not installed as well: read before it is got (its page's instructions) */
      const skill = await skillAt(decodeURIComponent(parts[1]), { core: true });
      if (!skill) throw new HttpError(404, 'no such skill');
      let text = '';
      /* the SKILL.md an agent is taught it by: a skill's own, a plugin's of its own name or its first (none: a plugin
         with no skill, whose files say it all) */
      if (/SKILL\.md$/.test(skill.file)) { try { text = readFileSync(skill.file, 'utf8').slice(0, 400_000); } catch { /* none */ } }
      return json(res, 200, { text, ...skillFiles(skill.folder) });
    }
    /* a project's own skill allowed in that project, as its files are now, or no longer (PUT ?project= { on }):
       src/skills.mjs allowProjectSkill */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'allow' && req.method === 'PUT') {
      const on = (await readJson(req))?.on;
      if (typeof on !== 'boolean') throw new HttpError(400, 'on: true or false');
      const id = url.searchParams.get('project');
      const project = id ? (await listProjects()).find((p) => p.id === id && !p.missing) ?? null : null;
      if (!project) throw new HttpError(404, 'no such project');
      const skill = listSkills({ project: project.path }).find((k) => k.uid === decodeURIComponent(parts[1]));
      if (!skill || skill.source !== 'project') throw new HttpError(404, 'no skill of this project by that name');
      allowProjectSkill(skill, project.path, on);
      if (!on) pluginHost.stop(skill.uid);
      return json(res, 200, { on });
    }
    /* a project's own skill made the person's, there in every project (POST ?project= { replace }): its folder moved to
       their skills folder (src/skills.mjs moveToMine) → { uid }, the uid it has now; one of theirs it would replace is
       said first (409, `code` replaces), and goes to the trash only with `replace` */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'mine' && req.method === 'POST') {
      const replace = (await readJson(req))?.replace === true;
      const id = url.searchParams.get('project');
      const project = id ? (await listProjects()).find((p) => p.id === id && !p.missing) ?? null : null;
      if (!project) throw new HttpError(404, 'no such project');
      const skill = listSkills({ project: project.path }).find((k) => k.uid === decodeURIComponent(parts[1]));
      if (!skill || skill.source !== 'project') throw new HttpError(404, 'no skill of this project by that name');
      let moved;
      try { moved = await moveToMine(skill, project.path, { replace }); } catch (e) {
        const said = /** @type {any} */ (e);
        if (said?.code === 'replaces') throw new HttpError(409, said.message, { code: 'replaces', uid: said.uid });
        throw new HttpError(500, e instanceof Error ? e.message : String(e));
      }
      /* its program, run as the project's, stops: as the person's it runs once they let it */
      pluginHost.stop(skill.uid);
      return json(res, 200, { uid: moved.uid });
    }
    /* a skill turned on or off, by uid, for every project (PUT { on }) */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'on' && req.method === 'PUT') {
      const on = (await readJson(req))?.on;
      if (typeof on !== 'boolean') throw new HttpError(400, 'on: true or false');
      const skill = await skillAt(decodeURIComponent(parts[1]), { core: true });
      if (!skill) throw new HttpError(404, 'no such skill');
      /* one of OpenFilm's own has no switch of its own: it is on while its plugin is (src/plugins.mjs), so turning it
         turns the plugin; one that goes with no plugin (`film`, `media`) is given while a plugin on requires it */
      const core = coreSkills().some((k) => k.uid === skill.uid);
      const plugin = core ? pluginOfSkill(skill.name) : undefined;
      if (core && !plugin) throw new HttpError(409, 'This skill is given while a plugin that needs it is on: it has no switch of its own.');
      if (plugin) {
        try { setPluginOn(plugin, on); pluginsTurned(plugin); } catch (e) { throw new HttpError(409, /** @type {Error} */ (e).message); }
      } else {
        setSkillOn(skill.uid, on);
        if (!on) { pluginHost.stop(skill.uid); onPluginDisabled?.(skill.uid); }
      }
      return json(res, 200, { on, ...(plugin ? { plugin } : {}) });
    }
    /* Only the person's own skill can be changed; a project override must not edit a hidden personal skill. */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'cover' && (req.method === 'PUT' || req.method === 'DELETE')) {
      const skill = await skillAt(decodeURIComponent(parts[1]), { core: true });
      if (!skill) throw new HttpError(404, 'no such skill');
      if (skill.source !== 'mine') throw new HttpError(403, 'Only your own skills can have their cover changed.');
      const cover = req.method === 'DELETE' ? null : (await readJson(req, 7 << 20))?.cover;
      try {
        const updated = setSkillCover(skill.uid, cover);
        return json(res, 200, { cover: updated?.cover ? `/api/skills/${encodeURIComponent(skill.uid)}/cover?v=${encodeURIComponent(updated.cover)}` : null });
      } catch (e) { throw new HttpError(400, e instanceof Error ? e.message : String(e)); }
    }
    /* a skill's cover picture or preview video (its openfilm.json's `cover`, `preview`), its app icon, or the recording of
       it at work its page shows and that recording's first picture (`showcase.video`) */
    if (parts[0] === 'skills' && parts.length === 3 && ['cover', 'preview', 'icon', 'video', 'poster'].includes(parts[2] ?? '') && req.method === 'GET') {
      const skill = await skillAt(decodeURIComponent(parts[1]), { core: true });
      const file = parts[2] === 'video' ? skill?.showcase?.video?.src : parts[2] === 'poster' ? skill?.showcase?.video?.poster
        : skill?.[parts[2] === 'icon' ? 'appIcon' : /** @type {'cover' | 'preview'} */ (parts[2])];
      return sendMedia(req, res, skill && file ? join(skill.folder, file) : null, { keep: true });
    }
    /* a skill's long description, its README.md at the top of its folder (any case), read on its page after what it
       does: as an example's (readmeIn), in `lang` when it was written in it too; its pictures and recordings below */
    if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'readme' && req.method === 'GET') {
      const skill = await skillAt(decodeURIComponent(parts[1]), { core: true });
      if (!skill) throw new HttpError(404, 'no such skill');
      return json(res, 200, await readmeIn(skill.folder, url.searchParams.get('lang')));
    }
    /* a picture, recording or sound its README shows, by its path in the skill's folder: nothing else of the folder */
    if (parts[0] === 'skills' && parts[2] === 'files' && parts.length > 3 && req.method === 'GET') {
      const skill = await skillAt(decodeURIComponent(parts[1]), { core: true });
      /* an SVG is a picture here, never a page that runs anything, wherever it is opened (GitHub serves a README's so) */
      if (/\.svg$/i.test(parts.at(-1) ?? '')) res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
      return sendMedia(req, res, skill ? mediaInFolder(skill.folder, parts.slice(3).map(decodeURIComponent).join('/')) : null, { keep: true });
    }

    if (parts[0] !== 'projects') throw new HttpError(404, 'no such API');
    if (parts.length === 1) {
      /* the list the person sees; `?all=1`, every project Studio knows, those taken off the list too: the desktop app's
         tabs, its sidebar's conversations and its agents still work in them */
      if (req.method === 'GET') {
        const readDesign = await projectCoverReader();
        const listed = await listProjects({ listedOnly: url.searchParams.get('all') !== '1' });
        const projects = await Promise.all(listed.map(async (p) => {
          const cover = p.missing ? null : await readDesign(p.path).catch(() => null);
          return { ...p, ...(cover ? { coverVersion: cover.version } : {}), ...(agentIn(p.path) ? { working: true } : {}) };
        }));
        return json(res, 200, { projects });
      }
      /* `create` false: only a folder holding a film opens (the editor asks before starting one in a folder) */
      if (req.method === 'POST') {
        const body = /** @type {{ path?: string, name?: string, create?: boolean, subtitleStyle?: unknown }} */ (await readJson(req));
        if (body.path) return json(res, 200, { project: await openProject(body.path, { create: body.create !== false }) });
        /* the person's files it begins with, and a template of the library (begin.mjs): `files` answers where they landed */
        const ready = await beginning(body);
        const project = await createProject(body.name);
        const { files, begun } = await beginIn(project.path, ready);
        /* what the page asked it with is the plugins' to take (plugin-hooks.mjs `created`: the film's subtitle look, the
           film a template makes, `made`: what an agent is told of that) */
        const made = (await tellPlugins('created', [project.path, { ...body, ...(begun ? { begun } : {}) }])).flatMap((said) => said.made ?? []);
        return json(res, 200, { project, ...(files.length ? { files } : {}), ...(made.length ? { made } : {}) });
      }
    }
    /* a film from GitHub (fetch-repo.mjs): POST { url } `projects/fetch` starts it → { job }; GET `projects/fetch/:id`
       says how it goes (`project` once it is opened); DELETE stops it */
    if (parts[1] === 'fetch') {
      if (parts.length === 2 && req.method === 'POST') {
        const { url, videoOnly } = /** @type {{ url?: string, videoOnly?: boolean }} */ (await readJson(req));
        return json(res, 200, { job: fetches.start(url, videoOnly === true) });
      }
      if (parts.length === 3 && req.method === 'GET') return json(res, 200, { job: fetches.get(parts[2]) });
      if (parts.length === 3 && req.method === 'DELETE') { fetches.cancel(parts[2]); return json(res, 200, {}); }
    }
    /* the Projects list's folders (projects.mjs): GET / POST { name, parentId? } `projects/folders`, PATCH { name } /
       DELETE `projects/folders/:id` (with the folders inside it; answers the ids of the projects that were in them), PUT { folderId }
       `projects/:id/folder` (null: no folder) */
    if (parts[1] === 'folders' && parts.length <= 3) {
      if (parts.length === 2 && req.method === 'GET') return json(res, 200, { folders: await listFolders() });
      if (parts.length === 2 && req.method === 'POST') {
        const { name, parentId } = /** @type {{ name?: string, parentId?: string | null }} */ (await readJson(req));
        return json(res, 200, { folder: await createFolder(name, parentId) });
      }
      if (parts.length === 3 && req.method === 'PATCH') {
        const body = /** @type {{ name?: string, parentId?: string | null }} */ (await readJson(req));
        /* { parentId }: moved into another folder (null: the top level); else { name }: renamed */
        if (Object.hasOwn(body ?? {}, 'parentId')) return json(res, 200, { folder: await moveFolder(parts[2], body.parentId || null) });
        return json(res, 200, { folder: await renameFolder(parts[2], body.name) });
      }
      if (parts.length === 3 && req.method === 'DELETE') return json(res, 200, { projects: await deleteFolder(parts[2]) });
    }
    if (parts.length === 3 && parts[2] === 'folder' && req.method === 'PUT') {
      const { folderId = null } = /** @type {{ folderId?: string | null }} */ (await readJson(req));
      return json(res, 200, { project: await moveProjectToFolder(parts[1], folderId || null) });
    }
    /* a project whose folder was moved: the folder it is in now (projects.mjs locateProject) */
    if (parts.length === 3 && parts[2] === 'locate' && req.method === 'POST') {
      const { path: folder } = /** @type {{ path?: string }} */ (await readJson(req));
      if (typeof folder !== 'string' || !isAbsolute(folder)) throw new HttpError(400, 'the folder\'s full path, please');
      return json(res, 200, { project: await locateProject(parts[1], folder) });
    }
    if (parts.length === 3 && parts[2] === 'duplicate' && req.method === 'POST') {
      const { name } = /** @type {{ name?: string }} */ (await readJson(req));
      const project = await duplicateProject(parts[1], name);
      await tellPlugins('created', [project.path, {}]);
      return json(res, 200, { project });
    }
    if (parts.length === 3 && parts[2] === 'listing' && req.method === 'DELETE') {
      await unlistProject(parts[1]);
      return json(res, 200, {});
    }
    const project = await projectById(parts[1]);
    const rest = parts.slice(2).join('/');
    /** A reference, or when media came in, changes .openfilm metadata, which the project file watcher skips. @template T @param {() => Promise<T>} work */
    const notifyReferences = async (work) => {
      const before = mediaReferences(project.path), noted = addedRecord(project.path);
      try { return await work(); }
      finally { if (before !== mediaReferences(project.path) || noted !== addedRecord(project.path)) watchers.emit(project.path, { type: 'files' }); }
    };
    /* Never enter or write into a project removed outside Studio, even if cache writers left its folder behind. A
       project need not have a film (src/project-folder.mjs): film.html missing (none yet, being written again, or lost)
       is no reason to refuse. Its page says so, and the edit writes the film when it starts it (the film library's page side, use-film:
       one gone while the page was open is waited for, its version history there to bring it back from) */
    const requireProject = () => {
      if (projectMissing(project.path) === 'folder') throw new HttpError(410, 'This project’s folder is not there any more: it was moved, renamed or deleted.', { code: 'missing' });
    };
    if (!(!rest && req.method === 'DELETE')) requireProject();
    /* words written by the person's own agent, for a canvas's note or a prompt (agent-write.mjs) */
    if (await agentWriteRoute(req, res, rest, askAgent, project.path)) return;
    /* a clip trimmed, its sound or its shots taken out, cropped: on this computer (clip-tools.mjs) */
    if (await clipToolsRoute(req, res, project.path, rest)) return;
    // A preset command must see the same merged files as the viewer before reporting success.
    if (await colorProvenanceRoute(req, res, project.path, rest)) return;
    if (!rest) {
      /* `folder`: the project's files on the film's origin, where the preview loads them */
      if (req.method === 'GET') {
        if (chosenFolder('savedFolder')) await notifyReferences(() => repairLibraryReferences(project.path));
        const folder = pages.folderUrl(project);
        /* what its plugins add as it opens (plugin-hooks.mjs): the film library's film as it reads now */
        const added = await openedByPlugins(project.path, { folder });
        requireProject();
        return json(res, 200, { project, folder, ...added });
      }
      if (req.method === 'PATCH') {
        const { name } = /** @type {{ name?: string }} */ (await readJson(req));
        /* Timelines, covers and compound clips are registered under separate ids. A rename moves them
           with the parent, so check them all before releasing any idle sessions or moving the folder. */
        /** @type {{ id: string, path: string }[]} */
        const moving = [];
        let restore = () => {};
        const renamed = await renameProject(project.id, String(name ?? ''), {
          release: async (path, parts) => {
            moving.push({ id: project.id, path }, ...parts);
            for (const item of moving) {
              if (agentIn(item.path)) throw new HttpError(409, 'An agent is running in this project: stop it first, then rename the project.', { code: 'agent-running' });
              const busy = await busyInPlugins(item.id);
              if (busy) throw new HttpError(409, `${busy.error} in this project: wait for it to finish or stop it first, then rename the project.`, { code: busy.code });
            }
            await Promise.all(moving.map(item => release?.(item.path)));
            if (process.platform === 'win32') restore = watchers.pause(parts.map(item => item.path));
          },
        }).catch(error => { restore(); throw error; });
        const watched = new Set(watchers.roots());
        const moved = moving.map(({ id, path: from }) => ({ id, from, path: join(renamed.path, relative(moving[0].path, from)) }));
        /* Rebind all open pages before waiting on a plugin. */
        for (const item of moved) {
          watchers.move(item.from, item.path);
          pages.moved(item);
        }
        for (const { id, from, path } of moved) {
          /* the folder renamed took what is in it along: `from` is told once */
          await tellPlugins('moved', id === renamed.id ? [id, path, from] : [id, path]);
          if (!watched.has(from)) continue;
          const snapshot = id === renamed.id ? { project: renamed } : await projectSnapshot(id);
          watchers.emit(path, { type: 'project', ...snapshot });
          /* Reload changes waiting to settle when the old watcher closed. */
          for (const f of follows) watchers.emit(path, /** @type {import('./watch.mjs').FolderEvent} */ ({ type: 'followed', file: f.file, rev: '' }));
          watchers.emit(path, { type: 'files' });
          watchers.emit(path, { type: 'history' });
        }
        return json(res, 200, { project: renamed });
      }
      /* the project is deleted: its folder goes to the Trash (pages showing it go back to the list) */
      if (req.method === 'DELETE') {
        /* its files are being written, and its chat is mid-turn: stopped first, by the person */
        if (agentIn(project.path)) throw new HttpError(409, 'An agent is running in this project: stop it first, then delete the project.', { code: 'agent-running' });
        /* the app's agent between turns works in the folder, as for a rename */
        await deleteProject(project.id, { release });
        /* every page showing it leaves it (with tabs, its tab closes) */
        watchers.emit(project.path, { type: 'gone' });
        return json(res, 200, {});
      }
    }
    /* an editor page shows it: the person opened it, so it is the one `openfilm open` alone comes back to */
    if (rest === 'opened' && req.method === 'POST') {
      mediaIndex.soon(project.path);
      tidySoon(project.path);
      return json(res, 200, { project: await markOpened(project.id) });
    }
    /* the fonts its pages declare with @font-face, and with `page` (a project path) the families that page can draw with
       and names (project-fonts.mjs): the font menu's "In this project" */
    if (rest === 'fonts' && req.method === 'GET') {
      const page = url.searchParams.get('page');
      return json(res, 200, await projectFonts(project.path, page ? resolveIn('', page) : null));
    }
    /* a font file the person adds for the lines of words (`?name=` its file's name, the body the file): put in the text
       component's folder in the project (brought in first when it is not there), declared in its fonts/own.css, which
       its page loads; so it goes with the project. → { family, path } */
    if (rest === 'fonts' && req.method === 'POST') {
      const name = basename(url.searchParams.get('name') ?? '');
      if (!isFontFile(name)) throw new HttpError(400, 'a font file, please (.ttf, .otf, .woff or .woff2)');
      const taken = /** @type {{ path?: string, clip?: { src: string } }} */ (await takeSaved(project.path, `${BUILT_IN}/${TEXT_COMPONENT}`));
      const folder = dirname(taken.clip?.src ?? taken.path ?? '');
      const { path } = await importFile(project.path, `${folder}/fonts/${name}`, req);
      const family = await addTextFont(project.path, `${folder}/${TEXT_OWN_FONTS}`, path);
      return json(res, 200, { family, path });
    }
    /* ── version history (history.mjs) ──
         GET    history[?limit=n]                → { status, versions, more, autoFailed? }: the version checked out and the
                                                   changes against it, and the versions, newest first, with their parents;
                                                   why none is saved on its own at the moment, when that is so (a code)
         GET    history/versions/:commit         → { files, summary }: what that version changed
         GET    history/size                     → { bytes, deleted, keepDays, until }: the room the versions take, what the
                                                   deleted ones hold of it, and until when each can be recovered
         GET    history/versions/:commit/preview → { folder, doc, missing }: a read-only copy on the projects' origin
         POST   history/save      { message? }   commit the changes as a version → { commit, unkept? }: the large files on
                                                   another disk it knows but holds no copy of
         POST   history/name      { commit, name }   a version's name, given or changed ('': none)
         POST   history/delete    { commits } | recover { commits }   versions out of the list, or back in it
         POST   history/empty                    the deleted ones gone for good → { versions, bytes }
         POST   history/discard   { discard? }   the folder as the version checked out holds it, what it held kept as a
                                                   version first → { missing, failed, kept, before }
         POST   history/checkout  { commit, discard? }   the folder as a version holds it, the same way; `discard`: also
                                                   when what it holds cannot be kept as a version (it goes to the trash)
         POST   history/files     { commit, paths, exact? }   those files alone, as that version has them (one it deleted:
                                                   as before it); `exact`: one it does not have goes
         POST   history/lost      { commit }     a file a plugin needs lost: only what may be put back alone, as that version has it
         POST   history/copy      { commit, name } a new project holding that version → { project, missing }
         GET    history/turns                    an agent's turns kept (history-turns.mjs) → { turns: [{ turn, at, undone }] }
         POST   history/turns/<turn> { agent?, session?, files }   a settled turn's changed files kept → { files }
         POST   history/turns/<turn>/undo        what it changed taken back, what changed since kept
                                                 → { ok, restored, missed, kept } | 404/409 { code: 'gone' }
         POST   history/turns/<turn>/start { session? } | end   a turn begins (in a conversation), or ends with nothing kept: Studio's journal of who
                                                 wrote what meanwhile (turn-journal.mjs), its pages told each write of a
                                                 turn's ({ type: 'writes', writes: [{ path, turns }] })
         POST   history/turns/<turn>/touch { paths, call?, ends?, at? }   the files its agent's tool call changes ('*': a
                                                 command), told as the call begins and as it ends, when the agent said it
       Every change tells the project's pages ({ type: 'history' }; `moved`: the folder's files changed, so Studio's
       state of the film is read again). While one runs, they hear how far it is ({ type: 'history-progress', op,
       phase, done, total }). */
    if (parts[2] === 'history') {
      const history = parts.slice(3);
      /** @param {string} op */
      const onProgress = (op) => (/** @type {{ phase: string, done: number, total: number }} */ p) => watchers.emit(project.path, { type: 'history-progress', op, ...p });
      if (!history.length && req.method === 'GET') {
        const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 1000);
        const [state, { versions, more, deletedCount }] = await Promise.all([historyStatus(project.path, { onProgress: onProgress('load') }), log(project.path, { limit, deleted: url.searchParams.get('deleted') === '1', includeDeletedCount: true })]);
        const failing = autoVersions.failing(project.path);
        return json(res, 200, { status: state, versions, more, deletedCount, ...(failing ? { autoFailed: errorCode(failing) } : {}) });
      }
      if (history[0] === 'versions' && history.length === 2 && req.method === 'GET') return json(res, 200, await versionChanges(project.path, history[1]));
      if (history[0] === 'size' && history.length === 1 && req.method === 'GET') return json(res, 200, await historySize(project.path));
      if (history[0] === 'versions' && history.length === 3 && history[2] === 'preview' && req.method === 'GET') {
        const snapshot = await historyPreviews.get(project.path, history[1]);
        /* what the plugins show of it (plugin-hooks.mjs history `preview`: the film's doc) */
        const shown = {};
        for (const hooks of await historyHooks()) if (hooks.preview) Object.assign(shown, await hooks.preview(snapshot.path));
        return json(res, 200, {
          folder: pages.folderUrl({ id: `${project.id}/history/${history[1]}`, path: snapshot.path }),
          ...shown, missing: snapshot.missing,
        });
      }
      if (history[0] === 'save' && req.method === 'POST') {
        const { message } = /** @type {{ message?: string }} */ (await readJson(req));
        /* what the plugins have of the folder not settled yet is settled first (plugin-hooks.mjs `settle`), so the version has it */
        for (const hooks of await historyHooks()) await hooks.settle?.(project.path);
        /** @type {string[]} */
        const unkept = [];
        const sha = await saveVersion(project.path, { message: String(message ?? ''), unkept: (path) => unkept.push(path), onProgress: onProgress('save') });
        historyChanged(project.path);
        tidySoon(project.path);
        return json(res, 200, { commit: sha, ...(unkept.length ? { unkept } : {}) });
      }
      if (history[0] === 'name' && history.length === 1 && req.method === 'POST') {
        const { commit: target, name } = /** @type {{ commit?: string, name?: unknown }} */ (await readJson(req));
        const done = await nameVersion(project.path, String(target ?? ''), name);
        historyChanged(project.path);
        return json(res, 200, done);
      }
      if (history[0] === 'empty' && history.length === 1 && req.method === 'POST') {
        const done = await emptyDeleted(project.path);
        historyChanged(project.path);
        return json(res, 200, done);
      }
      if ((history[0] === 'delete' || history[0] === 'recover') && history.length === 1 && req.method === 'POST') {
        const { commits } = /** @type {{ commits?: unknown }} */ (await readJson(req));
        const done = history[0] === 'delete' ? await deleteVersions(project.path, commits) : await recoverVersions(project.path, commits);
        if (history[0] === 'delete') await historyPreviews.invalidate(project.path, done.commits);
        historyChanged(project.path);
        return json(res, 200, done);
      }
      /* the folder's files put back as a version had them. A write of an agent's not merged with the person's edits yet is
         merged first (plugin-hooks.mjs `settle`), so what is kept of the folder before has them; what the plugins kept of
         those files is let go (`replaced`) as the first of them is touched, so an action that is refused leaves it, and
         the pages are told that files moved only when some did.
         → `missing`: media that version names that is nowhere any more; `failed`: files that could not be written or
         taken away (open in another program); `kept`: those the trash would not take, left where they are; `before`: the
         version that holds what was there */
      const putBack = async (/** @type {string[] | null} */ paths, /** @type {(replacing: () => void) => Promise<object>} */ run) => {
        const told = await historyHooks();
        for (const hooks of told) await Promise.resolve(hooks.settle?.(project.path)).catch(() => {});
        let moved = false;
        try {
          const done = await run(() => { moved = true; for (const hooks of told) hooks.replaced?.(project.path, paths); });
          return json(res, 200, { ...done, ...(await openedByPlugins(project.path, { folder: pages.folderUrl(project) })) });
        } finally { historyChanged(project.path, { moved }); }
      };
      if (history[0] === 'discard' && req.method === 'POST') {
        const { discard } = /** @type {{ discard?: boolean }} */ (await readJson(req).catch(() => ({})) ?? {});
        return putBack(null, (replacing) => discardChanges(project.path, { discard: discard === true, replacing, onProgress: onProgress('discard') }));
      }
      if (history[0] === 'checkout' && req.method === 'POST') {
        const { commit: target, discard } = /** @type {{ commit?: string, discard?: boolean }} */ (await readJson(req));
        return putBack(null, (replacing) => checkoutVersion(project.path, String(target ?? ''), { discard: discard === true, replacing, onProgress: onProgress('checkout') }));
      }
      if (history[0] === 'files' && history.length === 1 && req.method === 'POST') {
        const { commit: target, paths, exact } = /** @type {{ commit?: string, paths?: unknown, exact?: boolean }} */ (await readJson(req));
        const wanted = Array.isArray(paths) ? paths.filter((path) => typeof path === 'string') : [];
        return putBack(wanted, (replacing) => restoreFiles(project.path, String(target ?? ''), wanted, { exact: exact === true, replacing, onProgress: onProgress('restore') }));
      }
      if (history[0] === 'lost' && history.length === 1 && req.method === 'POST') {
        const { commit: target } = /** @type {{ commit?: string }} */ (await readJson(req));
        return putBack(null, (replacing) => restoreLost(project.path, String(target ?? ''), { replacing, onProgress: onProgress('restore') }));
      }
      /* an agent's turns (history-turns.mjs): kept by the app as each settles, listed (its chat offers Undo on those), undone */
      if (history[0] === 'turns' && history.length === 1 && req.method === 'GET') return json(res, 200, { turns: await turnsKept(project.path) });
      if (history[0] === 'turns' && history.length === 2 && req.method === 'POST') {
        const { agent, session, files } = /** @type {{ agent?: string, session?: string, files?: import('./history-turns.mjs').TurnFile[] }} */ (await readJson(req, 4 << 20));
        /* what others wrote meanwhile taken out of its files (turn-journal.mjs): the record is the turn's own */
        const turn = history[1];
        try {
          return json(res, 200, await keepTurn(project.path, turn, { agent, session, files: files ?? [], own: (path) => turnJournal.own(project.path, turn, path) }));
        } finally { turnJournal.end(project.path, turn); }
      }
      /* a turn begins (after the app read the folder as it found it), its agent's tools name the files they change, it
         ends with nothing to keep: who wrote what meanwhile (turn-journal.mjs) */
      if (history[0] === 'turns' && history.length === 3 && /^[\w:-]{1,120}$/.test(history[1]) && req.method === 'POST' && ['start', 'touch', 'end'].includes(history[2])) {
        if (history[2] === 'start') {
          const { session } = /** @type {{ session?: unknown }} */ (await readJson(req).catch(() => ({})) ?? {});
          await turnJournal.start(project.path, history[1], typeof session === 'string' && /^[\w:.-]{1,120}$/.test(session) ? session : undefined);
        }
        else if (history[2] === 'end') turnJournal.end(project.path, history[1]);
        else {
          const { paths, call, ends, at } = /** @type {{ paths?: unknown, call?: unknown, ends?: unknown, at?: unknown }} */ (await readJson(req));
          turnJournal.touch(project.path, history[1], Array.isArray(paths) ? paths.filter((x) => typeof x === 'string').slice(0, 200) : [], {
            ...(typeof call === 'string' && call.length <= 200 ? { call, ends: ends === true } : {}),
            ...(typeof at === 'number' ? { at } : {}),
          });
        }
        return json(res, 200, { ok: true });
      }
      if (history[0] === 'turns' && history.length === 3 && history[2] === 'undo' && req.method === 'POST') {
        /* an agent's write merged with the person's edits first, as above; files about to be put back: the plugins that keep
           something of them let it go (plugin-hooks.mjs `replaced`) */
        const told = await historyHooks();
        for (const hooks of told) await Promise.resolve(hooks.settle?.(project.path)).catch(() => {});
        const done = await undoTurn(project.path, history[1], { replacing: (paths) => { for (const hooks of told) hooks.replaced?.(project.path, paths); } });
        /* plugins' state put back (a canvas's boards) is outside the folder's watch: the workbenches that show it read it again */
        if (done.state.length) watchers.emit(project.path, { type: 'restored', paths: done.state });
        return json(res, 200, { ok: true, ...done });
      }
      if (history[0] === 'copy' && req.method === 'POST') {
        const { commit: target, name } = /** @type {{ commit?: string, name?: string }} */ (await readJson(req));
        const left = { missing: /** @type {string[]} */ ([]), failed: /** @type {{ path: string }[]} */ ([]) };
        const copy = await createProject(String(name ?? '').trim() || `${project.name} copy`, async (folder) => {
          Object.assign(left, await copyVersion(project.path, String(target ?? ''), folder, { onProgress: onProgress('copy') }));
        });
        await tellPlugins('created', [copy.path, {}]);
        return json(res, 200, { project: copy, ...left });
      }
      throw new HttpError(404, 'no such history action');
    }
    /* the chat's next message: the note for its agent (`agent`: app:<conversation>), as `GET /api/kept` gives one */
    if (rest === 'kept' && req.method === 'GET') {
      return json(res, 200, await noteFor(project.path, (url.searchParams.get('agent') || 'app:unknown').slice(0, 200)) ?? { line: null });
    }
    /* a video's sound, made a file of its own beside it (files.mjs extractAudio) */
    if (rest === 'files/audio' && req.method === 'POST') {
      const { path: from } = /** @type {{ path?: string }} */ (await readJson(req));
      return json(res, 200, { path: await extractAudio(project.path, String(from ?? '')) });
    }
    /* files or folders of this computer copied in (cloned where the disk can) or linked (files.mjs bringIn): the paths
       given (the desktop app knows a dropped file's), else the person's pick in the system's dialog. { landed } */
    if (rest === 'files/bring' && req.method === 'POST') {
      const { into, mode, paths, folder, title } = /** @type {{ into?: unknown, mode?: unknown, paths?: unknown, folder?: unknown, title?: unknown }} */ (await readJson(req));
      /* `auto`: as it takes least room (files.mjs bringIn); `linked`: what was left where it is kept for that */
      const how = mode === 'link' ? 'link' : mode === 'auto' ? 'auto' : 'copy';
      /** @type {string[]} */
      const linked = [];
      const ask = { title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Choose', at: null };
      const picked = Array.isArray(paths) ? paths.map(String)
        : await (folder === true ? pickFolder(ask).then((p) => (p ? [p] : [])) : pickFiles(ask)).catch((e) => { throw new HttpError(501, String(e?.message ?? e)); });
      return json(res, 200, { landed: await notifyReferences(() => bringIn(project.path, String(into ?? 'assets'), picked, how, { onLinked: (rel) => linked.push(rel) })), linked });
    }
    /* a link pointed somewhere else (files.mjs relink): the path given, else the person's pick. { path } (null: cancelled) */
    if (rest === 'files/relink' && req.method === 'POST') {
      const { path: rel, to, folder, title } = /** @type {{ path?: unknown, to?: unknown, folder?: unknown, title?: unknown }} */ (await readJson(req));
      const ask = { title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Choose', at: null };
      const where = typeof to === 'string' ? to
        : await (folder === true ? pickFolder(ask) : pickFiles(ask).then((p) => p[0] ?? null)).catch((e) => { throw new HttpError(501, String(e?.message ?? e)); });
      return json(res, 200, { path: where ? await notifyReferences(() => relink(project.path, String(rel ?? ''), where)) : null });
    }
    if (rest === 'proxies/playing' && req.method === 'POST') {
      const { viewer, playing } = /** @type {{ viewer?: unknown, playing?: unknown }} */ (await readJson(req));
      if (typeof viewer !== 'string' || !viewer || viewer.length > 64 || typeof playing !== 'boolean') throw new HttpError(400, 'viewer and playing required');
      previewPlaying(project.id + '/' + viewer, playing);
      return json(res, 200, {});
    }
    /* A full answer by default. Studio asks to follow a scan in batches so it can start playing while the rest
       of the folder is being checked. Polling a scan never walks the project or reopens its videos. */
    if (rest === 'proxies' && req.method === 'POST') {
      const { proxies } = readPrefs();
      const { undecoded, follow, focus } = /** @type {{ undecoded?: unknown, follow?: unknown, focus?: unknown }} */ (await readJson(req));
      const told = Array.isArray(undecoded) ? undecoded.filter((rel) => typeof rel === 'string') : [];
      const token = typeof follow === 'string' ? follow : '';
      const scan = proxyScans.get(token);
      if (scan && scan.root === project.path && scan.on === proxies.on && scan.height === proxies.height) {
        return json(res, 200, { ...proxies, follow: token, ...await scan.next(told, true, focus) });
      }
      /* Most used first, in timeline order for ties, then the rest of the bin. A long video gets a proxy of
         just the stretches played (null for all). */
      const uses = new Map();
      /** @type {Map<string, [number, number][] | null>} */
      const played = new Map();
      for (const { path, time } of await playedByPlugins(project.path)) {
        if (clipKind(path) !== 'video' || !servable(project.path, path)) continue;
        uses.set(path, (uses.get(path) ?? 0) + 1);
        if (played.get(path) !== null) played.set(path, time ? [...(played.get(path) ?? []), time] : null);
      }
      const videos = [...played.keys()].sort((a, b) => uses.get(b) - uses.get(a));
      for (const f of (await listFiles(project.path)).files) if (f.kind === 'video' && !played.has(f.path)) videos.push(f.path);
      const next = proxyScan(project.path, videos, proxies, played);
      if (!follow) {
        const { states, checks } = await next(told, false);
        return json(res, 200, { ...proxies, states, checks });
      }
      const id = randomBytes(16).toString('hex');
      proxyScans.set(id, { root: project.path, ...proxies, next });
      if (proxyScans.size > 32) proxyScans.delete(proxyScans.keys().next().value ?? '');
      return json(res, 200, { ...proxies, follow: id, ...await next(told, true, focus) });
    }
    if (rest === 'playback' && (req.method === 'GET' || req.method === 'POST')) {
      return sendPlayback(req, res, project.path, url.searchParams.get('path') ?? '', url);
    }
    /* what the project is missing (media-reconnect.mjs): links that lead nowhere, files its clips name that are gone */
    /* how the project's media was made, by path (media-made.mjs): what each was asked with, by whom, from which
       files, its other versions, and the same asked again */
    if (rest === 'files/made' && req.method === 'GET') return json(res, 200, { made: await madeView(project.path) });
    if (rest === 'files/missing' && req.method === 'GET') {
      /* asked because something looks missing: it is looked for (the pages hear when it is back) */
      mediaIndex.soon(project.path);
      return json(res, 200, { missing: (await missingMedia(project.path)).map(({ path, name, folder, linked, was }) => ({ path, name, folder, linked, was })) });
    }
    /* what is missing looked for and connected again, in a folder the person points at too: the one given, else
       their pick (`folder: true`). { found, missing } (`cancelled`: no folder was picked) */
    if (rest === 'files/reconnect' && req.method === 'POST') {
      const { folder, title } = /** @type {{ folder?: unknown, title?: unknown }} */ (await readJson(req));
      const ask = { title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Choose', at: null };
      const where = typeof folder === 'string' ? folder
        : folder === true ? await pickFolder(ask).catch((e) => { throw new HttpError(501, String(e?.message ?? e)); }) : undefined;
      if (folder === true && !where) return json(res, 200, { cancelled: true });
      const { found, missing } = await reconnect(project.path, { folders: where ? [where] : [] });
      if (found.length) watchers.emit(project.path, { type: 'files' });
      return json(res, 200, { found: found.length, missing: missing.map(({ path, name, folder: isFolder, linked, was }) => ({ path, name, folder: isFolder, linked, was })) });
    }
    /* what a link leads to copied into the project in its place (files.mjs collect) */
    if (rest === 'files/collect' && req.method === 'POST') {
      const { path: rel } = /** @type {{ path?: unknown }} */ (await readJson(req));
      return json(res, 200, { path: await notifyReferences(() => collect(project.path, String(rel ?? ''))) });
    }
    /* a video's frame made a still beside it (files.mjs freezeFrame): the timeline's freeze frame */
    if (rest === 'files/still' && req.method === 'POST') {
      const { path: from, ms } = /** @type {{ path?: string, ms?: number }} */ (await readJson(req));
      return json(res, 200, { path: await freezeFrame(project.path, String(from ?? ''), Number(ms)) });
    }
    /* the template a project made just now begins with, asked for once the person's files that have no path on this
       computer were sent up (begin.mjs): `files`, where each landed, in the order they were given */
    if (rest === 'begin' && req.method === 'POST') {
      const { begin, files } = /** @type {{ begin?: unknown, files?: unknown }} */ (await readJson(req));
      const ready = await beginning({ begin });
      const sent = (Array.isArray(files) ? files.map(String) : []).filter((path) => existsSync(inside(project.path, path)));
      const { begun } = await beginIn(project.path, ready, sent);
      return json(res, 200, { made: begun ? (await tellPlugins('created', [project.path, { begun }])).flatMap((said) => said.made ?? []) : [] });
    }
    if (rest === 'files') {
      const at = url.searchParams.get('path') ?? '';
      if (req.method === 'GET') {
        /* a compound clip's film uses the media of the project it is in: that one's, named from its folder. A video
           file found to be a sound alone (a song kept as an .mp4) is listed as a sound */
        const outer = outerProject(project.path);
        /* `folder=1`: with where its files are served (another project's media, shown from this one) */
        if (url.searchParams.get('folder') === '1') return json(res, 200, { ...soundsOfVideoFiles(project.path, await listFiles(project.path)), folder: pages.folderUrl(project) });
        if (outer === resolve(project.path)) return json(res, 200, soundsOfVideoFiles(project.path, await listFiles(project.path)));
        return json(res, 200, filesFrom(soundsOfVideoFiles(outer, await listFiles(outer)), relative(outer, resolve(project.path)).split(sep).join('/'), soundsOfVideoFiles(project.path, await listFiles(project.path))));
      }
      /* the body is the file itself, streamed to disk: an import of any size */
      if (req.method === 'PUT') {
        const { path: landed } = await importFile(project.path, at, req, { local: url.searchParams.get('local') === '1' });
        /* a picture, video or sound that cannot be read (a broken or mislabelled file) is kept, and said: it would
           only fail later, as a blank tile or a clip that never plays. Read as the kind its ending says: a picture
           or a video with no picture in it (a size of 0), a sound with no sound. A video file with a sound and no
           picture is a sound kept as a video (a song downloaded as an .mp4): it is read, as a sound */
        const kind = isPage(landed) ? null : clipKind(landed);
        const unreadable = kind
          ? await probe(project.path, landed).then(
            (/** @type {{ width?: number, height?: number, audio?: boolean }} */ facts) => {
              /* its sound's waveform and the preview's copy of it made now, behind everything else: dropped on the
                 timeline, its sound shows and is heard at once */
              if (facts.audio) soundAhead(project.path, landed);
              return kind === 'sound'
                ? (facts.audio ? null : 'there is no sound in it')
                : ((Number(facts.width) > 0 && Number(facts.height) > 0) || soundOnly(landed, facts) ? null : 'there is no picture in it');
            },
            (e) => (e instanceof MediaError && e.status !== 501 ? e.message : null))
          : null;
        return json(res, 200, { path: landed, ...(unreadable ? { unreadable } : {}) });
      }
      if (req.method === 'PATCH') {
        const { from, to, check } = /** @type {{ from?: string, to?: string, check?: boolean }} */ (await readJson(req));
        /* `check`: what the move could not keep true (paths a page makes while it runs), nothing moved */
        if (check === true) return json(res, 200, { unseen: await moveCheck(project.path, String(from ?? ''), String(to ?? '')) });
        return json(res, 200, await notifyReferences(() => moveFile(project.path, String(from ?? ''), String(to ?? ''))));
      }
      if (req.method === 'DELETE') {
        await notifyReferences(() => trashFile(project.path, at));
        usesChanged();
        return json(res, 200, {});
      }
    }
    /* clips, groups of clips and files of this project put in Saved (saved.mjs), each bundle with its picture; and a
       thing of Saved taken into this project (a file imported, a bundle's files copied in) */
    if (rest === 'saved' && req.method === 'POST') {
      const body = /** @type {{ clips?: unknown, groups?: unknown, files?: unknown, into?: unknown }} */ (await readJson(req) ?? {});
      const asked = (/** @type {unknown} */ list) => (Array.isArray(list) ? list.filter((x) => x && typeof x === 'object').slice(0, 50) : []);
      /* where it goes: the place asked for, else the first of the person's shelf (library-places.mjs) */
      const into = typeof body.into === 'string' ? body.into : await defaultPlace(moveAssetCatalog);
      const base = pages.folderUrl(project);
      /* clips and groups of them are the plugin's that plays them (plugin-hooks.mjs `saving`: the film's) */
      const saving = /** @type {{ clip?: Function, group?: Function } | undefined} */ ((await fromPlugins('saving'))[0]?.value);
      const paths = await savedCall(async () => {
        const out = [];
        const clips = asked(body.clips), groups = asked(body.groups);
        if ((clips.length && !saving?.clip) || (groups.length && !saving?.group)) throw new SavedError('Nothing here saves clips: turn on the plugin that plays them.', 409);
        for (const c of /** @type {{ id?: unknown, name?: string, durationMs?: number, w?: number, h?: number }[]} */ (clips)) {
          const ms = typeof c.durationMs === 'number' && c.durationMs > 0 ? c.durationMs : 0;
          out.push(await saving?.clip?.(project.path, String(c.id ?? ''), { ...c, into, poster: (/** @type {any} */ clip) => clipPoster(project.path, base, clip, ms) }));
        }
        for (const g of /** @type {{ ids?: unknown, name?: string, durationMs?: number, w?: number, h?: number }[]} */ (groups)) {
          const ids = Array.isArray(g.ids) ? g.ids.filter((id) => typeof id === 'string').slice(0, 200) : [];
          out.push(await saving?.group?.(project.path, ids, { ...g, into, poster: (/** @type {any} */ clip) => clipPoster(project.path, base, clip, 0) }));
        }
        const saves = [];
        for (const f of /** @type {{ path?: unknown, name?: string, durationMs?: number, w?: number, h?: number }[]} */ (asked(body.files))) {
          const file = String(f.path ?? '');
          // A timeline lists shared assets relative to its own folder (filesFrom).
          // Rebase only those paths, then use the same project checks as a top-level save.
          const root = file.startsWith('../') ? outerProject(project.path) : project.path;
          const part = relative(root, project.path).split(sep).join('/');
          const rel = part ? posix.join(part, file) : file;
          saves.push(await prepareSaveFile(root, rel, { ...f, into, poster: () => clipPoster(project.path, base, { src: file }, typeof f.durationMs === 'number' ? f.durationMs : 0) }));
        }
        for (const save of saves) out.push(await save());
        return out;
      });
      return json(res, 200, { paths });
    }
    /* a thing of Saved shown in the film before it goes in: what taking it would give, its files in the project's cache
       (tried.mjs); one the project has already is that one */
    if (rest === 'saved/try' && req.method === 'POST') {
      const { path: from } = /** @type {{ path?: unknown }} */ (await readJson(req) ?? {});
      return json(res, 200, await savedCall(async () => await existingLibraryAsset(project.path, from) ?? await tryOut(project.path, from)));
    }
    if (rest === 'saved/take' && req.method === 'POST') {
      const { path: from } = /** @type {{ path?: unknown }} */ (await readJson(req) ?? {});
      const taken = await savedCall(async () => await existingLibraryAsset(project.path, from) ?? await takeSaved(project.path, from));
      if ('path' in taken) { await carryMade(project.path, taken.path); await addCredits(project.path, await sourceLine(from, taken.path)); }
      return json(res, 200, taken);
    }
    /* a file of another project's media (the drawer's Other projects, the Library's Projects), copied into this one's
       assets: { project, path } → { path }. Only a file of that project's own media, never one outside it */
    if (rest === 'files/from-project' && req.method === 'POST') {
      const body = /** @type {{ project?: unknown, path?: unknown }} */ (await readJson(req) ?? {});
      const from = typeof body.project === 'string' && body.project !== project.id ? await projectById(body.project).catch(() => null) : null;
      if (!from) throw new HttpError(404, 'no such project');
      const rel = typeof body.path === 'string' ? body.path : '';
      if (!/^assets\//.test(rel) || rel.split('/').includes('..')) throw new HttpError(400, 'a file of its media, please');
      const source = inside(from.path, rel);
      let isFile = false;
      try { isFile = statSync(source).isFile(); } catch { /* gone */ }
      if (!isFile) throw new HttpError(404, 'that file is not there any more');
      const [path] = await notifyReferences(() => bringIn(project.path, 'assets', [source], 'copy'));
      return json(res, 200, { path });
    }
    if (rest === 'library/add' && req.method === 'POST') {
      const { path: source, mode, as } = await readJson(req) ?? {};
      const binding = await savedCall(() => addLibraryAsset(project.path, source, mode, as));
      if ('path' in binding.taken) {
        await addCredits(project.path, await sourceLine(source, binding.taken.path));
        await carryMade(project.path, binding.taken.path);
      }
      return json(res, 200, binding);
    }
    /* the film's description, its README.md at the top (any case): what Publish's Details shows and writes (through
       `page` below, by the path said here), which goes with the film (community-share filmParts). None yet: its text
       empty, no rev, the name it will have */
    if (rest === 'readme' && req.method === 'GET') {
      const name = (await readdir(project.path).catch(() => [])).find((n) => README.test(n));
      return json(res, 200, name ? { path: name, ...(await readPage(project.path, name)) } : { path: 'README.md', text: '', rev: null });
    }
    if (rest === 'color-file-groups' && req.method === 'POST') return json(res, 200, colorFileGroups(project.path, await readJson(req)));
    /* a page as text, read and written by what Studio writes into a page (layers pasted, page-text.mjs) */
    if (rest === 'page' && req.method === 'GET') return json(res, 200, await readPage(project.path, url.searchParams.get('path')));
    if (rest === 'page' && req.method === 'PUT') {
      /* A 129-point cube can hold over two million color triples. Keep the ordinary limit for other text writes. */
      const cube = url.searchParams.get('path') ?? '';
      const large = /\.cube$/i.test(cube);
      const { path: at, text, expect, undo } = /** @type {{ path?: unknown, text?: unknown, expect?: unknown, undo?: unknown }} */ (await readJson(req, large ? 128 << 20 : undefined) ?? {});
      if (large && at !== cube) throw new HttpError(400, 'the LUT path must match the request');
      if (text !== null && typeof text !== 'string') throw new HttpError(400, 'the page\'s text, please');
      return json(res, 200, await writePage(project.path, at, text, typeof expect === 'string' ? expect : null, { undo: undo === true }));
    }
    /* what Studio works out from a media file: its length and size, a poster, a frame, a waveform (see derived.mjs) */
    if (rest === 'media' && req.method === 'GET') {
      const at = url.searchParams.get('path') ?? '';
      const what = url.searchParams.get('what');
      /* what a plugin knows how to work out first (plugin-hooks.mjs `derive`: a web page's length, size and frames, drawn
         as an export draws them; a compound clip's film's sound). A page's picture changes with any file the page
         loads, which the address cannot say, so it is asked again each time, an unchanged one answered in a word (304) */
      const folder = pages.folderUrl(project);
      const derived = async () => {
        const stop = what === 'frame' ? new AbortController() : null;
        if (stop) {
          if (res.destroyed) stop.abort();
          else res.once('close', () => { if (!res.writableEnded) stop.abort(); });
        }
        for (const { value: derive } of await fromPlugins('derive')) {
          const made = typeof derive === 'function' ? await derive(project.path, { what, signal: stop?.signal, path: at, folder, folderOf: (/** @type {string} */ root) => pages.folderUrl({ id: project.id, path: root }), params: url.searchParams }) : null;
          if (made) return made;
        }
        return null;
      };
      /* a file's poster, or a frame of it; null: neither was asked for */
      const picture = async (/** @type {boolean} */ keptOnly) => (what === 'poster' ? poster(project.path, at, keptOnly)
        /* a video's frame is cut from its proxy when it has one (an H.264 one: one with an alpha is not a JPEG's to read) */
        : what === 'frame' ? frame(project.path, at, Number(url.searchParams.get('ms')), Number(url.searchParams.get('w')),
          clipKind(at) === 'video' ? [readyProxy(project.path, at, readPrefs().proxies.height)].find((copy) => copy?.endsWith('.mp4')) ?? null : null, keptOnly)
        : null);
      if (url.searchParams.get('kept') === '1') return json(res, 200, { kept: await madeAlready(what, async () => await derived() ?? picture(true)) });
      const made = await derived();
      if (made) {
        if ('json' in made) return json(res, 200, made.json);
        const bytes = /** @type {Buffer} */ (made.picture);
        const tag = `"${createHash('sha1').update(bytes).digest('hex').slice(0, 16)}"`;
        if (req.headers['if-none-match'] === tag) { res.writeHead(304, { etag: tag, 'cache-control': 'private, no-cache' }); return res.end(); }
        res.writeHead(200, { 'content-type': pictureType(bytes), 'cache-control': made.changing ? 'private, no-cache' : 'private, max-age=86400', etag: tag, 'content-length': bytes.length });
        return res.end(bytes);
      }
      if (what === 'probe') return json(res, 200, await probe(project.path, at));
      if (what === 'scene-cuts') {
        const from = Number(url.searchParams.get('from') ?? 0);
        const to = Number(url.searchParams.get('to'));
        return json(res, 200, await sceneCuts(project.path, at, from, to));
      }
      /* where something in it goes (follow.mjs), as it is found: a line of JSON for some places ({ places }), then how
         it ended ({ end, back }) or why not ({ error }); stopped when the person goes (the request closed) */
      if (what === 'follow') {
        const n = (/** @type {string} */ name, /** @type {number} */ or = NaN) => { const v = url.searchParams.get(name); return v == null || v === '' ? or : Number(v); };
        const stop = new AbortController();
        res.on('close', () => { if (!res.writableFinished) stop.abort(); });
        const line = (/** @type {object} */ value) => {
          if (res.writableEnded || res.destroyed) return;
          if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
          res.write(`${JSON.stringify(value)}\n`);
        };
        try {
          const copy = url.searchParams.get('copy');
          line(await followed(project.path, at, { at: n('at'), from: n('from', 0), to: n('to'), ...(copy ? { copy: { key: copy, from: n('since', 0) } } : {}),
            region: { x: n('x'), y: n('y'), w: n('w'), h: n('h'), turn: n('turn', 0), round: url.searchParams.get('round') === '1' } }, (places) => line({ places }), stop.signal));
        } catch (e) {
          if (stop.signal.aborted) return;
          if (!res.headersSent) throw e;
          line({ error: e instanceof Error ? e.message : String(e) });
        }
        return res.end();
      }
      /* `track`: which of its sounds (film.html's #track=), the first without one */
      const track = Number(url.searchParams.get('track') ?? 1);
      const stream = Number.isInteger(track) && track > 1 ? track : 1;
      if (what === 'wave') {
        const chunk = url.searchParams.get('waveChunk');
        return json(res, 200, await waveform(project.path, at, stream, { chunk: chunk == null ? null : Number(chunk) }));
      }
      /* a video's strip (derived.mjs): its index, and its picture. The address names the file's version (the page adds
         its mtime), so the browser keeps both */
      if (what === 'strip' || what === 'strip-picture') {
        /* Cut queues strips with its other thumbnails and holds them while the film plays. */
        if (what === 'strip') {
          /* `part`: which picture it is of (asked for by that name); `closer`: a closer one is being made, ask again */
          const made = await strip(project.path, at);
          const body = Buffer.from(JSON.stringify({ ...made.index, part: made.part, closer: made.closer }));
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': made.closer ? 'no-store' : 'private, max-age=86400', 'content-length': body.length });
          return res.end(body);
        }
        const picture = await stripPicture(project.path, at, url.searchParams.get('part') === 'keys' ? 'keys' : 'all');
        if (!picture) throw new HttpError(404, 'no such strip');
        const body = await readFile(picture);
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400', 'content-length': body.length });
        return res.end(body);
      }
      /* the loudness of a part of its sound (`from`, `to`: its own seconds): what "Normalize loudness" sets volumes by */
      if (what === 'loudness') {
        const to = url.searchParams.get('to');
        return json(res, 200, await loudness(project.path, at, Number(url.searchParams.get('from') ?? 0), to == null ? undefined : Number(to), stream));
      }
      const jpeg = await picture(false);
      if (!jpeg) throw new HttpError(400, 'what: probe, poster, frame, wave, scene-cuts, follow or loudness');
      /* a media file's frame: the address names the file's version (the page adds its mtime), so the browser keeps it */
      res.writeHead(200, { 'content-type': pictureType(jpeg), 'cache-control': 'private, max-age=86400', 'content-length': jpeg.length });
      return res.end(jpeg);
    }
    /* the project's own cover (cover.mjs): PUT a picture's bytes; POST `{ path }`, a picture of the project (a moment of
       the film is the film library's: cover/frame); DELETE, none of its own (the plugins' poster again). Answers when it
       was set (null: none) */
    if (rest === 'cover') {
      /* a picture made its cover replaces the one shown: a plugin's designed cover steps aside (coverSet) */
      const set = async (/** @type {{ at: number } | null} */ cover) => {
        if (cover) await tellPlugins('coverSet', [project.path]);
        return json(res, 200, { cover: cover?.at ?? null });
      };
      try {
        if (req.method === 'PUT') return await set(await setCover(project.path, await readCoverBody(req)));
        if (req.method === 'POST') {
          const { path: rel } = /** @type {{ path?: unknown }} */ (await readJson(req));
          if (typeof rel === 'string' && rel) return await set(await setCoverFromFile(project.path, readable(project.path, rel)));
          throw new HttpError(400, 'a picture of the project (path)');
        }
        if (req.method === 'DELETE') {
          await clearCover(project.path);
          return set(null);
        }
      } catch (e) {
        if (e instanceof CoverError) throw new HttpError(e.status, e.message);
        throw e;
      }
    }
    /* the project's card: the plugin's designed cover, the project's saved picture, or the film's poster */
    if (rest === 'poster' && req.method === 'GET') {
      /* `w`: drawn that wide (the publish page's cover opened large), not at the card's; a picture of one's own comes as it is */
      const width = Number(url.searchParams.get('w')) || undefined;
      const readDesign = await projectCoverReader();
      const design = await readDesign(project.path).catch(() => null);
      const drawn = await design?.draw(pages.folderUrl(project), width).catch(() => undefined);
      if (drawn !== undefined) return sendPoster(res, drawn, 'private, no-cache');
      if (url.searchParams.has('design')) throw new HttpError(404, 'there is no designed cover to show');
      const cover = await readCover(project.path);
      if (cover) {
        const picture = await readFile(cover.path);
        res.writeHead(200, { 'content-type': cover.type, 'cache-control': 'private, max-age=60', 'content-length': picture.length });
        return res.end(picture);
      }
      /* undefined: nothing to show (its card shows its own face, not a black frame); null: its first one is still being
         drawn, and the card asks again in a while, rather than hold a connection meanwhile */
      for (const { value: draw } of await fromPlugins('poster')) {
        if (typeof draw !== 'function') continue;
        const jpeg = await draw(project.path, pages.folderUrl(project), width);
        if (jpeg === undefined) continue;
        return sendPoster(res, jpeg, 'private, max-age=60');
      }
      throw new HttpError(404, 'nothing to show yet');
    }
    /* a file or folder of the project, shown where it is on the person's computer */
    if (rest === 'reveal' && req.method === 'POST') {
      const { path: rel, original } = /** @type {{ path?: string, original?: boolean }} */ (await readJson(req));
      /* no path: the project's own folder; `original`: where a linked file is kept */
      const abs = !rel ? project.path : original === true ? realpathSync(readable(project.path, String(rel))) : readable(project.path, String(rel));
      if (!existsSync(abs)) throw new HttpError(404, 'that is not there any more');
      reveal(abs);
      return json(res, 200, {});
    }
    /* a file of the project the library does not list (an export kept outside assets/), as a link to it in the chat
       asks: a picture, a video or a sound opened in the app the system plays it with; anything else shown in the file
       manager, never opened, so a link to a script runs nothing (#540) */
    if (rest === 'open' && req.method === 'POST') {
      const { path: rel } = /** @type {{ path?: unknown }} */ (await readJson(req));
      if (typeof rel !== 'string' || !rel) throw new HttpError(400, 'a path, please');
      const abs = readable(project.path, rel);
      if (!existsSync(abs) || !statSync(abs).isFile()) throw new HttpError(404, 'that is not there any more');
      const kind = clipKind(rel);
      const played = kind === 'video' || kind === 'sound' || kind === 'still';
      openPath(abs, played);
      return json(res, 200, { opened: played });
    }
    if (rest === 'folders' && req.method === 'POST') {
      const { path: folder } = /** @type {{ path?: string }} */ (await readJson(req));
      return json(res, 200, { path: await makeFolder(project.path, String(folder ?? '')) });
    }
    throw new HttpError(404, 'no such API');
  }

  const editor = createServer((req, res) => {
    if (!ownHost(req, /** @type {import('node:net').AddressInfo} */ (editor.address()).port)) { json(res, 403, { error: 'not this address' }); return; }
    /* a request an agent of the app's sent (`openfilm`, studio/client.mjs agentHeaders): what it writes is its
       conversation's, for the turn journal (atomic.mjs writingFor) */
    const session = req.headers['x-openfilm-session'];
    writingFor(typeof session === 'string' && /^[\w:.-]{1,120}$/.test(session) ? session : null, () => route(req, res)).catch((/** @type {unknown} */ e) => {
      const status = e instanceof HttpError || e instanceof ProjectError || e instanceof FileError || e instanceof HistoryError || e instanceof MediaError
        || e instanceof FetchError || e instanceof BrowseError ? e.status : 500;
      if (status === 500) console.error(e);
      if (res.headersSent) return res.end();
      json(res, status, { error: errorText(e), ...(e instanceof HttpError || e instanceof HistoryError ? e.extra : {}),
        ...((e instanceof ProjectError || e instanceof FetchError || e instanceof BrowseError) && e.code ? { code: e.code } : {}),
        ...(e instanceof HistoryError && e.code ? { code: e.code } : {}) });
    });
  });
  /* the streams: the key, as for the API, and only from the editor's own origin (another site's page could otherwise
     listen with the person's cookie) */
  /** the streams' sockets: not the server's connections once upgraded, so closing Studio ends them itself */
  /** @type {Set<import('node:stream').Duplex>} */
  const streamSockets = new Set();
  editor.on('upgrade', (req, socket) => {
    streamSockets.add(socket);
    socket.once('close', () => streamSockets.delete(socket));
    /* an upgraded socket is no longer the server's to watch: a page gone mid-request (a reset, a write after it left)
       would otherwise be an error no one hears, which ends Studio. That connection only is dropped */
    socket.on('error', () => socket.destroy());
    const refuse = (/** @type {string} */ status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    if (!ownHost(req, /** @type {import('node:net').AddressInfo} */ (editor.address()).port)) return refuse('403 Forbidden');
    void (async () => {
      const path = new URL(req.url ?? '/', origin).pathname;
      const given = /** @type {string | undefined} */ (req.headers['x-studio-key']);
      const keyed = sameKey(given) || matches(given, agentKey) || (cookieKey(req) !== null && req.headers.origin === origin);
      if (!keyed) return refuse('401 Unauthorized');
      const parts = path.split('/').slice(1).map(decodeURIComponent);
      /** @type {() => void} */
      let stop = () => {};
      if (path === '/api/events') {
        /* in sight or not, as the page says when it connects and whenever that changes */
        const page = { visible: new URL(req.url ?? '/', origin).searchParams.get('visible') !== '0' };
        const send = acceptWebSocket(req, socket, () => stop(), (text) => {
          try { const said = JSON.parse(text); if (typeof said?.visible === 'boolean') page.visible = said.visible; } catch { /* not ours */ }
        });
        if (send) stop = editorStream(send, page);
        return;
      }
      if (parts.length === 4 && parts[0] === 'api' && parts[1] === 'projects' && parts[3] === 'events') {
        const snapshot = await projectSnapshot(parts[2]).catch(() => null);
        if (!snapshot || snapshot.project.missing) return refuse('404 Not Found');
        const send = acceptWebSocket(req, socket, () => stop());
        if (send) stop = projectStream(snapshot, send);
        return;
      }
      refuse('404 Not Found');
    })().catch(() => refuse('500 Internal Server Error'));
  });
  bringAssets();
  /* a project's page that connects as Studio starts finds its plugins' files followed */
  await followsRead;
  /* the services, from their plugins, before anything asks for them */
  await servicesReady();
  await listenLocal(editor, port);
  /* the examples index is asked for as Studio starts, so the Examples tab has GitHub's newest when it opens */
  void listExamples().catch(() => {});
  /* and what each service offers (OpenFilm's models are its service's to say), so Settings → Services opens with them */
  void freshProviders().catch(() => {});
  const address = /** @type {import('node:net').AddressInfo} */ (editor.address());
  origin = `http://127.0.0.1:${address.port}`;
  COOKIE = cookieName(address.port);
  FRAMED = framedCookieName(address.port);
  /* the film's port is the next one: when it is not free, the editor's is let go again, so a caller can try others */
  const historyPreviews = createHistoryPreviews();
  /* what the plugins on serve of the projects there beside their files (their server code's `pages`) */
  const pageSources = async () => (await fromPlugins('pages')).flatMap(({ value }) => (typeof value === 'string' ? [value] : []));
  const pages = await startPages({ port: port ? address.port + 1 : 0, editorOrigin: () => origin, secret: key, projects: listProjects, sources: pageSources }).catch(async (e) => {
    watchers.closeAll();
    await new Promise((done) => editor.close(() => done(undefined)));
    throw e;
  });
  pagesOrigin = pages.origin;
  pagesTold = () => { void pages.sourcesChanged(); };
  /* the plugins' origin, on the port after the film's when that one is free (a page's own storage is kept by its
     origin), else on any */
  /* one let run (a program, or an element in the editor's own page) can do all the person's agent can: it writes too */
  const pluginOptions = { secret: key, editorOrigin: () => origin, mayWrite: (/** @type {{ uid: string, source: string }} */ plugin, /** @type {{ id: string }} */ project) => pluginWrites(plugin, project) || pluginRuns(plugin, project) };
  const pluginPages = await startPluginPages({ port: port ? address.port + 2 : 0, ...pluginOptions }).catch(() => startPluginPages({ port: 0, ...pluginOptions }));
  /**
   * OpenFilm's plugins as the editor is told them: each with whether it is on, where the module of its element is
   * (its package.json's `browser`, src/skills.mjs elementIn), on the plugins' origin as anyone's is, and the commands it
   * brings, by name (src/skills.mjs commandsIn). Its own ship with OpenFilm, so they are not asked leave to run.
   */
  /* the plugins the page lists and turns; one that brings a service is shown as a service (Settings › Services:
     /api/providers), not among them */
  const pluginsShown = () => pluginStates().filter((p) => !p.service).map((p) => {
    const folder = join(pluginsDir(), p.id);
    const module = p.soon ? null : elementIn(folder), commands = p.soon ? null : commandsIn(folder, p.id);
    const icon = appIconIn(folder);
    /* the icon's address changes with its file, so a new one is not hidden by the copy the page keeps an hour */
    let drawn = '';
    if (icon) try { const stat = statSync(join(folder, icon)); drawn = `${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}`; } catch { /* gone since it was found */ }
    return { ...p, ...(module ? { element: pluginPages.surface({ uid: `openfilm/${p.id}`, source: 'own', folder, page: module }).page } : {}),
      ...(icon ? { appIcon: `/api/plugin-icon/${p.id}?v=${encodeURIComponent(`${icon}-${drawn}`)}` } : {}),
      ...(commands ? { commands: Object.keys(commands) } : {}) };
  });
  /* the plugin host (plugin-host.mjs): one process apart from Studio running the server
     code of every plugin but the libraries, OpenFilm's own and anyone's alike, each loaded when first asked */
  /* OpenFilm's own run as the app does: the person turns the plugin off, not its code */
  const pluginHost = startPluginHost({ bin: join(studioHome(), 'plugin-bin'), studio: origin, cache: join(studioHome(), 'plugin-host-cache'),
    mayRun: (plugin, project) => plugin.source === 'shipped' || pluginRuns(plugin, project),
    /* a plugin reaches the services through the door alone: none of their keys this process has from its environment */
    secrets: () => ['OPENFILM_API_KEY', ...listProviders().flatMap(envNames)],
    /* the host's watchdog says a plugin held it: kept with the problems, by the plugin, and said in the log */
    onStuck: (stuck) => {
      const at = stuck.where ?? stuck.top?.[0];
      const where = at ? ` (${at.name} ${at.url}:${at.line})` : '';
      const what = `the plugins' host answered nothing for ${Math.round((Number(stuck.ms) || 0) / 1000)} s${stuck.plugin ? `, running ${stuck.plugin}` : ''}${where}`;
      console.warn(`plugin host: ${what}`);
      recordProblem({ area: 'plugin', step: stuck.plugin ?? 'host', what });
    },
  });
  /* the services plugins bring, OpenFilm's own and anyone's, are run by their code in the host, for the project a run is in */
  useServicePrograms({
    fetch: (plugin, project, path, init) => pluginHost.fetch(plugin, project, path, init),
    projectOf: async (root) => (await listProjects()).find((p) => p.path === root && !p.missing) ?? null,
  });
  /* the kernel's questions the plugins in the host answer (the canvas's, those of plugins someone made), as the
     libraries' server code does in Studio (program-hooks.mjs): in any project's folder, listed or not */
  useProgramHooks({
    fetch: (plugin, project, path, init) => pluginHost.fetch(plugin, project, path, init),
    projectOf: (root) => projectNamed(root, { unlisted: true }),
    running: (uid, projectId) => pluginHost.running(uid, projectId),
  });
  /**
   * A project of the person's list by its id or its folder, or null. `unlisted`: a project's folder not in the list (a
   * command run in it names it so: `openfilm canvas` in a project Studio never opened) is one too, by an id of its
   * folder's (as service-programs.mjs names one), not listed for it.
   * @param {string | null | undefined} named @param {{ unlisted?: boolean }} [o] @returns {Promise<{ id: string, path: string } | null>}
   */
  async function projectNamed(named, { unlisted = false } = {}) {
    if (!named) return null;
    const list = await listProjects();
    const byId = list.find((p) => p.id === named && !p.missing);
    if (byId) return { id: byId.id, path: byId.path };
    if (!isAbsolute(named)) return null;
    let folder;
    try { folder = realpathSync(named); } catch { return null; }
    const byPath = list.find((p) => p.path === folder && !p.missing);
    if (byPath) return { id: byPath.id, path: byPath.path };
    return unlisted && isProjectFolder(folder) ? { id: `folder-${createHash('sha256').update(folder).digest('hex').slice(0, 16)}`, path: folder } : null;
  }
  /**
   * What a plugin's server.mjs answers under `/api/plugins/<uid>/…` (openfilm/studio `pluginApi`), in the plugin host:
   * a plugin someone made, while it is on and the person lets it run (403 until they do), or one of OpenFilm's own
   * (`shipped`: the canvas). The request names its project by `x-openfilm-project` (its id), by the address
   * (`projects/<id>/…`, as own plugins' routes name it) or by `?project=` (its id, or the folder a command runs in), and
   * none for the person's own things (their characters, the same in every project); one a project brings answers in
   * that project alone. 404 for one with no server code, as for a route that is not there.
   * @param {Req} req @param {Res} res @param {string} uid @param {string[]} rest @param {URL} url
   * @param {import('../../src/plugins.mjs').Plugin} [shipped]
   */
  async function pluginRoute(req, res, uid, rest, url, shipped) {
    const header = String(req.headers['x-openfilm-project'] ?? '');
    const named = header || (rest[0] === 'projects' && rest[1] ? rest[1] : '') || url.searchParams.get('project') || '';
    const project = await projectNamed(named, { unlisted: true });
    /** @type {import('./plugin-host.mjs').HostedPlugin} */
    let plugin;
    if (shipped?.program) plugin = { uid, source: 'shipped', folder: join(pluginsDir(), shipped.id) };
    else {
      /* the project's own plugins too: one it brings is another plugin in every project */
      const skill = listSkills(project ? { project: project.path } : {}).find((k) => k.uid === uid);
      if (!skill || !skill.program || keeps(new Set(skillsOff()), skill)) throw new HttpError(404, 'no such API');
      if (revocationOf(skill)) throw new HttpError(409, 'OpenFilm withdrew this plugin: it does not run.');
      plugin = { uid: skill.uid, source: skill.source, folder: skill.folder };
    }
    return pluginHost.pipe(req, res, plugin, project, rest, url);
  }
  /** @type {NodeJS.Timeout | null} the shares it had on their way begun again, soon after it is up */
  let resuming = null;
  /* one stopped before it in this process held its shares: this one lets them go as they end */
  holdShares(false);
  /** @type {Array<() => Promise<unknown>>} what the Community's reads still have to write, as Studio closes */
  const keptReads = [];
  if (advertise) {
    /* the counts and makers' pages read in the last run, answered at once until read again (community-kept.mjs) */
    const cache = join(sharedHome(), 'cache');
    keptReads.push(keepSocialIn(cache), keepStatsIn(cache));
    /* what the Community's first page reads of the service beside its lists (how many like and use each, whether the
       service answers), read as Studio starts: there when it opens, and the connection to the service open by then
       (behind a proxy one took 1.1–1.6 s to open, 2026-12-11) */
    void Promise.allSettled([socialCounts(), communityStats(), communityService()]);
    /* Discover read as Studio starts, so its skills are there when it first opens (and on an empty conversation) */
    readDiscover({ fresh: 60_000 }).then((catalog) => autoUpdateSkills(catalog)).catch(() => { /* offline: what was read before, said so when Discover opens */ });
    /* read again every six hours while Studio runs: what updates by itself does */
    setInterval(() => { readDiscover({ fresh: 0 }).then((catalog) => autoUpdateSkills(catalog)).catch(() => {}); }, 6 * 3_600_000).unref();
    mkdirSync(studioHome(), { recursive: true });
    /* `supervisor`: the process that starts this one again if it ends unexpectedly (main.mjs), stopped with it */
    const supervisor = Number(process.env.OPENFILM_STUDIO_SUPERVISOR) || undefined;
    /* `keepKey`: the agents' key only (anyone of this user reads the file), which the CLI sends as it is */
    const named = keepKey ? { key: agentKey, keyKind: 'agent' } : { key };
    writeFileSync(runFile(), `${JSON.stringify({ pid: process.pid, ...(supervisor ? { supervisor } : {}), origin, pagesOrigin: pages.origin, ...named })}\n`, { mode: 0o600 });
    /* the shares it had on their way when it last stopped, begun again as they were asked, a moment after it is up
       (community-share.mjs resumeShares): each request sent to this Studio again, as the person's */
    resuming = setTimeout(() => {
      void resumeShares(async (to, body) => {
        const res = await fetch(`${origin}${to}`, { method: 'POST', headers: { 'x-studio-key': String(key), 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
        if (!res.ok) throw new HttpError(res.status, `${to}: ${String((await res.json().catch(() => ({}))).error ?? res.status)}`);
      }).catch(() => {});
    }, 8_000);
    resuming.unref();
  }

  /** @type {Promise<void> | null} */
  let closing = null;
  void logoutRetries?.retry();
  const studio = {
    origin,
    pagesOrigin: pages.origin,
    pluginOrigin: pluginPages.origin,
    port: address.port,
    key,
    close() { return closing ??= shutDown(); },
  };
  async function shutDown() {
    logoutRetries?.close();
    /* a share cut off now is begun again when Studio next starts, not let go as one that failed */
    holdShares();
    if (resuming) clearTimeout(resuming);
    /* Defender or an indexer may have run.json open on Windows. A stale file must not prevent shutdown.
       Check ownership again on each retry, as a newer Studio can take over while this one closes. */
    const file = runFile();
    const removed = advertise && whenFree(() => {
      const run = JSON.parse(readFileSync(file, 'utf8'));
      if (run?.pid === process.pid && run.origin === origin) rmSync(file, { force: true });
    }).catch((e) => { if (e.code !== 'ENOENT') console.warn('Could not remove Studio run.json:', e); });
    /* what the plugins run stops (plugin-hooks.mjs `close`: a running export cleans up after itself while the rest
       closes, its half-made files gone before Studio) */
    const plugins = closePlugins();
    stopNotices();
    communityLive?.stop();
    stopVisionDownloads();
    /* the Community's pictures stop at once, and a request still answered begins none (awaited below) */
    const picturesStopped = pictures.close();
    fetches.stopAll();
    /* what was still awaited is saved now: the last minutes before a person quits are the ones they would miss */
    const lastVersions = autoVersions.close();
    for (const timer of tidies.values()) clearTimeout(timer);
    tidies.clear();
    if (sweepMedia) clearTimeout(sweepMedia);
    if (sweepCopies) clearTimeout(sweepCopies);
    sweepCopies = null;
    if (watchRoom) clearInterval(watchRoom);
    mediaIndex.close();
    turnJournal.close();
    watchers.closeAll();
    await pages.close();
    await pluginPages.close();
    await pluginHost.close();
    editor.closeAllConnections();
    for (const socket of streamSockets) socket.destroy();
    await new Promise((done) => editor.close(() => done(undefined)));
    await plugins;
    await lastVersions;
    await Promise.race([tidying, new Promise((done) => { setTimeout(done, TIDY_CLOSE_MS).unref(); })]);
    await historyPreviews.close();
    /* a picture being drawn ends (ffmpeg killed) and its file is gone: on Windows a file a program reads cannot be removed */
    await picturesStopped;
    await Promise.allSettled(keptReads.map((write) => write()));
    await removed;
  }
  return studio;
}

/** Run from a checkout of the repository (the editor's source is beside its build), not from an installed package. */
const FROM_SOURCE = existsSync(new URL('../ui/src', import.meta.url));

/**
 * A change of the project's files as the pages of a part of it in `folder` hear it (filesFrom: the part lists the
 * project's media, named from it), or null when it is not theirs to hear: only `files` (the project's own film changing
 * is not the part's), and not what changed inside the part's own folder, which the part's own watch tells. The paths
 * are named from the part (`assets/a.mp4` → `../../assets/a.mp4`); a change that could not say which file stays so.
 * @param {import('./watch.mjs').FolderEvent} event @param {string} folder
 * @returns {import('./watch.mjs').FolderEvent | null}
 */
export function partFilesEvent(event, folder) {
  if (event.type !== 'files') return null;
  if (!event.paths) return event;
  const theirs = event.paths.filter((path) => path !== folder && !path.startsWith(`${folder}/`));
  if (!theirs.length) return null;
  return { ...event, paths: theirs.map((path) => posix.relative(folder, path)) };
}

/**
 * A project's files as a part of it in `folder` names them (a folder a plugin says holds parts of the project around
 * it, src/project-folder.mjs projectParts: a compound clip's film or a cover, `assets/a.mp4` → `../../assets/a.mp4`,
 * its own `look.html`), the other parts left out. `kept`: the part's own listing (what its folder keeps that the
 * project's does not list, media taken into its own assets/ before that went to the project's, a page under its own
 * saved/), beside the project's: a clip of it is never said missing while it plays.
 * @param {Awaited<ReturnType<typeof listFiles>>} listing @param {string} folder @param {Awaited<ReturnType<typeof listFiles>>} [kept]
 */
export function filesFrom(listing, folder, kept) {
  /* a cover's own files (its picture, its look) are beside its film: named from there */
  const own = (/** @type {string} */ path) => path.startsWith(`${folder}/`);
  const parts = projectParts();
  const keep = (/** @type {string} */ path) => own(path) || !parts.some((part) => path.startsWith(`${part}/`));
  const up = folder.split('/').filter(Boolean).map(() => '..').join('/');
  const named = (/** @type {string} */ path) => (own(path) ? path.slice(folder.length + 1) : posix.normalize(`${up}/${path}`));
  const theirs = {
    ...listing,
    /* the project's media folder as this part names it (`../../assets`): what the media pane lists from, as the
       project's own does from `assets`, so a timeline shows the same media as its project */
    assets: named('assets'),
    files: listing.files.filter((f) => keep(f.path)).map((f) => ({ ...f, path: named(f.path) })),
    pages: listing.pages.filter((p) => keep(p.path)).map((p) => ({ ...p, path: named(p.path) })),
    folders: listing.folders.filter(keep).map(named),
    ...(listing.others ? { others: listing.others.filter((f) => keep(f.path)).map((f) => ({ ...f, path: named(f.path) })) } : {}),
    ...(listing.otherFolders ? { otherFolders: listing.otherFolders.filter(keep).map(named) } : {}),
    made: listing.made.filter(keep).map(named),
    ...(listing.links ? { links: Object.fromEntries(Object.entries(listing.links).filter(([path]) => keep(path)).map(([path, link]) => [named(path), link])) } : {}),
  };
  if (!kept) return theirs;
  /** @template {{ path: string }} T @param {T[]} a @param {T[] | undefined} b */
  const both = (a, b) => { const there = new Set(a.map((x) => x.path)); return [...a, ...(b ?? []).filter((x) => !there.has(x.path))]; };
  const names = (/** @type {string[]} */ a, /** @type {string[] | undefined} */ b) => [...new Set([...a, ...(b ?? [])])];
  return {
    ...theirs,
    files: both(theirs.files, kept.files),
    pages: both(theirs.pages, kept.pages),
    folders: names(theirs.folders, kept.folders),
    made: names(theirs.made, kept.made),
    ...(theirs.others || kept.others ? { others: both(theirs.others ?? [], kept.others) } : {}),
    ...(theirs.otherFolders || kept.otherFolders ? { otherFolders: names(theirs.otherFolders ?? [], kept.otherFolders) } : {}),
    ...(theirs.links || kept.links ? { links: { ...kept.links, ...theirs.links } } : {}),
  };
}

/**
 * `npx -y openfilm@<version> update` in the background (its words in logs/update.log), as the person would run it: the
 * newest stops this Studio and starts itself in its place. `then` hears it failed later, with its last words, if this
 * Studio is still here to hear it; one that cannot start is said at once.
 * @param {string} version @param {(state: { status: 'failed', version: string, error: string }) => void} then
 * @returns {{ status: 'updating' | 'failed', version: string, error?: string }}
 */
function runUpdate(version, then) {
  const logs = join(studioHome(), 'logs');
  mkdirSync(logs, { recursive: true });
  const file = join(logs, 'update.log');
  writeFileSync(file, '');
  const failed = (/** @type {string} */ error) => then({ status: 'failed', version, error });
  try {
    const out = openSync(file, 'a');
    const child = spawn('npx', ['-y', `openfilm@${version}`, 'update'], {
      detached: true, stdio: ['ignore', out, out], windowsHide: true, shell: process.platform === 'win32', env: { ...process.env, OPENFILM_NO_BROWSER: '1' },
    });
    child.once('error', (e) => failed(`npx did not start (it comes with Node.js): ${e.message}`));
    child.once('exit', (code) => {
      if (code === 0) return;
      const said = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).pop() ?? '';
      failed(said || `npx stopped (${code})`);
    });
    child.unref();
  } catch (e) { return { status: 'failed', version, error: errorText(e) }; }
  return { status: 'updating', version };
}

/** This package's version: the CLI replaces a Studio older than itself. */
export const VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

/**
 * Studio's home as /api/health says it: its SHA-256 (hex), so the CLI can tell its own home's Studio without anyone
 * asking learning where the home is (and with it the person's name).
 */
export const homeTag = () => createHash('sha256').update(studioHome()).digest('hex');

/** Where the Studio running on this machine says it listens (see `advertise`). */
export const runFile = () => join(studioHome(), 'run.json');

/* the editor, built (`npm run build:ui`) into studio/ui/dist and shipped with the package */
const EDITOR_DIR = fileURLToPath(new URL('../ui/dist/', import.meta.url));
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

/** The editor's files: its assets as they are (named by their content, so kept for good), any other path its page. */
function sendEditor(/** @type {Req} */ req, /** @type {Res} */ res, /** @type {string} */ dir, /** @type {string} */ path, /** @type {Record<string, string | string[]>} */ headers = {}) {
  const root = dir.endsWith(sep) ? dir : dir + sep;
  if (path.startsWith('/assets/')) {
    const file = normalize(join(root, path));
    if (file.startsWith(root + 'assets' + sep) && existsSync(file) && statSync(file).isFile()) {
      res.setHeader('cache-control', 'public, max-age=31536000, immutable');
      // Bundled clips need byte ranges to seek to the same frame when switching views.
      if (/\.(?:mp4|webm)$/i.test(file)) return sendMedia(req, res, file);
      res.writeHead(200, { 'content-type': TYPES[/** @type {keyof typeof TYPES} */ (extname(file))] ?? 'application/octet-stream' });
      return res.end(readFileSync(file));
    }
    res.writeHead(404).end();
    return;
  }
  const page = join(root, 'index.html');
  /* no referrer: the page's address holds the key, and a link it opens must not carry it to another site */
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', ...headers });
  res.end(existsSync(page) ? readFileSync(page) : '<!doctype html><meta charset="utf-8"><title>OpenFilm Studio</title><p>The editor is not built: run <code>npm run build:ui</code>.</p>');
}

/**
 * The command that opens a file in its app, or an address in the person's browser. Never through a shell: on Windows
 * `cmd /c start` would read `&`, `|` or `^` in a file's name, or in an address's query, as commands of its own.
 * @param {string} target @param {NodeJS.Platform} [platform]
 */
export function opener(target, platform = process.platform) {
  if (platform === 'win32') return /^https?:\/\//i.test(target) ? ['rundll32', 'url.dll,FileProtocolHandler', target] : ['explorer.exe', target];
  return platform === 'darwin' ? ['open', target] : ['xdg-open', target];
}

/** What Saved is served by on the film's origin (pages.mjs): no project's id has a NUL in it. */
const SAVED_ORIGIN_ID = '\0saved';

/**
 * What saved.mjs answers, its refusals as the HTTP errors they are.
 * @template T @param {() => Promise<T>} fn @returns {Promise<T>}
 */
async function savedCall(fn) {
  try { return await fn(); } catch (e) {
    if (e instanceof SavedError) throw new HttpError(/** @type {number} */ (e.status), e.message);
    throw e;
  }
}

/**
 * A saved clip's picture, from the middle of what it shows: a page drawn with the changes made in it, a video's frame,
 * a still's own; a sound has none.
 * @param {string} root @param {string} base the project's folder as the pages are served (pageframes.mjs)
 * @param {{ src: string, time?: unknown, overrides?: unknown, size?: unknown }} clip @param {number} durationMs
 * @returns {Promise<Buffer | null>}
 */
async function clipPoster(root, base, clip, durationMs) {
  const kind = clipKind(clip.src);
  const from = Array.isArray(clip.time) && typeof clip.time[0] === 'number' ? clip.time[0] * 1000 : 0;
  const ms = durationMs > 0 ? from + durationMs / 2 : -1;
  /* a page is drawn by the plugin that knows how (plugin-hooks.mjs `derive`), laid out at the clip's size, as the film
     lays it out (a page without one of its own is the clip's `size`), with the changes made in it */
  if (kind === 'page') {
    const size = /** @type {{ w?: number, h?: number } | undefined} */ (clip.size);
    const look = { overrides: Array.isArray(clip.overrides) ? clip.overrides : null, size: size?.w && size?.h ? { w: size.w, h: size.h } : null };
    const params = new URLSearchParams({ ms: String(ms), w: '480' });
    for (const { value: derive } of await fromPlugins('derive')) {
      const made = typeof derive === 'function' ? await derive(root, { what: 'frame', path: clip.src, folder: base, folderOf: () => base, params, look }).catch(() => null) : null;
      if (made && 'picture' in made) return made.picture;
    }
    return null;
  }
  if (kind === 'video') return frame(root, clip.src, Math.max(0, ms), 480);
  if (kind === 'still') return poster(root, clip.src);
  return null;
}

/** A file in the app the system opens it with. */
/**
 * What a skills' list says of a connector (src/connector-list.mjs): a plugin whose mcp.json names a remote server, or a
 * program on this computer (an app's own), its id at the app's door and that server; nothing for anything else.
 * @param {import('../../src/skills.mjs').Skill} k
 */
function connectorOf(k) {
  const servers = Object.entries(k.mcpServers ?? {});
  const remote = servers.find(([, server]) => server.type === 'http');
  if (remote && remote[1].type === 'http') return { connector: connectorId(k.uid), mcpServers: { [remote[0]]: { type: 'http', url: remote[1].url } } };
  const program = servers.find(([, server]) => server.type === 'stdio');
  return program && program[1].type === 'stdio' ? { connector: connectorId(k.uid), mcpServers: { [program[0]]: { type: 'stdio', command: program[1].command } } } : {};
}

/** With acknowledgement, macOS reports whether Launch Services accepted the file. @returns {void | Promise<boolean>} */
function openFile(/** @type {string} */ file, acknowledge = false) {
  const [cmd, ...args] = opener(file);
  if (acknowledge && process.platform === 'darwin') {
    return new Promise((resolve) => { execFile(cmd, args, (error) => resolve(!error)); });
  }
  /* never `windowsHide`: Explorer opens the folder's window, or the file's app, hidden as it was asked to start */
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* nothing opens it */ }
}

/** The person's browser, at `url`. */
function systemBrowser(/** @type {string} */ url) {
  const [cmd, ...args] = opener(url);
  try { spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => {}).unref(); } catch { /* no browser to open */ }
}


/**
 * An example's folder on this computer, fetched when it is not (examples.mjs exampleFolder); what went wrong, as an
 * HTTP error, when it cannot be. @param {string} id
 */
async function exampleFolderHere(id) {
  try {
    return await exampleFolder(id, { home: studioHome(), fetchFolder: (address, into) => {
      /* a film shared in the Community, fetched from OpenFilm's service (no example is read from a repository) */
      const hosted = parseHosted(address);
      if (!hosted) throw new Error('There is no such example.');
      return fetchHostedProject(hosted, { library: into });
    } });
  } catch (e) {
    throw new HttpError(e instanceof FetchError ? e.status : 404, e instanceof Error ? e.message : String(e));
  }
}

/*
 * What a film's page reads of an example (its README, what plugins keep beside its pages, the pictures its README
 * shows) comes from a light copy of it (`<home>/cache/light`): those files alone, not the whole project, which can be a
 * gigabyte and kept the page's 说明 waiting for all of it (River, 2026-12-06: "点进去没有立刻加载"); its README's pictures
 * are fetched into it one by one as the page asks for them. Once its whole folder is here (做同款, an agent reading how
 * it is made), that is read instead.
 */
const EXAMPLE_KEPT_FOR = 24 * 60 * 60 * 1000;
/* a README in any language, and Studio's state a plugin shares (a board, the film's settings) with the files that open it */
const LIGHT_FILE = (/** @type {{ path: string, bytes: number }} */ file) => /^readme(?:\.[a-z0-9-]+)?\.md$/i.test(file.path)
  || ((file.path.startsWith(`${PROJECT_DIR}/`) || file.path.startsWith('.film/') || projectMarks().includes(file.path)) && file.bytes <= 8 * 1024 * 1024);
/** @type {Map<string, Promise<string>>} */
/** How far the cards being copied into the library are, by the name the page gave the asking.
 * @type {Map<string, { done: number, all: number }>} */
const cardsComing = new Map();
const lightFetches = new Map();
/** @type {Map<string, Promise<string>>} */
const fileFetches = new Map();

/** An example's folder in the cache `home` keeps (examples.mjs exampleFolder) when it is there; `fresh`: and not a day old. */
function exampleKept(/** @type {string} */ id, /** @type {string} */ home, fresh = true) {
  if (!/^[\w.-]+$/.test(id) || /^\.+$/.test(id)) return null;
  const dir = join(home, 'cache', 'examples', id);
  try { return (!fresh || Date.now() - statSync(dir).mtimeMs < EXAMPLE_KEPT_FOR) && isProjectFolder(dir) ? dir : null; } catch { return null; }
}
const exampleWhole = (/** @type {string} */ id) => exampleKept(id, studioHome());
const lightHome = () => join(studioHome(), 'cache', 'light');

/**
 * An example's light copy (or its whole folder, when that is here), fetched when it is not, as exampleFolderHere; one
 * kept from before is used at once, and fetched again behind it once it is a day old.
 */
function exampleLight(/** @type {string} */ id) {
  const whole = exampleWhole(id);
  if (whole) return Promise.resolve(whole);
  const kept = exampleKept(id, lightHome(), false);
  let going = lightFetches.get(id);
  if (!going) {
    going = exampleFolder(id, { home: lightHome(), fetchFolder: (address, into) => {
      const hosted = parseHosted(address);
      if (!hosted) throw new Error('There is no such example.');
      return fetchHostedProject(hosted, { library: into, only: LIGHT_FILE });
    } }).catch((e) => {
      throw new HttpError(e instanceof FetchError ? e.status : 404, e instanceof Error ? e.message : String(e));
    }).finally(() => { lightFetches.delete(id); });
    lightFetches.set(id, going);
    if (kept) going.catch(() => {});
  }
  return kept ? Promise.resolve(kept) : going;
}

/**
 * A file of an example, where it is on this computer: from its whole folder when that is here; a picture, recording
 * or sound (its README's) from its light copy, fetched into it alone the first time; anything else, or one too big to
 * fetch alone, from its whole folder, fetched then.
 */
async function exampleFile(/** @type {string} */ id, /** @type {string} */ path) {
  const whole = exampleWhole(id);
  if (whole) return inside(whole, path);
  if (README_MEDIA.test(path)) {
    const light = await exampleLight(id);
    const there = inside(light, path);
    if (existsSync(there)) return there;
    const address = (await listExamples().catch(() => [])).find((e) => e.id === id)?.url;
    const hosted = parseHosted(address);
    if (hosted) {
      const key = `${light}\0${path}`;
      let fetching = fileFetches.get(key);
      if (!fetching) {
        fetching = fetchHostedFile(hosted, path, light, { maxBytes: 200 * 1024 * 1024 }).finally(() => { fileFetches.delete(key); });
        fileFetches.set(key, fetching);
      }
      try { return await fetching; } catch (e) {
        if (!(e instanceof FetchError) || e.status !== 413) throw new HttpError(e instanceof FetchError ? e.status : 502, e instanceof Error ? e.message : String(e));
      }
    }
  }
  return inside(await exampleFolderHere(id), path);
}

/**
 * What `GET media?…&kept=1` answers: whether the poster or the frame asked for is made already, its file unchanged.
 * Asked while the film plays, when nothing may be made for it (lib/media-queue.ts showKept).
 * @param {string | null} what @param {() => Promise<unknown>} read the picture, an error when it would have to be made
 */
async function madeAlready(what, read) {
  return (what === 'poster' || what === 'frame') && await read().then(Boolean, () => false);
}

/** A poster's or frame's type by its first bytes: a page's poster drawn clear is a WebP, a clear picture's a PNG. */
function pictureType(/** @type {Buffer} */ bytes) {
  const head = bytes.subarray(0, 4).toString('latin1');
  return head === 'RIFF' ? 'image/webp' : head === '\x89PNG' ? 'image/png' : 'image/jpeg';
}

/** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {string} root @param {string} rel @param {URL} url */
async function sendPlayback(req, res, root, rel, url) {
  if (clipKind(rel) !== 'video') throw new HttpError(400, 'path: a video file');
  const asked = Number(url.searchParams.get('height'));
  const height = PROXY_HEIGHTS.includes(asked) ? asked : readPrefs().proxies.height;
  if (req.method === 'POST') return json(res, 200, { ...await ensurePlayback(root, rel, height), height });
  return sendMedia(req, res, readyProxy(root, rel, height), { check: true });
}

/**
 * A folder's README.md (any case), or the one beside it in `lang` when it was written in that language too
 * (README.zh-CN.md, as GitHub's projects write them; else one of the language's family), and the languages there are.
 * An example's and a skill's description, read on its page.
 * @param {string} folder @param {string | null} lang
 */
async function readmeIn(folder, lang) {
  const names = await readdir(folder).catch(() => []);
  const name = names.find((n) => README.test(n));
  const written = names.flatMap((n) => { const m = /^readme\.([a-z]{2,3}(?:-[a-z0-9]{2,8})?)\.md$/i.exec(n); return m ? [{ name: n, language: /** @type {string} */ (m[1]) }] : []; });
  const asked = (lang ?? '').toLowerCase();
  const base = (/** @type {string} */ code) => code.split('-')[0];
  const pick = asked ? written.find((w) => w.language.toLowerCase() === asked) ?? written.find((w) => base(w.language.toLowerCase()) === base(asked)) : undefined;
  const shown = pick?.name ?? name;
  return {
    readme: shown ? { path: shown, text: await readFile(join(folder, shown), 'utf8').catch(() => ''), ...(pick ? { language: pick.language } : {}) } : null,
    languages: written.map((w) => w.language),
  };
}

/* what a README may show from its folder: pictures (no SVG, a page that can run), recordings and sounds */
const README_MEDIA = /\.(jpe?g|png|webp|gif|avif|svg|mp4|m4v|webm|mov|ogv|mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i;

/**
 * A picture, recording or sound in a folder by its path there, as it is on disk: none when the path names anything
 * else, leaves the folder, goes through a dot folder, or is a link out of it.
 * @param {string} folder @param {string} path @returns {string | null}
 */
function mediaInFolder(folder, path) {
  const names = path.split('/');
  if (!README_MEDIA.test(path) || /[\0\\]/.test(path) || names.some((n) => !n || n.startsWith('.'))) return null;
  try {
    const root = realpathSync(folder), file = realpathSync(join(folder, ...names));
    return file.startsWith(root + sep) ? file : null;
  } catch { return null; }
}

/**
 * A picture or a video from this computer, a range answered as one (a preview is seeked in); none: 404.
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {string | null | undefined} file
 */
function sendMedia(req, res, file, { keep = false, check = false } = {}) {
  if (res.destroyed) return;
  if (!file || !existsSync(file) || !statSync(file).isFile()) throw new HttpError(404, 'no such file');
  const { size, mtimeMs } = statSync(file);
  /* `keep`: a picture that changes only with its file (a skill's cover, an example's poster) is kept by the browser
     an hour, and then only asked whether it changed */
  const tag = `"${size.toString(36)}-${Math.round(mtimeMs).toString(36)}"`;
  /* `check`: one that may be drawn again in place (the library's pictures): kept, but asked about each time */
  const kept = keep ? { etag: tag, 'cache-control': 'private, max-age=3600' } : check ? { etag: tag, 'cache-control': 'private, no-cache' } : {};
  if ((keep || check) && req.headers['if-none-match'] === tag) { res.writeHead(304, kept); res.end(); return undefined; }
  const type = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.ogv': 'video/ogg',
    '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.qta': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.weba': 'audio/webm',
  }[extname(file).toLowerCase()] ?? 'application/octet-stream';
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  const [from, to] = range ? [range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2])), range[2] && range[1] ? Math.min(size - 1, Number(range[2])) : size - 1] : [0, size - 1];
  /* A file made shorter, or a proxy's old offset, asks past its end. The film host answers 416 to the same request:
     without it a 206 goes out with a negative content-length, and the stream's ERR_OUT_OF_RANGE leaves the request
     hanging. */
  if (range && (from > to || from >= size)) {
    res.writeHead(416, { 'content-range': `bytes */${size}`, 'accept-ranges': 'bytes' }).end();
    return undefined;
  }
  res.writeHead(range ? 206 : 200, { 'content-type': type, 'content-length': to - from + 1, 'accept-ranges': 'bytes', ...kept, ...(range ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}) });
  if (size === 0) { res.end(); return undefined; }
  /* A cancelled preview is normal: pipeline closes its file; its callback deliberately ignores the error. */
  pipeline(createReadStream(file, { start: from, end: to }), res, () => {});
  return undefined;
}
