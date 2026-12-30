import { festivalLabels } from './i18n/labels';
import * as React from 'react';
import { ChevronRight, X } from 'lucide-react';
import { currentAccount, useCurrentAccount } from '@/lib/community-profiles';
import { request, explain, type Perks } from './festival-client';
import { requireAccount, askedToSignIn } from '@/lib/sign-in-gate';
import { Tooltip } from '../Tooltip';
import type { Dressed } from '../chat-home/use-look';
import looks from '../chat-home/Looks.module.css';
import { demoMode, showFestival, useFestival, signInFromCatalog, useGuestPage } from './campaign';
import { useFestivalEnglish } from './locale';
import wrapped from './art/gift.svg';
import opened from './art/gift-open.svg';
import { festivalModal } from './dialog';
import styles from './FestivalPerks.module.css';

// Permanent gifts can only go from sealed to opened. Read on mount and on return from another device.
const claimed = new Set<string>();
const checking = new Set<string>();
const sending = new Set<string>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function remember(account: string) {
  claimed.add(account);
  listeners.forEach(listener => listener());
}

export function useGiftOpened(): boolean {
  const account = useCurrentAccount();
  const {phase} = useFestival();
  React.useEffect(() => {
    if (!account || phase === 'before') return;
    const check = async () => {
      if (checking.has(account) || claimed.has(account) || account !== currentAccount()) return;
      checking.add(account);
      try {
        const gift = await request<Perks>('perks');
        if (account === currentAccount() && gift.giftClaimed) remember(account);
      } catch { /* A failed background read must not open the gift or interrupt creation. */ }
      finally { checking.delete(account); }
    };
    void check();
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [account, phase]);
  return React.useSyncExternalStore(subscribe, () => !!account && claimed.has(account));
}

export async function openGift(en: boolean, fail: (message: string) => void, onOpened?: (account: string) => void) {
  if (signInFromCatalog()) return;
  if (!requireAccount('join', () => openGift(en, fail, onOpened))) return;
  const account = currentAccount();
  if (!account) return fail(explain({code:'sign-in'}, en));
  if (sending.has(account) || claimed.has(account)) return;
  sending.add(account);
  fail('');
  try {
    const response = await request<Perks>('gift', {});
    if (!response.giftClaimed) throw { code: 'not_open' };
    if (currentAccount() !== account) return;
    remember(account);
    onOpened?.(account);
  } catch (error) {
    if (account === currentAccount() && !askedToSignIn(error, 'join')) fail(explain(error, en));
  } finally { sending.delete(account); }
}

function GiftReceipt({ close }: { close: () => void }) {
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const ref = React.useRef<HTMLDialogElement>(null);
  const title = React.useId();
  React.useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog {...festivalModal} ref={ref} lang={en ? 'en' : 'zh-CN'} aria-labelledby={title} className={styles.receipt} onCancel={close}
      onClick={event => { if (event.target === ref.current) close(); }}>
      <div>
        <img width="72" height="72" src={opened} draggable={false} alt="" />
        <h2 id={title}>{t.greeting}</h2>
        <p><strong>100</strong> {t.permanentGift}</p>
        {demoMode && <small>{t.giftPreview}</small>}
        <button type="button" onClick={close}>{t.thankYou}</button>
      </div>
    </dialog>
  );
}

function usePerks() {
  const { visible, phase } = useFestival();
  return visible && (phase === 'early' || phase === 'open');
}

const GuestCatalog = React.lazy(() => import('./GuestCatalog'));

export function FestivalPerks({ dressed }: { dressed: Dressed }) {
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const active = usePerks(), account = useCurrentAccount(), done = useGiftOpened();
  const [receipt, setReceipt] = React.useState<string | null>(null);
  const [problem, fail] = React.useState('');
  React.useEffect(() => { fail(''); }, [account]);
  const guest = useGuestPage();
  if (guest) return <React.Suspense fallback={null}><GuestCatalog page={guest} en={en}/></React.Suspense>;
  if (!active) return null;
  const label = done ? t.viewGift : t.claimGift;
  return (
    <>
      <div className={`${looks.corner} ${styles.gift}`} data-tone={dressed.tone} data-walled={dressed.ground ? '' : undefined}>
        <Tooltip label={receipt ? undefined : label} side="bottom">
          <button type="button" aria-label={label} aria-haspopup={done ? undefined : 'dialog'} data-opened={done || undefined}
            onClick={() => done ? showFestival('red') : openGift(en, fail, setReceipt)}>
            <img src={done ? opened : wrapped} width="24" height="24" alt="" draggable={false} />
          </button>
        </Tooltip>
        {problem && !done && <span className={styles.error} role="alert">{problem}</span>}
      </div>
      {receipt && receipt === account && <GiftReceipt close={() => setReceipt(null)} />}
    </>
  );
}

function NewYearMark() {
  return <svg aria-hidden="true" width="32" height="24" viewBox="0 0 32 24" fill="none">
    <path d="M17 15 3 5v16l14-3" fill="currentColor" opacity=".18"/>
    <g stroke="currentColor" strokeLinecap="round" strokeWidth="1.25">
      <rect x="18" y="13" width="11" height="6" rx="1.5"/><circle cx="20" cy="9" r="3"/>
      <circle cx="27" cy="8" r="3.6"/><path d="M16 14v4m5 4 2-3 3 3"/>
    </g>
    <g stroke="#ff9169" strokeWidth="1.35" strokeLinecap="round">
      <path d="M8 2v4m0 6v4M1 9h4m6 0h4M3 4l3 3m4 4 3 3M3 14l3-3m4-4 3-3"/>
    </g>
  </svg>;
}

export function FestivalBanner({ dressed }: { dressed: Dressed }) {
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const active = usePerks();
  const { freeChat, sale } = useFestival();
  const [dismissed, dismiss] = React.useState(false);
  if (!active || dismissed) return null;
  const title = t.festivalName;
  const unlimited = t.freeDeepSeek;
  return (
    <div className={styles.banner} lang={en ? 'en' : 'zh-CN'} data-tone={dressed.tone} data-walled={dressed.ground ? '' : undefined}>
      <nav aria-label={title}>
        <button type="button" className={styles.title} onClick={() => showFestival('hub')}>
          <NewYearMark />{title}
        </button>
        {freeChat && <button type="button" className={styles.offer} aria-label={unlimited} onClick={() => showFestival('free')}>
          <span>{unlimited}</span><span>{t.freeDeepSeekShort}</span>
        </button>}
        {sale && <button type="button" className={styles.price} onClick={() => showFestival('sale')}>
          {t.subscriptionOffer}
        </button>}
        <button type="button" className={styles.all} onClick={() => showFestival('hub')}>
          {t.allEvents}<ChevronRight size={13} aria-hidden />
        </button>
        <button type="button" className={styles.close} aria-label={t.dismissBanner} onClick={() => dismiss(true)}><X size={13} aria-hidden /></button>
      </nav>
    </div>
  );
}
