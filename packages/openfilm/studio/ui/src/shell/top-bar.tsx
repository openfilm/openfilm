/**
 * The page's top bar, and the windows of the page's own that are opened from it: the shell draws them whichever
 * workbench is shown, and with none. On the bar: the app's menu (Settings in it), the app's tabs or the project's
 * title with its card (rename, the folder shown, all the projects), the updates, the desktop app's dialog, and the
 * switch between the workbenches, and the project's version history (shell/history). Over the page: the projects window,
 * Settings, the version history's window, the desktop app's dialog, and what an agent asks before it spends.
 *
 * What a workbench has on the bar it gives through the wiring (shell/frame `topBar`): its own buttons, drawn before
 * the switch, what it knows of the film for the project's card, and the picture at the playhead made the cover.
 * Without it the bar has the page's parts alone, the card says what the project says of itself, and no cover is made
 * from a frame. Beside the workbench's buttons, its plugin's own settings (components/settings/PluginSettings: only that
 * plugin's, never mixed into OpenFilm's Settings). Any plugin's element puts buttons of its own there too, as a list
 * the bar draws (openfilm/studio `topBar`), after the edit's. The desktop project navigator opens from the corner of the title bar, the steps back and
 * on through the sidebar's pages beside its button.
 */
import { KeepsakeSlot } from '@/components/KeepsakeNotice';
import { keepsakeScope, useKeepsakeScope, watchKeepsakeScope } from '@/lib/keepsakes';
import * as React from 'react';
import { useAttends } from '@/lib/new-films-store';
import { attendedProject } from '@/lib/new-films';
import { FrontContext, pageFront } from '@/lib/page-front';
import { createPortal } from 'react-dom';
import { CircleHelp, Maximize2, Minimize2, MonitorDown, Settings, SquareArrowDownLeft } from 'lucide-react';
import { api, type ProjectRead } from '@/api';
import { useT } from '@/i18n';
import { PROJECT_SIDEBAR_WIDTH } from '@/lib/hover-open';
import { DESKTOP_TITLEBAR_HEIGHT } from '@/lib/workspaces';
import { hostPanelWidth, studioHost, type StudioHost } from '@/lib/host';
import { renameProjectError } from '@/lib/rename-error';
import { leaveProject, openProject } from '@/lib/navigate';
import { ownWindow } from '@/lib/workbench-windows';
import { setChatStart, setSidePageShown, sidePageHostRef, useChatStart } from '@/lib/side-page';
import { librarySpot } from '@/lib/library-kinds';
import { prefetchOwnProfile } from '@/lib/community-profiles';
import { sideHistory } from '@/lib/side-history';
import { closePlugins, openPlugins, publicPage, setDesktopOffer, usePluginsWindow } from '@/lib/plugins-window';
import { AppMenu } from '@/components/AppMenu';
import { useChatHere } from '@/lib/app-mode';
import { ChatHome } from '@/components/chat-home/ChatHome';
import { NotificationsButton } from '@/components/Notifications';
import { HomeEvent } from '@/components/HomeEvent';
import { DesktopWorkbenchTabs } from '@/components/DesktopWorkbenchTabs';
import { ProjectNavigator, type SidePage } from '@/components/DesktopNavigation';
import { LibraryHead } from '@/components/film-library/FilmLibrary';
import { openWhole } from '@/components/film-library/sent';
import { ArchivedChats } from '@/components/ArchivedChats';
import { SearchPalette } from '@/components/SearchPalette';
import { SidebarEdge } from '@/components/SidebarEdge';
import { SideSteps } from '@/components/SidePage';
import { BRAND_FILL, DesktopDialog } from '@/components/DesktopDialog';
import { pluginIcon } from '@/components/WorkbenchMark';
import { usePluginWords } from '@/components/PluginWords';
import { ModeSwitcher } from '@/components/ModeSwitcher';
import { PluginSettingsDialog, useHasSettings } from '@/components/settings/PluginSettings';
import { closePluginSettings, openPluginSettings, usePluginSettingsOpen } from '@/lib/plugin-settings';
import { useWorkbenchGuide, WorkbenchGuide } from '@/components/WorkbenchGuide';
import { ProjectsPage, ProjectsPopover } from '@/components/ProjectsLibrary';
import { NewProjectDialog } from '@/components/ProjectSources';
import { ProjectTabs } from '@/components/ProjectTabs';
import tabStyles from '@/components/ProjectTabs.module.css';
import { ProjectTitle } from '@/components/ProjectTitle';
import { PageLoadFailure } from '@/components/PageLoadFailure';
import { lazyPage } from '@/lib/lazy-page';
import { placeBefore } from '@/lib/fresh-page';
import { SettingsModal, useSettings } from '@/components/settings/use-settings';
import { topBarTools } from '@/studio/hub';
import { SpendAsks } from '@/components/SpendAsks';
import { Tooltip } from '@/components/Tooltip';
import { shortcutHint } from '@/lib/shortcut-hint';
import { UpdateButton, WebUpdateButton } from '@/components/UpdateButton';
import type { useProjectFrame } from './ProjectFrame';
import { useWiring, useWiringsOf } from './frame';
import { useHistoryWindow } from './history';
import { LayoutMenu } from './layout';

const LibraryPage = lazyPage(() => import('@/components/library-page/LibraryPage').then((m) => m.LibraryPage),
  (_, retry) => <PageLoadFailure retry={retry} />);

/** The main desktop window has a dedicated Projects page. Other windows use a dialog. */
const hasProjectsPage = () => Boolean(studioHost?.conversations && !ownWindow());

function showProjects() {
  sideHistory.open({ page: 'projects', folder: null, bin: false });
}

/** A button of the top bar: the layout's menu, and a workbench's own beside it. */
export const TOP_BTN =
  'flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]';

/**
 * The page's own windows, open or not, and the project's name: held in the frame, so a workbench opens Settings or
 * the projects too. `loaded`: the project as read.
 */
