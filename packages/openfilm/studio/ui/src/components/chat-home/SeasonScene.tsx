/**
 * What Chat's home is dressed in over Christmas and the New Year (lib/season): a string of lights along the top of the
 * page, snow coming down behind the words, the season's greeting (at Christmas with a hat on its first letter), and,
 * standing on the composer, a tree with its presents and a snowman filming them. The red present is a button: an idea
 * for whoever has none (ChatHome).
 *
 * Everything that moves is a layer of its own, moved or faded as a whole, so nothing is drawn again as it moves. It
 * all stands still while the window is not the one in use, and for those who asked for less motion.
 */
import * as React from 'react';
import { useThemeChanges } from '@/lib/theme-changes';
import { Tooltip } from '../Tooltip';
import styles from './SeasonScene.module.css';

/** Whether the window is the one in use: what moves only to be pleasant stands still while it is not. */
function useWindowInUse(): boolean {
  return React.useSyncExternalStore((changed) => {
    window.addEventListener('focus', changed);
    window.addEventListener('blur', changed);
    document.addEventListener('visibilitychange', changed);
    return () => {
      window.removeEventListener('focus', changed);
      window.removeEventListener('blur', changed);
      document.removeEventListener('visibilitychange', changed);
    };
  }, () => document.hasFocus() && !document.hidden);
}

/* ── the lights along the top: a wire in even swags, three lamps in each, in three groups that dim in turn ── */
const COLOURS = ['#ffd45c', '#ff6b5e', '#8fe3ff', '#ffa6c9'];
const SWAG = 148, SAG = 52, SWAGS = 18;
const WIRE = `M0 4${Array.from({ length: SWAGS }, (_, i) => `Q${SWAG * (i + 0.5)} ${4 + SAG} ${SWAG * (i + 1)} 4`).join('')}`;
const LAMPS = Array.from({ length: SWAGS * 3 }, (_, i) => {
  const along = [0.2, 0.5, 0.8][i % 3]!;
  return { at: `translate(${SWAG * (Math.floor(i / 3) + along)} ${4 + 2 * (1 - along) * along * SAG}) rotate(${[12, 0, -12][i % 3]})`, colour: COLOURS[i % 4]!, group: (i + Math.floor(i / 3)) % 3 };
});

function Lights() {
  const box = `0 0 ${SWAG * SWAGS} 60`;
  return (
    <div className={styles.lights}>
      <svg viewBox={box}><path d={WIRE} fill="none" stroke="var(--wire)" strokeWidth="2" />{LAMPS.map(({ at }) => <rect key={at} transform={at} x="-2.8" y="-1" width="5.6" height="6" rx="1.5" fill="var(--wire)" />)}</svg>
      {[0, 1, 2].map((group) => (
        <svg key={group} viewBox={box} className={styles.lit}>
          {LAMPS.filter((lamp) => lamp.group === group).map(({ at, colour }) => (
            <g key={at} transform={at} fill={colour}>
              <ellipse cy="13" rx="15" ry="16" opacity=".2" />
              <path d="M0 4C4.5 6 6 10 6 13.5S3.5 20 0 21.5-6 17-6 13.5-4.5 6 0 4z" />
              <path d="M-2.5 9.5q-1.3 2-1.1 5" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" fill="none" opacity=".8" />
            </g>
          ))}
        </svg>
      ))}
    </div>
  );
}

/* ── the snow ── */
interface Flake {
  x: number; y: number;
  /** 0 far, small and slow; 1 near */
  near: number;
  /** where it is in its sway */
  turn: number;
  /** how far gone, once it lies on the composer */
  gone: number;
}
/* how many are in the air over each 100 px of the page, how often they are drawn, how long one lies before it is gone */
const FLAKES = 6, FRAME_MS = 30, LIES_S = 1.6;

