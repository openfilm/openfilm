/**
 * What is seen of a thing on Chat's home where there is room for a picture: its cover, with its film over it while the
 * pointer is on it; else, until its cover is made, a line drawing of what comes out (wires.ts) in its icon's colour.
 */
import * as React from 'react';
import { tintOf } from './SceneIcon';
import { ThingIcon, coverOf, filmOf, type Thing } from './things';
import { wireOf } from './wires';
import styles from './Home.module.css';

/** Whether there is anything to show. */
export const hasCover = (thing: Thing): boolean => Boolean(coverOf(thing) || (thing.kind === 'scene' && wireOf(thing.scene.id)));

export function ThingCover({ thing, playing = false }: { thing: Thing; playing?: boolean }) {
  const cover = coverOf(thing), film = filmOf(thing);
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
  const wire = thing.kind === 'scene' ? wireOf(thing.scene.id) : null;
  return wire ? <svg className={styles.wire} viewBox={wire.box} style={{ '--tint': tintOf(thing.kind === 'scene' ? thing.scene.id : '') } as React.CSSProperties} aria-hidden dangerouslySetInnerHTML={{ __html: wire.lines }} /> : null;
}

/** One with no picture stands on a ground of its own colours: its icon, and behind it the same again, large and out of focus. */
export const Stand = ({ thing, size }: { thing: Thing; size: number }) => <span className={styles.stand}><span aria-hidden><ThingIcon thing={thing} size={size} /></span><ThingIcon thing={thing} size={size} /></span>;

/** Whether what is under the pointer, or has the focus, plays: a moment after it comes there, and for nobody who asked for less motion. */
export function usePlaying(): { playing: boolean; on: { onPointerEnter: () => void; onPointerLeave: () => void; onFocus: () => void; onBlur: () => void } } {
  const [playing, setPlaying] = React.useState(false);
  const timer = React.useRef(0);
  const start = () => { window.clearTimeout(timer.current); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) timer.current = window.setTimeout(() => setPlaying(true), 220); };
  const stop = () => { window.clearTimeout(timer.current); setPlaying(false); };
  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  return { playing, on: { onPointerEnter: start, onPointerLeave: stop, onFocus: start, onBlur: stop } };
}
