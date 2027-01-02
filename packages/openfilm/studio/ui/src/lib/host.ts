import React from 'react';
import { DESKTOP_TITLEBAR_HEIGHT } from './workspaces.ts';
import type { Reference, ReferenceSelection } from './references.ts';
import type { HeldFile } from './held-files.ts';
import type { CreatorPlatform } from '../components/library/social/model.ts';

export type { Reference, ReferenceCard, ReferenceImage, ReferenceSelection } from './references.ts';

/** A page of the web as it stood once it had drawn itself: what src/page-finds.mjs reads there (`PageSeen`) and finds in it. */
export interface HostWebPage {
  url: string; base?: string; title: string; meta: Record<string, string>; data: string[];
  pictures: { at: string; set?: string; w?: number; h?: number; box?: number; name?: string; link?: string }[];
  videos: { at?: string; poster?: string; length?: number; box?: number }[];
}

/**
 * A video taken apart (studio/server/watched.mjs): its shots in ms, a picture of each of the first `stills`
 * (`/api/watched/<id>/<n>.jpg`), its colours; `file`, where it is on this computer; one of the web until when, and
 * whether only its beginning was to be had.
 */
export interface HostWatched {
  id: string; title: string; page?: string; site?: string; by?: string;
  length: number; w: number; h: number; sound: boolean; shots: { at: number; for: number }[]; stills: number; colors: string[]; file: string; until?: number; part?: boolean;
}
/**
 * How far the playing of one is: what its page says of it, that something else is shown before it, how much of it was
 * seen (ms) with a small picture of now and then, that it is being taken apart.
 */
export type HostWatching =
  | { do: 'seen'; page: { url: string; title: string; site?: string; by?: string; cover?: string; length?: number } }
  | { do: 'before' | 'learning' } | { do: 'watching'; at: number; length: number; still?: string };
/** Why nothing came of it: no video there, one copy protected, one with no end, one its site did not play on, a page that did not come, given up. */
export type HostWatchWhy = 'none' | 'locked' | 'endless' | 'stopped' | 'away' | 'left';

/* ── the plan workbench's runner (plugins/plan): the shapes the desktop bridge says, restated (they are
   `RunState` / `Limits` of plugins/plan/src/lib/types.ts; change one, change the other) ── */

/** One worker of the plan's run: a task in a background session, with its heartbeat. */
export interface PlanRunWorker { task: string; runner: { kind: 'internal' | 'external' | 'person'; agent: string; sessionKey: string }; startedAt: string; heartbeatAt: string; state: 'working' | 'stalled' | 'offline' }
/** What the plan's run used, within the limits set for it (`0`: no limit of that kind). */
export interface PlanUsage { videos: number; dubs: number; tasks: number; minutes: number; fails: number; spent: number }
/** One automatic run of the plan: what ran, what it used, what it asks of the person. */
export interface PlanRun {
  id: string;
  plan: string;
  mode: 'human' | 'parallel' | 'auto';
  startedAt: string;
  endedAt?: string;
  limits: PlanLimits;
  usage: PlanUsage;
  workers: PlanRunWorker[];
  queue: string[];
  done: Array<{ task: string; at: string; auto: boolean; reviewed: boolean }>;
  pendingReview: string[];
  asks: string[];
  dryRun?: string[][];
  events: Array<{ at: string; kind: string; task?: string; by?: string; text?: string }>;
  stopReason?: 'emergency' | 'paused' | 'limit' | 'human' | 'failed';
}
/** The plan's run as the page mirrors it (`phase: 'idle'` when nothing runs). */
export interface PlanRunState { phase: 'idle' | 'running' | 'paused' | 'stopping' | 'stopped' | 'done'; run: PlanRun | null; parallel: number; maxTasks: number; dryRunOnly: boolean }
/** The full-auto limits the person set for a run, by count not by amount. */
export interface PlanLimits { preset: 'conservative' | 'standard' | 'open' | 'none'; videos: number; dubs: number; tasks: number; minutes: number; fails: number; askBeforePublish: boolean }
/** The plan summary the chat's capsule shows (`plan:summary`). */
export interface PlanSummary {
  ok: boolean;
  mode?: 'quick' | 'goal';
  autonomy?: 'step' | 'human' | 'parallel' | 'auto';
  planId?: string;
  title?: string;
  done?: number;
  total?: number;
  doing?: number;
  stuck?: number;
  review?: number;
  proposed?: number;
  next?: string | null;
  nextTitle?: string | null;
}

/**
 * What Studio answers the app's chat about references (StudioHost `serve`): the reference each link names, as the
 * workbench that shows its file describes it (null: none); where a reference's `viewer` picture is on screen (the
 * element, and how many of its pixels around the reference's `crop` to keep with it), null when it is not on screen;
 * and the references of a message about to be sent, finished by their workbenches (what is fetched or measured only
 * then: an example's folder on this computer).
 */
export interface StudioReferences {
  describe: (links: readonly string[]) => Promise<Array<Reference | null>>;
  frame: (reference: Reference) => { element: Element; pad: number } | null;
  complete: (references: readonly Reference[]) => Promise<Reference[]>;
}

/**
 * The app Studio is embedded in, when there is one. An app that shows Studio in its own window (rather than a browser
 * tab) sets `window.openfilmHost` before Studio's modules run (a preload, or the app's own page that builds Studio's
 * editor in, served with `startStudio({ editorDir })`); Studio then leaves out what only makes sense in a browser,
 * such as the button that introduces the desktop app.
 */
/**
 * A workbench of a project in a window of its own (`windows` below): `projectId`, the project of the main window's tab;
 * `page`, the project its page shows (one of that project's timelines, or the project itself).
 */
export interface HostWorkbenchWindow { projectId: string; page: string; workbench: string }

/** A tab of the app's window (`tabs` below): a project's, its title as Studio shows it. */
export interface HostTab { id: string; projectId: string; title: string; active: boolean; working: boolean; asking: boolean; exporting: number | null; exportStage?: string }

/** Session names for navigation, separate from the much larger chat transcripts. */
export interface HostConversationList {
  current: string | null;
  /** something not sent yet was being written in `current`, which may be a new conversation, on no list */
  writing?: boolean;
  /** `archived`: put away (the project's Archived page shows it); `state`: an agent working in it, or one waiting on the
      person's answer (a question, a permission); `unread`: answered since it was last read.
      A new conversation is on no list until its first message. */
  sessions: { id: string; title: string; pinned?: boolean; unread?: boolean; archived?: boolean; state?: 'running' | 'waiting'; updatedAt?: string }[];
}
export interface HostProjectConversations extends HostConversationList { projectId: string }
/**
 * A conversation changed from the sidebar: renamed, pinned or not, archived, marked unread or read; deleted (`deleted`,
 * alone: its messages and logs to the system's trash, it off the list); or forked (`fork`, alone: the new one's title;
 * a new conversation with what was said in it so far).
 */
export interface HostConversationEdit { title?: string; pinned?: boolean; archived?: boolean; unread?: boolean; deleted?: true; fork?: string }
export interface ConversationManagerSlot { node: HTMLElement; dismissSidebar: () => void }

/** Settings → Developer, as the app keeps it (`developer` below). */
export interface HostDeveloper { logs: boolean; changes: boolean }

/** The project identity and current folder shared with an embedded chat. */
export interface HostProject { id: string; name: string; path: string }
export type HostWritingModel = { agent: HostAgentId; options: Record<string, string | number | boolean> };
/**
 * The chat's agents to write with, as a menu lists them (StudioHost `canvasWriting.menu`): the agent in effect and its
 * model's and effort's names; the agents switched on, each ready one with its models (the one in effect for it); the
 * agent in effect's other choices (its reasoning effort, its speed); and the choice each pick makes, to be kept (null:
 * that agent can't be used now).
 */
export interface HostWritingMenu {
  agent: HostAgentId;
  model: string | null;
  effort: string | null;
  agents: Array<{ id: HostAgentId; name: string; ready: boolean; checking: boolean; model: string | null; models: Array<{ value: string; name: string; disabled?: boolean }> }>;
  rows: Array<{ id: string; kind: 'effort' | 'speed' | 'other'; name: string; value: string | number | boolean | null; choices: Array<{ value: string | number | boolean; name: string; disabled?: boolean }> }>;
  pick: (agent: HostAgentId, model: string) => HostWritingModel | null;
  set: (row: string, value: string | number | boolean) => HostWritingModel | null;
}

