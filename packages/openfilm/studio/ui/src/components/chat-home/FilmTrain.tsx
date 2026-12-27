/**
 * The little train on the composer's top edge: a film camera that pulls three shots along. It comes in as the home first
 * opens and stands at the right. Its reels turn while something is being written, the pictures held ride in it in place
 * of ours, and what is sent takes it off with it. Pressed, it goes round once. It is there to be looked at: nothing
 * depends on it, and it says nothing to who does not see it.
 */
import * as React from 'react';
import { useRest } from './HomeAir';
import { pictureUrl } from './sample/Sample';
import styles from './FilmTrain.module.css';

/* the ones nearest the camera first */
const OURS = ['train', 'coast', 'sunrise'] as const;
type Going = 'arriving' | 'standing' | 'leaving';
/* it comes in once, not each time the home is come back to */
let came = false;

/* what turns or drifts while it stands is a box of its own over the drawing, moved by the graphics chip: a part of an svg would be drawn again at every frame */
const Reel = ({ x, y, r }: { x: number; y: number; r: number }) => (
  <span className={styles.idle} style={{ left: x - r - 1, top: y - r - 1, width: 2 * r + 2, height: 2 * r + 2 }}>
    <svg className={styles.reel} viewBox={`${-r - 1} ${-r - 1} ${2 * r + 2} ${2 * r + 2}`}>
      <circle r={r} fill="var(--metal)" stroke="var(--line)" strokeWidth=".8" />
      {[0, 120, 240].map((turn) => <circle key={turn} r={r * 0.24} cy={-r * 0.54} transform={`rotate(${turn})`} fill="var(--ink)" />)}
      <circle r={r * 0.13} fill="var(--ink)" />
    </svg>
  </span>
);

const Wheel = ({ x, r }: { x: number; r: number }) => (
  <g transform={`translate(${x} ${38 - r})`}><g className={styles.wheel}>
    <circle r={r - 0.4} fill="var(--ink)" stroke="var(--metal)" strokeWidth="1.2" /><path d={`M0 ${1 - r}V${r - 1}`} stroke="var(--metal)" strokeWidth=".9" />
  </g></g>
);

function Camera() {
  const id = React.useId();
  return (
    <span className={styles.camera}>
      <Reel x={13} y={9} r={5.6} /><Reel x={26.5} y={7.8} r={7} />
      {[0, 1, 2].map((n) => <i key={n} className={styles.steam} style={{ animationDelay: `${n * 0.55}s` }} />)}
      <svg width="54" height="38" viewBox="0 0 54 38">
      <defs>
        <linearGradient id={`${id}-body`} x1="0" y1="0" x2="1" y2=".4"><stop stopColor="#ffe4ce" /><stop offset=".48" stopColor="#f6fafb" /><stop offset="1" stopColor="#a8edf9" /></linearGradient>
        <linearGradient id={`${id}-beam`}><stop stopColor="#fff0d2" stopOpacity=".62" /><stop offset="1" stopColor="#fff0d2" stopOpacity="0" /></linearGradient>
      </defs>
      <path className={styles.beam} d="M47 17.5L92 6V37L47 25.5Z" fill={`url(#${id}-beam)`} />
      <rect x="4" y="28" width="37" height="3.4" rx="1.7" fill="var(--ink)" />
      <rect x="5" y="14" width="32" height="15" rx="4" fill={`url(#${id}-body)`} stroke="var(--line)" strokeWidth=".8" />
      <rect x="9" y="18" width="12" height="7" rx="2" fill="var(--ink)" /><path d="M11 20.2h4" stroke="#a8edf9" strokeWidth="1" strokeLinecap="round" opacity=".7" />
      <path d="M37 18h4.4l5.6-3v13l-5.6-3H37Z" fill="var(--ink)" stroke="var(--metal)" strokeWidth=".8" strokeLinejoin="round" />
      <Wheel x={12} r={4.4} /><Wheel x={23.5} r={4.4} /><Wheel x={35} r={3.4} />
      </svg>
      <i className={styles.rec} />
    </span>
  );
}

export const FilmTrain = React.memo(function FilmTrain({ rolling, leaving, pictures }: {
  /** something is being written */
  rolling: boolean;
  /** what was written is on its way */
  leaving: boolean;
  /** addresses of the pictures held */
  pictures: readonly string[];
}) {
  const track = React.useRef<HTMLDivElement>(null);
  useRest(track);
  const [going, setGoing] = React.useState<Going>(came ? 'standing' : 'arriving');
  React.useEffect(() => { came = true; }, []);
  /* sent, it goes; it comes back where nothing came of that */
  const [sent, setSent] = React.useState(leaving);
  if (sent !== leaving) { setSent(leaving); setGoing(leaving ? 'leaving' : 'arriving'); }
  const shots = [...pictures.slice(0, OURS.length), ...OURS.map(pictureUrl)].slice(0, OURS.length).reverse();
  return (
    <div ref={track} className={styles.track} aria-hidden data-film-train={going} data-rolling={rolling || undefined}>
      <div className={styles.train} data-going={going}
        onClick={() => { if (going === 'standing') setGoing('leaving'); }}
        onAnimationEnd={(event) => {
          if (event.target !== event.currentTarget) return;
          if (going === 'arriving') setGoing('standing');
          else if (going === 'leaving' && !leaving) setGoing('arriving');
        }}>
        {shots.map((url, n) => <span key={n} className={styles.car}><img src={url} alt="" draggable={false} /><i /><i /></span>)}
        <Camera />
      </div>
    </div>
  );
});
