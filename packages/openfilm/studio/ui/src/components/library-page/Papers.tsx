/** 文稿: something to read, each a sheet with its name on it; a page made to be shown, as it looks. */
import * as React from 'react';
import { Check, Maximize2, Star } from 'lucide-react';
import { useT } from '@/i18n';
import { useIsPicked } from '@/lib/library-picked';
import { useDesk, useStarred } from './desk';
import { Sheet, Small } from './FileCell';
import { Grown } from './parted';
import tiles from './tiles.module.css';
import css from './wall.module.css';
import type { ThingOf } from './things';
import { bytes } from './words';

type File = ThingOf<'file'>;
const draw = (things: readonly File[]) => <div className={css.papers}>{things.map((thing) => <Paper key={thing.key} thing={thing} />)}</div>;
export const Papers = ({ things, of }: { things: readonly File[]; of: string }) => <Grown things={things} of={of} draw={draw} />;

const Paper = React.memo(function Paper({ thing }: { thing: File }) {
  const t = useT();
  const { chat } = useDesk();
  const picked = useIsPicked(thing.key);
  const starred = useStarred(thing);
  const { file } = thing;
  const starWords = t(starred ? 'assetDrawer.unstar' : 'assetDrawer.star');
  return (
    <div className={`${tiles.tile} ${css.paper}`} data-plain={file.kind !== 'mg' || undefined} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} draggable aria-pressed={picked} aria-label={file.name}>
      <div className={tiles.picture}>
        {file.kind === 'mg' ? <Small file={file} /> : <Sheet name={file.name} />}
        {chat ? <span className={tiles.tick}><Check size={14} strokeWidth={2.6} /></span> : null}
        {starred && !(chat && picked) ? <span className={tiles.starred}><Star size={14} fill="currentColor" strokeWidth={0} /></span> : null}
        <span className={tiles.acts}>
          <button type="button" className={tiles.act} data-act="star" data-starred={starred || undefined} aria-label={starWords} title={starWords} tabIndex={-1}><Star size={14} fill={starred ? 'currentColor' : 'none'} strokeWidth={starred ? 0 : 1.8} /></button>
          <button type="button" className={tiles.act} data-act="enlarge" aria-label={t('libraryPage.enlarge')} title={t('libraryPage.enlarge')} tabIndex={-1}><Maximize2 size={13} strokeWidth={1.9} /></button>
        </span>
      </div>
      <p title={file.name}>{file.name}</p>
      <small>{[file.dir.split('/').at(-1), bytes(file.size)].filter(Boolean).join(' · ')}</small>
    </div>
  );
});
