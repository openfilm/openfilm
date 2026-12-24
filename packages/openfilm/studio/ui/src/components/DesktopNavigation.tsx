/**
 * The desktop sidebar: the app's two modes at its top (AppModeSwitch); its first place, where a film is
 * begun (in Chat, New project: Chat's home; in Studio, a new conversation), and its two pages, the Community and the
 * Library, each shown right of it in place of the chat and the editor (shell/top-bar), the same in both modes (the
 * search is ⌘K's alone, there: River, 2026-12-16, "cut the search button, keep the shortcut"). The Library unfolds under
 * its row into its kinds of things (LibraryNavigation; River, 2026-12-22: "click it, and it opens under it"), all of it, and
 * moves what is below down: under the places, which stay, the sidebar scrolls as one. Below them
 * are the rest: pinned conversations, then the person's projects and their
 * other conversations; a share on its way (PublishingNotice), a remix's download minimized (RemixingNotice), a disk short
 * of room (StorageNotice) and the app's update
 * above the account at its foot.
 *
 * Projects' heading leads to the page of them all (All, which closes it again) and, in Studio, begins one (+); it is
 * always in sight, at the foot while the Library's list is long. Under it, a project's row is its folder (open while its conversations show, shut, a line across it, while they
 * are folded; pointed at it stays a folder) and its name; a click on it folds or unfolds its conversations, listed under it in line with its
 * name, a gap between one project and the next, and pointed at, More (rename, show its folder, take it off this list: the
 * sidebar's only, the projects list keeps it, and opening it again brings it back here) and New
 * chat come at its right. Projects and conversations are dragged into the order the person wants (lib/sidebar-state
 * keeps it; what was never dragged comes first, the newest on top, whatever tabs are open): a project among the projects, a conversation within
 * its project or among the pinned, onto Pinned to pin it, a pinned one back onto its project to unpin it there.
 * A conversation's row is its name, lit while it is the one shown (its project is not); pointed
 * at, More (pin, rename, archive, delete) comes at its right, in place of its light: an agent working in it (breathing),
 * waiting on the person's answer (a question, a permission), or answered since it was read. Those archived are not
 * here: the project's More opens its Archived page (ArchivedChats), where each is opened, put back or deleted. A new
 * conversation is listed once a message is sent in it;
 * until then it is a New chat row while it is shown, and a project with none listed has a New chat row of its own, the
 * way into it. Going to a conversation leaves the page shown.
 */
import * as React from 'react';
import { Archive, ChevronDown, FolderClosed, FolderOpen, MoreHorizontal, Pencil, Plus, Search, SquarePen, X } from 'lucide-react';
import { api, type Project } from '@/api';
import { useT } from '@/i18n';
import { useAppMode } from '@/lib/app-mode';
import { studioHost, type HostConversationEdit, type HostConversationList, type HostTab } from '@/lib/host';
import { openProject } from '@/lib/navigate';
import { onProjectRenamed } from '@/lib/projects-page';
import { warmCommunityMedia } from '@/lib/project-sources';
import { renameProjectError } from '@/lib/rename-error';
import { inOrder, moveInList, useCollapsedSidebarSections, useOpenProjects, useSharedScroll, useSidebarOrder } from '@/lib/sidebar-state';
import { AppModeSwitch } from './AppModeSwitch';
import { ConfirmDialog } from './ConfirmDialog';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { COMMUNITY_ICON as Community } from './feature-kinds';
import { LibraryHub, LibraryList } from './LibraryNavigation';
import { useHostTabs } from './ProjectCard';
import { PublishingNotice } from './PublishingNotice';
import { RemixingNotice } from './RemixingNotice';
import { StorageNotice } from './StorageNotice';
import { Unfold } from './Unfold';
import { UpdateNotice } from './UpdateNotice';
import styles from './DesktopNavigation.module.css';

type OpenChat = (project: string, session: string | null) => void;
/** A page the sidebar shows right of it, in place of the chat and the editor. */
/** `profile`: the person's own Community profile (from the account menu); `studio`: their creator studio (its dashboard,
    works, comments, followers); none of the sidebar's places lit for either */
/** `chats`: a project's archived conversations (ArchivedChats), from its More; `home`: Chat's home, where a film is begun (ChatHome) */
export type SidePage = 'home' | 'projects' | 'community' | 'library' | 'profile' | 'studio' | 'chats';
/* `owner`: the line it is of (kept lit, its … pressed, while it is open) */
type Menu = { x: number; y: number; items: ContextMenuEntry[]; owner?: string };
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
   every other project's conversations gone for a moment */
