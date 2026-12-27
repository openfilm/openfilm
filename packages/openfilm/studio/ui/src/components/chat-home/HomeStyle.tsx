/**
 * How one's home looks, on a card that floats over the page's corner under its button (HomeLooks is what is on it). It
 * moves nothing on the page, which is as it comes out with every change. Nothing has to be saved: a press anywhere else,
 * or Escape, puts the card away; each change can be taken back while it is open.
 */
import * as React from 'react';
import { Palette, Undo2, X } from 'lucide-react';
import { useT } from '@/i18n';
import { homePage, LOOK, sameLook, type HomeLook, type HomePart } from '@/lib/home-page';
import { Tooltip } from '../Tooltip';
import { HomeLooks } from './HomeLooks';
import type { Dressed } from './use-look';
import styles from './Looks.module.css';

/* what opens over the page from it and is pressed while it is open, and leaves it so */
const APART = '.of-menu, [role="dialog"], [role="status"], [data-scroll-thumb]';
/* a slider drawn along is one change */
const ONE_MS = 900;
/* its fold (Looks.module.css) */
const FOLD_MS = 180;

/** `there`: the parts there is anything of now; one with nothing in it has no switch. `season`: the time of year has a scene of its own. */
export function HomeStyle({ dressed, there, season }: { dressed: Dressed; there: readonly HomePart[]; season: boolean }) {
  const t = useT(), title = React.useId();
  const [open, setOpen] = React.useState(false), [here, setHere] = React.useState(false);
  const card = React.useRef<HTMLDivElement>(null), button = React.useRef<HTMLButtonElement>(null);
  const [past, setPast] = React.useState<readonly HomeLook[]>([]);
  const last = React.useRef({ part: '', at: 0 });
  const put = (look: HomeLook) => homePage.set({ ...homePage.get(), look });
  const change = (part: Partial<HomeLook>) => {
    const { look } = homePage.get(), next = { ...look, ...part }, what = Object.keys(part).join(), at = Date.now();
    if (sameLook(look, next)) return;
    if (what !== last.current.part || at - last.current.at > ONE_MS) setPast((before) => [...before, look].slice(-60));
    last.current = { part: what, at };
    put(next);
  };
  const undo = () => { const before = past.at(-1); if (!before) return; setPast(past.slice(0, -1)); last.current = { part: '', at: 0 }; put(before); };

  const doing = React.useRef({ undo });
  doing.current = { undo };
  React.useEffect(() => {
    if (!open) { const gone = setTimeout(() => { setHere(false); setPast([]); }, FOLD_MS); return () => clearTimeout(gone); }
    setHere(true);
    const onPress = ({ target }: PointerEvent) => { if (!(target instanceof Element) || !(card.current?.contains(target) || button.current?.contains(target) || target.closest(APART))) setOpen(false); };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('.of-menu, [aria-modal="true"], [data-color-picker]')) return;
      if (event.key === 'z' && (event.metaKey || event.ctrlKey) && !event.shiftKey && card.current?.contains(document.activeElement) && !document.activeElement?.matches('input:not([type="range"])')) { event.preventDefault(); doing.current.undo(); return; }
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('pointerdown', onPress, true); window.removeEventListener('keydown', onKey, true); };
  }, [open]);
  React.useEffect(() => {
    if (open && here) card.current?.focus({ preventScroll: true });
    else if (!open && card.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true });
  }, [open, here]);

  return (
    <>
      <div className={styles.corner} data-tone={dressed.tone} data-walled={dressed.ground ? '' : undefined}>
        <Tooltip label={open ? undefined : t('homePage.customize')} side="bottom">
          <button ref={button} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={t('homePage.customize')} onClick={() => setOpen(!open)} data-home-customize=""><Palette size={18} strokeWidth={1.7} aria-hidden /></button>
        </Tooltip>
      </div>
      {open || here ? (
        <div ref={card} role="dialog" aria-labelledby={title} tabIndex={-1} className={styles.card} inert={!open} data-leaving={!open || undefined} data-home-look="">
          <header>
            <h2 id={title}>{t('homePage.customize')}</h2>
            {sameLook(dressed.look, LOOK) ? null : <button type="button" className={styles.reset} onClick={() => change(LOOK)} data-home-reset="">{t('homePage.reset')}</button>}
            <button type="button" aria-label={t('homePage.undo')} title={t('homePage.undo')} disabled={!past.length} onClick={undo} data-home-undo=""><Undo2 size={15} strokeWidth={2} aria-hidden /></button>
            <button type="button" aria-label={t('chatHome.close')} onClick={() => setOpen(false)} data-home-done=""><X size={15} strokeWidth={2.2} aria-hidden /></button>
          </header>
          <HomeLooks dressed={dressed} there={there} season={season} onLook={change} />
        </div>
      ) : null}
    </>
  );
}
