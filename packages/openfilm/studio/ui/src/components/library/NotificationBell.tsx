/**
 * The Community's bell, at its bar's right: how many things are unread (someone followed the person, commented on what
 * they shared, answered their comment), and pressed, the latest of them; each opens what it is about, and is read.
 * No messages: each is about something done in the Community.
 */
import * as React from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { loadNotifications, markNotificationsRead, useNotifications, type CommunityNotification } from '@/lib/community-notifications';
import { openExample, openPlugins, showPluginsLine } from '@/lib/plugins-window';

/* "3 minutes ago", in the person's language */
function ago(iso: string, language: string): string {
  const s = (Date.parse(iso) - Date.now()) / 1000;
  const f = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) {
    if (Math.abs(s) >= size) return f.format(Math.round(s / size), unit);
  }
  return f.format(Math.round(s), 'second');
}

/* what a notification is about, opened: the maker's page, or the thing (a skill's or plugin's page, a pack's, a film) */
function openWhat(n: CommunityNotification) {
  if (n.kind === 'follow' || !n.entry) { showPluginsLine(`author:${n.actor.name}`); return; }
  const [kind, rest] = [n.entry.id.slice(0, n.entry.id.indexOf(':')), n.entry.id.slice(n.entry.id.indexOf(':') + 1)];
  if (kind === 'skill') openPlugins({ line: 'skills', page: rest });
  else if (kind === 'pack') openPlugins({ line: 'assets', page: `pack:${rest}` });
  else if (kind === 'example') { const [owner, name] = rest.split('/'); openExample(n.entry.hosted ? `${owner}.${name}` : name ?? rest); }
}

export function NotificationBell() {
  const t = useT();
  const language = useLanguage();
  const told = useNotifications();
  const [open, setOpen] = React.useState(false);
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return undefined;
    void loadNotifications();
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  /* the sentence in the person's language, who and what in bold */
  const line = (n: CommunityNotification) => {
    const words: Record<string, string> = { '{name}': n.actor.displayName || n.actor.name, '{title}': n.entry?.title ?? '' };
    return t(`notifications.${n.kind}`).split(/(\{name\}|\{title\})/).map((part, i) =>
      part in words ? <b key={i} className="font-semibold">{words[part]}</b> : part);
  };
  return (
    <div ref={box} className="relative flex-none" data-notifications>
      <button type="button" onClick={() => setOpen(!open)} aria-haspopup="dialog" aria-expanded={open} data-notifications-bell={told.unread || undefined}
        aria-label={told.unread ? t('notifications.titleUnread').replace('{n}', String(told.unread)) : t('notifications.title')} title={t('notifications.title')}
        className="relative ml-2 grid h-[30px] w-[30px] place-items-center rounded-[8px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
        <Bell size={16} strokeWidth={1.9} aria-hidden />
        {told.unread ? <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[#ff3b5c] px-1 text-[10px] font-semibold leading-none text-white tabular-nums">{told.unread > 99 ? '99+' : told.unread}</span> : null}
      </button>
      {open ? (
        <div role="dialog" aria-label={t('notifications.title')} data-notifications-panel
          className="absolute right-0 top-[38px] z-50 flex max-h-[min(560px,70vh)] w-[380px] flex-col overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--bg-panel)] shadow-[0_18px_48px_rgba(0,0,0,0.35)]">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
            <b className="text-[14px] font-semibold text-[var(--text)]">{t('notifications.title')}</b>
            {told.unread ? (
              <button type="button" onClick={() => void markNotificationsRead()} className="inline-flex items-center gap-1 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]">
                <CheckCheck size={14} aria-hidden />{t('notifications.allRead')}
              </button>
            ) : null}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {!told.signedIn ? <p className="px-4 py-6 text-[13px] text-[var(--text-muted)]">{t('notifications.signIn')}</p>
              : told.list === null ? <p className="px-4 py-6 text-[13px] text-[var(--text-faint)]">…</p>
                : !told.list.length ? <p className="px-4 py-6 text-[13px] text-[var(--text-muted)]">{t('notifications.none')}</p>
                  : (
                    <ol>
                      {told.list.map((n) => (
                        <li key={n.id}>
                          <button type="button" data-notification={n.kind} data-unread={n.read ? undefined : ''}
                            onClick={() => { setOpen(false); if (!n.read) void markNotificationsRead([n.id]); openWhat(n); }}
                            className={`flex w-full gap-3 px-4 py-3 text-left transition hover:bg-[var(--bg-hover)] ${n.read ? '' : 'bg-[color-mix(in_srgb,#0d99ff_7%,transparent)]'}`}>
                            <span className="h-8 w-8 flex-none overflow-hidden rounded-full">
                              {n.actor.avatar ? <img src={n.actor.avatar} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                                : <span className="grid h-full w-full place-items-center text-[13px] font-semibold text-white" style={{ background: `oklch(0.62 0.13 ${[...n.actor.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)})` }}>{(n.actor.displayName || n.actor.name).slice(0, 1).toUpperCase()}</span>}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-[13px] leading-[18px] text-[var(--text)]">{line(n)}</span>
                              {n.comment ? <span className="mt-0.5 line-clamp-2 block text-[12.5px] leading-[17px] text-[var(--text-muted)]">“{n.comment.excerpt}”</span> : null}
                              <span className="mt-1 block text-[11.5px] text-[var(--text-faint)]">{ago(n.createdAt, language)}</span>
                            </span>
                            {n.read ? null : <span className="mt-1.5 h-2 w-2 flex-none rounded-full bg-[#0d99ff]" aria-label={t('notifications.unread')} />}
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
