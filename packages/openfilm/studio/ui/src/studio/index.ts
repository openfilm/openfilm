/**
 * `openfilm/studio`: what a plugin's element in Studio's page reaches of Studio, the same for OpenFilm's own plugins
 * and anyone's (packages/openfilm/plugins/README.md). It is named by the page's import map (studio/ui/workbenches.ts),
 * so a module loaded into the page imports it by that name, and it needs no framework: `openfilm/studio/react` is the
 * same for React.
 *
 * What it gives: the project shown, as a value that is told when it changes (`project`), with its film read and written
 * as the edit does; the toast; Settings opened; the app's chat pointed at (`chat`, in the desktop app); the app's
 * commands (`onCommand`); files put into another plugin's workbench (`addTo`) and what one's own takes (`provide`);
 * the person sent to a thing of the project by its link (`open`: `film.html#<clip>`, `film.html#t=12.5`, a file), shown
 * by the workbench that claims its file (`provide`'s `opens` and `show`), and a link read (`links`);
 * buttons on the top bar (`topBar`); the blocks its workbench is laid out in, drawn where Studio places them (`blocks`);
 * a plugin's own server routes and events (`pluginApi`, lib/plugin-api).
 *
 * It is read from the shell's frame (shell/frame) and kept apart from it; the frame itself and what a workbench tells it
 * (`Frame`, `Wiring`, below) are given as they are, the wiring still naming the edit's library panes (the film plugin's
 * to bring as panes of its own), and may change with any version; the rest changes only with `version`.
 */
import { askToConnect } from '@/lib/service-connect';
import { FIRST_LINE, openPlugins } from '@/lib/plugins-window';
import { api, projectEvents, type MediaMade } from '@/api';
import { refreshSaved } from '@/lib/saved';
import { assetLibrary } from '@/lib/asset-library';
import { markUsed } from '@/lib/library-wall';
import { connectPartTabs } from '@/lib/part-tabs';
import { studioHost, type StudioCommand, type StudioRef } from '@/lib/host';
import { readReference, type Reference, type ReferenceCard, type ReferenceImage, type ReferenceSelection } from '@/lib/references';
import { OWN_KIND_OWNER, referenceOf } from '@/lib/own-references';
import type { MediaSources, WorkspaceResource } from '@/lib/workspace-resources';
import type { ImportProgress } from '@/components/MediaPool';
import type { SettingsPlace, SettingsSection } from '@/components/settings/SettingsModal';
import { pluginApi, type PluginApi } from '@/lib/plugin-api';
import { frames, frameStore } from '@/shell/frame';
import { OPEN_SETTINGS_EVENT } from '@/components/settings/use-settings';
import { historyApi } from '@/lib/project-history';
import { addTo, editorHelps, onCommand, open, provide, topBarTools, type EditorHelp, type TopBarTool, type Workbench, type WorkbenchCommand } from './hub';
import { blockKey, drawing, mountOf, shownBlocks } from './blocks';
import { boxOf, parseLink, timeOf } from '@/lib/links';

/** The version of this interface: a change that breaks a plugin written for it comes with a new one. */
export const version = 1;
export { keepsakeScope, offerKeepsakes, watchKeepsakeScope } from '@/lib/keepsakes';
export { keepsakeFields, type KeepsakeEvidence } from '../../../server/keepsake-facts.mjs';

/**
 * A link read, as every workbench's `show` is given one (lib/links): `parse` its file and what after `#` (null: it
 * names nothing in the project); of that, `time` the moment (`{ at }`) or the stretch (`{ start, end }`) of `t=`, and
 * `box` the part of the picture of `xywh=` (in the picture's pixels), each null when the link has none. An element's
 * id is the fragment itself. A plugin reads its links with these, so they mean the same in every workbench.
 */
export const links = { parse: parseLink, time: timeOf, box: boxOf };
/** A link of the project's read: what it points at (`links.parse`, by its own name). */
export { parseLink };