export function usePageWindows(loaded: ProjectRead | null, front = true) {
  /* one of a project's timelines (plugins/film/server/timelines.mjs), shown in its page in place of the project: the
     project's name, as the app's tab had it, never its folder's */
  const title = (loaded?.outer?.kind === 'timeline' ? loaded.outer.name : loaded?.project.name) ?? '';
  /* Outside the main window, a tab picker still opens a standalone dialog. */
  React.useEffect(() => (front && !hasProjectsPage() ? studioHost?.tabs?.onPick(() => setProjectsOpen(true)) : undefined), [front]);
  React.useEffect(() => { if (front && title) studioHost?.tabs?.report({ title }); }, [title, front]);
  /* Projects over the desktop editor, or the project dialog in a browser. */
  const [projectsOpen, setProjectsOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = useSettings(front);
  const [desktopOpen, setDesktopOpen] = React.useState(false);
  /* Studio in a browser has no Community: every way into it says what the desktop app adds (lib/plugins-window) */
  React.useEffect(() => {
    if (studioHost || !front) return undefined;
    setDesktopOffer(() => setDesktopOpen(true));
    return () => setDesktopOffer(null);
  }, [front]);
  return { title, projectsOpen, setProjectsOpen, settingsOpen, setSettingsOpen, desktopOpen, setDesktopOpen };
}

/** The top bar, in the page's grid before the workbench's element: drawn once the project was read. */
export function TopBar({ frame }: { frame: ReturnType<typeof useProjectFrame> }) {
  const { loaded, failure } = frame;
  if (!loaded || failure) return null;
  return <Bar frame={frame} loaded={loaded} />;
}

function Bar({ frame, loaded }: { frame: ReturnType<typeof useProjectFrame>; loaded: ProjectRead }) {
  const t = useT();
  const bar = useWiring('topBar')?.topBar;
  const bars = useWiringsOf('topBar');
  const {
    projectId, setLoaded, toast, reveal, title, setProjectsOpen, setSettingsOpen, desktopOpen, setDesktopOpen,
    nowShown, showWorkbench, benchPlugins, pickBench, toggleBench,
    /* the page's panels are being rearranged (shell/layout): the workbench shown stays the one it is meanwhile */
    layoutEditing,
  } = frame;
  /* the workbench shown, as the top bar names it, and its help when requested. Chat's is none of those to pick from */
  const chatPlugin = useChatHere();
  const guided = frame.inChat && chatPlugin ? [chatPlugin] : benchPlugins;
  const guide = useWorkbenchGuide(nowShown, guided);
  /* ? (not while typing, nor over another dialog): the help of the editor shown, opened or put away */
  const guideUnavailable = frame.noBench || frame.editorHidden;
  const guideRef = React.useRef({ guide, none: guideUnavailable });
  guideRef.current = { guide, none: guideUnavailable };
  /* a page behind the one in front (lib/page-front) takes no keys */
  const front = React.useContext(FrontContext);
  const frontRef = React.useRef(front);
  frontRef.current = front;
  React.useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!frontRef.current || e.key !== '?' || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest('input, textarea, select, [contenteditable="true"], [data-studio-host-panel]')) return;
      const { guide: g, none } = guideRef.current;
      if (g.plugin) { e.preventDefault(); g.close(); return; }
      if (none || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      g.open();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, []);
  const [renaming, setRenaming] = React.useState(false);
  const [titleDraft, setTitleDraft] = React.useState('');
  const picking = frame.newWorkbenchTab === 'active';
  /* the workbench shown, as its manifest says (src/plugins.mjs placingOf): Version history where it says `history`; the
     layout menu draws nothing for one whose layout is fixed */
  const shownPlugin = benchPlugins.find((p) => p.workbench === nowShown);
  const history = useHistoryWindow(projectId, { available: shownPlugin?.history === true && !picking, projectName: title, onError: toast.showError, className: TOP_BTN });
  /* a plugin whose surface takes the panes' place whole (the Browser): the panes laid out are hidden under it, so the
     bar has neither their layout menu nor the buttons of the workbenches among them (Cut's export), only its own */
  const whole = frame.wholeSurface;
  /* in Chat (lib/app-mode), and in Studio while what Chat shows is shown, the bar has its help, full screen and what that workbench
     puts there (its own tools, PluginTools), alike in both: nothing of an editor kept under it, no layout, versions or settings */
  const { inChat } = frame;
  const plain = inChat || shownPlugin?.chat === true;
  const tools = plain ? (nowShown ? bars.get(nowShown)?.tools : null) : whole != null ? bars.get(whole)?.tools : bar?.tools;
  const layoutButton = whole != null || plain ? null : <LayoutMenu frame={frame} className={TOP_BTN} />;
  const historyButton = history.button;
  const chat = frame.chat;
  const fullscreenLabel = t(chat?.open ? 'canvas.editorFullscreen' : 'canvas.exitEditorFullscreen');
  const fullscreenButton = chat && <Tooltip label={fullscreenLabel} side="bottom">
    <button type="button" data-editor-fullscreen aria-label={fullscreenLabel} className={TOP_BTN} disabled={layoutEditing} onClick={chat.toggle}>
      {chat.open ? <Maximize2 size={16} aria-hidden /> : <Minimize2 size={16} aria-hidden />}
    </button>
  </Tooltip>;

  const startRename = () => { setTitleDraft(title); setRenaming(true); };
  /* the film at the playhead as the projects list will show it: the workbench's to make (none shown: not offered) */
  const renameError = (e: unknown, name: string) =>
    toast.showError(renameProjectError(e, name, t));
  const commitTitle = async (draft = titleDraft) => {
    setRenaming(false);
    const next = draft.trim();
    if (!next || next === title) return;
    /* The tab names the project even while its second timeline is open. That timeline has its own
       project id for edits, but its folder must stay put so other timelines can still reference it. */
    const id = frame.windowProjectId;
    const showName = (name: string, project?: ProjectRead['project']) => setLoaded(l => {
      if (l?.outer?.kind === 'timeline' && l.outer.id === id) return { ...l, outer: { ...l.outer, name } };
      return l?.project.id === id ? { ...l, project: project ?? { ...l.project, name } } : l;
    });
    showName(next);
    try {
      const project = await api.rename(id, next);
      showName(project.name, project);
    } catch (e) {
      showName(title);
      renameError(e, next);
    }
  };
  const navigation = studioHost?.conversations;
  const words = usePluginWords();
  /* how the workbench shown is used, on the bar where that has no menu of its own to say it in */
  const guidedPlugin = plain && !guideUnavailable ? guided.find((p) => p.workbench === nowShown) : undefined;
  const guideLabel = guidedPlugin ? t('guide.open').replace('{name}', words(guidedPlugin).title) : '';
  const guideButton = guidedPlugin ? <Tooltip label={guideLabel} side="bottom">
    <button type="button" data-workbench-help="" aria-haspopup="dialog" aria-label={guideLabel} className={TOP_BTN} onClick={guide.open}>
      <CircleHelp size={16} aria-hidden />
    </button>
  </Tooltip> : null;
  /* two workbenches to pick from: one button names the one shown, and goes to the other */
  const otherPlugin = benchPlugins.find((p) => p.workbench !== nowShown);
  /* the shown plugin's own settings: a button of its toolbar, opening a window of only its settings */
  const settingsOf = usePluginSettingsOpen();
  const hasSettings = useHasSettings(shownPlugin);
  const settingsPlugin = settingsOf ? benchPlugins.find((p) => p.id === settingsOf) ?? null : null;
  const pluginSettingsLabel = shownPlugin ? t('pluginSettings.title').replace('{name}', words(shownPlugin).title) : '';
  const pluginSettingsButton = shownPlugin && hasSettings && !plain ? (
    <Tooltip label={pluginSettingsLabel} side="bottom">
      <button type="button" aria-label={pluginSettingsLabel} aria-haspopup="dialog" aria-expanded={settingsOf === shownPlugin.id} data-plugin-settings={shownPlugin.id}
        onClick={() => openPluginSettings(shownPlugin.id)} className={TOP_BTN}>
        <Settings size={16} />
      </button>
    </Tooltip>
  ) : null;
  /* said by the workbench shown, or by whichever of the others knows it */
  const about = bar?.about ?? [...bars.values()].find((one) => one.about)?.about;
  const projectTitle = <ProjectTitle tab={Boolean(studioHost?.tabs)} name={title} editing={renaming} draft={titleDraft} onDraft={setTitleDraft}
    onRename={startRename} onCommit={() => void commitTitle()} onCancel={() => setRenaming(false)}
    facts={{ project: loaded.project, ...(about ? { about } : {}) }}
    actions={{ onRename: startRename, onReveal: () => reveal('') }}
    onAll={() => setProjectsOpen(true)} />;
  const appButton = <AppMenu onSettings={setSettingsOpen} />;
  /* an editor's own window (lib/workbench-windows): its workbench and the project, named on its bar and to the system */
  const own = ownWindow();
  const ownPlugin = own ? benchPlugins.find((p) => p.workbench === own.workbench) ?? null : null;
  const ownName = ownPlugin ? words(ownPlugin).title : '';
  React.useEffect(() => { if (own && ownName) studioHost?.windows?.setTitle(title ? `${ownName} — ${title}` : ownName); }, [own, ownName, title]);
  const dialogs = <>
    {history.over}
    {settingsPlugin ? <PluginSettingsDialog key={settingsPlugin.id} plugin={settingsPlugin} onClose={closePluginSettings} /> : null}
    <WorkbenchGuide plugin={guide.plugin} benches={navigation || pickBench ? benchPlugins.length : 0} onClose={guide.close} />
  </>;
  if (own) {
    const OwnIcon = ownPlugin ? pluginIcon(ownPlugin) : null;
    const dockLabel = t('canvas.backToWindow');
    return <>
      {/* the window's bar: its controls' room, the workbench and its project in the middle, the workbench's own buttons,
          and the way back into the main window */}
      <div data-titlebar data-own-window={own.workbench} className="relative flex min-w-0 items-center gap-1 border-b border-[var(--frame-line)] bg-[var(--bg-titlebar)] px-[6px]"
        style={{ gridArea: 'bar', height: DESKTOP_TITLEBAR_HEIGHT }} onContextMenu={(event) => event.preventDefault()}>
        {bar?.menu}
        <div aria-hidden className="shrink-0 self-stretch" style={{ width: 'var(--titlebar-logo-x)' }} />
        <div className="pointer-events-none absolute inset-y-0 left-1/2 flex max-w-[40%] -translate-x-1/2 items-center gap-1.5 text-[12.5px]">
          {OwnIcon ? <OwnIcon size={13} aria-hidden className="shrink-0 text-[var(--text-muted)]" /> : null}
          <span className="shrink-0 font-medium text-[var(--text)]">{ownName}</span>
          {title ? <span className="min-w-0 truncate text-[var(--text-muted)]">{`· ${title}`}</span> : null}
        </div>
        <div className="min-w-0 flex-1" />
        <KeepsakeSlot />
        <div data-workbench-actions className="relative flex shrink-0 items-center gap-1">
          {guideButton}
          {layoutButton}
          {historyButton}
          {tools}
          {pluginSettingsButton}
          <PluginTools />
          <Tooltip label={dockLabel} side="bottom">
            <button type="button" aria-label={dockLabel} data-window-dock="" className={TOP_BTN} onClick={() => studioHost?.windows?.dock()}>
              <SquareArrowDownLeft size={16} aria-hidden />
            </button>
          </Tooltip>
        </div>
        <div aria-hidden className="shrink-0 self-stretch" style={{ width: 'var(--titlebar-right-x)' }} />
      </div>
      {front ? dialogs : null}
    </>;
  }
  if (navigation) {
    return <>
      <DesktopHeader frame={frame} navigation={navigation} menu={inChat ? undefined : bar?.menu}>
        {/* Chat has one workbench and shows the project's name in place of tabs. */}
        {inChat && title && <span data-chat-project className="min-w-0 truncate pl-2 text-[12.5px] text-[var(--text-muted)]">{title}</span>}
        {/* each conversation of the chat its own tabs (lib/workbench-start) */}
        {/* a project's timelines (pages of their own: lib/page-front) share its tabs, as they share its chat */}
        {!inChat && nowShown && !frame.chatPending && <DesktopWorkbenchTabs key={`${frame.windowProjectId}:${frame.conversation ?? ''}`} projectId={frame.windowProjectId} pageProjectId={frame.projectId} conversation={frame.conversation} now={nowShown} initialWorkbench={frame.initialWorkbench} plugins={benchPlugins}
          onPick={showWorkbench} newTab={frame.newWorkbenchTab} onOpenNewTab={frame.openNewWorkbenchTab}
          onCloseNewTab={frame.closeNewWorkbenchTab} onChatAlone={frame.chatAlone} disabled={layoutEditing} />}
        <KeepsakeSlot at="editor" />
        <div data-workbench-actions className="ml-auto flex shrink-0 items-center gap-1">
          {!picking && guideButton}
          {fullscreenButton}
          {!picking && layoutButton}
          {/* The desktop update button is above the account in the sidebar (UpdateNotice). */}
          {historyButton}
          {!picking && <>{tools}{pluginSettingsButton}<PluginTools /></>}
        </div>
      </DesktopHeader>
      {front ? dialogs : null}
    </>;
  }
  const desktopTabs = Boolean(studioHost?.tabs);
  return (<>
    <div data-titlebar data-page-ready={front ? frame.projectId : undefined} className="relative flex h-8 min-w-0 items-center gap-1 bg-[var(--bg-titlebar)] px-[6px]" style={{ gridArea: 'bar', gap: desktopTabs ? 0 : undefined }} onContextMenu={event => event.preventDefault()}>
      {bar?.menu}
      {!desktopTabs && <div className="pointer-events-none absolute inset-0 flex min-w-0 items-center justify-center">
        <div className="pointer-events-auto flex min-w-0 max-w-full items-center">{projectTitle}</div>
      </div>}
      <div aria-hidden className={desktopTabs ? tabStyles.windowSpace : 'shrink-0 self-stretch'} style={{ width: 'var(--titlebar-logo-x)' }} />
      <div className={desktopTabs ? tabStyles.system : 'pointer-events-auto relative flex min-w-0 items-center'}>{appButton}</div>
      {desktopTabs && <ProjectTabs current={projectTitle} onProjects={() => setProjectsOpen(true)} onRenameCurrent={startRename} />}
      <div className="pointer-events-auto relative flex min-w-0 items-center gap-1">
        {/* Studio in a browser is the lite edition (the edit and the canvas): the desktop app, first and in the brand's
            colours, beside OpenFilm's mark; what it adds is said in its dialog */}
        {!studioHost && <Tooltip label={t('desktop.webLimited')} side="bottom" wrap>
          <button type="button" aria-haspopup="dialog" aria-expanded={desktopOpen} data-desktop-offer="" onClick={() => setDesktopOpen(true)}
            className="openfilm-brand-button ml-1 flex h-[26px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold"
            style={{ ...BRAND_FILL, boxShadow: '0 2px 10px -3px var(--brand-wind-mid)' }}>
            <MonitorDown size={14} strokeWidth={2.1} aria-hidden />
            {t('nav.desktopGet')}
          </button>
        </Tooltip>}
        <UpdateButton />
        <WebUpdateButton />
      </div>
      <div className="min-w-0 flex-1" />
      <KeepsakeSlot />
      <div className="pointer-events-auto flex min-w-0 items-center justify-end gap-1">
        {guideButton}
        {fullscreenButton}
        {layoutButton}
        {historyButton}
        {/* the workbench's own: for the edit its export (the canvas has its own bars) */}
        {tools}
        {/* the shown plugin's own settings, beside its buttons */}
        {pluginSettingsButton}
        {/* the buttons plugins put on the bar (openfilm/studio topBar) */}
        <PluginTools />
        {/* the workbench in the panes' place: with more than two, the one shown by its name, opening the menu of them;
            with two (the edit and the canvas), the one shown, and a click for the other */}
        {pickBench && nowShown ? <ModeSwitcher now={nowShown} plugins={benchPlugins} onPick={showWorkbench} onGuide={guide.open} disabled={layoutEditing} />
          : toggleBench && nowShown && shownPlugin && otherPlugin ? <Tooltip label={t('canvas.switchTo').replace('{name}', words(otherPlugin).title)} action="work-mode" side="bottom">
          <button type="button" aria-label={t('canvas.switchTo').replace('{name}', words(otherPlugin).title)} data-work-mode={nowShown} disabled={layoutEditing} onClick={() => showWorkbench(otherPlugin.workbench!)}
            className="flex h-[26px] shrink-0 items-center rounded-md bg-[var(--bg-hover)] px-2.5 text-[12.5px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-pressed)]">
            {words(shownPlugin).title}
          </button>
        </Tooltip> : null}
      </div>
      <div aria-hidden className="shrink-0 self-stretch" style={{ width: 'var(--titlebar-right-x)' }} />
    </div>
    {/* the version history's window, put over the page (on the document's body); a page behind draws none */}
    {front ? dialogs : null}
  </>);
}

