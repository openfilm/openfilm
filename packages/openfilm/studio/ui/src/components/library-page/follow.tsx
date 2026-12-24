/**
 * A film made like a video, begun from anywhere: its window (Chat's home has the same) over whatever is in front, with
 * the video in it already. Asked for where one looks at a video: a link pasted, a clip or a video kept in the Library, a
 * page of the web in the app's browser or in the person's own.
 */
import * as React from 'react';
import type { HeldFile } from '@/lib/held-files';
import type { OwnFile } from '@/lib/library-wall';
import { SCENES } from '@/lib/scene-cards';
import { SceneDialog } from '../chat-home/SceneDialog';
import { held } from './begin';
import { cell } from './cell';
import { hush } from './listen';
import { fileThing } from './things';

const asked = cell<{ link: string; held: readonly HeldFile[] } | null>(null, true);

/** One like the video at `link`, or like a file `held`. */
export const followVideo = (link: string, files: readonly HeldFile[] = []): void => asked.set({ link, held: files });
/** Where a video is that was kept by its cover; '' for one that is here, and for a picture. */
export const videoAt = ({ from }: OwnFile): string => (from?.video === undefined ? '' : from.page ?? '');
/** One like a clip of the Library, or like a video kept there by its link. */
export async function followFile(file: OwnFile): Promise<void> {
  hush();
  const link = videoAt(file);
  followVideo(link, link ? [] : await held([fileThing(file)]));
}

export function FollowDialog() {
  const open = asked.use();
  const from = React.useRef<HTMLElement | null>(null);
  const scene = open && SCENES.find(({ id }) => id === 'follow-video');
  if (!scene) return null;
  const away = () => asked.set(null);
  return <SceneDialog key={open.link || open.held[0]?.key} card={{ scene, pasted: open.link }} held={open.held} from={from} onClose={away} onBegun={away} />;
}
