/**
 * The desktop window with no project open (a first start, or every tab closed): the same window as a project's page,
 * with no project in it. The sidebar (New, the projects, the Community, the library, the person's projects and their
 * conversations, the account) and, right of it, one of its pages, New when none is asked for (components/chat-home): the
 * first message there makes a project, which opens in its tab in front of this. The projects, the Community, the
 * library, the person's profile and their creator studio are reached from the sidebar as on a project's page.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { useAppMode } from '@/lib/app-mode';
import { studioHost, type StudioCommand } from '@/lib/host';
import { communityTarget, takeHostCommands } from '@/lib/host-commands';
import { useHoverOpen } from '@/lib/hover-open';
import { openProject } from '@/lib/navigate';
import { openPlugins, openYourSkills } from '@/lib/plugins-window';
import { useSidePageHost } from '@/lib/side-page';
import { dockedSidebarWidth, useSidebarWidth } from '@/lib/sidebar-state';
import { CommunityBoundary } from '@/components/CommunityBoundary';
import { PluginsWindow } from '@/components/PluginsWindow';
import { ProjectsPopover } from '@/components/ProjectsLibrary';
import { SettingsModal, useSettings } from '@/components/settings/use-settings';
import { Toast, useToast } from '@/components/Toast';
import { useWindowSize } from '@/lib/window-size';
import { DesktopHeader, type DesktopFrame } from './top-bar';

export function DesktopHome() {
  const toast = useToast();
  /* settled as the window opens, before the sidebar, which has the switch, is seen: someone new begins with it docked */
  useAppMode();
  const projectSidebar = useHoverOpen();
  const dragged = useSidebarWidth();
  /* the docked sidebar's width depends on it */
  const { width } = useWindowSize();
  const [projectsOpen, setProjectsOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = useSettings();
  const host = useSidePageHost();
  /* the app's "New Tab" (its menu): the projects, to pick what the new tab shows */
  React.useEffect(() => studioHost?.tabs?.onPick(() => setProjectsOpen(true)), []);
  const homeCommand = React.useRef<(command: StudioCommand) => void>(() => {});
  homeCommand.current = (command) => {
    if (command.type === 'settings') {
      setSettingsOpen(command.section === 'providers' ? 'models' : command.section ?? 'agents');
      return;
    }
    if (command.type === 'show-examples') {
      if (command.open?.kind === 'your-skills') openYourSkills();
      else openPlugins(communityTarget(command.open));
    }
  };
  React.useEffect(() => takeHostCommands('', (command) => homeCommand.current(command)), []);
  /* no chat of its own: the app is told only where the docked sidebar ends, for the page's sake */
  const workspaceLeft = projectSidebar.docked ? dockedSidebarWidth(dragged, width) : 0;
  React.useLayoutEffect(() => {
    let live = true;
    queueMicrotask(() => { if (live) studioHost?.panel?.setBounds?.(null, workspaceLeft); });
    return () => { live = false; };
  }, [workspaceLeft]);
  const navigation = studioHost?.conversations;
  if (!navigation) return null;
  const frame: DesktopFrame = {
    projectId: '', projectSidebar, workspaceLeft,
    chat: null, freeGeometry: null, workspacePrefs: { chatSide: 'left' }, layoutEditing: false,
    projectsOpen, setProjectsOpen, setLoaded: () => {}, toast, settingsOpen, setSettingsOpen,
  };
  return (
    <>
      <div className="workspace-shell grid bg-[var(--bg-app)]" data-desktop-home="" style={{ gridTemplateRows: 'auto minmax(0, 1fr)', gridTemplateAreas: '"bar" "main"' }}>
        <DesktopHeader frame={frame} navigation={navigation} home>{null}</DesktopHeader>
      </div>
      {host ? createPortal(<ProjectsPopover open={projectsOpen} currentProjectId="" embedded onOpen={openProject} onCurrentRemoved={() => {}} onClose={() => setProjectsOpen(false)} />, host) : null}
      <CommunityBoundary><PluginsWindow projectId={null} /></CommunityBoundary>
      {settingsOpen !== null && <React.Suspense fallback={null}><SettingsModal open section={settingsOpen} onClose={() => setSettingsOpen(null)} /></React.Suspense>}
      <div className="fixed"><Toast toast={toast.current} /></div>
    </>
  );
}