export type { ImportProgress, MediaSources, PluginApi, SettingsSection, TopBarTool, Workbench, WorkbenchCommand };
export { openingTitleBox, openingTitleVars, type OpeningTitle } from './opening-title';
/** A file of the project, as Studio lists it: its path in the project's folder, its kind, and what is known of it. */
export type ProjectFile = WorkspaceResource;
/** How a file of the project was made by a service (`openfilm media get`): the words it was asked with, who made it. */
export type FileMade = MediaMade;
/** What is followed through a video, and where it is found (`filmApi.follow`). */
export type { FollowEnd, FollowPlace, FollowRegion, FollowWhat } from '@/api';
export type { Reference, ReferenceCard, ReferenceImage, ReferenceSelection };
/** A part of the picture, in the stage's pixels (x, y, width, height). */
export type { StageBox } from '@/lib/host';
/** Studio's own things as its own code names them (lib/host.ts StudioRef: a file, an example, a voice); `chat` takes them too. */
export type Ref = StudioRef;
/** What the app asks Studio to show. */
export type Command = StudioCommand;

/** The project shown, as a plugin sees it. The same value until something in it changes. */
export interface ProjectState {
  id: string;
  name: string;
  /** Its folder on this computer. */
  folder: string;
  /** The address its files are served from, ending in `/`: `film.html` and every file beside it, by its path. */
  film: string;
  /** Its media and its pages, as the library lists them (empty until they are listed). */
  files: readonly ProjectFile[];
  /** How its files were made, by path (only those a service made). */
  made: Readonly<Record<string, FileMade>>;
  /** Where a file's bytes, its poster and its waveform are read from. */
  sources: MediaSources;
  /** The workbench shown, by its name (`cut`, `canvas`, a plugin's); null: none is. */
  shown: string | null;
  /** The app's chat beside the project, in an app with one: open or not, and the way to open or fold it. */
  chat: { open: boolean; toggle: () => void } | null;
}

/** A project, read and written. */
export interface Project {
  readonly id: string;
  /** The project as it is now; null until Studio has read it. */
  get(): ProjectState | null;
  /** Be told each time `get()` changes; returns the way to stop. */
  subscribe(listener: () => void): () => void;
  /** Bring files from this computer into the project, under `into` (`assets`); resolves with where each landed. */
  importFiles(files: readonly File[], options?: { into?: string; onProgress?: ImportProgress }): Promise<string[]>;
  /** Open the library on a file of the project, the file pointed out there. */
  showFile(path: string): void;
  /** A file of the project put in the trash. */
  removeFile(path: string): Promise<void>;
  /** A file of another project (`from`, its id) brought into this one; resolves with where it landed. */
  fileFrom(from: string, path: string): Promise<string>;
  /** A thing of Saved (its `saved/` path) used here: a file imported (its place), or a bundle's files brought in. */
  takeSaved(path: string): ReturnType<typeof api.takeSaved>;
  /** The same thing ready to be shown in this project's film before it goes in; nothing of the project changes. */
  tryOut(path: string): ReturnType<typeof api.tryOut>;
  /**
   * A file of the Library used here as `takeSaved` uses one, and noted there as in this film (`link`: kept where it is,
   * on another disk; `as`: a sound that is the film's music, or an effect).
   */
  bringSaved(path: string, how?: { link?: boolean | undefined; as?: 'music' | 'sfx' | undefined }): Promise<Awaited<ReturnType<typeof api.takeSaved>>>;
  /**
   * Its clips (by id), clips together (a group; `whole`: to go in as one where taken, a preset) or files put in Saved,
   * `into` a place of it (a `saved/` path); resolves with where each landed. Every place showing Saved reads it again.
   */
  save(what: Parameters<typeof api.save>[1]): Promise<string[]>;
  /**
   * One of its clips worked on, on this computer (studio/server/clip-tools.mjs): trimmed (`trim`), its sound taken out
   * (`audio`), cropped (`crop`), cut at its shots (`shots`), joined to the clip that continues it (`join`); resolves
   * with the files made (and, for its shots, where each starts).
   */
  clipTool(body: ClipToolAsk): ReturnType<typeof api.clipTool>;
}

/** What a clip tool is asked (`project(id).clipTool`): the tool, the clip's path, and what that tool takes. */
export type ClipToolAsk = Parameters<typeof api.clipTool>[1];

/** The frame of the project `id`: its page's, in front or kept behind it (lib/page-front). */
const frameOf = (id: string) => frames.get(id);

