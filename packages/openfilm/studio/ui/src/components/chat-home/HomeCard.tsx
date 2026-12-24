/**
 * The card one's home is changed on: it floats at the page's corner, with how it looks on one side of it (HomeLooks) and
 * what there is to put on it on the other (HomeAdding), and the home behind it as it comes out with every change. Nothing
 * has to be saved: a press anywhere else, or Escape, puts the card away.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import styles from './Home.module.css';

export type Part = 'looks' | 'adding';
const PARTS: readonly Part[] = ['looks', 'adding'];
/* what is pressed while it is open and leaves it so: an icon held to be moved, and what opens over the page */
const APART = '[data-thing], [data-home-add], .of-menu, [role="dialog"], [role="status"]';
/* back on its button, which has just been used: what it is for is not told again, as it is of one the keys come to (Tooltip) */
const QUIETLY: FocusOptions & { focusVisible: boolean } = { preventScroll: true, focusVisible: false };

export function HomeCard({ open, part, onPart, trigger, onClose, children }: {
  /** put away, it is seen folding back into its button */
  open: boolean;
  part: Part; onPart: (part: Part) => void;
  /** the button it opens from, whose own press closes it */
  trigger: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const t = useT();
  const card = React.useRef<HTMLDivElement>(null);
  const close = React.useRef(onClose);
  close.current = onClose;
  React.useEffect(() => {
    if (!open) return undefined;
    const onPress = ({ target }: PointerEvent) => { if (!(target instanceof Element) || !(card.current?.contains(target) || trigger.current?.contains(target) || target.closest(APART))) close.current(); };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || document.querySelector('.of-menu, [aria-modal="true"], [data-color-picker]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close.current();
    };
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('pointerdown', onPress, true); window.removeEventListener('keydown', onKey, true); };
  }, [open, trigger]);
  React.useEffect(() => {
    if (open) (part === 'adding' ? card.current?.querySelector('input') : card.current)?.focus({ preventScroll: true });
    else if (card.current?.contains(document.activeElement)) trigger.current?.focus(QUIETLY);
  }, [open, part, trigger]);
  return (
    <div ref={card} role="region" aria-label={t('homePage.edit')} tabIndex={-1} className={styles.card} inert={!open} data-leaving={!open || undefined} data-home-look={part}>
      <header>
        <div role="tablist" aria-label={t('homePage.edit')}>
          {PARTS.map((id) => <button key={id} type="button" role="tab" aria-selected={part === id} onClick={() => onPart(id)} data-part={id}>{t(`homePage.part_${id}`)}</button>)}
        </div>
        <button type="button" onClick={onClose} data-home-done="">{t('homePage.done')}</button>
      </header>
      {children}
    </div>
  );
}