/** A button of the bar that says what it is in a few words, `on` while what it opens is open. */
const topWords = (on = false) => `flex h-[26px] shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50 ${on ? 'bg-[var(--bg-hover)] text-[var(--text)]' : ''}`;

/** The buttons plugins put on the top bar (studio/hub `topBarTools`), drawn as the bar's own: an icon, or a few words. */
function PluginTools() {
  const tools = React.useSyncExternalStore(topBarTools.subscribe, topBarTools.get);
  return [...tools].flatMap(([owner, list]) => list.map((tool) => {
    const Icon = tool.icon ? pluginIcon(tool) : null;
    return (
      <Tooltip key={`${owner}\u0000${tool.id}`} label={tool.label} side="bottom">
        <button type="button" aria-label={tool.label} aria-pressed={tool.pressed} disabled={tool.disabled} data-plugin-tool={`${owner}:${tool.id}`} onClick={() => tool.onClick()}
          className={tool.primary ? 'flex h-[26px] shrink-0 items-center gap-1.5 rounded-[7px] bg-[var(--text)] px-2.5 text-[12px] font-medium tabular-nums text-[var(--bg-app)] transition hover:opacity-90 disabled:bg-[var(--bg-field)] disabled:text-[var(--text-muted)] disabled:opacity-100'
            : tool.text ? topWords(tool.pressed)
            : `${TOP_BTN} disabled:opacity-50 ${tool.pressed ? 'bg-[var(--bg-hover)] text-[var(--text)]' : ''}`}>
          {Icon ? <Icon size={tool.text ? 14 : 16} /> : null}
          {tool.text ?? (Icon ? null : tool.label)}
        </button>
      </Tooltip>
    );
  }));
}