/** Snow behind the words: what is near comes to lie on the composer (`ground`), the rest goes on down behind it. */
function Snow({ ground, falling }: { ground: React.RefObject<HTMLElement | null>; falling: boolean }) {
  const canvas = React.useRef<HTMLCanvasElement>(null);
  /* those in the air, kept as it stops and starts again */
  const air = React.useRef<Flake[] | null>(null);
  const theme = useThemeChanges();
  React.useEffect(() => {
    const el = canvas.current, pen = el?.getContext('2d');
    if (!el || !pen) return undefined;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const colour = getComputedStyle(el).color;
    let width = 0, height = 0, full = 0;
    let edge = { left: 0, right: 0, top: Infinity };
    const overIt = ({ x, near }: Flake) => near > 0.35 && x > edge.left && x < edge.right;
    const flake = (y: number): Flake => ({ x: Math.random() * width, y, near: Math.random(), turn: Math.random() * 6.3, gone: 0 });
    const draw = () => {
      pen.clearRect(0, 0, width, height);
      pen.fillStyle = colour;
      for (const { x, y, near, gone } of air.current ?? []) {
        pen.globalAlpha = (0.3 + 0.6 * near) * (1 - gone);
        pen.beginPath();
        pen.arc(x, y, 0.9 + 2.2 * near * near, 0, 6.3);
        pen.fill();
      }
    };
    const measure = () => {
      const box = el.getBoundingClientRect(), on = ground.current?.getBoundingClientRect();
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      width = box.width;
      height = box.height;
      full = Math.round(width / 100 * FLAKES);
      el.width = Math.round(width * scale);
      el.height = Math.round(height * scale);
      pen.scale(scale, scale);
      if (on) edge = { left: on.left - box.left + 10, right: on.right - box.left - 10, top: on.top - box.top };
      /* it is snowing already as the page opens */
      air.current ??= Array.from({ length: full }, () => { const one = flake(Math.random() * height); return overIt(one) ? { ...one, y: Math.random() * edge.top } : one; });
      draw();
    };
    const sized = new ResizeObserver(measure);
    sized.observe(el);
    if (still) return () => sized.disconnect();

    let frame = 0, last = 0, due = 0;
    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      if (now - last < FRAME_MS) return;
      const seconds = Math.min((now - last) / 1000, 0.1);
      last = now;
      for (const one of air.current ?? []) {
        if (one.gone) { one.gone += seconds / LIES_S; continue; }
        const was = one.y;
        one.y += (12 + 30 * one.near) * seconds;
        one.x += Math.sin(now / 1400 + one.turn) * (4 + 9 * one.near) * seconds;
        if (was < edge.top && one.y >= edge.top && overIt(one)) { one.y = edge.top - 1; one.gone = 0.01; }
      }
      const left = (air.current ?? []).filter(({ y, gone }) => gone < 1 && y < height + 4);
      /* a few at a time, so they do not come down in a line */
      due = falling ? Math.min(due + seconds * full / 12, 2) : 0;
      while (due >= 1 && left.length < full) { left.push(flake(-4)); due -= 1; }
      air.current = left;
      draw();
      if (!left.length && !falling) cancelAnimationFrame(frame);
    };
    /* not while the page is scrolled past it */
    const seen = new IntersectionObserver(([now]) => { cancelAnimationFrame(frame); if (now?.isIntersecting) frame = requestAnimationFrame(step); });
    seen.observe(el);
    return () => { cancelAnimationFrame(frame); sized.disconnect(); seen.disconnect(); };
  }, [ground, falling, theme]);
  return <canvas ref={canvas} className={styles.snow} />;
}

/** The sky over the home, with its lights and its snow. `ground`: the composer. */
export function SeasonSky({ ground }: { ground: React.RefObject<HTMLElement | null> }) {
  const inUse = useWindowInUse();
  return <div className={styles.sky} data-still={!inUse || undefined} aria-hidden data-season-sky=""><Lights /><Snow ground={ground} falling={inUse} /></div>;
}

