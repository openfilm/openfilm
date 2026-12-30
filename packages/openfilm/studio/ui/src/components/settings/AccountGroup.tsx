/** The existing local identity and sign-in controls surround an isolated desktop-only
 * summary. Neither Studio nor extensions in this page receive usage or read tokens. */
import React from 'react';
import { createPortal } from 'react-dom';
import { Bot, Boxes, ChevronRight, CircleUserRound, ExternalLink, Eye, EyeOff, LoaderCircle, LogOut, User, X } from 'lucide-react';
import { studioHost } from '@/lib/host';
import { useLanguage, useT } from '@/i18n';
import { accountOf, accountState } from '@/lib/account';
import { useOwnCommunityProfile } from '@/lib/community-profiles';
import { useLogoutWarning, useOpenFilmAccount } from '@/lib/providers';
import { pictureEdge } from '@/lib/picture-edge';
import { SettingsButton, SettingsGroup, SettingsItem, SettingsLinkButton, settingsError, settingsOpen, settingsRows } from './ui';
import { McpMark } from '../McpMark';
import { ProviderMark } from './ProviderMark';
import styles from './settings.module.css';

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
type SetupSection = 'agents' | 'models' | 'outside';
type OpenSection = (section: SetupSection) => void;

/** What the account goes by: its own name, never an address in its place. */
const nameOf = (own: { profile?: { name?: string | null } | null }) => (own.profile?.name && !own.profile.name.includes('@') ? own.profile.name : 'OpenFilm');

/** Only a signed-in account has usage and billing settings. */
export function useSignedIn() {
  const { own, signingIn } = useOpenFilmAccount();
  return own ? accountState(own, signingIn) === 'signed-in' : false;
}

/** Two letters of a name in the Latin script, else its first character. */
const lettersOf = (name: string) => {
  const words = name.trim().split(/\s+/);
  return (words.length > 1 && /^[a-z]/i.test(words[0]!) && /^[a-z]/i.test(words.at(-1)!) ? words[0]![0]! + words.at(-1)![0]! : [...name.trim()][0] ?? '').toUpperCase();
};

/**
 * Whose account it is, in the middle: their picture, their name, their @name. The account's own document stands over
 * this (`PrivateAccount`), draws the light of their plan round the picture and writes the line under the name, which
 * has the plan in it: it has these very places (apps/desktop/src/account/style.css header). `line` false: it does.
 */
function Person({ name, handle, pictures, line, onPicture }: { name: string; handle: string; pictures: string[]; line: boolean; onPicture: (src: string | null) => void }) {
  const [failed, setFailed] = React.useState<string[]>([]);
  const src = pictures.find((url) => !failed.includes(url)) ?? null;
  React.useEffect(() => onPicture(src), [src, onPicture]);
  return (
    <div className="flex flex-col items-center pt-[26px] text-center">
      {src
        ? <img key={src} src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed((urls) => [...urls, src])} className="size-[104px] rounded-full bg-[var(--bg-field)] object-cover" />
        : <span aria-hidden className={`grid size-[104px] place-items-center rounded-full text-[38px] tracking-[-0.02em] text-white ${styles.letters}`}>{lettersOf(name)}</span>}
      <div className="mt-[26px] h-[29px] max-w-full truncate text-[21px] font-medium leading-[29px] tracking-[-0.01em] text-[var(--text)]">{name}</div>
      <div className="h-[21px] text-[13px] leading-[21px] text-[var(--text-faint)]">{line && handle ? `@${handle}` : null}</div>
    </div>
  );
}

