/**
 * Of each kind of material what is one's own, and which part of the kind its page shows. A page has two sides: one's own,
 * and what the Community has, looked for by its parts. It opens on one's own once there is any of it; that is settled as
 * the first of it is read, so adding something from the Community does not turn the page one is on. Beside a film there is
 * no room for two sides: all of a kind stands together, one's own first.
 */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { useColumnText } from '@/i18n/library-columns';
import { materialWords, type Material } from '@/i18n/materials';
import type { Shelf } from '@/lib/library-parts';
import { useLibraryPlace } from '@/lib/library-place';
import { useLibraryWall } from '@/lib/library-wall';
import type { Chip } from './Frame';
import { useItems } from './items';
import { useKeptLooks } from './kept-look';
import { useOwnFiles, useStarredOf } from './Own';
import { partCell, partChips, showPart } from './parted';
import type { Thing, ThingOf } from './things';

type Item = ThingOf<'item'>;
const NONE: readonly Item[] = [];
const idOf = (thing: Item): string => thing.item.id;

export interface OwnPart {
  /** all that is ready-made of it; undefined: not read yet */
  all: readonly Item[] | undefined;
  /** brought in or made, the newest first; `mine`: with what one added of the ready-made ones after it */
  own: readonly Thing[]; mine: readonly Thing[];
  /** 'mine', a part of what the Community has, or '' for all of that */
  part: string;
}
export function useOwnPart(kind: Material): OwnPart {
  const all = useItems()?.[kind];
  const { ready } = useLibraryWall();
  const page = useLibraryPlace() === 'page';
  const files = useOwnFiles(kind);
  const looks = useKeptLooks();
  const own = React.useMemo(() => (kind === 'text' && looks.length ? [...looks, ...files] : files), [kind, looks, files]);
  const added = useStarredOf(all ?? NONE, idOf);
  const mine = React.useMemo(() => [...own, ...added], [own, added]);
  const chosen = partCell.use()[kind];
  const opens = page && mine.length ? 'mine' : '';
  const settled = page && ready && Boolean(all);
  React.useEffect(() => { if (settled && chosen === undefined) showPart(kind, opens, 'page'); }, [settled, chosen, kind, opens]);
  return { all, own, mine, part: chosen ?? opens };
}

/** Its parts as buttons, where they do not stand in a column beside it; their names are the page's where they do. */
export function useOwnChips(kind: Material, shelves: readonly Shelf<unknown>[]): Chip[] {
  const t = useT();
  const lang = useLanguage();
  const words = useColumnText();
  if (useLibraryPlace() === 'film') return partChips(t('libraryPage.everything'), t('libraryPage.mine'), shelves);
  return [{ id: 'mine', label: materialWords(lang).mine[kind] }, { id: '', label: words('community') }, ...shelves.map(({ id, name }) => ({ id, label: name }))];
}
