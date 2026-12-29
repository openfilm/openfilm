'use client';

import React from 'react';
import { Archive, ArchiveRestore, History, ChevronRight, GitFork, MessageCircle, MessageSquareDot, MoreHorizontal, PanelLeft, PanelLeftClose, PanelLeftOpen, PanelRight, PanelRightClose, PanelRightOpen, Pencil, Pin, PinOff, Plus, Search, Trash2 } from 'lucide-react';
import { limitTitleWidth, SESSION_TITLE_MAX_WIDTH } from '@openfilm/shared';
import { Popover, keepFocus } from './Popover';
import { Tooltip } from './Tooltip';
import { useT } from '@/i18n';
import type { ProjectSessionItem } from '@/lib/project-sessions';
import type { ChatPlacement } from '@/app-bridge';
import { useClickOpen } from 'openfilm/studio-ui/lib/click-open.ts';
import { keyedLine } from 'openfilm/studio-ui/lib/menu-keys.ts';
import { useNameInPlace } from 'openfilm/studio-ui/lib/name-in-place.ts';
import { LibraryIcon } from 'openfilm/studio-ui/components/LibraryIcon.tsx';
import { ConfirmDialog } from 'openfilm/studio-ui/components/ConfirmDialog.tsx';
import menu from 'openfilm/studio-ui/components/WorkspaceMenu.module.css';

/** What a conversation's menus do: rename, pin, archive. */
interface SessionActions {
  onRenameSession?: (id: string, title: string) => void;
  onPinSession?: (id: string, pinned: boolean) => void;
  onArchiveSession?: (id: string, archived: boolean) => void;
}

/** A title being renamed, in place: Enter or leaving keeps it, Esc lets it go (`onDone(null)`). */
function TitleInput({ initial, placeholder, className, onDone }: {
  initial: string; placeholder?: string; className: string; onDone: (title: string | null, restoreFocus?: boolean) => void;
}) {
  const t = useT();
  const [draft, setDraft] = React.useState(initial);
  const done = React.useRef(false);
  const field = React.useRef<HTMLInputElement>(null);
  const finish = (title: string | null, restoreFocus = false) => {
    if (done.current) return;
    done.current = true;
    const clean = title?.replace(/\s+/g, ' ').trim();
    onDone(clean && clean !== initial ? clean : null, restoreFocus);
  };
  useNameInPlace(field, () => finish(draft));
  React.useLayoutEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  return (
    <input
      ref={field}
      data-name-in-place=""
      aria-label={t('projectMenu.rename')}
      value={draft}
      onChange={(event) => {
        const next = event.target.value;
        setDraft((event.nativeEvent as InputEvent).isComposing ? next : limitTitleWidth(next, SESSION_TITLE_MAX_WIDTH));
      }}
      onCompositionEnd={(event) => setDraft(limitTitleWidth(event.currentTarget.value, SESSION_TITLE_MAX_WIDTH))}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault(); event.stopPropagation();
          finish(event.key === 'Enter' ? draft : null, true);
        }
      }}
      placeholder={placeholder}
      className={`of-rename ${className}`}
    />
  );
}

const TITLE_TEXT = 'min-w-0 truncate text-[13px] font-medium';
/* a menu line's words, cut short when too long */
const LABEL = 'min-w-0 flex-1 truncate';

/** A new conversation: a plus, as the sidebar's, the same wherever one is begun. */
export const NewChatIcon = Plus;

/**
 * The conversation's title, at the left of its title bar, renamed in place; at the right a new conversation, then its
 * menu (…): what the sidebar's … does with it, in its order and with its letters, and where this column is (its side
 * of the window, and the assets over the chat or above it: the app's, the same for every editor, so an editor's Layout
 * menu places its own panels only).
 */