/** The season's greeting. `^` in its words is before the letter the hat is on. */
export function SeasonGreeting({ words }: { words: string }) {
  const inUse = useWindowInUse();
  const [before = '', marked] = words.split('^');
  if (marked === undefined) return <>{words}</>;
  const [first = '', ...rest] = Array.from(marked);
  return (
    <>
      {before}
      <span className={styles.hatted} data-still={!inUse || undefined}>
        {first}
        <svg className={styles.hat} viewBox="0 0 64 54" aria-hidden>
          <g className={styles.tip}>
            <path d="M12 38C12 18 24 4 38 5c10 .8 17 8 17.5 18-5-5-10-6-14-4 6 5 10 11 11 19z" fill="#e5484d" />
            <path d="M41.5 19c6 5 10 11 11 19H40c1-8 .5-14-3-20 1.5 0 3 .3 4.5 1z" fill="#c2343d" />
            <circle cx="55" cy="26" r="6.5" fill="#f8fcfe" />
            <path d="M55.5 32.5a6.5 6.5 0 0 0 5.2-9.6q-1 6.2-8 9 1.3.7 2.8.6z" fill="#cfe0e9" />
          </g>
          <rect x="6" y="35" width="52" height="14" rx="7" fill="#f8fcfe" />
          <path d="M7 43.5q25 5 50 0-1.5 5.5-6 5.5H13q-4.5 0-6-5.5z" fill="#d5e5ed" />
        </svg>
      </span>
      {rest.join('')}
    </>
  );
}

/* ── what stands on the composer: both drawings have their ground at y 168, which is its upper edge ── */

/* the tree's three tiers from its top, each the rime along its edge and its green; the wires round it, and their bulbs */
const TIERS = [
  ['M98 24C104.8 39.6 117 58 132 67Q136 72 128 73Q118 80 108 75Q98 83 88 75Q78 80 68 73Q60 72 64 67C79 58 91.2 39.6 98 24Z', 'M98 23C104.1 37.1 115.1 53.7 128.5 61.5Q132.5 66.5 124.5 67.5Q115.7 74.5 106.8 69.5Q98 77.5 89.2 69.5Q80.3 74.5 71.5 67.5Q63.5 66.5 67.5 61.5C80.9 53.7 91.9 37.1 98 23Z'],
  ['M98 46C107.8 66.1 125.4 89.7 147 102Q151 107 143 108Q131.8 115 120.5 110Q109.3 118 98 110Q86.8 118 75.5 110Q64.3 115 53 108Q45 107 49 102C70.6 89.7 88.2 66.1 98 46Z', 'M98 45C107.1 63.5 123.5 85.3 143.5 96.5Q147.5 101.5 139.5 102.5Q129.1 109.5 118.8 104.5Q108.4 112.5 98 104.5Q87.6 112.5 77.3 104.5Q66.9 109.5 56.5 102.5Q48.5 101.5 52.5 96.5C72.5 85.3 88.9 63.5 98 45Z'],
  ['M98 75C110.6 98.5 133.3 126.1 161 141Q165 146 157 147Q145.2 154 133.4 149Q121.6 157 109.8 149Q98 157 86.2 149Q74.4 157 62.6 149Q50.8 154 39 147Q31 146 35 141C62.7 126.1 85.4 98.5 98 75Z', 'M98 74C109.9 95.9 131.3 121.7 157.5 135.5Q161.5 140.5 153.5 141.5Q142.4 148.5 131.3 143.5Q120.2 151.5 109.1 143.5Q98 151.5 86.9 143.5Q75.8 151.5 64.7 143.5Q53.6 148.5 42.5 141.5Q34.5 140.5 38.5 135.5C64.7 121.7 86.1 95.9 98 74Z'],
] as const;
const WIRES = 'M71.5 58.9Q94.7 65 117.9 53.1M57.2 93.6Q92.9 101.8 128.7 85.9M43.9 132.4Q91.7 142.1 139.5 123.7';
const BULBS = [[83.1, 60.8], [106.3, 57.9], [66.1, 95.3], [84, 96.4], [101.9, 94.4], [119.8, 89.5], [53.5, 134.1], [72.6, 135.7], [91.7, 135.1], [110.8, 132.2], [129.9, 127.1]] as const;
/* the snow each stands in, which lies over the composer's edge and hangs down it in soft ends */
const DRIFTS = {
  tree: 'M0 170q1-6 13-7 11-9 30-5 16-8 38-2 18-7 41-1 20-7 42 0 18-6 36 1 19-4 31 4 15-1 18 6 1 5-9 6-9 0-14 3-8 5-18 1-12-5-24 1-13 6-27 0-14-5-28 1-15 6-29 0-13-5-26 0-12 5-23 0-9-4-18-1-14 3-23-1-11-1-10-6z',
  maker: 'M0 170q2-6 16-7 14-8 34-4 17-8 40-2 24-8 50-1 22-7 42 2 16-3 24 5 10 1 10 7-1 5-12 5-10-1-17 3-10 5-22 0-12-4-25 1-14 6-28 0-14-5-28 1-14 5-27 0-12-5-23-1-12 4-22-1-12-2-12-8z',
};

