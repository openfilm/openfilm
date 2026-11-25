/**
 * The app menu opens on click: Settings; where people talk (OpenFilm's groups and its maker's accounts), a flyout that opens on hover like the model menu;
 * feedback; a star.
 *
 * As the account's menu (the sidebar's foot, the account button), it opens on who the person is: their picture and
 * name, their @name in the Community (who they are there), and the way to their profile there (where what they shared
 * is, and how its review goes; made there when they have none); then the other OpenFilm accounts signed in on this
 * computer, each switched to with one press, as X's and Notion's account menus have them, and adding one; then the
 * rest, and signing out of the account in use (the last used other one is used then). What they saved is the
 * Community's (its Saved).
 */
import React from 'react';
import { ChevronRight, LayoutDashboard, LogIn, LogOut, MessageSquare, Settings2, Star, UserPlus, UserRound, Users, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useClickOpen } from '@/lib/click-open';
import { studioHost } from '@/lib/host';
import { menuStep } from '@/lib/menu-position';
import { openPlugins } from '@/lib/plugins-window';
import { communityChannels, CREATOR_CHANNELS, CREATOR_HANDLE, PRODUCT_LINKS } from '@/lib/product-links';
import { accountOf } from '@/lib/account';
import { profilesSeen, useOwnCommunityProfile, useOwnProfileSeen } from '@/lib/community-profiles';
import { useCommunityService } from '@/lib/community-service';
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

/**
 * Who the person is, on the account menu's button: signed in with a Community page, that page's picture and name (its
 * @name is the menu's head's), drawn at once from what was kept and read again under it; else the OpenFilm account's;
 * signed out, this computer's.
 */
function AccountMark({ sidebar }: { sidebar: boolean }) {
  const t = useT();
  const { own } = useOpenFilmAccount();
  const profile = useOwnCommunityProfile(accountOf(own));
  const name = profile?.displayName || profile?.name || own?.profile?.name || own?.account;
  const picture = profile?.avatar ?? own?.profile?.avatar;
  const avatar = name || picture
    ? <Avatar src={picture} name={name ?? ''} size={sidebar ? 28 : 24} />
    : <UserRound size={sidebar ? 16 : 14} aria-hidden />;
  if (!sidebar) return avatar;
  return <>
    <span className={styles.sidebarAvatar}>{avatar}</span>
    <span className={styles.sidebarName}>{name || t('settings.account.local')}</span>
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
      <span className="of-menu-icon" aria-hidden>{icon}</span><span className={styles.label}>{t(label)}</span>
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
      <span className="of-menu-icon" aria-hidden>{icon}</span><span className={styles.label}>{label}</span>{end}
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
      {showsAccount && popup.open ? <AccountHead onPick={() => dismiss(true)} toast={toast} /> : null}
      <button type="button" role="menuitem" tabIndex={-1} className={styles.row} onMouseEnter={hideCommunitySoon} onFocus={() => closeCommunity()} onClick={() => { dismiss(true); onSettings('general'); }}>
        <span className="of-menu-icon"><Settings2 aria-hidden /></span><span className={styles.label}>{t('settings.title')}</span>
      </button>
      <button ref={communityTrigger} type="button" role="menuitem" tabIndex={-1} aria-haspopup="menu" aria-expanded={community} aria-controls={community ? `${id}-community` : undefined}
        className={styles.row} data-active={community ? '' : undefined}
        onMouseEnter={() => openCommunity()} onMouseLeave={hideCommunitySoon}
        onKeyDown={(event) => { if (event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); openCommunity(true); } }} onClick={(event) => { openCommunity(event.detail === 0); if (event.detail > 0) focusPanel(true); }}>
        <span className="of-menu-icon"><Users aria-hidden /></span><span className={styles.label}>{t('appMenu.community')}</span><ChevronRight aria-hidden />
      </button>
      {link('appMenu.feedback', PRODUCT_LINKS.feedback, <MessageSquare />)}
      {link('appMenu.star', PRODUCT_LINKS.github, <Star />)}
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
 * Who the person is, at the account menu's top, one line that is also the way on: signed in, their picture, their name
 * and their @name in the Community, and pressed, their profile there (made there when they have none); signed out (the
 * app is used without an account too), the way to sign in and what it is for. Read as the menu opens.
 */