/** A connector as the app has it: signed in or not (run out: `expired`), a sign-in under way, what failed, its tools. */
export interface HostConnector {
  id: string; connected: boolean; signingIn: boolean; expired: boolean; error?: string; server?: string; connectedAt?: number;
  tools: Array<{ name: string; title: string; description: string; readOnly: boolean }>;
  /** on this computer (an app's own MCP server, run by the app): `signingIn` is its setting up, `version` its app's,
      `running` its program now, `download` where to get what it lacks */
  local?: true; version?: string; running?: boolean; download?: string;
  /** connected by what the person puts in (a key the service gives), not a sign-in in the browser: what it asks for */
  key?: true; asks?: HostConnectorAsk[];
  /** asks for no sign-in: connected without one (before it is, as its plugin says) */
  open?: true;
  /** an app's own server on this computer, answering while the app is open (Figma's) */
  here?: true;
  /** With `error`: registration refused, local app offline, or HTTP 5xx during remote initialization. */
  turnedAway?: true; away?: true; unavailableStatus?: number;
}

/** One value a connector asks the person for (openfilm/user-config): its words in each language, where to get it. */
export interface HostConnectorAsk {
  name: string; title: Record<string, string>; description?: Record<string, string>; url?: string; sensitive: boolean; required: boolean;
}

/** What connecting a connector came to: a key it needs (`needsKey`, with what it asks) is asked of the person on its page. */
export type HostConnectResult = { ok: true }
  | { ok: false; error: string; cancelled?: boolean; download?: string; refused?: true; turnedAway?: true; away?: true; unavailableStatus?: number; needsKey?: true; title?: string; asks?: HostConnectorAsk[] };

/**
 * One the desktop app read before adding it to the person's own (apps/desktop/src/skills-ipc.mjs), from an address or
 * a folder, waiting by its id until it is kept (`commit`) or let go (`discard`): each skill or plugin found, its name,
 * what it says it is, its scripts, its size, and whether it would replace one of the person's own of that name.
 */
export type HostSkillLook =
  | { ok: true; id: string; skills: Array<{ name: string; description: string; scripts: string[]; size: number; replaces: boolean }> }
  /* `code`: why, where the page has words of its own for it (no-skill: none in it; already: among the person's own; zip; url, host, network, access) */
  | { ok: false; error?: string; code?: string; cancelled?: boolean };
/** A skill the person installed in one of their agents, where it is: added from its folder. */
export interface HostSkillElsewhere { agent: string; name: string; description: string; folder: string }
/** Kept: each one now the person's own, by its uid. */
export type HostSkillKept = { ok: true; skills: Array<{ uid: string; name: string }> } | { ok: false; error: string };

/** A skill named in a message: one not installed is in no list, so its words come with it. */
export interface NamedSkill { name: string; description: string; title?: string }

/**
 * A new conversation's first message: what it says, the skills named in it (the pills of its text), the things it points
 * at, and the files and folders of this computer it brings, each by its path (these after its words, as pills).
 */
export interface FirstMessage { text: string; freeOnly?: true; skills?: NamedSkill[]; refs?: Reference[]; paths?: string[] }

/** What is written in the app's composer (`composer`): as a conversation is sent it, and its words alone. */
export interface HostDraft { text: string; words: string; skills: NamedSkill[]; refs?: Reference[] | undefined }
export type AddMode = 'copy' | 'link';
/** What stands just before the caret: a `/` or an `@`, and what is typed after it. */
export interface ComposerAsk { char: '/' | '@'; query: string }
export type HostAskKey = 'up' | 'down' | 'use' | 'next' | 'previous' | 'close';
export interface HostAsks {
  /** as it is typed; null: nothing is asked any longer */
  on: (ask: ComposerAsk | null) => void;
  /** a key pressed while it is asked: whether it was for the list, else it does what it does in the words */
  key: (key: HostAskKey) => boolean;
  /** the skills the agent has of its own, which the page does not know of */
  own: (skills: readonly NamedSkill[]) => void;
}
export interface HostComposerControl {
  /** put the caret in it */
  focus: () => void;
  /** words in place of what it says */
  say: (words: string) => void;
  /** what is asked just now taken out of the words */
  take?: () => void;
  /** at the caret: words, things as pills, a skill named */
  write?: (words: string) => void;
  refer?: (refs: Reference[]) => void;
  name?: (skill: NamedSkill) => void;
}
export interface HostComposerProps {
  /** what it says as it is first drawn, and each time that changes */
  draft: HostDraft;
  onDraft: (draft: HostDraft) => void;
  placeholder: string;
  /** its name, and its send button's */
  label: string;
  sendLabel: string;
  /** what was written is being sent */
  busy: boolean;
  /** it holds what can be sent with no words (`children`) */
  wordless?: boolean;
  /** its words begin one line high: there is more to see under it */
  slim?: boolean;
  /** after the assets: the skills, connectors and voices to use, and how the film is to be made */
  tools?: React.ReactNode;
  /** before the model: a recording under way */
  actions?: React.ReactNode;
  /** A picker for existing media beside the add button, before there is a project. */
  assets?: React.ReactNode;
  /** `picked`: with the + button, which has a video or a document stay where it is (lib/held-files addModeOf) */
  onFiles: (files: File[], picked?: boolean) => void;
  onFolder: (path: string) => void;
  onAssets: (files: readonly HeldFile[]) => void;
  onSend: () => void;
  control?: React.Ref<HostComposerControl>;
  /** given: what is typed after a `/` or an `@` is asked of the page, which lists what there is (none: the app's own menu) */
  asks?: HostAsks | undefined;
  /** over the words, in the same card: what is held for the message */
  children?: React.ReactNode;
}

/** A completed primary video export. The desktop checks its own receipt before granting access. */
export type HostSocialInfo = {
  bytes: number; modified: number; duration: number; width?: number; height?: number; codec?: string; stamp?: string;
};
export type HostSocialVideo = HostSocialInfo & { path: string; name: string };
export type HostSocialDerive = {
  source: HostSocialVideo; frame: '9:16' | '16:9' | '4:5' | '1:1' | '3:4';
  fill: 'contain' | 'cover'; requestId: string;
};
export type HostSocialExport = { projectId: string; jobId: string; path: string; name: string; finishedAt: number };

// The original Bilibili channel carries the other creator sites. IDs must stay as strings.
type CreatorSite = Exclude<CreatorPlatform, 'bilibili'>;
export type CreatorPost = { bvid: string; postId?: never } | { postId: string; bvid?: never };
/** A work without a visible permalink. The temporary key expires with the manager page. */
export type CreatorCard = { key: string; title: string; publishedAt: string; pending: boolean };

export interface CreatorProfile {
  name?: string;
  handle?: string;
  /** A thumbnail from the host, never a remote URL. */
  avatar?: string;
}
export type AuthorizedProfile = CreatorProfile & { subject: string };
type CreatorIdentity = {
  (request: { op: 'providers' }): Promise<{ platforms: CreatorPlatform[] }>;
  (request: { op: 'channel'; platform: 'youtube'; owner: string; requestId: string; link: string }): Promise<
    { status: 'preview'; profile: CreatorProfile } | { status: 'cancelled' | 'failed' | 'unavailable' }>;
  (request: { op: 'authorize'; platform: CreatorPlatform; owner: string; requestId: string }): Promise<
    { status: 'connected'; profiles: AuthorizedProfile[] } | { status: 'cancelled' | 'failed' | 'unavailable' }>;
  (request: { op: 'cancel'; owner: string; requestId: string }): Promise<unknown>;
};

type CreatorCommand =
  | { op: 'connect'; owner: string; accountId: string; requestId: string; update?: true }
  | { op: 'leave'; owner: string }
  | { op: 'login' | 'clear' | 'focus'; owner: string; accountId: string }
  | { op: 'review'; owner: string; accountId: string; draftId: string }
  | { op: 'list'; owner: string; accountId: string; requestId: string }
  | { op: 'stop'; owner: string; accountId: string; requestId: string }
  | { op: 'prepare' | 'report'; batchId?: string; owner: string; accountId: string; requestId: string; draftId: string; revision: number };

export type CreatorRequest =
  | { op: 'approveBatch'; owner: string; draftId: string; revision: number; targets: { accountId: string; platform: CreatorPlatform }[]; platform?: never; accountId?: never; requestId?: never }
  | { op: 'endBatch'; owner: string; batchId: string; platform?: never; accountId?: never; requestId?: never }
  | (CreatorCommand & { platform?: CreatorSite })
  | ({ op: 'lookup'; owner: string; accountId: string; requestId: string } &
      ({ platform?: never; bvid: string } | { platform: CreatorSite; postId: string; cardKey?: never }
       | { platform: CreatorSite; cardKey: string; postId?: never }));

