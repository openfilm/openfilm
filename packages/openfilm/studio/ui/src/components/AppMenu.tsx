/**
 * The app menu opens on click: Settings; where people talk (OpenFilm's groups and its maker's accounts), a flyout that opens on hover like the model menu;
 * feedback; a star.
 *
 * As the account's menu (the sidebar's foot, the account button), it opens on a card of the account
 * in use: its picture, its name and its @name in the Community, pressed, their profile there; ⇅ at its side, pressed,
 * the accounts signed in on this computer at the menu's side, the one in use ticked, with actions to switch, sign out,
 * or add an account; under them, their creator studio, a rounded button the width of the menu, unlike its lines (their
 * profile made there when they have none). River, 2026-12-11: the profile button becomes the creator studio, the person
 * pressed opens their profile, and a button at the side opens the accounts. Then the rest, and signing out of the
 * account in use (the last used other one is used then). What they saved is the Community's (its Saved).
 */
import { useKeepsakeScope } from '@/lib/keepsakes';
import { askSignIn } from '@/lib/sign-in-gate';
import React from 'react';
import { BookOpen, Check, ChevronRight, ChevronsUpDown, LogIn, LogOut, MessageSquare, Plus, Settings2, Star, UserRound, Users, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useClickOpen } from '@/lib/click-open';
import { firstTime } from '@/lib/first-time';
import { studioHost } from '@/lib/host';
import { menuStep } from '@/lib/menu-position';
import { openPlugins } from '@/lib/plugins-window';
import { CREATOR_CHANNELS, CREATOR_HANDLE, discordChannel, PRODUCT_LINKS } from '@/lib/product-links';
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
/** what opens at the menu's side: the Community's places (on hover), or the accounts (pressed) */
type Side = 'community' | 'accounts';

/**
 * Who the person is, on the account menu's button: signed in with a Community page, that page's picture and name (its
 * @name is the menu's head's), drawn at once from what was kept and read again under it; else the OpenFilm account's;
 * signed out, this computer's. Until the account is read it says it is being read, as Settings does: shown as this
 * computer's, a person signed in was told for a moment, on each project opened, that they were not (River, 2026-12-12:
 * "what has not loaded yet holds its place with a loading hint").
 */
function AccountMark({ sidebar, login, scope }: { sidebar: boolean; login: ReturnType<typeof useOpenFilmAccount>; scope: string | null }) {
  const t = useT();
  const own = scope && login.own?.accountId === scope ? login.own : null;
  const profile = useOwnCommunityProfile(accountOf(own));
  const name = profile?.displayName || profile?.name || own?.profile?.name || own?.account;
  const picture = profile?.avatar ?? own?.profile?.avatar;
  const avatar = name || picture
    ? <Avatar src={picture} name={name ?? ''} size={sidebar ? 28 : 24} />
    : <UserRound size={sidebar ? 16 : 14} aria-hidden />;
  if (!sidebar) return avatar;
  return <>
    <span className={styles.sidebarAvatar}>{avatar}</span>
    {login.own
      ? <span className={styles.sidebarName}>{name || t('settings.account.local')}</span>
      : <span className={`${styles.sidebarName} ${styles.sidebarReading}`} role="status">{t(login.accountLoadFailed ? 'settings.account.loadFailed' : 'settings.account.loading')}</span>}
  </>;
}