/* a present: its box, its lid (which lifts on the one that is a button) and the ribbon round them */
function Present({ x, y, width, height, lid, colours: [box, dark, ribbon, ribbonDark] }: { x: number; y: number; width: number; height: number; lid: number; colours: readonly [box: string, dark: string, ribbon: string, ribbonDark: string] }) {
  const middle = x + width / 2, wide = width * 0.17, side = x + width * 0.64;
  return (
    <>
      <rect x={x} y={y + lid - 2} width={width} height={height - lid + 2} rx="4" fill={box} />
      <path d={`M${side} ${y + lid}H${x + width}v${height - lid}H${side}z`} fill={dark} opacity=".5" />
      <path d={`M${middle - wide / 2} ${y + lid}h${wide}v${height - lid}h${-wide}z`} fill={ribbon} />
      <g className={styles.lid}>
        <rect x={x - 3} y={y} width={width + 6} height={lid} rx="3.5" fill={box} />
        <path d={`M${x} ${y + lid}h${width}v2.5h${-width}z`} fill={dark} opacity=".5" />
        <path d={`M${middle - wide / 2} ${y}h${wide}v${lid}h${-wide}z`} fill={ribbon} />
        <path d={`M${middle} ${y + 1}c-4-12-17-14-18-6.5-.6 5 8 7 18 6.5zM${middle} ${y + 1}c4-12 17-14 18-6.5 .6 5-8 7-18 6.5z`} fill={ribbon} />
        <path d={`M${middle} ${y + 1}c-3-6-9-9-11.5-6-1.4 2.6 4 6 11.5 6zM${middle} ${y + 1}c3-6 9-9 11.5-6 1.4 2.6-4 6-11.5 6z`} fill={ribbonDark} />
        <rect x={middle - 4} y={y - 3.5} width="8" height="7" rx="3" fill={ribbon} />
      </g>
    </>
  );
}

/* a reel of the camera: five holes round its middle */
function Reel({ className, r }: { className: string | undefined; r: number }) {
  const holes = Array.from({ length: 5 }, (_, i) => { const turn = (i / 5) * Math.PI * 2; return [Math.sin(turn) * r * 0.535, -Math.cos(turn) * r * 0.535] as const; });
  return (
    <svg className={`${styles.reel} ${className}`} viewBox={`${-r} ${-r} ${2 * r} ${2 * r}`}>
      <circle r={r} fill="var(--camera)" />
      {holes.map(([x, y]) => <circle key={x} cx={x} cy={y} r={r * 0.228} fill="var(--camera-hole)" />)}
      <circle r={r * 0.16} fill="var(--camera-deep)" />
    </svg>
  );
}

