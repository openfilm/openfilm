/**
 * The bell at the right of the account, at the sidebar's foot: a dot while something is unread, and pressed, a panel
 * beside the sidebar, its foot on the bell's line. Its tabs: All, Activity (people and the person's own work: a follow,
 * a comment, a reply, likes on one thing told as one line, OpenFilm featuring what they shared or them, what became of
 * what they shared) and Updates (OpenFilm's news, a new version waiting). Each opens what it is about and is read; a
 * new version is restarted into from where it is told.
 *
 * One size whatever a tab holds (its head and tabs stay put, the list under them
 * scrolls), the title large, the tabs words with the one shown on a raised pill (← and → go between them), each thing
 * told under a hair line, and a tab with nothing a bell and 暂无通知 in its middle.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Bell, CheckCheck, CircleAlert, CircleCheck, Download, Trophy } from 'lucide-react';
import { socialWords } from '@/i18n/social';
import { extended, useOwner } from './library/social/store';
import type { Draft } from './library/social/model';
import { useLanguage, useT } from '@/i18n';
import { inLanguage, openActivity } from '@/lib/activities';
import { studioHost } from '@/lib/host';
import { isActivity, loadNotifications, markNotificationsRead, noticesOf, useNotifications, type CommunityNotification, type Notice } from '@/lib/community-notifications';
import { ago } from '@/lib/relative-time';
import { openExample, openPlugins, showPluginsLine, type PluginsLine } from '@/lib/plugins-window';
import { reviewNote } from '@/lib/community-review';
import { useCommunityService } from '@/lib/community-service';
import { BrandLogo } from './BrandLogo';
import { eventDestination } from '../../../../src/community-event.mjs';
import styles from './Notifications.module.css';

type Tab = 'all' | 'activity' | 'updates';
const TABS: readonly Tab[] = ['all', 'activity', 'updates'];
/** the panel's height: the same for every tab, less in a short window */
const PANEL_HEIGHT = 600;
/** a line of the panel: one thing told, or the likes on one thing (the latest first, and how many more) */
interface Row { notice: Notice; ids: string[]; others: number; read: boolean }

/* the likes on one thing as one line, where the latest of them is; the rest as they are */
function rowsOf(list: Notice[]): Row[] {
  const rows: Row[] = [];
  const likes = new Map<string, Row>();
  for (const n of list) {
    const on = n.kind === 'like' ? n.entry?.id : undefined;
    const had = on ? likes.get(on) : undefined;
    if (had) { had.ids.push(n.id); had.others += 1; had.read &&= n.read; continue; }
    const row = { notice: n, ids: [n.id], others: 0, read: n.read };
    if (on) likes.set(on, row);
    rows.push(row);
  }
  return rows;
}

/* what a notification is about, opened: the maker's page, the thing (a skill's or plugin's page, a pack's, a film), the
   work a review is of in the creator studio's 作品管理 (its note, its versions, what to do next), the news's link */
