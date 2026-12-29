/**
 * The desktop sidebar. Create, Projects and the Library open to its right (shell/top-bar). The search is
 * ⌘K's alone (River, 2026-12-16, "cut the search button, keep the shortcut"). Assets unfolds under
 * its row into Files, Subjects and Materials (LibraryNavigation), and
 * moves what is below down: under the places, which stay, the sidebar scrolls as one.
 * Below them are projects, a share on its way (PublishingNotice),
 * a remix's download minimized (RemixingNotice), a disk short
 * of room (StorageNotice) and the app's update
 * above the account at its foot.
 *
 * The list is the person's projects in both modes, and its heading says so: called Chats, every project begun in Studio
 * looked in Chat like a conversation one never had. The heading folds it. Its plus button opens the project creation choices.
 * Chat shows one cover per project and resumes its conversation. History lives inside the project.
 * Studio also shows pinned conversations and a tree under each project. A folder is
 * open when selected or showing its conversations.
 * A click on it folds or unfolds its conversations, listed under it in line with its
 * name, a gap between one project and the next, and pointed at, More (rename, show its folder, take it off this list: the
 * sidebar's only, the projects list keeps it, and opening it again brings it back here) and New
 * chat come at its right. Projects and conversations are dragged into the order the person wants (lib/sidebar-state
 * keeps it; what was never dragged comes first, the newest on top, whatever tabs are open): a project among the projects, a conversation within
 * its project or among the pinned, onto Pinned to pin it, a pinned one back onto its project to unpin it there.
 * A conversation's row is its name, lit while it is the one shown (its project is not); pointed
 * at, More (pin, rename, archive, delete) comes at its right, in place of its light: an agent working in it (breathing),
 * waiting on the person's answer (a question, a permission), or answered since it was read. Those archived are not
 * here: the project's More opens its Archived page (ArchivedChats), where each is opened, put back or deleted. A new
 * conversation is listed once something is written in it. A project with no conversations under it opens directly.
 */
import * as React from 'react';
import { Archive, ChevronDown, FolderClosed, FolderOpen, Folders, SquarePen, MoreHorizontal, Pencil, Plus, X } from 'lucide-react';
import { api, type Project } from '@/api';
import { useT } from '@/i18n';
import { useAppMode } from '@/lib/app-mode';
import { studioHost, type HostConversationEdit, type HostConversationList, type HostTab } from '@/lib/host';
import { leaveLibraryPicker, OWN_SKILLS, showLibrarySpot, useLibrarySpot } from '@/lib/library-kinds';
import { openProject } from '@/lib/navigate';
import { onProjectCoverChange, onProjectRenamed, opensOnClick, posterUrl } from '@/lib/projects-page';
import { warmCommunityMedia } from '@/lib/project-sources';
import { renameProjectError } from '@/lib/rename-error';
import { inOrder, keepChats, keptChats, moveInList, recentSession, sidebarProjects, useCollapsedSidebarSections, useOpenProjects, useSharedScroll, useSidebarOrder } from '@/lib/sidebar-state';
import { AppModeSwitch } from './AppModeSwitch';
import { ConfirmDialog } from './ConfirmDialog';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { InlineName } from './InlineName';
import { LibraryHub, LibraryList } from './LibraryNavigation';
import { KindMark } from './library-page/kind-mark';
import { useHostTabs } from './ProjectCard';
import { ProjectPoster } from './ProjectPoster';
import { PublishingNotice } from './PublishingNotice';
import { StartList } from './first/StartList';
import { RemixingNotice } from './RemixingNotice';
import { StorageNotice } from './StorageNotice';
import { Tooltip } from './Tooltip';
import { Unfold } from './Unfold';
import { UpdateNotice } from './UpdateNotice';
import styles from './DesktopNavigation.module.css';

type OpenChat = (project: string, session: string) => void;
/** A page the sidebar shows right of it, in place of the chat and the editor. */
/** `profile`: the person's own Community profile (from the account menu); `studio`: their creator studio (its dashboard,
    works, comments, followers); none of the sidebar's places lit for either */
/** `chats`: a project's archived conversations (ArchivedChats), from its More; `home`: start a film or return to a project (ChatHome) */
export type SidePage = 'home' | 'projects' | 'community' | 'library' | 'store' | 'profile' | 'studio' | 'chats';
/* `owner`: the line it is of (kept lit, its … pressed, while it is open) */
type Menu = { x: number; y: number; items: ContextMenuEntry[]; owner?: string; initialIndex?: number };
const TOOLS = ['skill', 'plugin', 'connector'] as const;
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

function SectionDisclosure({ label, expanded, controls, onToggle }: {
  label: string; expanded: boolean; controls: string; onToggle: () => void;
}) {
  return <button type="button" className={styles.headingToggle} aria-expanded={expanded} aria-controls={controls} onClick={onToggle}>
    <span>{label}</span><ChevronDown size={13} aria-hidden />
  </button>;
}

