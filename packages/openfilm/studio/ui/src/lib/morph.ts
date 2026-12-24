/**
 * A change of the page in which one thing becomes another (a card's picture, the one in its dialog): the browser shows
 * the first growing into the second (View Transitions; Dialog.module.css says how fast). Where it cannot, or for someone who
 * asked for less motion, there is the change alone.
 */
import { flushSync } from 'react-dom';

const NAME = 'morph';
let going: ViewTransition | null = null;

/** Make the `change`, `from` becoming what `to` finds once it is made. */
export function morph(from: HTMLElement | null | undefined, change: () => void, to: () => HTMLElement | null | undefined): void {
  if (!from?.isConnected || !('startViewTransition' in document) || document.visibilityState !== 'visible' || matchMedia('(prefers-reduced-motion: reduce)').matches) { change(); return; }
  going?.skipTransition();
  let into: HTMLElement | null | undefined;
  from.style.viewTransitionName = NAME;
  const run = document.startViewTransition(() => {
    from.style.viewTransitionName = '';
    flushSync(change);
    into = to();
    if (into) into.style.viewTransitionName = NAME;
  });
  going = run;
  const done = () => { if (into) into.style.viewTransitionName = ''; if (going === run) going = null; };
  /* given up (another began, the window went out of sight): the change is made all the same */
  run.ready.catch(() => {});
  run.finished.then(done, done);
}

/** Whether something is in sight, for what is to become it. */
export function inSight(el: HTMLElement | null | undefined): boolean {
  if (!el?.isConnected) return false;
  const { top, bottom, left, right, width } = el.getBoundingClientRect();
  return width > 0 && bottom > 0 && right > 0 && top < innerHeight && left < innerWidth;
}
