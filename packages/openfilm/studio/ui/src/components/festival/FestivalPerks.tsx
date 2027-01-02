import { WishPost } from './WishPost';
import { festivalLabels } from './i18n/labels';
import * as React from 'react';
import { ChevronRight, X } from 'lucide-react';
import { currentOwner, useOwner, request, explain, withAccount, type Perks } from './festival-client';
import { requireAccount, askedToSignIn } from '@/lib/sign-in-gate';
import { Tooltip } from '../Tooltip';
import { Toast, useToast } from '../Toast';
import type { Dressed } from '../chat-home/use-look';
import looks from '../chat-home/Looks.module.css';
import { demoMode, showFestival, useFestival, signInFromCatalog, useGuestPage, useFestivalRetry } from './campaign';
import { dismissBanner, dismissedBannerPeriod, subscribeBannerDismissed } from './banner-dismiss';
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

export function useGiftOpened(enabled = true): boolean {
  const account = useOwner();
  const {phase} = useFestival();
  React.useEffect(() => {
    if (!enabled || !account || phase === 'before' || phase === 'early') return;
    const check = async () => {
      if (checking.has(account) || claimed.has(account) || account !== currentOwner()) return;
      checking.add(account);
      try {
        const gift = await request<Perks>('perks');
        if (account === currentOwner() && gift.giftClaimed) remember(account);
      } catch { /* A failed background read must not open the gift or interrupt creation. */ }
      finally { checking.delete(account); }
    };
    void check();
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [account, phase, enabled]);
  return React.useSyncExternalStore(subscribe, () => phase !== 'early' && phase !== 'before' && !!account && claimed.has(account));
}

export async function openGift(en: boolean, fail: (message: string) => void, onOpened?: (account: string) => void) {
  if (signInFromCatalog()) return;
  if (!demoMode && !requireAccount('join', () => openGift(en, fail, onOpened))) return;
  const account = currentOwner();
  if (!account) return fail(explain({code:'sign-in'}, en));
  if (sending.has(account) || claimed.has(account)) return;
  sending.add(account);
  fail('');
  try {
    const response = await request<Perks>('gift', {});
    if (!response.giftClaimed) throw { code: 'not_open' };
    if (currentOwner() !== account) return;
    remember(account);
    onOpened?.(account);
  } catch (error) {
    if (account === currentOwner() && !askedToSignIn(error, 'join')) fail(explain(error, en));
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

/** Whether the perks are on now, the Wish Box on the home among them. */
export function usePerks() {
  const { visible, phase } = useFestival();
  return visible && (phase === 'early' || phase === 'open');
}

const WishDialog = React.lazy(() => import('./WishBox').then(m => ({ default: m.WishBox })));

// The first tap is a deliberate draw. Later taps only reopen the mailbox.
const seenWishes = new Set<string>();
function seenWishBox(owner: string | null) {
  if (!owner) return false;
  if (seenWishes.has(owner)) return true;
  try { return localStorage.getItem('ny27.wish.seen.' + owner) === '1'; } catch { return false; }
}

export function HomeWishBox({insert}: {insert: (text: string) => void}) {
  const active = usePerks();
  const en = useFestivalEnglish();
  const owner = useOwner();
  const [opened, setOpened] = React.useState<{ account: string; first: boolean } | null>(null);
  const close = () => setOpened(null);
  React.useEffect(() => {
    if (!active || owner !== opened?.account) setOpened(null);
  }, [active, owner, opened?.account]);
  if (!active) return null;
  const open = opened && opened.account === owner;
  const seen = seenWishBox(owner);
  const title = festivalLabels(en).drawWishShortcut;
  function show() {
    const account = currentOwner();
    if (!account) return;
    const first = !seenWishBox(account);
    seenWishes.add(account);
    try { localStorage.setItem('ny27.wish.seen.' + account, '1'); } catch { /* use the session flag */ }
    setOpened({ account, first });
  }
  return <>
    <Tooltip label={seen && !open ? title : undefined}>
      <button type="button" className={styles.wish} aria-label={title} aria-haspopup="dialog" aria-expanded={!!open}
        onClick={() => withAccount(show)}>
        <WishPost />
        {!seen && <span>{title}<ChevronRight aria-hidden size={13}/></span>}
      </button>
    </Tooltip>
    {open && <React.Suspense fallback={null}>
      <WishDialog key={opened.account} en={en} open shortcut={{close, insert, first:opened.first, details:() => {
        close();
        showFestival('ideas');
      }}}/>
    </React.Suspense>}
  </>;
}

const GuestCatalog = React.lazy(() => import('./GuestCatalog'));

export function FestivalPerks({ dressed }: { dressed: Dressed }) {
  const en = useFestivalEnglish();
  const t = festivalLabels(en);
  const { visible, phase } = useFestival();
  const early = visible && phase === 'early';
  const active = visible && phase === 'open';
  const account = useOwner(), done = useGiftOpened(active);
  const notice = useToast();
  const [receipt, setReceipt] = React.useState<string | null>(null);
  const [problem, fail] = React.useState('');
  React.useEffect(() => { fail(''); setReceipt(null); }, [account, active]);
  const guest = useGuestPage();
  if (guest) return <React.Suspense fallback={null}><GuestCatalog page={guest} en={en}/></React.Suspense>;
  if (!early && !active) return null;
  const label = early ? t.giftOpens : done ? t.viewGift : t.claimGift;
  function handleGift() {
    if (early) return notice.show(label);
    if (done) return showFestival('red');
    void openGift(en, fail, setReceipt);
  }
  return (
    <>
      <div className={`${looks.corner} ${styles.gift}`} data-tone={dressed.tone} data-walled={dressed.ground ? '' : undefined}>
        <Tooltip label={receipt ? undefined : label} side="bottom" wrap={early}>
          <button type="button" aria-label={label} aria-haspopup={active && !done ? 'dialog' : undefined} data-opened={done || undefined}
            onClick={handleGift}>
            <img src={done ? opened : wrapped} width="24" height="24" alt="" draggable={false} />
          </button>
        </Tooltip>
        {problem && !done && <span className={styles.error} role="alert">{problem}</span>}
      </div>
      {early && <Toast toast={notice.current} />}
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
  const { visible, phase, offlineBanner, freeChat, sale } = useFestival();
  const { checking, retry } = useFestivalRetry();
  const period = offlineBanner ?? phase;
  const dismissed = React.useSyncExternalStore(subscribeBannerDismissed, () => dismissedBannerPeriod(demoMode));
  if ((period !== 'early' && period !== 'open') || dismissed === period) return null;
  const title = t.launchTitle;
  const chatLabel = freeChat ? t.freeDeepSeek : offlineBanner ? t.chatPending : t.chatPaused;
  const saleLabel = sale ? t.subscriptionOffer : offlineBanner ? t.salePending : t.salePaused;
  return (
    <div className={styles.banner} lang={en ? 'en' : 'zh-CN'} data-tone={dressed.tone} data-walled={dressed.ground ? '' : undefined} data-offline={!visible || undefined}>
      <nav aria-label={title}>
        <button type="button" className={styles.title} aria-label={title} disabled={!visible} onClick={() => showFestival('hub')}>
          <NewYearMark /><span className={styles.brand}>OpenFilm 1.0</span><span className={styles.name}>{t.festivalName}{!visible && ' · ' + t.offline}</span>
        </button>
        <button type="button" className={styles.offer} title={chatLabel} aria-label={chatLabel} disabled={!freeChat} onClick={() => showFestival('free')}>
          <span>{chatLabel}</span><span>{freeChat ? t.freeDeepSeekShort : chatLabel}</span>
          <span className={styles.compact}>{freeChat ? t.compactChat : offlineBanner ? t.compactChatPending : t.compactChatPaused}</span>
        </button>
        <button type="button" className={styles.price} title={saleLabel} aria-label={saleLabel} disabled={!sale} onClick={() => showFestival('sale')}>
          <span>{saleLabel}</span><span className={styles.compact}>{sale ? t.compactSale : offlineBanner ? t.compactSalePending : t.compactSalePaused}</span>
        </button>
        <button type="button" className={styles.all} disabled={!visible && checking} title={!visible ? t.festivalOffline : undefined}
          onClick={() => visible ? showFestival('hub') : retry()}>
          {visible ? t.allEvents : checking ? t.checking : t.retry}<ChevronRight size={13} aria-hidden />
        </button>
        <button type="button" className={styles.close} aria-label={t.dismissBanner} onClick={() => dismissBanner(period, demoMode)}><X size={13} aria-hidden /></button>
      </nav>
    </div>
  );
}
