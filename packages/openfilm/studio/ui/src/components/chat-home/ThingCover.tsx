/**
 * What is seen of a thing on Chat's home where there is room for a picture: its cover, with its film over it while the
 * pointer is on it. One of ours with a real skill behind it shows what that makes: its film runs by itself.
 */
import * as React from 'react';
import { coverNamed } from './covers';
import { ThingIcon, coverOf, filmOf, type Thing } from './things';
import styles from './Home.module.css';

/** Whether there is anything to show. */
export const hasCover = (thing: Thing): boolean => Boolean(coverOf(thing));

export function ThingCover({ thing, playing: pointed = false }: { thing: Thing; playing?: boolean }) {
  const cover = coverOf(thing), film = filmOf(thing);
  /* the browser stops a silent film that is out of sight, or in a window nobody sees */
  const runs = React.useMemo(() => thing.kind === 'scene' && Boolean(thing.skill) && !matchMedia('(prefers-reduced-motion: reduce)').matches, [thing]), playing = pointed || runs;
  const [failed, setFailed] = React.useState(false);
  const [there, setThere] = React.useState(false);
  const [moves, setMoves] = React.useState(false);
  React.useEffect(() => { if (!playing) setMoves(false); }, [playing]);
  if (cover && !failed) {
    return (
      <>
        <img src={cover} alt="" loading="lazy" decoding="async" draggable={false} data-coming={!there || undefined} onLoad={() => setThere(true)} onError={() => setFailed(true)} />
        {playing && film ? <video src={film} muted loop playsInline autoPlay data-moves={moves || undefined} onPlaying={() => setMoves(true)} /> : null}
      </>
    );
  }
  return null;
}

/** One with no picture stands on a ground: the picture made for its icon to stand on, else its icon again, large and out of focus. */
export function Stand({ thing, size }: { thing: Thing; size: number }) {
  const ground = thing.kind === 'connector' ? coverNamed(`ground-${thing.plugin.id}`) : undefined;
  return (
    <span className={styles.stand} data-ground={ground ? '' : undefined}>
      {ground ? <img src={ground} alt="" loading="lazy" decoding="async" draggable={false} /> : <span aria-hidden><ThingIcon thing={thing} size={size} /></span>}
      <ThingIcon thing={thing} size={size} />
    </span>
  );
}

/** Whether what is under the pointer, or has the focus, plays: a moment after it comes there, and for nobody who asked for less motion. */
export function usePlaying(): { playing: boolean; on: { onPointerEnter: () => void; onPointerLeave: () => void; onFocus: () => void; onBlur: () => void } } {
  const [playing, setPlaying] = React.useState(false);
  const timer = React.useRef(0);
  const start = () => { window.clearTimeout(timer.current); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) timer.current = window.setTimeout(() => setPlaying(true), 220); };
  const stop = () => { window.clearTimeout(timer.current); setPlaying(false); };
  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  return { playing, on: { onPointerEnter: start, onPointerLeave: stop, onFocus: start, onBlur: stop } };
}
