/**
 * The bell at the right of the account, at the sidebar's foot: a dot while something is unread, and pressed, a panel
 * beside the sidebar, its foot on the bell's line. Its tabs: All, Activity (people and the person's own work: a follow,
 * a comment, a reply, what became of what they shared) and Updates (OpenFilm's news, a new version waiting). Each opens
 * what it is about and is read; a new version is restarted into from where it is told.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Bell, CheckCheck, CircleAlert, CircleCheck, Download } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { isActivity, loadNotifications, markNotificationsRead, noticesOf, useNotifications, type CommunityNotification, type Notice } from '@/lib/community-notifications';
import { openExample, openPlugins, showPluginsLine, type PluginsLine } from '@/lib/plugins-window';
import { BrandLogo } from './BrandLogo';
import styles from './Notifications.module.css';

type Tab = 'all' | 'activity' | 'updates';

/* "3 minutes ago", in the person's language */
function ago(iso: string, language: string): string {
  const s = (Date.parse(iso) - Date.now()) / 1000;
  if (!Number.isFinite(s)) return '';
  const f = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) {
    if (Math.abs(s) >= size) return f.format(Math.round(s / size), unit);
  }
  return f.format(Math.round(s), 'second');
}

/* what a notification is about, opened: the maker's page, the thing (a skill's or plugin's page, a pack's, a film), one's
   own profile (a review), the news's link */
