/**
 * The desktop sidebar: a search at its top; its pages (the projects, the Community, the library), each shown right of
 * it in place of the chat and the editor (shell/top-bar); pinned conversations, then the person's projects and their
 * other conversations; the account at its foot.
 *
 * A project's row shows its folder (open while its conversations show); a click on it folds or unfolds them, and
 * pointed at, the folder gives way to the triangle, and More (rename, show its folder, take it off this list: the
 * sidebar's only, the projects list keeps it, and opening it again brings it back here) and New
 * chat come at its right. A conversation's row is its name, lit while it is the one shown (its project is not); pointed
 * at, More (pin, rename, archive, delete) comes at its right, in place of its light: an agent working in it (breathing),
 * waiting on the person's answer (a question, a permission), or answered since it was read. Those archived are not
 * here: the project's More opens its Archived page (ArchivedChats), where each is opened, put back or deleted. A new
 * conversation is listed once a message is sent in it;
 * until then it is a New chat row while it is shown, and a project with none listed has a New chat row of its own, the
 * way into it. Going to a conversation leaves the page shown.
 */
import * as React from 'react';
import { ChevronDown, Folder, FolderOpen, Folders, LibraryBig, MoreHorizontal, Plus, Search } from 'lucide-react';
import { api, type Project } from '@/api';
import { useT } from '@/i18n';
import { studioHost, type HostConversationEdit, type HostConversationList, type HostTab } from '@/lib/host';
import { openProject } from '@/lib/navigate';
import { onProjectRenamed } from '@/lib/projects-page';
import { renameProjectError } from '@/lib/rename-error';
import { useCollapsedSidebarSections, useOpenProjects } from '@/lib/sidebar-state';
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
/** `chats`: a project's archived conversations (ArchivedChats), from its More */
export type SidePage = 'projects' | 'community' | 'library' | 'profile' | 'studio' | 'chats';
/* `owner`: the line it is of (kept lit, its … pressed, while it is open) */
type Menu = { x: number; y: number; items: ContextMenuEntry[]; owner?: string };
/** the search's key, as the system writes it */
export const SEARCH_KEY = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform) ? '⌘K' : 'Ctrl K';
/** the New chat row of a project with no conversation listed: a new one there */
const NEW_CHAT = 'new-chat';
/** where the tree is scrolled, the same in every tab's page (each draws its own sidebar): going to another project never
    moves the list under the pointer */
const SCROLL_KEY = 'openfilm.sidebar.scroll';
/** the projects as the list last read them, shown at once as the app opens, until Studio says them again: only the open
    tabs' projects were there at first, the others a few seconds later, as Studio started (2026-11-30, a report) */
const LIST_KEY = 'openfilm.sidebar.projects';
const keptProjects = (): Project[] => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(LIST_KEY) ?? 'null');
    return Array.isArray(kept) ? kept.filter((p): p is Project => typeof p?.id === 'string' && typeof p?.name === 'string') : [];
  } catch { return []; }
};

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

function SectionDisclosure({ label, expanded, controls, onToggle }: {
  label: string; expanded: boolean; controls: string; onToggle: () => void;
}) {
  return <button type="button" className={styles.headingToggle} aria-expanded={expanded} aria-controls={controls} onClick={onToggle}>
    <span>{label}</span><ChevronDown size={13} aria-hidden />
  </button>;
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

type Session = HostConversationList['sessions'][number];
type SessionChange = (projectId: string, sessionId: string, edit: HostConversationEdit) => Promise<boolean>;
type PinnedConversation = { projectId: string; sessionId: string };
const PIN_DRAG_TYPE = 'application/x-openfilm-pinned-conversation';
const emptyConversations = () => null;
const noConversationSubscription = () => () => {};

function useConversationLists(projectKeys: string, shownAgain: number) {
  const bridge = studioHost?.conversations;
  const current = React.useSyncExternalStore(bridge?.subscribe ?? noConversationSubscription, bridge?.get ?? emptyConversations);
  const [lists, setLists] = React.useState(() => new Map<string, HostConversationList | null>());
  const requests = React.useRef(new Map<string, symbol>());
  const read = React.useCallback((ids: string[]) => {
    if (!bridge || !ids.length) return;
    const request = Symbol();
    for (const id of ids) requests.current.set(id, request);
    const apply = (results: Record<string, HostConversationList>) => {
      if (!ids.some(id => requests.current.get(id) === request)) return;
      setLists(previous => {
        const next = new Map(previous);
        for (const id of ids) {
          if (requests.current.get(id) === request) next.set(id, Object.hasOwn(results, id) ? results[id] : null);
        }
        return next;
      });
    };
    const pending = ids.length > 1 && bridge.listMany
      ? bridge.listMany(ids)
      : Promise.allSettled(ids.map(async id => [id, await bridge.list(id)] as const))
          .then(results => Object.fromEntries(results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])));
    void pending.then(apply, () => apply({}));
  }, [bridge]);

  React.useEffect(() => {
    const ids = projectKeys ? projectKeys.split('\n') : [];
    const known = new Set(ids);
    const pending = requests.current;
    const stop = bridge?.onChanged?.(id => { if (known.has(id)) read([id]); });
    read(ids);
    return () => { stop?.(); pending.clear(); };
  }, [bridge, projectKeys, read, shownAgain]);

  return {
    list: (id: string) => current?.projectId === id ? current : lists.get(id),
    refresh: (id: string) => { if (bridge?.get()?.projectId !== id) read([id]); },
  };
}

