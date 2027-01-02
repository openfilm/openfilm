/**
 * The window is one page: Studio's editor, and the chat in the column Studio leaves for it. This is what each gets
 * from the other and from the app, in the page:
 *
 *   · window.openfilmHost    Studio's host (its lib/host.ts StudioHost): the window's controls, the chat's column,
 *                            "Reference in chat", Settings → Agents.
 *   · window.openfilmDesktop the chat's bridge (chat/src/app-bridge.ts and lib/desktop-bridge.ts).
 *
 * What only the app can do (the agents, a file on the disk, the window, updates) is the preload's `openfilmNative`
 * (src/preload.cjs). Imported before Studio's modules and the chat's: Studio reads its host as it loads.
 */
import { flushSync } from 'react-dom';
import type { HostSkillElsewhere, HostSkillKept, HostSkillLook } from 'openfilm/studio-ui/lib/host.ts';
import { keyAction } from 'openfilm/studio-ui/lib/keymap-store.ts';
import { parseLink } from 'openfilm/studio-ui/lib/links.ts';
import { fileAroundPart, linkIntoPart, referenceId, referenceIntoPart, referenceOutOfPart } from 'openfilm/studio-ui/lib/references.ts';
import { answerPartTabs, partTabs, setPartAim, setRunningTurns, showPart, type PartAimBy, type PartTabsAsk, type PartTabsShown, type PartTurn } from 'openfilm/studio-ui/lib/part-tabs.ts';
import { typedAddress } from '../src/browser-policy.mjs';
import { macInset, overlayButtons, windowsInset } from '../src/titlebar.mjs';
import { windowRect } from '../src/page-zoom.mjs';
import { DESKTOP_TITLEBAR_HEIGHT, workspaceChatWidth } from 'openfilm/studio-ui/lib/workspaces.ts';
import type { CommunityItem, FirstMessage, HostAgent, HostAsk, ConversationManagerSlot, HostConversationEdit, HostConversationList, HostProjectConversations, HostProject as Project, HostUpdate, HostUpdateState, HostWatching, HostWorkbench, HostWorkbenchWindow, PlanLimits, PlanRunState, PlanSummary, Reference, ReferenceSelection, StudioCommand, StudioHost, StudioReferences } from 'openfilm/studio-ui/lib/host.ts';

type Listener<T> = (value: T) => void;
type Stop = () => void;
type Theme = 'light' | 'dark';

interface Native {
  platform: string;
  onPausePreview(listener: () => void): Stop;
  previewResumed(): void;
  hello(): Promise<{ previewPaused: boolean; flavor: string; version: string; guide: number; ffmpeg: unknown; chatOpen: boolean; chatWidth: number; chatMin: number; studioMin: number; fullScreen: boolean }>;
  pathForFile(file: File): string;
  chatFile(path: string, action: 'check'): Promise<boolean | 'outside'>;
  chatFile(path: string, action: 'open'): Promise<boolean | 'browser-off'>;
  chatFile(path: string, action: 'copy' | 'reveal'): Promise<boolean>;
  revealPath(path: string): Promise<void>;
  pickFolder(options?: { title?: string; button?: string; at?: string }): Promise<string | null>;
  pickFiles(options?: { title?: string; button?: string }): Promise<string[]>;
  social: Omit<NonNullable<StudioHost['social']>, 'fromExport' | 'reveal'>;
  /* base64: a JPEG, or a PNG with `lossless` */
  capture(rect: { x: number; y: number; width: number; height: number }, how?: { lossless?: boolean }): Promise<string | null>;
  appFocused(): Promise<boolean>;
  agents: NonNullable<StudioHost['agents']>;
  /* the connectors (src/connectors.mjs) */
  connectors: NonNullable<StudioHost['connectors']>;
  /* the window's tabs (src/tabs.mjs) */
  conversations: Required<Pick<NonNullable<StudioHost['conversations']>, 'list' | 'listMany'>> & {
    /* `message`: a new conversation's first message, sent by its chat as it opens */
    open(projectId: string, sessionId: string | null, message?: FirstMessage): Promise<unknown>;
    switching(): void;
    onSelect(listener: Listener<{projectId: string; sessionId: string | null; message?: FirstMessage}>): Stop;
    edit(projectId: string, sessionId: string, edit: HostConversationEdit): Promise<boolean>;
    onEdit(listener: Listener<{projectId: string; sessionId: string; edit: HostConversationEdit}>): Stop;
    publish(projectId: string, list: HostConversationList | null): void;
    onChanged(listener: Listener<{projectId: string}>): Stop;
  };
  tabs: NonNullable<StudioHost['tabs']>;
  festivalStatus: NonNullable<StudioHost['festivalStatus']>;
  localAgents: Record<string, unknown>;
  chat: Record<string, (...args: never[]) => Promise<unknown>>;
  /* the plan workbench's runner (src/plan-ipc.mjs): the board's run, told as it changes */
  plan: {
    state(): Promise<PlanRunState | null>;
    start(opts: Record<string, unknown>): Promise<void>;
    pause(): Promise<void>;
    resume(): Promise<void>;
    stop(): Promise<void>;
    setParallel(n: number): Promise<void>;
    setLimits(limits: PlanLimits): Promise<void>;
    answer(task: string, ok: boolean, reason?: string): Promise<void>;
    reclaim?(task: string): Promise<void>;
    setMode?(opts: Record<string, unknown>): Promise<{ ok: boolean }>;
    summary?(projectId: string): Promise<PlanSummary | null>;
    askSeen?(ask: Record<string, unknown>): Promise<unknown>;
    onState(listener: Listener<PlanRunState>): Stop;
  };
  /* the composer's Skills button (src/skills-ipc.mjs) */
  skills: Record<string, (...args: never[]) => Promise<unknown>>;
  prefs: { get(): Promise<AppPrefs>; set(next: Partial<AppPrefs>): Promise<unknown>; onChange(listener: Listener<AppPrefs>): Stop };
  saveLayout(layout: { chatOpen: boolean; chatWidth: number }): void;
  setTheme(theme: Theme | 'system'): void;
  setLanguage(language: string): void;
  onFullScreen(listener: Listener<boolean>): Stop;
  firstWindow(small: boolean, animate?: boolean): Promise<'centered' | { x: number; y: number } | undefined>;
  guideSeen(version: number): void;
  zoomFactor(): number;
  zoomed(): void;
  onToggleChat(listener: Listener<void>): Stop;
  onOpenSettings(listener: Listener<void>): Stop;
  /* an openfilm:// link (src/deep-links.mjs): what it names in the community */
  takeLink(): Promise<{ kind: 'community'; uid: string } | null>;
  onOpenLink(listener: Listener<{ kind: 'community'; uid: string }>): Stop;
  onStudioBrowser(listener: Listener<unknown>): Stop;
  /* the browser (src/browser.mjs): an agent drives a tab of this page's project (src/browser-door.mjs) */
  browser?: { open(text: string): Promise<string | null>; closeTabs(): Promise<void>; onShow?(listener: Listener<{ projectId: string }>): Stop };
  /* pages of the web looked at out of sight (src/browser.mjs) */
  library?: NonNullable<StudioHost['library']>;
  sites?: Omit<NonNullable<StudioHost['sites']>, 'address'>;
  /* the person's own browsers let in (src/extension-door.mjs) */
  extension?: NonNullable<StudioHost['extension']>;
  web?: { look(address: string): ReturnType<NonNullable<StudioHost['web']>['look']>; lookAway(): void; picture(address: string, page: string): Promise<{ type: string; bytes: Uint8Array<ArrayBuffer> } | null>;
    watch?(address: string, name: string): ReturnType<NonNullable<NonNullable<StudioHost['web']>['watch']>>; watchAway?(name: string): void; onWatching?(listener: (now: HostWatching & { name: string }) => void): () => void };
  /* the editors in windows of their own (src/workbench-windows.mjs): this page's own (null: the main window's page) */
  window?: { projectId: string; workbench: string } | null;
  windows?: {
    list(): Promise<HostWorkbenchWindow[]>;
    onChange(listener: Listener<HostWorkbenchWindow[]>): Stop;
    tabMenu?: NonNullable<StudioHost['windows']>['tabMenu'];
    open(request: { projectId: string; page: string; workbench: string; at?: { x: number; y: number } | null }): Promise<unknown>;
    show(projectId: string, workbench: string): Promise<unknown>;
    dock(): Promise<unknown>;
    raise(): Promise<unknown>;
    title(text: string): void;
    toChat(kind: string, value: unknown): void;
    toMain(command: { type: 'open'; link: string }): void;
    onFromWindow(listener: Listener<{ kind: string; value: unknown }>): Stop;
    toWindows(kind: string, value: unknown): void;
    onToStudio(listener: Listener<{ kind: string; value: unknown }>): Stop;
  };
  onFfmpeg(listener: Listener<unknown>): Stop;
  onUpdate(listener: Listener<HostUpdateState | null>): Stop;
  restartToUpdate(): Promise<{ ok: boolean; error?: string }>;
  updateState(): Promise<HostUpdateState | null>;
  checkForUpdate(): Promise<HostUpdateState | null>;
}

