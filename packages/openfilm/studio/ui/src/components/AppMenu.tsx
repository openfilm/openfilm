/**
 * The app menu opens on click: Settings; the Community window, in Studio in a browser only (the app opens it from the
 * chat's button); where people talk (OpenFilm's groups and its maker's accounts), a flyout that opens on hover like the model menu;
 * feedback; a star.
 *
 * As the account's menu (the sidebar's foot, the account button), it opens on who the person is: their picture and
 * name, their name in the Community and UID (copied with a click), and the way to their page there, or to make one;
 * then what they shared (how many are in review) and what they saved; then the rest, and signing in or out.
 */
import React from 'react';
import { Bookmark, ChevronRight, ChevronsUpDown, Copy, LogIn, LogOut, MessageSquare, Settings2, Star, Upload, UserRound, Users } from 'lucide-react';
import { COMMUNITY_ICON as Community } from './feature-kinds';
import { useLanguage, useT } from '@/i18n';
import { useClickOpen } from '@/lib/click-open';
import { studioHost } from '@/lib/host';
import { menuStep } from '@/lib/menu-position';
import { openPlugins } from '@/lib/plugins-window';
import { communityChannels, CREATOR_CHANNELS, CREATOR_HANDLE, PRODUCT_LINKS } from '@/lib/product-links';
import { shareApi, type CommunityProfile } from '@/lib/community-share';
import { useOpenFilmAccount, useProviders } from '@/lib/providers';
import { BrandLogo } from './BrandLogo';
import { Popover } from './Popover';
import { SocialLogo, type SocialPlatform } from './SocialLogo';
import { Tooltip } from './Tooltip';
import { Toast, useToast } from './Toast';
import { Avatar } from './settings/AccountGroup';
import type { SettingsSection } from './settings/SettingsModal';
import styles from './AppMenu.module.css';

// Match the composer's side menus, including time to cross the small gap.
const SIDE_GAP = 2;
const SIDE_CLOSE_MS = 120;

function AccountMark({ sidebar }: { sidebar: boolean }) {
  const t = useT();
  const { own } = useOpenFilmAccount();
  const name = own?.profile?.name || own?.account;
  const avatar = name || own?.profile?.avatar
    ? <Avatar src={own?.profile?.avatar} name={name ?? ''} size={sidebar ? 28 : 24} />
    : <UserRound size={sidebar ? 16 : 14} aria-hidden />;
  if (!sidebar) return avatar;
  return <>
    <span className={styles.sidebarAvatar}>{avatar}</span>
    <span className={styles.sidebarName}>{name || t('settings.account.local')}</span>
    <ChevronsUpDown size={13} className={styles.sidebarChevron} aria-hidden />
  </>;
}

