/** 文稿: something to read, each a sheet with its name on it; a page made to be shown, as it looks. */
import * as React from 'react';
import { Heart } from 'lucide-react';
import { useIsPicked } from '@/lib/library-picked';
import { CellActs } from './cell-acts';
import { useStarred } from './desk';
import { Sheet, Small } from './FileCell';
import { NameField, useNaming } from './naming';
import { Grown } from './parted';
import tiles from './tiles.module.css';
import css from './wall.module.css';
import type { ThingOf } from './things';
import { bytes } from './words';

type File = ThingOf<'file'>;
const draw = (things: readonly File[]) => <div className={css.papers}>{things.map((thing) => <Paper key={thing.key} thing={thing} />)}</div>;
export const Papers = ({ things, of }: { things: readonly File[]; of: string }) => <Grown things={things} of={of} draw={draw} />;

const Paper = React.memo(function Paper({ thing }: { thing: File }) {
  const picked = useIsPicked(thing.key);
  const starred = useStarred(thing);
  const { file } = thing;
  const box = React.useRef<HTMLDivElement>(null);
  const { naming, name } = useNaming(box, file.name);
  return (
    <div ref={box} className={`${tiles.tile} ${css.paper}`} data-plain={file.kind !== 'mg' || undefined} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} draggable={!naming} aria-pressed={picked} aria-label={file.name}>
      <div className={tiles.picture}>
        {file.kind === 'mg' ? <Small file={file} /> : <Sheet name={file.name} />}
        {starred ? <span className={tiles.starred}><Heart size={14} fill="currentColor" strokeWidth={0} /></span> : null}
        <CellActs thing={thing} starred={starred} css={tiles} />
      </div>
      {naming ? <NameField naming={naming} className={tiles.naming} /> : <p title={name}>{name}</p>}
      <small>{[file.dir.split('/').at(-1), bytes(file.size)].filter(Boolean).join(' · ')}</small>
    </div>
  );
});
