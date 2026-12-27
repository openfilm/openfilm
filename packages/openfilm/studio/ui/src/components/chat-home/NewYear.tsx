/**
 * The New Year on the composer's top edge (lib/season says when): a plum branch with the year on four lanterns, its
 * nought a reel of film, and under it a sheep, whose year 2027 is, and a lamb with a sparkler. As the home first opens
 * the sheep hops in and the lanterns are lit one after another; while something is being written they burn brighter and
 * the reel turns. The snow (HomeSnow) lies on all of it: now and then the sheep shakes it off, and pressed, the branch
 * does. It is there to be looked at: nothing depends on it, and it says nothing to who does not see it.
 */
import * as React from 'react';
import { roundsTop, type Drift, type Point, type Snow } from '@/lib/snow';
import { useRest } from './HomeAir';
import styles from './NewYear.module.css';

/* how long the sheep and the lanterns take to come, and how often the sheep looks whether enough lies on its back */
const COME_MS = 3200, SHAKES_MS = 11_000;
/* it comes in once, not each time the home is come back to */
let came = false;

const Blossom = ({ x, y, r = 1, pale = false }: { x: number; y: number; r?: number; pale?: boolean }) => (
  <g transform={`translate(${x} ${y}) rotate(${x * 7}) scale(${r})`}>
    {[0, 72, 144, 216, 288].map((turn) => <circle key={turn} cy="-2.3" r="2" transform={`rotate(${turn})`} fill={pale ? '#ffb9ab' : '#f2705f'} />)}
    <circle r="1.2" fill="#ffdf94" />
  </g>
);

const Branch = () => (
  <svg className={styles.branch} width="220" height="80" viewBox="0 0 220 80">
    <path d="M197 78C198 66 192 56 194 44C195 34 188 26 176 20C150 10 110 16 72 12C48 9.5 28 10 8 15C28 12 48 12.5 71 15.5C110 20 148 15 170 24C181 29 185 37 183 47C181 58 186 68 183 78Z" fill="var(--bark)" />
    <path d="M192 42c6-5 9-12 17-14M150 15c-4-5-4-8-9-11M94 14.5c4-4 8-6 14-9M42 11.5c-4-3-6-5-11-7" fill="none" stroke="var(--bark)" strokeWidth="1.7" strokeLinecap="round" />
    <Blossom x={8} y={14} /><Blossom x={31} y={4.6} r={0.85} pale /><Blossom x={75} y={11} r={0.9} pale /><Blossom x={108} y={5} /><Blossom x={141} y={4.4} r={0.9} />
    <Blossom x={146} y={16.4} r={0.8} pale /><Blossom x={184} y={24.4} /><Blossom x={210} y={27.6} r={1.05} /><Blossom x={195} y={39} r={0.8} pale />
  </svg>
);

/* what moves is a box of its own, moved by the graphics chip: a part of an svg would be drawn again at every frame */
const HANG = [[22, 12], [57, 12.6], [92, 15.4], [127, 16]] as const;
function Lantern({ digit, n, red }: { digit: string; n: number; red: string }) {
  const [x, y] = HANG[n]!;
  return (
    <span className={styles.lantern} style={{ left: x - 14, top: y, '--n': n } as React.CSSProperties}>
      <i className={styles.halo} />
      <svg width="28" height="44" viewBox="0 0 28 44">
        <path d="M14 0v7M14 31v4" stroke="var(--gold)" />
        <path d="M9 8.4h10c5.4 2.6 8 6.4 8 10.6s-2.6 8-8 10.6H9C3.6 27 1 23.2 1 19S3.6 11 9 8.4Z" fill={`url(#${red})`} />
        <path d="M10 8.6C5.8 15 5.8 23 10 29.4M18 8.6c4.2 6.4 4.2 14.4 0 20.8" fill="none" stroke="#ffd28f" strokeWidth=".8" opacity=".4" />
        <path d="M9.4 7.4h9.2M9.4 30.4h9.2" stroke="var(--gold)" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M12.6 34.6h2.8l.8 7.4h-4.4Z" fill="#cf3527" />
      </svg>
      <i className={styles.lit} />
      {digit === '0'
        ? <svg className={styles.reel} viewBox="-8 -8 16 16"><circle r="7.2" fill="#fff3d6" />{[0, 72, 144, 216, 288].map((turn) => <circle key={turn} cy="-4.2" r="1.75" transform={`rotate(${turn})`} fill="#cf3a26" />)}<circle r="1.1" fill="#cf3a26" /></svg>
        : <b>{digit}</b>}
    </span>
  );
}

