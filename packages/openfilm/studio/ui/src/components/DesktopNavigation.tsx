/**
 * The desktop sidebar: a search at its top; its pages (the projects, the Community, the library), each shown right of
 * it in place of the chat and the editor (shell/top-bar); then the person's projects, each with its conversations under
 * it; the account at its foot.
 *
 * A project's row shows its folder (open while its conversations show); a click on it folds or unfolds them, and
 * pointed at, the folder gives way to the triangle, and More (rename, show its folder, take it off this list: the
 * sidebar's only, the projects list keeps it, and opening it again brings it back here) and New
 * chat come at its right. A conversation's row is its name, lit while it is the one shown (its project is not); pointed
 * at, More (pin, rename, archive, delete) comes at its right. Those archived are folded under Archived at the foot of
 * the project's (open while the one shown is one of them): each opened from there, put back or deleted, its own menu
 * saying so. A new conversation is listed once a message is sent in it;
 * until then it is a New chat row while it is shown, and a project with none listed has a New chat row of its own, the
 * way into it. Going to a conversation leaves the page shown.
 */
import * as React from 'react';
import { ArchiveRestore, Folder, FolderOpen, Folders, LibraryBig, MoreHorizontal, Pin, Plus, Search } from 'lucide-react';
import { api, type Project } from '@/api';
import { useT } from '@/i18n';
import { studioHost, type HostConversationEdit, type HostConversationList, type HostTab } from '@/lib/host';
import { openProject } from '@/lib/navigate';
import { readLastSubtitleStyle } from 'openfilm/film';
import { useOpenProjects } from '@/lib/sidebar-state';
import { ConfirmDialog } from './ConfirmDialog';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { COMMUNITY_ICON as Community } from './feature-kinds';
import { useHostTabs } from './ProjectCard';
import { UpdateNotice } from './UpdateNotice';
import styles from './DesktopNavigation.module.css';

type OpenChat = (project: string, session: string | null) => void;
/** A page the sidebar shows right of it, in place of the chat and the editor. */
/** `profile`: the person's own Community profile (from the account menu); `studio`: their creator studio (its dashboard,
    works, comments, followers); none of the sidebar's places lit for either */
export type SidePage = 'projects' | 'community' | 'library' | 'profile' | 'studio';
/* `owner`: the line it is of (kept lit, its … pressed, while it is open) */
type Menu = { x: number; y: number; items: ContextMenuEntry[]; owner?: string };
/** the search's key, as the system writes it */
export const SEARCH_KEY = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform) ? '⌘K' : 'Ctrl K';
/** the New chat row of a project with no conversation listed: a new one there */
const NEW_CHAT = 'new-chat';
/** where the tree is scrolled, the same in every tab's page (each draws its own sidebar): going to another project never
    moves the list under the pointer */
const SCROLL_KEY = 'openfilm.sidebar.scroll';

/**
 * How many times this page was shown again (another tab's page was in front meanwhile): what the sidebar read then
 * (the projects, other projects' conversations) is read again as it comes back, before it is in front.
 */
function useShownAgain(): number {
  const [times, setTimes] = React.useState(0);
  React.useEffect(() => {
    const shown = () => { if (document.visibilityState === 'visible') setTimes(n => n + 1); };
    document.addEventListener('visibilitychange', shown);
    return () => document.removeEventListener('visibilitychange', shown);
  }, []);
  return times;
}

/** The folding triangle, solid, pointing right (folded) or down. */
function Triangle({ open }: { open: boolean }) {
  return <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden style={{ transform: open ? 'rotate(90deg)' : undefined }}>
    <path d="M3 1.5 8 5 3 8.5Z" fill="currentColor" />
  </svg>;
}