function openWhat(n: Notice) {
  if (n.kind === 'review') { showPluginsLine('me'); return; }
  if (n.kind === 'update') return;
  if (n.kind === 'news') {
    const link = n.news.link;
    if (!link) return;
    if (link.startsWith('openfilm://community/')) showPluginsLine(link.slice('openfilm://community/'.length) as PluginsLine);
    else if (/^https:\/\//.test(link)) window.open(link, '_blank', 'noopener');
    return;
  }
  if (n.kind === 'follow' || !n.entry) { showPluginsLine(`author:${n.actor.name}`); return; }
  const [kind, rest] = [n.entry.id.slice(0, n.entry.id.indexOf(':')), n.entry.id.slice(n.entry.id.indexOf(':') + 1)];
  if (kind === 'skill') openPlugins({ line: 'skills', page: rest });
  else if (kind === 'pack') openPlugins({ line: 'assets', page: `pack:${rest}` });
  else if (kind === 'example') { const [owner, name] = rest.split('/'); openExample(n.entry.hosted ? `${owner}.${name}` : name ?? rest); }
}

/* a person's picture, or the first letter of their name on a colour of it */
function Face({ actor }: { actor: CommunityNotification['actor'] }) {
  if (actor.avatar) return <img src={actor.avatar} alt="" referrerPolicy="no-referrer" />;
  const hue = [...actor.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return <span className={styles.letter} style={{ background: `oklch(0.62 0.13 ${hue})` }}>{(actor.displayName || actor.name).slice(0, 1).toUpperCase()}</span>;
}

export function NotificationsButton() {
  const t = useT();
  const language = useLanguage();
  const told = useNotifications();
  const { all, unread } = noticesOf(told);
  const [open, setOpen] = React.useState(false);
  const [tab, setTab] = React.useState<Tab>('all');
  const [place, setPlace] = React.useState<{ left: number; bottom: number; height: number } | null>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const placeIt = React.useCallback(() => {
    const box = button.current?.getBoundingClientRect();
    if (!box) return;
    const sidebar = button.current?.closest('[data-project-sidebar]')?.getBoundingClientRect();
    const bottom = Math.max(8, window.innerHeight - box.bottom - 2);
    setPlace({ left: (sidebar?.right ?? box.right) + 8, bottom, height: Math.min(680, window.innerHeight - bottom - 48) });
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
  const shown = all.filter((n) => tab === 'all' || (tab === 'activity') === isActivity(n));
  const wordsOf = (record: Record<string, string>) => record[language] ?? record[language.split('-')[0]] ?? record.en ?? Object.values(record)[0] ?? '';
  /* the sentence in the person's language, who and what in bold */
  const sentence = (key: string, names: Record<string, string>) => t(key).split(/(\{name\}|\{title\}|\{version\})/).map((part, i) =>
    part in names ? <b key={i}>{names[part]}</b> : part);
  const pick = (n: Notice) => {
    if (!n.read) void markNotificationsRead([n.id]);
    if (n.kind === 'update') return;
    setOpen(false);
    openWhat(n);
  };
  const restart = () => { void studioHost?.update?.restart(); };
  const item = (n: Notice) => {
    const unreadDot = n.read ? null : <span className={styles.dot} aria-label={t('notifications.unread')} />;
    if (n.kind === 'news') {
      return (
        <li key={n.id}>
          <button type="button" className={styles.news} data-notification="news" data-unread={n.read ? undefined : ''} onClick={() => pick(n)}>
            <span className={styles.newsHead}><b>{wordsOf(n.news.title)}</b>{unreadDot}</span>
            {wordsOf(n.news.text) ? <span className={styles.newsText}>{wordsOf(n.news.text)}</span> : null}
            {n.news.image ? <img className={styles.newsImage} src={n.news.image} alt="" referrerPolicy="no-referrer" /> : null}
            <span className={styles.when}>{new Date(n.news.from).toLocaleDateString(language, { month: 'short', day: 'numeric' })}</span>
          </button>
        </li>
      );
    }
    const mark = n.kind === 'update' ? <span className={styles.mark}><BrandLogo size={16} /></span>
      : n.kind === 'review' ? <span className={styles.mark} data-tone={n.state === 'approved' ? 'good' : 'bad'}>{n.state === 'approved' ? <CircleCheck size={17} aria-hidden /> : <CircleAlert size={17} aria-hidden />}</span>
        : <span className={styles.face}><Face actor={n.actor} /></span>;
    const line = n.kind === 'update' ? sentence('notifications.updateReady', { '{version}': n.update.version })
      : n.kind === 'review' ? sentence(`notifications.review_${n.state}`, { '{title}': n.title })
        : sentence(`notifications.${n.kind}`, { '{name}': n.actor.displayName || n.actor.name, '{title}': n.entry?.title ?? '' });
    const excerpt = n.kind === 'review' ? (n.state !== 'approved' ? n.note : undefined) : n.kind === 'update' ? undefined : n.comment?.excerpt;
    /* a new version: told, with the way to restart into it (read once the panel showed it) */
    if (n.kind === 'update') {
      return (
        <li key={n.id}>
          <div className={styles.item} data-notification="update" data-unread={n.read ? undefined : ''}>
            {mark}
            <span className={styles.words}>
              <span className={styles.line}>{line}</span>
              <button type="button" className={styles.restart} disabled={n.update.status === 'installing'} onClick={() => { if (!n.read) void markNotificationsRead([n.id]); restart(); }}>
                <Download size={13} aria-hidden />{t('notifications.restart')}
              </button>
            </span>
            {unreadDot}
          </div>
        </li>
      );
    }
    return (
      <li key={n.id}>
        <button type="button" className={styles.item} data-notification={n.kind} data-unread={n.read ? undefined : ''} onClick={() => pick(n)}>
          {mark}
          <span className={styles.words}>
            <span className={styles.line}>{line}</span>
            {excerpt ? <span className={styles.excerpt}>{n.kind === 'review' ? excerpt : `“${excerpt}”`}</span> : null}
            <span className={styles.when}>{ago(n.createdAt, language)}</span>
          </span>
          {unreadDot}
        </button>
      </li>
    );
  };
  const empty = tab === 'updates' ? t('notifications.noneUpdates') : !told.signedIn && tab === 'activity' ? t('notifications.signIn') : t('notifications.none');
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
          style={{ left: place.left, bottom: place.bottom, maxHeight: place.height }}>
          <header className={styles.head}>
            <h2>{t('notifications.title')}</h2>
            {unread ? (
              <button type="button" className={styles.allRead} onClick={() => void markNotificationsRead()} title={t('notifications.allRead')} aria-label={t('notifications.allRead')}>
                <CheckCheck size={16} aria-hidden />
              </button>
            ) : null}
          </header>
          <div className={styles.tabs} role="tablist" aria-label={t('notifications.title')}>
            {(['all', 'activity', 'updates'] as const).map((id) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} data-notifications-tab={id}>
                {t(`notifications.tab_${id}`)}
              </button>
            ))}
          </div>
          <div className={styles.list}>
            {told.list === null && tab !== 'updates' && told.signedIn ? <p className={styles.empty}>…</p>
              : shown.length ? <ol>{shown.map(item)}</ol> : <p className={styles.empty}>{empty}</p>}
          </div>
        </div>, document.body) : null}
    </>
  );
}