export function ConversationTitle({ sessionId, title, pinned, unread, archived = false, running, onRename, onPin, onUnread, onFork, onArchive, onDelete, onNew, history, placement, onPlace, editorHidden, onToggleEditor }: {
  sessionId: string; title: string; pinned: boolean; unread: boolean; running: boolean;
  /** archived: its menu puts it back */
  archived?: boolean;
  onRename: (id: string, next: string) => void;
  onPin?: (id: string, pinned: boolean) => void;
  /** marked unread (the sidebar shows its dot until it is opened again), or read */
  onUnread?: (id: string, unread: boolean) => void;
  /** a new conversation with what was said in this one so far, shown in its place */
  onFork?: (id: string) => void;
  onArchive?: (id: string, archived: boolean) => void;
  /** deleted (once the person says so): its files to the system's trash, a new conversation in its place */
  onDelete?: (id: string) => void;
  /** a new conversation in its place */
  onNew?: () => void;
  /** Chat lists projects in its sidebar, with their conversations available here. */
  history?: { sessions: ProjectSessionItem[]; running: ReadonlySet<string>; onSelectSession: (id: string) => void };
  /** where this column is, and the way to move it (`openAssets`: the assets opened where they now go) */
  placement?: ChatPlacement;
  onPlace?: (next: ChatPlacement, openAssets?: boolean) => void;
  editorHidden?: boolean;
  onToggleEditor?: () => void;
}) {
  const t = useT();
  const [editing, setEditing] = React.useState(false);
  const button = React.useRef<HTMLButtonElement>(null);
  const [popup, setPopup] = React.useState<'menu' | 'history' | null>(null);
  const showingHistory = popup === 'history' && history != null;
  const moreButton = React.useRef<HTMLButtonElement>(null);
  const menuId = React.useId();
  const placeholder = t('project.untitledSession');
  const act = (fn: () => void) => () => { setPopup(null); fn(); };
  /* Delete waits on the person's answer (Studio's ConfirmDialog, as the sidebar's) */
  const [deleting, setDeleting] = React.useState(false);
  /* opened, it takes the keys (its letters, Esc): the button keeps no focus of its own when pressed */
  const menuRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!popup) return;
    const frame = requestAnimationFrame(() => {
      const target = showingHistory ? menuRef.current?.querySelector('input') : menuRef.current;
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [popup, showingHistory]);
  /* where the column is: its side, and the assets over the chat (only the composer showing) or above it, the column
     split in two */
  const above = placement ? placement.libraryDock !== 'chat' : false;
  const place = placement && onPlace ? [
    { id: 'side', icon: placement.side === 'left' ? <PanelRight aria-hidden /> : <PanelLeft aria-hidden />,
      label: t(placement.side === 'left' ? 'projectMenu.chatRight' : 'projectMenu.chatLeft'), shortcut: 'M', before: true,
      run: () => onPlace({ side: placement.side === 'left' ? 'right' : 'left', libraryDock: above ? 'top' : 'chat' }) },
    { id: 'assets', icon: <LibraryIcon />, label: t(above ? 'projectMenu.assetsInChat' : 'projectMenu.assetsTop'), shortcut: 'S',
      run: () => onPlace({ side: placement.side, libraryDock: above ? 'chat' : 'top' }, !above) },
  ] : [];
  const EditorIcon = placement?.side === 'right'
    ? (editorHidden ? PanelLeftOpen : PanelLeftClose)
    : (editorHidden ? PanelRightOpen : PanelRightClose);
  /* what is done with this conversation, as the sidebar's … has it (its pin, name, unread, a fork), where the column
     is, then put away or deleted; each with the letter that runs it while the menu is open, the sidebar's */
  const lines: { id: string; icon: React.ReactNode; label: string; shortcut: string; run: () => void; before?: boolean; danger?: boolean; disabled?: boolean; title?: string }[] = [
    ...(history ? [{ id: 'history', icon: <History aria-hidden />, label: t('project.sessionHistory'), shortcut: 'L', run: () => setPopup('history') }] : []),
    ...(onPin ? [{ id: 'pin', icon: pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />, label: t(pinned ? 'projectMenu.unpin' : 'projectMenu.pin'), shortcut: 'P', run: () => onPin(sessionId, !pinned) }] : []),
    { id: 'rename', icon: <Pencil aria-hidden />, label: t('projectMenu.rename'), shortcut: 'R', run: () => setEditing(true) },
    ...(onUnread ? [{ id: 'unread', icon: <MessageSquareDot aria-hidden />, label: t(unread ? 'projectMenu.markRead' : 'projectMenu.markUnread'), shortcut: 'U', run: () => onUnread(sessionId, !unread) }] : []),
    ...(onFork ? [{ id: 'fork', icon: <GitFork aria-hidden />, label: t('projectMenu.fork'), shortcut: 'F', run: () => onFork(sessionId) }] : []),
    ...place,
    ...(onToggleEditor ? [{ id: 'editor', icon: <EditorIcon aria-hidden />, label: t(editorHidden ? 'projectMenu.showEditor' : 'projectMenu.hideEditor'), shortcut: 'H',
      run: () => { onToggleEditor(); moreButton.current?.focus(); } }] : []),
    ...(onArchive ? [archived
      ? { id: 'archive', icon: <ArchiveRestore aria-hidden />, label: t('projectMenu.unarchive'), shortcut: 'A', run: () => onArchive(sessionId, false), before: true }
      : { id: 'archive', icon: <Archive aria-hidden />, label: t('projectMenu.archive'), shortcut: 'A', run: () => onArchive(sessionId, true), before: true,
        disabled: running, title: running ? t('projectMenu.archiveBusy') : undefined }] : []),
    ...(onDelete ? [{ id: 'delete', icon: <Trash2 aria-hidden />, label: t('projectMenu.delete'), shortcut: 'D', run: () => setDeleting(true), danger: true,
      disabled: running, title: running ? t('projectMenu.deleteBusy') : undefined }] : []),
  ];
  return (
    <div data-conversation-bar data-studio-host-panel className="flex min-w-0 flex-1 items-center gap-2">
      <div data-conversation-title={sessionId} className="relative inline-flex min-w-0 max-w-full">
        <button ref={button} type="button" aria-keyshortcuts="Enter F2" title={t('projectMenu.rename')}
          aria-hidden={editing || undefined} tabIndex={editing ? -1 : undefined}
          onClick={() => setEditing(true)}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === 'F2') {
              event.preventDefault(); event.stopPropagation(); setEditing(true);
            }
          }}
          className={`flex h-[26px] min-w-0 max-w-full items-center rounded-md px-2 text-[var(--text)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[inset_0_0_0_1px_var(--accent)] ${editing ? 'invisible' : ''}`}>
          <span className={TITLE_TEXT}>{title || placeholder}</span>
        </button>
        {editing && <TitleInput initial={title} placeholder={placeholder}
          onDone={(next, restoreFocus) => {
            setEditing(false);
            if (next) onRename(sessionId, next);
            if (restoreFocus) requestAnimationFrame(() => button.current?.focus());
          }}
          className={`${TITLE_TEXT} absolute inset-0 box-border h-[26px] w-full min-w-[160px] bg-transparent px-2 text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]`} />}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {onNew ? <Tooltip label={t('projectMenu.newSession')} side="bottom">
          <button type="button" data-conversation-new aria-label={t('projectMenu.newSession')} onClick={onNew}
            className="grid h-[26px] w-[26px] place-items-center rounded-md text-[var(--text-muted)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:shadow-[inset_0_0_0_1px_var(--accent)]">
            <NewChatIcon size={16} aria-hidden />
          </button>
        </Tooltip> : null}
        <Popover bare align="end" open={popup != null} onOpenChange={open => setPopup(open ? 'menu' : null)} trigger={
          <button ref={moreButton} type="button" data-conversation-more aria-haspopup={showingHistory ? 'dialog' : 'menu'} aria-expanded={popup != null}
            aria-controls={popup ? menuId : undefined} aria-label={t('projectMenu.more')} title={t('projectMenu.more')}
            className="grid h-[26px] w-[26px] place-items-center rounded-md text-[var(--text-muted)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:shadow-[inset_0_0_0_1px_var(--accent)]">
            <MoreHorizontal size={16} aria-hidden />
          </button>}>
          {/* what is done with this conversation: a new one, its name, its place in the list, its files, put away;
              the popup menu (globals.css .of-menu) */}
          <div id={menuId} ref={menuRef} role={showingHistory ? 'dialog' : 'menu'} tabIndex={-1}
            data-conversation-menu={showingHistory ? '' : undefined}
            aria-label={t(showingHistory ? 'project.sessionHistory' : 'projectMenu.more')} className={showingHistory ? menu.historyMenu : menu.chatMenu}
            onKeyDown={event => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                event.preventDefault(); event.stopPropagation(); setPopup(null); moreButton.current?.focus();
                return;
              }
              if (showingHistory) return;
              /* the letter at a line's right runs it (lib/menu-keys) */
              const keyed = keyedLine(lines, { key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, isComposing: event.nativeEvent.isComposing });
              if (keyed) { event.preventDefault(); event.stopPropagation(); act(keyed.run)(); }
            }}>
            {showingHistory ? <SessionHistory sessions={history.sessions} currentSessionId={sessionId} running={history.running}
              onSelectSession={id => { setPopup(null); history.onSelectSession(id); }}
              onRenameSession={onRename} onPinSession={onPin} onArchiveSession={onArchive} />
            : lines.map(line => <React.Fragment key={line.id}>
              {line.before ? <div role="separator" className="of-menu-sep" /> : null}
              <button type="button" role="menuitem" className="of-menu-item" aria-keyshortcuts={line.shortcut} disabled={line.disabled} title={line.title}
                aria-haspopup={line.id === 'history' ? 'dialog' : undefined}
                data-danger={line.danger ? '' : undefined} onClick={act(line.run)}>
                <span className="of-menu-icon">{line.icon}</span><span className={LABEL}>{line.label}</span>
                <span className="of-menu-hint" aria-hidden>{line.shortcut}</span>
              </button>
            </React.Fragment>)}
          </div>
        </Popover>
      </div>
      {/* asked first: its messages and logs go to the system's trash; not deleted, focus goes back on the … it was asked
          from (the menu that was over it is gone) */}
      {onDelete ? <ConfirmDialog open={deleting} danger
        title={t('projectMenu.deleteTitle')} description={t('projectMenu.deleteBody')}
        confirmLabel={t('projectMenu.delete')} cancelLabel={t('projectMenu.cancel')}
        onCancel={() => { setDeleting(false); requestAnimationFrame(() => moreButton.current?.focus()); }}
        onConfirm={() => { setDeleting(false); onDelete(sessionId); }} /> : null}
    </div>
  );
}