export function AppMenu({ onSettings, account = false, sidebar = false }: { onSettings: (section: SettingsSection) => void; account?: boolean; sidebar?: boolean }) {
  const t = useT();
  const language = useLanguage();
  const popup = useClickOpen();
  const toast = useToast();
  const [community, setCommunity] = React.useState(false);
  const [position, setPosition] = React.useState<{ left: number; top: number } | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const communityTrigger = React.useRef<HTMLButtonElement>(null);
  const flyout = React.useRef<HTMLDivElement>(null);
  const closeTimer = React.useRef<number | null>(null);
  const focused = React.useRef(false);
  const id = React.useId();
  const chinese = language === 'zh-CN';
  const socials = CREATOR_CHANNELS.filter(channel => chinese || channel.id === 'instagram' || channel.id === 'youtube');

  const stopTimer = React.useCallback(() => {
    if (closeTimer.current !== null) { window.clearTimeout(closeTimer.current); closeTimer.current = null; }
  }, []);
  React.useEffect(() => {
    if (!popup.open) { stopTimer(); setCommunity(false); focused.current = false; }
  }, [popup.open, stopTimer]);
  React.useEffect(() => stopTimer, [stopTimer]);

  const items = (inside: HTMLElement | null) => Array.from(inside?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? []);
  const focusItem = (row: HTMLElement | undefined) => { row?.focus({ preventScroll: true }); row?.scrollIntoView({ block: 'nearest' }); };
  const focus = (sub = false, last = false) => requestAnimationFrame(() => {
    const rows = items(sub ? flyout.current : panel.current);
    focusItem(rows[last ? rows.length - 1 : 0]);
  });
  const focusPanel = (sub = false) => requestAnimationFrame(() => (sub ? flyout.current : panel.current)?.focus({ preventScroll: true }));
  const dismiss = (restore = false) => {
    stopTimer(); setCommunity(false); popup.dismiss();
    if (restore) trigger.current?.focus({ preventScroll: true });
    focused.current = false;
  };
  const closeCommunity = (restore = false) => {
    stopTimer(); setCommunity(false);
    if (restore) communityTrigger.current?.focus({ preventScroll: true });
  };
  const hideCommunitySoon = () => {
    stopTimer();
    closeTimer.current = window.setTimeout(() => { closeTimer.current = null; setCommunity(false); }, SIDE_CLOSE_MS);
  };
  const openCommunity = (enter = false) => {
    stopTimer(); setCommunity(true);
    if (enter) { popup.setOpen(true); focus(true); }
  };

  React.useLayoutEffect(() => {
    if (!community || !popup.open) { setPosition(null); return; }
    const place = () => {
      const parent = panel.current?.getBoundingClientRect();
      const row = communityTrigger.current?.getBoundingClientRect();
      const child = flyout.current?.getBoundingClientRect();
      if (!parent || !row || !child) return;
      const edge = 8, gap = SIDE_GAP;
      let left = parent.right + gap;
      let top = row.top - 4;
      if (left + child.width > window.innerWidth - edge) {
        if (parent.left - gap - child.width >= edge) left = parent.left - gap - child.width;
        else { left = parent.left; top = parent.bottom + gap; }
      }
      left = Math.max(edge, Math.min(left, window.innerWidth - edge - child.width));
      top = Math.max(edge, Math.min(top, window.innerHeight - edge - child.height));
      setPosition({ left: left - parent.left, top: top - parent.top });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [community, popup.open, language]);

  const onKeyDown = (event: React.KeyboardEvent, sub = false) => {
    if (event.key === 'Tab') { dismiss(); return; }
    if (sub && event.key === 'ArrowLeft') { event.preventDefault(); event.stopPropagation(); closeCommunity(true); return; }
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    if (event.key === 'ArrowRight' && !sub) return;
    event.preventDefault(); event.stopPropagation();
    const rows = items(sub ? flyout.current : panel.current);
    const current = rows.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
      : menuStep(current, event.key === 'ArrowUp' ? -1 : 1, rows.length);
    focusItem(rows[next]);
  };
  const onBlur = (event: React.FocusEvent) => {
    const next = event.relatedTarget as Node | null;
    if (next && !panel.current?.contains(next) && !flyout.current?.contains(next) && next !== trigger.current) dismiss();
  };
  const link = (label: string, href: string, icon: React.ReactNode) => (
    <a role="menuitem" tabIndex={-1} href={href} target="_blank" rel="noreferrer" onMouseEnter={hideCommunitySoon} onFocus={() => closeCommunity()} onClick={() => dismiss(true)} className={styles.row}>
      <span className={styles.icon} aria-hidden>{icon}</span><span className={styles.label}>{t(label)}</span>
    </a>
  );
  const social = (channel: { id: SocialPlatform; href: string }) => {
    const name = channel.id === 'github' ? 'GitHub' : channel.id === 'discord' ? 'Discord' : t(`appMenu.social.${channel.id}`);
    return <Tooltip key={channel.id} label={name} side="bottom">
      <a role="menuitem" tabIndex={-1} className={styles.logo} aria-label={name} href={channel.href} target="_blank" rel="noreferrer" onClick={() => dismiss(true)}>
        <SocialLogo platform={channel.id} />
      </a>
    </Tooltip>;
  };
  const weChat = (group = false) => {
    const label = t(group ? 'appMenu.weChatGroup' : 'appMenu.weChatCopy').replace('{handle}', CREATOR_HANDLE);
    return <Tooltip label={label} side="bottom">
      <button type="button" role="menuitem" tabIndex={-1} className={styles.logo} aria-label={label} onClick={async () => {
        try {
          await navigator.clipboard.writeText(CREATOR_HANDLE);
          toast.show(t(group ? 'appMenu.weChatGroupCopied' : 'appMenu.weChatCopied').replace('{handle}', CREATOR_HANDLE));
        } catch {
          if (group) toast.show(t('appMenu.weChatGroupHint').replace('{handle}', CREATOR_HANDLE));
          else toast.showError(t('appMenu.weChatCopyFailed').replace('{handle}', CREATOR_HANDLE));
        }
      }}><SocialLogo platform="wechat" /></button>
    </Tooltip>;
  };

  const showsAccount = sidebar || account;
  const menuLabel = t(showsAccount ? 'settings.account.group' : 'project.appMenu');
  const row = (key: string, icon: React.ReactNode, label: string, run: () => void, end?: React.ReactNode) => (
    <button key={key} type="button" role="menuitem" tabIndex={-1} className={styles.row} data-account-row={key} onMouseEnter={hideCommunitySoon} onFocus={() => closeCommunity()} onClick={() => { dismiss(true); run(); }}>
      <span className={styles.icon} aria-hidden>{icon}</span><span className={styles.label}>{label}</span>{end}
    </button>
  );
  return <><Popover block={sidebar} placement={sidebar ? 'top' : account ? 'bottom' : 'auto'} clampToViewport={showsAccount} open={popup.open} onOpenChange={(next) => { if (next) popup.setOpen(true); else dismiss(focused.current); }} layer={10060}
    onEscapeKeyDown={(event) => { event.stopPropagation(); if (community) closeCommunity(focused.current); else dismiss(focused.current); }}
    trigger={<button ref={trigger} data-account-trigger={showsAccount || undefined} data-sidebar-account={sidebar || undefined} type="button" aria-label={menuLabel} title={showsAccount ? menuLabel : undefined} aria-haspopup="menu" aria-expanded={popup.open} aria-controls={popup.open ? id : undefined}
      onClick={(event) => { event.stopPropagation(); popup.toggle(); if (!popup.open) { if (event.detail === 0) focus(); else focusPanel(); } }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault(); event.stopPropagation(); popup.setOpen(true); focus(false, event.key === 'ArrowUp');
      }}
      className={sidebar ? styles.sidebarAccount : account ? styles.accountTrigger : `flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${popup.open ? 'bg-[var(--bg-hover)] text-[var(--text)]' : ''}`}>
      {showsAccount ? <AccountMark sidebar={sidebar} /> : <BrandLogo size={15} />}
    </button>}>
    <div ref={panel} id={id} data-app-menu role="menu" tabIndex={-1} aria-label={menuLabel}
      onMouseLeave={hideCommunitySoon} onKeyDown={(event) => onKeyDown(event)} onFocusCapture={() => { focused.current = true; }} onBlur={onBlur} className={`${styles.menu} ${showsAccount ? styles.accountMenu : ''}`}>
      {showsAccount && popup.open ? <AccountHead onPick={() => dismiss(true)} onCopied={(text) => toast.show(text)} row={row} /> : null}
      <button type="button" role="menuitem" tabIndex={-1} className={styles.row} onMouseEnter={hideCommunitySoon} onFocus={() => closeCommunity()} onClick={() => { dismiss(true); onSettings('general'); }}>
        <Settings2 size={15} className={styles.icon} aria-hidden /><span className={styles.label}>{t('settings.title')}</span>
      </button>
      {/* in the app the Community opens from the chat's Add menu (+); Studio in a browser has no chat: here */}
      {studioHost ? null : (
        <button type="button" role="menuitem" tabIndex={-1} className={styles.row} onMouseEnter={hideCommunitySoon} onFocus={() => closeCommunity()} onClick={() => { dismiss(true); openPlugins(); }}>
          <Community size={15} className={styles.icon} aria-hidden /><span className={styles.label}>{t('assetDrawer.pluginsWindow')}</span>
        </button>
      )}
      <button ref={communityTrigger} type="button" role="menuitem" tabIndex={-1} aria-haspopup="menu" aria-expanded={community} aria-controls={community ? `${id}-community` : undefined}
        className={`${styles.row} ${community ? styles.active : ''}`}
        onMouseEnter={() => openCommunity()} onMouseLeave={hideCommunitySoon}
        onKeyDown={(event) => { if (event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); openCommunity(true); } }} onClick={(event) => { openCommunity(event.detail === 0); if (event.detail > 0) focusPanel(true); }}>
        <Users size={15} className={styles.icon} aria-hidden /><span className={styles.label}>{t('appMenu.community')}</span><ChevronRight size={12} className={styles.end} aria-hidden />
      </button>
      {link('appMenu.feedback', PRODUCT_LINKS.feedback, <MessageSquare size={15} />)}
      {link('appMenu.star', PRODUCT_LINKS.github, <Star size={15} />)}
      {showsAccount ? <AccountFoot row={row} /> : null}
    </div>
    {community ? <div ref={flyout} id={`${id}-community`} data-community-menu role="menu" tabIndex={-1} aria-label={t('appMenu.community')}
      className={styles.flyout} style={{ left: position?.left ?? `calc(100% + ${SIDE_GAP}px)`, top: position?.top ?? 0, visibility: position ? 'visible' : 'hidden' }}
      onMouseEnter={() => openCommunity()} onMouseLeave={hideCommunitySoon}
      onFocusCapture={() => { focused.current = true; popup.setOpen(true); }} onKeyDown={(event) => onKeyDown(event, true)} onBlur={onBlur}>
      <div className={styles.communityGroup} role="group" aria-label={t('appMenu.officialCommunity')}>
        <p className={styles.groupLabel}>{t('appMenu.officialCommunity')}</p>
        <div className={styles.logos}>{communityChannels(studioHost ? language : 'en').map(social)}{chinese ? weChat(true) : null}</div>
      </div>
      <div className={styles.communityGroup} role="group" aria-label={CREATOR_HANDLE}>
        <p className={styles.groupLabel}>{CREATOR_HANDLE}</p>
        <div className={styles.logos}>{chinese ? weChat() : null}{socials.map(social)}</div>
      </div>
    </div> : null}
  </Popover><Toast toast={toast.current} /></>;
}

