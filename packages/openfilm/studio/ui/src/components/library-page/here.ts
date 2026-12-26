/** What the page in front holds, for what is told of it while nothing on it is picked (InfoHere). */
import * as React from 'react';
import { useLibraryPlace } from '@/lib/library-place';
import type { Condition } from '@/lib/library-search';
import type { OwnFile } from '@/lib/library-wall';
import { cell } from './cell';

export type FileKind = 'video' | 'image' | 'audio' | 'other';
/** What each is asked for by, when it is typed, or kept with other conditions. */
export const KIND_ASKED: Readonly<Record<FileKind, Condition>> = { video: 'video', image: 'photo', audio: 'audio', other: 'doc' };

export interface Here {
  /** what the place is called, and how it is called something else */
  title?: string | undefined;
  onTitle?: ((name: string) => void) | undefined;
  /** the folder it is, by its path: what the person wrote of it is told */
  folder?: string | undefined;
  /** all there is in the place, and what of it is shown */
  all: readonly OwnFile[];
  shown: readonly OwnFile[];
  /** the kind shown alone, and how another is; none: they are only told */
  kind: FileKind | '';
  onKind?: ((kind: FileKind | '') => void) | undefined;
  /** what they have in common can be pressed to have only those (narrow.ts) */
  narrows?: boolean;
  /** all of one's files: what of them can be put in order is told too */
  top?: boolean;
}
export const hereCell = cell<Here | null>(null);

/** For a page of files, with what it holds now. */
export function useHere(here: Here | null): void {
  const place = useLibraryPlace();
  React.useLayoutEffect(() => { hereCell.set(here, place); });
  React.useLayoutEffect(() => () => hereCell.set(null, place), [place]);
}