type Frame = NonNullable<ReturnType<typeof frameStore.get>>;
/** What a project's state is made from; the same inputs make the same value. */
const inputsOf = (frame: Frame) => [
  frame.loaded, frame.listing, frame.mediaMade, frame.mediaSources, frame.showing, frame.chat,
] as const;

/** The project's state from its frame; `was`, the last one made, gives its list of files while the listing is the same. */
function stateOf(id: string, frame: Frame, was: { inputs: ReturnType<typeof inputsOf>; state: ProjectState | null } | null): ProjectState | null {
  const { loaded, listing } = frame;
  if (!loaded) return null;
  return {
    id, name: loaded.project.name, folder: loaded.project.path, film: loaded.folder,
    files: was?.state && was.inputs[1] === listing ? was.state.files : listing ? [...listing.files, ...listing.pages] : [],
    made: frame.mediaMade, sources: frame.mediaSources,
    shown: frame.showing,
    chat: frame.chat ?? null,
  };
}

const projects = new Map<string, Project>();

/** The project `id`: the same object each time it is asked for. */
export function project(id: string): Project {
  const known = projects.get(id);
  if (known) return known;
  /* the last value of this project, kept while another is shown (a workbench is taken down a moment after) */
  let kept: { inputs: ReturnType<typeof inputsOf>; state: ProjectState | null } | null = null;
  const get = () => {
    const frame = frameOf(id);
    if (!frame) return kept?.state ?? null;
    const inputs = inputsOf(frame);
    if (!kept || inputs.some((input, i) => !Object.is(input, kept!.inputs[i]))) kept = { inputs, state: stateOf(id, frame, kept) };
    return kept.state;
  };
  const made: Project = {
    id,
    get,
    subscribe: (listener) => {
      let was = get();
      return frames.subscribe(() => { const now = get(); if (now !== was) { was = now; listener(); } });
    },
    importFiles: async (files, options = {}) => {
      const frame = frameOf(id);
      if (!frame) throw new Error(`Project ${id} is not the one shown.`);
      return frame.onImport([...files], options.into ?? 'assets', options.onProgress ?? (() => {}));
    },
    showFile: (path) => { frameOf(id)?.showFile(path, true); },
    removeFile: async (path) => { await api.removeFile(id, path); },
    fileFrom: (from, path) => api.fromProject(id, from, path),
    takeSaved: (path) => api.takeSaved(id, path),
    tryOut: (path) => api.tryOut(id, path),
    bringSaved: async (path, how = {}) => {
      const { taken } = await assetLibrary.add(id, path, how.link ? 'link' : 'copy', how.as) as { taken: Awaited<ReturnType<typeof api.takeSaved>> };
      markUsed([path], id, true);
      return taken;
    },
    save: async (what) => { const paths = await api.save(id, what); refreshSaved(); return paths; },
    clipTool: (body) => api.clipTool(id, body),
  };
  projects.set(id, made);
  return made;
}

/** Say something in the toast at the foot of the page (`error`: as an error). */
export function toast(message: string, options: { error?: boolean } = {}): void {
  const shown = frameStore.get()?.toast;
  if (options.error) shown?.showError(message); else shown?.show(message);
}

/** Open OpenFilm's Settings, on one of its sections (`models`: the services that make media; `storage`: General's Storage page). */
export function openSettings(section: SettingsPlace = 'account'): void {
  const frame = frameStore.get();
  /* a project's page: its frame's Settings; the home (its Community): the page's own, told by an event (use-settings) */
  if (frame) frame.setSettingsOpen(section);
  else window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: section }));
}

/**
 * Connect a service: Settings → Services opens with its card, where its key is pasted or its account signed in to
 * (`openfilm` for the person's OpenFilm account, which runs models with credits). What a model menu's greyed line asks.
 */
export function connectService(provider: string): void {
  askToConnect(provider);
  openSettings('models');
}

/**
 * Open the Community, on one of its places (`plugins`, with `sub` one kind of them: `services`, the services that
 * make media with the person's own key; `models`, the models that run on this computer). In Studio in a browser it
 * says what the desktop app adds instead.
 */
