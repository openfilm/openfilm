/** A brand as a card: its logo on the ground it is well seen on, its colors beside it, its name. */
import * as React from 'react';
import { brandInks, contrast, familyOf } from '../../../../../src/brand-pages.mjs';
import type { Brand } from '@/lib/library-brands';
import { useIsPicked } from '@/lib/library-picked';
import { Mark } from './BrandEdit';
import { NameField, useNaming } from './naming';
import { PlusAct } from './PlusAct';
import css from './subjects.module.css';
import { Take } from './Take';
import type { ThingOf } from './things';

/** Its logo, or its name in its own letters while it has none; `ground`: on another than the one it goes best on. */
export function Seat({ brand, high = 64, name = 26, ground }: { brand: Brand; high?: number; name?: number; ground?: string }) {
  const { seat, onSeat } = brandInks(brand);
  /* on a ground it was not made for, its own color that is read there */
  const own = ground && brand.inks.map(({ hex }) => hex).reduce((had, hex) => (contrast(hex, ground) > contrast(had, ground) ? hex : had), ground);
  const words = !ground ? onSeat : own && contrast(own, ground) >= 3 ? own : contrast('#ffffff', ground) >= 4.5 ? '#ffffff' : '#141416';
  return <span className={css.logo} style={{ background: ground ?? seat, color: words }}>
    {brand.mark ? <Mark brand={brand} high={high} /> : <b style={{ fontFamily: familyOf(brand.title), fontWeight: brand.title?.weight ?? 600, fontSize: name, lineHeight: 1.3, '--px': `${name}px`, '--n': Math.max(4, [...brand.name].reduce((n, one) => n + (one > '⺀' ? 2 : 1), 0)) } as React.CSSProperties}>{brand.name}</b>}
  </span>;
}
export const BrandCard = React.memo(function BrandCard({ thing }: { thing: ThingOf<'brand'> }) {
  const { brand } = thing;
  const picked = useIsPicked(thing.key);
  const box = React.useRef<HTMLDivElement>(null);
  const { naming, name } = useNaming(box, brand.name);
  const inks = brand.inks.filter(({ hex }) => hex !== brandInks(brand).seat).slice(0, 4);
  return (
    <div ref={box} className={css.card} data-of="brand" data-library-subject="brand" data-thing={thing.key} data-picked={picked ? '' : undefined} data-library-ready={brand.ready?.by} role="button" tabIndex={0} aria-label={brand.name}>
      <span className={css.pic}><Seat brand={brand} />{inks.length ? <span className={css.strip}>{inks.map(({ hex }) => <i key={hex} style={{ background: hex }} />)}</span> : null}<PlusAct thing={thing} /></span>
      <span className={css.label} data-take={brand.ready ? '' : undefined}>{naming ? <NameField naming={naming} className={css.naming} /> : <span className={css.nm}>{name}</span>}{brand.line ? <small>{brand.line.split('\n')[0]}</small> : null}{brand.ready ? <Take thing={thing} /> : null}</span>
    </div>
  );
});