function AccountHead({ onPick, toast }: { onPick: () => void; toast: ReturnType<typeof useToast> }) {
  const t = useT();
  const service = useCommunityService();
  const { own } = useOpenFilmAccount();
  const providers = useProviders();
  /* signed in, or a key from the environment (accountState) */
  const signedIn = Boolean(own?.source);
  /* their Community page as kept (the sidebar's button shows the same), read again under it at most once a minute */
  const profile = useOwnCommunityProfile(accountOf(own));
  if (!signedIn) {
    return (
      <>
        <button type="button" role="menuitem" tabIndex={-1} className={styles.who} data-account-head="signed-out" onClick={() => { onPick(); void providers.signIn('openfilm'); }}>
          <span className={styles.whoMark}><LogIn size={15} aria-hidden /></span>
          <span className={styles.whoWords}><b>{t('appMenu.signIn')}</b></span>
        </button>
        <div className="of-menu-sep" role="separator" />
      </>
    );
  }
  const name = profile?.displayName || own?.profile?.name || own?.account || '';
  /* a service with no Community: who they are, and no way to a profile there is not */
  if (service === 'unavailable') {
    return (
      <>
        <div className={`${styles.who} ${styles.whoStill}`} data-account-head="no-community">
          <Avatar src={own?.profile?.avatar} name={name} size={32} />
          <span className={styles.whoWords}><b>{name}</b></span>
        </div>
        <div className="of-menu-sep" role="separator" />
        <OtherAccounts onPick={onPick} toast={toast} />
      </>
    );
  }
  return (
    <>
      <button type="button" role="menuitem" tabIndex={-1} className={styles.who} data-account-head={profile?.name ?? 'no-page'} onClick={() => { onPick(); openPlugins({ line: 'me' }); }}>
        <Avatar src={profile?.avatar ?? own?.profile?.avatar} name={name} size={32} />
        <span className={styles.whoWords}>
          <b>{name}</b>
          {profile ? <small data-account-handle={profile.name}>@{profile.name}</small> : null}
        </span>
        <ChevronRight className={styles.whoGo} aria-hidden />
      </button>
      {/* their creator studio, as a social app's account menu has it under the profile (YouTube Studio, 创作中心) */}
      <button type="button" role="menuitem" tabIndex={-1} className={styles.row} data-account-row="studio" onClick={() => { onPick(); openPlugins({ line: 'studio' }); }}>
        <span className="of-menu-icon" aria-hidden><LayoutDashboard /></span><span className={styles.label}>{t('studio.title')}</span>
      </button>
      <div className="of-menu-sep" role="separator" />
      <OtherAccounts onPick={onPick} toast={toast} />
    </>
  );
}

/**
 * The other OpenFilm accounts signed in on this computer, under the one in use: each its picture and name (its
 * Community page's, as kept from when it was last in use; else the website's; else its email), switched to with one
 * press (studio/server/accounts.mjs); then adding one, which opens the website in the browser, where the person says
 * yes as the account to add (its "use another account" when the browser is signed in as another).
 */
function OtherAccounts({ onPick, toast }: { onPick: () => void; toast: ReturnType<typeof useToast> }) {
  const t = useT();
  const hook = useOpenFilmAccount();
  /* the kept Community pages, heard as they change */
  useOwnProfileSeen();
  const others = hook.own?.others ?? [];
  const adding = hook.signingIn?.provider === 'openfilm' && hook.signingIn.adding === true;
  /* a key from the environment is not signed in here: no account to keep beside another */
  if (hook.own?.source !== 'file') return null;
  return (
    <>
      <div role="group" aria-label={t('appMenu.otherAccounts')}>
        {others.map((other) => {
          const page = other.account ? profilesSeen.ownOf(other.account) : null;
          const name = page?.displayName || page?.name || other.profile?.name || other.account || 'OpenFilm';
          return (
            <button key={other.id} type="button" role="menuitem" tabIndex={-1} className={styles.row} data-account-other={other.account ?? other.id}
              title={other.account && other.account !== name ? `${t('appMenu.switchTo').replace('{name}', name)} · ${other.account}` : t('appMenu.switchTo').replace('{name}', name)}
              onClick={async () => {
                onPick();
                if (await hook.switchAccount('openfilm', other.id)) toast.show(t('appMenu.switchedTo').replace('{name}', name));
                else toast.showError(t('appMenu.switchFailed'));
              }}>
              <span className={styles.otherMark} aria-hidden><Avatar src={page?.avatar ?? other.profile?.avatar} name={name} size={20} /></span>
              <span className={styles.label}>{name}</span>
            </button>
          );
        })}
        <button type="button" role="menuitem" tabIndex={-1} className={styles.row} data-account-row={adding ? 'add-cancel' : 'add'}
          onClick={() => {
            onPick();
            if (adding) { void hook.cancelSignIn('openfilm'); return; }
            void hook.signIn('openfilm', { add: true });
            toast.show(t('appMenu.addAccountHint'));
          }}>
          <span className="of-menu-icon" aria-hidden>{adding ? <X /> : <UserPlus />}</span>
          <span className={styles.label}>{t(adding ? 'appMenu.addAccountCancel' : 'appMenu.addAccount')}</span>
        </button>
      </div>
      <div className="of-menu-sep" role="separator" />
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
      <div className="of-menu-sep" role="separator" />
      {row('sign-out', <LogOut />, t('settings.account.signOut'), () => void providers.removeKey('openfilm'))}
    </>
  );
}
