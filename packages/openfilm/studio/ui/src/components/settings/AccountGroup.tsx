/** The existing local identity and sign-in controls surround an isolated desktop-only
 * summary. Neither Studio nor extensions in this page receive usage or read tokens. */
import React from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Eye, EyeOff, LoaderCircle, LogOut, User, X } from 'lucide-react';
import { studioHost } from '@/lib/host';
import { useLanguage, useT } from '@/i18n';
import { accountOf, accountState } from '@/lib/account';
import { useOwnCommunityProfile } from '@/lib/community-profiles';
import { useLogoutWarning, useOpenFilmAccount } from '@/lib/providers';
import { SettingsButton, SettingsGroup, SettingsItem, SettingsLinkButton, settingsError } from './ui';

/** The account's picture, else the first letter of its name on the app's color. */
export function Avatar({ src, fallbackSrc, name, size = 40 }: { src: string | null | undefined; fallbackSrc?: string | null; name: string; size?: number }) {
  const [failed, setFailed] = React.useState<string[]>([]);
  React.useEffect(() => setFailed([]), [src, fallbackSrc]);
  const picture = [src, fallbackSrc].find((url) => url && !failed.includes(url));
  if (picture) {
    return <img key={picture} src={picture} alt="" referrerPolicy="no-referrer" onError={() => setFailed((urls) => [...urls, picture])} style={{ width: size, height: size }} className="shrink-0 rounded-full object-cover" />;
  }
  return (
    <span style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }} className="flex shrink-0 items-center justify-center rounded-full bg-[var(--primary)] font-semibold uppercase text-[var(--on-primary)]">
      {[...name][0] ?? ''}
    </span>
  );
}

type Props = { onClose: () => void };

/** Signed out or outside the desktop app, keep the same destinations on the website. */
function Website() {
  const t = useT();
  return <>
    <SettingsGroup title={t('settings.usage.group')}>
      <SettingsItem title={t('settings.usage.description')} control={
        <SettingsLinkButton href="https://openfilm.dev/account#usage">
          {t('settings.usage.website')}<ExternalLink size={13} />
        </SettingsLinkButton>
      } />
    </SettingsGroup>
    <SettingsGroup title={t('settings.account.management')}>
      <SettingsItem title={t('settings.account.websiteOnly')} control={
        <SettingsLinkButton href="https://openfilm.dev/account#account">
          {t('settings.account.page')}<ExternalLink size={13} />
        </SettingsLinkButton>
      } />
    </SettingsGroup>
  </>;
}

function Email({ email }: { email: string }) {
  const t = useT();
  const [shown, show] = React.useState(false);
  const at = email.lastIndexOf('@');
  const hidden = at > 0 ? email[0] + '••••' + email.slice(at) : '••••';
  return <span className="flex items-center gap-1">
    <span className="min-w-0 truncate">{shown ? email : hidden}</span>
    <button type="button" className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-[var(--bg-hover)]"
      aria-label={t(shown ? 'settings.account.conceal' : 'settings.account.reveal')} aria-pressed={shown} onClick={() => show(!shown)}>
      {shown ? <EyeOff size={15} /> : <Eye size={15} />}
    </button>
  </span>;
}

