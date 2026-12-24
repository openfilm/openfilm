import * as React from 'react';
import { Tooltip } from '../Tooltip';
import styles from './SeasonScene.module.css';

/* Two arcs of warm lights. Repeat at a fixed size so the stars stay small on wide displays. */
const lights = [0, 1].flatMap(row => Array.from({ length: 7 }, (_, i) => {
  const t = (i + 1) / 8;
  return { x: (row + t) * 280, y: 4 * t * (1 - t) * (row ? 28 : 37) - 5, drop: !row && i === 2 ? 24 : row && i === 4 ? 14 : 0 };
}));

/* The wire stays still. Only the two sets of bulbs and the two sheets of snow change opacity or position. */
export const SeasonSky = React.memo(function SeasonSky() {
  const id = React.useId();
  const sky = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const node = sky.current!;
    let visible = true;
    const pause = () => node.toggleAttribute('data-paused', !visible || !document.hasFocus());
    const observer = new IntersectionObserver(([entry]) => { visible = Boolean(entry?.isIntersecting); pause(); });
    observer.observe(node);
    window.addEventListener('blur', pause);
    window.addEventListener('focus', pause);
    pause();
    return () => {
      observer.disconnect();
      window.removeEventListener('blur', pause);
      window.removeEventListener('focus', pause);
    };
  }, []);
  return (
    <div ref={sky} className={styles.sky} aria-hidden data-season-sky="">
      <svg className={styles.lights} width="100%" height="88">
        <defs>
          <radialGradient id={`${id}-glow`}>
            <stop stopColor="#ffda7b" stopOpacity=".44" /><stop offset=".55" stopColor="#ffcb68" stopOpacity=".12" /><stop offset="1" stopColor="#ffcb68" stopOpacity="0" />
          </radialGradient>
          <pattern id={id} width="560" height="88" patternUnits="userSpaceOnUse">
            <path d="M0-5Q140 69 280-5Q420 51 560-5" stroke="var(--cord)" fill="none" />
            {lights.filter(lamp => lamp.drop).map(({ x, y, drop }) => <path key={x} d={`M${x} ${y}v${drop}`} stroke="var(--cord)" />)}
          </pattern>
          {[0, 1].map(group => (
            <pattern key={group} id={`${id}-bulbs-${group}`} width="560" height="88" patternUnits="userSpaceOnUse">
              {lights.map(({ x, y, drop }, i) => i % 2 === group && (
                <g key={x} transform={`translate(${x} ${y + drop})`}>
                  <circle r={drop ? 22 : 14} fill={`url(#${id}-glow)`} />
                  {drop ? <path d="M0-10Q1-1 8 0 1 1 0 11-1 1-8 0-1-1 0-10" fill="var(--gold)" />
                    : <circle r={i % 3 ? 2.2 : 3} fill="var(--bulb)" />}
                </g>
              ))}
            </pattern>
          ))}
        </defs>
        <rect width="100%" height="100%" fill={`url(#${id})`} />
        {[0, 1].map(group => <rect key={group} className={styles.bulbs} width="100%" height="100%" fill={`url(#${id}-bulbs-${group})`} />)}
      </svg>
      <div className={styles.snow}><i /><i /></div>
      <svg className={styles.stars} width="100%" height="100%">
        <defs>
          <pattern id={`${id}-stars`} width="476" height="258" patternUnits="userSpaceOnUse" fill="currentColor">
            <path d="M74 118q1 6 5 6-4 0-5 6-1-6-5-6 4 0 5-6M350 191q1 5 4 5-3 0-4 5-1-5-4-5 3 0 4-5" />
            <path d="M28 170h.1m14 32h.1M124 92h.1m49 109h.1M202 123h.1m12 55h.1m78-81h.1m49 34h.1m60 99h.1M424 74h.1m35 84h.1M215 24h.1"
              stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" opacity=".66" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${id}-stars)`} />
      </svg>
    </div>
  );
});