/* Keep the decoded cover in its slot across mode switches. A Studio-only sidebar never requests posters. */
const ProjectIcon = React.memo(function ProjectIcon({ id, poster, chat, open }: {
  id: string; poster?: string; chat: boolean; open: boolean;
}) {
  const [cover, setCover] = React.useState(() => chat ? { id, poster } : null);
  if (chat && (cover?.id !== id || cover.poster !== poster)) setCover({ id, poster });
  const FolderIcon = open ? FolderOpen : FolderClosed;
  return <span className={styles.projectIcon} data-chat={chat || undefined} aria-hidden>
    <span className={styles.cover} data-project-cover={chat ? id : undefined}>
      {cover && <ProjectPoster project={cover} plain paused={!chat} />}
    </span>
    <span className={styles.folder}>
      <FolderIcon size={16} strokeWidth={1.6} data-navigation-disclosure={chat ? undefined : id} />
    </span>
  </span>;
});

/* under the …: 6 px below the button, a hair below its line, its right edge on the button's */
const menuAt = (button: HTMLElement, items: ContextMenuEntry[], owner: string): Menu => {
  const box = button.getBoundingClientRect();
  return { x: box.right, y: box.bottom + 6, items, owner };
};

type Session = HostConversationList['sessions'][number];
type SessionChange = (projectId: string, sessionId: string, edit: HostConversationEdit) => Promise<boolean>;
type Edge = 'before' | 'after';
/** what is being dragged: a project, or a conversation (pinned or not) */
type Drag = { kind: 'project'; id: string } | { kind: 'chat'; projectId: string; sessionId: string; pinned: boolean };
/** where it would land: in `zone` (`projects`, `pinned`, or `chats:` and a project), before or after `key` (null: its top) */
type Drop = { zone: string; key: string | null; edge: Edge };
type DropIndicator = Drop | { zone: 'timeline'; key: string; edge?: never };
const DRAG_TYPE = 'application/x-openfilm-sidebar';
const TIMELINE_TYPE = 'application/x-openfilm-timeline-copy';
type TimelineSource = { projectId: string; folder: string };
function timelineSource(data: DataTransfer | null): TimelineSource | null {
  if (!data?.types.includes(TIMELINE_TYPE) || data.types.includes('Files')) return null;
  try {
    const source = JSON.parse(data.getData(TIMELINE_TYPE));
    return typeof source?.projectId === 'string' && source.projectId && typeof source.folder === 'string'
      ? { projectId: source.projectId, folder: source.folder } : null;
  } catch { return null; }
}
/** a pinned conversation's place among the pinned: its project's and its own */
const pinKey = (projectId: string, sessionId: string) => `${projectId}\n${sessionId}`;
/** the upper half of `element`: before it; the lower: after */
const edgeOf = (event: React.DragEvent, element: Element): Edge => {
  const box = element.getBoundingClientRect();
  return event.clientY < box.top + box.height / 2 ? 'before' : 'after';
};
/** the conversation's row under the pointer, in `list` */
const rowUnder = (event: React.DragEvent, list: Element): HTMLElement | null => {
  const target = event.target instanceof Element ? event.target : (event.target as Node | null)?.parentElement;
  const row = target?.closest<HTMLElement>('[data-drop-key]');
  return row && list.contains(row) ? row : null;
};
const emptyConversations = () => null;
const noConversationSubscription = () => () => {};
/* each project's conversations as this page last read them: the sidebar is the page in front's alone, drawn again as
   another of the project's timelines comes to the front, and starts from them (then reads them again), never with
   every other project's conversations gone for a moment. A page that has read none yet starts from another's
   (lib/sidebar-state) */
let readLists: Map<string, HostConversationList | null> | null = null;
const lastRead = () => (readLists ??= new Map(Object.entries(keptChats())));

