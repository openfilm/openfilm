/**
 * The thing of OpenFilm's library a clip is, as Cut puts one in: its page taken into the project under
 * `saved/openfilm/<its id as one name>/`, or a template put in as one compound clip, its film under
 * `parts/templates-<its id as one name>[-n]/film.html`. Null before the library's index is read, or for any other
 * clip. What the timeline and Layers call it (every emoji's page is `emoji.html`; its name is its own).
 */
import { BUILT_IN, libraryItemByFolder, type LibraryItem } from 'openfilm/studio';

const SAVED = new RegExp(`^saved/${BUILT_IN}/([^/]+)/`);
const TEMPLATE = /^parts\/(templates-[^/]+?)(?:-\d+)?\/film\.html$/;

export function libraryItemOfClip(src: string | undefined): LibraryItem | null {
  const path = src?.split('#')[0] ?? '';
  const folder = SAVED.exec(path)?.[1] ?? TEMPLATE.exec(path)?.[1];
  return folder ? libraryItemByFolder(folder) : null;
}