export type CreatorResult =
  | { status: 'connected'; profile?: CreatorProfile }
  | { status: 'approved'; batchId: string }
  | { status: 'manual' }
  | { status: 'listed'; posts: (CreatorPost & { title: string })[]; cards?: CreatorCard[] }
  | ({ status: 'read'; observedAt: number; values: Record<string, number>; cardKey?: string } & CreatorPost)
  | { status: 'partial' | 'prepared'; fields: Record<string, string> }
  | { status: 'cancelled' | 'busy' | 'changed' | 'unavailable' | 'unverified' | 'closed' | 'opened' | 'cleared' };

export interface StudioHost {
  /** the version of this interface the app speaks */
  version: 1;
  /** its page may ask its own Studio for as many things at a time as it likes, where a browser keeps six connections
      to one place (apps/desktop/src/main.mjs `ignore-connections-limit`; lib/media-queue goes by it) */
  manyConnections?: true;
  /** Local video preparation in Creator Studio. An export receipt or the system picker grants access to one file. */
  social?: {
    identity?: CreatorIdentity;
    bilibili: (request: CreatorRequest) => Promise<CreatorResult>;
    load: (owner: string) => Promise<Record<string, string>>;
    save: (owner: string, key: string, previous: number, json: string | null) => Promise<boolean>;
    open: (url: string) => Promise<void>;
    fromExport: (source: HostSocialExport) => Promise<void>;
    recent: (projectId: string) => Promise<HostSocialExport[]>;
    authorizeExport: (source: HostSocialExport) => Promise<HostSocialExport | null>;
    derive: (options: HostSocialDerive) => Promise<HostSocialVideo | null>;
    cancelDerive: (requestId: string) => Promise<void>;
    takeDroppedVideo: () => Promise<string | null>;
    pickVideo: () => Promise<string | null>;
    /** Modification time in milliseconds, video duration in seconds. */
    inspect: (path: string) => Promise<HostSocialInfo | null>;
    /** A JPEG data URL, or null if the file changed or the frame could not be decoded. */
    frame: (path: string, seconds: number) => Promise<string | null>;
    reveal: (path: string) => Promise<void>;
    dragVideo: (source: string | HostSocialVideo) => void;
    dragCover: (dataURL: string) => void;
  };
  /** The desktop chat supplies its current title control and the projects' conversations. */
  conversations?: {
    get: () => HostProjectConversations | null;
    subscribe: (listener: () => void) => () => void;
    list: (projectId: string) => Promise<HostConversationList>;
    listMany?: (projectIds: string[]) => Promise<Record<string, HostConversationList>>;
    /** show a conversation of a project in its tab (null: a new one, `first` its first message, sent as it opens) */
    open: (projectId: string, sessionId: string | null, first?: FirstMessage) => Promise<unknown>;
    /** change a conversation of any project (false: it could not be, as one archived or deleted while it works) */
    edit?: (projectId: string, sessionId: string, edit: HostConversationEdit) => Promise<boolean>;
    setTitleSlot: (element: HTMLElement | null) => void;
    setManagerSlot: (slot: ConversationManagerSlot | null) => void;
    /** another tab's chat changed a project's conversations (its list read again) */
    onChanged?: (listener: (projectId: string) => void) => () => void;
  };
  /** The native Settings menu asks the current page to open Settings, including the launcher. */
  settings?: { accountView?: boolean; onOpen: (listener: () => void) => () => void };
  /** Recognize a web address and open it in the current project's built-in browser. */
  browser?: { address: (text: string) => string | null; open: (url: string) => Promise<string | null> };
  /**
   * What is kept of a page in the app's browser goes into the Library past Studio's own pages: there is more in it
   * (`onChanged`), and the person asks to see these files of it (`onShow`), or to make a film like the video of a page
   * (`onFollow`).
   */
  library?: { onChanged: (listener: () => void) => () => void; onShow: (listener: (paths: string[]) => void) => () => void; onFollow?: (listener: (address: string) => void) => () => void };
  /**
   * The websites of the Library, open on the Library's own page as tabs of the app's browser. `address`: what is typed,
   * when it is a web address; `open`: a website, in the tab in front when that one is new, else in one of its own (false: as
   * many are open as there may be); `go`: what was typed in the address field, an address or words looked for; `about`:
   * what a site calls itself and its mark; `marks`: the marks of these that are known, the rest told as they are found;
   * `place`: where on the page the one in front goes, in the page's px (null: something of the page lies over it); `away`:
   * gone on to another page, they wait as they are; `keep` asks over the page what of it goes into the Library.
   */
  sites?: {
    address: (text: string) => string | null;
    open: (address: string, behind?: boolean) => Promise<boolean>;
    go: (text: string) => Promise<void>;
    state: () => Promise<HostSites>;
    onState: (listener: (sites: HostSites) => void) => () => void;
    onAddress: (listener: () => void) => () => void;
    act: (what: 'back' | 'forward' | 'reload' | 'stop' | 'keep' | 'outside' | 'select' | 'close' | 'new', id?: string) => Promise<void>;
    marks: (addresses: readonly string[]) => Promise<Record<string, string>>;
    onMarks: (listener: (found: Record<string, string>) => void) => () => void;
    place: (bounds: { x: number; y: number; width: number; height: number } | null) => Promise<void>;
    away: () => Promise<void>;
    about: (address: string) => Promise<{ name: string | null; icon: string | null } | null>;
  };
  /** The person's own browsers they let in, whose extension keeps what they see there in the Library: `part` cuts one off. */
  extension?: { list: () => Promise<{ id: string; name: string; since: number }[]>; part: (id: string) => Promise<void>; onChange: (listener: () => void) => () => void };
  /**
   * A page of the web looked at out of sight, as who is signed in there in the app's browser sees it: `look`, what it
   * shows once it has drawn itself and was gone through to its foot (null: it could not be opened); `picture`, one of
   * its pictures, which its site may give to its own visitors only; `watch`, its video played through once, unseen and
   * unheard, and taken apart, for a film like it.
   */
  web?: {
    look: (address: string, signal?: AbortSignal) => Promise<HostWebPage | null>; picture: (address: string, page: string) => Promise<Blob | null>;
    watch?: (address: string, told: (now: HostWatching) => void, signal?: AbortSignal) => Promise<HostWatched | { failed: HostWatchWhy }>;
  };
  /** the app's name, for the person */
  name?: string;
  /** A successful rename, here or in another page: the chat keeps its identity but uses the new name and folder. */
  projectChanged?: (project: HostProject) => void;
  /** The workspace the app's conversation is looking at, with the editors available in this project. */
  workbenchChanged?: (state: HostWorkbench) => void;
  /** A workbench tab was explicitly closed. Switching editors or moving a tab to another window keeps it open. */
  workbenchClosed?: (name: string) => void;
  /**
   * The window has no title bar of its own: Studio's top bar is where the window is dragged, and `inset` pixels at its
   * left (macOS) and `insetRight` at its right (Windows) are left free for the window's controls, in the page's px.
   * `onChange` tells of a new left inset (a full-screen window has no controls to make room for), and of a new right one
   * when it gives one (the page zoomed: its px smaller or larger on screen).
   */
  titlebar?: { inset: number; insetRight?: number; onChange?: (listener: (inset: number, insetRight?: number) => void) => void };
  /**
   * The app has a chat: whatever the person points at becomes a reference in the message being written. Studio calls
   * this from "Reference in chat" on its menus (clips, layers, tracks, media), from ⌘L (what is selected; the range
   * marked on the timeline; else the frame at the playhead) and from a box drawn on the picture with ⌘ held.
   * Studio's things can also be dragged into the app's composer: they carry STUDIO_REF_TYPE (see there).
   * `instead`: one in the message whose place it takes (a box moved on the picture).
   */
  refer?: (reference: Reference, instead?: Reference) => void;
  /** A reference taken out of the message being written again (the person closed what it marks in Studio). */
  unrefer?: (reference: Reference) => void;
  /**
   * A question for the chat, written for the person: `text` in the message being written, `refs` as its references
   * (the examples' "Explain how it's made"). Sent only when the person sends it.
   */
  ask?: (request: { text: string; refs: Reference[] }) => void;
  /**
   * A picture of part of the window as it is on screen (`rect` in the page's pixels: the viewer's picture, as a cover
   * starts from it), a JPEG as a data URL at the screen's pixels, a PNG with `lossless` (a picture kept as a cover's, drawn
   * again pixel for pixel); null when it cannot be taken. Overlays marked `data-capture-hide` step aside
   * meanwhile. The window takes whole pixels of its own: `taken` is told the part of the page the picture is of (`rect`,
   * its edges moved to those; in the page's px), for a picture to be laid back where it was taken from.
   */
  capture?: (rect: { x: number; y: number; width: number; height: number }, how?: {
    lossless?: boolean; taken?: (rect: { x: number; y: number; width: number; height: number }) => void;
  }) => Promise<string | null>;
  /**
   * One of the app's windows has the focus: the page's window blurred for another part of the app (its Browser, another
   * of its windows), not for another app (lib/focus-left.ts).
   */
  appFocused?: () => Promise<boolean>;
  /**
   * What Studio answers the app's chat about references, given once as Studio starts: `describe`, the reference each
   * link names (null: none), for the links an agent writes and the pills kept in a conversation; `frame`, where a
   * reference's `viewer` picture is taken from (the element on screen and how much around its `crop` to keep), null
   * when it is not on screen.
   */
  serve?: (studio: StudioReferences) => void;
  /**
   * The app's composer, where a film is begun with a sentence before there is a project (components/chat-home): its
   * buttons and its menus are those of a project's conversation.
   */
  composer?: React.ComponentType<HostComposerProps>;
  /** An explicit account-checked choice for new conversations. Does not send a message. */
  chooseFestivalChat?: () => boolean;
  /** The desktop protects free turns before returning an offer to display. */
  festivalStatus?: () => Promise<{ enabled: boolean; now: number; startsAt: number | null; freeChat: boolean; sale: boolean } | null>;
  /**
   * The app shows someone new round as it first opens (lib/first-time). The guide can choose the chat's
   * agent. Without this nothing of the kind is shown. `window` fits the main window to the guide and
   * restores it when the guide closes. The desktop resolves when the page is at its final size,
   * even if the native window is still expanding around it.
   *
   * `seen`: the version of the guide the app was told was gone through (0: none), and `saw` tells it. The app keeps it,
   * as the page's own storage starts empty at another address (lib/first-time).
   */
  firstTime?: { pick: (id: HostAgentId) => void; seen?: number; saw?: (version: number) => void; window?: (small: boolean, guide?: HTMLElement | null) => void | Promise<void> };
  /**
   * The desktop composer's model picker and the options to use for the next canvas writing request; and `menu`, the
   * chat's agents and their models read for a menu Studio draws (Settings › Services › Translation): `read` for a
   * choice kept (null: the chat's agent), `subscribe` to its changes, `load` once shown and as it opens (its agent).
   */
  canvasWriting?: {
    Picker: React.ComponentType<{ triggerClassName?: string; isolated?: boolean; onSelection?: (model: HostWritingModel | null) => void; initial?: HostWritingModel | null }>;
    selection: () => HostWritingModel | null;
    menu?: {
      read: (chosen: HostWritingModel | null) => HostWritingMenu;
      subscribe: (listener: () => void) => () => void;
      load: (opening?: HostAgentId) => void;
    };
  };
  /**
   * What is selected in the project shown and where the playhead is, each time either changes (the time a few times
   * a second while playing): what a chat's "@current selection" and "@current time" point at.
   */
  onSelection?: (selection: ReferenceSelection) => void;
  /**
   * What the pointer is over in Studio, each time that changes (null: nothing it points at): a clip's block on the
   * timeline, a layer on the picture, a node of a board. A chat lights its pills that point at the same thing.
   */
  onHover?: (reference: Reference | null) => void;
  /**
   * A panel of the app's own on Studio's left, under the top bar (its chat), drawn by the app in Studio's page: Studio's
   * top bar runs over it; below the bar Studio leaves `width` px free for it while it is open, and its Layout menu
   * shows and hides it as it does its own panes. The panel's element carries `data-studio-host-panel`, so Studio's
   * shortcuts leave the keys pressed in it alone. `onChange` tells Studio of a new width, or of the panel opened or
   * closed from the app.
   *
   * `assets`, when the app has it, is where the project's media lives instead of Studio's own left pane (the viewer is
   * then first on the left): a button in the panel opens them over it, and Studio draws them there, above the bottom
   * `bottom` px the panel keeps (its composer). `setAssetsOpen` opens or closes them from Studio; `setWidth` sizes the
   * panel from the seam beside them (the panel's own seam is under them then); `done` ends a drag.
   *
   * `side` and `libraryDock`, when the app tells them, are the panel's side and where the library goes (in the panel,
   * or docked beside it), as the person set them in the panel (its … menu); Studio keeps them for every workbench.
   */
  panel?: {
    label: string;
    open: boolean;
    width: number;
    /** Its preferred width, including while closed (when the shown width is zero). */
    preferredWidth?: number;
    side?: 'left' | 'right';
    libraryDock?: 'left' | 'right' | 'bottom' | 'chat' | 'top';
    assets?: { open: boolean; bottom: number; beside?: number };
    setOpen: (open: boolean) => void;
    setAssetsOpen?: (open: boolean) => void;
    setWidth?: (width: number, done?: boolean) => void;
    /** Custom chat bounds, and the left edge of the workspace when native docking is used. */
    setBounds?: (bounds: { left: number; top: number; width: number; height: number } | null, workspaceLeft?: number) => void;
    setPlacement?: (placement: { side: 'left' | 'right'; libraryDock: 'left' | 'right' | 'bottom' | 'chat' | 'top' }) => void;
    /** the library above the chat (`top`): how much of the column's top it takes (0: none), the chat below it */
    setAssetsTop?: (height: number) => void;
    onChange: (listener: (state: HostPanelState) => void) => void | (() => void);
  };
  /**
   * The app's chat names a skill in the message being written: the library's skills call this for one tried there,
   * `newConversation` true (Try now: a new conversation with it named).
   */
  /** a skill named in the conversation's message (`newConversation`: a new one); `say`: words to say to it put after it, not sent */
  useSkill?: (skill: { name: string; description: string; title?: string; newConversation?: boolean; say?: string }) => void;
  /** The person's own skills, where the app keeps them: one added, the app's own way (from a link, a folder, or made
      with the agent). */
  skills?: {
    add: () => void;
    /** read before it is added, from Studio's own page (publishing one, library/CodeSourcePage): an address on GitHub
        or GitLab, or a folder or a zip (its path; null: a folder picked in the system's dialog, with these words); then
        kept, or let go */
    preview?: (url: string) => Promise<HostSkillLook>;
    previewFolder?: (path: string | null, words: { title: string; button: string }) => Promise<HostSkillLook>;
    commit?: (id: string) => Promise<HostSkillKept>;
    discard?: (id: string) => Promise<void>;
    /** those the person installed in their agents (an older app tells of none) */
    elsewhere?: () => Promise<HostSkillElsewhere[]>;
  };
  /** Let the app ask Studio to show something: Studio calls this once with its listener. */
  onCommand?: (listener: (command: StudioCommand) => void) => void;
  /**
   * The agents the app's chat can use, for Settings → Agents: connected or not, shown in the chat's menu or not, and
   * the person's own key for the one that takes one. `onChange` tells of every change (a sign-in finished, a key set up)
   * and returns a way to stop listening. One of the person's own agents, found or not, can be pointed at a program
   * of the person's choosing (`locate`: the system's file dialog, with Studio's words; `{ ok: false }` and no error
   * when cancelled) and set back to being found (`useAutomatic`); `diagnose` says what was searched (an older app
   * has none of these). One not found that has an official installer (`HostAgent.installer`) can be installed:
   * `install` runs it in a terminal window, once the person agreed to that command (an older app has none).
   */
  /**
   * The connectors (the desktop app's connectors.mjs): signed in to once, in the browser, and reached by every agent
   * from then on. `list` says each one's state and the tools its server offers; `onChange` tells of every change.
   */
  connectors?: {
    list: () => Promise<HostConnector[]>;
    /** `values`: what one connected by its key was given (an older app takes none) */
    connect: (id: string, values?: Record<string, string>) => Promise<HostConnectResult>;
    cancel: (id: string) => Promise<unknown>;
    disconnect: (id: string) => Promise<unknown>;
    /** one of the person's own, by its MCP server's address (and a name, else its host's): its id, to sign in to (an older app has none) */
    add?: (url: string, title?: string, key?: boolean) => Promise<{ id: string }>;
    onChange: (listener: (connectors: HostConnector[]) => void) => () => void;
  };
  agents?: {
    list: () => Promise<HostAgent[]>;
    /** Explicitly reload local configuration and idle sessions; no model prompt is sent. */
    refresh?: () => Promise<HostAgent[]>;
    /** Refresh model metadata in the background; a selected model is prepared first. */
    refreshModels?: (id: HostAgentId, options?: { model?: string; fresh?: boolean }) => Promise<{ ok: boolean }>;
    saveAgentModels?: (id: HostAgentId, config: { order: string[]; hidden: string[] }) => Promise<{ ok: boolean; error?: string }>;
    connect: (id: HostAgentId) => Promise<{ ok: boolean; error?: string }>;
    /** Stop waiting for terminal sign-in without disconnecting the agent or changing its own sign-in. */
    cancelSignIn?: (id: HostAgentId) => Promise<unknown>;
    disconnect: (id: HostAgentId) => Promise<unknown>;
    /** Another account, for one that signs out with its own command (`HostAgent.signOut`): signed out, then its sign-in opened. An older app has none. */
    switchAccount?: (id: HostAgentId) => Promise<{ ok: boolean; error?: string }>;
    /** Codex: what is left of its plan, as it says for the account signed in (null: it can't say; other agents, null) */
    usage?: (id: HostAgentId, fresh?: boolean) => Promise<HostAgentUsage | null>;
    setShown: (id: HostAgentId, shown: boolean) => Promise<unknown>;
    saveOpenFilmModels?: (config: { order: string[]; hidden: string[] }) => Promise<{ ok: boolean; error?: string }>;
    locate?: (id: HostAgentId, words?: { title?: string; button?: string; kind?: 'file' | 'folder' }) => Promise<{ ok: boolean; error?: string; path?: string; version?: string; code?: 'not-a-program' | 'did-not-start' | 'app' | 'not-cursor-agent' | 'not-doubao-cli' | string }>;
    stopInstallCheck?: (id: HostAgentId) => Promise<unknown>;
    install?: (id: HostAgentId) => Promise<{ ok: boolean; error?: string }>;
    useAutomatic?: (id: HostAgentId) => Promise<unknown>;
    diagnose?: (id: HostAgentId) => Promise<HostAgentDiagnosis | null>;
    /** Public vendor metadata only; no installer or model inference is run by a check. */
    checkUpdates?: (id?: HostAgentId) => Promise<HostAgent[]>;
    /** Update through the detected installer, or open the owning app's update page. Busy agents queue the update. */
    update?: (id: HostAgentId) => Promise<{ ok: boolean; external?: boolean; error?: string }>;
    /** Open the installed desktop app to complete its Code component setup. */
    openSetup?: (id: HostAgentId) => Promise<{ ok: boolean; error?: string }>;
    /** The app's part of Settings → Developer's diagnostic report: the app, and each agent's program, version and state, as text. */
    report?: () => Promise<string>;
    /** Use the desktop process to copy what it knows, even while Studio is disconnected. */
    copyReport?: (options?: { offline?: boolean }) => Promise<{ ok: boolean }>;
    /**
     * One of the person's own models set up (no `id`) or changed: checked before it is kept. A key left empty keeps its
     * own, or takes the one of another model on the same address.
     */
    saveOwnModel: (config: HostOwnModelConfig) => Promise<{ ok: true; id: string } | { ok: false; error: string; code?: string; url?: string; status?: number; reason?: string }>;
    removeOwnModel: (id: string) => Promise<unknown>;
    /** The model services running on this computer (Ollama, LM Studio, vLLM, llama.cpp), each with its models. */
    localServices?: () => Promise<Array<{ name: string; baseUrl: string; models: string[] }>>;
    /** The models at an address on the person's own machines, `pictures: false` where the service says it reads none; null elsewhere. */
    modelsAt?: (format: HostByokFormat, baseUrl: string) => Promise<Array<{ id: string; pictures?: false }> | null>;
    /**
     * The MCP servers the person added to an agent themselves (its maker's not among them), each let into the app or
     * not: hidden there until let in. `filtered` false: the agent cannot be told, and has them all.
     */
    mcp?: (id: HostAgentId) => Promise<{ filtered: boolean; servers: Array<{ name: string; detail: string; allowed: boolean }> }>;
    allowMcp?: (id: HostAgentId, name: string, allowed: boolean) => Promise<unknown>;
    /** The same for the skills the person installed in an agent themselves (OpenFilm's own skill for terminal agents is never among them). */
    skills?: (id: HostAgentId) => Promise<{ filtered: boolean; skills: Array<{ name: string; description: string; allowed: boolean }> }>;
    allowSkill?: (id: HostAgentId, name: string, allowed: boolean) => Promise<unknown>;
    onChange: (listener: (agents: HostAgent[]) => void) => () => void;
  };
  /**
   * Questions an agent's `openfilm media get` asks the person before it spends (a video clip), and what it tells them (a
   * provider with no balance left: "Manage" opens its page), for an app with a chat to show where the person talks to
   * the agent, above its composer, instead of Studio's own card: the agent's command waits for a question's answer. Studio calls `show` with every question waiting in the project shown (an
   * empty list when none is left), worded in the language shown; `answer` gives the person's answer.
   */
  asks?: { show: (asks: HostAsk[], answer: (id: string, allow: boolean, feedback?: string) => void) => void };
  /**
   * The plan workbench's runner, when the page runs inside the desktop app (plugins/plan): the
   * board's run — started, paused, answered, stopped — and its state as it changes. Undefined in a browser, where the
   * plugin has no runner. The shape is `PlanDesktopBridge` of plugins/plan/src/lib/types.ts, restated here so Studio
   * does not import from the plugin; change one, change the other. The workbench also reads the project's plan
   * summary (its counts and the mode switch) through `summary` and writes the mode through `setMode`, both named by
   * the project id shown.
   */
  plan?: {
    state(): Promise<PlanRunState>;
    start(opts: { mode: 'human' | 'parallel' | 'auto'; parallel: number; maxTasks: number; dryRun: boolean; limits?: PlanLimits; project?: string; folder?: string }): Promise<void>;
    pause(): Promise<void>;
    resume(): Promise<void>;
    stop(): Promise<void>;
    setParallel(n: number): Promise<void>;
    answer(task: string, ok: boolean, reason?: string): Promise<void>;
    setLimits(limits: PlanLimits): Promise<void>;
    /** Take a stalled worker's task back (the runner's own watchdog does it too). */
    reclaim?(task: string): Promise<void>;
    /** The chat's mode switch: the plan file's `mode` / `autonomy` written by the app (plugins/plan apply's rules). */
    setMode?(o: { project: string; mode?: 'quick' | 'goal'; autonomy?: 'step' | 'human' | 'parallel' | 'auto' }): Promise<{ ok: boolean }>;
    /** The capsule's counts and this project's mode, read from the plan file on disk. */
    summary?(projectId: string): Promise<PlanSummary | null>;
    onState(listener: (state: PlanRunState) => void): () => void;
  };
  /**
   * The app's own updates, shown in Studio's top bar beside the projects button: a new version downloaded and ready,
   * and Restart to install it. `onChange` gives the state now and on every change (null: nothing to show), and returns
   * a way to stop listening. `restart` is refused while an agent works or Studio exports; the update then stays ready,
   * with the reason (`waiting`).
   */
  update?: {
    onChange: (listener: (update: HostUpdate | null) => void) => () => void;
    restart: () => Promise<{ ok: boolean; error?: string }>;
    /** Settings → About: the whole state now and on every change, and a check made now (it resolves when it ends) */
    onState?: (listener: (state: HostUpdateState) => void) => () => void;
    check?: () => Promise<HostUpdateState | null>;
  };
  /**
   * The app's chat, for Settings → Developer: `logs`, each turn's full log (everything the agent sent and was
   * answered, as it happened); `changes`, what each turn changed in the project's files, under its reply. `onChange`
   * tells of a change from anywhere and returns a way to stop.
   */
  developer?: {
    get: () => Promise<HostDeveloper>;
    set: (next: Partial<HostDeveloper>) => Promise<unknown>;
    onChange: (listener: (prefs: HostDeveloper) => void) => () => void;
  };
  /**
   * The app's notifications, for Settings → Advanced: the system's notification of a chat's turn done, stopped by an
   * error, or waiting for an answer, while the window is not in front (off until enabled).
   */
  notifications?: {
    get: () => Promise<boolean>;
    set: (on: boolean) => Promise<unknown>;
    onChange: (listener: (on: boolean) => void) => () => void;
  };
  /** macOS: a notification when a live background export finishes. */
  exportNotifications?: StudioHost['notifications'];
  /** Windows: whether × puts the window in the notification area (on until turned off), for Settings › General. */
  tray?: {
    get: () => Promise<boolean>;
    set: (on: boolean) => Promise<unknown>;
    onChange: (listener: (on: boolean) => void) => () => void;
  };
  /**
   * The app keeps each open project in a tab of its own window, one shown at a time, and draws nothing of them: Studio
   * names the one in front at its top bar's left, the way to the others and to the recent ones (ProjectSwitcher,
   * `open`: one open already is shown). With no tab open the page is at `/`, and
   * Studio shows the projects there. `list` gives the tabs and which is this page's (`self`); `onChange` every change.
   * A page `report`s what it shows (its title, an export's progress, its project gone: its tab closes), and `retitle`s
   * another tab whose project it renamed. Studio's
   * "open this project" (heard by every page) goes to `openRequest`, which the app settles once; `onPick` is the app
   * asking for the projects window (a new tab from its menu).
   */
  tabs?: {
    list: () => Promise<{ self: string | null; tabs: HostTab[]; offSidebar: string[] }>;
    onChange: (listener: (tabs: HostTab[], offSidebar: string[]) => void) => () => void;
    show: (id: string) => void;
    close: (id?: string) => void;
    /** Close the project if open and hide it from the sidebar until reopened. It stays in Projects. */
    removeFromSidebar: (projectId: string) => void;
    /** a project's tab: shown, opened when it is not */
    open: (projectId: string) => void;
    openWithoutPreview?: (projectId: string) => void;
    move: (id: string, index: number) => void;
    report: (state: { title?: string; exporting?: number | null; exportStage?: string | null; generating?: boolean; gone?: boolean; toProjects?: boolean }) => void;
    /** projects this page deleted or took off the list: their tabs close together, none of them to be opened again */
    gone?: (projectIds: string[]) => Promise<unknown>;
    /** another tab's title, its project renamed from this page's tabs (its page may be gone, and cannot say it) */
    retitle?: (id: string, title: string) => Promise<unknown>;
    openRequest: (to: string) => void;
    onPick: (listener: () => void) => () => void;
    /** another page shown in front of this one (a tab it opened, ready): what it showed meanwhile can go */
    onCovered?: (listener: () => void) => () => void;
    /** projects deleted or taken off the list, in any page (or their folders gone): this page's lists leave them out at once */
    onGone?: (listener: (projectIds: string[]) => void) => () => void;
  };