function ConversationRow({ projectId, session, active, draft = false, onOpen, onMenu, menuOwner, onChange, onDragStart, onDragEnd }: {
  projectId: string;
  session: Session;
  active: boolean;
  draft?: boolean;
  onOpen: OpenChat;
  onMenu: (menu: Menu) => void;
  menuOwner?: string;
  onChange: SessionChange;
  onDragStart?: (event: React.DragEvent<HTMLButtonElement>, pin: PinnedConversation) => void;
  onDragEnd?: () => void;
}) {
  const t = useT();
  const [renaming, setRenaming] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const more = React.useRef<HTMLButtonElement>(null);
  const canEdit = !draft && Boolean(studioHost?.conversations?.edit);
  const change = (edit: HostConversationEdit) => void onChange(projectId, session.id, edit);
  const title = session.title || t('desktopNavigation.newChat');
  const items: ContextMenuEntry[] = [
    { id: 'pin', label: t(session.pinned ? 'desktopNavigation.unpin' : 'desktopNavigation.pin'), shortcut: 'P', onSelect: () => change({ pinned: !session.pinned }) },
    { id: 'rename', label: t('desktopNavigation.rename'), shortcut: 'R', onSelect: () => setRenaming(true) },
    { id: 'unread', label: t(session.unread ? 'desktopNavigation.markRead' : 'desktopNavigation.markUnread'), shortcut: 'U', onSelect: () => change({ unread: !session.unread }) },
    { id: 'fork', label: t('desktopNavigation.fork'), shortcut: 'F', onSelect: () => change({ fork: t('desktopNavigation.forkTitle').replace('{title}', title) }) },
    { id: 'sep', separator: true },
    { id: 'archive', label: t('desktopNavigation.archive'), shortcut: 'A', onSelect: () => change({ archived: true }) },
    { id: 'delete', label: t('desktopNavigation.delete'), shortcut: 'D', danger: true, onSelect: () => setDeleting(true) },
  ];
  const owner = `session:${projectId}:${session.id}`;
  const light = session.state ?? (session.unread ? 'done' : null);
  const draggable = canEdit && Boolean(onDragStart);
  return <div className={styles.sessionRow} data-renaming={renaming || undefined}
    data-menu-open={menuOwner === owner || undefined} aria-current={active ? 'page' : undefined}
    onContextMenu={canEdit ? event => { event.preventDefault(); onMenu({ x: event.clientX, y: event.clientY, items, owner }); } : undefined}>
    {renaming
      ? <InlineName value={session.title} label={t('desktopNavigation.rename')} onCancel={() => setRenaming(false)}
          onDone={name => { setRenaming(false); change({ title: name }); }} />
      : <button type="button" className={styles.session} data-navigation-session={session.id} data-unread={session.unread || undefined}
          aria-current={active ? 'page' : undefined} onClick={() => onOpen(projectId, session.id === NEW_CHAT ? null : session.id)}
          draggable={draggable} onDragStart={draggable && onDragStart ? event => onDragStart(event, { projectId, sessionId: session.id }) : undefined}
          onDragEnd={onDragEnd}>
          <span>{title}</span>
        </button>}
    {light && !renaming && <span className={styles.light} data-light={light} role="img"
      aria-label={t(light === 'running' ? 'desktopNavigation.stateRunning' : light === 'waiting' ? 'desktopNavigation.stateWaiting' : 'desktopNavigation.stateDone')} />}
    {canEdit && !renaming && <span className={styles.rowActions}>
      <button ref={more} type="button" className={styles.rowAction} data-session-more={session.id} aria-haspopup="menu" aria-expanded={menuOwner === owner}
        aria-label={t('desktopNavigation.more')} title={t('desktopNavigation.more')}
        onClick={event => onMenu(menuAt(event.currentTarget, items, owner))}><MoreHorizontal size={14} aria-hidden /></button>
    </span>}
    {deleting && <ConfirmDialog open danger
      title={t('desktopNavigation.deleteTitle')} description={t('desktopNavigation.deleteBody')}
      confirmLabel={t('desktopNavigation.delete')} cancelLabel={t('confirm.cancel')}
      onCancel={() => { setDeleting(false); requestAnimationFrame(() => more.current?.focus()); }}
      onConfirm={() => { setDeleting(false); change({ deleted: true }); }} />}
  </div>;
}