function SignOut({ disabled, run }: { disabled: boolean; run: () => void }) {
  const t = useT();
  const dialog = React.useRef<HTMLDialogElement>(null);
  const title = React.useId();
  const description = React.useId();
  const close = () => dialog.current?.close();
  return <>
    <SettingsButton disabled={disabled} onClick={() => dialog.current?.showModal()}>{t('settings.account.signOut')}</SettingsButton>
    {createPortal(
      <dialog ref={dialog} aria-modal="true" aria-labelledby={title} aria-describedby={description}
        className="m-auto w-[400px] max-w-[calc(100vw-32px)] rounded-2xl border border-[var(--border)] bg-[var(--bg-raised)] p-0 text-[var(--text)] shadow-[var(--dialog-shadow)] backdrop:bg-black/45 backdrop:backdrop-blur-[2px]"
        onKeyDown={e => {
          e.stopPropagation();
          if (e.key === 'Escape') { e.preventDefault(); close(); }
        }}
        onClick={e => { if (e.target === e.currentTarget) close(); }}>
        <div className="relative p-6">
          <h2 id={title} className="flex items-center gap-2.5 pr-7 text-[17px] font-semibold">
            <LogOut size={19} strokeWidth={1.75} aria-hidden />
            {t('settings.account.signOutCheck')}
          </h2>
          <p id={description} className="mt-3 text-[14px] leading-relaxed text-[var(--text-muted)]">{t('settings.account.signOutDescription')}</p>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <SettingsButton className="min-w-20" onClick={close}>{t('confirm.cancel')}</SettingsButton>
            <SettingsButton variant="primary" disabled={disabled} onClick={() => { close(); run(); }}>{t('settings.account.signOut')}</SettingsButton>
          </div>
          <button type="button" aria-label={t('project.close')} onClick={close}
            className="absolute right-4 top-4 grid size-8 place-items-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <X size={16} aria-hidden />
          </button>
        </div>
      </dialog>, document.body)}
  </>;
}

export function AccountGroup({ onClose }: Props) {
  const t = useT();
  const hook = useOpenFilmAccount();
  const logout = useLogoutWarning();
  const { own, signingIn: signing } = hook;
  const profile = useOwnCommunityProfile(accountOf(own));
  const busy = hook.busy === 'openfilm';
  const [reconnectId, setReconnectId] = React.useState<string>();
  const problem = (hook.problemFor === 'openfilm' ? hook.problem : null)
    ?? (signing?.errorFor === 'openfilm' && (!own?.source || reconnectId === own.accountId) ? signing.error : null)
    ?? own?.connectionError;

  if (hook.leaving && hook.leaving === own?.accountId) return (
    <div role="status" className="flex min-h-12 items-center gap-3 text-[14px] text-[var(--text-muted)]">
      <LoaderCircle size={18} className="motion-safe:animate-spin" aria-hidden />
      {t('settings.account.signingOut')}
    </div>
  );

  if (!own) return <>
    <SettingsGroup>
      <SettingsItem mark={<User size={18} aria-hidden />} title="OpenFilm"
        description={<span role="status">{t(hook.accountLoadFailed ? 'settings.account.loadFailed' : 'settings.account.loading')}</span>}
        control={hook.accountLoadFailed ? <SettingsButton onClick={hook.retryAccount}>{t('settings.account.retry')}</SettingsButton> : null} />
    </SettingsGroup>
    {hook.accountLoadFailed && <Website />}
  </>;

  const state = accountState(own, signing);
  const signedIn = state === 'signed-in';
  const email = own.account;
  const accountId = own.accountId;
  const reconnect = accountId && accountId === reconnectId;
  const name = own.profile?.name && !own.profile.name.includes('@') ? own.profile.name : 'OpenFilm';
  const line = state === 'env' ? t('settings.account.env').replace('{env}', own.env)
    : signedIn ? (email ? <Email key={email} email={email} /> : t('settings.account.signedIn'))
      : state === 'signing-in' ? t('settings.account.signingIn') : t('settings.account.localHint');
  const connected = signedIn && !busy && !signing?.provider && !own.connectionError && own.account &&
    own.keysUrl === 'https://openfilm.dev/account' && studioHost?.settings?.accountView && own.accountId;
  return <>
    <div className="mb-6 flex flex-wrap items-center gap-3.5" key={own.accountId ?? email}>
      {signedIn ? <Avatar src={profile?.avatar} fallbackSrc={own.profile?.avatar} name={name} size={46} /> : (
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[var(--bg-field)] text-[var(--text-muted)]"><User size={19} strokeWidth={1.75} /></span>
      )}
      <div className="min-w-36 flex-1">
        <div className="truncate text-[16px] font-medium text-[var(--text)]">{signedIn || state === 'env' ? name : t('settings.account.local')}</div>
        <div className="mt-0.5 text-[14px] leading-[1.55] text-[var(--text-muted)]">{line}</div>
        {problem ? <p className={`mt-1 ${settingsError}`} role="alert">{problem}</p> : null}
      </div>
      {reconnect && signedIn && !signing?.provider && (
        <SettingsButton variant="primary" disabled={busy} onClick={() => void hook.signIn('openfilm', { add: true })}>
          {t('settings.account.signInAgain')}
        </SettingsButton>
      )}
      {state === 'env' ? null : signing?.provider === 'openfilm' ? (
        <SettingsButton variant="quiet" disabled={busy} onClick={() => void hook.cancelSignIn('openfilm')}>{t('settings.account.cancel')}</SettingsButton>
      ) : signedIn ? <SignOut disabled={busy || !accountId} run={() => {
        if (accountId) void hook.signOutAccount('openfilm', accountId);
      }} /> : (
        <SettingsButton variant="primary" disabled={busy} onClick={() => void hook.signIn('openfilm')}>{t('settings.account.signIn')}</SettingsButton>
      )}
    </div>
    {logout.warning && <div role="alert" className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-[var(--border)] p-4 text-[14px]">
      <p className="min-w-48 flex-1">{t(logout.warning === 'pending' ? 'settings.account.revokePending' : 'settings.account.revokeUnconfirmed')}</p>
      <SettingsLinkButton href="https://openfilm.dev/account#account">
        {t('settings.account.page')}<ExternalLink size={13} />
      </SettingsLinkButton>
      {logout.warning === 'manual' && <SettingsButton variant="quiet" onClick={logout.dismiss}>{t('project.close')}</SettingsButton>}
    </div>}
    {signedIn && signing?.provider === 'openfilm' ? <p role="status" className="text-sm text-[var(--text-muted)]">{t('settings.account.signingIn')}</p> :
      connected ? <PrivateAccount key={connected} id={connected} showSignIn={setReconnectId} onClose={onClose} /> :
      !busy && state !== 'signing-in' && <Website />}
  </>;
}

