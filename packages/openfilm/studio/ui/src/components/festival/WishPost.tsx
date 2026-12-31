import { useId } from 'react';
import styles from './FestivalPerks.module.css';

/** The home's little postbox faces into the scene, with its feet in the snow. */
export function WishPost() {
  const id = useId().replace(/[^a-z0-9]/gi, '');
  const paint = (name: string) => `url(#post-${id}-${name})`;
  return <svg className={styles.post} width="56" height="52" viewBox="0 0 112 104" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={`post-${id}-red`} x2="0" y2="1">
        <stop stopColor="#ffac72"/><stop offset=".29" stopColor="#ff6947"/>
        <stop offset=".72" stopColor="#e13f2e"/><stop offset="1" stopColor="#ab2925"/>
      </linearGradient>
      <linearGradient id={`post-${id}-door`} x2=".15" y2="1">
        <stop stopColor="#fe7146"/><stop offset="1" stopColor="#be2822"/>
      </linearGradient>
      <linearGradient id={`post-${id}-snow`} x2="0" y2="1">
        <stop stopColor="white"/><stop offset=".55" stopColor="#effaff"/><stop offset="1" stopColor="#afcfdf"/>
      </linearGradient>
      <linearGradient id={`post-${id}-paper`} x2="0" y2="1">
        <stop stopColor="#fffdf1"/><stop offset="1" stopColor="#ffe3b0"/>
      </linearGradient>
    </defs>

    {/* A short wooden stand and the rolled edge of the enamel box. */}
    <path fill="#784336" d="M39 77h17v27H39z"/>
    <path fill="#c68150" d="M39 79h10v25H39z"/>
    <path fill="#844136" d="M16 69h67v8q0 5-5 5H21q-5 0-5-5z"/>
    <path stroke="#d89254" strokeWidth="3" strokeLinecap="round" d="M17 77h40"/>
    <path fill={paint('red')} stroke="#982d25" strokeWidth="1.5" d="M11 70V45a23 23 0 0 1 23-23h37v52H15q-4 0-4-4Z"/>
    <path fill={paint('door')} stroke="#962a20" strokeWidth="2" d="M49 74V45a22 22 0 0 1 44 0v25q0 4-4 4Z"/>
    <path stroke="#ffab67" strokeWidth="2.4" d="M53 70V45a18 18 0 0 1 36 0v25Z"/>
    <path fill="#762c25" stroke="#ffb55f" strokeWidth="2" d="M58 44q0-3 3-3h21q3 0 3 3v6H58Z"/>

    {/* HomeSnow projects the live surface behind the flag and letter.
        Other scenes keep the illustrated cap and the drift at the foot. */}
    <path data-post-snow="" fill={paint('snow')} stroke="#a7c4d2" strokeWidth="1.3" strokeLinejoin="round"/>
    <g fill={paint('snow')}>
      <path stroke="#a7c4d2" strokeWidth="1.3" d="M9 42c0-14 12-24 25-24 8-5 15 0 22-2 14-4 31 3 36 16 1 5-4 6-7 3-7-9-20-7-26 1-3 4-5 8-9 8-6 0-4-8-12-7-8 2-13-2-19 5-5 6-10 5-10 0Z"/>
      <path d="M16 100c3-6 10-7 15-6 6-7 14-4 18-1 7-3 12-2 16 2 7-1 12 1 14 5Z"/>
    </g>

    {/* The flag pivots on its brass stud. */}
    <g className={styles.postFlag}>
      <path stroke="#973629" strokeWidth="7" strokeLinecap="round" d="M29 56 23 11"/>
      <path stroke="#ffc569" strokeWidth="4" strokeLinecap="round" d="M29 56 23 11"/>
      <path fill="#f34a32" stroke="#b63628" strokeWidth="1.4" d="M23 8Q14 4 2 11l4 13q9-6 19-2Z"/>
      <path stroke="#ff9763" strokeWidth="2" strokeLinecap="round" d="M5 12q8-5 16-2"/>
      <circle cx="29" cy="56" r="7" fill="#a92c21"/>
      <circle cx="29" cy="55" r="5.6" fill="#ffcc73"/>
      <circle cx="29" cy="55" r="2.3" fill="#b95727"/>
    </g>

    <g className={styles.postLetter}>
      <g transform="rotate(10 84 55)">
        <rect x="63" y="42" width="41" height="28" rx="3.5" fill="#6e1917" opacity=".34"/>
        <rect x="63" y="40" width="41" height="27" rx="3" fill={paint('paper')} stroke="#e5ab68" strokeWidth="1.4"/>
        <path d="M65 65 82 51h3l17 14" stroke="#e9ad69" strokeWidth="1.6"/>
        <path d="m64 42 17 13q2.5 2 5 0l17-13" fill="#fff9e6" stroke="#d99252" strokeWidth="1.8"/>
        <path fill="#e54934" d="M83.5 60c-1-1-7-4.7-7-8.5 0-4.5 5.2-5.2 7-2 2-3.2 7-2.5 7 2 0 3.8-6 7.5-7 8.5Z"/>
      </g>
    </g>
    <path className={styles.postSpark} fill="#ffcc68" d="M95 5q1 10 10 11-9 1-10 11-1-10-10-11 9-1 10-11Zm11 17q.5 5 5 6-4.5.5-5 6-.5-5.5-5-6 4.5-1 5-6Z"/>
  </svg>;
}