export function openCommunity(line: string = FIRST_LINE, sub: string | null = null): void {
  openPlugins({ line, sub });
}

/** Open the Community's publish form for this project. */
export { askShareFilm as shareFilm } from '@/lib/community-share';

/** Open a plugin's own settings (its button at the top bar's right opens the same window), by its id. */
export { openPluginSettings } from '@/lib/plugin-settings';

/* Studio's own things, as its own code names them: made into references here, as anyone's are given */
const ownKind = (value: unknown): value is StudioRef =>
  !!value && typeof value === 'object' && !('facts' in value) && (value as { kind?: unknown }).kind as string in OWN_KIND_OWNER;

/** A reference as a plugin gave it, or one of OpenFilm's own things made into one; null (and a warning) when it is not one. */
function asReference(value: Reference | StudioRef | null | undefined): Reference | null {
  if (!value) return null;
  if (ownKind(value)) return referenceOf(value);
  const owner = typeof (value as Reference).owner === 'string' && (value as Reference).owner ? (value as Reference).owner : 'plugin';
  const read = readReference(value, owner);
  if ('error' in read) { console.warn(`openfilm/studio chat: ${read.error}`); return null; }
  return read.reference;
}

/** A selection as a plugin gives it (its things selected, the stretch marked, where the person is). */
function asSelection(given: ReferenceSelection): ReferenceSelection {
  return {
    projectId: given.projectId,
    refs: (given.refs ?? []).flatMap((ref) => asReference(ref) ?? []),
    range: asReference(given.range ?? null),
    moment: asReference(given.moment ?? null),
  };
}

/**
 * The app's chat, in an app that has one (the desktop app); in a browser each is undefined. A thing is given to it as
 * a reference (lib/references, plugins/README.md References): its link, its pill's words and mark, its card, what the
 * agent is told of it. `refer`: put in the message being written (`instead` of one there: in its place, as a box moved on
 * the picture); `unrefer`: taken out of it again. `select`: what is
 * selected now, the stretch marked and where the person is (the chat's "@current selection", "@current range",
 * "@current time"). `hover`: what the pointer is over (null: nothing), whose pills the chat lights. `ask`: words for the
 * chat with references, sent when the person sends them.
 */
export const chat: {
  readonly refer: ((reference: Reference | Ref, instead?: Reference | Ref) => void) | undefined;
  readonly unrefer: ((reference: Reference | Ref) => void) | undefined;
  readonly select: ((selection: ReferenceSelection) => void) | undefined;
  readonly hover: ((reference: Reference | Ref | null) => void) | undefined;
  readonly ask: ((request: { text: string; refs: ReadonlyArray<Reference | Ref> }) => void) | undefined;
} = {
  get refer() {
    const refer = studioHost?.refer;
    return refer && ((value: Reference | Ref, instead?: Reference | Ref) => {
      const reference = asReference(value), was = instead ? asReference(instead) : null;
      if (reference) refer(reference, ...(was ? [was] : []));
    });
  },
  get unrefer() {
    const unrefer = studioHost?.unrefer;
    return unrefer && ((value: Reference | Ref) => { const reference = asReference(value); if (reference) unrefer(reference); });
  },
  get select() {
    const select = studioHost?.onSelection;
    return select && ((selection: ReferenceSelection) => select(asSelection(selection)));
  },
  get hover() {
    const hover = studioHost?.onHover;
    return hover && ((value: Reference | Ref | null) => hover(asReference(value)));
  },
  get ask() {
    const ask = studioHost?.ask;
    return ask && ((request: { text: string; refs: ReadonlyArray<Reference | Ref> }) => ask({ text: request.text, refs: request.refs.flatMap((ref) => asReference(ref) ?? []) }));
  },
};

/** Buttons on the top bar, drawn before the workbench switch: `owner`'s (a plugin's id) in place of those it put there before; null takes them off. */
export const topBar = {
  set(owner: string, bar: { tools: readonly TopBarTool[] } | null): void { topBarTools.set(owner, bar?.tools ?? null); },
};

/**
 * More of how an editor is used, in its help (the dialog its "?" and the ? key open), under what its plugin says of it:
 * `help.set(editor, draw)`, `draw(into)` filling the element it is given and returning the way to take it out; null
 * takes it away.
 */