export function ConversationManager({
  sessions, currentSessionId, running, dismissSidebar,
  onSelectSession, onNewSession, onRenameSession, onPinSession, onArchiveSession,
}: SessionActions & {
  sessions: ProjectSessionItem[];
  currentSessionId: string;
  running: ReadonlySet<string>;
  dismissSidebar: () => void;
  onSelectSession: (sessionId: string) => void;
  onNewSession: () => boolean;
}) {
  const t = useT();
  const popup = useClickOpen();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const [alreadyNew, setAlreadyNew] = React.useState(false);
  React.useEffect(() => {
    if (!alreadyNew) return;
    const timer = setTimeout(() => setAlreadyNew(false), 1800);
    return () => clearTimeout(timer);
  }, [alreadyNew]);
  return (
    <Popover bare placement="auto" open={popup.open} onOpenChange={popup.setOpen} trigger={
      <button ref={trigger} data-navigation-manage-chats type="button" aria-haspopup="dialog" aria-expanded={popup.open}
        aria-controls={popup.open ? id : undefined} aria-label={t('projectMenu.manageSessions')} title={t('projectMenu.manageSessions')}
        onClick={event => {
          if (event.detail === 0 && !popup.open) requestAnimationFrame(() => panel.current?.querySelector('input')?.focus());
        }}
        className="grid h-6 w-[22px] place-items-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-pressed)] hover:text-[var(--text)]">
        <History size={14} aria-hidden />
      </button>}>
      {/* the popup menu's card (globals.css .of-menu) */}
      <div ref={panel} id={id} data-conversation-menu role="dialog" aria-label={t('project.sessionHistory')}
        className={menu.historyMenu}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault(); event.stopPropagation(); popup.dismiss(); trigger.current?.focus();
          }
        }}>
        <SessionHistory sessions={sessions} currentSessionId={currentSessionId} running={running}
          onSelectSession={session => { dismissSidebar(); onSelectSession(session); }}
          onRenameSession={onRenameSession} onPinSession={onPinSession} onArchiveSession={onArchiveSession}>
          <button type="button" className={menu.newButton}
            onClick={() => { if (onNewSession()) dismissSidebar(); else setAlreadyNew(true); }}>
            <NewChatIcon size={13} strokeWidth={2} aria-hidden /><span>{t('projectMenu.newSession')}</span>
          </button>
          {alreadyNew ? <div role="status" className={menu.notice}>{t('project.alreadyNew')}</div> : null}
        </SessionHistory>
      </div>
    </Popover>
  );
}

