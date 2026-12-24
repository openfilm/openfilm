/**
 * The card on which one chooses how one's home looks (HomeLooks): it floats over the page's corner, under the brush, and
 * moves nothing on the page, which is as it comes out with every change. Nothing has to be saved: a press anywhere else,
 * or Escape, puts the card away. What stands on the home is not its business: that is on a panel of its own (ToolsPanel).
 */
import * as React from 'react';
import { X } from 'lucide-react';
import { useT } from '@/i18n';
import styles from './Looks.module.css';

/* what opens over the page from it and is pressed while it is open, and leaves it so */
const APART = '.of-menu, [role="dialog"], [role="status"]';
/* back on its button, which has just been used: what it is for is not told again, as it is of one the keys come to (Tooltip) */
const QUIETLY: FocusOptions & { focusVisible: boolean } = { preventScroll: true, focusVisible: false };

export function HomeCard({ open, trigger, onClose, children }: {
  /** put away, it is seen folding back into its button */
  open: boolean;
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
    if (open) card.current?.focus({ preventScroll: true });
    else if (card.current?.contains(document.activeElement)) trigger.current?.focus(QUIETLY);
  }, [open, trigger]);
  return (
    <div ref={card} role="region" aria-label={t('homePage.edit')} tabIndex={-1} className={styles.card} inert={!open} data-leaving={!open || undefined} data-home-look="">
      <header><h2>{t('homePage.edit')}</h2><button type="button" aria-label={t('chatHome.close')} onClick={onClose} data-home-done=""><X size={15} strokeWidth={2.4} aria-hidden /></button></header>
      {children}
    </div>
  );
}