export const help = {
  set(editor: string, draw: EditorHelp | null): void { editorHelps.set(editor, draw); },
};

/**
 * The blocks a workbench is laid out in (its plugin's openfilm.json `blocks`): Studio arranges them with the page's own
 * (the chat, the library) and those of other workbenches, and the workbench draws each into its place. `owner` is the
 * workbench that declares the block (its element's `plugin`), `id` the block's.
 * - `slot(owner, id)`: the place to draw the block in, an element that is the same one for the page's life. Studio puts
 *   it wherever the block is in the arrangement shown (and takes it out while the block is not in it); what is drawn
 *   in it stays drawn.
 * - `draw(owner, id)`: say the block is drawn; returns the way to say it no longer is. Studio lays out a slot for a
 *   block only while it is drawn.
 * - `shown(owner, id)`: whether it is in the arrangement shown now, and visible; `subscribe(listener)` is told when that
 *   changes (returns the way to stop).
 * - `open(owner, id, open)`: show or hide it in the arrangement shown, as the person does from the layout's menu.
 */
export const blocks = {
  slot(owner: string, id: string, projectId = ''): HTMLElement { return mountOf(owner, id, projectId); },
  draw(owner: string, id: string, projectId = ''): () => void { return drawing(owner, id, projectId); },
  shown(owner: string, id: string, projectId = ''): boolean { return shownBlocks.get().has(blockKey(owner, id, projectId)); },
  subscribe(listener: () => void): () => void { return shownBlocks.subscribe(listener); },
  open(owner: string, id: string, open: boolean): void { frameStore.get()?.openBlock(owner, id, open); },
};

/**
 * `pluginApi(id)`: the routes the plugin `id`'s `server.mjs` answers under `/api/plugins/<id>/…`, called from the page as
 * Studio's own requests are (`get`, `post`, `put`, `patch`, `delete`, each with the route's path), and what its server
 * code tells the project's pages (`events(projectId, listener)`).
 */
export { addTo, onCommand, open, pluginApi, provide };

/**
 * The plugins' actions (src/actions.mjs): `actions.list(projectId)`, what there are for a project now; and
 * `actions.run(projectId, '<plugin>.<action>', input, { confirmed })`, one run as an agent's tool or a command runs it,
 * its answer (`{ ok, lines, data?, said }`). One that spends or sends runs once the person agreed (`confirmed`).
 */
export { actions, type ActionAnswer, type ActionInfo } from '@/lib/actions';

/**
 * A plugin's own words, in each language it has: `files`, its `i18n/<language>.json` by path (as a bundler's glob
 * gives them, `import.meta.glob('../i18n/*.json', { eager: true, import: 'default' })`), said then as
 * `plugin.<id>.<key>` in the person's language (`useT` in `openfilm/studio/react`), English where one lacks a word.
 */
export { addPluginWords, currentLanguage, lookup } from '@/i18n';
/** What a reference's words are made of, as the chat says them: a moment as a clock (`0:15.4`), a link as a reference's id. */
export { references } from '@/lib/references';

/** The one rule for names and uids (src/plugin-rules.mjs): a plugin's, a skill's, a workbench's, an action's. */
export { isName, isUid } from '../../../../src/plugin-rules.mjs';

/**
 * The services the person has and their models are `useProviders` (`openfilm/studio/react`); a local model's size,
 * `sizeText`. What making media with a model is asked is `openfilm/make` (lib/make).
 */
export type { ProvidersState } from '@/lib/providers';
export { sizeText } from '@/lib/local-models';
/**
 * The models a person picks from, one per model whoever runs it, and how each is paid (lib/models): what a place makes
 * with (`resolvePick`: its own pick, else what the kind is made with now), the pick that runs a model a way (`pickOf`),
 * and a model's key (`keyOf`). The tag and menu that show them are `ModelTag` and `ModelMenu` (`openfilm/studio/ui`).
 */