/** The tree and the snowman, in the composer's own box. `gift`: what the red present is for; pressed, `onGift`. */
export function SeasonFigures({ gift, onGift }: { gift: string; onGift: () => void }) {
  const inUse = useWindowInUse();
  const still = !inUse || undefined;
  return (
    <>
      <svg className={styles.defs} aria-hidden>
        <linearGradient id="of-season-bough" x1=".1" y1="0" x2=".8" y2="1"><stop offset="0" stopColor="#57c690" /><stop offset=".5" stopColor="#2f9e6c" /><stop offset="1" stopColor="#1c7a55" /></linearGradient>
        <linearGradient id="of-season-shade"><stop offset=".55" stopColor="#0b4b37" stopOpacity="0" /><stop offset="1" stopColor="#0b4b37" stopOpacity=".34" /></linearGradient>
        <linearGradient id="of-season-rime"><stop offset="0" stopColor="#fff" /><stop offset="1" stopColor="#d7e8f0" /></linearGradient>
        <linearGradient id="of-season-drift" x2="0" y2="1"><stop offset=".3" stopColor="#fff" /><stop offset="1" stopColor="#d3e5ee" /></linearGradient>
        <radialGradient id="of-season-body" cx=".36" cy=".3" r=".85"><stop offset="0" stopColor="#fff" /><stop offset=".55" stopColor="#f1f8fb" /><stop offset="1" stopColor="#b9d3e0" /></radialGradient>
        <radialGradient id="of-season-head" cx=".36" cy=".42" r=".8"><stop offset="0" stopColor="#fff" /><stop offset=".6" stopColor="#f3f9fc" /><stop offset="1" stopColor="#bfd7e3" /></radialGradient>
        {TIERS.map(([, green], i) => <clipPath key={green} id={`of-season-tier-${i}`}><path d={green} /></clipPath>)}
      </svg>
      <div className={styles.tree} data-still={still}>
        <Tooltip label={gift}>
          <button type="button" className={styles.gift} aria-label={gift} onClick={onGift} data-season-gift="">
            <svg viewBox="150 98 62 72" aria-hidden><Present x={156} y={116} width={50} height={52} lid={11} colours={['#e5484d', '#a82b35', '#fff3d6', '#e8cf9c']} /></svg>
          </button>
        </Tooltip>
        <svg viewBox="0 0 255 186" aria-hidden>
          <path d="M88 142h20l3 26H85z" fill="#8d5f43" /><path d="M98 142h10l3 26H98z" fill="#6d452f" />
          {[2, 1, 0].map((i) => {
            const [rime, green] = TIERS[i]!;
            return (
              <React.Fragment key={i}>
                <path d={rime} fill="url(#of-season-rime)" /><path d={green} fill="url(#of-season-bough)" /><path d={green} fill="url(#of-season-shade)" />
                {/* the shadow of the tier over it */}
                {i ? <g clipPath={`url(#of-season-tier-${i})`}><path d={TIERS[i - 1]![0]} transform="translate(0 6)" fill="#0f5a41" opacity=".4" /></g> : null}
              </React.Fragment>
            );
          })}
          <path d={WIRES} fill="none" stroke="#0d5039" strokeWidth="1.6" opacity=".5" />
          <g fill="#0d5039" opacity=".45">{BULBS.map(([x, y]) => <circle key={x} cx={x} cy={y} r="3.3" />)}</g>
        </svg>
        {[0, 1, 2].map((group) => (
          <svg key={group} viewBox="0 0 255 186" className={styles.lit} aria-hidden>
            {BULBS.map(([x, y], i) => (i % 3 === group ? (
              <g key={x} fill={COLOURS[i % 4]}><circle cx={x} cy={y} r="7.5" opacity=".26" /><circle cx={x} cy={y} r="3.3" /><circle cx={x - 1} cy={y - 1.1} r="1" fill="#fff" opacity=".85" /></g>
            ) : null))}
          </svg>
        ))}
        <i className={styles.halo} aria-hidden />
        <svg viewBox="0 0 255 186" aria-hidden>
          <path d="M98 9.5L101.5 17.1L109.9 18.1L103.7 23.9L105.3 32.1L98 28L90.7 32.1L92.3 23.9L86.1 18.1L94.5 17.1Z" fill="#ffcb3d" stroke="#ffcb3d" strokeWidth="4" strokeLinejoin="round" />
          <path d="M98 12.8L100.5 18L106.2 18.7L102 22.7L103.1 28.4L98 25.6L92.9 28.4L94 22.7L89.8 18.7L95.5 18Z" fill="#ffe79a" />
          <Present x={24} y={137} width={34} height={31} lid={8} colours={['#55bfd0', '#2c8ea3', '#ffd45c', '#dba92c']} />
          <path d={DRIFTS.tree} fill="url(#of-season-drift)" />
        </svg>
      </div>
      <div className={styles.maker} data-still={still} aria-hidden>
        <svg viewBox="0 0 217 186" className={styles.snowman}>
          <circle cx="150" cy="128" r="38" fill="url(#of-season-body)" /><circle cx="149" cy="78" r="26.5" fill="url(#of-season-head)" />
          {/* the scarf's end, then the scarf */}
          <path d="M165 103l12 25q-7 5-13.5 2l-8.5-23z" fill="#c9363f" /><path d="M163.5 129l2 5.5M168.3 129.5l1.5 5.5M173 128l1.2 5" stroke="#c9363f" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M124.5 97.5q24 13.5 50 0 3 5 0 9.5-25 13-51 0-2-5 1-9.5z" fill="#e5484d" /><path d="M124.5 97.5q24 13.5 50 0 1.2 2 1.2 4-26 12-52.2 0 0-2 1-4z" fill="#f4737a" />
          <g fill="#2c3d46"><ellipse cx="134" cy="77" rx="3" ry="3.5" /><ellipse cx="149" cy="76" rx="3" ry="3.5" /><circle cx="147" cy="124" r="3" /><circle cx="147" cy="138.5" r="3" /></g>
          <circle cx="133" cy="75.6" r="1.1" fill="#fff" /><circle cx="148" cy="74.6" r="1.1" fill="#fff" />
          <path d="M140.5 81l-20 5q-2 .8-.2 1.9l21.7.6z" fill="#ff9a3d" /><path d="M141 85.5l-20.5 1.8-.2.6 21.7.6z" fill="#e87c1e" opacity=".75" />
          <path d="M137.5 93.5q6.5 4 13-.5" fill="none" stroke="#2c3d46" strokeWidth="2.2" strokeLinecap="round" /><circle cx="158" cy="87" r="4.8" fill="#ffb3b0" opacity=".7" />
          {/* its cap */}
          <path d="M122 66C122 43 136 35.5 151 37s26 13 25 33z" fill="#2f9e63" /><path d="M151 37c15 1.5 26 13 25 33l-15-5c3-12-2-22-10-28z" fill="#237c4d" />
          <path d="M119.5 62q28.5-9.5 59 5.5 3 4.5-.5 9-30-15-58-5.5-3.5-4.5-.5-9z" fill="#f8fcfe" /><path d="M150 58.8q14 1.7 28.5 8.7 3 4.5-.5 9-13.5-7-28-8.5z" fill="#d5e5ed" />
          <circle cx="153.5" cy="35" r="8.5" fill="#f8fcfe" /><path d="M154.5 43.4a8.5 8.5 0 0 0 6.4-12.6q-1.2 8-10.2 12.2 1.8.6 3.8.4z" fill="#cfe0e9" />
          {/* its hand, on the camera */}
          <path d="M114 122Q105 117 98 107M104 114.5l-8 1M101 110.5l-.5-7" fill="none" stroke="#83593f" strokeWidth="3.4" strokeLinecap="round" />
        </svg>
        <svg viewBox="0 0 217 186"><path d="M66 112L47 168M66 112l19 56M66 112v56" stroke="var(--camera-deep)" strokeWidth="3.6" strokeLinecap="round" /><rect x="56" y="104" width="20" height="9" rx="3" fill="var(--camera-deep)" /></svg>
        <Reel className={styles.reelFront} r={14} /><Reel className={styles.reelBack} r={11.5} />
        <svg viewBox="0 0 217 186">
          <path d="M42 80L24.5 72.5q-3.5-1.3-3.5 2.2V102q0 3.5 3.5 2.2L42 96.5z" fill="var(--camera-deep)" /><path d="M25 74.5q-2.3-.9-2.3 1.5v24.7q0 2.4 2.3 1.5z" fill="#7fd3e4" />
          <rect x="38" y="72" width="54" height="33" rx="7" fill="var(--camera)" /><path d="M38 92h54v6a7 7 0 0 1-7 7H45a7 7 0 0 1-7-7z" fill="var(--camera-deep)" opacity=".55" /><rect x="90" y="77" width="10" height="12" rx="3" fill="var(--camera-deep)" />
          <path d="M46 98.5h17" stroke="var(--camera-hole)" strokeWidth="2.6" strokeLinecap="round" opacity=".7" />
          <path d={DRIFTS.maker} fill="url(#of-season-drift)" />
        </svg>
        <i className={styles.rec} />
      </div>
    </>
  );
}