  /**
   * The app shows a project's workbench alone in a window of its own, beside its main window or on another screen
   * (an editor taken out of its tabs, to cut with the chat on one side and the editor on the other). `self`: this
   * page's own (it is such a window: that workbench alone, no chat; null: the main window's page). `list`: those open
   * now, whose workbenches have no tab in the main window meanwhile; `subscribe` to their changes. `can`: whether a
   * workbench can go into one. `open` one (`at`: where its tab was dropped, in the screen's px), `show` it in front.
   * From such a window: `dock` puts it back (its tab in front in the main window), `raise` brings it up, `setTitle`
   * names the window, `toMain` has the main window open a link another workbench shows.
   */
  windows?: {
    self: { projectId: string; workbench: string } | null;
    list: () => readonly HostWorkbenchWindow[];
    subscribe: (listener: () => void) => () => void;
    /** A native menu over an embedded page. Returns the selected id, null on dismissal, or false to use Studio's menu. */
    tabMenu?: (request: { x: number; y: number; items: ({ id: string; label: string; disabled?: boolean } | null)[] }) => Promise<string | null | false>;
    open: (request: { projectId: string; page: string; workbench: string; at?: { x: number; y: number } | null }) => void;
    show: (projectId: string, workbench: string) => void;
    dock: () => void;
    raise: () => void;
    setTitle: (title: string) => void;
    toMain: (command: { type: 'open'; link: string }) => void;
  };