const ROW_BTN = menu.iconButton;

function SessionRow({ item, label, active, running, onSelect, onRenameSession, onPinSession, onArchiveSession }: SessionActions & {
  item: ProjectSessionItem; label: string; active: boolean; running: boolean; onSelect: () => void;
}) {
  const t = useT();
  const [renaming, setRenaming] = React.useState(false);
  const icon = item.pinned ? <Pin size={13} className={menu.rowIcon} /> : <MessageCircle size={13} className={menu.rowIcon} />;
  return (
    <div className={`group ${menu.row} ${active ? menu.active : ''} ${renaming ? menu.editing : ''}`}>
      {renaming ? (
        <>{icon}<TitleInput
          initial={item.title.trim()}
          onDone={(title) => { setRenaming(false); if (title) onRenameSession?.(item.id, title); }}
          className="h-full min-w-0 flex-1 bg-transparent text-[var(--text)] outline-none"
        /></>
      ) : (
        <button type="button" aria-current={active || undefined} onClick={onSelect}
          className={menu.primary}>
          {icon}<span className={menu.rowName}>{label}</span>
        </button>
      )}
      {renaming ? null : (
        <div className={menu.rowActions}>
          {onPinSession && !item.archived ? (
            <Tooltip label={t(item.pinned ? 'projectMenu.unpin' : 'projectMenu.pin')} side="bottom">
              <button type="button" aria-label={t(item.pinned ? 'projectMenu.unpin' : 'projectMenu.pin')} onMouseDown={keepFocus}
                onClick={() => onPinSession(item.id, !item.pinned)} className={ROW_BTN}>
                {item.pinned ? <PinOff size={13} /> : <Pin size={13} />}
              </button>
            </Tooltip>
          ) : null}
          {onRenameSession ? (
            <Tooltip label={t('projectMenu.rename')} side="bottom">
              <button type="button" aria-label={t('projectMenu.rename')} onClick={() => setRenaming(true)} className={ROW_BTN}>
                <Pencil size={13} />
              </button>
            </Tooltip>
          ) : null}
          {onArchiveSession ? (
            <Tooltip label={t(item.archived ? 'projectMenu.unarchive' : 'projectMenu.archive')} side="bottom">
              <button type="button" aria-label={t(item.archived ? 'projectMenu.unarchive' : 'projectMenu.archive')} onMouseDown={keepFocus}
                disabled={running && !item.archived} onClick={() => onArchiveSession(item.id, !item.archived)} className={ROW_BTN}>
                {item.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
              </button>
            </Tooltip>
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * The project's conversations: search, then each that said something, pinned first, then
 * the latest; those archived folded at the foot (opened by the search too).
 */
function SessionHistory({
  sessions,
  currentSessionId,
  running,
  onSelectSession,
  children,
  ...actions
}: SessionActions & {
  sessions: ProjectSessionItem[];
  currentSessionId: string;
  running: ReadonlySet<string>;
  onSelectSession: (sessionId: string) => void;
  children?: React.ReactNode;
}) {
  const t = useT();
  const [query, setQuery] = React.useState('');
  /* folded, unless the conversation shown is one of them */
  const [archivedOpen, setArchivedOpen] = React.useState(() => Boolean(sessions.find((s) => s.id === currentSessionId)?.archived));
  const untitled = t('project.untitledSession');
  const labelOf = (item: ProjectSessionItem) => item.title.trim() || untitled;
  const needle = query.trim().toLowerCase();
  const at = (s: ProjectSessionItem) => Date.parse(s.updatedAt || s.createdAt) || 0;
  const listed = sessions
    .filter((item) => item.turns > 0 && (!needle || labelOf(item).toLowerCase().includes(needle)))
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || at(b) - at(a));
  const live = listed.filter((item) => !item.archived);
  const archived = listed.filter((item) => item.archived);
  const showArchived = archivedOpen || Boolean(needle);

  const row = (item: ProjectSessionItem) => (
    <SessionRow key={item.id} item={item} label={labelOf(item)} active={item.id === currentSessionId}
      running={running.has(item.id)} onSelect={() => onSelectSession(item.id)} {...actions} />
  );

  return (
    <div className="flex min-h-0 flex-col">
      <div className={menu.chatTop}>
        {children}
        <label className={menu.search}>
          <Search size={13} strokeWidth={1.75} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('project.sessionSearchPlaceholder')}
            aria-label={t('project.sessionSearchPlaceholder')}
          />
        </label>
      </div>
      <div className={menu.history}>
        {live.map(row)}
        {!listed.length ? <div className={menu.empty}><MessageCircle size={20} strokeWidth={1.5} /><span>{t(needle ? 'project.sessionHistoryEmpty' : 'project.sessionHistoryNoChats')}</span></div> : null}
        {archived.length ? (
          <>
            <button type="button" aria-expanded={showArchived} onClick={() => setArchivedOpen((open) => !open)}
              className={`${menu.row} ${menu.archivedToggle}`}>
              <ChevronRight size={13} className={`shrink-0 transition ${showArchived ? 'rotate-90' : ''}`} />
              <span className={menu.rowName}>{t('projectMenu.archived')}</span><span className="of-menu-hint">{archived.length}</span>
            </button>
            {showArchived ? archived.map(row) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
