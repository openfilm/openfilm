/**
 * What goes in a place that is empty yet, in a few faint lines: a face that smiles, someone who runs, a thing seen from
 * above. Drawn here, so that each place says what it is for before a word of it is read.
 */
import * as React from 'react';

const dot = (x: number, y: number, r = 1.1) => <circle cx={x} cy={y} r={r} fill="currentColor" stroke="none" />;
/** A head with hair, and what its face does. */
const face = (does: React.ReactNode) => <><path d="M14 22c0-8 4-13 10-13s10 5 10 13-4 15-10 15-10-7-10-15z" /><path d="M14 21c2-1 3-4 4-6 3 3 9 4 16 5" opacity=".55" />{does}</>;
const FACES: readonly React.ReactNode[] = [
  <>{dot(20, 24)}{dot(28, 24)}<path d="M21.5 31h5" /></>,
  <><path d="M18.4 24.4c.9-1.4 2.6-1.4 3.4 0M26.2 24.4c.8-1.4 2.5-1.4 3.4 0M20 29.5c2 3 6 3 8 0" /></>,
  <><path d="m18 21.5 4 1.6M30 21.5l-4 1.6M21 32c1.8-1.6 4.2-1.6 6 0" />{dot(20.4, 25)}{dot(27.6, 25)}</>,
  <><circle cx="20" cy="24.6" r="1.7" /><circle cx="28" cy="24.6" r="1.7" /><path d="M18 20.4c1-.9 2.6-.9 3.6 0M26.4 20.4c1-.9 2.6-.9 3.6 0" /><ellipse cx="24" cy="31.6" rx="1.8" ry="2.3" /></>,
  <><path d="m18.2 22.8 3.6-1.5M29.8 22.8l-3.6-1.5M21 32.4c1.8-2 4.2-2 6 0" />{dot(20.4, 25.4)}{dot(27.6, 25.4)}<path d="M20 28.4v1.6" opacity=".6" /></>,
  <><circle cx="20" cy="25" r="1.9" /><circle cx="28" cy="25" r="1.9" /><path d="m18 21.8 3.4-1.8M30 21.8 26.6 20M20.4 32l1.8-1.2 1.8 1.2 1.8-1.2 1.8 1.2" /></>,
];
/** Someone in a few strokes, on their floor. */
const body = (head: readonly [number, number], lines: string) => <><circle cx={head[0]} cy={head[1]} r="3.6" /><path d={lines} strokeWidth="1.9" /></>;
const POSES: readonly React.ReactNode[] = [
  body([24, 9], 'M24 15v13M24 17.5l-5 8M24 17.5l5 8M24 28l-3.5 12.5M24 28l3.5 12.5'),
  body([25, 9], 'M25 15l-1.5 13M25 17.5l-6 6.5M25 17.5l5.5 6M23.5 28l-6 12M23.5 28l5 5.5 1.5 7'),
  body([29, 10], 'M27.5 15.5 22 27M27 17l-7.5 1.5-2.5 5M27 17l4.5 5.5 5-2M22 27l6 4-2 8M22 27l-4 5.5-7 .5'),
  body([21, 12], 'M21 18v11M21 21l7 5M21 29h9M30 29v11M14 30h7M15 30v10'),
  <><path d="M20.6 9.6c0-2.2 1.6-3.8 3.6-3.8 2.2 0 3.6 1.7 3.6 3.7 0 2.1-1.5 3.9-3.6 3.9-1.2 0-2.3-.6-3-1.5l-1.4-.5z" /><path d="M25 15.5v13M25 17.5l-4.5 8M25 17.5l5 8M25 28.5l-3 12M25 28.5l3.5 12" strokeWidth="1.9" /><path d="M14 9.5h-4m0 0 2.2-2M10 9.5l2.2 2" opacity=".55" /></>,
];
const frame = <rect x="8" y="10" width="32" height="28" rx="2.5" opacity=".5" />;
const tall = <rect x="13" y="7" width="22" height="34" rx="2.5" opacity=".5" />;
const box = { all: 'M24 9 38 16.5v15L24 39 10 31.5v-15zM10 16.5 24 24l14-7.5M24 24v15', front: 'M10 16.5 24 24v15l-14-7.5z', side: 'M38 16.5 24 24v15l14-7.5z', top: 'M24 9 38 16.5 24 24 10 16.5z' } as const;
const cube = (lit: 'front' | 'side' | 'top') => <><path d={box[lit]} fill="currentColor" stroke="none" opacity=".22" /><path d={box.all} /></>;

