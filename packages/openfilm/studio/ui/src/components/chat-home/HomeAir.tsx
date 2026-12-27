/**
 * What moves behind Chat's home: the light at its top, drifting, and a few of the ground's little stars, lit in turn,
 * where it does not snow (HomeSnow). Only opacity and position change, which the graphics chip does by itself, and it
 * all stands still while the window is not to be seen, while it is scrolled out of sight, and for who asked for less
 * motion. It goes on while another window is the one in use: one still sees it.
 */
import * as React from 'react';
import styles from './HomeAir.module.css';

/** Tells whether `node` is not to be seen: at once, and whenever that changes. */
export function watchRest(node: Element, tell: (resting: boolean) => void): () => void {
  let seen = true, was: boolean | null = null;
  const look = () => { const resting = !seen || document.hidden; if (resting !== was) { was = resting; tell(resting); } };
  const watch = new IntersectionObserver(([entry]) => { seen = Boolean(entry?.isIntersecting); look(); });
  watch.observe(node);
  document.addEventListener('visibilitychange', look);
  look();
  return () => { watch.disconnect(); document.removeEventListener('visibilitychange', look); };
}
/** `data-paused` on what `ref` holds while it is not to be seen. */
export function useRest(ref: React.RefObject<HTMLElement | null>): void {
  React.useEffect(() => { const node = ref.current; return node ? watchRest(node, (resting) => node.toggleAttribute('data-paused', resting)) : undefined; }, [ref]);
}

/* stars of the ground (HomeAir.module.css .grid), by how many of its squares they are from the middle and from the top; none behind the title */
const STARS = [[-23, 6], [-19, 2], [-17, 10], [-14, 5], [-11, 1], [-10, 11], [-5, 1], [4, 1], [10, 9], [12, 3], [15, 7], [17, 12], [19, 2], [22, 8]] as const;

export const HomeAir = React.memo(function HomeAir({ snowing }: { snowing: boolean }) {
  const air = React.useRef<HTMLDivElement>(null);
  useRest(air);
  return (
    <div ref={air} className={styles.air} aria-hidden data-home-air="">
      <i className={styles.light} /><i className={styles.light} />
      <i className={styles.grid} />
      {!snowing && STARS.map(([x, y], n) => (
        <i key={`${x} ${y}`} className={styles.star} style={{ left: `calc(50% + ${x * 21}px)`, top: y * 21 + 10.5, animationDuration: `${6 + (n % 4) * 1.3}s`, animationDelay: `${-n * 2.7}s` }} />
      ))}
    </div>
  );
});