  /**
   * The app picks folders, and knows where a dropped one is: the Projects list gets "Open…", which asks the app for a
   * folder to open as a project (`pick`: null when the person cancelled), and opens a folder dropped on it (`pathOf`:
   * its full path, '' when the app cannot tell). The export's "Save to" asks with its own words and the folder it
   * starts in (`title`, `button`, `at`). `pickFiles`: files picked for Import (none when cancelled), in the app's own
   * dialog, which opens at once where Studio's (a script bringing Finder forward) takes a second or more.
   */
  folders?: {
    pick: (options?: { title?: string; button?: string; at?: string }) => Promise<string | null>;
    pickFiles?: (options?: { title?: string; button?: string }) => Promise<string[]>;
    pathOf: (file: File) => string;
  };
}

/** The websites that are open (`sites`), and which is in front. */
export interface HostSites { active: string | null; tabs: readonly HostSite[] }
/** One of them: every word of it is the app's own reading of the page. `blank`: a new tab, which has been nowhere. */
export interface HostSite {
  id: string; blank: boolean; title: string; icon: string | null; address: string; host: string; loading: boolean; failed: boolean; crashed: boolean;
  back: boolean; forward: boolean;
  /** there is something of it to keep in the Library, and how far that is */
  keepable: boolean; keeping: string | null;
}

