/**
 * A project's conversations as a page of the desktop sidebar (components/SidePage), opened from the project's More
 * (Archived conversations), on its Archived tab: those put away are not in the sidebar, here they are. Two tabs, the
 * conversations and those archived, each with how many; the search at the right. A row is its name and when it was
 * last talked in; pointed at, what can be done with it takes the time's place: an archived one put back or deleted (asked
 * first), one not archived put away. A click opens it, in its project's tab, and the page goes.
 *
 * Read as the sidebar reads them (the chat that has them open, else the record on disk) and read again when another
 * tab's chat changes them.
 */
import * as React from 'react';
import { Archive, ArchiveRestore, ChevronRight, MessageSquare, Trash2 } from 'lucide-react';
import { api } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { studioHost, type HostConversationList } from '@/lib/host';
import { ago } from './library/CommunitySocial';
import { ConfirmDialog } from './ConfirmDialog';
import { SidePageBar, SidePageFrame, SidePageHead, SidePageSearch, SidePageToolbar } from './SidePage';
import { Tooltip } from './Tooltip';
import styles from './ArchivedChats.module.css';

type Tab = 'chats' | 'archived';

export function ArchivedChats({ projectId, onLeave }: { projectId: string; onLeave: () => void }) {
  const t = useT();
  const language = useLanguage();
  const bridge = studioHost?.conversations;
  const [chats, setChats] = React.useState<HostConversationList | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [asked, setAsked] = React.useState(0);
  const [name, setName] = React.useState('');
  const [tab, setTab] = React.useState<Tab>('archived');
  const [query, setQuery] = React.useState('');
  const [deleting, setDeleting] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    void api.projects().then(rows => { if (live) setName(rows.find(row => row.id === projectId)?.name || t('project.untitled')); }, () => {});
    return () => { live = false; };
  }, [projectId, t]);
  React.useEffect(() => {
    if (!bridge) return;
    let live = true;
    let fresh = false;
    const sync = () => {
      const now = bridge.get();
      if (now?.projectId === projectId) { fresh = true; setFailed(false); setChats(now); }
    };
    const stop = bridge.subscribe(sync);
    const stopTold = bridge.onChanged?.(changed => { if (changed === projectId && bridge.get()?.projectId !== projectId) setAsked(n => n + 1); });
    sync();
    if (!fresh) void bridge.list(projectId).then(list => { if (live && !fresh) { setFailed(false); setChats(list); } }, () => { if (live && !fresh) setFailed(true); });
    return () => { live = false; stop(); stopTold?.(); };
  }, [bridge, projectId, asked]);
  React.useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(timer);
  }, [error]);

  const change = async (id: string, edit: { archived?: boolean; deleted?: true }) => {
    try {
      const ok = await bridge?.edit?.(projectId, id, edit);
      if (ok === false) setError(t(edit.deleted ? 'desktopNavigation.deleteRunning' : edit.archived ? 'desktopNavigation.archiveRunning' : 'desktopNavigation.editFailed'));
    } catch {
      setError(t(edit.deleted ? 'desktopNavigation.deleteFailed' : 'desktopNavigation.editFailed'));
    }
    if (bridge?.get()?.projectId !== projectId) setAsked(n => n + 1);
  };
  const open = async (id: string) => {
    try {
      const opened = await bridge?.open(projectId, id);
      if (opened === false) setError(t('desktopNavigation.openChatFailed'));
      else onLeave();
    } catch {
      setError(t('desktopNavigation.openChatFailed'));
    }
  };

  const all = chats?.sessions.filter(session => !session.draftOnly) ?? [];
  const counts = { chats: all.filter(s => !s.archived).length, archived: all.filter(s => s.archived).length };
  const needle = query.trim().toLocaleLowerCase();
  const titleOf = (s: (typeof all)[number]) => s.title || t('desktopNavigation.newChat');
  const rows = all
    .filter(s => (tab === 'archived') === Boolean(s.archived) && (!needle || titleOf(s).toLocaleLowerCase().includes(needle)))
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  const canEdit = Boolean(bridge?.edit);

  const empty = failed ? t('desktopNavigation.loadChatsFailed')
    : needle ? t('desktopNavigation.chatsNoMatch')
      : tab === 'archived' ? t('desktopNavigation.chatsNoneArchived') : t('desktopNavigation.chatsNone');

  return <SidePageFrame kind="chats" data={{ 'data-archived-chats': projectId }}>
    <SidePageBar><nav className="side-page-way" aria-label={t('projectBrowser.path')}>
      <span>{name}</span><ChevronRight size={13} aria-hidden /><span aria-current="page">{t('desktopNavigation.chatsTitle')}</span>
    </nav></SidePageBar>
    <div className={styles.scroll}>
      <SidePageHead title={<span>{t('desktopNavigation.chatsTitle')}</span>} note={name ? t('desktopNavigation.chatsNote').replace('{name}', name) : undefined} />
      <SidePageToolbar>
        <div className={styles.tabs} role="tablist" aria-label={t('desktopNavigation.chatsTitle')}>
          {(['chats', 'archived'] as const).map(id => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} data-chats-tab={id} onClick={() => setTab(id)}>
              {t(id === 'chats' ? 'desktopNavigation.chatsActive' : 'desktopNavigation.archived')}
              {counts[id] > 0 && <small>{counts[id]}</small>}
            </button>
          ))}
        </div>
        <span className="side-page-fill" />
        <SidePageSearch value={query} onChange={setQuery} placeholder={t('desktopNavigation.chatsSearch')} />
      </SidePageToolbar>
      <div className={styles.list} role="list">
        {chats && !rows.length && <div className={styles.empty} role="status">
          <MessageSquare size={22} strokeWidth={1.5} aria-hidden />
          <span>{empty}</span>
          {tab === 'archived' && !needle && !failed && <small>{t('desktopNavigation.chatsArchivedHow')}</small>}
        </div>}
        {rows.map(session => {
          const light = session.state ?? (session.unread ? 'done' : null);
          return <div key={session.id} role="listitem" className={styles.row} data-chat-row={session.id}>
            <button type="button" className={styles.open} onClick={() => void open(session.id)}>
              <span className={styles.title}>{titleOf(session)}</span>
              {light && <span className={styles.light} data-light={light} aria-hidden />}
              <span className={styles.when}>{session.updatedAt ? ago(session.updatedAt, language) : ''}</span>
            </button>
            {canEdit && <span className={styles.actions}>
              {session.archived ? <>
                <button type="button" className={styles.quiet} data-chat-unarchive={session.id} onClick={() => void change(session.id, { archived: false })}>
                  <ArchiveRestore size={14} aria-hidden />{t('desktopNavigation.unarchive')}
                </button>
                <Tooltip label={t('desktopNavigation.delete')}>
                  <button type="button" className={styles.icon} data-chat-delete={session.id} aria-label={t('desktopNavigation.delete')} onClick={() => setDeleting(session.id)}>
                    <Trash2 size={14} aria-hidden />
                  </button>
                </Tooltip>
              </> : <Tooltip label={t('desktopNavigation.archive')}>
                <button type="button" className={styles.icon} data-chat-archive={session.id} aria-label={t('desktopNavigation.archive')}
                  disabled={session.state === 'running' || session.state === 'waiting'} onClick={() => void change(session.id, { archived: true })}>
                  <Archive size={14} aria-hidden />
                </button>
              </Tooltip>}
            </span>}
          </div>;
        })}
      </div>
      {error && <p role="status" className={styles.error}>{error}</p>}
    </div>
    <ConfirmDialog open={deleting !== null} danger
      title={t('desktopNavigation.deleteTitle')} description={t('desktopNavigation.deleteBody')}
      confirmLabel={t('desktopNavigation.delete')} cancelLabel={t('confirm.cancel')}
      onCancel={() => setDeleting(null)}
      onConfirm={() => { const id = deleting; setDeleting(null); if (id) void change(id, { deleted: true }); }} />
  </SidePageFrame>;
}