function useConversationLists(projectKeys: string, shownAgain: number, enabled: boolean) {
  const bridge = studioHost?.conversations;
  const live = enabled ? bridge : undefined;
  const current = React.useSyncExternalStore(live?.subscribe ?? noConversationSubscription, live?.get ?? emptyConversations);
  const currentId = current?.projectId;
  const [lists, setLists] = React.useState(() => new Map(lastRead()));
  const requests = React.useRef(new Map<string, symbol>());
  const read = React.useCallback((ids: string[]) => {
    if (!bridge || !ids.length) return;
    const request = Symbol();
    for (const id of ids) requests.current.set(id, request);
    const apply = (results: Record<string, HostConversationList>) => {
      const fresh = ids.filter(id => requests.current.get(id) === request);
      if (!fresh.length) return;
      for (const id of fresh) {
        const list = Object.hasOwn(results, id) ? results[id] : null;
        lastRead().set(id, list);
        if (!list) requests.current.delete(id);
      }
      keepChats(Object.fromEntries(fresh.map(id => [id, lastRead().get(id) ?? null])));
      setLists(previous => {
        const next = new Map(previous);
        for (const id of fresh) next.set(id, lastRead().get(id) ?? null);
        return next;
      });
    };
    const pending = ids.length > 1 && bridge.listMany
      ? bridge.listMany(ids)
      : Promise.allSettled(ids.map(async id => [id, await bridge.list(id)] as const))
          .then(results => Object.fromEntries(results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])));
    void pending.then(apply, () => apply({}));
  }, [bridge]);

  /* this page's own project too: another page starts from what is kept */
  React.useEffect(() => { if (current) keepChats({ [current.projectId]: current }); }, [current]);

  /* A request covers its project until it changes, even across a trip through Chat. In Chat only
     invalidate it. Returning from another tab or changing the project list still checks everything. */
  React.useEffect(() => {
    const known = requests.current;
    return () => known.clear();
  }, [projectKeys, shownAgain]);
  React.useEffect(() => {
    const ids = projectKeys ? projectKeys.split('\n') : [];
    const known = requests.current;
    if (currentId) known.delete(currentId);
    if (enabled) read(ids.filter(id => id !== currentId && (!bridge?.onChanged || !known.has(id))));
    return bridge?.onChanged?.(id => {
      if (id === currentId || !ids.includes(id)) return;
      if (enabled) read([id]);
      else known.delete(id);
    });
  }, [bridge, currentId, enabled, projectKeys, read, shownAgain]);

  return {
    list: (id: string) => current?.projectId === id ? current : lists.get(id),
    refresh: (id: string) => { if (bridge?.get()?.projectId !== id) read([id]); },
  };
}

