import * as React from 'react';
import { clearPicked } from '@/lib/library-picked';
import { useLibraryPlace } from '@/lib/library-place';
import { momentsOf, seesHere, type Moment } from '@/lib/library-seen';
import type { OwnFile } from '@/lib/library-wall';
import { cell } from './cell';

const NONE: ReadonlyMap<string, Moment> = new Map();
/** When in each clip what is looked for is seen, by the clip's place, for as long as it is looked for (Search): such a clip shows that moment, and plays from it. */
export const momentsCell = cell<ReadonlyMap<string, Moment>>(NONE);
/** Said by the page that looks for it, of its own place, until it is left. */
export function useMoments(found: Parameters<typeof momentsOf>[0]): void {
  const place = useLibraryPlace();
  React.useLayoutEffect(() => { momentsCell.set(momentsOf(found), place); }, [found, place]);
  React.useLayoutEffect(() => () => momentsCell.set(NONE, place), [place]);
}
/** A little into it, where what is seen has settled. */
export const middleOf = ({ at, until }: Moment): number => Math.round(at + Math.min(1500, (until - at) / 2));

/** The picture whose like is shown (我的素材 · 像「X」的), or the clip with the moment of it that is meant; none: the page in front. */
export const likeCell = cell<{ path: string; at?: number | undefined } | null>(null);
/** Whether this computer can say what else of one's own looks like it: a photo or a clip, not a drawing. */
export const looksLike = ({ kind, name }: OwnFile): boolean => seesHere() && (kind === 'image' || kind === 'video') && !/\.svgz?$/i.test(name);
/** What looks like it, in place of the page in front: a clip by the moment that was looked for, if one was. */
export function showLike(path: string): void {
  const moment = momentsCell.get().get(path);
  clearPicked();
  likeCell.set({ path, ...(moment ? { at: middleOf(moment) } : {}) });
}