export function AppMenu({ onSettings, account = false, sidebar = false }: { onSettings: (section: SettingsSection) => void; account?: boolean; sidebar?: boolean }) {
  const t = useT();
  const language = useLanguage();
  const popup = useClickOpen();
  const toast = useToast();
  const [side, setSide] = React.useState<Side | null>(null);
  const scope = useKeepsakeScope();
  const login = useOpenFilmAccount();
  const loading = !login.own && !login.accountLoadFailed;
  /* a key from the environment is an account too, though it has no id */
  const member = Boolean(scope || login.own?.source);
  const community = member && side === 'community';
  const [position, setPosition] = React.useState<{ left: number; top: number } | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const communityTrigger = React.useRef<HTMLButtonElement>(null);
  const accountsTrigger = React.useRef<HTMLButtonElement>(null);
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
    if (!popup.open) { stopTimer(); setSide(null); focused.current = false; }
  }, [popup.open, stopTimer]);
  React.useEffect(() => stopTimer, [stopTimer]);

  const items = (inside: HTMLElement | null) => Array.from(inside?.querySelectorAll<HTMLElement>(':is([role="menuitem"], [role="menuitemradio"]):not([aria-disabled="true"]):not(:disabled)') ?? []);
  const focusItem = (row: HTMLElement | undefined) => { row?.focus({ preventScroll: true }); row?.scrollIntoView({ block: 'nearest' }); };
  const focus = (sub = false, last = false) => requestAnimationFrame(() => {
    const rows = items(sub ? flyout.current : panel.current);
    focusItem(rows[last ? rows.length - 1 : 0]);
  });
  const focusPanel = (sub = false) => requestAnimationFrame(() => (sub ? flyout.current : panel.current)?.focus({ preventScroll: true }));
  const dismiss = (restore = false) => {
    stopTimer(); setSide(null); popup.dismiss();
    if (restore) trigger.current?.focus({ preventScroll: true });
    focused.current = false;
  };
  /* the side put away, focus back on what opened it */
  const closeSide = (restore = false) => {
    stopTimer();
    const was = side;
    setSide(null);
    if (restore) (was === 'accounts' ? accountsTrigger : communityTrigger).current?.focus({ preventScroll: true });
  };
  const closeCommunity = (restore = false) => { if (side === 'community') closeSide(restore); };
  /* the Community's side, opened by the pointer, goes when it leaves for another line; the accounts' stay till pressed away */
  const hideCommunitySoon = () => {
    stopTimer();
    closeTimer.current = window.setTimeout(() => { closeTimer.current = null; setSide((was) => (was === 'community' ? null : was)); }, SIDE_CLOSE_MS);
  };
  const openCommunity = (enter = false) => {
    stopTimer(); setSide('community');
    if (enter) { popup.setOpen(true); focus(true); }
  };
  const openAccounts = (enter = false) => {
    stopTimer();
    if (side === 'accounts' && !enter) { setSide(null); return; }
    setSide('accounts');
    if (enter) focus(true);
  };

  React.useLayoutEffect(() => {
    if (!side || !popup.open) { setPosition(null); return; }
    const place = () => {
      const parent = panel.current?.getBoundingClientRect();
      /* the accounts beside the line of who they are (its ⇅ is a small button at its end) */
      const opener = side === 'accounts' ? accountsTrigger.current?.closest<HTMLElement>('[data-account-who]') ?? accountsTrigger.current : communityTrigger.current;
      const row = opener?.getBoundingClientRect();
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
  }, [side, popup.open, language]);

  const onKeyDown = (event: React.KeyboardEvent, sub = false) => {
    if (event.key === 'Tab') { dismiss(); return; }
    if (sub && event.key === 'ArrowLeft') { event.preventDefault(); event.stopPropagation(); closeSide(true); return; }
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
    const name = channel.id === 'discord' ? 'Discord' : t(`appMenu.social.${channel.id}`);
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
  const signing = login.signingIn?.provider === 'openfilm' || login.busy === 'openfilm';
  const signIn = !scope && <button type="button" role="menuitem" tabIndex={-1} data-account-row="sign-in"
    className={showsAccount ? `${styles.panelButton} ${styles.panelButtonMain}` : styles.row} disabled={loading || signing || !!login.leaving}
    onClick={() => { dismiss(true); void login.signIn('openfilm'); }}>
    {showsAccount ? <LogIn size={14} aria-hidden /> : <span className="of-menu-icon" aria-hidden><LogIn /></span>}
    <span className={showsAccount ? undefined : styles.label}>{t(loading ? 'settings.account.loading' : signing ? 'projects.accountSigningIn' : 'appMenu.signIn')}</span>
  </button>;
  return <>
    <Popover block={sidebar} placement={sidebar ? 'top' : account ? 'bottom' : 'auto'} clampToViewport={showsAccount} open={popup.open} onOpenChange={(next) => { if (next) popup.setOpen(true); else dismiss(focused.current); }} layer={10060}
    onEscapeKeyDown={(event) => { event.stopPropagation(); if (side) closeSide(focused.current); else dismiss(focused.current); }}
    trigger={<button ref={trigger} data-account-trigger={showsAccount || undefined} data-sidebar-account={sidebar || undefined} type="button" aria-label={menuLabel} title={showsAccount ? menuLabel : undefined} aria-haspopup="menu" aria-expanded={popup.open} aria-controls={popup.open ? id : undefined}
      onClick={(event) => { event.stopPropagation(); popup.toggle(); if (!popup.open) { if (event.detail === 0) focus(); else focusPanel(); } }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault(); event.stopPropagation(); popup.setOpen(true); focus(false, event.key === 'ArrowUp');
      }}
      className={sidebar ? styles.sidebarAccount : account ? styles.accountTrigger : `flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] outline-none transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${popup.open ? 'bg-[var(--bg-hover)] text-[var(--text)]' : ''}`}>
      {showsAccount ? <AccountMark sidebar={sidebar} login={login} scope={scope} /> : <BrandLogo size={15} />}
    </button>}>
    <div ref={panel} id={id} data-app-menu role="menu" tabIndex={-1} aria-label={menuLabel}
      onMouseLeave={hideCommunitySoon} onKeyDown={(event) => onKeyDown(event)} onFocusCapture={() => { focused.current = true; }} onBlur={onBlur} className={`${styles.menu} ${showsAccount ? styles.accountMenu : ''}`}>
      {showsAccount && scope && popup.open ? <AccountHead key={scope} onPick={() => dismiss(true)} onPointerIn={hideCommunitySoon}
        switcher={{ ref: accountsTrigger, open: side === 'accounts', onOpen: openAccounts, controls: `${id}-accounts` }} /> : null}
      {showsAccount && signIn ? <>
        <div className={styles.panel} data-account-head="signed-out">{signIn}</div>
        <div className="of-menu-sep" role="separator" />
      </> : signIn}
      <button type="button" role="menuitem" tabIndex={-1} className={styles.row} onMouseEnter={hideCommunitySoon} onFocus={() => closeCommunity()} onClick={() => { dismiss(true); onSettings('account'); }}>
        <span className="of-menu-icon"><Settings2 aria-hidden /></span><span className={styles.label}>{t('settings.title')}</span>
      </button>
      {import.meta.env.VITE_OPENFILM_FIRST_PREVIEW === '1' && sidebar && studioHost?.firstTime
        ? row('first', <BookOpen />, t('firstTime.start'), () => firstTime.go('welcome')) : null}
      <button ref={communityTrigger} type="button" role="menuitem" tabIndex={-1} data-account-row="community" aria-haspopup={member ? 'menu' : 'dialog'} aria-expanded={community} aria-controls={community ? `${id}-community` : undefined}
        className={styles.row} data-active={community ? '' : undefined}
        onMouseEnter={() => { if (member) openCommunity(); else hideCommunitySoon(); }} onMouseLeave={hideCommunitySoon}
        onKeyDown={(event) => { if (member && event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); openCommunity(true); } }} onClick={(event) => {
          /* without an account the way to sign in comes first, and the groups open once it is done */
          if (!member) { dismiss(); askSignIn('group', { then: () => { popup.setOpen(true); openCommunity(); } }); return; }
          openCommunity(event.detail === 0); if (event.detail > 0) focusPanel(true);
        }}>
        <span className="of-menu-icon"><Users aria-hidden /></span><span className={styles.label}>{t('appMenu.community')}</span><ChevronRight aria-hidden />
      </button>
      {link('appMenu.feedback', PRODUCT_LINKS.feedback, <MessageSquare />)}
      {link('appMenu.star', PRODUCT_LINKS.github, <Star />)}
      {showsAccount && scope ? <AccountFoot row={row} /> : null}
    </div>
    {scope && side === 'accounts' ? <div ref={flyout} id={`${id}-accounts`} data-accounts-menu role="menu" tabIndex={-1} aria-label={t('appMenu.switchAccount')}
      className={styles.accountsFlyout} style={{ left: position?.left ?? `calc(100% + ${SIDE_GAP}px)`, top: position?.top ?? 0, visibility: position ? 'visible' : 'hidden' }}
      onFocusCapture={() => { focused.current = true; popup.setOpen(true); }} onKeyDown={(event) => onKeyDown(event, true)} onBlur={onBlur}>
      <AccountsList onPick={() => dismiss(true)} toast={toast} />
    </div> : null}
    {community ? <div ref={flyout} id={`${id}-community`} data-community-menu role="menu" tabIndex={-1} aria-label={t('appMenu.community')}
      className={styles.flyout} style={{ left: position?.left ?? `calc(100% + ${SIDE_GAP}px)`, top: position?.top ?? 0, visibility: position ? 'visible' : 'hidden' }}
      onMouseEnter={() => openCommunity()} onMouseLeave={hideCommunitySoon}
      onFocusCapture={() => { focused.current = true; popup.setOpen(true); }} onKeyDown={(event) => onKeyDown(event, true)} onBlur={onBlur}>
      <div className={styles.communityGroup} role="group" aria-label={t('appMenu.officialCommunity')}>
        <p className={styles.groupLabel}>{t('appMenu.officialCommunity')}</p>
        <div className={styles.logos}>{social(discordChannel(studioHost ? language : 'en'))}{chinese ? weChat(true) : null}</div>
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
 * Who the person is, at the account menu's top: one panel, in the menu's own measures (its contents start where the
 * lines' icons do, its corners the menu's less its padding, its words the lines' size). Signed in, the account in use
 * (its picture, its name, its @name in the Community), a line of the panel that opens their profile, with ⇅ at its
 * side, a button of its own. The creator studio is available only while signed in.
 */
function AccountHead({ onPick, onPointerIn, switcher }: {
  onPick: () => void;
  /** the pointer on these cards: the Community's side, if open, goes */
  onPointerIn: () => void;
  switcher: { ref: React.RefObject<HTMLButtonElement | null>; open: boolean; onOpen: (enter?: boolean) => void; controls: string };
}) {
  const t = useT();
  const service = useCommunityService();
  const { own } = useOpenFilmAccount();
  /* their Community page as kept (the sidebar's button shows the same), read again under it at most once a minute */
  const profile = useOwnCommunityProfile(accountOf(own));
  const name = profile?.displayName || own?.profile?.name || own?.account || '';
  const canSwitch = own?.source === 'file';
  const words = <>
    <Avatar src={profile?.avatar ?? own?.profile?.avatar} name={name} size={32} />
    <span className={styles.whoWords}><b>{name}</b>{profile ? <small data-account-handle={profile.name}>@{profile.name}</small> : null}</span>
  </>;
  const community = service !== 'unavailable';
  /* → the accounts at the menu's side, from the keyboard too */
  const sideKey = (event: React.KeyboardEvent) => { if (canSwitch && event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); switcher.onOpen(true); } };
  return (
    <>
      <div className={styles.panel} data-account-panel="" onMouseEnter={onPointerIn}>
        <div className={styles.who} data-account-who="">
          {/* their profile in the Community (none where the service has none: then it is only who they are) */}
          {community ? (
            <button type="button" role="menuitem" tabIndex={-1} className={styles.switch} data-account-head="profile"
              title={t(profile ? 'communityHome.profile' : 'communityHome.makeProfile')} onClick={() => { onPick(); openPlugins({ line: 'me' }); }} onKeyDown={sideKey}>
              {words}
            </button>
          ) : <div className={`${styles.switch} ${styles.switchStill}`} data-account-head="one">{words}</div>}
          {canSwitch ? (
            <button ref={switcher.ref} type="button" role="menuitem" tabIndex={-1} className={styles.switchSide} data-account-head="switch"
              aria-haspopup="menu" aria-expanded={switcher.open} aria-controls={switcher.open ? switcher.controls : undefined}
              aria-label={t('appMenu.switchAccount')} title={t('appMenu.switchAccount')}
              onClick={(event) => switcher.onOpen(event.detail === 0)} onKeyDown={sideKey}>
              <ChevronsUpDown className={styles.switchMark} aria-hidden />
            </button>
          ) : null}
        </div>
        <button type="button" role="menuitem" tabIndex={-1} className={styles.panelButton} data-account-row="studio"
          onMouseEnter={onPointerIn} onClick={() => { onPick(); openPlugins({ line: 'studio' }); }}>{t('studio.title')}</button>
      </div>
      <div className="of-menu-sep" role="separator" />
    </>
  );
}

/**
 * The accounts signed in on this computer, at the account menu's side: the one in use first, ticked; each
 * other its picture and name (its Community page's, as kept from when it was last in use; else the website's; else
 * its email), switched to with one press (studio/server/accounts.mjs); under a rule, adding one, which opens the website
 * in the browser, where the person says yes as the account to add (its "use another account" when the browser is
 * signed in as another).
 */
function AccountsList({ onPick, toast }: { onPick: () => void; toast: ReturnType<typeof useToast> }) {
  const t = useT();
  const hook = useOpenFilmAccount();
  /* the kept Community pages, heard as they change */
  useOwnProfileSeen();
  const own = hook.own;
  const current = useOwnCommunityProfile(accountOf(own));
  const others = own?.others ?? [];
  const adding = hook.signingIn?.provider === 'openfilm' && hook.signingIn.adding === true;
  /* each its picture, its name and its @name in the Community (none: no page there yet) */
  const line = (key: string, picture: string | null | undefined, name: string, handle: string | null | undefined, on: boolean, run: () => void, title?: string) => (
    <button key={key} type="button" role="menuitemradio" aria-checked={on} tabIndex={-1} className={styles.accountRow} data-account-other={on ? undefined : key} title={title} onClick={run}>
      <Avatar src={picture} name={name} size={32} />
      <span className={styles.whoWords}><b>{name}</b>{handle ? <small>@{handle}</small> : null}</span>
      {on ? <Check className={styles.accountTick} aria-hidden /> : null}
    </button>
  );
  const currentName = current?.displayName || own?.profile?.name || own?.account || 'OpenFilm';
  return (
    <>
      {line('current', current?.avatar ?? own?.profile?.avatar, currentName, current?.name, true, onPick)}
      {others.map((other) => {
        const page = other.account ? profilesSeen.ownOf(other.account) : null;
        const name = page?.displayName || page?.name || other.profile?.name || other.account || 'OpenFilm';
        const signOut = t('appMenu.signOutOf').replace('{name}', name);
        return (
          <div key={other.id} className={styles.accountEntry} role="presentation">
            {line(other.account ?? other.id, page?.avatar ?? other.profile?.avatar, name, page?.name, false, async () => {
              onPick();
              if (await hook.switchAccount('openfilm', other.id)) toast.show(t('appMenu.switchedTo').replace('{name}', name));
              else toast.showError(t('appMenu.switchFailed'));
            }, t('appMenu.switchTo').replace('{name}', name))}
            <button type="button" role="menuitem" tabIndex={-1} aria-label={signOut} title={signOut} className={styles.accountSignOut}
              onClick={async () => {
                onPick();
                if (!(await hook.signOutAccount('openfilm', other.id))) toast.showError(t('appMenu.signOutFailed'));
              }}>
              <LogOut size={15} aria-hidden />
            </button>
          </div>
        );
      })}
      <div className="of-menu-sep" role="separator" />
      <button type="button" role="menuitem" tabIndex={-1} className={styles.row} data-account-row={adding ? 'add-cancel' : 'add'}
        onClick={() => {
          onPick();
          if (adding) { void hook.cancelSignIn('openfilm'); return; }
          void hook.signIn('openfilm', { add: true });
          toast.show(t('appMenu.addAccountHint'));
        }}>
        <span className="of-menu-icon" aria-hidden>{adding ? <X /> : <Plus />}</span>
        <span className={styles.label}>{t(adding ? 'appMenu.addAccountCancel' : 'appMenu.addAccount')}</span>
      </button>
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
