/**
 * Words beside what they are about, one at a time and gone at the next press: where a line of the list is done, pointed at
 * once one is there; and three things that are not to be seen by themselves, each said once, when what it is about is in
 * sight. Only by the page in sight: the app's tabs are pages of their own.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { firstTime, type FirstTime, type Hint, type Point } from '@/lib/first-time';
import { libraryWall } from '@/lib/library-wall';
import { shortcutHint } from '@/lib/shortcut-hint';
import { placeTip, type Placed, type Side } from '@/lib/tip-place';
import css from './first.module.css';

interface About { at: string; side: Side; words: string }
/** Said of the first of these that is in sight. */
const POINTED: Readonly<Record<Point, () => readonly About[]>> = {
  /* nothing in the Library yet: its page offers where to begin; else the button that adds */
  put: () => {
    const { ready, files } = libraryWall();
    return !ready ? [] : files.length ? [{ at: '[data-library-page] [data-library-column] [data-library-add]', side: 'over', words: 'put' }, { at: '[data-library-page] [data-library-add]', side: 'under', words: 'put' }] : [{ at: '[data-library-hello] [data-first-from]', side: 'under', words: 'hello' }];
  },
  send: () => [{ at: '[data-home-send]:not(:disabled), [data-composer-action]:not(:disabled)', side: 'over', words: 'send' }],
  ring: () => [{ at: '[data-film-picture]', side: 'in', words: 'ring' }, { at: '[data-film-select]', side: 'in', words: 'ringStudio' }],
  save: () => [{ at: '[data-plugin-tool$=":export"], [data-film-export]', side: 'under', words: 'save' }],
  before: () => [{ at: '[data-first-do="make"]', side: 'right', words: 'before' }],
};
const HINTED: ReadonlyArray<{ hint: Hint; about: About }> = [
  { hint: 'try', about: { at: '[data-film-library] [data-library-body] [data-thing^="i:"]', side: 'right', words: 'try' } },
  { hint: 'search', about: { at: '[data-library-page]:has([data-thing^="f:"]) [data-library-finder]', side: 'under', words: 'search' } },
  { hint: 'drag', about: { at: '[data-library-page]:has([data-thing^="f:"]) [data-library-column] [data-place^="dir:"]', side: 'right', words: 'drag' } },
];
/** What was asked to be pointed at is looked for so long: a film takes a moment to open (ms). */
const LOOKS = 20_000;
/** A page has come to rest by then; between two hints there is time to do something. */
const RESTS = 520;
const APART = 40_000;

/** In sight, and not under something that lies over the page. */
function inSight(at: string): HTMLElement | null {
  for (const one of document.querySelectorAll<HTMLElement>(at)) {
    const { left, top, width, height } = one.getBoundingClientRect();
    if (!width || !height || left < 0 || top < 0 || left + width > innerWidth + 1 || top + height > innerHeight + 1 || one.closest('[inert]')) continue;
    if (one.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false) return one;
  }
  return null;
}
const lies = (): boolean => document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]') !== null;

interface Shown extends About { el: HTMLElement; id: number }
let ids = 0;

export function Tips({ now }: { now: FirstTime }) {
  const [shown, setShown] = React.useState<Shown | null>(null);
  const show = React.useCallback((about: About, el: HTMLElement) => setShown({ ...about, el, id: ++ids }), []);
  const close = React.useCallback(() => setShown(null), []);
  const open = shown !== null;

  /* pointed at: taken by the page in sight as soon as it has what is meant */
  const { point } = now;
  React.useEffect(() => {
    if (!point) return undefined;
    let found: HTMLElement | null = null;
    const timer = window.setInterval(() => {
      if (Date.now() - point.at > LOOKS) { window.clearInterval(timer); firstTime.pointed(); return; }
      if (document.visibilityState !== 'visible') return;
      for (const about of POINTED[point.what]()) {
        const el = inSight(about.at);
        if (!el) continue;
        /* seen twice in the same place, it stays there */
        if (el !== found) { found = el; return; }
        window.clearInterval(timer);
        firstTime.pointed();
        show(about, el);
        return;
      }
      found = null;
    }, RESTS / 2);
    return () => window.clearInterval(timer);
  }, [point, show]);

  /* a hint of its own accord: nothing else is said or asked, and the last was a while ago */
  const last = React.useRef(0);
  React.useEffect(() => { if (open) last.current = Date.now(); }, [open]);
  const waits = HINTED.some(({ hint }) => !now.told.includes(hint));
  React.useEffect(() => {
    if (!waits || point || open) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || Date.now() - last.current < APART || lies()) return;
      for (const { hint, about } of HINTED) {
        const el = now.told.includes(hint) ? null : inSight(about.at);
        if (el) { firstTime.tell(hint); show(about, el); return; }
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [waits, point, open, now.told, show]);

  return shown ? <Tip key={shown.id} {...shown} onClose={close} /> : null;
}

function Tip({ el, side, words, onClose }: Shown & { onClose: () => void }) {
  const t = useT();
  const tip = React.useRef<HTMLDivElement>(null);
  const [at, setAt] = React.useState<Placed | null>(null);
  /* it goes along with what it is about, and goes with it */
  React.useLayoutEffect(() => {
    let frame = 0;
    let was = '';
    const place = () => {
      const { left, top, width, height } = el.getBoundingClientRect();
      if (!el.isConnected || !width || !height) { onClose(); return; }
      const box = tip.current!;
      const next = placeTip({ left, top, width, height }, { width: box.offsetWidth, height: box.offsetHeight }, side, { width: innerWidth, height: innerHeight });
      const now = JSON.stringify(next);
      if (now !== was) { was = now; setAt(next); }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [el, side, onClose]);
  /* gone at the next press, wherever that is, which does what it does all the same */
  React.useEffect(() => {
    const press = (event: Event) => { if (!tip.current?.contains(event.target as Node)) onClose(); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('dragstart', press, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', press, true); window.removeEventListener('dragstart', press, true); window.removeEventListener('keydown', key, true); };
  }, [onClose]);
  return createPortal(
    <div ref={tip} role="status" className={css.tip} data-first-tip={words} data-side={at?.side ?? side}
      style={at ? { left: at.left, top: at.top, '--at': `${at.at}px` } as React.CSSProperties : { left: 0, top: 0, visibility: 'hidden' }}>
      <span>{t(`firstTime.tip_${words}`).replace('{key}', shortcutHint('', { mod: true }).replace(/\+$/, ''))}</span>
      <button type="button" data-first-got="" onClick={onClose}>{t('firstTime.gotIt')}</button>
    </div>,
    document.body,
  );
}