/** The shortcuts go to the same pages as the sidebar. Browser Studio has no agent picker. */
function LocalAccount({ onOpen, signingIn, control, problem }: {
  onOpen: OpenSection;
  signingIn: boolean;
  control: React.ReactNode;
  problem?: string | null;
}) {
  const t = useT();
  const shortcut = (section: SetupSection, icon: React.ReactNode, title: string, hint: string) => (
    <button type="button" className={`${settingsOpen} ${styles.accountRow}`} onClick={() => onOpen(section)}>
      {icon}
      <span className="min-w-0 flex-1">{title}<small>{hint}</small></span>
      <ChevronRight size={16} aria-hidden />
    </button>
  );
  return (
    <div className={styles.localAccount}>
      <div className="flex flex-col items-center text-center">
        <div className={styles.accountMark} aria-hidden>
          <ProviderMark id="openfilm" size={46} />
        </div>
        <h3 className="mt-6 text-balance text-[22px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text)]">{t('settings.signedOut.title')}</h3>
        <p className="mt-2 text-balance text-[14px] leading-relaxed text-[var(--text-muted)]">{t('settings.signedOut.hint')}</p>
      </div>

      <div className={settingsRows}>
        {studioHost?.agents && shortcut('agents', <Bot size={21} strokeWidth={1.65} aria-hidden />,
          t('settings.signedOut.agents'), t('settings.signedOut.agentsHint'))}
        {shortcut('models', <Boxes size={21} strokeWidth={1.65} aria-hidden />,
          t('settings.signedOut.media'), t('settings.signedOut.mediaHint'))}
        {shortcut('outside', <McpMark size={21} strokeWidth={1.65} />,
          t('settings.signedOut.mcp'), t('settings.signedOut.mcpHint'))}
        <div className={styles.accountRow}>
          <CircleUserRound size={21} strokeWidth={1.65} aria-hidden />
          <div className="min-w-0 flex-1">
            {t('settings.signedOut.account')}
            <small>{signingIn ? <span role="status">{t('settings.account.signingIn')}</span> : t('settings.signedOut.accountHint')}</small>
            {problem ? <p className={`mt-1 ${settingsError}`} role="alert">{problem}</p> : null}
          </div>
          {control}
        </div>
      </div>
    </div>
  );
}

/** Fallback for a signed-in account when the desktop's private view isn't available. */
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

/* the account's rows, as the document over them has its own (style.css button.row) */
const row = 'flex h-[34px] w-full items-center gap-1 text-[13px] text-[var(--text-muted)]';

function Email({ email }: { email: string }) {
  const t = useT();
  const [shown, show] = React.useState(false);
  const at = email.lastIndexOf('@');
  const hidden = at > 0 ? email[0] + '••••' + email.slice(at) : '••••';
  return <div className={row}>
    <span className="mr-auto shrink-0">{t('settings.account.email')}</span>
    <span className="min-w-0 truncate text-[var(--text)]">{shown ? email : hidden}</span>
    <button type="button" className="grid size-5 shrink-0 place-items-center rounded-md text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
      aria-label={t(shown ? 'settings.account.conceal' : 'settings.account.reveal')} aria-pressed={shown} onClick={() => show(!shown)}>
      {shown ? <EyeOff size={13} /> : <Eye size={13} />}
    </button>
  </div>;
}

