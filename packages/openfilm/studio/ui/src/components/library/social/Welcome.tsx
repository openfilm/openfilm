import { useId, type ReactNode } from 'react';
import { Film } from 'lucide-react';
import { useLanguage } from '@/i18n';
import { socialWords } from '@/i18n/social';
import { studioHomeWords } from '@/i18n/studio-home';
import styles from './Welcome.module.css';

/** Self-contained artwork for the empty workspace. No media or network access is needed here. */
function Shoreline() {
  const id = useId();
  return (
    <svg aria-hidden="true" className={styles.art} viewBox="0 0 660 236" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={id + 'sky'} x2="0" y2="1">
          <stop stopColor="#445c71" />
          <stop offset=".32" stopColor="#b79e8e" />
          <stop offset=".64" stopColor="#ffd697" />
          <stop offset="1" stopColor="#de926b" />
        </linearGradient>
        <linearGradient id={id + 'sea'} x2="0" y2="1">
          <stop stopColor="#b99379" />
          <stop offset=".71" stopColor="#4f6770" />
          <stop offset="1" stopColor="#344e55" />
        </linearGradient>
        <radialGradient id={id + 'sunset'}>
          <stop stopColor="#ffd290" />
          <stop offset="1" stopColor="#ffbd7e" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path fill={`url(#${id}sky)`} d="M0 0h660v236H0z" />
      <ellipse fill={`url(#${id}sunset)`} cx="435" cy="116" rx="127" ry="130" />
      <circle cx="435" cy="108" r="27" fill="#fff0bb" />
      <path d="M0 69L80 46l61 5 32 15 15-1 100 52 30 9 26 12 12-1 34 7 49 12 50-5 22-17 14-2 5-7 32-10 34-5 36-30 28-11v107H0z" fill="#a08178" />
      <path d="M0 70L200 107l60 20 37 3 36 15 19 1 76 17 39-7 26-1 38-19 24 1 28-14 26 1 51-29v90H0Z" fill="#596570" />
      <path d="M0 159H660V236H0z" fill={`url(#${id}sea)`} />
      <path d="M422 160h30m-52 4h42m-16 3h34m-22 4h21m-52 1h27m-18 4h28m-58 5h31m17 3h27m-46 5h18m-23 5h41m-7 5h24m-82 2h38m-10 6h53m-39 5h69m-91 6h37m-36 12h46" stroke="#f9cda2" strokeWidth="1.6" opacity=".74" />
      <path d="M0 92L60 62l52 12 58 33 35 4 28 12 15 14 50 9 13 11 14 1 42 12-56 6-72-9-75 27L0 207z" fill="#394f58" />
      <path d="M660 75l-57 38-41 5-30 18-28 3-24 23 9 4 42 1 23 6-3 8 33 2 22 12L660 207Z" fill="#344850" />
      <g transform="translate(565 69)">
        <path d="M-7 54l3-40h9l4 40" fill="#ecbf8f" />
        <path d="M0 14L5 13 9 54H1z" fill="#715953" />
        <path d="M-5 25H6l1 8H-6Z" fill="#a55441" />
        <path fill="#233136" d="M-9 14H9v3H-9zM-6 13V5h12v8zM-8 5l8-6 8 6z" />
        <path d="M-4 7H2V12H-4z" fill="#ffdf9c" />
      </g>
      <path fill="#1e333b" d="M660 108l-27 3-15 12-8-3-42 20-20-2-28 19 42 3 47 23-7 10-62 11-33-1-30 17-56 9-22 7h261z" />
      <path d="M0 107l81 34 72-2 42 17 18 18 60 20 30-4 55 24 43 4 21 18H0z" fill="#1b3037" />
      <path fill="none" d="M341 68q5-2 11 4 1-6 9-6m27-15q4-1 8 3 2-4 8-4m-113 48q3-2 7 2 4-6 10-4" stroke="#33353a" strokeLinecap="round" strokeWidth="1.7" />
    </svg>
  );
}

export function Welcome({ children, onChoose }: { children: ReactNode; onChoose: () => void }) {
  const lang = useLanguage();
  const home = studioHomeWords(lang);
  return (
    <div className={styles.welcome} data-social-welcome="">
      <section className={styles.banner}>
        <Shoreline />
        <div className={styles.words}>
          <h2>{home('start')}</h2>
          <p>{home('hint')}</p>
          <button type="button" onClick={onChoose} data-social-choose="">
            <Film size={16} aria-hidden />{socialWords(lang)('choose')}
          </button>
        </div>
      </section>
      {children}
    </div>
  );
}
