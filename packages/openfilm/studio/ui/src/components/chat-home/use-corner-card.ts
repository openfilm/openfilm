/**
 * A card that opens from a button at the home's corner and floats over the page (HomeStyle, OpenSource): a press anywhere
 * else, or Escape, puts it away, and the keys go to it and back to its button.
 */
import * as React from 'react';

/* what opens over the page from it and is pressed while it is open, and leaves it so */
const APART = '.of-menu, [role="dialog"], [role="status"], [data-scroll-thumb]';
/* its fold (Looks.module.css) */
const FOLD_MS = 180;

/** `here`: it is still to be drawn, folding. `onKey`: a key of the card's own, true when it was one. `onGone`: it has folded. */
export function useCornerCard({ onKey, onGone }: { onKey?: (event: KeyboardEvent, card: HTMLElement | null) => boolean; onGone?: () => void } = {}) {
  const [open, setOpen] = React.useState(false), [here, setHere] = React.useState(false);
  const card = React.useRef<HTMLDivElement>(null), button = React.useRef<HTMLButtonElement>(null);
  const doing = React.useRef({ onKey, onGone });
  doing.current = { onKey, onGone };
  React.useEffect(() => {
    if (!open) { const gone = setTimeout(() => { setHere(false); doing.current.onGone?.(); }, FOLD_MS); return () => clearTimeout(gone); }
    setHere(true);
    const onPress = ({ target }: PointerEvent) => { if (!(target instanceof Element) || !(card.current?.contains(target) || button.current?.contains(target) || target.closest(APART))) setOpen(false); };
    const onDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('.of-menu, [aria-modal="true"], [data-color-picker]')) return;
      if (doing.current.onKey?.(event, card.current)) { event.preventDefault(); return; }
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('keydown', onDown, true);
    return () => { window.removeEventListener('pointerdown', onPress, true); window.removeEventListener('keydown', onDown, true); };
  }, [open]);
  React.useEffect(() => {
    if (open && here) card.current?.focus({ preventScroll: true });
    else if (!open && card.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true });
  }, [open, here]);
  return { open, setOpen, here, card, button };
}