/** A request for approval, worded for the person (see `asks`). */
export interface HostAsk {
  sessionId?: string;
  /** What the ask is for (`video`: making one); the app's shell reads it to answer within a plan's limits. */
  kind?: string;
  id: string; title: string; body: string | null; allowLabel: string; denyLabel: string;
  feedback?: { label: string; placeholder: string; submitLabel: string };
}

/**
 * Where the app's update is: `off` (this build never updates) · idle · checking · current · available · downloading
 * (`progress` 0–100) · staging (macOS unpacks it) · ready · installing · error. `availableVersion`: the newer version
 * found; `checkedAt`: when a check last answered (ms); `error`: offline · unavailable · failed (a check or download),
 * agent-busy · exporting · install-failed (a Restart not done).
 */
export interface HostUpdateState {
  status: 'off' | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'staging' | 'ready' | 'installing' | 'error';
  version: string;
  /** Whether the running version is a beta, independent of the channel chosen for future updates. */
  isBetaBuild: boolean;
  channel: 'stable' | 'beta';
  availableVersion: string | null;
  progress: number;
  checkedAt: number | null;
  error: string | null;
  manual?: boolean;
}

/** An update of the app, available for manual download, ready to install, or installing; `waiting`: why the last Restart did not go ahead. */
export type HostUpdate = {
  status: 'available' | 'ready' | 'installing';
  version: string;
  manual?: boolean;
  waiting?: 'agent-busy' | 'exporting' | 'install-failed' | null;
};

export type HostAgentId = 'openfilm' | 'codex' | 'claude' | 'antigravity' | 'copilot' | 'cursor' | 'opencode' | 'codebuddy' | 'qwen' | 'kimi' | 'minimax' | 'deepseek'
  | 'qoder' | 'grok' | 'kiro' | 'mimo' | 'devin' | 'muse' | 'hermes' | 'doubao' | 'zcode' | 'atomcode' | 'byok';
/**
 * What was searched for an agent (`agents.diagnose`): the report to copy, the program's name, where it was found, and
 * when it was not, why: chosen-missing (the program chosen is gone) · wsl (only inside WSL, which the app cannot use) ·
 * unusable (files with its name, none that starts) · none.
 */
export interface HostAgentDiagnosis { found: string | null; program?: string; hint: 'chosen-missing' | 'wsl' | 'unusable' | 'none' | null; text: string }

export interface HostAgentUpdate {
  status: 'unchecked' | 'checking' | 'current' | 'available' | 'unknown' | 'unconfirmed' | 'managed' | 'queued' | 'updating' | 'error';
  version?: string | null;
  latestVersion?: string | null;
  checkedAt?: number;
  error?: string | null;
  action?: { kind: 'command' | 'link' | 'desktop'; command?: string; url?: string; managed?: boolean } | null;
}

/** The API a person's own key is for: OpenAI's Responses or Chat Completions, or Anthropic's Messages. */
export type HostByokFormat = 'responses' | 'chat' | 'anthropic';

/**
 * One agent as the app has it. `status`: ready · off (disconnected in the app; its own sign-in is kept) · sign-in (its
 * own sign-in is needed) · waiting (signing in, in Terminal) · missing (connection component not found) ·
 * key (no key set up) · unavailable (not offered yet) · checking. `account`: whose sign-in it uses, as the program says
 * (no key or token).
 */