function SignOut({ disabled, run }: { disabled: boolean; run: () => void }) {
  const t = useT();
  const dialog = React.useRef<HTMLDialogElement>(null);
  const title = React.useId();
  const description = React.useId();
  const close = () => dialog.current?.close();
  return <>
    <button type="button" className={`${row} -mx-3 !w-[calc(100%+24px)] rounded-[8px] px-3 transition enabled:hover:bg-[var(--bg-hover)] enabled:hover:text-[var(--text)] disabled:opacity-40`} disabled={disabled}
      onClick={() => dialog.current?.showModal()}>{t('settings.account.signOut')}</button>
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

export function AccountGroup({ onClose, onOpen }: Props & { onOpen: OpenSection }) {
  const t = useT();
  const hook = useOpenFilmAccount();
  const logout = useLogoutWarning();
  const { own, signingIn: signing } = hook;
  const busy = hook.busy === 'openfilm';
  const [reconnectId, setReconnectId] = React.useState<string>();
  const community = useOwnCommunityProfile(accountOf(own));
  const [picture, setPicture] = React.useState<string | null>(null);
  /* whether the account's own document is up, over the person */
  const [over, setOver] = React.useState(false);
  const problem = (hook.problemFor === 'openfilm' ? hook.problem : null)
    ?? (signing?.errorFor === 'openfilm' && (!own?.source || reconnectId === own.accountId) ? signing.error : null)
    ?? own?.connectionError;

  if (hook.leaving && hook.leaving === own?.accountId) return (
    <div role="status" className="flex min-h-12 items-center gap-3 text-[14px] text-[var(--text-muted)]">
      <LoaderCircle size={18} className="motion-safe:animate-spin" aria-hidden />
      {t('settings.account.signingOut')}
    </div>
  );

  if (!own) return (
    <SettingsGroup>
      <SettingsItem mark={<User size={18} strokeWidth={1.75} aria-hidden />} title="OpenFilm"
        description={<span role="status">{t(hook.accountLoadFailed ? 'settings.account.loadFailed' : 'settings.account.loading')}</span>}
        control={hook.accountLoadFailed ? <SettingsButton onClick={hook.retryAccount}>{t('settings.account.retry')}</SettingsButton> : null} />
    </SettingsGroup>
  );

  const state = accountState(own, signing);
  const signedIn = state === 'signed-in';
  const email = own.account;
  const accountId = own.accountId;
  const reconnect = accountId && accountId === reconnectId;
  const connected = signedIn && !busy && !signing?.provider && !own.connectionError && own.account &&
    own.keysUrl === 'https://openfilm.dev/account' && studioHost?.settings?.accountView && own.accountId;
  const again = reconnect && signedIn && !signing?.provider;
  const cancel = signing?.provider === 'openfilm' ? (
    <SettingsButton variant="quiet" disabled={busy} onClick={() => void hook.cancelSignIn('openfilm')}>{t('settings.account.cancel')}</SettingsButton>
  ) : null;
  const handle = community?.name ?? '';
  const name = community?.displayName || nameOf(own);
  const pictures = [community?.avatar, own.profile?.avatar].filter((url): url is string => Boolean(url));
  return <>
    {signedIn && (problem || again || cancel) && (
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2 text-center">
        {problem ? <p className={settingsError} role="alert">{problem}</p> : null}
        {again ? <SettingsButton variant="primary" disabled={busy} onClick={() => void hook.signIn('openfilm', { add: true })}>{t('settings.account.signInAgain')}</SettingsButton> : null}
        {cancel}
      </div>
    )}
    {logout.warning && <div role="alert" className="mb-6 flex flex-wrap items-center gap-3 text-[13px]">
      <p className="min-w-48 flex-1">{t(logout.warning === 'pending' ? 'settings.account.revokePending' : 'settings.account.revokeUnconfirmed')}</p>
      <SettingsLinkButton href="https://openfilm.dev/account#account">
        {t('settings.account.page')}<ExternalLink size={13} />
      </SettingsLinkButton>
      {logout.warning === 'manual' && <SettingsButton variant="quiet" onClick={logout.dismiss}>{t('project.close')}</SettingsButton>}
    </div>}
    {state === 'env' && (
      <SettingsItem mark={<User size={18} strokeWidth={1.75} aria-hidden />} title={nameOf(own)}
        description={<>{t('settings.account.env').replace('{env}', own.env)}{problem && <p className={settingsError} role="alert">{problem}</p>}</>}
        control={cancel} />
    )}
    {(state === 'local' || state === 'signing-in') && (
      <LocalAccount onOpen={onOpen} signingIn={state === 'signing-in'} problem={problem} control={cancel ?? (
        <SettingsButton disabled={busy} onClick={() => void hook.signIn('openfilm')}>{t('settings.account.signIn')}</SettingsButton>
      )} />
    )}
    {signedIn ? <Person key={`person ${own.accountId ?? email}`} name={name} handle={handle} pictures={pictures} line={!connected || !over} onPicture={setPicture} /> : null}
    {signedIn && signing?.provider === 'openfilm' ? <p role="status" className="mt-4 text-center text-[13px] text-[var(--text-muted)]">{t('settings.account.signingIn')}</p> :
      connected ? <PrivateAccount key={connected} id={connected} handle={handle} picture={picture} showSignIn={setReconnectId} onClose={onClose} onOver={setOver} /> :
      signedIn && !busy && <div className="mt-10"><Website /></div>}
    {signedIn && signing?.provider !== 'openfilm' ? <>
      {email ? <Email key={email} email={email} /> : null}
      <SignOut disabled={busy || !accountId} run={() => {
        if (accountId) void hook.signOutAccount('openfilm', accountId);
      }} />
    </> : null}
  </>;
}

const FRAME = 'openfilm-account://view';
/** How tall each account's page last was: opened again, it has its room from the start. */
const heights = new Map<string, number>();
/** Each picture's edge as read in this run (null: it could not be). */
const edges = new Map<string, number[] | null>();

/** The only messages from the dedicated renderer are layout and navigation hints; it is told the @name and the colours
 * at the picture's edge, and what it draws with them stands over `Person`, nothing of this page over it (a button that
 * something covers takes no press there).
 * A missing protocol handler (for example after an update) falls back to the site. */
function PrivateAccount({ id, handle, picture, onClose, showSignIn, onOver }: Props & { id: string; handle: string; picture: string | null; showSignIn: (id: string) => void; onOver: (over: boolean) => void }) {
  const t = useT();
  const language = useLanguage();
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = React.useState<number | 'failed'>(() => heights.get(id) ?? 0);
  const [tries, setTries] = React.useState(0);
  const heard = React.useRef(false);
  const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  const person = React.useRef<{ handle: string; edge: number[] | null }>({ handle, edge: null });
  /* it asks as it starts (`who`); changed after that, it is told */
  const tell = React.useCallback(() => frame.current?.contentWindow?.postMessage(person.current, FRAME), []);
  React.useEffect(() => {
    let live = true;
    const known = picture ? edges.get(picture) : null;
    person.current = { handle, edge: known ?? null };
    if (heard.current) tell();
    if (picture && known === undefined) void pictureEdge(picture).then((edge) => {
      edges.set(picture, edge);
      if (!live) return;
      person.current = { handle, edge };
      if (heard.current) tell();
    });
    return () => { live = false; };
  }, [handle, picture, tell]);
  // The bundled document reports its layout before waiting for any network request.
  React.useEffect(() => {
    heard.current = false;
    const timer = window.setTimeout(() => { if (!heard.current) setHeight('failed'); }, 2000);
    return () => window.clearTimeout(timer);
  }, [tries]);
  React.useEffect(() => () => onOver(false), [onOver]);
  React.useLayoutEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== FRAME || !frame.current || event.source !== frame.current.contentWindow) return;
      // This message can only reveal a button. Only a separate click in
      // Studio can start its existing sign-in flow in the browser.
      if (event.data?.action === 'showSignIn') showSignIn(id);
      if (event.data?.action === 'close') onClose();
      if (event.data?.action === 'who') tell();
      if (Number.isInteger(event.data?.height)) {
        const next = Math.min(2400, Math.max(72, event.data.height));
        heard.current = true;
        heights.set(id, next);
        setHeight(next);
        onOver(true);
      }
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [onClose, id, showSignIn, onOver, tell]);
  if (height === 'failed') return <div className="mt-10">
    <SettingsGroup>
      <SettingsItem title={<span role="status">{t('settings.account.loadFailed')}</span>}
        control={<SettingsButton onClick={() => { setHeight(0); setTries((n) => n + 1); }}>{t('settings.account.retry')}</SettingsButton>} />
    </SettingsGroup>
    <Website />
  </div>;
  return <>
    {!height && <p role="status" className="sr-only">{t('settings.account.loading')}</p>}
    {/* from the top of `Person`, which is 206 high; of its document's own theme, or it would not be transparent */}
    <iframe ref={frame} title={t('settings.sections.account')} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer"
      className="relative -mx-3 -mt-[206px] block w-[calc(100%+24px)] border-0" style={{ height: Math.max(206, height), colorScheme: theme }}
      src={FRAME + '/index.html?' + new URLSearchParams({ id, language, theme, page: 'account' })} />
  </>;
}