export { BUILT_IN_SERVICES, COMES_WITH, CREDITS, connectOf, keyOf, madeWithOf, makerName, menuGroupsOf, modelsOf, otherWayOf, pickOf, resolvePick, shownPickOf, wayOf } from '@/lib/models';
export type { CatalogModel, MadeWith, MenuModel, Pays, Pick as ModelPick, Way } from '@/lib/models';
/** What a run would cost before it runs, and that in words ("30 credits", "Billed by Google", "Free"). */
export { quoteMedia, quoteWords, type MediaQuote } from '@/lib/quote';
/** The project's files: a file's kind by its path, and a sound's waveform (its peaks, read once and kept; made even). */
export { loadWavePeaks, resourceKindOf } from '@/lib/workspace-resources';
export { normalizeWavePeaks } from '@/lib/waveform-columns';
/** A file dragged between Studio's panes (the library, a workbench) or from the computer, and what is said of it. */
export * from '@/lib/resource-drag';
export { inNameOrder } from '@/lib/media-drop';
/** The voices to speak with, as the library lists them: who each is, a sample of it, its language and its look. */
export { languageOf, sampleUrl, voiceLook, type LibraryVoice, type LibraryVoices, type VoiceAccess, type VoiceSpeech } from '@/lib/library-voices';
export type { PrivateVoice } from '@/lib/private-voices';
/** A video the page cannot decode (`cannotDecode`), and its playable copy made (`prepareVideoCopy`). */
export { cannotDecode, prepareVideoCopy } from '@/lib/video-playback';

/**
 * Words written by the person's own agent, the one they talk to in the app's chat: `agentWrite(projectId, prompt,
 * inputs, model?, attachments?, light?)` → `{ text }` (`light`: quick work, at its lightest thinking), and `agentWriteStream(…, onDelta, signal?)` as it writes; refused (409,
 * code `no-agent`) where there is none (a browser's Studio). What may go with it: WRITING_ATTACHMENT_ACCEPT,
 * WRITING_ATTACHMENT_LIMIT, writingAttachmentKind (src/writing-attachments.mjs).
 */
export const agentWrite = api.agentWrite;
export const agentWriteStream = api.agentWriteStream;
export { WRITING_ATTACHMENT_ACCEPT, WRITING_ATTACHMENT_LIMIT, writingAttachmentKind } from '../../../../src/writing-attachments.mjs';

/**
 * Something made with the person's services in the project at `folder`, as `openfilm media get <verb>` makes it: answered
 * once it is made with its receipt (`receiptOf`, `openfilm/make`, reads it), or why not; `pick` its service and model,
 * `yes` when the person asked for it themselves (a video asks them first otherwise); `signal` stops it.
 */
export const makeMedia = api.make;
/** What a refused request of Studio's (or a plugin's route) rejects with: its `status`, and what was said with it. */
export { ApiError } from '@/api';
/**
 * The desktop app's writing model, when Studio is in it (null elsewhere): its composer's model picker (`Picker`) and the
 * model picked for the next writing (`selection()`), which the agent's writing is asked with.
 */
export const writingModel = {
  get Picker() { return studioHost?.canvasWriting?.Picker ?? null; },
  selection: () => studioHost?.canvasWriting?.selection() ?? null,
};
/** Whether Studio is in the desktop app (its window, its chat), not in a browser. */
export const inApp = Boolean(studioHost);

/**
 * The desktop app around Studio, when it is in one (null in a browser), as lib/host.ts says it: whether it has agents,
 * its chat's `ask`, its tabs (a project's tab says it is working, exporting, making), its folder picker…; and what a
 * drag into its chat carries (STUDIO_REF_TYPE).
 */
export { studioHost as appHost, STUDIO_REF_TYPE, type HostTab } from '@/lib/host';
/**
 * The keys: the person's keymap and what a press does (`keyAction`, `currentKeymap`, `currentKeyPrefs`, `MAC`), and
 * a key's words (`comboOf`, `hintOf`, `parseCombo`, `shortcutHint`), by an action's id (`ActionId`: the editor's own,
 * or one a plugin's manifest declares in its `shortcuts`, as `KeyTable` says them); and the keymap a table makes in
 * each scheme (`keyTableOf`, `schemeKeymap`, `customKeymap`, `actionOf`, `conflictOf`), so a plugin's tests check
 * its own keys as the editor reads them.
 */