export interface HostAgent {
  id: HostAgentId;
  name: string;
  shown: boolean;
  status: 'ready' | 'off' | 'sign-in' | 'waiting' | 'missing' | 'key' | 'unavailable' | 'offline' | 'checking';
  install?: string | null;
  /** What installing it takes, when `install` is not a download: 'code-tab', Claude Code comes with the Claude app (its Code tab). */
  setupRequired?: string | null;
  /** The desktop app when only that is here (`Cursor`), and the official command that installs the connection component. */
  app?: string | null;
  installer?: string | null;
  /** Its installer is running in a terminal window: it is looked for again until it is there. */
  installIssue?: 'timeout' | 'failed' | 'closed' | 'notFound';
  installing?: boolean;
  /** The program used (the person's own agents), and the one the person chose for it, if they did. */
  path?: string | null;
  chosen?: string | null;
  /** Changes when configuration is explicitly refreshed, so model menus discard older probes. */
  configurationRevision?: number;
  error?: string;
  /** Last actionable model failure; finding a program or opening a protocol session does not clear it. */
  connectionIssue?: { kind: 'quota' | 'credentials'; message: string };
  /** Found, but it cannot read its own settings (Codex's config file), as it says: no session starts until fixed. */
  problem?: string;
  /** Older than the chat was tried with (Claude Code): its version, the one tried, the command that updates it, and `app` when its app updates it. */
  outdated?: { version: string; tested: string; update: string | null; app?: boolean } | null;
  update?: HostAgentUpdate;
  account?: HostAgentAccount;
  /** It signs out with its own command, so the app can switch its account (`agents.switchAccount`); else that is done in the agent itself. */
  signOut?: boolean;
  /** Without a sign-out command, it switches in a session of its own, which the app opens in Terminal: the command that
      signs out there (`/logout`). */
  switchIn?: string;
  /** The own key's models, each set up on its own; the first is the one a conversation starts on. */
  byok?: { models: HostOwnModel[] };
  openfilm?: { order: string[]; hidden: string[]; defaultOrder: string[]; model?: string; models: HostOpenFilmModel[] };
  catalog?: HostAgentCatalog;
}

export interface HostAgentOption {
  id: string; name?: string; category?: string; type?: string; currentValue?: unknown;
  options?: Array<{ value: unknown; name: string; description?: string; disabled?: boolean }>;
}
export interface HostAgentCatalog {
  models: Array<{ id: string; name: string; shown: boolean }>;
  defaultOrder: string[];
  options: HostAgentOption[];
  byModel: Record<string, HostAgentOption[]>;
  updatedAt: number;
  revision?: number;
  refreshing: boolean;
  error?: string;
}

export interface HostOpenFilmModel { id: string; name: string; shown: boolean; available: boolean; levels?: string[]; effort?: string }

/**
 * One of the person's own models: its `id` (the app's), the `name` the chat's menu shows, its service (API `format`
 * and `baseUrl`), the `model` asked for there, its efforts, its `context` length in tokens (none: 128K), and the last
 * four characters of its key.
 */
export interface HostOwnModel extends HostByokEffort { id: string; name: string; format: HostByokFormat; baseUrl: string; model: string; context?: number; last4: string }

/** What setting up one of the person's own models sends: `id` to change one, no `key` to keep its key, no `context` for 128K. */
export interface HostOwnModelConfig { id?: string; name?: string; format: HostByokFormat; baseUrl: string; model: string; key?: string; levels: HostByokEffortLevel[]; effort: HostByokEffortLevel; context?: number }

/**
 * The reasoning efforts a model of the person's own key offers, in this order (`auto`: none is sent, the service decides),
 * and the one a conversation starts on. A model given none offers `auto` alone.
 */
