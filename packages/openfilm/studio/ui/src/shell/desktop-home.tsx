/**
 * The desktop window with no project open (a first start, or every tab closed): the same window as a project's page,
 * with no project in it. The sidebar (its search, the projects, the Community, the library, the person's projects and
 * their conversations, the account) and, right of it, one of its pages, the projects when none is asked for: from there
 * a project is made, opened or fetched, and it opens in its tab in front of this. The Community, the library, the
 * person's profile and their creator studio are reached from the sidebar as on a project's page. New chat shows the
 * app's chat alone in the pages' place, filling it (no page beside it): a conversation begun there needs no project,
 * its first message makes one, a folder of its own (the chat's HomeChat).
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { studioHost, useHostPanel, type StudioCommand } from '@/lib/host';
import { communityTarget, takeHostCommands } from '@/lib/host-commands';
import { useHoverOpen } from '@/lib/hover-open';
import { openProject } from '@/lib/navigate';
import { openPlugins } from '@/lib/plugins-window';
import { useSidePageHost } from '@/lib/side-page';
import { dockedSidebarWidth, useSidebarWidth } from '@/lib/sidebar-state';
import { CommunityBoundary } from '@/components/CommunityBoundary';
import { PluginsWindow } from '@/components/PluginsWindow';
import { ProjectsPopover } from '@/components/ProjectsLibrary';
import { SettingsModal } from '@/components/settings/SettingsModal';
import { useSettings } from '@/components/settings/use-settings';
import { Toast, useToast } from '@/components/Toast';
import { DESKTOP_TITLEBAR_HEIGHT } from '@/lib/workspaces';
import { DesktopHeader, type DesktopFrame } from './top-bar';

/** The window's size, followed as it is resized (the docked sidebar's width depends on it, the home's chat fills it). */
function useWindowSize(): { width: number; height: number } {
  const [size, setSize] = React.useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  React.useEffect(() => {
    const resized = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', resized);
    return () => window.removeEventListener('resize', resized);
  }, []);
  return size;
}

export function DesktopHome() {
  const toast = useToast();
  const projectSidebar = useHoverOpen();
  const dragged = useSidebarWidth();
  const { width, height } = useWindowSize();
  const [projectsOpen, setProjectsOpen] = React.useState(true);
  /* New chat: the chat alone in the pages' place (shell/top-bar), until a page is shown */
  const [homeChat, setHomeChat] = React.useState(false);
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
      openPlugins(communityTarget(command.open));
    }
  };
  React.useEffect(() => takeHostCommands('', (command) => homeCommand.current(command)), []);
  /* the app's chat, right of the docked sidebar (told where that ends): under the pages while one is shown, and, after
     New chat, filling the place right of the sidebar */
  const panel = useHostPanel();
  const workspaceLeft = projectSidebar.docked ? dockedSidebarWidth(dragged, width) : 0;
  const filled = homeChat && Boolean(panel?.open);
  React.useLayoutEffect(() => {
    let live = true;
    const bounds = filled
      ? { left: workspaceLeft, top: DESKTOP_TITLEBAR_HEIGHT, width: Math.max(0, width - workspaceLeft), height: Math.max(0, height - DESKTOP_TITLEBAR_HEIGHT) }
      : null;
    queueMicrotask(() => { if (live) studioHost?.panel?.setBounds?.(bounds, workspaceLeft); });
    return () => { live = false; };
  }, [workspaceLeft, filled, width, height]);
  const navigation = studioHost?.conversations;
  if (!navigation) return null;
  const frame: DesktopFrame = {
    projectId: '', projectSidebar, workspaceLeft,
    chat: panel ? { open: panel.open } : null, freeGeometry: null, workspacePrefs: { chatSide: panel?.side ?? 'left' }, layoutEditing: false,
    projectsOpen, setProjectsOpen, setLoaded: () => {}, toast, settingsOpen, setSettingsOpen, homeChat, setHomeChat,
  };
  return (
    <>
      <div className="workspace-shell grid bg-[var(--bg-app)]" data-desktop-home="" style={{ gridTemplateRows: 'auto minmax(0, 1fr)', gridTemplateAreas: '"bar" "main"' }}>
        <DesktopHeader frame={frame} navigation={navigation} home>{null}</DesktopHeader>
      </div>
      {host ? createPortal(<ProjectsPopover open={projectsOpen} currentProjectId="" embedded onOpen={openProject} onCurrentRemoved={() => {}} onClose={() => setProjectsOpen(true)} />, host) : null}
      <CommunityBoundary><PluginsWindow projectId={null} /></CommunityBoundary>
      <SettingsModal open={settingsOpen !== null} section={settingsOpen ?? undefined} onClose={() => setSettingsOpen(null)} />
      <div className="fixed"><Toast toast={toast.current} /></div>
    </>
  );
}