const native = (window as unknown as { openfilmNative: Native }).openfilmNative;
const hello = native.hello();
/**
 * This page's own window, when it shows one workbench of a project's alone (src/workbench-windows.mjs: an editor taken
 * out of the main window, beside it): no chat here, what is pointed at goes to the project's chat in the main window,
 * and what that chat points at in this workbench comes here. Null: the main window's page.
 */
export const ownWindow = native.window ?? null;
export const guideSeen = (version: number): void => native.guideSeen(version);
let restoreAt: Awaited<ReturnType<Native['firstWindow']>>;
/** Fit the window to the guide, then restore the workspace behind it. */
export async function firstWindow(small: boolean, guide?: HTMLElement | null): Promise<void> {
  if (small || !guide || !restoreAt) {
    restoreAt = await native.firstWindow(small);
    if (guide && restoreAt === 'centered') guide.dataset.firstCentered = '';
    return;
  }
  const target = restoreAt;
  restoreAt = undefined;
  // The Mac window already frames the middle of a full-size page. Let its edges
  // open around the guide while the page reveals the workspace in parallel.
  if (target === 'centered') {
    if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) await native.firstWindow(false);
    else void native.firstWindow(false, true).catch(() => {});
    return;
  }
  // The guide may have been dragged. Keep it in place on screen as the window opens around it.
  const scale = native.zoomFactor();
  guide.dataset.firstExpanding = '';
  guide.style.setProperty('--first-left', (window.screenX - target.x) / scale + 'px');
  guide.style.setProperty('--first-top', (window.screenY - target.y) / scale + 'px');
  // A resize can reach the page well before setBounds returns to the main process.
  return new Promise<void>(resolve => {
    const done = () => { window.removeEventListener('resize', done); resolve(); };
    window.addEventListener('resize', done);
    void native.firstWindow(false).then(done, done);
  });
}