/** how far the docked sidebar's steps back and on start from the sidebar's right edge: their 54px and 10px of margin */
const DOCKED_STEPS_INSET = 64;

type ProjectFrameState = ReturnType<typeof useProjectFrame>;
/**
 * What the desktop's chrome reads of the page it is drawn for: a project's page (shell/ProjectFrame), or the window's
 * home with no project open (shell/desktop-home: no project, no chat, the projects shown).
 */
export type DesktopFrame = Pick<ProjectFrameState, 'projectId' | 'projectSidebar' | 'workspaceLeft' | 'layoutEditing' | 'projectsOpen' | 'setProjectsOpen'
  | 'setLoaded' | 'toast' | 'settingsOpen' | 'setSettingsOpen'> & {
  /** the project the window's tab and its chat are of: one of its timelines shown, still that project (none: `projectId`) */
  windowProjectId?: string;
  chat?: Pick<NonNullable<ProjectFrameState['chat']>, 'open'> | null | undefined;
  editorHidden?: boolean;
  freeGeometry: ProjectFrameState['freeGeometry'] | null;
  workspacePrefs: Pick<ProjectFrameState['workspacePrefs'], 'chatSide'>;
  /** the window is in Chat (lib/app-mode), the film always beside the conversation */
  inChat?: ProjectFrameState['inChat'];
  /** the Library beside the film (shell/library): over the conversation, its name takes the conversation's place in the bar */
  libraryPane?: Pick<ProjectFrameState['libraryPane'], 'open' | 'dock'>;
  openLibrary?: ProjectFrameState['openLibrary'];
};