function openWhat(n: Notice) {
  if (n.kind === 'review') { showPluginsLine('publish', n.work ?? null); return; }
  if (n.kind === 'featured' && !n.entry) { showPluginsLine('me'); return; }
  if (n.kind === 'update') return;
  if (n.kind === 'award' || n.kind === 'contest') { const at = n.award ?? n.contest; if (at) openActivity(at.activity); return; }
  if (n.kind === 'news') {
    if (n.news.activity) { openActivity(n.news.id); return; }
    const link = n.news.link;
    if (!link) return;
    if (n.news.popup && (!eventDestination(link) || !n.news.until || n.news.until < new Date().toISOString().slice(0, 10))) return;
    if (link.startsWith('openfilm://community/')) openPlugins({ line: link.slice('openfilm://community/'.length) as PluginsLine });
    else if (/^https:\/\//.test(link)) window.open(link, '_blank', 'noopener');
    return;
  }
  if (n.kind === 'follow' || !n.entry) { showPluginsLine(`author:${n.actor.name}`); return; }
  const [kind, rest] = [n.entry.id.slice(0, n.entry.id.indexOf(':')), n.entry.id.slice(n.entry.id.indexOf(':') + 1)];
  // Community entries use the same prefix for skills, plugins and connectors. Their detail page resolves the uid.
  if (kind === 'skill') openPlugins({ page: rest });
  else if (kind === 'pack') openPlugins({ page: `pack:${rest}` });
  else if (kind === 'example') { const [owner, name] = rest.split('/'); openExample(n.entry.hosted ? `${owner}.${name}` : name ?? rest); }
}

/* a person's picture, or the first letter of their name on a colour of it */
function Face({ actor }: { actor: CommunityNotification['actor'] }) {
  if (actor.avatar) return <img src={actor.avatar} alt="" referrerPolicy="no-referrer" />;
  const hue = [...actor.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return <span className={styles.letter} style={{ background: `oklch(0.62 0.13 ${hue})` }}>{(actor.displayName || actor.name).slice(0, 1).toUpperCase()}</span>;
}

// Pending handoffs live only on this computer. Check when the panel opens, without adding an unread badge.
function usePendingPosts(open: boolean) {
  const owner = useOwner();
  const [pending, setPending] = React.useState<{ owner: string; rows: Draft[] }>();
  React.useEffect(() => {
    if (!open || owner === 'local' || !studioHost?.social || !extended(owner)) return;
    let active = true;
    void studioHost.social.load(owner).then(records => {
      if (!active) return;
      const rows = Object.entries(records).filter(([key]) => key !== 'accounts')
        .map(([, data]) => JSON.parse(data) as Draft).filter(d => d.targets.some(x => x.status === 'checking'));
      setPending({ owner, rows });
    }).catch(() => {});
    return () => { active = false; setPending(undefined); };
  }, [open, owner]);
  return pending?.owner === owner ? pending.rows : [];
}

export function NotificationsButton() {
  const t = useT();
  const language = useLanguage();
  const told = useNotifications();
  const service = useCommunityService();
  const { all, unread } = noticesOf(told);
  const [open, setOpen] = React.useState(false);
  const pending = usePendingPosts(open);
  const s = socialWords(language);
  const [tab, setTab] = React.useState<Tab>('all');
  const [place, setPlace] = React.useState<{ left: number; bottom: number; height: number } | null>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const ids = React.useId();
  const placeIt = React.useCallback(() => {
    const box = button.current?.getBoundingClientRect();
    if (!box) return;
    const sidebar = button.current?.closest('[data-project-sidebar]')?.getBoundingClientRect();
    const bottom = Math.max(8, window.innerHeight - box.bottom - 2);
    /* against the sidebar, over its edge's line: no gap between them */
    setPlace({ left: sidebar ? sidebar.right - 1 : box.right + 8, bottom, height: Math.min(PANEL_HEIGHT, window.innerHeight - bottom - 48) });
  }, []);
  React.useEffect(() => {
    if (!open) return undefined;
    void loadNotifications();
    placeIt();
    const away = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!panel.current?.contains(at) && !button.current?.contains(at)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    window.addEventListener('resize', placeIt);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); window.removeEventListener('resize', placeIt); };
  }, [open, placeIt]);
  const rowsIn = (id: Tab) => rowsOf(all.filter((n) => id === 'all' || (id === 'activity') === isActivity(n)));
  const shown = rowsIn(tab);
  /* another tab: its list from its top */
  const pickTab = (id: Tab) => { setTab(id); if (list.current) list.current.scrollTop = 0; };
  const tabKeys = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + by + TABS.length) % TABS.length]!;
    pickTab(next);
    document.getElementById(`${ids}-tab-${next}`)?.focus();
  };
  const wordsOf = (record: Record<string, string>) => record[language] ?? record[language.split('-')[0]] ?? record.en ?? Object.values(record)[0] ?? '';
  /* the sentence in the person's language, who and what in bold */
  const sentence = (key: string, names: Record<string, string>) => t(key).split(/(\{name\}|\{title\}|\{version\}|\{n\})/).map((part, i) =>
    part === '{n}' ? names[part] : part in names ? <b key={i}>{names[part]}</b> : part);
  const pick = (row: Row) => {
    if (!row.read) void markNotificationsRead(row.ids);
    if (row.notice.kind === 'update') return;
    setOpen(false);
    openWhat(row.notice);
  };
  const restart = () => { void studioHost?.update?.restart(); };
  const item = (row: Row) => {
    const n = row.notice;
    const unreadDot = row.read ? null : <span className={styles.dot} aria-label={t('notifications.unread')} />;
    if (n.kind === 'news') {
      return (
        <li key={n.id}>
          <button type="button" className={styles.news} data-notification="news" data-unread={row.read ? undefined : ''} onClick={() => pick(row)}>
            <span className={styles.newsHead}><b>{wordsOf(n.news.title)}</b>{unreadDot}</span>
            {wordsOf(n.news.text) ? <span className={styles.newsText}>{wordsOf(n.news.text)}</span> : null}
            {!n.news.popup && n.news.image ? <img className={styles.newsImage} src={n.news.image} alt="" referrerPolicy="no-referrer" /> : null}
            <span className={styles.when}>{new Date(n.news.from).toLocaleDateString(language, { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>
          </button>
        </li>
      );
    }
    const mark = n.kind === 'contest' && n.contest?.outcome === 'returned' ? <span className={styles.mark} data-tone="bad"><CircleAlert size={17} aria-hidden /></span>
      : n.kind === 'award' || n.kind === 'contest' ? <span className={styles.mark}><Trophy size={17} strokeWidth={1.8} aria-hidden /></span> : n.kind === 'update' || n.kind === 'featured' ? <span className={styles.mark}><BrandLogo size={16} /></span>
      : n.kind === 'review' ? <span className={styles.mark} data-tone={n.state === 'approved' ? 'good' : 'bad'}>{n.state === 'approved' ? <CircleCheck size={17} aria-hidden /> : <CircleAlert size={17} aria-hidden />}</span>
        : <span className={styles.face}><Face actor={n.actor} /></span>;
    const line = n.kind === 'update' ? sentence(n.update.manual ? 'update.cardTitle' : 'notifications.updateReady', { '{version}': n.update.version })
      : n.kind === 'review' ? sentence(`notifications.review_${n.state}`, { '{title}': n.title })
        : n.kind === 'award' ? sentence('notifications.award', { '{title}': inLanguage(n.award?.title ?? {}, language), '{n}': new Intl.NumberFormat(language).format(n.award?.credits ?? 0) })
        : n.kind === 'contest' ? sentence(`notifications.contest_${n.contest?.outcome === 'returned' ? 'returned' : 'selected'}`, { '{title}': inLanguage(n.contest?.title ?? {}, language) })
        : n.kind === 'featured' ? sentence(n.entry ? 'notifications.featured' : 'notifications.featuredMaker', { '{title}': n.entry?.title ?? '' })
          : sentence(n.kind === 'like' && row.others ? 'notifications.likeMore' : `notifications.${n.kind}`,
            { '{name}': n.actor.displayName || n.actor.name, '{title}': n.entry?.title ?? '', '{n}': new Intl.NumberFormat(language).format(row.others) });
    const excerpt = n.kind === 'review' ? (n.state !== 'approved' && n.note ? reviewNote(n.note, t).summary : undefined) : n.kind === 'contest' ? n.contest?.note : n.kind === 'update' ? undefined : n.comment?.excerpt;
    /* a new version: told, with the way to restart into it (read once the panel showed it) */
    if (n.kind === 'update') {
      return (
        <li key={n.id}>
          <div className={styles.item} data-notification="update" data-unread={row.read ? undefined : ''}>
            {mark}
            <span className={styles.words}>
              <span className={styles.line}>{line}</span>
              <button type="button" className={styles.restart} disabled={n.update.status === 'installing'} onClick={() => { if (!n.read) void markNotificationsRead([n.id]); restart(); }}>
                <Download size={13} aria-hidden />{t(n.update.manual ? 'update.download' : 'notifications.restart')}
              </button>
            </span>
            {unreadDot}
          </div>
        </li>
      );
    }
    return (
      <li key={n.id}>
        <button type="button" className={styles.item} data-notification={n.kind} data-unread={row.read ? undefined : ''} onClick={() => pick(row)}>
          {mark}
          <span className={styles.words}>
            <span className={styles.line}>{line}</span>
            {excerpt ? <span className={styles.excerpt}>{n.kind === 'review' || n.kind === 'contest' ? excerpt : `“${excerpt}”`}</span> : null}
            <span className={styles.when}>{ago(n.createdAt, language)}</span>
          </span>
          {unreadDot}
        </button>
      </li>
    );
  };
  const posts = tab === 'updates' ? [] : pending.flatMap(d => d.targets.filter(x => x.status === 'checking').map(x =>
    <li key={d.id + x.account.id}>
      <button type="button" className={styles.news} data-notification="social" onClick={() => {
        setOpen(false);
        openPlugins({ line: 'studio', sub: ['social', 'review', d.id, x.account.id].join(':') });
      }}>
        <span className={styles.newsHead}><b>{[s(x.account.platform), x.account.label, s('checking')].filter(Boolean).join(' · ')}</b></span>
        <span className={styles.newsText}>{x.overrides.title || d.source.name}</span>
      </button>
    </li>));
  const empty = tab === 'updates' ? t('notifications.none') : service === 'unavailable' && tab === 'activity' ? t('notifications.noCommunity')
    : !told.signedIn && tab === 'activity' ? t('notifications.signIn') : t('notifications.none');
  const label = unread ? t('notifications.titleUnread').replace('{n}', String(unread)) : t('notifications.title');
  return (
    <>
      <button ref={button} type="button" className={styles.bell} onClick={() => setOpen(!open)} aria-haspopup="dialog" aria-expanded={open}
        aria-label={label} title={t('notifications.title')} data-notifications-bell={unread || undefined}>
        <Bell size={16} strokeWidth={1.8} aria-hidden />
        {unread ? <span className={styles.bellDot} aria-hidden /> : null}
      </button>
      {open && place ? createPortal(
        <div ref={panel} role="dialog" aria-label={t('notifications.title')} className={styles.panel} data-notifications-panel
          style={{ left: place.left, bottom: place.bottom, height: place.height }}>
          <header className={styles.head}>
            <h2>{t('notifications.title')}</h2>
            {/* while something is unread (the head is one height either way) */}
            {unread ? (
              <button type="button" className={styles.allRead} onClick={() => void markNotificationsRead()} title={t('notifications.allRead')} aria-label={t('notifications.allRead')}>
                <CheckCheck size={16} aria-hidden />
              </button>
            ) : null}
          </header>
          <div className={styles.tabs} role="tablist" aria-label={t('notifications.title')}>
            {TABS.map((id) => (
              <button key={id} id={`${ids}-tab-${id}`} type="button" role="tab" aria-selected={tab === id} aria-controls={`${ids}-list`} tabIndex={tab === id ? 0 : -1}
                onClick={() => pickTab(id)} onKeyDown={tabKeys} data-notifications-tab={id}>
                {t(`notifications.tab_${id}`)}
              </button>
            ))}
          </div>
          <div ref={list} id={`${ids}-list`} role="tabpanel" aria-labelledby={`${ids}-tab-${tab}`} className={styles.list}>
            {!posts.length && told.list === null && tab !== 'updates' && told.signedIn ? (
              /* read for the first time on this computer: the rows' shape while they come */
              <div className={styles.ghosts} aria-busy="true">{[0, 1, 2, 3].map((n) => <div key={n} className={styles.ghost}><i /><span><b /><b /></span></div>)}</div>
            ) : posts.length || shown.length ? <ol>{posts}{shown.map((row) => item(row))}</ol> : (
              <div className={styles.empty}>
                <Bell size={28} strokeWidth={1.6} aria-hidden />
                <p>{empty}</p>
              </div>
            )}
          </div>
        </div>, document.body) : null}
    </>
  );
}