const ART: Readonly<Record<string, React.ReactNode>> = {
  /* how much of someone is seen */
  shot: <>{tall}<circle cx="24" cy="21" r="6" /><path d="M13.5 40c1-6 5-9 10.5-9s9.5 3 10.5 9" /></>,
  half: <>{tall}<circle cx="24" cy="17" r="4" /><path d="M16 41c0-11 2-17 8-17s8 6 8 17" /></>,
  full: <>{tall}<circle cx="24" cy="13.5" r="2.6" /><path d="M24 18v9M24 19.5l-4 6M24 19.5l4 6M24 27l-2.5 10M24 27l2.5 10" /></>,
  backdrop: <>{frame}<path d="M8 32l9-9 7 7 5-5 11 9" /><circle cx="31" cy="17.5" r="2.6" /></>,
  /* a place */
  wide: <>{frame}<path d="M8 31h32M13 31v-9l5-4 5 4v9M29 31v-6h7v6" /></>,
  mid: <>{frame}<path d="M8 34h32M15 34V18l9-6 9 6v16M21 34v-8h6v8" /></>,
  above: <>{frame}<path d="M14 16h8v7h-8zM27 16h7v13h-7zM14 28h8v5h-8z" /></>,
  reverse: <>{frame}<path d="M30 20h-9a4.5 4.5 0 0 0 0 9h6m3-9-3-3m3 3-3 3" /></>,
  /* a thing */
  front: cube('front'), side: cube('side'), top: cube('top'),
  back: <><path d="M24 9 38 16.5v15L24 39 10 31.5v-15z" /><path d="M24 9v15m0 0 14 7.5M24 24l-14 7.5" strokeDasharray="2.4 2.4" opacity=".75" /></>,
  detail: <><circle cx="21.5" cy="21.5" r="10" /><path d="m29 29 9.5 9.5M17 21.5h9M21.5 17v9" /></>,
  held: <><rect x="17" y="8" width="14" height="13" rx="2" /><path d="M10 27.5c3-2 5-2.5 8-1l5 2.5h5c3 0 3 3.5 0 3.5h-7M28 31.5l7.5-4c2.5-1.2 4 1.8 1.8 3.3L27 38H16l-6 2" /></>,
  /* what is sold */
  used: <>{frame}<path d="M8 32h32M19 32v-8.5h9V32M21 23.5v-2h5v2" /><path d="M13 32v-13m0 0c-2-1-3-2.5-3-4M13 19c2-1 3-2.5 3-4" opacity=".6" /></>,
  model: <><circle cx="24" cy="12" r="4" /><path d="M15 40V28c0-6 3-9 9-9s9 3 9 9v12" /><rect x="19.5" y="26" width="9" height="8" rx="1.5" /></>,
  pack: <><path d="M10 17h28v22H10zM10 17l4-7h20l4 7M24 10v7" /><path d="M20 17v6h8v-6" /></>,
  /* what a picture of a style gives */
  color: <path d="M24 8c6 7 10 12 10 18a10 10 0 0 1-20 0c0-6 4-11 10-18zM18 27a6 6 0 0 0 6 6" />,
  light: <><circle cx="24" cy="24" r="6" /><path d="M24 9v4M24 35v4M9 24h4M35 24h4M13.4 13.4l2.8 2.8M31.8 31.8l2.8 2.8M34.6 13.4l-2.8 2.8M16.2 31.8l-2.8 2.8" /></>,
  texture: <>{frame}<path d="M8 20 18 10M8 30 28 10M10 38 38 10M20 38l20-20M30 38l10-10" opacity=".8" /></>,
  line: <path d="M9 31c4-14 8-14 10-6s6 8 9-2 6-10 11-3" />,
  comp: <>{frame}<path d="M18.7 10v28M29.3 10v28M8 19.3h32M8 28.7h32" opacity=".7" />{dot(29.3, 19.3, 1.9)}</>,
  avoid: <><circle cx="24" cy="24" r="13" /><path d="m15 15 18 18" /></>,
  mood: <>{frame}<path d="M8 32l9-9 7 7 5-5 11 9" /></>,
  use: <path d="M13 24h22M27 16l8 8-8 8" />,
  /* the hours of a day */
  time0: <><path d="M8 33h32M13 27l-2-2M35 27l2-2M24 17v-4M17 33a7 7 0 0 1 14 0" /><path d="m20.5 9.5 3.5-3 3.5 3" opacity=".6" /></>,
  time1: <><circle cx="24" cy="24" r="6.5" /><path d="M24 9v4M24 35v4M9 24h4M35 24h4M13.4 13.4l2.8 2.8M31.8 31.8l2.8 2.8M34.6 13.4l-2.8 2.8M16.2 31.8l-2.8 2.8" /></>,
  time2: <><path d="M8 33h32M13 27l-2-2M35 27l2-2M17 33a7 7 0 0 1 14 0M14 38h20" /><path d="m20.5 10.5 3.5 3 3.5-3M24 7v6" opacity=".6" /></>,
  time3: <path d="M33.5 28.5A12.5 12.5 0 0 1 19.5 11a13.5 13.5 0 1 0 14 17.5zM33 11v5M30.5 13.5h5" />,
  /* another of it */
  /* a thing as it can be: open, worn, broken, lit, wet */
  state0: <><path d="M10 22h28v17H10zM10 22l-4-8 15 3 3 5M38 22l4-8-15 3-3 5" /></>,
  state1: <><path d={box.all} opacity=".55" /><path d="M14 27l4 2M15 31l5 2.5M29 34l4-2M30 29.5l5-2.5M20 13.5l5 2.5" /></>,
  state2: <><path d="M24 9 38 16.5v15L24 39 10 31.5v-15z" opacity=".55" /><path d="m26 10-4 8 5 5-6 7 4 9" /></>,
  state3: <><circle cx="24" cy="22" r="8" /><path d="M20.5 33.5h7M21.5 37h5M24 7v3M10 22h3M35 22h3M14.2 12.2l2.1 2.1M33.8 12.2l-2.1 2.1" /></>,
  state4: <><path d="M20 10c5 6 8 10 8 14.5a8 8 0 0 1-16 0c0-4.5 3-8.5 8-14.5z" /><path d="M33.5 25c2.5 3 4 5 4 7.2a4 4 0 0 1-8 0c0-2.2 1.5-4.2 4-7.2z" opacity=".65" /></>,
  /* what is sold in black, white, red, in a gift box, larger */
  kind0: <><circle cx="24" cy="24" r="12" fill="#1b1b1d" stroke="currentColor" /></>,
  kind1: <><circle cx="24" cy="24" r="12" fill="#f4f4f2" stroke="currentColor" /></>,
  kind2: <><circle cx="24" cy="24" r="12" fill="#c8423a" stroke="currentColor" /></>,
  kind3: <><path d="M10 20h28v6H10zM12.5 26h23v13h-23zM24 20v19M24 20c-3-1-8-3-7-7 1-3 6-1 7 7zM24 20c3-1 8-3 7-7-1-3-6-1-7 7z" /></>,
  kind4: <><rect x="10" y="26" width="12" height="12" rx="2" /><path d="M16 21v-9h22v22h-11M31 19h-5M31 19v5M31 19l-6 6" opacity=".7" /></>,
  look: <><rect x="9" y="14" width="20" height="24" rx="2.5" /><path d="M15 14v-2.5A2.5 2.5 0 0 1 17.5 9h19A2.5 2.5 0 0 1 39 11.5v19a2.5 2.5 0 0 1-2.5 2.5H29" opacity=".6" /></>,
  /* one of a sort, where there is none */
  person: <><circle cx="24" cy="16" r="7" /><path d="M10 40c1-9 6-13 14-13s13 4 14 13" /></>,
  avatar: <><rect x="9" y="7" width="30" height="34" rx="3" opacity=".5" /><circle cx="24" cy="20" r="5.5" /><path d="M13.5 41c1-7 5-10 10.5-10s9.5 3 10.5 10" /></>,
  place: <><path d="M7 38h34M12 38V21l12-9 12 9v17M20 38V28h8v10" /></>,
  object: cube('front'),
  product: <><path d="M12 17h24l2.5 23h-29zM18 21v-6a6 6 0 0 1 12 0v6" /></>,
  style: <><path d="M24 8a16 16 0 1 0 0 32c3 0 3.5-2.5 2-4-1.8-2-.5-5 2.5-5H33c4 0 7-3 7-7 0-9-7-16-16-16z" />{dot(17, 20, 1.8)}{dot(24, 15.5, 1.8)}{dot(31.5, 19, 1.8)}{dot(15.5, 28, 1.8)}</>,
  other: <><rect x="9" y="9" width="13" height="13" rx="2" /><rect x="26" y="26" width="13" height="13" rx="2" /><circle cx="32.5" cy="15.5" r="6.5" /><path d="m15.5 26 7 13h-14z" /></>,
  brand: <><circle cx="24" cy="24" r="15" /><path d="M18 31V17l12 14V17" /></>,
};
/** `name`: a view of role-parts, `face:<n>` and `pose:<n>` of their names, `time<n>`, a sort of subject. */
export function SlotArt({ name }: { name: string }) {
  const [of = '', at] = name.split(':');
  const art = of === 'face' ? face(FACES[Number(at)] ?? FACES[0]) : of === 'pose' ? POSES[Number(at)] ?? POSES[0] : ART[of] ?? ART.mood;
  return <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{art}</svg>;
}