function ConversationRow({ projectId, session, active, onOpen, onMenu, menuOwner, onChange, dropKey, dropEdge, dragged, onDragStart, onDragEnd }: {
  projectId: string;
  session: Session;
  active: boolean;
  onOpen: OpenChat;
  onMenu: (menu: Menu) => void;
  menuOwner?: string;
  onChange: SessionChange;
  /** its place in the list it is in, for what is dropped on it; `dropEdge`: the line where that would land */
  dropKey?: string;
  dropEdge?: Edge;
  /** it is the one being dragged */
  dragged?: boolean;
  onDragStart?: (event: React.DragEvent<HTMLButtonElement>) => void;
  onDragEnd?: () => void;
}) {
  const t = useT();
  const [renaming, setRenaming] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const more = React.useRef<HTMLButtonElement>(null);
  const canEdit = Boolean(studioHost?.conversations?.edit);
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
  const draggable = !renaming && Boolean(onDragStart);
  return <div className={styles.sessionRow} data-renaming={renaming || undefined}
    data-drop-key={dropKey} data-drop-edge={dropEdge} data-dragging={dragged || undefined}
    data-menu-open={menuOwner === owner || undefined} aria-current={active ? 'page' : undefined}
    onContextMenu={canEdit ? event => { event.preventDefault(); onMenu({ x: event.clientX, y: event.clientY, items, owner }); } : undefined}>
    {renaming
      ? <InlineName className={styles.rename} value={session.title} label={t('desktopNavigation.rename')} onCancel={() => setRenaming(false)}
          onDone={name => { setRenaming(false); change({ title: name }); }} />
      : <button type="button" className={styles.session} data-navigation-session={session.id} data-unread={session.unread || undefined}
          aria-current={active ? 'page' : undefined} onClick={() => onOpen(projectId, session.id)}
          draggable={draggable} onDragStart={draggable ? onDragStart : undefined} onDragEnd={draggable ? onDragEnd : undefined}>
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

export function ProjectNavigator({ projectId, onDismiss, page, onPage, onNewProject, newChatShown = false, onArchived, onRename, footer }: {
  projectId: string;
  onDismiss(): void;
  page: SidePage | null;
  /** show a page (null: back to the project) */
  onPage(page: SidePage | null): void;
  onNewProject(): void;
  /** a new conversation fills the window (lib/side-page `useChatStart`): none of those listed is the one shown */
  newChatShown?: boolean;
  /** show a project's archived conversations (its More's Archived) */
  onArchived(projectId: string): void;
  /** rename a project (the one open through its page, so everything showing it hears of it) */
  onRename(projectId: string, name: string): Promise<Project>;
  footer: React.ReactNode;
}) {
  const t = useT();
  const projectsOnly = useAppMode().mode === 'chat';
  const { tabs, self, offSidebar = [] } = useHostTabs();
  const panel = React.useRef<HTMLElement>(null);
  const [projects, setProjects] = React.useState<Project[]>(keptProjects);
  const [failed, setFailed] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /* the conversation clicked, lit at once while it opens: another project's page not kept is made ready out of sight,
     this one staying in front until it is drawn (apps/desktop main.mjs frameOptions), a second or so */
  const [opening, setOpening] = React.useState<{ project: string; session?: string | null } | null>(null);
  const [menu, setMenu] = React.useState<Menu | null>(null);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [drag, setDrag] = React.useState<Drag | null>(null);
  const [drop, setDrop] = React.useState<DropIndicator | null>(null);
  /* Only a drag that started in this window can ask its editor to copy a timeline. The data is
     readable after the source sets it at dragstart and again on drop, not during dragover. */
  const timeline = React.useRef<TimelineSource | null>(null);
  React.useEffect(() => {
    const start = (event: DragEvent) => { timeline.current = timelineSource(event.dataTransfer); };
    const end = () => {
      timeline.current = null;
      setDrop(now => now?.zone === 'timeline' ? null : now);
    };
    window.addEventListener('dragstart', start);
    window.addEventListener('dragend', end, true);
    return () => {
      window.removeEventListener('dragstart', start);
      window.removeEventListener('dragend', end, true);
    };
  }, []);
  /* what is dragged, known at once (where it may land, what a drop does); `drag` draws it a frame later, once the
     browser has its picture: the row faint, Pinned come to take a conversation. Its end, or another start, makes a late
     one count for nothing */
  const dragging = React.useRef<Drag | null>(null);
  const dragTurn = React.useRef(0);
  /* the order dragged, the same in every tab (lib/sidebar-state) */
  const [order, setOrder] = useSidebarOrder();
  /* the projects open in the tree, the same in every tab: coming to a project opens it and folds none of the others
     (lib/sidebar-state) */
  const [expanded, setOpen] = useOpenProjects(projectsOnly ? '' : projectId);
  // Disclosure belongs to this page. A newly opened project starts with room for its own tree.
  const [assetsOpen, setAssetsOpen] = React.useState(page === 'library');
  React.useLayoutEffect(() => setAssetsOpen(page === 'library'), [page, projectId]);
  const assetsId = React.useId();
  const { kind } = useLibrarySpot('page');
  const inTools = page === 'library' && TOOLS.some(tool => tool === kind);
  const inAssets = page === 'library' && !inTools;
  const toolsButton = React.useRef<HTMLButtonElement>(null);
  const toolsOpen = menu?.owner === 'tools';
  const openTools = (button: HTMLButtonElement, initialIndex = -1) => {
    const items = TOOLS.map(tool => ({
      id: tool, label: t('libraryKinds.' + tool), icon: <KindMark kind={tool} size={16} />,
      checked: inTools && tool === kind,
      onSelect: () => {
        button.focus({ preventScroll: true });
        showLibrarySpot({ kind: tool, at: tool === 'skill' ? OWN_SKILLS : '' }, 'page');
        onPage('library');
      },
    }));
    setMenu({ ...menuAt(button, items, 'tools'), initialIndex });
  };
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
  /* Removing a project in Projects takes it off both lists. The sidebar can also hide a project on its own. */
  React.useEffect(() => {
    let request = 0;
    const load = () => {
      const turn = ++request;
      void api.projects().then(rows => {
        if (turn !== request) return;
        setFailed(false);
        setProjects(rows.filter(project => !project.missing));
      }, () => { if (turn === request) setFailed(true); });
    };
    load();
    const stop = onProjectCoverChange(load);
    return () => { request++; stop(); };
  }, [tabProjects, shownAgain]);
  /* projects deleted or taken off the list, in this page or another (main.mjs closeGoneTabs): off the tree at once, the
     home's too before it is shown in place of the project deleted */
  React.useEffect(() => studioHost?.tabs?.onGone?.(ids => {
    const gone = new Set(ids);
    setProjects(list => (list.some(item => gone.has(item.id)) ? list.filter(item => !gone.has(item.id)) : list));
  }), []);
  /* renamed here or anywhere else on this page (the projects, the open project's title) */
  React.useEffect(() => onProjectRenamed(project => setProjects(list => list.map(item => (item.id === project.id ? project : item)))), []);
  /* Keep only visible rows in the startup cache so a removed project doesn't flash up while loading.
     The desktop also reports tab progress, which needn't rewrite the cache. */
  const hiddenIds = offSidebar.join('\n');
  const visibleProjects = React.useMemo(() => {
    if (!hiddenIds) return projects;
    const hidden = new Set(hiddenIds.split('\n'));
    return projects.filter(project => !hidden.has(project.id));
  }, [projects, hiddenIds]);
  React.useEffect(() => { try { localStorage.setItem(LIST_KEY, JSON.stringify(visibleProjects)); } catch { /* shown when read, then */ } }, [visibleProjects]);
  /* the tree scrolled as the other pages' are (SCROLL_KEY): told by the one in front, taken up by the others */
  const tree = React.useRef<HTMLDivElement>(null);
  useSharedScroll(tree, SCROLL_KEY);
  React.useEffect(() => {
    if (!error) return;
    /* a longer one (why a rename was refused, and what to do) stays long enough to be read */
    const timer = setTimeout(() => setError(null), Math.max(4000, error.length * 70));
    return () => clearTimeout(timer);
  }, [error]);
  const leave = () => onPage(null);
  /* The Library's list open above can leave the projects' heading alone in sight, at the foot of the column
     (.projects): pressed there, it brings the projects up under it, and folds them only where they are seen. True when
     it brought them. */
  const bringProjects = () => {
    const column = tree.current;
    const list = document.getElementById(projectListId);
    if (!column || !list?.offsetHeight) return false;
    const hidden = list.getBoundingClientRect().top - column.getBoundingClientRect().bottom;
    if (hidden < -8) return false;
    list.firstElementChild?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    return true;
  };
  const toggle = (id: string) => setOpen(id, !expanded.has(id));
  /* With no conversation named, the one last at work in there. Passing null explicitly starts a new one. */
  const openChat = async (project: string, session?: string | null) => {
    const asked = { project, session };
    const openFailed = projectsOnly ? 'projects.loadFailed' : 'desktopNavigation.openChatFailed';
    setOpening(asked);
    try {
      const bridge = studioHost?.conversations;
      if (!bridge) { leave(); openProject(project); return; }
      const target = session === undefined
        ? recentSession(await bridge.list(project), tabOf.has(project) || project === projectId)
        : session;
      /* its page comes with this conversation lit, not the one it was left at */
      const list = keptChats()[project];
      if (list) keepChats({ [project]: { ...list, current: target } });
      const opened = await bridge.open(project, target);
      if (opened === false) setError(t(openFailed));
      else leave();
    } catch {
      setError(t(openFailed));
    } finally {
      setOpening(now => (now === asked ? null : now));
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
  /* A newly opened tab can arrive ahead of the new project in the list. Keep it at the top until
     the host supplies its creation time. Opening an existing project only changes its selection. */
  const tabOf = new Map(tabs.map(tab => [tab.projectId, tab]));
  const listedIds = new Set(visibleProjects.map(project => project.id));
  const baseRows: { id: string; name: string; path?: string; tab?: HostTab; createdAt?: number; poster?: string }[] = [
    ...[...tabOf.values()].filter(tab => !listedIds.has(tab.projectId))
      .map(tab => ({ id: tab.projectId, name: tab.title || t('project.untitled'), tab, createdAt: Number.MAX_SAFE_INTEGER })),
    ...visibleProjects.map(project => ({ id: project.id, name: project.name || t('project.untitled'), path: project.path,
      tab: tabOf.get(project.id), createdAt: project.createdAt, poster: posterUrl(project) })),
  ];
  const rows = sidebarProjects(baseRows, order.projects);
  /* Chat only needs the conversation of the project being opened. */
  const chats = useConversationLists(rows.map(row => row.id).sort().join('\n'), shownAgain, !projectsOnly);
  /* a project's conversations under its heading: neither archived nor pinned, in the order dragged */
  const listedOf = (id: string) => inOrder((chats.list(id)?.sessions ?? []).filter(session => !session.archived && !session.pinned),
    session => session.id, order.chats?.[id]);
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
  const pinned = projectsOnly ? [] : inOrder(rows.flatMap(({ id }) => (chats.list(id)?.sessions ?? [])
    .filter(session => session.pinned && !session.archived).map(session => ({ id, session })))
    .sort((a, b) => (b.session.updatedAt ?? '').localeCompare(a.session.updatedAt ?? '')),
  ({ id, session }) => pinKey(id, session.id), order.pinned);

  const startDrag = (event: React.DragEvent<HTMLElement>, next: Drag) => {
    event.dataTransfer.setData(DRAG_TYPE, next.kind === 'project' ? next.id : next.sessionId);
    event.dataTransfer.effectAllowed = 'move';
    dragging.current = next;
    const turn = ++dragTurn.current;
    requestAnimationFrame(() => { if (dragTurn.current === turn) setDrag(next); });
  };
  const endDrag = () => {
    dragging.current = null;
    dragTurn.current += 1;
    setDrag(null);
    setDrop(null);
  };
  const aim = (next: DropIndicator | null) =>
    setDrop(now => (now?.zone === next?.zone && now?.key === next?.key && now?.edge === next?.edge ? now : next));
  /* The sidebar shows the enclosing project, even while the editor shows one of its sub-timelines. */
  const timelineTarget = (targetId: string) => {
    if (targetId === projectId || targetId === renaming) return;
    return {
      'data-timeline-over': (drop?.zone === 'timeline' && drop.key === targetId) || undefined,
      onDragOver(event: React.DragEvent<HTMLElement>) {
        const source = timeline.current;
        if (!source || source.projectId === targetId || !event.dataTransfer.types.includes(TIMELINE_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        aim({ zone: 'timeline', key: targetId });
      },
      onDrop(event: React.DragEvent<HTMLElement>) {
        const source = timeline.current;
        if (!source) return;
        timeline.current = null;
        aim(null);
        const data = timelineSource(event.dataTransfer);
        if (data?.projectId !== source.projectId || data.folder !== source.folder || source.projectId === targetId) return;
        event.preventDefault();
        window.dispatchEvent(new CustomEvent('openfilm:copy-timeline-to', { detail: { ...source, targetId } }));
      },
    };
  };
  /* among the pinned: any conversation (one not pinned is pinned there) */
  const pinnedTarget = (event: React.DragEvent<HTMLElement>): Drop | null => {
    if (dragging.current?.kind !== 'chat') return null;
    const row = rowUnder(event, event.currentTarget);
    return { zone: 'pinned', key: row?.dataset.dropKey ?? null, edge: row ? edgeOf(event, row) : 'before' };
  };
  /* a project among the projects; a conversation only in its own project (a pinned one is unpinned there) */
  const projectTarget = (event: React.DragEvent<HTMLElement>, id: string): Drop | null => {
    const from = dragging.current;
    if (from?.kind === 'project') return { zone: 'projects', key: id, edge: edgeOf(event, event.currentTarget) };
    if (from?.kind !== 'chat' || from.projectId !== id) return null;
    const row = rowUnder(event, event.currentTarget);
    return { zone: `chats:${id}`, key: row?.dataset.dropKey ?? null, edge: row ? edgeOf(event, row) : 'before' };
  };
  const dragOver = (event: React.DragEvent<HTMLElement>, target: Drop | null) => {
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    aim(target);
  };
  const land = (event: React.DragEvent<HTMLElement>, target: Drop | null) => {
    const from = dragging.current;
    if (!target || !from) return;
    event.preventDefault();
    endDrag();
    if (from.kind === 'project') {
      setOrder({ projects: moveInList(rows.map(row => row.id), from.id, target.key, target.edge) });
    } else if (target.zone === 'pinned') {
      setOrder({ pinned: moveInList(pinned.map(({ id, session }) => pinKey(id, session.id)), pinKey(from.projectId, from.sessionId), target.key, target.edge) });
      if (!from.pinned) void change(from.projectId, from.sessionId, { pinned: true });
    } else {
      setOrder({ chats: { [from.projectId]: moveInList(listedOf(from.projectId).map(session => session.id), from.sessionId, target.key, target.edge) } });
      if (from.pinned) void change(from.projectId, from.sessionId, { pinned: false }).then(ok => { if (ok) setOpen(from.projectId, true); });
    }
  };
  /* `zone` and `key`: the list it is in and its place there */
  const conversationRow = (id: string, session: Session, zone: string, key: string) => {
    const dragged = drag?.kind === 'chat' && drag.projectId === id && drag.sessionId === session.id;
    return <ConversationRow key={`${id}:${session.id}`} projectId={id} session={session}
      active={opening ? opening.project === id && opening.session === session.id : id === projectId && !page && !newChatShown && session.id === chats.list(id)?.current}
      onOpen={openChat} onMenu={setMenu} menuOwner={menu?.owner} onChange={change}
      dropKey={key} dragged={dragged} dropEdge={!dragged && drop?.zone === zone && drop.key === key ? drop.edge : undefined}
      onDragStart={event => startDrag(event, { kind: 'chat', projectId: id, sessionId: session.id, pinned: Boolean(session.pinned) })}
      onDragEnd={endDrag} />;
  };
  const showPinned = !projectsOnly && (pinned.length > 0 || (drag?.kind === 'chat' && !drag.pinned));

  const locations = new Map<string, string[][]>();
  for (const row of rows) {
    const parts = (row.path || row.id).split(/[\\/]/);
    const group = locations.get(row.name);
    if (group) group.push(parts);
    else locations.set(row.name, [parts]);
  }
  const place = (id: 'home' | 'projects', icon: React.ReactNode, label: string) => (
    <button type="button" className={styles.place} data-navigation-page={id}
      aria-current={page === id || (page === 'community' && id === 'home') ? 'page' : undefined}
      onClick={() => onPage(id)} onPointerEnter={id === 'home' ? warmCommunityMedia : undefined}>{icon}{label}
    </button>
  );
  return <section ref={panel} className={styles.panel} data-project-navigator aria-label={t('launcher.projects')}>
    <AppModeSwitch />
    <nav className={styles.places} aria-label={t('desktopNavigation.pages')}>
      {place('home', <SquarePen size={16} aria-hidden />, t('desktopNavigation.create'))}
      {place('projects', <Folders size={16} aria-hidden />, t('projects.sideProjects'))}
      <div className={styles.assetRow}>
        <LibraryHub shown={inAssets} lit={page === 'store'} listId={assetsId} open={assetsOpen} setOpen={setAssetsOpen} onShow={() => {
          if (inTools) { leaveLibraryPicker('page'); setAssetsOpen(true); }
          onPage('library');
        }} />
        <button type="button" ref={toolsButton} className={`${styles.place} ${styles.tools}`} data-library-tools="" data-own-keys=""
          aria-haspopup="menu" aria-expanded={toolsOpen} aria-current={inTools ? 'page' : undefined}
          onClick={event => toolsOpen ? setMenu(null) : openTools(event.currentTarget, event.detail === 0 ? 0 : -1)}
          onKeyDown={event => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            openTools(event.currentTarget, event.key === 'ArrowDown' ? 0 : TOOLS.length - 1);
          }}>
          <span>{t('desktopNavigation.libToolsHead')}</span><ChevronDown size={13} aria-hidden />
        </button>
      </div>
    </nav>
    <div ref={tree} className={styles.tree} data-navigation-column
      /* over no place a drag can land (or out of the tree): no line */
      onDragOver={event => { if (!event.isDefaultPrevented()) aim(null); }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) aim(null); }}>
      <LibraryList shown={inAssets} listId={assetsId} open={assetsOpen} onShow={() => onPage('library')} column={tree} />
      <Unfold open={showPinned} rememberHeight>
        {showPinned && <section className={styles.pinnedSection} data-navigation-pinned aria-labelledby={pinnedHeadingId}
          onDragOver={event => dragOver(event, pinnedTarget(event))} onDrop={event => land(event, pinnedTarget(event))}>
          <div className={styles.heading} data-drop-over={(drop?.zone === 'pinned' && drop.key === null) || undefined}>
            <h2 id={pinnedHeadingId}><SectionDisclosure label={t('desktopNavigation.pinned')} expanded={pinnedOpen} controls={pinnedListId}
              onToggle={() => setSectionCollapsed('pinned', pinnedOpen)} /></h2>
          </div>
          <Unfold id={pinnedListId} open={pinnedOpen}>
            {pinned.map(({ id, session }) => conversationRow(id, session, 'pinned', pinKey(id, session.id)))}
          </Unfold>
        </section>}
      </Unfold>
      <div className={styles.projects} onDragOver={() => {
        /* a pinned conversation taken back to its project: the projects open to take it */
        if (!projectsOpen && dragging.current?.kind === 'chat' && dragging.current.pinned) setSectionCollapsed('projects', false);
      }}>
        <div className={styles.heading} data-projects-heading="">
          <h2><SectionDisclosure label={t('projects.sideProjects')} expanded={projectsOpen} controls={projectListId}
            onToggle={() => {
              if (projectsOpen && bringProjects()) return;
              setSectionCollapsed('projects', projectsOpen);
            }} /></h2>
          <span className={styles.rowActions}>
            <Tooltip label={t('projects.newProject')}>
              <button type="button" className={styles.rowAction} data-navigation-new-project="" aria-label={t('projects.newProject')}
                aria-haspopup="dialog" onClick={onNewProject}><Plus size={16} aria-hidden /></button>
            </Tooltip>
          </span>
        </div>
      </div>
      <Unfold id={projectListId} open={projectsOpen} onOpened={() => { bringProjects(); }} data-navigation-recent>
        {failed && <p className={styles.notice} role="status">{t('projects.loadFailed')}</p>}
        {rows.map(({ id, name, path, tab, poster }) => {
          const peers = locations.get(name)!;
          let location: string | undefined;
          if (peers.length > 1) {
            const fullPath = path || id;
            const parts = fullPath.split(/[\\/]/);
            const firstDifference = parts.findIndex((part, index) => peers.some(peer => peer[index] !== part));
            location = firstDifference < 0 ? fullPath : parts.slice(firstDifference).join('/');
          }
          const list = projectsOnly ? undefined : chats.list(id);
          const listed = list ? listedOf(id) : [];
          const opensDirectly = projectsOnly || (list != null && listed.length === 0);
          const isExpanded = !opensDirectly && expanded.has(id);
          const currentProject = opening ? opening.project === id : id === projectId && !page && (projectsOnly || !newChatShown);
          const selected = opensDirectly && currentProject
            && !list?.sessions.some(session => session.id === list.current && session.pinned && !session.archived);
          const activity = projectsOnly && (tab?.asking ? 'waiting' : tab?.working ? 'running' : null);
          const openFromRow = (fresh = false) => {
            /* Leave the folder ready to show the first real turn, even if it used to be folded. */
            if (!expanded.has(id)) setOpen(id, true);
            void openChat(id, fresh ? null : undefined);
          };
          const childrenId = `${treeId}-${encodeURIComponent(id)}`;
          const zone = `chats:${id}`;
          const moving = drag?.kind === 'project' && drag.id === id;
          const items: ContextMenuEntry[] = [
            { id: 'rename', icon: <Pencil aria-hidden />, label: t('desktopNavigation.rename'), shortcut: 'R', onSelect: () => setRenaming(id) },
            { id: 'reveal', icon: <FolderOpen aria-hidden />, label: t('exportTray.reveal'), shortcut: 'O', onSelect: () => { void api.revealProject(id).catch(() => {}); } },
            ...(projectsOnly ? [] : [
              { id: 'sep-chats', separator: true as const },
              { id: 'archived', icon: <Archive aria-hidden />, label: t('desktopNavigation.archivedChats'), shortcut: 'A', onSelect: () => onArchived(id) },
            ]),
            { id: 'sep-remove', separator: true },
            { id: 'remove', icon: <X aria-hidden />, label: t('desktopNavigation.removeProject'), onSelect: () => {
              if (tab?.id === self) onDismiss();
              studioHost?.tabs?.removeFromSidebar(id);
            } },
          ];
          return <div key={id} className={styles.group} data-navigation-project-group={id} data-dragging={moving || undefined}
            data-drop-edge={drop?.zone === 'projects' && drop.key === id && !moving ? drop.edge : undefined}
            onDragOver={event => dragOver(event, projectTarget(event, id))} onDrop={event => land(event, projectTarget(event, id))}>
            <div className={styles.projectRow} data-project-tab={tab?.id} data-selected={selected || undefined} {...timelineTarget(id)}
              data-drop-over={(drop?.zone === zone && drop.key === null) || undefined}
              data-renaming={renaming === id || undefined} data-menu-open={menu?.owner === `project:${id}` || undefined}
              onContextMenu={event => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, items, owner: `project:${id}` }); }}>
              {renaming === id
                ? <div className={styles.projectName}>
                    <ProjectIcon id={id} poster={poster} chat={projectsOnly} open={selected || isExpanded} />
                    <InlineName value={name} label={t('desktopNavigation.rename')} onCancel={() => setRenaming(null)}
                      onDone={next => { setRenaming(null); void rename(id, next); }} />
                  </div>
                : <button type="button" className={styles.projectName} data-navigation-project={id}
                    aria-current={selected ? 'page' : undefined} aria-expanded={opensDirectly ? undefined : isExpanded} aria-controls={isExpanded ? childrenId : undefined}
                    aria-label={location ? `${name} (${location})` : undefined} title={path || name} onClick={event => {
                      if (projectsOnly) {
                        if (id === projectId) leave();
                        else if (opensOnClick(event)) void openChat(id);
                      } else if (newChatShown && id === projectId) { setOpen(id, true); leave(); }
                      else if (opensDirectly) openFromRow();
                      else toggle(id);
                    }}
                    draggable onDragStart={event => startDrag(event, { kind: 'project', id })} onDragEnd={endDrag}>
                    <ProjectIcon id={id} poster={poster} chat={projectsOnly} open={selected || isExpanded} />
                    <span className={styles.projectLabel}>{name}</span>
                  </button>}
              {activity && renaming !== id && <span className={styles.light} data-light={activity} role="img"
                aria-label={t(activity === 'waiting' ? 'desktopNavigation.stateWaiting' : 'desktopNavigation.stateRunning')} />}
              {renaming !== id && <span className={styles.rowActions}>
                <button type="button" className={styles.rowAction} data-project-more={id} aria-haspopup="menu" aria-expanded={menu?.owner === `project:${id}`}
                  aria-label={t('desktopNavigation.more')} title={t('desktopNavigation.more')}
                  onClick={event => setMenu(menuAt(event.currentTarget, items, `project:${id}`))}><MoreHorizontal size={16} aria-hidden /></button>
                {!projectsOnly && <button type="button" className={styles.rowAction} data-project-new-chat={id} aria-label={t('desktopNavigation.newChat')} title={t('desktopNavigation.newChat')}
                  onClick={() => openFromRow(true)}><Plus size={15} aria-hidden /></button>}
              </span>}
            </div>
            <Unfold id={childrenId} open={isExpanded && list !== undefined} rememberHeight>
              {list === null && <p role="status" className={styles.notice}>{t('desktopNavigation.loadChatsFailed')}</p>}
              {listed.map(session => conversationRow(id, session, zone, session.id))}
            </Unfold>
          </div>;
        })}
      </Unfold>
    </div>
    {error && <p role="status" className={styles.notice}>{error}</p>}
    <StartList projectId={projectId} />
    <PublishingNotice />
    <RemixingNotice />
    <StorageNotice />
    <UpdateNotice />
    <footer data-navigation-footer className={styles.footer}>{footer}</footer>
    {menu && <ContextMenu container={panel.current ?? undefined} x={menu.x} y={menu.y} align="end" items={menu.items}
      trigger={toolsOpen ? toolsButton : undefined} initialIndex={menu.initialIndex}
      onClose={escape => {
        setMenu(null);
        if (toolsOpen && escape) toolsButton.current?.focus({ preventScroll: true });
      }} />}
  </section>;
}
