/** What titles and captions are tried on: words of one's own, and the picture captions are read on. */
import * as React from 'react';
import { drawsHere } from '@/lib/held-files';
import { libraryUrl } from '@/lib/library';
import { useLibraryWall } from '@/lib/library-wall';
import { savedSources } from '@/lib/saved';
import { cell } from './cell';
import { useItems } from './items';

/** The words titles and captions are tried in, for as long as the window is open: a title's, a caption's. */
export const wordsCell = cell<{ text: string; caption: string }>({ text: '', caption: '' }, true);

/** What captions are read on: the film's picture, else a photo of one's own, else a sample: never a bare ground, on which
 * every look is easy to read. */
export function useCaptionGround(film: string | undefined): string | undefined {
  const { files, ready } = useLibraryWall();
  const filters = useItems()?.filter;
  return React.useMemo(() => {
    if (film) return film;
    const photo = files.find((file) => file.kind === 'image' && (file.w ?? 0) > (file.h ?? 0) && drawsHere(file.name));
    if (photo) return savedSources.file(photo);
    const sample = ready ? filters?.find((thing) => thing.item.sample)?.item.sample : undefined;
    return sample ? libraryUrl(sample) : undefined;
  }, [film, files, ready, filters]);
}