/** How large a thing is, as said (`14 × 11 × 8 cm`): in centimeters, wide, deep and high; null: no size in it. */
export function sizeIn(said: string | undefined): readonly [w: number, h: number] | null {
  const found = [...(said ?? '').matchAll(/\d+(?:[.,]\d+)?/g)].map(([one]) => Number.parseFloat(one.replace(',', '.'))).filter((one) => one > 0).slice(0, 3);
  if (!found.length) return null;
  const by = /(?:mm|毫米)/i.test(said!) ? 0.1 : /(?:cm|厘米|公分)/i.test(said!) ? 1 : /(?:\bin\b|inch|英寸|"|″)/i.test(said!) ? 2.54 : /(?:\bm\b|米|メートル|미터)/i.test(said!) ? 100 : 1;
  const all = found.map((one) => one * by);
  return [all[0]!, all.at(-1)!];
}
/** A thing as large as it is, beside a hand, or beside someone when it is larger than one can hold. */
export function SizeArt({ size }: { size: readonly [w: number, h: number] }) {
  const [w, h] = size;
  const large = Math.max(w, h) > 60;
  /* a hand is 18 cm long, someone 170 cm tall */
  const [beside, room] = large ? [170, 96] : [18, 60];
  const by = room / Math.max(beside, h, w * 0.7);
  const [bw, bh] = [Math.max(3, w * by), Math.max(3, h * by)];
  const s = (beside * by) / (large ? 40 : 34);
  const gap = 10;
  const ow = (large ? 14 : 22) * s;
  const x = 80 - (ow + gap + bw) / 2;
  return <svg viewBox="0 0 160 112" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 104h132" opacity=".35" />
    <g transform={`translate(${x} ${104 - beside * by}) scale(${s})`} strokeWidth={1.5 / s} opacity=".55">
      {large ? <path d="M7 0a3.2 3.2 0 1 1 0 6.4A3.2 3.2 0 0 1 7 0zM7 8.5c-4 0-5.5 2-5.5 5v9.5h2.5L5 40h4l1-17h2.5v-9.5c0-3-1.5-5-5.5-5z" />
        : <path d="M6 34v-7C2 23 0 18 .5 16c.6-2 2.7-1.5 3.5.5l1.5 3V5c0-3 3.3-3 3.3 0V3c0-3.5 3.4-3.5 3.4 0v2c0-3 3.3-3 3.3 0v4c0-2.5 3-2.5 3 0v13c0 4-1 6-2.5 8v4z" />}
    </g>
    <rect x={x + ow + gap} y={104 - bh} width={bw} height={bh} rx={Math.min(3, bw / 6)} fill="currentColor" fillOpacity=".1" />
  </svg>;
}