/**
 * The project navigator previews over the workspace and can dock beside it. `home`: the window with no project open
 * (shell/desktop-home): one of the sidebar's pages is shown (Home, when none is asked for), as there is no project behind
 * them to go back to. A page never has the chat beside it.
 */
type DesktopHeaderProps = {
  frame: DesktopFrame;
  navigation: NonNullable<StudioHost['conversations']>;
  menu?: React.ReactNode;
  home?: boolean;
  children: React.ReactNode;
};

/*
 * The window's chrome is the page in front's alone: of a project's timelines kept in the window (lib/page-front), one
 * behind draws no title bar, no sidebar and none of the sidebar's pages, and takes none of the window's places (the
 * pages' host, the history, the chat's title). Drawn on the document's body, out of the layer that hides that page,
 * they showed over the one in front: its sidebar still docked after it was put away, the Community twice, one under
 * the other (River, 2026-12-04).
 */
export function DesktopHeader(props: DesktopHeaderProps) {
  const front = React.useContext(FrontContext);
  if (!front) return <div aria-hidden style={{ gridArea: 'bar', height: DESKTOP_TITLEBAR_HEIGHT }} />;
  return <FrontDesktopHeader {...props} />;
}

function FrontDesktopHeader({ frame, navigation, menu, home = false, children }: DesktopHeaderProps) {
  const t = useT();
  const { projectSidebar: sidebar, workspaceLeft } = frame;
  /* the project of the window's tab and its chat: the one whose timeline is shown, not the timeline */
  const windowProject = frame.windowProjectId ?? frame.projectId;
  const id = React.useId();
  const { open, docked, dismissPreview } = sidebar;
  const [newProjectOpen, setNewProjectOpen] = React.useState(false);
  /* its strip of the bar */
  const chatOpen = Boolean(frame.chat?.open);

  /* The sidebar's pages, right of it in place of the chat and the editor, one at a time. */
  const pluginsWindow = usePluginsWindow();
  const scope = useKeepsakeScope();
  const community = pluginsWindow.open;
  const [section, setSection] = React.useState<'home' | 'library' | null>(null);
  /* the project whose archived conversations are shown (its More's Archived), or none */
  const [chatsOf, setChatsOf] = React.useState<string | null>(null);
  /* the person's own profile and their creator studio are shown in the Community's place, but are not the Community: no
     place is lit for them */
  const studioLine = pluginsWindow.line === 'studio' || pluginsWindow.line === 'publish';
  const startingChat = useChatStart(windowProject);
  const page: SidePage | null = community
    ? (pluginsWindow.line === 'me' ? 'profile' : studioLine ? 'studio' : 'community')
    : frame.projectsOpen ? 'projects' : chatsOf ? 'chats' : section ?? (home ? 'home' : null);
  // A new chat fills the window. Keep the corner controls and any pending badge on the transparent bar.
  const chatStartShown = !page && startingChat;
  useAttends(studioHost?.social ? attendedProject(windowProject, { covered: home || page !== null, chatStartShown, editorHidden: !!frame.editorHidden }) : null);
  const { setProjectsOpen, setLoaded } = frame;
  /* a page over the editor makes it inert (shell/ProjectFrame): its workbench's keys are not the page's */
  /* this header's own say (another going away takes nothing from it) */
  const [pageToken] = React.useState(() => ({}));
  // Update inert before paint so the first shortcut after returning from
  // the Library reaches the editor, and none reach it while it is covered.
  React.useLayoutEffect(() => { setSidePageShown(page !== null, pageToken); return () => setSidePageShown(false, pageToken); }, [page, pageToken]);
  const pageHostRef = React.useMemo(sidePageHostRef, []);
  React.useEffect(() => { if (community) { setProjectsOpen(false); setSection(current => current === 'home' ? 'home' : null); setChatsOf(null); } }, [community, setProjectsOpen]);
  React.useEffect(() => {
    if (page !== 'home') return;
    sideHistory.pending('home');
    sideHistory.here({ page: 'home' });
    return sideHistory.register('home', () => document.querySelector('[data-chat-home] [data-scroller]')?.scrollTo({ top: 0 }));
  }, [page]);
  const showPage = (asked: SidePage | null) => {
    setChatStart(null);
    const next = asked ?? (home ? 'home' : null);
    if (next === 'community') openPlugins(); else closePlugins();
    setSection(next === 'home' || next === 'library' ? next : null);
    setProjectsOpen(next === 'projects');
    if (next !== 'chats') setChatsOf(null);
  };
  const visitPage = (next: SidePage | null) => {
    if (next === 'projects') { showProjects(); return; }
    if (next === 'library') {
      // The sidebar opens immediately. A quick return Home can unmount the lazy Library before it records this visit.
      const spot = librarySpot('page');
      sideHistory.here({ page: 'library', place: spot.kind, at: spot.at });
    }
    if (next === 'home' && page === 'home') { sideHistory.open({ page: 'home' }); return; }
    showPage(next);
  };
  /* Choosing the current project returns to its existing editor and conversation. */
  const pickProject = (id: string, intent?: number) => {
    showPage(null);
    if (id !== windowProject) openProject(id, intent);
  };
  const showArchived = (projectId: string) => {
    setChatStart(null);
    setSection(null);
    closePlugins();
    setProjectsOpen(false);
    setChatsOf(projectId);
  };
  /* the window's one history (lib/side-history): Back or Forward to a page not shown shows it; to a conversation, opens
     it (in its project's tab) */
  const showRef = React.useRef(showPage);
  showRef.current = showPage;
  React.useEffect(() => {
    sideHistory.attach({
      show: (to) => showRef.current(to),
      project: windowProject,
      openChat: (project, session) => {
        if (project === windowProject && navigation.get()?.current === session) return;
        void navigation.open(project, session);
      },
    });
    return () => sideHistory.attach(null);
  }, [windowProject, navigation]);
  /* a window that loaded itself anew (lib/fresh-page): back on the page it was on. The account is read a moment after the
     window opens, and puts away what the Community showed: opened again then, unless the person went on by themselves */
  React.useEffect(() => {
    const spot = placeBefore();
    if (!spot || spot.page === 'chat') return;
    const open = () => sideHistory.open(spot);
    if (spot.page !== 'community') { open(); return; }
    if (publicPage({ line: spot.line, page: spot.item })) open();
    const stop = watchKeepsakeScope(() => { if (keepsakeScope()) { stop(); open(); } });
    const late = setTimeout(stop, 10_000);
    window.addEventListener('pointerdown', stop, { once: true, capture: true });
    return () => { stop(); clearTimeout(late); window.removeEventListener('pointerdown', stop, true); };
  }, []);
  React.useEffect(() => studioHost?.tabs?.onPick(showProjects), []);
  /* the conversation shown, with no page over it: where this page is, a step of the history (not known yet: undefined) */
  const [session, setSession] = React.useState<string | null | undefined>(() => {
    const now = navigation.get();
    return now && now.projectId === windowProject ? now.current : undefined;
  });
  React.useEffect(() => navigation.subscribe(() => {
    const now = navigation.get();
    if (now && now.projectId === windowProject) setSession(now.current);
  }), [navigation, windowProject]);
  React.useEffect(() => {
    if (!home && page === null && windowProject && session !== undefined) sideHistory.here({ page: 'chat', project: windowProject, session });
  }, [home, page, windowProject, session]);
  /* the person's Community page read as the window opens: it is there at once when they open it */
  React.useEffect(() => { if (scope) prefetchOwnProfile(); }, [scope]);
  /* the search, over the page: ⌘K anywhere in the window the page does not take it (an editor
     whose keys give ⌘K an action, a split say, has it while it is shown); ⌘[ and ⌘] back and on (as in
     a browser); ⌘\ the sidebar shown or put away (⌘B splits a clip in the editor) */
  const [searching, setSearching] = React.useState(false);
  const toggleSidebar = React.useRef(() => {});
  toggleSidebar.current = frame.layoutEditing ? () => {} : sidebar.toggle;
  /* a page behind the one in front (lib/page-front) takes no keys */
  const headerFront = React.useContext(FrontContext);
  const headerFrontRef = React.useRef(headerFront);
  headerFrontRef.current = headerFront;
  React.useEffect(() => {
    /* ⌘K is the search's once the page has had it: a listener added to the window while the press is at it on its way
       down runs after every other on its way back up, and opens the search unless one took the key */
    let pressed: KeyboardEvent | null = null;
    const after = (event: KeyboardEvent) => {
      window.removeEventListener('keydown', after);
      if (event !== pressed) return;
      pressed = null;
      if (event.defaultPrevented) return;
      event.preventDefault();
      setSearching(open => !open);
    };
    const first = (event: KeyboardEvent) => {
      window.removeEventListener('keydown', after);
      pressed = null;
      if (!headerFrontRef.current || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.defaultPrevented || event.isComposing) return;
      if (event.key.toLowerCase() !== 'k') return;
      pressed = event;
      window.addEventListener('keydown', after);
    };
    const press = (event: KeyboardEvent) => {
      if (!headerFrontRef.current || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.defaultPrevented || event.isComposing) return;
      const steps = event.code === 'BracketLeft' || event.key === '[' ? sideHistory.back : event.code === 'BracketRight' || event.key === ']' ? sideHistory.forward : null;
      if (steps) { event.preventDefault(); steps(); return; }
      if (event.code === 'Backslash' || event.key === '\\') { event.preventDefault(); toggleSidebar.current(); }
    };
    window.addEventListener('keydown', first, true);
    window.addEventListener('keydown', press);
    return () => {
      window.removeEventListener('keydown', first, true);
      window.removeEventListener('keydown', after);
      window.removeEventListener('keydown', press);
    };
  }, []);
  /* With no project open, the first message from Home creates one. */
  const newChat = () => {
    if (home) { visitPage('home'); return; }
    showPage(null);
    if (studioHost?.panel?.assets?.open) studioHost.panel.setAssetsOpen?.(false);
    void navigation.open(windowProject, null);
    /* across the window in Studio; in Chat beside the film, as its conversations are, the film as it was */
    if (!frame.inChat) setChatStart(windowProject);
  };
  /* a project renamed from the sidebar: the one open here through its page's own state, so its title and folder follow */
  const renameProject = async (id: string, name: string) => {
    const project = await api.rename(id, name);
    if (id === frame.projectId) setLoaded(l => (l ? { ...l, project } : l));
    /* the project whose timeline is shown: the window's title is its name */
    else setLoaded(l => (l?.outer?.id === id ? { ...l, outer: { ...l.outer, name: project.name } } : l));
    return project;
  };

  React.useEffect(() => {
    if (frame.layoutEditing || page || frame.settingsOpen !== null) dismissPreview();
  }, [frame.layoutEditing, page, frame.settingsOpen, dismissPreview]);

  React.useEffect(() => { dismissPreview(); }, [windowProject, dismissPreview]);

  /* the chat is a column at its side of the window, wherever an editor's own panels are (the chat's … menu places it) */
  const rightChat = chatOpen && frame.workspacePrefs.chatSide === 'right';
  const overChat = chatOpen && frame.libraryPane?.open === true && frame.libraryPane.dock === 'chat';
  /* The steps back and on: docked, at the sidebar's top right, never over its button; put away, right of
     the button. */
  const stepsPlace = docked ? { left: `max(calc(var(--corner-inset) + 28px), ${workspaceLeft - DOCKED_STEPS_INSET}px)` } : undefined;
  /* the corner: after the window's controls, the button that docks the sidebar and puts it away (a click, never a
     pointer passing over it), then the steps back and on through the sidebar's pages (lib/side-history) */
  const corner = <div ref={sidebar.corner} className={tabStyles.sidebarCorner} data-docked={docked || undefined}>
    <div aria-hidden className={tabStyles.windowInset} />
    <Tooltip label={t(docked ? 'desktopNavigation.sidebarHide' : 'desktopNavigation.sidebarShow')} shortcut={shortcutHint('\\', { mod: true })} side="bottom">
    <button ref={sidebar.trigger} type="button" data-project-sidebar-trigger aria-controls={open ? id : undefined}
      aria-label={t('projectBrowser.sidebar')} aria-keyshortcuts="Meta+Backslash" aria-expanded={open}
      disabled={frame.layoutEditing} className={tabStyles.cornerButton}
      onClick={event => { sidebar.toggle(); if (!docked && event.detail === 0) sidebar.focusFirst(); }}
      onKeyDown={event => {
        if (event.key !== 'ArrowDown') return;
        event.preventDefault();
        sidebar.showPreview();
        sidebar.focusFirst();
      }}>
      <span className={tabStyles.cornerIcon} aria-hidden />
    </button>
    </Tooltip>
    <SideSteps disabled={frame.layoutEditing} className={tabStyles.steps} style={stepsPlace} />
  </div>;
  /* `data-project-navigation-ready`: the app waits for its tab's project here as it shows the tab again (main.mjs
     frameOptions), the project's, whichever of its timelines is shown */
  const header = <header data-titlebar data-project-navigation-ready={windowProject} data-page-ready={frame.projectId || undefined} data-chat-right={rightChat || undefined} data-editor-hidden={frame.editorHidden || undefined}
    data-nav-first={!chatOpen || rightChat || page !== null || undefined} data-sidebar-docked={docked || undefined} data-side-page={page ?? undefined} data-chat-start={chatStartShown || undefined}
    className={tabStyles.header} style={{ height: DESKTOP_TITLEBAR_HEIGHT, paddingLeft: workspaceLeft || undefined, ...(page && docked ? { width: workspaceLeft } : null) }}
    onContextMenu={event => event.preventDefault()}>
    {corner}
    {chatStartShown && <KeepsakeSlot at="editor" />}
    {!chatStartShown && menu}
    {chatOpen && !chatStartShown && (
      <div data-chat-header className={tabStyles.chatHeader} data-split data-joined data-host-panel=""
        data-edge={frame.editorHidden ? undefined : 'inner'}
        style={frame.editorHidden ? undefined : { width: hostPanelWidth() }}>
        {/* the conversation's title, its new conversation and its More (…) are the chat's own, drawn into the slot; while
            the Library lies over the conversation its name stands there (the way back is over the composer) */}
        <div className={tabStyles.chatTitle}>
          <div ref={navigation.setTitleSlot} className={tabStyles.titleSlot} hidden={overChat} />
          {overChat ? <LibraryHead onWhole={openWhole} /> : null}
          <KeepsakeSlot at="chat" />
        </div>
      </div>
    )}
    <div className={tabStyles.editorHeader}>{children}</div>
    {open && <aside id={id} ref={sidebar.drawer} data-project-sidebar data-docked={docked || undefined}
      data-studio-host-panel aria-label={t('projectBrowser.sidebar')} className={tabStyles.sidebar}
      style={{ paddingTop: DESKTOP_TITLEBAR_HEIGHT, width: docked ? workspaceLeft : PROJECT_SIDEBAR_WIDTH }}>
      <ProjectNavigator projectId={windowProject} onDismiss={dismissPreview} page={page}
        onNewProject={() => { dismissPreview(); setNewProjectOpen(true); }}
        onPage={next => { dismissPreview(); visitPage(next); }} newChatShown={chatStartShown} onArchived={id => { dismissPreview(); showArchived(id); }} onRename={renameProject}
        footer={<><AppMenu sidebar onSettings={frame.setSettingsOpen} /><NotificationsButton key={scope} /></>} />
      {/* the sidebar's top drags the window, as the rest of the bar does */}
      <div aria-hidden className={tabStyles.sidebarDrag} style={{ height: DESKTOP_TITLEBAR_HEIGHT }} />
      {/* docked, its right edge is dragged to make it wider or narrower (lib/sidebar-state), and clicked to put it away */}
      {docked && <SidebarEdge width={workspaceLeft} top={DESKTOP_TITLEBAR_HEIGHT} onFold={() => toggleSidebar.current()} />}
    </aside>}
    {/* Every strip above inherits the header's drag, and Electron applies regions in DOM order: the chat strip (under
        the corner while the chat is on the left) and the sidebar's top would cover the corner's no-drag again, so these
        holes over the corner (and over the steps at the docked sidebar's top right) come last. */}
    <div aria-hidden className={tabStyles.cornerHole} />
    {docked && <div aria-hidden className={tabStyles.stepsHole} style={stepsPlace} />}
  </header>;
  /* where the page is drawn (lib/side-page): from the window's top, right of the docked sidebar, over the chat and the
     editor (a page never has the chat beside it. River: "switched to a project, the Community or the library, the chat is surely not shown");
     Esc not taken in the page closes it */
  const pageHost = <div ref={pageHostRef} data-side-page-host={page ?? undefined} data-docked={docked || undefined} aria-hidden={!page || undefined}
    className="fixed bottom-0 right-0 z-50 flex min-h-0 min-w-0 flex-col bg-[var(--dialog-main)]"
    style={{ left: workspaceLeft, right: 0, top: 0, display: page ? undefined : 'none' }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]')) return;
      event.preventDefault();
      showPage(null);
    }}>
    {/* Keep the draft, selected category and scroll offset while the community covers Home. */}
    {(page === 'home' || (page === 'community' && (home || section === 'home'))) &&
      <React.Activity mode={page === 'home' ? 'visible' : 'hidden'}><ChatHome onOpenProject={pickProject} /></React.Activity>}
    {page === 'projects' && <ProjectsPage currentProjectId={windowProject} onOpen={pickProject}
        onCurrentRemoved={() => {
          // The gone event may have already switched the window away from this project.
          if (windowProject && pageFront.get() === frame.projectId) leaveProject('/projects');
        }} onClose={() => showPage(null)} />}
    {page === 'library' && <React.Suspense fallback={null}><LibraryPage projectId={frame.projectId || null} /></React.Suspense>}
    {page === 'chats' && chatsOf && <ArchivedChats key={chatsOf} projectId={chatsOf} onLeave={() => showPage(null)} />}</div>;
  return <>
    <div aria-hidden style={{ gridArea: 'bar', height: chatStartShown ? 0 : DESKTOP_TITLEBAR_HEIGHT }} />
    {createPortal(<>{pageHost}{header}</>, document.body)}
    {newProjectOpen && <NewProjectDialog onClose={() => setNewProjectOpen(false)}
      onOpen={id => { setNewProjectOpen(false); pickProject(id); }} />}
    {scope && home && page === 'home' && !newProjectOpen && !searching && frame.settingsOpen === null && !frame.toast.current &&
      !startingChat && (!open || docked) && <HomeEvent />}
    <SearchPalette open={searching} projectId={windowProject} onClose={() => setSearching(false)}
      onOpenProject={pickProject}
      onOpenChat={(id, session) => { showPage(null); void navigation.open(id, session); }}
      onNewChat={newChat} onNewProject={() => visitPage('home')} onPage={visitPage} />
  </>;
}

