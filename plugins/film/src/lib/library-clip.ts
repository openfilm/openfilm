/**
 * The thing of OpenFilm's library a clip is, as it is put in: its page taken into the project under
 * `saved/openfilm/<its id as one name>/`, or a template put in as one compound clip, its film under
 * `parts/templates-<its id as one name>[-n]/film.html`. Null before the library's index is read, or for any other
 * clip. What the timeline and Layers call it (every emoji's page is `emoji.html`; its name is its own).
 */
import { libraryItemByFolder, librarySoundByFile, type LibraryItem } from 'openfilm/studio';
import { filmLibraryPath } from './film.ts';

const TEMPLATE = /^parts\/(templates-[^/]+?)(?:-\d+)?\/film\.html$/;

export function libraryItemOfClip(src: string | undefined): LibraryItem | null {
  const path = src?.split('#')[0] ?? '';
  const folder = filmLibraryPath(path)?.split('/')[2] ?? TEMPLATE.exec(path)?.[1];
  return folder ? libraryItemByFolder(folder) : null;
}

/** The same, and the sound or the piece of music of the library's a file of assets/ is. */
export const libraryItemOfFile = (path: string): LibraryItem | null => libraryItemOfClip(path) ?? (path.startsWith('assets/') ? librarySoundByFile(path.slice(path.lastIndexOf('/') + 1)) : null);
