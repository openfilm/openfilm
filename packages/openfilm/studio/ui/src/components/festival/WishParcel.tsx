import { useId } from 'react';
import s from './WishParcel.module.css';

// A letter in a small film box. Keep the hinges fixed when the lid lifts.
export function WishParcel({ size, mode = 'ready' }: {
  size: number;
  mode?: 'ready' | 'reading' | 'opening' | 'waiting' | 'empty';
}) {
  const id = 'parcel' + useId().replace(/[^a-z0-9]/gi, '');
  return <svg className={s.parcel} data-mode={mode} width={size} height={size} viewBox="0 0 84 84" aria-hidden="true" fill="none">
    <defs>
      <linearGradient id={id+'box'} x1="0" y1="0" x2=".28" y2="1">
        <stop stopColor="#ff8851"/><stop offset=".4" stopColor="#f45238"/><stop offset="1" stopColor="#be281d"/>
      </linearGradient>
      <linearGradient id={id+'paper'} x2="0" y2="1">
        <stop stopColor="#fffaf0"/><stop offset="1" stopColor="#ffd29a"/>
      </linearGradient>
    </defs>
    <path fill="#65191c" stroke="#ffaf72" strokeWidth="1.6" d="M7 36 26 27h48l3 8-15 10-53-2Z"/>
    <g className={s.lid}>
      <path d="m24 27-1-9a3 3 0 0 1 3-3l44-1a3 3 0 0 1 3 3l2 12-49 2Z" fill="#c93926"/>
      <path d="M25 19 72 18l2 10-48 1Z" fill="#882522"/>
      <path d="m24 18 47-1" stroke="#ff9461" strokeWidth="1.8"/>
    </g>
    <g className={s.letter}>
      <g transform="rotate(-13 38 28)">
        <rect x="16" y="11" width="44" height="32" rx="3" fill={'url(#'+id+'paper)'} stroke="#fff1ca"/>
        <path d="m17 14 20 14q1.5 1 3 0l19-14" stroke="#da915b" strokeWidth="1.9"/>
        <path d="m17 40 15-14m27 14L44 26" stroke="#edb273" strokeWidth="1.5"/>
        <circle cx="38" cy="28" r="5.4" fill="#e3452b"/>
        <path d="m37 25 4.1 3-4.1 3Z" fill="#fff4d0"/>
      </g>
    </g>
    <path d="m60 42 17-8-1 29q0 3-3 4L58 74Z" fill="#aa271f"/>
    <path d="M8 39q0-3 3-3l49 5 1 33-48-4q-3 0-3-3Z" fill={'url(#'+id+'box)'}/>
    <path d="m8 38 52 4 17-8" stroke="#ffbd83" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round"/>
    <path d="m60 43 1 30" stroke="#ff8250" strokeWidth="1.4"/>
    <path d="m66 48 6-3m-6 9 6-3m-6 9 6-3m-6 9 6-3" stroke="#ffae65" strokeWidth="2.7" />
    <path d="M35 44c.5 8 4 11 12.5 13C39 57.7 36 61 35 69c-1-8-4.5-11.6-13-13 8.5-.8 11.8-4 13-12Z" fill="#fff1b9"/>
    <g className={s.stars} fill="#ffd47e">
      <path d="M65 0q.8 8 9 9-8 .7-9 9-1-8.3-9-9 8-1 9-9ZM8 17q.6 5.5 6 6-5.4.6-6 6-.6-5.4-6-6 5.4-.5 6-6Z"/>
      <circle cx="79" cy="19" r="2"/>
    </g>
  </svg>;
}
