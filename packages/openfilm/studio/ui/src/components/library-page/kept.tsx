/**
 * Clips one made in a film and kept as one, among the ready-made things of their kind (files in a pack of one's own:
 * lib/own-packs). They were given a name, so they are listed by it, as the ready-made ones are.
 */
import * as React from 'react';
import { Star } from 'lucide-react';
import { lookup } from '@/i18n';
import { useIsPicked } from '@/lib/library-picked';
import { useLibraryWall } from '@/lib/library-wall';
import { useOwnPacks } from '@/lib/own-packs';
import { SAVED } from '@/lib/saved';
import { useNearViewport } from '../MediaPreview';
import { CellActs } from './cell-acts';
import { useStarred } from './desk';
import { isLine, Small } from './FileCell';
import css from './tiles.module.css';
import { bareName, fileThing, type ThingOf } from './things';
import { clock, fillIn } from './words';

/** What is in one's own packs of a kind that has no files of its own (Own.tsx has those), the newest first. */
export function useKeptFiles(kind: string): readonly ThingOf<'file'>[] {
  const { packed } = useLibraryWall();
  const packs = useOwnPacks(kind);
  return React.useMemo(() => {
    const at = packs.map(({ path }) => `${path.startsWith(`${SAVED}/`) ? path : `${SAVED}/${path}`}/`);
    return packed.filter((file) => file.kind !== 'other' && at.some((path) => file.path.startsWith(path))).sort((a, b) => b.mtimeMs - a.mtimeMs).map(fileThing);
  }, [packed, packs]);
}

const Kept = React.memo(function Kept({ thing }: { thing: ThingOf<'file'> }) {
  const { file } = thing;
  const picked = useIsPicked(thing.key);
  const starred = useStarred(thing);
  const [ref, near] = useNearViewport<HTMLDivElement>(700);
  const name = bareName(thing.name);
  const clips = file.bundle?.count ?? 0;
  const small = [clips > 1 ? fillIn(lookup('libraryPage.keptClips'), { n: clips }) : '', file.durationMs ? clock(file.durationMs) : ''].filter(Boolean).join(' · ');
  return (
    <div ref={ref} className={css.tile} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} draggable aria-pressed={picked} aria-label={name}>
      <div className={css.picture} data-line={isLine(file) || undefined}>
        {near ? <Small file={file} /> : null}
        {starred ? <span className={css.starred}><Star size={14} fill="currentColor" strokeWidth={0} /></span> : null}
        <CellActs thing={thing} starred={starred} css={css} />
      </div>
      <p title={name}>{name}</p>
      {small ? <small>{small}</small> : null}
    </div>
  );
});
export const KeptTiles = ({ things, wide }: { things: readonly ThingOf<'file'>[]; wide: boolean }) => (
  <div className={`${css.tiles} ${wide ? css.wide : ''}`} data-library-kept="">{things.map((thing) => <Kept key={thing.key} thing={thing} />)}</div>
);
