/**
 * A name edited where it is shown (a project's, a conversation's, a file library's) ends once one goes on elsewhere: a
 * press anywhere outside its field, another field taking the keyboard, a frame or another part of the app. The field's
 * own blur does not say all of these: a button that keeps the focus where it is takes a press and nothing is blurred.
 * Another app in front leaves the field open, as it leaves a menu (lib/focus-left).
 *
 * Its field carries `data-name-in-place`: while there is one, the empty places of the title bars do not drag the window
 * (globals.css), for a press on such a place never reaches the page.
 */
import * as React from 'react';
import { onFocusLeft } from './focus-left.ts';

/** How far a name goes before its ending (`boats.jpg`: 5); all of it, when it has none. */
export function stemOf(name: string): number {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? dot : name.length;
}

/** A name that can be written in at any time: the first press takes all of it in hand (`stem`: up to its ending), as
 * asking for it from a menu does; the next one goes where it is pressed. */
export function takeWhole(event: React.MouseEvent<HTMLInputElement | HTMLTextAreaElement>, stem = false): void {
  const field = event.currentTarget;
  if (event.button !== 0 || document.activeElement === field) return;
  event.preventDefault();
  field.focus();
  field.setSelectionRange(0, stem ? stemOf(field.value) : field.value.length);
}

export function useNameInPlace(field: React.RefObject<HTMLInputElement | null>, end: () => void) {
  const latest = React.useRef(end);
  latest.current = end;
  React.useEffect(() => {
    const input = field.current;
    if (!input) return;
    const press = (event: PointerEvent) => { if (!input.contains(event.target as Node)) latest.current(); };
    /* still the page's focused element: it was the window that lost the focus */
    const blur = () => { if (document.activeElement !== input) latest.current(); };
    window.addEventListener('pointerdown', press, true);
    input.addEventListener('blur', blur);
    const stopLeft = onFocusLeft(() => latest.current());
    return () => {
      window.removeEventListener('pointerdown', press, true);
      input.removeEventListener('blur', blur);
      stopLeft();
    };
  }, [field]);
}