export { MAC, currentKeyPrefs, currentKeymap, keyAction } from '@/lib/keymap-store';
export {
  actionOf, comboOf, conflictOf, customKeymap, hintOf, isCombo, keyTableOf, parseCombo, platformCombo, schemeKeymap,
  type ActionId, type Binding, type DeclaredKeys, type FixedKey, type KeyAction, type Keymap, type KeyTab, type KeyTable,
} from '@/lib/keymap';
export { shortcutHint } from '@/lib/shortcut-hint';
/**
 * A project's media read as the page can: one fetch at a time (`mediaFetch`, `mediaImage`; `useMediaImages` in
 * openfilm/studio/react), a picture tried again (`retryImage`), a sound's waveform as columns (`waveformColumns`,
 * `waveBarPx`), its level as a meter shows it (`channelLevel`, `holdPeak`, `meterPosition`…).
 */
export { mediaFetch, mediaImage } from '@/lib/media-queue';
export { frameQueue } from '@/lib/frame-queue';
export { retryImage } from '@/lib/retry-image';
export { waveBarPx, waveformColumns } from '@/lib/waveform-columns';
export { METER_FLOOR_DB, METER_MARKS, channelLevel, fallTo, formatDb, holdPeak, meterPosition, type HeldPeak } from '@/lib/audio-levels';
/** A project's files, as its library lists them: their kinds, facts, sizes and lengths said, a proxy's state, a source of one. */
export {
  factsOfProbe, formatClipDuration, formatFileSize, proxyText, srcHitsAsset, type MediaListing, type WorkspaceResourceKind as ProjectFileKind,
} from '@/lib/workspace-resources';
/**
 * Another project opened by its id (`openProject`); a history event that put the folder's files back
 * (`historyMoved`); where Saved's files are read from (`savedSources`), a thing put there (`saveToEntry`); a folder
 * picked on this computer (`pickFolder`, in the desktop app).
 */
export { keepPages, openProject, showProjectHere } from '@/lib/navigate';
/* a project's parts as tabs (a film's timelines): which is in front, what an agent's turn does to them (lib/part-tabs) */
export {
  askChat, holdPart, partsSwapped, setPartTabs, showPart, type PartAgentMark, type PartAim, type PartAimBy, type PartTab, type PartTabShown, type PartTabState, type PartTabWords, type PartTabsShown, type PartTurn,
} from '@/lib/part-tabs';
/* what the parts' record watches and says with: the turns' writes as Studio's journal tells them, and the page's toast */
connectPartTabs({
  watch: (owner, wrote) => projectEvents(owner, (event) => { if (event.type === 'writes' && event.writes.length) wrote(event.writes); }),
  say: (text, action) => frameStore.get()?.toast.show(text, action),
});
export { pageInFront } from '@/lib/page-front';
export { historyMoved } from '@/lib/project-history';
export { savedSources } from '@/lib/saved';
export { presetsPack } from '@/lib/own-packs';
export { revealInLibrary } from '@/lib/library-reveal';
export { speakWords, type WordsToSpeak } from '@/lib/speak-words';
export { saveToEntry, useLibraryPlaces } from '@/lib/library-places';
export const pickFolder = api.pickFolder;
/**
 * The project's frame as the shell lays it out (`Frame`), and what a workbench tells it (`Wiring`, published with
 * openfilm/studio/react `usePublishWiring`): its picture's reload, the files it uses, its top bar, its blocks' sizes,
 * and what the library's panes do with it. A block's place and size (`BlockPlace`, `DockRect`, `BlockRoom`,
 * `BlockSizer`) and the blocks attached to it (`attachedBlocks`, `blockKey`), of a project's page and the conversation
 * whose element draws them (`blockScope`).
 */
export type { Frame, Wiring } from '@/shell/frame';
export { attachedBlocks, blockKey, blockScope } from './blocks';
export type { BlockPlace } from '@/lib/workspaces';
export type { DockRect } from '@/lib/workspace-dock';
export type { BlockRoom, BlockSizer } from '@/lib/workspace-preview';

/**
 * What Studio tells the pages of a project as it happens (`projectEvents(id, listener)`: the film or its files changed,
 * a version, an export…), and whether the page is connected to it now (`studioConnection`); a project's files as listed
 * (`ProjectListing`); what a thing of Saved used here answers (`SavedTaken`, `project(id).takeSaved`).
 */
