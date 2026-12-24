/** What is said of something thrown away wherever it is told of: on its tile, in the bar at the foot, on its card. */
import * as React from 'react';
import { useT } from '@/i18n';
import type { Gone } from '@/lib/library-binned';
import { LIKED } from '@/lib/library-kept';
import { relOf } from '@/lib/library-places';
import { inOwnPacks } from '@/lib/own-packs';
import { SAVED } from '@/lib/saved';
import { useFolders } from './folders';
import { nameIn, parentOf } from './own-files';
import { fillIn } from './words';

/** From how many days on it is said without being asked for how long something is kept yet. */
export const SOON = 7;
export const leftWords = (left: number, t: (key: string) => string): string => fillIn(t(`libraryPage.left_${left > 1 ? 'many' : left === 1 ? 'one' : 'none'}`), { n: left });

/** The folder something was in, as the pages call it. */
export function useWas(): (gone: Gone) => string {
  const t = useT();
  const { inbox } = useFolders();
  return React.useCallback(({ from }) => {
    const home = parentOf(from);
    if (home === LIKED) return t('libraryKinds.ref');
    if (home === SAVED) return t('libraryKinds.files');
    return home === inbox ? t('libraryKinds.loose') : inOwnPacks(from) ? nameIn(home) : relOf(home).split('/').join(' / ');
  }, [t, inbox]);
}