/** A value that tells its listeners when it changes. */
function signal<T>(value: T) {
  const listeners = new Set<Listener<T>>();
  return {
    get: () => value,
    set(next: T) { value = next; for (const listener of listeners) listener(next); },
    on(listener: Listener<T>): Stop { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
const events = <T,>() => signal<T>(undefined as T);
const workbench = signal<HostWorkbench | null>(null);

/* ── the chat's column, left of Studio: open or not, how wide, and the assets drawer over it ── */
const TOP_BAR = DESKTOP_TITLEBAR_HEIGHT;
const column = document.getElementById('of-chat')!;
const layout = { open: true, width: 420, min: 340, studioMin: 640, side: 'left' as 'left' | 'right', libraryDock: 'left' as 'left' | 'right' | 'bottom' | 'chat' | 'top' };
/** the assets open in the column (Studio draws them, above the composer); `bottom`: the composer's height, all the
    chat shows then */
const assets = { open: false, bottom: 120, beside: 120 };
/** the assets in the column: over the chat (`chat`) or above it (`top`, the column split, the chat below them) */
const inColumn = () => layout.libraryDock === 'chat' || layout.libraryDock === 'top';
/** above the chat and open: how much of the column's top Studio's drawer takes */
let assetsTop = 0;
const assetsSignal = signal(false);
const assetsOverlaySignal = signal(false);
/** the column's side and where the library goes (in the column, or docked beside it): the chat's … menu sets them,
    Studio keeps them for every workbench */
type Placement = { side: 'left' | 'right'; libraryDock: 'left' | 'right' | 'bottom' | 'chat' | 'top' };
const placementSignal = signal<Placement>({ side: layout.side, libraryDock: layout.libraryDock });
const chatOpenSignal = signal(true);

/** The column's width as the window allows it: Studio keeps its least width, the chat its own while it fits. */
let workspaceBounds: { left: number; top: number; width: number; height: number } | null = null;
let workspaceLeft = 0;
const shownWidth = () => workspaceBounds && layout.open ? workspaceBounds.width : (layout.open ? workspaceChatWidth(Math.max(0, innerWidth - workspaceLeft), layout.width, layout.min, layout.studioMin) : 0);
const panelState = () => ({ open: layout.open, width: shownWidth(), preferredWidth: layout.width, side: layout.side, libraryDock: layout.libraryDock, assets: { open: assets.open && (!inColumn() || layout.open), bottom: assets.bottom, beside: assets.beside } });
const panelListeners = new Set<Listener<ReturnType<typeof panelState>>>();

function place() {
  /* a project's page has its conversations; the window's home has a chat too, where a conversation begun makes a
     folder of its own (chat/src/components/HomeChat). A page that showed a project and left it keeps that project's
     chat mounted, hidden, while the projects cover it */
  column.hidden = Boolean(ownWindow) || !layout.open || (!onProject() && project.get() !== null);
  const topAssetsHeight = layout.libraryDock === 'top' && assets.open ? assetsTop : 0;
  column.style.width = `${shownWidth()}px`;
  column.style.top = `${(workspaceBounds?.top ?? TOP_BAR) + topAssetsHeight}px`;
  column.style.left = workspaceBounds ? `${workspaceBounds.left}px` : layout.side === 'left' ? `${workspaceLeft}px` : 'auto';
  column.style.right = workspaceBounds ? 'auto' : layout.side === 'right' ? '0px' : 'auto';
  column.style.bottom = workspaceBounds ? 'auto' : '0px';
  column.style.height = workspaceBounds ? `${Math.max(0, workspaceBounds.height - topAssetsHeight)}px` : 'auto';
  column.toggleAttribute('data-workspace-bounds', workspaceBounds !== null);
  column.dataset.side = layout.side;
  /* the column never moves or resizes for the assets: the chat shows only its composer then, and the rest of the
     column lets the drawer under it be seen and used (shell.css) */
  const overlay = assets.open && layout.open && layout.libraryDock === 'chat';
  column.toggleAttribute('data-assets-open', overlay);
  assetsOverlaySignal.set(overlay);
  const state = panelState();
  for (const listener of panelListeners) listener(state);
}
addEventListener('resize', place);

function setChatOpen(open: boolean) {
  if (open === layout.open) return;
  layout.open = open;
  flushSync(() => {
    if (!open && assets.open && inColumn()) { assets.open = false; assetsSignal.set(false); }
    place();
    chatOpenSignal.set(open);
  });
  native.saveLayout({ chatOpen: layout.open, chatWidth: layout.width });
}
function setChatWidth(width: number, done = false) {
  if (!Number.isFinite(width)) return;
  layout.width = Math.round(Math.max(layout.min, Math.min(width, 800)));
  place();
  if (done) native.saveLayout({ chatOpen: layout.open, chatWidth: layout.width });
}
function setPlacement(placement: Placement) {
  if (layout.side === placement.side && layout.libraryDock === placement.libraryDock) return;
  layout.side = placement.side; layout.libraryDock = placement.libraryDock;
  if (assets.open && inColumn() && !layout.open) setChatOpen(true);
  place();
  placementSignal.set({ side: layout.side, libraryDock: layout.libraryDock });
}
function setAssetsOpen(open: boolean) {
  if (open && !layout.open && inColumn()) setChatOpen(true);
  assets.open = open && (!inColumn() || layout.open);
  /* the chat folding to its composer and Studio's drawer appearing are one frame: neither is seen without the other */
  flushSync(() => {
    assetsSignal.set(assets.open);
    place();
  });
}
native.onToggleChat(() => setChatOpen(!layout.open));

/* ── the theme and the language are the page's (Studio sets them on <html>) ── */
const root = document.documentElement;
const themeOf = (): Theme => (root.dataset.theme === 'dark' ? 'dark' : 'light');
const theme = signal<Theme>(themeOf());
const language = signal(root.lang || 'en');
/* A choice of System must reach Electron even when it currently resolves to the same colour. */
const sendTheme = () => native.setTheme(root.dataset.themeMode === 'system' ? 'system' : themeOf());
new MutationObserver(() => {
  if (themeOf() !== theme.get()) theme.set(themeOf());
  sendTheme();
  if ((root.lang || 'en') !== language.get()) language.set(root.lang || 'en');
}).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-theme-mode', 'lang'] });
/* the window behind the page, and the system's menus and dialogs, take the same theme */
sendTheme();
/* and the app keeps the language, for the window it shows before the page (an update installed at launch) */
native.setLanguage(language.get());
language.on((next) => native.setLanguage(next));

/* ── the project Studio shows (its address, /projects/<id>) ── */
const project = signal<Project | null>(null);
const conversationList = signal<HostProjectConversations | null>(null);
const titleSlot = signal<HTMLElement | null>(null);
const managerSlot = signal<ConversationManagerSlot | null>(null);
/* a conversation asked for (with a new one's first message) before the project's chat listens, given to it once it does */
let pendingConversation: { projectId: string; sessionId: string | null; message?: FirstMessage } | null = null;
let conversationAction: { projectId: string; select: (id: string | null, message?: FirstMessage) => void } | null = null;
/* the chat of the project shown changes its own conversations (the sidebar asks it; another window's sidebar too) */
let conversationEditor: { projectId: string; edit: (id: string, edit: HostConversationEdit) => boolean } | null = null;
native.conversations.onEdit(request => {
  if (request.projectId === chatProjectId() && conversationEditor?.projectId === request.projectId) conversationEditor.edit(request.sessionId, request.edit);
});

function selectConversation(request: {projectId: string; sessionId: string | null; message?: FirstMessage}) {
  if (request.projectId !== chatProjectId()) return;
  setChatOpen(true);
  if (assets.open && layout.libraryDock === 'chat') setAssetsOpen(false);
  if (conversationAction?.projectId === request.projectId) conversationAction.select(request.sessionId, request.message);
  else pendingConversation = request; // a cold project may still be reading its on-disk chat
}
native.conversations.onSelect(selectConversation);
/* the chat's conversations, for this page's sidebar, and told to the app for the other tabs' (only when they change) */
let publishedChats: { projectId: string; told: string } | null = null;
function publishConversations(next: HostProjectConversations | null) {
  conversationList.set(next);
  if (next) {
    const { projectId: id, ...list } = next;
    const told = JSON.stringify(list);
    if (publishedChats?.projectId === id && publishedChats.told === told) return;
    if (publishedChats && publishedChats.projectId !== id) native.conversations.publish(publishedChats.projectId, null);
    publishedChats = { projectId: id, told };
    native.conversations.publish(id, list);
  } else if (publishedChats) {
    native.conversations.publish(publishedChats.projectId, null);
    publishedChats = null;
  }
}
let projectReady: Promise<void> = Promise.resolve();
let projectRequest = 0;
const projectId = () => /^\/projects\/([\w-]+)/.exec(location.pathname)?.[1] ?? null;
function projectChanged(next: Project, request?: number) {
  const current = project.get();
  /* A renamed parent moves the open timeline too. Update the chat's root before handling the
     timeline's new path, so the page keeps the parent's conversations. */
  if (next.id !== projectId() && !(within && next.id === current?.id)) return;
  /* Studio says so of the project its page shows (each time that page's events connect, on a rename): a part of the
     chat's project (a timeline, its own project in one of its folders) leaves the chat the project's, as follow() does.
     Taken, it made the timeline the chat's project: its own conversations, and no tabs for the chat to read. */
  if (request === undefined && current && current.id !== next.id && partFolder(current.path, next.path)) return;
  if (request === undefined) projectRequest += 1;
  else if (request !== projectRequest) return;
  if (current?.id === next.id && current.name === next.name && current.path === next.path) return;
  project.set({ id: next.id, name: next.name, path: next.path });
}
/*
 * A part of the chat's project shown (a timeline of its film, a compound clip's film: a project in one of its folders,
 * not listed): the chat stays the project's, and what Studio points at there is named from the project's folder
 * (lib/references linkOutOfPart). `within`: that folder (`timelines/Vertical/`), '' while the project itself is shown.
 */
let within = '';
/*
 * The project whose chat this page shows: the one shown, or, while a part of one is (a timeline: its own project in
 * `timelines/<name>/`, its id in the address), the project around it. Conversations are the chat's, so a sidebar's
 * click on one of them, on a timeline, opens it here; asked by the address's id, it went to the app as another
 * project's, which put the timeline away for the project's main film.
 */
const chatProjectId = () => (within ? project.get()?.id : null) ?? projectId();
/** `path`'s folder in the project at `around` ('' for none of its), as a link writes it. */
function partFolder(around: string, path: string): string {
  const [a, p] = [around, path].map((x) => x.replace(/\\/g, '/').replace(/\/+$/, ''));
  return p.startsWith(`${a}/`) ? `${p.slice(a.length + 1)}/` : '';
}
async function followPart(id: string, request: number, listed: readonly Project[]) {
  const around = project.get();
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}`);
  const body = await res.json() as { project?: Project };
  const path = body.project?.path;
  if (id !== projectId() || !path) return;
  if (around && partFolder(around.path, path)) {
    if (request === projectRequest && around === project.get()) within = partFolder(around.path, path);
    return;
  }
  /* the page opened on a part (reloaded there, the app reopened on it): no project of the chat's yet, or the part's
     own, which Studio's events gave as the page's first (a real run, 2026-12-04: the chat showed the timeline's own
     conversations, and the tabs no conversation). The chat is the listed project's around it; its reads from before
     cannot put the part back */
  const outer = listed.filter((p) => partFolder(p.path, path)).sort((a, b) => b.path.length - a.path.length)[0];
  if (!outer) { if (request === projectRequest) within = ''; return; }
  if (project.get() !== around && project.get()?.id !== id) return;
  projectRequest += 1;
  within = partFolder(outer.path, path);
  project.set({ id: outer.id, name: outer.name, path: outer.path });
}
async function follow() {
  /* Reads from before a rename or a previous visit cannot restore an old folder. */
  const request = ++projectRequest;
  const id = projectId();
  if (!id) return; // Keep the chat mounted while the project list covers it.
  if (id === project.get()?.id) within = '';
  try {
    const res = await fetch('/api/projects');
    const body = await res.json() as { projects?: Project[] };
    const found = body.projects?.find((p) => p.id === id);
    if (found) { within = ''; projectChanged(found, request); }
    else await followPart(id, request, body.projects ?? []);
  } catch { /* told next time the address changes */ }
}
/* ── the editors in windows of their own (src/workbench-windows.mjs), as the app says they are now ── */
let benchList: readonly HostWorkbenchWindow[] = [];
const benchListeners = new Set<() => void>();
function setBenches(list: unknown) {
  const was = benchList;
  benchList = Array.isArray(list) ? list as HostWorkbenchWindow[] : [];
  for (const listener of [...benchListeners]) listener();
  /* one of this page's project opened: told where the chat's agent is and what its turns write */
  const id = chatProjectId();
  if (!ownWindow && id && benchList.some((w) => w.projectId === id && !was.some((x) => x.projectId === w.projectId && x.workbench === w.workbench))) tellWindows();
}
void native.windows?.list().then(setBenches, () => {});
native.windows?.onChange(setBenches);
/** What the chat points at, for this project's editors in windows of their own (in the chat's words: each takes it into its part). */
function toWindows(kind: string, value: unknown) {
  if (ownWindow || !native.windows) return;
  const id = chatProjectId();
  if (id && benchList.some((w) => w.projectId === id)) native.windows.toWindows(kind, value);
}
/** The chat's turns and aim, for an editor's window just opened (else told as they change). */
function tellWindows() {
  toWindows('turns', turnsRunning);
  toWindows('aim', layout.open ? aimOfChat : null);
}

/*
 * The agent's turns running, by the folder of the project they run in (the chat's record names projects so), told to
 * Studio by each project's id (lib/part-tabs): the parts Studio says each writes show its conversation's agent. Every
 * project the chat has shown here is told, so a turn ending in a project not shown still ends there.
 */
let turnsRunning: ReadonlyArray<PartTurn & { project: string }> = [];
const projectIds = new Map<string, string>();
function tellTurns() {
  const own = project.get();
  if (own) projectIds.set(own.path, own.id);
  for (const [path, id] of projectIds) setRunningTurns(id, turnsRunning.filter((x) => x.project === path).map(({ project: _, ...turn }) => turn));
  toWindows('turns', turnsRunning);
}
project.on(() => tellTurns());
/* where the chat's agent is (lib/part-tabs setPartAim), on the chat's project's tabs while the chat is open */
let aimOfChat: { by: PartAimBy; last?: readonly string[] } | null = null;
function tellAim() {
  const own = project.get();
  /* an editor's own window: as the main window's chat said it (only while it is open) */
  setPartAim(aimOfChat && own && (ownWindow || layout.open) ? { owner: own.id, ...aimOfChat } : null);
  toWindows('aim', layout.open ? aimOfChat : null);
}
project.on(() => tellAim());
chatOpenSignal.on(() => tellAim());
/** The parts of the chat's project as Studio shows them (lib/part-tabs), else null (another project's, or none). */
function partsOfChat(): PartTabsShown | null {
  const now = partTabs.get();
  const own = project.get();
  return now && own && now.owner === own.id ? now : null;
}
/** What Studio points at, as the chat names it; and the chat's references, as Studio does (null: not in the part shown). */
const toChat = (reference: Reference) => referenceOutOfPart(reference, within);
const toStudio = (reference: Reference) => referenceIntoPart(reference, within);
/*
 * What the chat points at in the film of one of the project's parts (a moment of a timeline, a clip of it), shown there:
 * that part is brought to the front first when another is shown, and told once its page is the one in front. With no
 * parts listed (another workbench shown), the edit is opened first, which lists them. Only the last thing asked for,
 * asked of Studio once and not waited for long: a person who goes to another part meanwhile stays there.
 */
const GOING_MS = 10_000;
const PART_FILM = /^(?:timelines\/[^/]+\/)?film\.html$/;
let going: { file: string; until: number; asked?: boolean; tell: () => void } | null = null;
function goOn() {
  const parts = partsOfChat();
  if (!going || !parts) return;
  const part = Date.now() > going.until ? undefined : parts.tabs.find((tab) => tab.file === going!.file);
  if (!part) { going = null; return; }
  if (part.id === parts.shown) {
    const { tell } = going;
    going = null;
    /* its page says so while it comes to the front: told once it has taken over the app's commands too */
    void Promise.resolve().then(tell);
  } else if (!going.asked) { going.asked = true; showPart(part.id); }
}
partTabs.subscribe(goOn);
/** The folder of the part shown ('' the project itself): as the parts listed say, which a switch tells before `within`. */
function shownFolder(): string {
  const parts = partsOfChat();
  const film = parts?.tabs.find((tab) => tab.id === parts.shown)?.file;
  return film ? film.slice(0, film.lastIndexOf('/') + 1) : within;
}
/** `tell` given the link as its part names it, in that part; false when `link` names no part's film. */
function inItsPart(link: string, tell: (link: string) => void): boolean {
  const file = parseLink(link)?.path;
  if (!file) return false;
  const parts = partsOfChat();
  if (parts ? !parts.tabs.some((tab) => tab.file === file) : !PART_FILM.test(file)) return false;
  const hash = link.indexOf('#');
  const own = `${file.slice(file.lastIndexOf('/') + 1)}${hash < 0 ? '' : link.slice(hash).trimEnd()}`;
  going = null;
  if (file === `${shownFolder()}film.html`) { tell(own); return true; }
  going = { file, until: Date.now() + GOING_MS, tell: () => tell(own) };
  if (parts) goOn(); else command?.({ type: 'open', link: 'film.html' });
  return true;
}
/** A file of the project's outside the part shown (its media), pointed out in that part's library. */
function showFileAround(link: string) {
  const path = parseLink(link)?.path;
  if (path) command?.({ type: 'show-file', path: fileAroundPart(path, shownFolder()) });
}
/** A reference of the chat's shown in Studio, in the part it is in. */
function showReference(reference: Reference) {
  const { link } = reference;
  if (link && inItsPart(link, (own) => command?.({ type: 'show-reference', reference: { ...reference, link: own, ...(reference.id === referenceId(link) ? { id: own } : {}) } }))) return;
  const shown = referenceIntoPart(reference, shownFolder());
  if (shown) command?.({ type: 'show-reference', reference: shown });
  else if (link) showFileAround(link);
}
/** A link of the chat's opened in Studio, in the part it is in. */
function openLink(link: string) {
  if (inItsPart(link, (own) => command?.({ type: 'open', link: own }))) return;
  const shown = linkIntoPart(link, shownFolder());
  if (shown !== null) command?.({ type: 'open', link: shown });
  else showFileAround(link);
}
function selectionToChat(next: ReferenceSelection): ReferenceSelection {
  const around = project.get();
  if (!within || !around) return next;
  return {
    ...next, projectId: around.id, refs: next.refs.map(toChat),
    ...(next.range ? { range: toChat(next.range) } : {}), ...(next.moment ? { moment: toChat(next.moment) } : {}),
  };
}
for (const method of ['pushState', 'replaceState'] as const) {
  const original = history[method].bind(history);
  history[method] = (...args: Parameters<History['pushState']>) => { original(...args); projectReady = follow(); place(); };
}
addEventListener('popstate', () => { projectReady = follow(); place(); });
projectReady = follow();

/* ── between Studio and the chat: what is selected, what is referenced, what Studio is asked to show ── */
const selection = signal<ReferenceSelection | null>(null);
/* a reference for the message being written; `instead`: one there whose place it takes */
interface Referred { reference: Reference; instead?: Reference }
const refer = events<Referred>();
const referred = (reference: Reference, instead?: Reference): Referred => ({ reference: toChat(reference), ...(instead ? { instead: toChat(instead) } : {}) });
/* a reference taken out of the message being written, from Studio (what it marked closed there) */
const unrefer = events<Reference>();
/* a skill tried in Studio's library, to be named in the message; and "Add a skill" */
const skillPicked = events<{ name: string; description: string; title?: string; newConversation?: boolean; say?: string }>();
const skillAdd = events<void>();
const asked = events<{ text: string; refs: Reference[] }>();
/** what the pointer is over in Studio (null: nothing), for the chat to light its pills that point at it */
const hover = signal<Reference | null>(null);
/** what Studio answers about references (StudioHost `serve`): what a link names, where a picture is taken from */
let studio: StudioReferences | null = null;
let command: ((command: StudioCommand) => void) | null = null;
/* Chat and native calls can arrive while Studio still reads the project's plugins. Keep the latest
   choice only until that page publishes its workbenches. ProjectFrame resolves outer timeline IDs. */
let pendingWorkbench: { page: string; request: Extract<StudioCommand, { type: 'show-workbench' }> } | null = null;
function showPendingWorkbench() {
  if (!pendingWorkbench || !command) return;
  const { page, request } = pendingWorkbench;
  if (page !== projectId()) { pendingWorkbench = null; return; }
  if (workbench.get()?.projectId !== page) return;
  pendingWorkbench = null;
  command(request);
}
function showWorkbench(id: string, name: string) {
  const page = projectId();
  if (!page || ownWindow) return;
  pendingWorkbench = { page, request: { type: 'show-workbench', projectId: id, workbench: name } };
  showPendingWorkbench();
}
workbench.on(showPendingWorkbench);
if (!ownWindow) native.browser?.onShow?.((shown) => {
  if (typeof shown?.projectId === 'string') showWorkbench(shown.projectId, 'browser');
});
// Use the same project routing as a browser request from chat. This also
// brings a detached browser to the front without creating a second one.
if (!ownWindow && native.browser) addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing || event.repeat || !event.shiftKey || event.altKey || event.code !== 'KeyB') return;
  if (native.platform === 'darwin' ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
  const current = workbench.get();
  if (!current || current.projectId !== projectId() || !current.available.includes('browser') || document.querySelector(':modal')) return;
  // In two of its schemes Cut splits every track with these keys, and had them first.
  if (current.current === 'cut' && keyAction(event)) return;
  event.preventDefault();
  showWorkbench(current.projectId, 'browser');
});
/** what the message being written points at, as last told (draftInStudio) */
let drafted: Reference[] = [];
const fullScreen = signal(false);
native.onFullScreen((full) => fullScreen.set(full));

/*
 * ── a reference's picture of what its workbench shows (lib/references `viewer`): what the person sees there now,
 * taken by the app as they point at it, from the element the workbench names (Studio `serve`'s `frame`: the film's
 * picture for OpenFilm's own things). The overlays (selection frames, handles, toolbars) step aside for that frame;
 * what is part of the picture stays. Without the element on screen, or when the app cannot take it, the reference
 * goes without a picture.
 */
let pictured: Promise<void> = Promise.resolve();
const captureStyle = document.createElement('style');
captureStyle.textContent = '[data-capturing] [data-capture-hide] { visibility: hidden !important; }';
document.head.append(captureStyle);
const nextFrame = () => new Promise<void>((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); });
async function withPicture(reference: Reference): Promise<Reference> {
  const image = reference.image;
  if (!image?.viewer) return reference;
  const { image: _viewer, ...bare } = reference;
  document.documentElement.toggleAttribute('data-capturing', true);
  try {
    await nextFrame();
    const frame = studio?.frame(reference) ?? null;
    if (!frame) return bare;
    const r = frame.element.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return bare;
    let box = { x: r.left, y: r.top, width: r.width, height: r.height };
    if (image.crop && image.stage?.w) {
      const k = r.width / image.stage.w;
      const pad = frame.pad;
      const crop = { x: image.crop.x - pad, y: image.crop.y - pad, w: image.crop.w + 2 * pad, h: image.crop.h + 2 * pad };
      const left = Math.max(r.left, r.left + crop.x * k);
      const top = Math.max(r.top, r.top + crop.y * k);
      const right = Math.min(r.right, r.left + (crop.x + crop.w) * k);
      const bottom = Math.min(r.bottom, r.top + (crop.y + crop.h) * k);
      box = { x: left, y: top, width: right - left, height: bottom - top };
    }
    const jpeg = await native.capture(box).catch(() => null);
    return jpeg ? { ...bare, image: { src: `data:image/jpeg;base64,${jpeg}` } } : bare;
  } finally {
    document.documentElement.toggleAttribute('data-capturing', false);
  }
}

/* ── what an agent's command asks before it spends (Studio words it): the chat shows it above its composer ── */
const asks = signal<HostAsk[]>([]);
/* what has gone to the plan's runner already: `show` gives the whole list each time (the person's answer is the
   runner's business, so an ask is forwarded once, while it waits) */
const asksForwarded = new Set<string>();
let answerAsk: (id: string, allow: boolean, feedback?: string) => void = () => {};

/* ── Settings → Developer (kept by the app): Studio switches it, the chat shows each turn's log and changes by it ── */
interface AppPrefs { developer: boolean; changes: boolean; notify?: boolean; notifyExports?: boolean; tray?: boolean }
const developerOf = (prefs: AppPrefs) => ({ logs: prefs.developer === true, changes: prefs.changes !== false });
const developer = {
  get: async () => developerOf(await native.prefs.get()),
  set: (next: { logs?: boolean; changes?: boolean }) => native.prefs.set({
    ...(typeof next.logs === 'boolean' ? { developer: next.logs } : {}),
    ...(typeof next.changes === 'boolean' ? { changes: next.changes } : {}),
  }),
  onChange: (listener: Listener<{ logs: boolean; changes: boolean }>) => native.prefs.onChange((prefs) => listener(developerOf(prefs))),
};

/* ── Settings → Advanced (kept by the app): the system's notifications of a turn done, stopped or waiting ── */
function notificationPreference(key: 'notify' | 'notifyExports') {
  return {
    get: async () => (await native.prefs.get())[key] === true,
    set: (on: boolean) => native.prefs.set({ [key]: on }),
    onChange: (listener: Listener<boolean>) => native.prefs.onChange((prefs) => listener(prefs[key] === true)),
  };
}
const notifications = notificationPreference('notify');

/* ── Settings › General (kept by the app, Windows only): × puts the window in the notification area (src/tray.mjs) ── */
const tray = {
  get: async () => (await native.prefs.get()).tray !== false,
  set: (on: boolean) => native.prefs.set({ tray: on }),
  onChange: (listener: Listener<boolean>) => native.prefs.onChange((prefs) => listener(prefs.tray !== false)),
};

/* ── the app's update, for the sidebar, the bell and Settings → About ── */
const WAITING = ['agent-busy', 'exporting', 'install-failed'] as const;
function shownUpdate(s: HostUpdateState | null): HostUpdate | null {
  if (!s) return null;
  if (s.manual && s.status === 'available') return { status: 'available', version: s.availableVersion ?? '', manual: true, waiting: null };
  if (s.status !== 'ready' && s.status !== 'installing') return null;
  const waiting = WAITING.find((w) => w === s.error) ?? null;
  return { status: s.status, version: s.availableVersion ?? '', waiting };
}

/* A download can finish while the sidebar is closed. Read the current state on each subscription,
   ignoring the reply if a newer event arrives first or the sidebar closes again. */
function watchUpdates(listener: Listener<HostUpdateState | null>): Stop {
  let pending = true;
  const stop = native.onUpdate(state => { pending = false; listener(state); });
  void native.updateState().then(state => { if (pending) listener(state); }, () => { /* keep listening */ });
  return () => { pending = false; stop(); };
}

const update: NonNullable<StudioHost['update']> = {
  onChange: listener => watchUpdates(state => listener(shownUpdate(state))),
  restart: native.restartToUpdate,
  onState: listener => watchUpdates(state => { if (state) listener(state); }),
  check: native.checkForUpdate,
};

/** The page shows a project (its chat is its conversations); else it is the window's home, or a page that left one. */
const onProject = () => /^\/projects\/[\w-]+/.test(location.pathname);

/* ── Studio's host ── */
const mac = native.platform === 'darwin';
const buttonsOverlay = overlayButtons(native.platform);
/* macOS keeps its traffic lights on the left. Windows and Linux draw their controls on the right.
   On zoom main.mjs moves the buttons and Studio reserves room for them in page pixels (titlebar.mjs). */
const zoom = signal(native.zoomFactor());
addEventListener('resize', () => {
  const z = native.zoomFactor();
  if (z === zoom.get()) return;
  // Zoom changes the visible part of the full-size page inside the fixed guide window.
  if (restoreAt === 'centered') {
    const guide = document.querySelector<HTMLElement>('[data-first-centered]');
    guide?.style.setProperty('--first-width', window.outerWidth / z + 'px');
    guide?.style.setProperty('--first-height', window.outerHeight / z + 'px');
  }
  zoom.set(z);
  native.zoomed();
});
native.zoomed();
const macRoom = () => (fullScreen.get() ? 0 : macInset(zoom.get()));

/** The web address that is typed, or null: words are none. */
const webAddress = (text: string): string | null => {
  const address = typedAddress(text, { search: () => '' });
  return address && /^https?:\/\//i.test(address) ? address : null;
};

/* ── the plan workbench's runner (src/plan-ipc.mjs): the board's run ──
   The page's project is named by the app from the one shown here (`start`); the rest is as the bridge has it. One
   object for both sides: Studio's host (`plan`) and the chat's (`openfilmDesktop.plan`, the mode switch's). When the
   app cannot say (no runner yet, the channel gone), the page is told nothing runs. */
const RUN_NOTHING: PlanRunState = { phase: 'idle', run: null, parallel: 2, maxTasks: 10, dryRunOnly: false };
const planBridge: NonNullable<StudioHost['plan']> | null = native.plan ? {
  state: () => native.plan.state().then((state) => state ?? RUN_NOTHING).catch(() => RUN_NOTHING),
  start: (opts) => native.plan.start({ ...opts, project: chatProjectId() }),
  pause: () => native.plan.pause(),
  resume: () => native.plan.resume(),
  stop: () => native.plan.stop(),
  setParallel: (n) => native.plan.setParallel(n),
  setLimits: (limits) => native.plan.setLimits(limits),
  answer: (task, ok, reason) => native.plan.answer(task, ok, reason),
  reclaim: (task) => native.plan.reclaim?.(task) ?? Promise.resolve(),
  setMode: (opts) => native.plan.setMode?.(opts) ?? Promise.resolve({ ok: false }),
  summary: (projectId) => native.plan.summary?.(projectId) ?? Promise.resolve(null),
  onState: (listener) => native.plan.onState(listener),
} : null;

export const host: StudioHost = {
  version: 1,
  festivalStatus: () => native.festivalStatus(),
  manyConnections: true,
  name: 'OpenFilm',
  projectChanged,
  conversations: {
    get: conversationList.get,
    subscribe: conversationList.on,
    list: async id => {
      const current = conversationList.get();
      return current?.projectId === id ? current : native.conversations.list(id);
    },
    listMany: native.conversations.listMany,
    open: async (id, sessionId, message) => {
      if (id !== chatProjectId()) return native.conversations.open(id, sessionId, message);
      selectConversation({ projectId: id, sessionId, ...(message ? { message } : {}) });
      return true;
    },
    edit: async (id, sessionId, change) => {
      if (id === chatProjectId() && conversationEditor?.projectId === id) return conversationEditor.edit(sessionId, change);
      return native.conversations.edit(id, sessionId, change);
    },
    setTitleSlot: titleSlot.set,
    setManagerSlot: managerSlot.set,
    onChanged: listener => native.conversations.onChanged(({ projectId }) => listener(projectId)),
  },
  workbenchChanged: workbench.set,
  workbenchClosed: (name) => { if (name === 'browser') void native.browser?.closeTabs(); },
  ...(mac ? { titlebar: { get inset() { return macRoom(); }, onChange: (listener: Listener<number>) => { fullScreen.on(() => listener(macRoom())); zoom.on(() => listener(macRoom())); } } } : {}),
  ...(buttonsOverlay ? { titlebar: { inset: 0, get insetRight() { return windowsInset(zoom.get()); }, onChange: (listener: (inset: number, insetRight?: number) => void) => { zoom.on((z) => listener(0, windowsInset(z))); } } } : {}),
  /* in order, each with its picture: two pointed at quickly must not swap or share a screenshot */
  refer: (reference, instead) => {
    setChatOpen(true);
    pictured = pictured.then(() => withPicture(reference)).then((done) => refer.set(referred(done, instead)));
  },
  /* after any reference still being pictured, so one closed at once is not put back after */
  unrefer: (reference) => { pictured = pictured.then(() => unrefer.set(toChat(reference))); },
  /* a part of the window as it is on screen, the overlays that ask to step aside hidden meanwhile (withPicture's way) */
  capture: async (rect, how) => {
    document.documentElement.toggleAttribute('data-capturing', true);
    try {
      await nextFrame();
      const lossless = how?.lossless === true;
      const data = await native.capture(rect, lossless ? { lossless } : undefined).catch(() => null);
      if (!data) return null;
      /* what the app took (main.mjs: the rect in the window's px, its edges rounded), in the page's px again */
      const z = native.zoomFactor();
      const w = windowRect(rect, z);
      how?.taken?.({ x: w.x / z, y: w.y / z, width: w.width / z, height: w.height / z });
      return `data:image/${lossless ? 'png' : 'jpeg'};base64,${data}`;
    } finally {
      document.documentElement.toggleAttribute('data-capturing', false);
    }
  },
  appFocused: () => native.appFocused(),
  onSelection: (next) => selection.set(selectionToChat(next)),
  onHover: (reference) => hover.set(reference ? toChat(reference) : null),
  serve: (answers) => { studio = answers; },
  onCommand: (listener) => {
    command = listener;
    showPendingWorkbench();
    /* the chat is there first when the page is loaded anew: what an unsent message points at is told again */
    if (drafted.length) draftInStudio(drafted);
    /* an editor's own window: what the main window's chat points at is told to it by the app */
    if (ownWindow) return;
    /* an openfilm:// link opens the Community on what it names: the one that opened the app, once Studio listens */
    void native.takeLink().then((link) => { if (link) listener({ type: 'show-examples', open: { kind: 'skill', name: link.uid } }); }, () => {});
    /* and those that come while the app runs */
    native.onOpenLink((link) => command?.({ type: 'show-examples', open: { kind: 'skill', name: link.uid } }));
  },
  settings: { accountView: !ownWindow, onOpen: (listener) => native.onOpenSettings(listener) },
  ...(native.browser ? { browser: {
    address: webAddress,
    open: (url: string) => native.browser!.open(url),
  } } : {}),
  ...(native.library ? { library: native.library } : {}),
  ...(native.sites ? { sites: { ...native.sites, address: webAddress } } : {}),
  ...(native.extension ? { extension: native.extension } : {}),
  ...(native.web ? { web: {
    async look(address: string, signal?: AbortSignal) {
      if (signal?.aborted) return null;
      signal?.addEventListener('abort', native.web!.lookAway, { once: true });
      try { return await native.web!.look(address); } finally { signal?.removeEventListener('abort', native.web!.lookAway); }
    },
    async picture(address: string, page: string) {
      const got = await native.web!.picture(address, page);
      return got && new Blob([got.bytes], { type: got.type });
    },
    ...(native.web.watch ? { async watch(address: string, told: (now: HostWatching) => void, signal?: AbortSignal) {
      if (signal?.aborted) return { failed: 'left' as const };
      const name = crypto.randomUUID(), away = () => native.web!.watchAway?.(name), quiet = native.web!.onWatching?.((now) => { if (now.name === name) told(now); });
      signal?.addEventListener('abort', away, { once: true });
      try { return await native.web!.watch!(address, name); } finally { quiet?.(); signal?.removeEventListener('abort', away); }
    } } : {}),
  } } : {}),
  /* read live: Studio may read the panel before or after the kept layout arrives */
  panel: {
    label: 'Chat',
    get open() { return layout.open; },
    get width() { return shownWidth(); },
    get preferredWidth() { return layout.width; },
    get side() { return layout.side; },
    get libraryDock() { return layout.libraryDock; },
    get assets() { return panelState().assets; },
    setOpen: setChatOpen,
    setAssetsOpen,
    setWidth: (width, done) => setChatWidth(width, done === true),
    setBounds(bounds, left = 0) {
      if (bounds && !Object.values(bounds).every(value => Number.isFinite(value) && value >= 0)) return;
      if (!Number.isFinite(left) || left < 0) return;
      if (workspaceLeft === left && JSON.stringify(workspaceBounds) === JSON.stringify(bounds)) return;
      workspaceBounds = bounds;
      workspaceLeft = left;
      place();
    },
    setPlacement,
    setAssetsTop(height) {
      const next = Number.isFinite(height) && height > 0 ? Math.round(height) : 0;
      if (next === assetsTop) return;
      assetsTop = next;
      place();
    },
    onChange: (listener) => { panelListeners.add(listener); listener(panelState()); return () => { panelListeners.delete(listener); }; },
  },
  agents: native.agents,
  connectors: native.connectors,
  asks: { show: (list, answer) => {
    answerAsk = answer;
    asks.set(list);
    /* what an agent asked before spending, forwarded to the plan's runner: within a run's limits it answers for the
       person (the ask's `kind` comes through with it; a notice is nobody's to answer).
       The list comes whole each time: only what has not been forwarded goes. */
    for (const ask of list) {
      const kind = (ask as { kind?: string }).kind;
      if (kind === 'balance') continue;
      if (asksForwarded.has(ask.id)) continue;
      asksForwarded.add(ask.id);
      /* the runner says whether it took it (a run on, its project, a kind it counts): a no is offered again when the
         list is shown once more, so an ask made before a run can still be answered by it */
      void native.plan.askSeen?.({ id: ask.id, kind, projectId: chatProjectId(), title: ask.title, body: ask.body })
        .then((taken) => { if (taken !== true) asksForwarded.delete(ask.id); })
        .catch(() => {});
    }
    for (const id of [...asksForwarded]) if (!list.some((a) => a.id === id)) asksForwarded.delete(id);
  } },
  ...(planBridge ? { plan: planBridge } : {}),
  developer,
  notifications,
  ...(native.platform === 'darwin' ? { exportNotifications: notificationPreference('notifyExports') } : {}),
  ...(native.platform === 'win32' ? { tray } : {}),
  update,
  folders: { pick: native.pickFolder, pickFiles: native.pickFiles, pathOf: native.pathForFile },
  social: {
    bilibili: native.social.bilibili,
    identity: native.social.identity,
    load: native.social.load,
    save: native.social.save,
    open: native.social.open,
    authorizeExport: native.social.authorizeExport,
    derive: native.social.derive,
    cancelDerive: native.social.cancelDerive,
    async fromExport(source) {
      const approved = await native.social.authorizeExport(source);
      if (!approved) throw new Error('Export unavailable');
      const { openSocialExport } = await import('openfilm/studio-ui/lib/social-open.ts');
      openSocialExport(approved);
    },
    recent: native.social.recent,
    takeDroppedVideo: native.social.takeDroppedVideo,
    pickVideo: native.social.pickVideo,
    inspect: native.social.inspect,
    frame: native.social.frame,
    dragVideo: native.social.dragVideo,
    dragCover: native.social.dragCover,
    reveal: native.revealPath,
  },
  tabs: native.tabs,
  useSkill: (skill) => { setChatOpen(true); skillPicked.set(skill); },
  skills: {
    add: () => skillAdd.set(undefined),
    /* read, then kept among the person's own or let go, from Studio's own page (publishing one: library/CodeSourcePage),
       as the dialog does (src/skills-ipc.mjs) */
    preview: (url) => (native.skills['preview'] as unknown as (url: string) => Promise<HostSkillLook>)(url),
    previewFolder: (path, words) => (native.skills['previewFolder'] as unknown as (path: string | null, words: { title: string; button: string }) => Promise<HostSkillLook>)(path, words),
    commit: (id) => (native.skills['commit'] as unknown as (id: string) => Promise<HostSkillKept>)(id),
    discard: async (id) => { await (native.skills['discard'] as unknown as (id: string) => Promise<unknown>)(id); },
    elsewhere: () => (native.skills['elsewhere'] as unknown as () => Promise<HostSkillElsewhere[]>)(),
  },
  ask: (request) => { setChatOpen(true); asked.set({ ...request, refs: request.refs.map(toChat) }); },
};
/* another part shown (another timeline): told again as that one names them, so a mark on the one left is not drawn on it */
let draftedIn = '';
partTabs.subscribe(() => { if (drafted.length && shownFolder() !== draftedIn) draftInStudio(drafted); });
/** The references of the message being written, numbered in Studio by their place (one not in the part shown keeps its place as nothing there). */
function draftInStudio(references: Reference[]) {
  drafted = references;
  draftedIn = shownFolder();
  command?.({
    type: 'draft-references',
    references: references.map((r) => referenceIntoPart(r, draftedIn) ?? { id: `chat:${r.id}`, owner: r.owner, kind: r.kind, label: r.label, facts: r.facts }),
  });
}
/* what a tab of the project's parts asks of the chat (the chat's listener; an editor's window's tabs ask it too) */
let partAsker: Listener<PartTabsAsk> | null = null;

/* ── an editor in a window of its own and the main window's chat (src/workbench-windows.mjs) ── */
if (native.windows) {
  const benchApi = native.windows;
  host.windows = {
    self: ownWindow,
    list: () => benchList,
    subscribe: (listener) => { benchListeners.add(listener); return () => { benchListeners.delete(listener); }; },
    tabMenu: benchApi.tabMenu,
    open: (request) => { void benchApi.open(request); },
    show: (projectId, name) => { void benchApi.show(projectId, name); },
    dock: () => { void benchApi.dock(); },
    raise: () => { void benchApi.raise(); },
    setTitle: (title) => benchApi.title(title),
    toMain: (request) => benchApi.toMain(request),
  };
  /* either page: a command for its Studio (the way back into the main window; a link an editor's window gave) */
  benchApi.onToStudio(({ kind, value }) => {
    if (kind === 'command') {
      if (!value || typeof value !== 'object') return;
      const request = value as StudioCommand;
      if (request.type === 'show-workbench') showWorkbench(request.projectId, request.workbench);
      else command?.(request);
      return;
    }
    if (!ownWindow) return;
    /* what the main window's chat points at, in its words: taken into the part this page shows, as the chat's own page does */
    switch (kind) {
      case 'show': showReference(value as Reference); break;
      case 'open': openLink(String(value)); break;
      case 'highlight': command?.({ type: 'highlight-reference', reference: value ? toStudio(value as Reference) : null }); break;
      case 'draft': draftInStudio(Array.isArray(value) ? value as Reference[] : []); break;
      case 'turns': turnsRunning = Array.isArray(value) ? value as typeof turnsRunning : []; tellTurns(); break;
      case 'aim': aimOfChat = value && typeof value === 'object' ? value as typeof aimOfChat : null; tellAim(); break;
    }
  });
  if (ownWindow) {
    /* no chat here: what Studio points at goes to the project's chat in the main window, in the chat's words */
    delete host.panel;
    delete host.tabs;
    delete host.conversations;
    /* what an agent asks before it spends is in the main window's chat */
    host.asks = { show: () => {} };
    host.refer = (reference, instead) => { pictured = pictured.then(() => withPicture(reference)).then((done) => benchApi.toChat('refer', referred(done, instead))); };
    host.unrefer = (reference) => { pictured = pictured.then(() => benchApi.toChat('unrefer', toChat(reference))); };
    host.onSelection = (next) => benchApi.toChat('selection', selectionToChat(next));
    host.onHover = (reference) => benchApi.toChat('hover', reference ? toChat(reference) : null);
    host.ask = (request) => benchApi.toChat('ask', { ...request, refs: request.refs.map(toChat) });
    host.useSkill = (skill) => benchApi.toChat('skill', skill);
    answerPartTabs((ask) => benchApi.toChat('part-ask', ask));
    /* the chat's turns and aim, as they are now (told again as they change) */
    benchApi.toChat('hello', null);
  } else {
    /* what this project's editors in windows of their own point at, for the chat (pictured and in its words there) */
    benchApi.onFromWindow(({ kind, value }) => {
      switch (kind) {
        case 'refer': setChatOpen(true); pictured = pictured.then(() => refer.set(value as Referred)); break;
        case 'unrefer': pictured = pictured.then(() => unrefer.set(value as Reference)); break;
        case 'selection': if (value && typeof value === 'object') selection.set(value as ReferenceSelection); break;
        case 'hover': hover.set((value ?? null) as Reference | null); break;
        case 'ask': setChatOpen(true); asked.set(value as { text: string; refs: Reference[] }); break;
        case 'skill': setChatOpen(true); skillPicked.set(value as { name: string; description: string }); break;
        case 'part-ask': partAsker?.(value as PartTabsAsk); break;
        case 'hello': tellWindows(); break;
      }
    });
  }
}
(window as unknown as { openfilmHost: StudioHost }).openfilmHost = host;

/* the layout the app kept: the panel starts as it was, before Studio first reads it */
const pausePreview = () => {
  document.documentElement.setAttribute('data-openfilm-preview-paused', '');
  window.dispatchEvent(new CustomEvent('openfilm:preview-paused'));
};
native.onPausePreview(pausePreview);
window.addEventListener('openfilm:preview-resumed', () => native.previewResumed());
export const ready = hello.then((h) => {
  if (h.previewPaused) pausePreview();
  layout.open = h.chatOpen;
  layout.width = h.chatWidth;
  layout.min = h.chatMin;
  layout.studioMin = h.studioMin;
  fullScreen.set(h.fullScreen);
  chatOpenSignal.set(layout.open);
  place();
  return h;
});

/* ── the chat's bridge ── */
(window as unknown as { openfilmDesktop: unknown }).openfilmDesktop = {
  bridgeVersion: '1',
  platform: native.platform,
  pathForFile: native.pathForFile,
  chatFile: native.chatFile,
  revealPath: native.revealPath,
  /* the composer's Add folder */
  pickFolder: native.pickFolder,
  agents: {
    list: native.agents.list,
    connect: native.agents.connect,
    onChange: native.agents.onChange,
    refreshModels: native.agents.refreshModels,
    copyReport: native.agents.copyReport,
  },
  localAgents: native.localAgents,
  openSettings: (section: string) => command?.({ type: 'settings', section: section === 'providers' || section === 'account' ? section : 'agents' }),
  async hello() {
    const h = await ready;
    await projectReady;
    return {
      platform: native.platform, flavor: h.flavor, theme: theme.get(), language: language.get(), chatOpen: layout.open,
      project: project.get(), selection: selection.get(), ffmpeg: h.ffmpeg, version: h.version, chatMin: layout.min,
    };
  },
  onTheme: theme.on,
  onLanguage: language.on,
  onProject: (listener: Listener<Project>) => project.on((p) => { if (p) listener(p); }),
  switchingConversation: native.conversations.switching,
  publishConversations: publishConversations,
  conversationManagerSlot: managerSlot.get,
  onConversationManagerSlot: managerSlot.on,
  conversationTitleSlot: titleSlot.get,
  onConversationTitleSlot: titleSlot.on,
  onEditConversation: (projectId: string, change: (id: string, edit: HostConversationEdit) => boolean) => {
    const editor = { projectId, edit: change };
    conversationEditor = editor;
    return () => { if (conversationEditor === editor) conversationEditor = null; };
  },
  onSelectConversation: (projectId: string, select: (id: string | null, message?: FirstMessage) => void) => {
    const action = { projectId, select };
    conversationAction = action;
    if (pendingConversation?.projectId === projectId) {
      const request = pendingConversation;
      pendingConversation = null;
      select(request.sessionId, request.message);
    }
    return () => { if (conversationAction === action) conversationAction = null; };
  },
  workbench: workbench.get,
  onWorkbench: workbench.on,
  showWorkbench,
  setEditorHidden: (projectId: string, hidden: boolean) => command?.({ type: 'set-editor-hidden', projectId, hidden }),
  /* a conversation of a project shown in its tab; a new one's first message sent by its chat (the chat at home) */
  openConversation: (projectId: string, sessionId: string | null, message?: FirstMessage) => native.conversations.open(projectId, sessionId, message),
  onChatOpen: chatOpenSignal.on,
  onStudioBrowser: native.onStudioBrowser,
  /* Studio failing to start leaves no page to tell: the app shows that itself (src/main.mjs) */
  onStudioFailed: () => () => {},
  onRefer: (listener: (reference: Reference, instead?: Reference) => void) => refer.on(({ reference, instead }) => listener(reference, instead)),
  onUnrefer: unrefer.on,
  onSelection: (listener: Listener<ReferenceSelection>) => selection.on((s) => { if (s) listener(s); }),
  onFfmpeg: native.onFfmpeg,
  showInStudio: (reference: Reference) => {
    toWindows('show', reference);
    showReference(reference);
  },
  openInStudio: (link: string) => {
    toWindows('open', link);
    openLink(link);
  },
  /** the folder of the project Studio shows, a part of the chat's ('' the project itself: lib/references linkOutOfPart) */
  shownPart: () => within,
  /* the project's parts as tabs (a film's timelines), which one is in front, and what the turns do to them */
  partTabs: partsOfChat,
  onPartTabs: (listener: Listener<PartTabsShown | null>) => partTabs.subscribe(() => listener(partsOfChat())),
  showPart,
  /* the turns running now, each by the folder of its project */
  setTurnsRunning(list: ReadonlyArray<PartTurn & { project: string }>) { turnsRunning = list; tellTurns(); },
  /* the chat's conversation and its agent, and the parts the message being written names: the tabs say where it is */
  setPartAim(aim: { by: PartAimBy; last?: readonly string[] } | null) { aimOfChat = aim; tellAim(); },
  /* what a tab asks of the chat (undo a turn, show its conversation, name the part), while the chat takes it */
  onPartAsk: (listener: Listener<PartTabsAsk>) => {
    partAsker = listener;
    const stop = answerPartTabs(listener);
    return () => { if (partAsker === listener) partAsker = null; stop(); };
  },
  /* an example's folder on this computer (Studio fetches it when needed), for a reference to one in a message sent */
  async exampleFolder(id: string) {
    const res = await fetch(`/api/examples/${encodeURIComponent(id)}/folder`, { method: 'POST' });
    const body = await res.json().catch(() => ({})) as { folder?: string; error?: string };
    if (!res.ok || !body.folder) throw new Error(body.error ?? `Studio answered ${res.status}`);
    return body.folder;
  },
  /* the composer's examples button: the examples over the film, to point at one or name a skill */
  showExamples: (open?: CommunityItem) => command?.({ type: 'show-examples', ...(open ? { open } : {}) }),
  onUseSkill: skillPicked.on,
  onAsk: asked.on,
  onAddSkill: skillAdd.on,
  useSkill: (skill: { name: string; description: string; title?: string; newConversation?: boolean; say?: string }) => skillPicked.set(skill),
  /* a reference made in the chat (⌘L there, the @ menu) gets its picture as Studio's own do */
  withPicture: (reference: Reference) => {
    const shown = toStudio(reference);
    /* not in the part shown: no picture of it to take here */
    if (!shown) { const { image, ...bare } = reference; return Promise.resolve(image?.viewer ? bare : reference); }
    const done = pictured.then(() => withPicture(shown)).then(toChat);
    pictured = done.then(() => {});
    return done;
  },
  /* the references of a message about to be sent, finished by their workbenches (an example's folder fetched); those
     not in the part shown as they are */
  completeInStudio: async (references: Reference[]): Promise<Reference[]> => {
    const shown = references.map(toStudio);
    const asked = shown.filter((r): r is Reference => r !== null);
    try {
      if (!studio || !asked.length) return references;
      const done = await studio.complete(asked);
      let i = 0;
      return shown.map((r, at) => (r ? toChat(done[i++] ?? r) : references[at]));
    } catch { return references; }
  },
  /* what links name, as Studio's workbenches describe them (an agent's links in its reply; none: not described, or
     not in the part shown) */
  describeInStudio: async (links: string[]): Promise<Array<Reference | null>> => {
    const shown = links.map((link) => linkIntoPart(link, within));
    const asked = shown.filter((l): l is string => l !== null);
    try {
      if (!studio || !asked.length) return links.map(() => null);
      const found = await studio.describe(asked);
      let i = 0;
      return shown.map((l) => { if (l === null) return null; const r = found[i++]; return r ? toChat(r) : null; });
    } catch { return links.map(() => null); }
  },
  /* what a pill hovered in the chat points at, lit in Studio while it is (null: none); and the references of the
     message being written, numbered there */
  highlightInStudio: (reference: Reference | null) => {
    toWindows('highlight', reference);
    command?.({ type: 'highlight-reference', reference: reference ? toStudio(reference) : null });
  },
  /* numbered by their place: one not in the part shown keeps its place as nothing there (no link, an id of its own) */
  draftRefsInStudio: (references: Reference[]) => {
    toWindows('draft', references);
    draftInStudio(references);
  },
  onStudioHover: hover.on,
  /* the project's files, for the @ menu: Studio's own listing (this page is Studio's, so its API is too) */
  async projectFiles() {
    const id = project.get()?.id;
    if (!id) return { files: [] };
    try { return await (await fetch(`/api/projects/${encodeURIComponent(id)}/files`)).json(); } catch { return { files: [] }; }
  },
  setChatWidth: (width: number, done?: boolean) => setChatWidth(width, done === true),
  setChatOpen,
  assetsOpen: () => assets.open,
  setAssetsOpen,
  onAssets: assetsSignal.on,
  assetsOverlay: () => assetsOverlaySignal.get(),
  onAssetsOverlay: assetsOverlaySignal.on,
  /* the column's side and the library's place, from the chat's … menu (Studio keeps them, told through the panel) */
  placement: placementSignal.get,
  onPlacement: placementSignal.on,
  setPlacement,
  setComposerHeight(px: number, besidePx?: number) {
    const bottom = Math.round(px);
    if (!Number.isFinite(bottom) || bottom < 40) return;
    /* beside the way back to the chat: the composer alone */
    const beside = Number.isFinite(besidePx) ? Math.min(bottom, Math.max(0, Math.round(besidePx!))) : bottom;
    if (bottom === assets.bottom && beside === assets.beside) return;
    assets.bottom = bottom;
    assets.beside = beside;
    place();
  },
  /* a menu of the chat's floats in its own layer over everything: nothing to make room for */
  setMenuOpen() {},
  /* the chat's record of each project, in its .openfilm/chat and .openfilm/logs */
  chat: native.chat,
  skills: native.skills,
  asks: { get: asks.get, onChange: asks.on, answer: (id: string, allow: boolean, feedback?: string) => answerAsk(id, allow, feedback) },
  /* the plan workbench's runner (the mode switch's and the run bar's: lib/desktop-bridge.ts plan) */
  plan: planBridge ?? undefined,
  developer,
};

export type { HostAgent };