export function ProjectNavigator({ projectId, onDismiss, page, onPage, onArchived, onRename, onSearch, footer }: {
  projectId: string;
  onDismiss(): void;
  page: SidePage | null;
  /** show a page (null: back to the project) */
  onPage(page: SidePage | null): void;
  /** show a project's archived conversations (its More's Archived) */
  onArchived(projectId: string): void;
  /** rename a project (the one open through its page, so everything showing it hears of it) */
  onRename(projectId: string, name: string): Promise<Project>;
  /** open the search (a window of its own, over the page) */
  onSearch(): void;
  footer: React.ReactNode;
}) {
  const t = useT();
  const { tabs, self } = useHostTabs();
  const [projects, setProjects] = React.useState<Project[]>(keptProjects);
  const [failed, setFailed] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [menu, setMenu] = React.useState<Menu | null>(null);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [dragging, setDragging] = React.useState<PinnedConversation | null>(null);
  const [dropOver, setDropOver] = React.useState<string | null>(null);
  /* the projects open in the tree, the same in every tab: coming to a project opens it and folds none of the others
     (lib/sidebar-state) */
  const [expanded, setOpen] = useOpenProjects(projectId);
  const [collapsedSections, setSectionCollapsed] = useCollapsedSidebarSections();
  const pinnedOpen = !collapsedSections.includes('pinned');
  const projectsOpen = !collapsedSections.includes('projects');
  const treeId = React.useId();
  const pinnedHeadingId = React.useId();
  const pinnedListId = React.useId();
  const projectListId = React.useId();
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
  /* renamed here or anywhere else on this page (the projects, the open project's title) */
  React.useEffect(() => onProjectRenamed(project => setProjects(list => list.map(item => (item.id === project.id ? project : item)))), []);
  /* kept as it is now (read, renamed, taken off), for the next time the app opens */
  React.useEffect(() => { try { localStorage.setItem(LIST_KEY, JSON.stringify(projects)); } catch { /* shown when read, then */ } }, [projects]);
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
    /* a longer one (why a rename was refused, and what to do) stays long enough to be read */
    const timer = setTimeout(() => setError(null), Math.max(4000, error.length * 70));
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
      const project = await api.newProject(t('project.untitled'));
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
      await onRename(id, name);
    } catch (e) {
      /* why, as every other place that renames a project says it (an agent or an export at work, Windows holding the folder) */
      setError(renameProjectError(e, name, t));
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
  const chats = useConversationLists(rows.map(row => row.id).sort().join('\n'), shownAgain);
  const change: SessionChange = async (id, sessionId, edit) => {
    try {
      const ok = await studioHost?.conversations?.edit?.(id, sessionId, edit);
      if (ok === false) setError(t(edit.deleted ? 'desktopNavigation.deleteRunning' : edit.archived ? 'desktopNavigation.archiveRunning' : 'desktopNavigation.editFailed'));
      return ok === true;
    } catch {
      setError(t(edit.deleted ? 'desktopNavigation.deleteFailed' : 'desktopNavigation.editFailed'));
      return false;
    } finally {
      chats.refresh(id);
    }
  };
  const startDrag = (event: React.DragEvent<HTMLButtonElement>, pin: PinnedConversation) => {
    event.dataTransfer.setData(PIN_DRAG_TYPE, pin.sessionId);
    event.dataTransfer.effectAllowed = 'move';
    setDragging(pin);
  };
  const endDrag = () => {
    setDragging(null);
    setDropOver(null);
  };
  const conversationRow = (id: string, session: Session, draft = false) =>
    <ConversationRow key={`${id}:${session.id}`} projectId={id} session={session} draft={draft}
      active={id === projectId && !page && session.id === chats.list(id)?.current}
      onOpen={openChat} onMenu={setMenu} menuOwner={menu?.owner} onChange={change}
      onDragStart={session.pinned ? startDrag : undefined} onDragEnd={session.pinned ? endDrag : undefined} />;
  const pinned = rows.flatMap(({ id }) => (chats.list(id)?.sessions ?? [])
    .filter(session => session.pinned && !session.archived).map(session => ({ id, session })))
    .sort((a, b) => (b.session.updatedAt ?? '').localeCompare(a.session.updatedAt ?? ''));

  const locations = new Map<string, string[][]>();
  for (const row of rows) {
    const parts = (row.path || row.id).split(/[\\/]/);
    const group = locations.get(row.name);
    if (group) group.push(parts);
    else locations.set(row.name, [parts]);
  }
  const place = (id: SidePage, icon: React.ReactNode, label: string) => (
    <button type="button" className={styles.place} data-navigation-page={id} aria-current={page === id ? 'page' : undefined}
      /* a place shows itself: clicked again it stays (the Community from its first page), never back to where one was */
      onClick={() => onPage(id)}>{icon}{label}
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
    <div ref={tree} className={styles.tree}>
      {pinned.length > 0 && <section className={styles.pinnedSection} data-navigation-pinned aria-labelledby={pinnedHeadingId}>
        <div className={styles.heading}>
          <h2 id={pinnedHeadingId}><SectionDisclosure label={t('desktopNavigation.pinned')} expanded={pinnedOpen} controls={pinnedListId}
            onToggle={() => setSectionCollapsed('pinned', pinnedOpen)} /></h2>
        </div>
        <div id={pinnedListId} hidden={!pinnedOpen}>{pinned.map(({ id, session }) => conversationRow(id, session))}</div>
      </section>}
      <div className={styles.heading} onDragOver={event => {
        if (!projectsOpen && dragging && event.dataTransfer.types.includes(PIN_DRAG_TYPE)) setSectionCollapsed('projects', false);
      }}>
        <h2><SectionDisclosure label={t('desktopNavigation.myProjects')} expanded={projectsOpen} controls={projectListId}
          onToggle={() => setSectionCollapsed('projects', projectsOpen)} /></h2>
        <button type="button" className={styles.headingAction} data-navigation-new-project disabled={creating}
          aria-label={t('projects.newProject')} title={t('projects.newProject')} onClick={newProject}><Plus size={15} aria-hidden /></button>
      </div>
      <div id={projectListId} hidden={!projectsOpen}>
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
          const list = chats.list(id);
          const all = list?.sessions ?? [];
          const listed = all.filter(session => !session.archived && !session.pinned);
          /* A draft is listed while it is shown. A project without any conversations has its own entry for starting one. */
          const draft = current && !page && list?.current && !all.some(session => session.id === list.current) ? list.current
            : list && !all.some(session => !session.archived) ? NEW_CHAT : null;
          const childrenId = `${treeId}-${encodeURIComponent(id)}`;
          const FolderIcon = isExpanded ? FolderOpen : Folder;
          const items: ContextMenuEntry[] = [
            { id: 'rename', label: t('desktopNavigation.rename'), shortcut: 'R', onSelect: () => setRenaming(id) },
            { id: 'reveal', label: t('exportTray.reveal'), shortcut: 'O', onSelect: () => { void api.revealProject(id).catch(() => {}); } },
            { id: 'archived', label: t('desktopNavigation.archivedChats'), shortcut: 'A', onSelect: () => onArchived(id) },
            ...(tab ? [{ id: 'close', label: t('desktopNavigation.closeTab'), shortcut: 'W', onSelect: () => { if (tab.id === self) onDismiss(); studioHost?.tabs?.close(tab.id); } }] : []),
            { id: 'sep', separator: true },
            { id: 'unlist', label: t('desktopNavigation.removeFromList'), shortcut: 'D', danger: true, onSelect: () => void unlist(id, tab) },
          ];
          return <div key={id} data-navigation-project-group={id}
            onDragOver={event => {
              if (dragging?.projectId !== id || !event.dataTransfer.types.includes(PIN_DRAG_TYPE)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              setDropOver(id);
            }}
            onDragLeave={event => {
              if (dropOver === id && !event.currentTarget.contains(event.relatedTarget as Node | null)) setDropOver(null);
            }}
            onDrop={event => {
              if (dragging?.projectId !== id || event.dataTransfer.getData(PIN_DRAG_TYPE) !== dragging.sessionId) return;
              event.preventDefault();
              endDrag();
              void change(id, dragging.sessionId, { pinned: false }).then(ok => { if (ok) setOpen(id, true); });
            }}>
            <div className={styles.projectRow} data-project-tab={tab?.id}
              data-drop-target={dragging?.projectId === id || undefined} data-drop-over={dropOver === id || undefined}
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
                    <span className={styles.projectLabel}><span>{name}</span></span>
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
              {list === null && <p role="status" className={styles.notice}>{t('desktopNavigation.loadChatsFailed')}</p>}
              {draft && conversationRow(id, { id: draft, title: '' }, true)}
              {listed.map(session => conversationRow(id, session))}
            </div>}
          </div>;
        })}
      </div>
    </div>
    {error && <p role="status" className={styles.notice}>{error}</p>}
    <UpdateNotice />
    <footer data-navigation-footer className={styles.footer}>{footer}</footer>
    {menu && <ContextMenu x={menu.x} y={menu.y} align="end" items={menu.items} onClose={() => setMenu(null)} />}
  </section>;
}