/* its wool is a few rounds, edged as one */
const WOOL = [[17, 20.5, 5.6], [21.5, 15.6, 6.2], [28.6, 15.2, 6.4], [34, 20.4, 5.6], [29.4, 24.6, 5.8], [21.4, 24.8, 5.8], [38.4, 18.6, 2.3]] as const;
const FRINGE = [[8.8, 10.6, 2.5], [12.2, 9.4, 2.8], [15.2, 11, 2.3]] as const;
const Rounds = ({ of }: { of: readonly (readonly [number, number, number])[] }) => (
  <>
    <g fill="var(--edge)">{of.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r + 0.7} />)}</g>
    <g fill="var(--wool)">{of.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} />)}</g>
  </>
);
/** Looking to the left; the lamb is the same one, smaller and without horns. */
function Sheep({ lamb = false }: { lamb?: boolean }) {
  return (
    <>
      <svg width="100%" height="100%" viewBox="0 0 40 34">
        <path d="M17.4 27v5.6M22 28v5.6M29 28v5.6M33.4 27v5.6" stroke="var(--face)" strokeWidth="2.6" strokeLinecap="round" />
        <Rounds of={WOOL} />
        <path d="M24.4 17.4q2.4-2.6 4.6 0M29.6 22.6q2.2-2.2 4.2 0" fill="none" stroke="var(--edge)" strokeWidth=".9" strokeLinecap="round" />
        <path d="M7.4 22.4q5.2 3.6 10.8-1.6" fill="none" stroke={lamb ? '#2f93a2' : '#dc3c2b'} strokeWidth="3.8" strokeLinecap="round" />
        <ellipse cx="17.6" cy="15.4" rx="3.4" ry="1.7" transform="rotate(24 17.6 15.4)" fill="var(--face)" />
        <ellipse cx="11" cy="16" rx="5.5" ry="6.2" transform="rotate(8 11 16)" fill="var(--face)" />
        <Rounds of={FRINGE} />
        {!lamb && <path d="M15.4 11.4c3.2-2.6 6.8 0 6 3-.6 2.2-3.4 2.4-3.8.6" fill="none" stroke="var(--gold)" strokeWidth="2" strokeLinecap="round" />}
        <ellipse cx="8.8" cy="19.6" rx="1.5" ry=".9" fill="#f3a99c" />
      </svg>
      <i className={styles.eyes} />
      {!lamb && <i className={styles.scarf} />}
    </>
  );
}

