/**
 * What is let go of out of a browser over any part of the Library, or pasted from one. A picture is kept at once, with
 * where it is from: among what one learns from, or in the folder it is let go of on. What is behind a link is shown
 * first (LinkBox).
 */
import { lookup } from '@/i18n';
import type { LibraryKind } from '@/lib/library-kinds';
import { LIKED } from '@/lib/library-kept';
import { starSaved } from '@/lib/saved';
import { fromWeb, type FromWeb } from '@/lib/web-links';
import { packOf } from './landing';
import { newBrand } from './new-brand';
import { showPart } from './parted';
import { keepDragged, openLink, type Into } from './web';

/** `held`: the picture itself, as the browser handed it over. */
export type FromBrowser = FromWeb & { held?: File };

/** Read while the drop or the paste lasts; null: it is nothing of a browser's. */
export function fromBrowser(data: DataTransfer): FromBrowser | null {
  const web = fromWeb({ html: data.getData('text/html'), uris: data.getData('text/uri-list'), text: data.getData('text/plain') }, `${location.origin}/`);
  const [held, more] = data.files;
  /* several files, and a file that only came with a link, are files */
  if (!web || more || (held && 'link' in web)) return null;
  return held ? { ...web, held } : web;
}

/**
 * Kept where things of `kind` are; answers where it is. `into`: the folder it was let go of on, or the one in front;
 * `landing`: where one's own files go; `made`: what is made of a picture there (a person, a brand), given where it is.
 */
export async function landWeb(kind: LibraryKind, web: FromBrowser, { into, landing, made }: { into?: Into | undefined; landing: string; made?: ((path: string) => void) | undefined }): Promise<readonly string[]> {
  if ('link' in web) { if (kind === 'brand') newBrand({ site: web.link }); else openLink(web.link, into?.path); return []; }
  if (made) { const kept = await keepDragged(web.picture, web.held, { path: landing, name: '' }, true); if (kept[0]) made(kept[0]); return []; }
  if (kind === 'sticker') { showPart(kind, 'mine'); return keepDragged(web.picture, web.held, { path: await packOf(kind), name: lookup('libraryPage.mine_sticker') }); }
  const kept = await keepDragged(web.picture, web.held, into ?? { path: LIKED, name: lookup('libraryKinds.ref') });
  if (kind === 'fav') for (const path of kept) await starSaved(path, true);
  return kept;
}
