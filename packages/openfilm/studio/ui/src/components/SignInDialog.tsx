/**
 * The one window that asks the person to sign in to OpenFilm, for whatever in the Community is done with their account
 * (lib/sign-in-gate): what signing in is for (the action's mark, a title and a line for each),
 * one button that signs in in the browser, Not now. Signed in, their Community page is made if they
 * have none (lib/community-start), and what they asked for carries on by itself. Mounted once, for the whole app (main.tsx).
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Flag, Heart, Loader2, MessageCircle, Shapes, Trophy, Upload, UserPlus, Users, X, type LucideIcon } from 'lucide-react';
import { useT } from '@/i18n';
import { useProviders } from '@/lib/providers';
import { currentAccount } from '@/lib/community-profiles';
import { ensureOwnProfile } from '@/lib/community-start';
import { endSignInAsk, keptAccount, useSignInAsk, type HeldAsk, type SignInReason } from '@/lib/sign-in-gate';
import styles from './SignInDialog.module.css';

/* until lib/providers tells which account is in use, the one kept from before */
keptAccount(currentAccount());

const MARKS: Record<SignInReason, LucideIcon> = { publish: Upload, like: Heart, comment: MessageCircle, follow: UserPlus, report: Flag, join: Trophy, community: Shapes, group: Users };
/* asked while signed in already (this window had not heard yet): carried on with nothing shown, unless it takes this long */
const QUIET_MS = 450;

export function SignInDialog() {
  const ask = useSignInAsk();
  return ask ? <SignInWindow key={ask.id} ask={ask} /> : null;
}

function SignInWindow({ ask }: { ask: HeldAsk }) {
  const t = useT();
  const providers = useProviders();
  const own = providers.state?.providers.find((p) => p.id === 'openfilm');
  const signing = providers.state?.signingIn?.provider === 'openfilm';
  const error = providers.state?.signingIn?.errorFor === 'openfilm' ? providers.state.signingIn.error : null;
  const signedIn = Boolean(own?.source && !own.connectionError);
  /* a sign-in begun here that finished (the one that ran out is done again before carrying on) */
  const [signedHere, setSignedHere] = React.useState(false);
  const wasSigning = React.useRef(false);
  React.useEffect(() => {
    if (signing) { wasSigning.current = true; return; }
    if (wasSigning.current) { wasSigning.current = false; if (!error) setSignedHere(true); }
  }, [signing, error]);
  const carryOn = signedIn && (!ask.expired || signedHere);

  /* signed in: their Community page there (made if none), then what they asked */
  const [making, setMaking] = React.useState(false);
  const started = React.useRef(false);
  React.useEffect(() => {
    if (!carryOn || started.current) return;
    started.current = true;
    setMaking(true);
    void ensureOwnProfile(own?.profile).catch(() => false).then(() => { if (endSignInAsk(ask, false)) ask.then?.(); });
  }, [carryOn]); // eslint-disable-line react-hooks/exhaustive-deps

  /* shown once the account is known: at once to sign in, after a moment when it is only carrying on */
  const known = Boolean(own);
  const [shown, setShown] = React.useState(false);
  React.useEffect(() => {
    if (!known) return undefined;
    if (!carryOn) { setShown(true); return undefined; }
    const id = window.setTimeout(() => setShown(true), QUIET_MS);
    return () => window.clearTimeout(id);
  }, [known, carryOn]);

  const dismiss = React.useCallback(() => { endSignInAsk(ask, true); }, [ask]);
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); dismiss(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [dismiss]);
  const primary = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => { if (shown) primary.current?.focus({ preventScroll: true }); }, [shown]);

  if (!shown) return null;
  const Mark = MARKS[ask.reason];
  const name = ask.name ?? '';
  const title = t(`signInAsk.title_${ask.reason}`).replace('{name}', name);
  return createPortal(
    <div className={styles.back} onMouseDown={(e) => { if (e.target === e.currentTarget) dismiss(); }} data-sign-in-ask={ask.reason}>
      <div role="dialog" aria-modal="true" aria-labelledby="sign-in-ask-title" className={styles.box}>
        <button type="button" className={styles.close} aria-label={t('signInAsk.close')} onClick={dismiss}><X size={17} aria-hidden /></button>
        <span className={styles.mark} data-reason={ask.reason} aria-hidden><Mark size={24} strokeWidth={2} /></span>
        <h2 id="sign-in-ask-title">{title}</h2>
        <p className={styles.note}>{ask.expired && !carryOn ? t('signInAsk.expired') : t(`signInAsk.note_${ask.reason}`).replace(/\{name\}/g, name)}</p>
        {making ? (
          <p className={styles.waiting} role="status"><Loader2 size={16} className={styles.spin} aria-hidden />{t('signInAsk.making')}</p>
        ) : (
          <div className={styles.actions}>
            <button ref={primary} type="button" className={styles.primary} disabled={signing} onClick={() => void providers.signIn('openfilm')} data-sign-in-go="">
              {signing ? <><Loader2 size={16} className={styles.spin} aria-hidden />{t('signInAsk.signing')}</> : t('signInAsk.signIn')}
            </button>
            {signing
              ? <button type="button" className={styles.quiet} onClick={() => void providers.cancelSignIn('openfilm')}>{t('signInAsk.cancel')}</button>
              : <button type="button" className={styles.quiet} onClick={dismiss} data-sign-in-later="">{t('signInAsk.later')}</button>}
            {error ? <p className={styles.said} role="alert">{error}</p> : null}
          </div>
        )}
        <p className={styles.foot}>{t('signInAsk.foot')}</p>
      </div>
    </div>,
    document.body,
  );
}
