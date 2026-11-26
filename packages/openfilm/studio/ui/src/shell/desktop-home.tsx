/**
 * The desktop window with no project open (a first start, or every tab closed): the same window as a project's page,
 * with no project in it. The sidebar (its search, the projects, the Community, the library, the person's projects and
 * their conversations, the account), the app's chat beside it, and, right of them, one of its pages, the projects when
 * none is asked for: from there a project is made, opened or fetched, and it opens in its tab in front of this. A
 * conversation begun in the chat here needs no project: its first message makes one, a folder of its own (the chat's
 * HomeChat). The Community, the library, the person's profile and their creator studio are reached from the sidebar
 * as on a project's page.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { studioHost, useHostPanel } from '@/lib/host';
import { useHoverOpen } from '@/lib/hover-open';
import { openProject } from '@/lib/navigate';
import { useSidePageHost } from '@/lib/side-page';
import { dockedSidebarWidth, useSidebarWidth } from '@/lib/sidebar-state';
import { CommunityBoundary } from '@/components/CommunityBoundary';
import { PluginsWindow } from '@/components/PluginsWindow';
import { ProjectsPopover } from '@/components/ProjectsLibrary';
import { SettingsModal } from '@/components/settings/SettingsModal';
import { useSettings } from '@/components/settings/use-settings';
import { Toast, useToast } from '@/components/Toast';
import { DesktopHeader, type DesktopFrame } from './top-bar';

/** The window's width, followed as it is resized (the docked sidebar's width depends on it). */
function useWindowWidth(): number {
  const [width, setWidth] = React.useState(() => window.innerWidth);
  React.useEffect(() => {
    const resized = () => setWidth(window.innerWidth);
    window.addEventListener('resize', resized);
    return () => window.removeEventListener('resize', resized);
  }, []);
  return width;
}

export function DesktopHome() {
  const toast = useToast();
  const projectSidebar = useHoverOpen();
  const dragged = useSidebarWidth();
  const width = useWindowWidth();
  const [projectsOpen, setProjectsOpen] = React.useState(true);
  const [settingsOpen, setSettingsOpen] = useSettings();
  const host = useSidePageHost();
  /* the app's "New Tab" (its menu): the projects, to pick what the new tab shows */
  React.useEffect(() => studioHost?.tabs?.onPick(() => setProjectsOpen(true)), []);
  /* the app's chat, right of the docked sidebar (told where that ends), the pages beside it */
  const panel = useHostPanel();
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
    chat: panel ? { open: panel.open } : null, freeGeometry: null, workspacePrefs: { chatSide: panel?.side ?? 'left' }, layoutEditing: false,
    projectsOpen, setProjectsOpen, setLoaded: () => {}, toast, settingsOpen, setSettingsOpen,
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
