/**
 * Files of the computer let go of on a kind's page or on its row in the left column: each where things of that kind of
 * one's own are kept. A song onto 音乐 is one of one's music, a picture onto 贴纸 a sticker, anything onto 收藏 starred as
 * it comes; onto a kind with none of its own, they are among one's files.
 */
import { lookup } from '@/i18n';
import { studioHost } from '@/lib/host';
import type { LibraryKind } from '@/lib/library-kinds';
import { ownPacksNow } from '@/lib/own-packs';
import { starSaved } from '@/lib/saved';
import { isMaterialKind } from '@/i18n/materials';
import { ownPackFor } from './adds';
import { packOfKind } from './material-in';
import { dropIn } from './own-files';
import { showPart } from './parted';

/** Which files a kind has of its own: by their type, which is all that is known of them while they are over it. */
const FITS: Readonly<Partial<Record<LibraryKind, (type: string) => boolean>>> = {
  music: (type) => type.startsWith('audio/'), sound: (type) => type.startsWith('audio/'), sticker: (type) => type.startsWith('image/'),
  effect: (type) => type === 'text/html', transition: (type) => type === 'text/html', template: (type) => type === 'text/html',
};
export const fits = (kind: LibraryKind, type: string): boolean => FITS[kind]?.(type) ?? false;
/** One's own of a kind, kept in the pack of it. */
export const packOf = async (kind: LibraryKind): Promise<string> => (isMaterialKind(kind) ? packOfKind(kind) : ownPackFor(kind, await ownPacksNow(), lookup(`libraryPage.mine_${kind}`)));

/** A picture that was copied and not a file is called `image.png`, as every other is: it is named by when it came. */
export function named(file: File): File {
  if (file.name !== 'image.png' || studioHost?.folders?.pathOf(file)) return file;
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  const at = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`;
  return new File([file], `${lookup('libraryPage.pastedPicture')} ${at}.png`, { type: file.type });
}

/** `into`: where one's own files go, from there. Answers where those are. */
export async function landFiles(kind: LibraryKind, files: readonly File[], folders: readonly File[], into: string): Promise<readonly string[]> {
  const own = files.filter((file) => fits(kind, file.type));
  const rest = files.filter((file) => !own.includes(file));
  if (own.length) {
    await dropIn(own, [], await packOf(kind));
    showPart(kind, 'mine');
  }
  if (!rest.length && !folders.length) return [];
  const landed = await dropIn([...rest], [...folders], into);
  if (kind === 'fav') for (const path of landed) await starSaved(path, true);
  return landed;
}