type Row = (key: string, icon: React.ReactNode, label: string, run: () => void, end?: React.ReactNode) => React.ReactNode;

/**
 * Who the person is, at the account menu's top: signed in, their picture and name, their name in the Community and
 * UID, the way to their page there (or to make one, on Publish), what they shared and what they saved; signed out, the
 * way to sign in. Read as the menu opens.
 */
function AccountHead({ onPick, onCopied, row }: { onPick: () => void; onCopied: (text: string) => void; row: Row }) {
  const t = useT();
  const { own } = useOpenFilmAccount();
  const providers = useProviders();
  /* signed in, or a key from the environment (accountState) */
  const signedIn = Boolean(own?.source);
  const [community, setCommunity] = React.useState<{ profile: CommunityProfile | null; id?: number } | null>(null);
  const [waiting, setWaiting] = React.useState(0);
  React.useEffect(() => {
    if (!signedIn) return;
    let live = true;
    void shareApi.profile().then((r) => { if (live) setCommunity({ profile: r.profile, ...(r.id ? { id: r.id } : {}) }); }, () => {});
    void shareApi.submissions().then((r) => { if (live) setWaiting(r.submissions.filter((s) => s.state === 'reviewing').length); }, () => {});
    return () => { live = false; };
  }, [signedIn]);
  if (!signedIn) {
    return (
      <div className={styles.accountHead} data-account-head="signed-out">
        <p className={styles.accountNote}>{t('appMenu.signedOutNote')}</p>
        <button type="button" role="menuitem" tabIndex={-1} className={styles.accountButton} onClick={() => { onPick(); void providers.signIn('openfilm'); }}>
          <LogIn size={14} aria-hidden />{t('appMenu.signIn')}
        </button>
      </div>
    );
  }
  const profile = community?.profile ?? null;
  const uid = profile?.id ?? community?.id;
  const name = profile?.displayName || own?.profile?.name || own?.account || '';
  const copyUid = async () => {
    if (!uid) return;
    try { await navigator.clipboard.writeText(String(uid)); onCopied(t('appMenu.uidCopied').replace('{id}', String(uid))); } catch { /* not copied */ }
  };
  return (
    <>
      <div className={styles.accountHead} data-account-head={profile?.name ?? 'no-page'}>
        <div className={styles.accountWho}>
          <Avatar src={profile?.avatar ?? own?.profile?.avatar} name={name} size={36} />
          <div className={styles.accountNames}>
            <b>{name}</b>
            {profile || uid ? (
              <button type="button" role="menuitem" tabIndex={-1} className={styles.accountUid} title={t('appMenu.copyUid')} onClick={() => void copyUid()} data-account-uid={uid}>
                <span>{profile ? `@${profile.name}` : ''}{profile && uid ? ' · ' : ''}{uid ? t('assetDrawer.uid').replace('{id}', String(uid)) : ''}</span>
                {uid ? <Copy size={11} aria-hidden /> : null}
              </button>
            ) : null}
          </div>
        </div>
        <button type="button" role="menuitem" tabIndex={-1} className={styles.accountButton} data-account-page
          onClick={() => { onPick(); openPlugins({ line: profile ? `author:${profile.name}` : 'publish' }); }}>
          {profile ? t('appMenu.myPage') : t('appMenu.makePage')}
        </button>
      </div>
      {row('submissions', <Upload size={15} />, t('appMenu.mySubmissions'), () => openPlugins({ line: 'publish' }),
        waiting ? <span className={styles.count}>{t('appMenu.inReview').replace('{n}', String(waiting))}</span> : undefined)}
      {row('saved', <Bookmark size={15} />, t('appMenu.saved'), () => openPlugins({ line: 'mine' }))}
      <div className={styles.rule} role="separator" />
    </>
  );
}

/** The account menu's foot: signing out, when signed in. */
function AccountFoot({ row }: { row: Row }) {
  const t = useT();
  const { own } = useOpenFilmAccount();
  const providers = useProviders();
  /* a key from the environment is not signed out of here */
  if (own?.source !== 'file') return null;
  return (
    <>
      <div className={styles.rule} role="separator" />
      {row('sign-out', <LogOut size={15} />, t('settings.account.signOut'), () => void providers.removeKey('openfilm'))}
    </>
  );
}