/** A small burst of light over each city, clear of the greeting and the editable area. */
function Burst({ x, y, size }: { x: number; y: number; size: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`} fill="currentColor">
      {Array.from({ length: 12 }, (_, i) => (
        <g key={i} transform={`rotate(${i * 30})`}>
          <path d={i % 2 ? 'M0-6v-7' : 'M0-9v-10'} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cy={i % 2 ? -18 : -24} r="1.2" />
        </g>
      ))}
    </g>
  );
}

/* The distant snow passes behind the skyline. These few flakes land on the ledges, roofs and
   treetops in new-year-cities.svg, in the same coordinates at every window width. */
const west = [[29, 106], [53, 97], [81, 84], [112, 105], [146, 108], [166, 76], [201, 97], [235, 116]] as const;
const east = [[541, 115], [572, 81], [601, 77], [636, 102], [669, 106], [685, 79], [710, 91], [732, 96], [752, 105]] as const;

function CitySnow({ ledges }: { ledges: readonly (readonly [number, number])[] }) {
  return ledges.map(([x, y]) => (
    <circle key={x} className={styles.flake} cx={x} cy={y} r={x % 2 ? 1.85 : 1.35}
      style={{ animationDuration: `${5 + x % 4}s`, animationDelay: `-${(x + y) % 47 / 10}s` }} />
  ));
}

export const SeasonCities = React.memo(function SeasonCities() {
  return (
    <div className={styles.cities} aria-hidden data-season-cities="">
      <svg viewBox="0 0 390 126"><Burst x={33} y={53} size={1} /><CitySnow ledges={west} /></svg>
      <svg viewBox="390 0 390 126"><Burst x={615} y={32} size={1.14} /><CitySnow ledges={east} /></svg>
    </div>
  );
});

/* A continuous strip of land inside the zero. Moving one strip's width returns to the same view. */
function Earth() {
  const id = React.useId();
  return (
    <g transform="translate(164 62) rotate(-12)">
      <clipPath id={id}><circle r="42" /></clipPath>
      <radialGradient id={`${id}-shade`} cx=".33" cy=".24" r=".8">
        <stop stopColor="#e0faff" stopOpacity=".32" />
        <stop offset=".55" stopColor="#d8ffff" stopOpacity="0" />
        <stop offset="1" stopColor="#115596" stopOpacity=".38" />
      </radialGradient>
      <g clipPath={`url(#${id})`}>
        <circle r="42" fill="var(--ocean)" />
        <g className={styles.land} fill="var(--land)">
          {[-180, 0, 180].map(x => (
            <g key={x} transform={`translate(${x} 0)`}>
              {/* Europe, Asia and the islands to the south */}
              <path d="M-9-18l7-6 5 2 4-4-6-2 8-9 12 2 4-6 26-3 14 12 11 1 7 7-14 2-4 8-9 2-8 9-8 2-3 9-6-4-4-8-6 1-3 8-6-13-8-4-4 4-6-3-6 1z" />
              <path d="M43 20l10-5 4 4 3-3 5 10-4 8-9-4-11 1zM-11-29l4 5-4 3-3-4zM47 5l6-3 2 6-4 4-4-1z" />
              {/* Africa */}
              <path d="M-15-11l12-2 6 4 7 1 5 11 7 1-10 10-2 11-9 8-5-2-2-12-4-8-9-1-6-8 4-9zM18 21l3-5 1 6-5 5z" />
              {/* The Americas and Greenland */}
              <path d="M-94-32l17-7 17 4 9 9-7 8-6-2-6 6 2 4-10 2-3 8 8 6-6 1-10-11-4-12-12-3zM-49-39l16-5 4 10-10 8-7-5z" />
              <path d="M-73 4l11 2 8 7 8 3-4 11-8 6-8 11-3-1 1-17-8-11z" />
            </g>
          ))}
        </g>
        <circle r="42" fill={`url(#${id}-shade)`} />
      </g>
    </g>
  );
}

function Digit({ value, x, tilt }: { value: string; x: number; tilt: number }) {
  return (
    <g transform={`translate(${x} 62) rotate(${tilt})`}>
      {value === '2' || value === '7'
        ? <path d={value === '2' ? 'M-23-16C-16-41 23-38 23-14C23 3 4 10-24 32H25' : 'M-25-32H25L-9 32'}
            stroke="var(--ink)" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        : <text textAnchor="middle" y="39" fontWeight="800" fontSize="106" fill="var(--ink)">{value}</text>}
    </g>
  );
}

/** A single New Year mark. The whole drawing opens the greeting card. */
export function SeasonGreeting({ year, label, onOpen }: { year: number; label: string; onOpen: () => void }) {
  const digits = String(year);
  return (
    <Tooltip label={label}>
      <button className={styles.mark} type="button" data-season-gift="" aria-label={`${year} · ${label}`} onClick={onOpen}>
        <span className="sr-only">{year}</span>
        <svg viewBox="0 0 400 124" aria-hidden>
          <Digit value={digits.charAt(0)} x={78} tilt={-3} />
          <Earth />
          <Digit value={digits.charAt(2)} x={251} tilt={3} />
          <Digit value={digits.charAt(3)} x={324} tilt={-2} />
          <g className={styles.confetti}>
            <path fill="var(--sun)" d="M14 53q1 13 12 14-11 1-12 14-1-13-12-14 11-1 12-14M385 41q1 14 12 15-11 1-12 15-1-14-12-15 11-1 12-15M205 6q1 10 9 11-8 1-9 11-1-10-9-11 8-1 9-11"/>
            <circle cx="364" cy="85" r="3.5" fill="var(--sun)" />
            <circle cx="29" cy="36" r="3.5" fill="var(--sun)" />
          </g>
        </svg>
      </button>
    </Tooltip>
  );
}