export { projectEvents, studioConnection, type Listing as ProjectListing } from '@/api';
export { onProjectCoverChange } from '@/lib/projects-page';
export type SavedTaken = Awaited<ReturnType<typeof api.takeSaved>>;


/**
 * OpenFilm's library as the assets drawer shows it (lib/library): its items (`LibraryItem`; `useLibraryIndex` in
 * openfilm/studio/react), one by its id, its path or the folder a project keeps it in (`itemByCid`, `builtInItem`,
 * `libraryItemByFolder`; `librarySoundByFile`), its name in the person's language (`nameOf`), its files (`libraryUrl`, `pageUrl`, `posterUrl`,
 * `previewUrl`, `templatePreviewUrl`), a drag of it (`libraryDragItem`), what the person added (`inLibrary`, `setAdded`;
 * `useLibraryAdded`); `BUILT_IN`, where Saved names it; the text component and its first words (`TEXT_COMPONENT`,
 * `defaultTextWords`), the words a style is shown with (`sampleWords`), what a title that is a page of its own says in a film (`titleInFilm`). The library drawer's: what a workbench does with a thing of it (`LibraryActions`), and making a
 * thing with a model from it (asset-generation: `GenerationActions`, a slot's state, its prompt and file).
 */
export {
  BUILT_IN, TEXT_COMPONENT, builtInItem, defaultTextWords, inLibrary, itemByCid, libraryDragItem, libraryItemByFolder, librarySoundByFile, libraryUrl, nameOf, pageUrl,
  posterUrl, prepareLibraryItem, prepareTemplatePreview, previewUrl, sampleWords, setAdded, templatePreviewUrl, type LibraryIndex, type LibraryItem,
} from '@/lib/library';
export { titleInFilm } from '@/lib/title-page';
export type { LibraryActions } from '@/components/library/LibraryDrawer';
export { handKey, type FilmHand, type FilmShot, type FilmUse, type HandCarried, type HandKind, type HandNo, type HandPut, type HandThing, type HandWhere } from '@/lib/film-hand';
export {
  GENERATION_VERBS, generationDesign, generationFile, generationPrompt, type GenerationActions, type GenerationInput, type GenerationStatus,
} from '@/lib/asset-generation';

/*
 * What the editor's places take (studio/parts: what a plugin's page module fills as it is activated), and what such a
 * plugin's page side builds on beside the rest of this module: Studio's calls a project's work asks (`projectCalls`),
 * which browser the page runs in, the shape of a thing of the library on the picture (`libraryBox`), a key press as
 * the editor reads it (`KeyPress`, `letterOf`), a file of the project as the chat names it, a text file's words whatever letters it is in, the person's saved text looks, the picture with none of their own,
 * a version of the project as its history keeps it, a length as a clock says it, and the Library's look grades.
 */
export { partNow, partsAll, provideParts, usePart, onParts, type PartName, type Parts } from './parts';
export { projectCalls, chromiumBased } from './base';
export { libraryBox, isClipMotion, fromLibrary, type Grade, type LibraryNames } from '@/lib/library';
export * from '@/lib/key-press';
export { fileRef, frameUrl, stillUrl } from '@/lib/file-refs';
export { lettersOf } from '@/lib/file-words';
export { referenceOf } from '@/lib/own-references';
export { useSavedLooks, type SavedLook } from '@/lib/saved-looks';
export { useBeautyPresets, type BeautyPreset, type BeautyPresetsStore } from '@/lib/beauty-presets';
export { colorPresetFile, useColorPresets, type ColorPreset, type ColorPresetInput, type ColorPresetsStore } from '@/lib/color-presets';
export { PLAIN } from '@/lib/plain-picture';
export { formatDuration } from '@/lib/duration';
export type { VersionPreview } from '@/lib/project-history';
/** A version of the project as its history shows it: its read-only folder and what the plugins show of it. */
export const historyPreview = (id: string, commit: string) => historyApi.preview(id, commit);
export type { ProjectRead, SavedGroupClip, Project as ProjectRecord } from '@/api';
export type { Language } from '@/i18n';