/** The projects window and Settings: over the page, before the library's pane. */
export function PageWindows({ frame }: { frame: ReturnType<typeof useProjectFrame> }) {
  const { projectId, loaded, failure, projectsOpen, setProjectsOpen, settingsOpen, setSettingsOpen } = frame;
  /* the window's, drawn by the page in front only (lib/page-front): one behind would put a second over it */
  const front = React.useContext(FrontContext);
  if (!loaded || failure || !front) return null;
  return (
    <>
      {!hasProjectsPage() && <ProjectsPopover open={projectsOpen} currentProjectId={projectId}
        onOpen={(id) => {
          /* with tabs, it says it is opening another until that one's tab covers this page, then it closes
             (ProjectsLibrary go): closed at once, this project showed again for a moment before the other */
          if (!studioHost?.tabs) setProjectsOpen(false);
          if (id !== projectId) openProject(id);
        }} onCurrentRemoved={() => {
          // The gone event may have returned to Projects before this delete request finished.
          if (pageFront.get() === projectId) leaveProject('/projects');
        }} onClose={() => setProjectsOpen(false)} />}
      {settingsOpen !== null && <React.Suspense fallback={null}><SettingsModal open section={settingsOpen} onClose={() => setSettingsOpen(null)} /></React.Suspense>}
    </>
  );
}

/** The desktop app's dialog, and what an agent asks before it spends: over the page, after everything else on it. */
export function PageAsks({ frame }: { frame: ReturnType<typeof useProjectFrame> }) {
  const { projectId, loaded, failure, desktopOpen, setDesktopOpen } = frame;
  const front = React.useContext(FrontContext);
  if (!loaded || failure || !front) return null;
  return (
    <>
      <DesktopDialog open={desktopOpen} onClose={() => setDesktopOpen(false)} />
      <SpendAsks projectId={projectId} />
    </>
  );
}
