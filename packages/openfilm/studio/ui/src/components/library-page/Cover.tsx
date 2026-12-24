/** A song's cover: its own picture, or one drawn for it in its mood's colours where it came without one, or where its own can not be had. No song is a grey square. */
import * as React from 'react';
import { coverLook, libraryUrl, type LibraryItem } from '@/lib/library';
import { partsOf } from '@/lib/library-parts';
import { ImgOr } from './ImgOr';

function Drawn({ item }: { item: LibraryItem }) {
  const look = React.useMemo(() => coverLook({ id: item.id, group: partsOf(item)[0]?.id ?? '' }), [item]);
  return <span aria-hidden style={{ position: 'absolute', inset: 0, borderRadius: 'inherit', ...look }} />;
}

export function Cover({ item, near = true }: { item: LibraryItem; /** soon in sight: its picture is worth fetching */ near?: boolean }) {
  if (!item.cover) return <Drawn item={item} />;
  return near ? <ImgOr src={libraryUrl(item.cover)} loading="lazy" or={<Drawn item={item} />} /> : null;
}