/* what the snow lies on, on the scene's own 220 by 80 */
export const SCENE_WIDTH = 220;
const bend = ([ax, ay]: Point, [bx, by]: Point, [cx, cy]: Point, [dx, dy]: Point): Point[] => Array.from({ length: 13 }, (_, n) => {
  const t = n / 12, u = 1 - t, of = (a: number, b: number, c: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return [of(ax, bx, cx, dx), of(ay, by, cy, dy)];
});
const animal = (left: number, wide: number) => roundsTop([...WOOL, ...FRINGE]).map(([x, y]): Point => [left + (x * wide) / 40, 76.5 - ((34 - y) * wide) / 40]);
export const SCENE_LEDGES: readonly { name: string; points: readonly Point[]; most: number; thaw?: number }[] = [
  { name: 'branch', points: [...bend([8, 15], [28, 10], [48, 9.5], [72, 12]), ...bend([72, 12], [110, 16], [150, 10], [176, 20]).slice(1), ...bend([176, 20], [184, 24], [189, 29], [192, 35]).slice(1)], most: 3 },
  /* they are warm */
  ...HANG.map(([x, y], n) => ({ name: `lantern ${n}`, points: [[x - 8, y + 10.4], [x - 5, y + 6.6], [x + 5, y + 6.6], [x + 8, y + 10.4]] as const, most: 1.7, thaw: 0.03 })),
  { name: 'sheep', points: animal(139, 47), most: 3.4 },
  { name: 'sheep, small', points: animal(82, 30), most: 2.2 },
];
/** What stands on the composer, with snow drifted against it: the lamb, the sheep, the foot of the tree. */
export const DRIFTS: readonly Drift[] = [[97, 0.9, 15], [160, 1.3, 22], [191, 3.4, 12]];
export const LAMPS: readonly Point[] = HANG.map(([x, y]) => [x, y + 19]);

const play = (node: Element | null, frames: Keyframe[], duration: number, delay = 0) => {
  if (node && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) node.animate(frames, { duration, delay, easing: 'ease-in-out' });
};
const turned = (...by: number[]): Keyframe[] => by.map((deg) => ({ transform: `rotate(${deg}deg)` }));

export const NewYear = React.memo(function NewYear({ year, rolling, snow }: {
  /** the one being welcomed */
  year: number;
  /** something is being written */
  rolling: boolean;
  snow: Snow;
}) {
  const id = React.useId();
  const track = React.useRef<HTMLDivElement>(null);
  const branch = React.useRef<HTMLDivElement>(null), sheep = React.useRef<HTMLSpanElement>(null), lamb = React.useRef<HTMLSpanElement>(null);
  useRest(track);
  const [arriving, setArriving] = React.useState(!came);
  React.useEffect(() => {
    if (came) return undefined;
    const here = setTimeout(() => { came = true; setArriving(false); }, COME_MS);
    return () => clearTimeout(here);
  }, []);
  /* it lies on its back no longer, once it has shaken itself */
  const shakes = React.useCallback((delay = 0) => {
    play(sheep.current, turned(0, -5, 5, -5, 4, -2, 0), 560, delay);
    return setTimeout(() => snow.shake('sheep'), delay + 130);
  }, [snow]);
  React.useEffect(() => {
    const looks = setInterval(() => { if (!track.current?.hasAttribute('data-paused') && snow.laden('sheep') > 0.4) shakes(); }, SHAKES_MS);
    return () => clearInterval(looks);
  }, [snow, shakes]);
  const pressed = () => {
    play(branch.current, turned(0, 1.1, -0.9, 0.7, -0.4, 0), 700);
    snow.shake('branch'); snow.shake('lantern');
    /* what came down on them is shaken off in turn */
    play(lamb.current, [{ transform: 'none' }, { transform: 'translateY(-6px)' }, { transform: 'none' }, { transform: 'translateY(-4px)' }, { transform: 'none' }], 620, 260);
    shakes(760);
  };
  return (
    <div ref={track} className={styles.track} aria-hidden data-new-year={year} data-arriving={arriving || undefined} data-rolling={rolling || undefined}>
      <div className={styles.scene} onClick={pressed}>
        <svg width="0" height="0"><linearGradient id={`${id}-red`} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#e4553b" /><stop offset=".55" stopColor="#cc392a" /><stop offset="1" stopColor="#a62a21" /></linearGradient></svg>
        <div ref={branch} className={styles.hangs}>
          <Branch />
          {[...String(year)].map((digit, n) => <Lantern key={n} digit={digit} n={n} red={`${id}-red`} />)}
        </div>
        {/* the year's own animal: another year brings another */}
        {year === 2027 && <>
          <span className={styles.lamb}><span ref={lamb} className={styles.hop}><Sheep lamb /><i className={styles.stick} /><i className={styles.spark} /></span></span>
          <span className={styles.sheep}><span ref={sheep} className={styles.hop}><Sheep /></span></span>
        </>}
      </div>
    </div>
  );
});