export const BYOK_EFFORTS = ['auto', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type HostByokEffortLevel = (typeof BYOK_EFFORTS)[number];
export interface HostByokEffort { levels: HostByokEffortLevel[]; effort: HostByokEffortLevel }

/**
 * What is left of an agent's plan: each window's share used (0–100), how long it is (minutes) and when it resets (ms);
 * `kind`: five_hour · seven_day · window (another length).
 * `account`: whose it is, when the program says it here (Codex's email and plan).
 */
export interface HostAgentUsage {
  plan: string | null;
  windows: Array<{ kind: 'five_hour' | 'seven_day' | 'window'; minutes: number | null; usedPercent: number; resetsAt: number | null }>;
  account?: { email?: string; plan?: string };
}

/** Whose sign-in an agent uses: how (a claude.ai or ChatGPT account, an API key…), and what the program tells of it. */
export interface HostAgentAccount { method: 'claude.ai' | 'console' | 'api-key' | 'chatgpt' | 'other'; email?: string; org?: string; plan?: string }

/** A box on a picture, in its pixels (a plugin's stage: the film's is film.html's). */
export interface StageBox { x: number; y: number; w: number; h: number }

/**
 * A picture for a reference, for its pill and for the agent. Either `src`, an address the host can load (a still on
 * Studio's origin, a data: URL), or `viewer`: what a workbench shows right now, which the host takes itself as it hears
 * of the reference. `crop`, when only part of it is meant, is that part in pixels of a picture of size `stage`.
 */
export interface StudioRefImage { src?: string; viewer?: boolean; crop?: StageBox; stage?: { w: number; h: number } }

/**
 * Studio's own things the person points at, as its own code names them (lib/own-references makes each a reference;
 * a plugin's things are references its plugin makes, the film's by the film library):
 *
 *   · file     a file of the project (the media pane): its path, kind, and length / size when known; when a service
 *              made it (studio/server/media-made.mjs), how (`made`: the words it was asked with, who made it, the model);
 *              a stretch of it (`start`–`end`, its seconds), when only that is meant (the part marked in Cut's source viewer)
 *   · folder   a folder in the project, including a linked folder, named by its project path
 *   · example  an example (the Community's), or a part of it (`start`–`end`, a `segment` it names): where it comes
 *              from (`url`), and its folder on this computer to read how it is made (`folder`: fetched by the app when
 *              the message is sent, if not yet); `files`, the files of it a plugin keeps beside the rest (its board…)
 *   · voice    a voice of the library (the assets drawer's Voices) to speak a voice-over in: its service (`provider`,
 *              named `service`), its `id` there, and how the agent speaks in it now (`via`: the provider `openfilm media get tts`
 *              runs, `models`: those it may name; none: not connected yet)
 */
export type StudioRef = (
  | { kind: 'folder'; path: string }
  | { kind: 'file'; path: string; fileKind: string; duration?: number; w?: number; h?: number; made?: { prompt?: string; by?: string; model?: string }; start?: number; end?: number }
  | { kind: 'example'; id: string; title: string; url: string; folder?: string; start?: number; end?: number; segment?: string; description?: string; files?: Array<{ path: string; plugin: string }> }
  | { kind: 'voice'; provider: string; service: string; id: string; name: string; via: string | null; models: string[]; language?: string | null; description?: string | null }
) & { image?: StudioRefImage };

/**
 * The drag type a thing pointed at carries when dragged out of Studio (a thing of a workbench's, a file of the media
 * pane): a JSON array of references (lib/references). The app's composer takes them as its pills.
 */
export const STUDIO_REF_TYPE = 'application/x-openfilm-ref';

/**
 * What an app can ask Studio to show: a file of the media pane, whatever a link names (`open`), a workbench.
 *
 * And what a chat points at: its pill pressed (`show-reference`), the one under the pointer (`highlight-reference`,
 * null: none), the references of the message being written, in its order (the numbers the agent reads them by:
 * `draft-references`, empty: sent or cleared). The shell gives each to the workbenches it is a thing of (studio/hub);
 * one of Studio's own (a file) is told to every workbench as `highlight`.
 */
export type StudioCommand =
  | { type: 'show-workbench'; projectId: string; workbench: string }
  | { type: 'set-editor-hidden'; projectId: string; hidden: boolean }
  | { type: 'show-file'; path: string }
  | { type: 'show-folder'; path: string }
  /* a link to a thing of the project (lib/links): the workbench that shows its file shown, and showing it */
  | { type: 'open'; link: string }
  | { type: 'show-reference'; reference: Reference }
  | { type: 'highlight-reference'; reference: Reference | null }
  | { type: 'draft-references'; references: Reference[] }
  /* the shell's, to the workbenches: one of Studio's own things the chat points at (null: none) */
  | { type: 'highlight'; ref: StudioRef | null }
  /* the app's chat sends the person to Settings (an agent to set up) */
  | { type: 'settings'; section?: 'agents' | 'providers' | 'account' }
  /* the app's chat shows the plugins' window (the installed, Discover, or a skill's page) or the projects window's
     examples (an example's page); none: the examples */
  | { type: 'show-examples'; open?: CommunityItem };

export interface HostWorkbench {
  projectId: string;
  current: string | null;
  available: readonly string[];
  hidden?: boolean;
}

/**
 * A skill or an example to open on its page (a pill of one clicked); `plugins`, the plugins' window (the chat's button);
 * `discover`, OpenFilm's skills to install (an empty project's "More skills"); or `examples`, the examples to start
 * from (its "Start from an example").
 */
export type CommunityItem = { kind: 'skill'; name: string } | { kind: 'example'; id: string } | { kind: 'discover' } | { kind: 'plugins' } | { kind: 'examples' }
  /* the Community's plugins or skills: what the person has of them, then what there is to add */
  | { kind: 'community'; tab: 'plugins' | 'skills' }
  /* the person's own skills (lib/plugins-window openYourSkills): the Library's 插件和技能 › 技能, not the Community */
  | { kind: 'your-skills' };

const hostOfPage = (): StudioHost | null => (globalThis as { openfilmHost?: StudioHost }).openfilmHost ?? null;
/**
 * The app Studio is embedded in, read as Studio's modules start and again as its page starts (applyStudioHost): a page
 * that builds Studio in sets it in a module of its own, which a build split into several files may run after this one.
 */
export let studioHost: StudioHost | null = hostOfPage();

/** Make room for the host window's controls, and let Studio's top bars drag the window (see `titlebar`). */
export function applyStudioHost(root: HTMLElement = document.documentElement) {
  studioHost = hostOfPage();
  const titlebar = studioHost?.titlebar;
  if (!titlebar) return;
  /* in the page's px: the page zoomed out, the controls take more of them (the app tells each change) */
  const set = (inset: unknown, insetRight?: unknown) => {
    const right = typeof insetRight === 'number' && Number.isFinite(insetRight) && insetRight > 0 ? Math.min(insetRight, 300) : 0;
    root.toggleAttribute('data-host-titlebar-right', right > 0);
    if (right) root.style.setProperty('--titlebar-right-x', `${right}px`);
    else root.style.removeProperty('--titlebar-right-x');
    if (typeof inset !== 'number' || !Number.isFinite(inset) || inset < 0) return;
    root.style.setProperty('--titlebar-logo-x', `${Math.min(inset, 200)}px`);
    root.dataset.hostTitlebarInset = inset === 0 ? 'none' : 'controls';
  };
  root.dataset.hostTitlebar = '';
  set(titlebar.inset, titlebar.insetRight);
  titlebar.onChange?.(set);
}

/** The app's own panel as it tells Studio of it (see `panel`). */
export type HostPanelState = { open: boolean; width: number; preferredWidth?: number; side?: 'left' | 'right'; libraryDock?: 'left' | 'right' | 'bottom' | 'chat' | 'top'; assets?: { open: boolean; bottom: number; beside?: number } };
/** The app's own panel (see `panel`): whether it is open and how wide, its side and the library's place (null: the app
    does not say), and its assets drawer, kept current. Null without one. */
export type HostPanel = {
  label: string;
  open: boolean;
  width: number;
  preferredWidth: number;
  side: 'left' | 'right' | null;
  libraryDock: 'left' | 'right' | 'bottom' | 'chat' | 'top' | null;
  setOpen: (open: boolean) => void;
  /** null: the app keeps no assets of its own (Studio's left pane holds them) */
  /** `bottom`: how much of the drawer's foot the app's composer covers; `beside`: as much beside its way back to the
      chat, which covers the middle only */
  assets: { open: boolean; bottom: number; beside: number; setOpen: (open: boolean) => void } | null;
  setWidth: (width: number, done?: boolean) => void;
  setBounds: (bounds: { left: number; top: number; width: number; height: number } | null) => void;
  setPlacement: (placement: { side: 'left' | 'right'; libraryDock: 'left' | 'right' | 'bottom' | 'chat' | 'top' }) => void;
  setAssetsTop: (height: number) => void;
};

/**
 * Studio's to the app's chat in the same page, where no project is open (the window's home): take the person's words,
 * a new conversation begun there (its first message makes a folder of its own: the chat's HomeChat). A window event.
 */
export const HOME_CHAT = 'openfilm:home-chat';

export const workspaceOrigin = () => ({ left: 0, top: DESKTOP_TITLEBAR_HEIGHT });

/**
 * The panel's width as --host-panel-width, set the moment the app tells it: what sits beside the panel reads it, so
 * while the panel's seam is dragged the two move in the same frame, before Studio renders. It is set on the elements
 * that read it (`data-host-panel`) and on nothing else, and is not inherited: set on the page's root, as it was, each
 * step of a drag had the style of every element of the page worked out again (all of them inherit a custom property),
 * a frame's whole time with the library's tiles in the page (2026-12-11, a library of many pages). An element drawn
 * since the last change reads the width React drew it with (hostPanelWidth's fallback) until the next.
 */
export const HOST_PANEL = 'data-host-panel';
let panelPx = 0;
/** The panel's width for a style, of an element that carries `data-host-panel`. */
export const hostPanelWidth = () => `var(--host-panel-width, ${panelPx}px)`;
try {
  /* no initial value (any syntax), so an element it is not set on takes the fallback */
  if (typeof CSS !== 'undefined' && 'registerProperty' in CSS) CSS.registerProperty({ name: '--host-panel-width', syntax: '*', inherits: false });
} catch { /* registered already (the module loaded again) */ }
function keepPanelWidth({ open, width }: { open: boolean; width: number }) {
  const px = open ? width : 0;
  if (px === panelPx) return;
  panelPx = px;
  for (const el of document.querySelectorAll<HTMLElement>(`[${HOST_PANEL}]`)) el.style.setProperty('--host-panel-width', `${px}px`);
}

export function useHostPanel(): HostPanel | null {
  const panel = studioHost?.panel;
  const preferredWidth = React.useRef(panel?.preferredWidth || panel?.width || 420);
  const read = (next: HostPanelState) => {
    if ((next.preferredWidth ?? next.width) > 0) preferredWidth.current = next.preferredWidth || next.width;
    return {
      open: Boolean(next.open),
      width: Math.max(0, Number(next.width) || 0),
      preferredWidth: preferredWidth.current,
      side: next.side === 'left' || next.side === 'right' ? next.side : null,
      libraryDock: next.libraryDock && ['left', 'right', 'bottom', 'chat', 'top'].includes(next.libraryDock) ? next.libraryDock : null,
      assetsOpen: Boolean(next.assets?.open),
      bottom: Math.max(0, Number(next.assets?.bottom) || 0),
      beside: Math.max(0, Number(next.assets?.beside ?? next.assets?.bottom) || 0),
    };
  };
  const [state, setState] = React.useState(() => (panel ? read(panel) : null));
  React.useEffect(() => {
    if (!panel) return;
    keepPanelWidth(read(panel));
    const stop = panel.onChange((next) => {
      const now = read(next);
      keepPanelWidth(now);
      setState(now);
    });
    return typeof stop === 'function' ? stop : undefined;
  }, [panel]);
  if (!panel || !state) return null;
  const setAssetsOpen = panel.setAssetsOpen;
  return {
    label: panel.label,
    open: state.open,
    width: state.width,
    preferredWidth: state.preferredWidth,
    side: state.side,
    libraryDock: state.libraryDock,
    setOpen: (open) => panel.setOpen(open),
    setWidth: (width, done) => panel.setWidth?.(width, done),
    setBounds: bounds => panel.setBounds?.(bounds),
    setPlacement: placement => panel.setPlacement?.(placement),
    setAssetsTop: height => panel.setAssetsTop?.(height),
    assets: setAssetsOpen ? { open: state.assetsOpen, bottom: state.bottom, beside: state.beside, setOpen: (open) => setAssetsOpen(open) } : null,
  };
}

/** The app's update to show in the top bar (see `update`), kept current. Null without one. */
export function useHostUpdate(): { update: HostUpdate; restart: () => Promise<{ ok: boolean; error?: string }> } | null {
  const host = studioHost?.update;
  const [update, setUpdate] = React.useState<HostUpdate | null>(null);
  React.useEffect(() => host?.onChange(setUpdate), [host]);
  return host && update ? { update, restart: host.restart } : null;
}
