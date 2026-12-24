/** A public Community event on the desktop home. Never open a popup from the inbox or its cache. */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, ArrowUpRight, X } from 'lucide-react';
import { eventDestination, type CommunityEvent } from '../../../../src/community-event.mjs';
import { useLanguage, useT } from '@/i18n';
import { useCommunityIndexEra } from '@/lib/community-live';
import { openPlugins } from '@/lib/plugins-window';
import { sourcesApi } from '@/lib/project-sources';
import { useHostTabs } from './ProjectCard';
import styles from './HomeEvent.module.css';

const QUIET_MS = 2000;
const CORNER_MS = 12_000;

function occupied() {
  // The projects grid on Studio's home is itself a permanent multiselect listbox.
  const others = document.querySelectorAll('dialog[open]:not([data-event-popup]), [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]:not([aria-multiselectable]), [data-update-notice], [data-composing]');
  return Array.from(others).some(node => node.getClientRects().length > 0);
}

function ready() {
  if (document.hidden || !document.hasFocus() || occupied()) return false;
  // Chat focuses its empty composer on launch. A draft or files there set data-composing.
  const field = document.activeElement;
  return !field?.matches('textarea, input, select, [contenteditable="true"]') || Boolean(field.closest('[data-chat-home-composer]'));
}

export function HomeEvent() {
  const { tabs } = useHostTabs();
  const busy = tabs.some(tab => tab.working || tab.asking || tab.exporting != null);
  const era = useCommunityIndexEra();
  const [card, setCard] = React.useState<CommunityEvent | null>(null);
  const claimedAt = React.useRef<number | null>(null);
  const close = React.useCallback(() => setCard(null), []);
  React.useEffect(() => {
    if (busy) { close(); return; }
    if (claimedAt.current !== null) return;
    const controller = new AbortController();
    let timer: number;
    let turn = 0;
    const wait = () => {
      window.clearTimeout(timer);
      const stamp = ++turn;
      if (document.hidden || !document.hasFocus() || claimedAt.current !== null) return;
      timer = window.setTimeout(async () => {
        if (!ready()) return;
        try {
          const { events } = await sourcesApi.events();
          if (stamp !== turn || !ready()) return;
          const next = events[0];
          // The live index subscription stays mounted. Each change starts a new quiet period, even after an empty list.
          if (!next) { controller.abort(); return; }
          // All windows ask the same Studio. Only the winner may display the card.
          const { claimed } = await sourcesApi.claimEvent(next.id);
          if (claimed && stamp === turn && ready()) {
            claimedAt.current = era;
            setCard(next);
          }
          controller.abort();
        } catch { /* An announcement must not interrupt work when the service is unavailable. */ }
      }, QUIET_MS);
    };
    const options = { capture: true, passive: true, signal: controller.signal };
    for (const name of ['keydown', 'pointerdown', 'input', 'wheel', 'dragenter', 'visibilitychange']) document.addEventListener(name, wait, options);
    window.addEventListener('focus', wait, { signal: controller.signal });
    wait();
    return () => { ++turn; controller.abort(); window.clearTimeout(timer); };
  }, [busy, era, close]);
  React.useEffect(() => {
    if (!card) return;
    let cancelled = false;
    const confirm = async () => {
      const reply = await sourcesApi.eventActive(card.id).catch(() => null);
      if (!cancelled && !reply?.active) close();
    };
    if (era !== claimedAt.current) void confirm();
    // Bound the life of a withdrawn event even if the live stream disconnects.
    const timer = window.setInterval(confirm, 60_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [card, close, era]);
  return card && !busy ? createPortal(<EventNotice card={card} close={close} />, document.body) : null;
}

function EventNotice({ card, close }: { card: CommunityEvent; close: () => void }) {
  const t = useT();
  const language = useLanguage();
  const label = React.useId();
  const corner = card.popup === 'corner';
  const dialog = React.useRef<HTMLDialogElement>(null);
  const notice = React.useRef<HTMLElement>(null);
  const [paused, setPaused] = React.useState(false);
  const until = new Date(card.until).toLocaleDateString(language, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const words = (lines: Record<string, string>) => lines[language] || lines[language.split('-')[0]] || lines.en;
  const link = card.link && eventDestination(card.link) ? card.link : null;
  const internal = link?.startsWith('openfilm://community/');

  // Native modality keeps Tab and Shift+Tab inside and restores focus on close.
  React.useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  React.useEffect(() => {
    if (!corner || paused) return;
    const timer = window.setTimeout(close, CORNER_MS);
    return () => window.clearTimeout(timer);
  }, [corner, paused, close]);
  React.useEffect(() => {
    // Yield to a new dialog, the start of a draft, or a version update.
    const check = () => {
      if (occupied() || new Date().toISOString().slice(0, 10) > card.until) close();
    };
    const tick = window.setInterval(check, 500);
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || occupied()) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener('keydown', key, true);
    return () => { window.clearInterval(tick); window.removeEventListener('keydown', key, true); };
  }, [card.until, close]);
  const dismiss = <button type="button" onClick={close} className={styles.close} aria-label={t('homeEvent.close')}><X size={16} aria-hidden /></button>;
  const content = <>
    <div className={styles.art} aria-hidden="true">
      {card.image && <img src={`/api/news/events/${encodeURIComponent(card.id)}/image`} alt="" referrerPolicy="no-referrer"
        onError={e => { e.currentTarget.hidden = true; }} />}
    </div>
    <div className={styles.body}>
      <div className={styles.meta}>{t('homeEvent.title')} · {t('homeEvent.until').replace('{date}', until)}</div>
      <h2 id={label}>{words(card.title)}</h2>
      {words(card.text) && <p>{words(card.text)}</p>}
      {(!corner || link) && <div className={styles.actions}>
        {!corner && <button type="button" className={styles.dismiss} onClick={close}>{t('homeEvent.close')}</button>}
        {link && (internal
          ? <button type="button" className={styles.visit} onClick={() => { close(); openPlugins({ line: link.slice('openfilm://community/'.length) }); }}>
            {t('homeEvent.view')} <ArrowRight size={15} aria-hidden />
          </button>
          : <a href={link} target="_blank" rel="noopener noreferrer" className={styles.visit} onClick={close}>{t('homeEvent.view')} <ArrowUpRight size={15} aria-hidden /></a>)}
      </div>}
    </div>
    {dismiss}
  </>;
  if (!corner) return <dialog ref={dialog} className={styles.modal} data-event-popup="modal" aria-labelledby={label}
    onCancel={close} onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div>{content}</div>
  </dialog>;
  const resume = () => setPaused(Boolean(notice.current?.matches(':hover, :focus-within')));
  return <aside ref={notice} className={styles.corner} data-event-popup="corner" aria-live="polite" aria-labelledby={label}
    onPointerEnter={() => setPaused(true)} onPointerLeave={resume} onFocus={() => setPaused(true)}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) resume(); }}>
    {content}
  </aside>;
}