const readLists = new Map<string, HostConversationList | null>();

function useConversationLists(projectKeys: string, shownAgain: number) {
  const bridge = studioHost?.conversations;
  const current = React.useSyncExternalStore(bridge?.subscribe ?? noConversationSubscription, bridge?.get ?? emptyConversations);
  const [lists, setLists] = React.useState(() => new Map(readLists));
  const requests = React.useRef(new Map<string, symbol>());
  const read = React.useCallback((ids: string[]) => {
    if (!bridge || !ids.length) return;
    const request = Symbol();
    for (const id of ids) requests.current.set(id, request);
    const apply = (results: Record<string, HostConversationList>) => {
      const fresh = ids.filter(id => requests.current.get(id) === request);
      if (!fresh.length) return;
      for (const id of fresh) readLists.set(id, Object.hasOwn(results, id) ? results[id] : null);
      setLists(previous => {
        const next = new Map(previous);
        for (const id of fresh) next.set(id, readLists.get(id) ?? null);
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

function ConversationRow({ projectId, session, active, draft = false, onOpen, onMenu, menuOwner, onChange, dropKey, dropEdge, dragged, onDragStart, onDragEnd }: {
  projectId: string;
  session: Session;
  active: boolean;
  draft?: boolean;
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
  const draggable = !draft && !renaming && Boolean(onDragStart);
  return <div className={styles.sessionRow} data-renaming={renaming || undefined}
    data-drop-key={dropKey} data-drop-edge={dropEdge} data-dragging={dragged || undefined}
    data-menu-open={menuOwner === owner || undefined} aria-current={active ? 'page' : undefined}
    onContextMenu={canEdit ? event => { event.preventDefault(); onMenu({ x: event.clientX, y: event.clientY, items, owner }); } : undefined}>
    {renaming
      ? <InlineName value={session.title} label={t('desktopNavigation.rename')} onCancel={() => setRenaming(false)}
          onDone={name => { setRenaming(false); change({ title: name }); }} />
      : <button type="button" className={styles.session} data-navigation-session={session.id} data-unread={session.unread || undefined}
          data-has-draft={session.hasDraft || undefined}
          aria-current={active ? 'page' : undefined} onClick={() => onOpen(projectId, session.id === NEW_CHAT ? null : session.id)}
          draggable={draggable} onDragStart={draggable ? onDragStart : undefined} onDragEnd={draggable ? onDragEnd : undefined}>
          <span>{title}</span>
          {session.hasDraft && <span className={styles.draftBadge}>{t('desktopNavigation.draft')}</span>}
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

export function ProjectNavigator({ projectId, onDismiss, page, onPage, onNewChat, newChatShown = false, onArchived, onRename, footer }: {
  projectId: string;
  onDismiss(): void;
  page: SidePage | null;
  /** show a page (null: back to the project) */
  onPage(page: SidePage | null): void;
  /** begin a conversation: in the project open, or, with none, in the home's chat (Studio's first place) */
  onNewChat(): void;
  /** whether the home's chat is what is shown, its conversation not begun */
  newChatShown?: boolean;
  /** show a project's archived conversations (its More's Archived) */
  onArchived(projectId: string): void;
  /** rename a project (the one open through its page, so everything showing it hears of it) */
  onRename(projectId: string, name: string): Promise<Project>;
  footer: React.ReactNode;
}) {
  const t = useT();
  const { tabs, self, offSidebar = [] } = useHostTabs();
  const panel = React.useRef<HTMLElement>(null);
  const [projects, setProjects] = React.useState<Project[]>(keptProjects);
  const [failed, setFailed] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /* the conversation clicked, lit at once while it opens: another project's page not kept is made ready out of sight,
     this one staying in front until it is drawn (apps/desktop main.mjs frameOptions), a second or so */
  const [opening, setOpening] = React.useState<{ project: string; session: string | null } | null>(null);
  const [creating, setCreating] = React.useState(false);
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
  const [expanded, setOpen] = useOpenProjects(projectId);
  const [collapsedSections, setSectionCollapsed] = useCollapsedSidebarSections();
  const pinnedOpen = !collapsedSections.includes('pinned');
  /* Searching a folded section opens it only for the search. */
  const [filter, setFilter] = React.useState<string | null>(null);
  const [active, setActive] = React.useState(0);
  const filterButton = React.useRef<HTMLButtonElement>(null);
  const selected = React.useRef<HTMLDivElement>(null);
  const searching = filter !== null;
  const projectsOpen = searching || !collapsedSections.includes('projects');
  const treeId = React.useId();
  const pinnedHeadingId = React.useId();
  const pinnedListId = React.useId();
  const projectListId = React.useId();
  const shownAgain = useShownAgain();
  /* the projects read again when the tabs change (one opened or closed elsewhere) and when this page is shown again:
     every page's list is the same, so going from one to another never changes it */
  const tabProjects = tabs.map(tab => tab.projectId).join('\n');
  /* Removing a project in Projects takes it off both lists. The sidebar can also hide a project on its own. */
  const load = React.useCallback(() => api.projects().then(rows => rows.filter(project => !project.missing)), []);
  React.useEffect(() => {
    let live = true;
    void load().then(rows => { if (live) { setFailed(false); setProjects(rows); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [load, tabProjects, shownAgain]);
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
  useSharedScroll(tree, SCROLL_KEY, searching);
  React.useEffect(() => {
    if (!error) return;
    /* a longer one (why a rename was refused, and what to do) stays long enough to be read */
    const timer = setTimeout(() => setError(null), Math.max(4000, error.length * 70));
    return () => clearTimeout(timer);
  }, [error]);
  const leave = () => onPage(null);
  /* All: the page of every project, and pressed again it closes, back to the page it was opened over or to the project
     (River, 2026-12-23: "All can be opened, and closed too"). Studio's window with no project has nothing under that page: a
     new conversation comes in its place */
  const under = React.useRef<SidePage | null>(null);
  const showAll = () => {
    const back = under.current;
    under.current = page === 'library' || page === 'community' ? page : null;
    if (page !== 'projects') onPage('projects');
    else if (back || inChat || projectId) onPage(back);
    else onNewChat();
  };
  /* The Library's list open above can leave the projects' heading alone in sight, at the foot of the column
     (.projects): pressed there, it brings the projects up under it, and folds them only where they are seen. True when
     it brought them. `room`: how much of the column they need under it. */
  const bringProjects = (room = 8) => {
    const column = tree.current;
    const list = document.getElementById(projectListId);
    if (!column || !list?.offsetHeight) return false;
    const hidden = list.getBoundingClientRect().top - column.getBoundingClientRect().bottom;
    if (hidden < -room) return false;
    list.firstElementChild?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    return true;
  };
  /* a search opens where what it finds has room: a list low in the column comes up with it */
  const filterField = React.useRef<HTMLInputElement>(null);
  React.useLayoutEffect(() => {
    if (!searching) return;
    filterField.current?.focus({ preventScroll: true });
    bringProjects((tree.current?.clientHeight ?? 0) / 2);
  }, [searching]);
  const toggle = (id: string) => setOpen(id, !expanded.has(id));
  const openChat: OpenChat = async (project, session) => {
    const asked = { project, session };
    setOpening(asked);
    try {
      const opened = await studioHost?.conversations?.open(project, session);
      if (opened === false) setError(t('desktopNavigation.openChatFailed'));
      else leave();
    } catch {
      setError(t('desktopNavigation.openChatFailed'));
    } finally {
      setOpening(now => (now === asked ? null : now));
    }
  };

  const inChat = useAppMode().mode === 'chat';
  const newProject = async () => {
    /* in Chat a project begins with what is wanted of it: its home */
    if (inChat) { onPage('home'); return; }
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
  /* The newest project first (when its folder was made), whatever tabs are open or were opened last, so the list never
     moves under the person; then the order dragged. A tab whose project the list has not read yet (one just made) is on
     top, as a new one is (people's reports, 2026-12-08: "PLEASE FIX THE TABS SO THAT THEY ARE ORDERED") */
  const tabOf = new Map(tabs.map(tab => [tab.projectId, tab]));
  const listedIds = new Set(visibleProjects.map(project => project.id));
  const newest = [...visibleProjects].sort((a, b) => ((b.createdAt ?? b.openedAt) - (a.createdAt ?? a.openedAt)) || a.id.localeCompare(b.id));
  const baseRows: { id: string; name: string; path?: string; tab?: HostTab }[] = [
    ...[...tabOf.values()].filter(tab => !listedIds.has(tab.projectId))
      .map(tab => ({ id: tab.projectId, name: tab.title || t('project.untitled'), tab })),
    ...newest.map(project => ({ id: project.id, name: project.name || t('project.untitled'), path: project.path, tab: tabOf.get(project.id) })),
  ];
  const rows = inOrder(baseRows, row => row.id, order.projects);
  /* Filter after ordering. The other lists (pinned, conversations and the startup cache) keep all their rows. */
  const needle = filter?.trim().toLocaleLowerCase();
  const matches = needle ? rows.filter(row => row.name.toLocaleLowerCase().includes(needle) || row.path?.toLocaleLowerCase().includes(needle)) : null;
  const at = Math.min(active, (matches?.length ?? 0) - 1);
  const optionId = (index: number) => `${projectListId}-result-${index}`;
  React.useLayoutEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }); }, [at, needle]);
  const closeFilter = () => {
    setFilter(null);
    filterButton.current?.focus({ preventScroll: true });
  };
  const openMatch = (id: string) => {
    closeFilter();
    leave();
    if (id !== projectId) openProject(id);
  };
  const filterKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      if (filter) setFilter(''); else closeFilter();
    } else if (event.key === 'Enter') {
      if (matches?.[at]) openMatch(matches[at].id);
    } else if (matches?.length && event.key === 'ArrowDown') setActive(Math.min(at + 1, matches.length - 1));
    else if (matches?.length && event.key === 'ArrowUp') setActive(Math.max(at - 1, 0));
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const chats = useConversationLists(rows.map(row => row.id).sort().join('\n'), shownAgain);
  /* a project's conversations under its heading: neither archived nor pinned, in the order dragged */
  const listedOf = (id: string) => inOrder((chats.list(id)?.sessions ?? []).filter(session => !session.archived && !session.pinned && !session.draftOnly),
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
  const pinned = inOrder(rows.flatMap(({ id }) => (chats.list(id)?.sessions ?? [])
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
  /* `zone` and `key`: the list it is in and its place there (none: a New chat row, never dragged nor dropped on) */
  const conversationRow = (id: string, session: Session, zone: string, key?: string) => {
    const dragged = drag?.kind === 'chat' && drag.projectId === id && drag.sessionId === session.id;
    return <ConversationRow key={`${id}:${session.id}`} projectId={id} session={session} draft={key === undefined}
      active={opening ? opening.project === id && (opening.session ?? NEW_CHAT) === session.id : id === projectId && !page && session.id === chats.list(id)?.current}
      onOpen={openChat} onMenu={setMenu} menuOwner={menu?.owner} onChange={change}
      dropKey={key} dragged={dragged} dropEdge={key !== undefined && !dragged && drop?.zone === zone && drop.key === key ? drop.edge : undefined}
      onDragStart={event => startDrag(event, { kind: 'chat', projectId: id, sessionId: session.id, pinned: Boolean(session.pinned) })}
      onDragEnd={endDrag} />;
  };
  const showPinned = pinned.length > 0 || (drag?.kind === 'chat' && !drag.pinned);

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
      onClick={() => onPage(id)}
      /* the Community's films' pictures come from its CDN: the connection opened as the pointer comes to it */
      onPointerEnter={id === 'community' ? warmCommunityMedia : undefined}>{icon}{label}
    </button>
  );
  return <section ref={panel} className={styles.panel} data-project-navigator aria-label={t('launcher.projects')}>
    <AppModeSwitch />
    <nav className={styles.places} aria-label={t('desktopNavigation.pages')}>
      {inChat ? place('home', <SquarePen size={16} aria-hidden />, t('projects.newProject'))
        : <button type="button" className={styles.place} data-navigation-begin aria-current={newChatShown ? 'page' : undefined} onClick={onNewChat}>
          <SquarePen size={16} aria-hidden />{t('desktopNavigation.newChat')}
        </button>}
      {place('community', <Community size={16} aria-hidden />, t('assetDrawer.pluginsWindow'))}
      <LibraryHub shown={page === 'library'} onShow={() => onPage('library')} />
    </nav>
    <div ref={tree} className={styles.tree} data-navigation-column
      /* over no place a drag can land (or out of the tree): no line */
      onDragOver={event => { if (!event.isDefaultPrevented()) aim(null); }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) aim(null); }}>
      <LibraryList shown={page === 'library'} onShow={() => onPage('library')} column={tree} />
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
      <div className={`${styles.heading} ${styles.projects}`} onDragOver={() => {
        /* a pinned conversation taken back to its project: the projects open to take it */
        if (!projectsOpen && dragging.current?.kind === 'chat' && dragging.current.pinned) setSectionCollapsed('projects', false);
      }}>
        <h2><SectionDisclosure label={t('projects.sideProjects')} expanded={projectsOpen} controls={projectListId}
          onToggle={() => {
            if (projectsOpen && bringProjects()) return;
            setFilter(null);
            setSectionCollapsed('projects', projectsOpen);
          }} /></h2>
        {/* in Chat the sidebar's first place is New project */}
        {!inChat && <button type="button" className={styles.headingAction} data-navigation-new-project disabled={creating}
          aria-label={t('projects.newProject')} title={t('projects.newProject')} onClick={newProject}><Plus size={15} aria-hidden /></button>}
        <button type="button" ref={filterButton} className={styles.headingAction} data-navigation-project-search
          aria-expanded={searching} aria-controls={projectListId} aria-label={t(searching ? 'searchPalette.close' : 'desktopNavigation.searchProjects')}
          title={t(searching ? 'searchPalette.close' : 'desktopNavigation.searchProjects')} onClick={() => setFilter(searching ? null : '')}>
          {searching ? <X size={14} aria-hidden /> : <Search size={14} aria-hidden />}
        </button>
        <button type="button" className={styles.headingAll} data-navigation-page="projects" aria-current={page === 'projects' ? 'page' : undefined}
          title={t('projects.listTitle')} onClick={showAll}>{t('desktopNavigation.libShowAll')}</button>
      </div>
      <Unfold id={projectListId} open={projectsOpen} onOpened={() => { bringProjects(); }} className={searching ? styles.searching : undefined}>
        {searching && <input ref={filterField} type="search" className={styles.filter} value={filter} role="combobox" aria-autocomplete="list"
          aria-label={t('desktopNavigation.searchProjects')} placeholder={t('desktopNavigation.searchProjects')}
          aria-expanded={Boolean(matches)} aria-controls={matches ? `${projectListId}-results` : undefined}
          aria-activedescendant={at >= 0 ? optionId(at) : undefined}
          onChange={event => { setFilter(event.target.value); setActive(0); }} onKeyDown={filterKey} />}
        {failed && <p className={styles.notice} role="status">{t('projects.loadFailed')}</p>}
        {matches && !matches.length && !failed && <p className={styles.notice} role="status">{t('library.noMatches')}</p>}
        {matches ? <div id={`${projectListId}-results`} role="listbox" aria-label={t('desktopNavigation.searchProjects')}>
          {matches.map(({ id, name, path }, index) => (
            <div key={id} ref={index === at ? selected : undefined} id={optionId(index)} role="option" aria-selected={index === at} {...timelineTarget(id)}
              className={styles.match} title={path || name} onMouseDown={event => event.preventDefault()} onClick={() => openMatch(id)}>
              <FolderClosed size={16} aria-hidden />
              <div><span>{name}</span>{path && <small><bdi>{path}</bdi></small>}</div>
              {index === at && <span aria-hidden>↵</span>}
            </div>
          ))}
        </div> : rows.map(({ id, name, path, tab }) => {
          const peers = locations.get(name)!;
          let location: string | undefined;
          if (peers.length > 1) {
            const fullPath = path || id;
            const parts = fullPath.split(/[\\/]/);
            const firstDifference = parts.findIndex((part, index) => peers.some(peer => peer[index] !== part));
            location = firstDifference < 0 ? fullPath : parts.slice(firstDifference).join('/');
          }
          const isExpanded = expanded.has(id);
          const current = id === projectId;
          const list = chats.list(id);
          const all = list?.sessions ?? [];
          const listed = listedOf(id);
          /* Only synthesize a blank row until the current chat has a draft or history of its own. */
          const blank = current && !page && list?.current && !all.some(session => session.id === list.current) ? list.current
            : list && !all.some(session => !session.archived) ? NEW_CHAT : null;
          const childrenId = `${treeId}-${encodeURIComponent(id)}`;
          const zone = `chats:${id}`;
          const moving = drag?.kind === 'project' && drag.id === id;
          const FolderIcon = isExpanded ? FolderOpen : FolderClosed;
          const items: ContextMenuEntry[] = [
            { id: 'rename', icon: <Pencil aria-hidden />, label: t('desktopNavigation.rename'), shortcut: 'R', onSelect: () => setRenaming(id) },
            { id: 'reveal', icon: <FolderOpen aria-hidden />, label: t('exportTray.reveal'), shortcut: 'O', onSelect: () => { void api.revealProject(id).catch(() => {}); } },
            { id: 'sep-chats', separator: true },
            { id: 'archived', icon: <Archive aria-hidden />, label: t('desktopNavigation.archivedChats'), shortcut: 'A', onSelect: () => onArchived(id) },
            { id: 'sep-remove', separator: true },
            { id: 'remove', icon: <X aria-hidden />, label: t('desktopNavigation.removeProject'), onSelect: () => {
              if (tab?.id === self) onDismiss();
              studioHost?.tabs?.removeFromSidebar(id);
            } },
          ];
          return <div key={id} className={styles.group} data-navigation-project-group={id} data-dragging={moving || undefined}
            data-drop-edge={drop?.zone === 'projects' && drop.key === id && !moving ? drop.edge : undefined}
            onDragOver={event => dragOver(event, projectTarget(event, id))} onDrop={event => land(event, projectTarget(event, id))}>
            <div className={styles.projectRow} data-project-tab={tab?.id} {...timelineTarget(id)}
              data-drop-over={(drop?.zone === zone && drop.key === null) || undefined}
              data-renaming={renaming === id || undefined} data-menu-open={menu?.owner === `project:${id}` || undefined}
              onContextMenu={event => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, items, owner: `project:${id}` }); }}>
              {renaming === id
                ? <InlineName value={name} label={t('desktopNavigation.rename')} onCancel={() => setRenaming(null)}
                    onDone={next => { setRenaming(null); void rename(id, next); }} />
                /* a project's line folds and unfolds its conversations, and is dragged among the projects; a
                   conversation, or New chat at its right, opens one */
                : <button type="button" className={styles.projectName} data-navigation-project={id}
                    aria-expanded={isExpanded} aria-controls={isExpanded ? childrenId : undefined}
                    aria-label={location ? `${name} (${location})` : undefined} title={path || name} onClick={() => toggle(id)}
                    draggable onDragStart={event => startDrag(event, { kind: 'project', id })} onDragEnd={endDrag}>
                    <FolderIcon size={16} strokeWidth={1.6} aria-hidden className={styles.folder} data-navigation-disclosure={id} />
                    <span className={styles.projectLabel}>{name}</span>
                  </button>}
              {renaming !== id && <span className={styles.rowActions}>
                <button type="button" className={styles.rowAction} data-project-more={id} aria-haspopup="menu" aria-expanded={menu?.owner === `project:${id}`}
                  aria-label={t('desktopNavigation.more')} title={t('desktopNavigation.more')}
                  onClick={event => setMenu(menuAt(event.currentTarget, items, `project:${id}`))}><MoreHorizontal size={14} aria-hidden /></button>
                <button type="button" className={styles.rowAction} data-project-new-chat={id} aria-label={t('desktopNavigation.newChat')} title={t('desktopNavigation.newChat')}
                  onClick={() => openChat(id, null)}><Plus size={15} aria-hidden /></button>
              </span>}
            </div>
            <Unfold id={childrenId} open={isExpanded}>
              {list === null && <p role="status" className={styles.notice}>{t('desktopNavigation.loadChatsFailed')}</p>}
              {blank && conversationRow(id, { id: blank, title: '' }, zone)}
              {all.filter(session => session.draftOnly).map(session => conversationRow(id, session, zone))}
              {listed.map(session => conversationRow(id, session, zone, session.id))}
            </Unfold>
          </div>;
        })}
      </Unfold>
    </div>
    {error && <p role="status" className={styles.notice}>{error}</p>}
    <PublishingNotice />
    <RemixingNotice />
    <StorageNotice />
    <UpdateNotice />
    <footer data-navigation-footer className={styles.footer}>{footer}</footer>
    {menu && <ContextMenu container={panel.current ?? undefined} x={menu.x} y={menu.y} align="end" items={menu.items} onClose={() => setMenu(null)} />}
  </section>;
}
