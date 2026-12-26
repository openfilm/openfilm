/**
 * A film made like a video, begun from anywhere: Chat's home comes up with the tool for it picked and the video in hand.
 * Asked for where one looks at a video: a link pasted, a clip or a video kept in the Library, a page of the web in the
 * app's browser or in the person's own.
 */
import { handToChat } from '@/lib/chat-hand';
import type { HeldFile } from '@/lib/held-files';
import { FIRST } from '@/lib/home-page';
import type { OwnFile } from '@/lib/library-wall';
import { sideHistory } from '@/lib/side-history';
import { held } from './begin';
import { hush } from './listen';
import { fileThing } from './things';

/** One like the video at `link`, or like a file `held`. */
export const followVideo = (link: string, files: readonly HeldFile[] = []): void => { handToChat({ files, words: link, uses: { id: FIRST } }); sideHistory.open({ page: 'home' }); };
/** Where a video is that was kept by its cover; '' for one that is here, and for a picture. */
export const videoAt = ({ from }: OwnFile): string => (from?.video === undefined ? '' : from.page ?? '');
/** One like a clip of the Library, or like a video kept there by its link. */
export async function followFile(file: OwnFile): Promise<void> {
  hush();
  const link = videoAt(file);
  followVideo(link, link ? [] : await held([fileThing(file)]));
}