/** A name edited where it is shown: Enter keeps it, Esc or leaving it empty does not. */
function InlineName({ value, label, onDone, onCancel }: { value: string; label: string; onDone: (name: string) => void; onCancel: () => void }) {
  const [draft, setDraft] = React.useState(value);
  const done = React.useRef(false);
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    const next = draft.trim();
    if (keep && next && next !== value) onDone(next); else onCancel();
  };
  return <input autoFocus className={styles.rename} value={draft} aria-label={label} onFocus={event => event.currentTarget.select()}
    onChange={event => setDraft(event.target.value)} onBlur={() => finish(true)} onClick={event => event.stopPropagation()}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); finish(true); }
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    }} />;
}

/* under the …, as the Claude app's: 6 px below the button, a hair below its line, its right edge on the button's */
const menuAt = (button: HTMLElement, items: ContextMenuEntry[], owner: string): Menu => {
  const box = button.getBoundingClientRect();
  return { x: box.right, y: box.bottom + 6, items, owner };
};

function ProjectConversations({ projectId, currentProject, onOpen, onMenu, menuOwner, onError, shownAgain }: {
  projectId: string; currentProject: boolean; onOpen: OpenChat; onMenu: (menu: Menu) => void; menuOwner?: string; onError: (message: string) => void;
  /** read again each time the page is shown again: another page may have changed this project's conversations */
  shownAgain: number;
}) {
  const t = useT();
  const bridge = studioHost?.conversations;
  const [chats, setChats] = React.useState<HostConversationList | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [asked, setAsked] = React.useState(0);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  /* the conversation whose Delete waits on the person's answer */
  const [deleting, setDeleting] = React.useState<string | null>(null);
  /* the archived ones unfolded or folded by the person; until then, unfolded while one of them is the one shown */
  const [archivedOpen, setArchivedOpen] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    if (!bridge) return;
    let mounted = true;
    let fresh = false;
    const sync = () => {
      const snapshot = bridge.get();
      if (snapshot?.projectId === projectId) {
        fresh = true;
        setFailed(false);
        setChats(snapshot);
      }
    };
    const stop = bridge.subscribe(sync);
    sync();
    if (!fresh) void bridge.list(projectId).then(result => {
      if (mounted && !fresh) setChats(result);
    }, () => { if (mounted && !fresh) setFailed(true); });
    return () => { mounted = false; stop(); };
  }, [bridge, projectId, asked, shownAgain]);
  if (failed) return <p role="status" className={styles.notice}>{t('desktopNavigation.loadChatsFailed')}</p>;
  const change = async (id: string, edit: HostConversationEdit) => {
    try {
      const ok = await bridge?.edit?.(projectId, id, edit);
      if (ok === false) onError(t(edit.deleted ? 'desktopNavigation.deleteRunning' : edit.archived ? 'desktopNavigation.archiveRunning' : 'desktopNavigation.editFailed'));
    } catch {
      onError(t(edit.deleted ? 'desktopNavigation.deleteFailed' : 'desktopNavigation.editFailed'));
    }
    /* another project's list is not told of the change: read it again */
    if (bridge?.get()?.projectId !== projectId) setAsked(n => n + 1);
  };
  const canEdit = Boolean(bridge?.edit);
  const all = chats?.sessions ?? [];
  const listed = all.filter(session => !session.archived);
  const archived = all.filter(session => session.archived);
  const showsArchived = currentProject && archived.some(session => session.id === chats?.current);
  /* a conversation nothing was sent in yet is a New chat row: the one shown here, lit (where the person is), gone when
     they leave it without a word sent; and, in a project with none listed, one of its own, the way into it (a new
     conversation there). Either is on the list once its first message is */
  const draft = currentProject && chats?.current && !all.some(session => session.id === chats.current) ? chats.current
    : chats && !listed.length ? NEW_CHAT : null;
  const sessions: Array<(typeof listed)[number]> = draft ? [{ id: draft, title: '', pinned: false, updatedAt: '' }, ...listed] : listed;
  /* asked first: its messages and logs go to the system's trash, from where they can be restored */
  const confirmDelete = <ConfirmDialog open={deleting !== null} danger
    title={t('desktopNavigation.deleteTitle')} description={t('desktopNavigation.deleteBody')}
    confirmLabel={t('desktopNavigation.delete')} cancelLabel={t('confirm.cancel')}
    onCancel={() => {
      const id = deleting;
      setDeleting(null);
      /* back on the … it was asked from (the menu that was over it is gone) */
      if (id) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-session-more="${CSS.escape(id)}"]`)?.focus());
    }}
    onConfirm={() => {
      const id = deleting;
      setDeleting(null);
      if (id) void change(id, { deleted: true });
    }} />;
  const row = (session: (typeof all)[number]) => {
    const title = session.title || t('desktopNavigation.newChat');
    const pin = () => void change(session.id, { pinned: !session.pinned });
    const archive = () => void change(session.id, { archived: true });
    const restore = () => void change(session.id, { archived: false });
    /* as the chat's own … menu has them, with the same letters: what is done with it, then put away; one archived, put
       back or deleted */
    const items: ContextMenuEntry[] = session.archived ? [
      { id: 'unarchive', label: t('desktopNavigation.unarchive'), shortcut: 'A', onSelect: restore },
      { id: 'rename', label: t('desktopNavigation.rename'), shortcut: 'R', onSelect: () => setRenaming(session.id) },
      { id: 'sep', separator: true },
      { id: 'delete', label: t('desktopNavigation.delete'), shortcut: 'D', danger: true, onSelect: () => setDeleting(session.id) },
    ] : [
      /* each with its letter at its right, which runs it while the menu is open (lib/menu-keys) */
      { id: 'pin', label: t(session.pinned ? 'desktopNavigation.unpin' : 'desktopNavigation.pin'), shortcut: 'P', onSelect: pin },
      { id: 'rename', label: t('desktopNavigation.rename'), shortcut: 'R', onSelect: () => setRenaming(session.id) },
      { id: 'unread', label: t(session.unread ? 'desktopNavigation.markRead' : 'desktopNavigation.markUnread'), shortcut: 'U', onSelect: () => void change(session.id, { unread: !session.unread }) },
      { id: 'fork', label: t('desktopNavigation.fork'), shortcut: 'F', onSelect: () => void change(session.id, { fork: t('desktopNavigation.forkTitle').replace('{title}', title) }) },
      { id: 'sep', separator: true },
      { id: 'archive', label: t('desktopNavigation.archive'), shortcut: 'A', onSelect: archive },
      { id: 'delete', label: t('desktopNavigation.delete'), shortcut: 'D', danger: true, onSelect: () => setDeleting(session.id) },
    ];
    const owner = `session:${session.id}`;
    return <div key={session.id} className={styles.sessionRow} data-renaming={renaming === session.id || undefined} data-archived={session.archived || undefined}
      data-menu-open={menuOwner === owner || undefined}
      aria-current={currentProject && session.id === chats?.current ? 'page' : undefined}
      onContextMenu={canEdit && session.id !== draft ? event => { event.preventDefault(); onMenu({ x: event.clientX, y: event.clientY, items, owner }); } : undefined}>
      {renaming === session.id
        ? <InlineName value={session.title} label={t('desktopNavigation.rename')} onCancel={() => setRenaming(null)}
            onDone={name => { setRenaming(null); void change(session.id, { title: name }); }} />
        : <button type="button" className={styles.session} data-navigation-session={session.id} data-unread={session.unread || undefined}
            aria-current={currentProject && session.id === chats?.current ? 'page' : undefined} onClick={() => onOpen(projectId, session.id === NEW_CHAT ? null : session.id)}>
            <span>{title}</span>{session.pinned && <Pin size={12} aria-hidden className={styles.pinned} />}
          </button>}
      {canEdit && renaming !== session.id && session.id !== draft && <span className={styles.rowActions}>
        {session.archived && <button type="button" className={styles.rowAction} data-session-unarchive={session.id}
          aria-label={t('desktopNavigation.unarchive')} title={t('desktopNavigation.unarchive')}
          onClick={restore}><ArchiveRestore size={14} aria-hidden /></button>}
        <button type="button" className={styles.rowAction} data-session-more={session.id} aria-haspopup="menu" aria-expanded={menuOwner === owner}
          aria-label={t('desktopNavigation.more')} title={t('desktopNavigation.more')}
          onClick={event => onMenu(menuAt(event.currentTarget, items, owner))}><MoreHorizontal size={14} aria-hidden /></button>
      </span>}
    </div>;
  };
  const archivedShown = archivedOpen ?? showsArchived;
  return <>
    {sessions.map(row)}
    {archived.length > 0 && <div className={styles.sessionRow}>
      <button type="button" className={styles.archivedToggle} data-navigation-archived={projectId} aria-expanded={archivedShown}
        onClick={() => setArchivedOpen(!archivedShown)}>
        <span className={styles.archivedTriangle}><Triangle open={archivedShown} /></span>
        <span>{t('desktopNavigation.archived')}</span><small>{archived.length}</small>
      </button>
    </div>}
    {archivedShown && archived.map(row)}
    {confirmDelete}
  </>;
}

export function ProjectNavigator({ projectId, onDismiss, page, onPage, onRename, onSearch, footer }: {
  projectId: string;
  onDismiss(): void;
  page: SidePage | null;
  /** show a page (null: back to the project) */
  onPage(page: SidePage | null): void;
  /** rename a project (the one open through its page, so everything showing it hears of it) */
  onRename(projectId: string, name: string): Promise<Project>;
  /** open the search (a window of its own, over the page) */
  onSearch(): void;
  footer: React.ReactNode;
}) {
  const t = useT();
  const { tabs, self } = useHostTabs();
  const [projects, setProjects] = React.useState<Project[]>([]);
  const [failed, setFailed] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [menu, setMenu] = React.useState<Menu | null>(null);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  /* the projects open in the tree, the same in every tab: coming to a project opens it and folds none of the others
     (lib/sidebar-state) */
  const [expanded, setOpen] = useOpenProjects(projectId);
  const treeId = React.useId();
  const shownAgain = useShownAgain();
  /* the projects read again when the tabs change (one opened or closed elsewhere) and when this page is shown again:
     every page's list is the same, so going from one to another never changes it */
  const tabProjects = tabs.map(tab => tab.projectId).join('\n');
  const load = React.useCallback(() => api.projects().then(rows => rows.filter(project => !project.offSidebar && !project.missing)), []);
  React.useEffect(() => {
    let live = true;
    void load().then(rows => { if (live) { setFailed(false); setProjects(rows); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [load, tabProjects, shownAgain]);
  /* the tree scrolled as the other pages' are (SCROLL_KEY): told by the one in front, taken up by the others */
  const tree = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = tree.current;
    if (!el) return undefined;
    const take = () => {
      try {
        const at = Number(localStorage.getItem(SCROLL_KEY));
        if (Number.isFinite(at) && Math.abs(el.scrollTop - at) >= 1) el.scrollTop = at;
      } catch { /* this page's own, then */ }
    };
    take();
    let frame = 0;
    const tell = () => {
      if (document.visibilityState !== 'visible') return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { try { localStorage.setItem(SCROLL_KEY, String(Math.round(el.scrollTop))); } catch { /* this page's own */ } });
    };
    const told = (event: StorageEvent) => { if (event.key === SCROLL_KEY) take(); };
    const shown = () => { if (document.visibilityState === 'visible') take(); };
    el.addEventListener('scroll', tell, { passive: true });
    window.addEventListener('storage', told);
    document.addEventListener('visibilitychange', shown);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('scroll', tell);
      window.removeEventListener('storage', told);
      document.removeEventListener('visibilitychange', shown);
    };
  }, []);
  React.useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(timer);
  }, [error]);
  const leave = () => onPage(null);
  const toggle = (id: string) => setOpen(id, !expanded.has(id));
  const openChat: OpenChat = async (project, session) => {
    try {
      const opened = await studioHost?.conversations?.open(project, session);
      if (opened === false) setError(t('desktopNavigation.openChatFailed'));
      else leave();
    } catch {
      setError(t('desktopNavigation.openChatFailed'));
    }
  };

  const newProject = async () => {
    setCreating(true);
    try {
      const project = await api.newProject(t('project.untitled'), readLastSubtitleStyle() ?? undefined);
      leave();
      openProject(project.id);
    } catch {
      setError(t('projects.localProjectFailed'));
    } finally {
      setCreating(false);
    }
  };
  const rename = async (id: string, name: string) => {
    try {
      const project = await onRename(id, name);
      setProjects(list => list.map(item => (item.id === id ? project : item)));
    } catch {
      setError(t('desktopNavigation.renameFailed'));
    }
  };
  /* off this list (the sidebar's only: the projects list keeps it), its tab closed; the project shown here too: its page
     goes once it is off (the next tab, or the projects, in its place) */
  const unlist = async (id: string, tab?: HostTab) => {
    const here = tab !== undefined && tab.id === self;
    try {
      if (tab && !here) studioHost?.tabs?.close(tab.id);
      await api.offSidebar(id);
      setProjects(list => list.filter(item => item.id !== id));
      if (here) { onDismiss(); studioHost?.tabs?.close(tab.id); }
    } catch {
      setError(t('projects.removeFromListFailed'));
    }
  };

  // Open projects retain their native tab order, followed by the rest of the project library.
  const projectsById = new Map(projects.map(project => [project.id, project]));
  const rows: { id: string; name: string; path?: string; tab?: HostTab }[] = tabs.map(tab => {
    const project = projectsById.get(tab.projectId);
    return { id: tab.projectId, name: project?.name || tab.title || t('project.untitled'), path: project?.path, tab };
  });
  const openIds = new Set(rows.map(row => row.id));
  for (const project of projects) {
    if (!openIds.has(project.id)) rows.push({ id: project.id, name: project.name || t('project.untitled'), path: project.path });
  }
  const locations = new Map<string, string[][]>();
  for (const row of rows) {
    const parts = (row.path || row.id).split(/[\\/]/);
    const group = locations.get(row.name);
    if (group) group.push(parts);
    else locations.set(row.name, [parts]);
  }
  const place = (id: SidePage, icon: React.ReactNode, label: string) => (
    <button type="button" className={styles.place} data-navigation-page={id} aria-current={page === id ? 'page' : undefined}
      onClick={() => onPage(page === id ? null : id)}>{icon}{label}
    </button>
  );
  return <section className={styles.panel} data-project-navigator aria-label={t('launcher.projects')}>
    <button type="button" className={styles.search} data-navigation-search aria-haspopup="dialog" aria-keyshortcuts="Meta+K" onClick={onSearch}>
      <Search size={15} aria-hidden /><span>{t('desktopNavigation.search')}</span><kbd>{SEARCH_KEY}</kbd>
    </button>
    <nav className={styles.places} aria-label={t('desktopNavigation.pages')}>
      {place('projects', <Folders size={16} aria-hidden />, t('projects.sideProjects'))}
      {place('community', <Community size={16} aria-hidden />, t('assetDrawer.pluginsWindow'))}
      {place('library', <LibraryBig size={16} aria-hidden />, t('desktopNavigation.library'))}
    </nav>
    <div className={styles.heading}>
      <h2>{t('desktopNavigation.myProjects')}</h2>
      <button type="button" className={styles.headingAction} data-navigation-new-project disabled={creating}
        aria-label={t('projects.newProject')} title={t('projects.newProject')} onClick={newProject}><Plus size={15} aria-hidden /></button>
    </div>
    <div ref={tree} className={styles.tree}>
      {failed && <p className={styles.notice} role="status">{t('projects.loadFailed')}</p>}
      {rows.map(({ id, name, path, tab }) => {
        const peers = locations.get(name)!;
        let location: string | undefined;
        if (peers.length > 1) {
          const fullPath = path || id;
          const parts = fullPath.split(/[\\/]/);
          const firstDifference = parts.findIndex((part, index) => peers.some(peer => peer[index] !== part));
          location = firstDifference < 0 ? fullPath : parts.slice(firstDifference).join('/');
        }
        const accessibleName = location ? `${name} (${location})` : name;
        const isExpanded = expanded.has(id);
        const current = id === projectId;
        const childrenId = `${treeId}-${encodeURIComponent(id)}`;
        const FolderIcon = isExpanded ? FolderOpen : Folder;
        const items: ContextMenuEntry[] = [
          { id: 'rename', label: t('desktopNavigation.rename'), shortcut: 'R', onSelect: () => setRenaming(id) },
          { id: 'reveal', label: t('exportTray.reveal'), shortcut: 'O', onSelect: () => { void api.revealProject(id).catch(() => {}); } },
          ...(tab ? [{ id: 'close', label: t('desktopNavigation.closeTab'), shortcut: 'W', onSelect: () => { if (tab.id === self) onDismiss(); studioHost?.tabs?.close(tab.id); } }] : []),
          { id: 'sep', separator: true },
          { id: 'unlist', label: t('desktopNavigation.removeFromList'), shortcut: 'D', danger: true, onSelect: () => void unlist(id, tab) },
        ];
        return <div key={id}>
          <div className={styles.projectRow} data-project-tab={tab?.id} data-with-location={location ? true : undefined}
            data-expanded={isExpanded || undefined} data-renaming={renaming === id || undefined} data-menu-open={menu?.owner === `project:${id}` || undefined}
            onContextMenu={event => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, items, owner: `project:${id}` }); }}>
            <button type="button" className={styles.disclosure} aria-expanded={isExpanded} aria-controls={isExpanded ? childrenId : undefined} data-navigation-disclosure={id}
              aria-label={t(isExpanded ? 'projectBrowser.collapse' : 'projectBrowser.expand').replace('{name}', accessibleName)}
              onClick={() => toggle(id)}>
              <FolderIcon size={16} aria-hidden className={styles.folder} /><span className={styles.triangle}><Triangle open={isExpanded} /></span>
            </button>
            {renaming === id
              ? <InlineName value={name} label={t('desktopNavigation.rename')} onCancel={() => setRenaming(null)}
                  onDone={next => { setRenaming(null); void rename(id, next); }} />
              /* a project's line folds and unfolds its conversations; a conversation, or New chat at its right, opens it */
              : <button type="button" className={styles.projectName} data-navigation-project={id} aria-expanded={isExpanded}
                  aria-controls={isExpanded ? childrenId : undefined} title={path || name} onClick={() => toggle(id)}>
                  <span className={styles.projectLabel}><span>{name}</span>{location && <small>{location}</small>}</span>
                </button>}
            {renaming !== id && <span className={styles.rowActions}>
              <button type="button" className={styles.rowAction} data-project-more={id} aria-haspopup="menu" aria-expanded={menu?.owner === `project:${id}`}
                aria-label={t('desktopNavigation.more')} title={t('desktopNavigation.more')}
                onClick={event => setMenu(menuAt(event.currentTarget, items, `project:${id}`))}><MoreHorizontal size={14} aria-hidden /></button>
              <button type="button" className={styles.rowAction} data-project-new-chat={id} aria-label={t('desktopNavigation.newChat')} title={t('desktopNavigation.newChat')}
                onClick={() => openChat(id, null)}><Plus size={15} aria-hidden /></button>
            </span>}
          </div>
          {isExpanded && <div id={childrenId}>
            <ProjectConversations projectId={id} currentProject={current && !page} shownAgain={shownAgain}
              onOpen={openChat} onMenu={setMenu} menuOwner={menu?.owner} onError={setError} />
          </div>}
        </div>;
      })}
    </div>
    {error && <p role="status" className={styles.notice}>{error}</p>}
    <UpdateNotice />
    <footer data-navigation-footer className={styles.footer}>{footer}</footer>
    {menu && <ContextMenu x={menu.x} y={menu.y} align="end" items={menu.items} onClose={() => setMenu(null)} />}
  </section>;
}