/** The only messages from the dedicated renderer are layout and navigation hints.
 * A missing protocol handler (for example after an update) falls back to the site. */
function PrivateAccount({ id, onClose, showSignIn }: Props & { id: string; showSignIn: (id: string) => void }) {
  const t = useT();
  const language = useLanguage();
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = React.useState<number | 'failed'>(0);
  const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  // The bundled document reports its layout before waiting for any network request.
  React.useEffect(() => {
    if (height) return;
    const timer = window.setTimeout(() => setHeight(current => current || 'failed'), 2000);
    return () => window.clearTimeout(timer);
  }, [height]);
  React.useLayoutEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== 'openfilm-account://view' || !frame.current || event.source !== frame.current.contentWindow) return;
      // This message can only reveal a button. Only a separate click in
      // Studio can start its existing sign-in flow in the browser.
      if (event.data?.action === 'showSignIn') showSignIn(id);
      if (event.data?.action === 'close') onClose();
      if (Number.isInteger(event.data?.height)) {
        setHeight(Math.min(2400, Math.max(72, event.data.height)));
      }
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [onClose, id, showSignIn]);
  if (height === 'failed') return <>
    <SettingsItem title={<span role="status">{t('settings.account.loadFailed')}</span>}
      control={<SettingsButton onClick={() => setHeight(0)}>{t('settings.account.retry')}</SettingsButton>} />
    <Website />
  </>;
  return <>
    {!height && <p role="status" className="text-sm text-[var(--text-muted)]">{t('settings.account.loading')}</p>}
    <iframe ref={frame} title={t('settings.sections.account')} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer"
      className="block w-full border-0" style={{ height: height || 1 }}
      src={'openfilm-account://view/index.html?' + new URLSearchParams({ id, language, theme, page: 'account' })} />
  </>;
}
