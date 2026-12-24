/** Of one's own pictures and clips, those that look like the one asked of: the other takes of it, the same place on another day. */
import * as React from 'react';
import { useT } from '@/i18n';
import { useSeenLike } from '@/lib/library-seen';
import { useLibraryWall } from '@/lib/library-wall';
import { useDesk } from './desk';
import { Small } from './FileCell';
import { Blank, Frame } from './Frame';
import { useHere } from './here';
import { InfoButton } from './Info';
import { FilesWall } from './laid';
import { likeCell, useMoments } from './moments';
import page from './page.module.css';
import { fileThing } from './things';
import { Waiting } from './Waiting';
import { fillIn } from './words';

const NO_STACKS = new Map();
const NO_MOMENTS: readonly never[] = [];
export function LikePage({ path, at }: { path: string; at?: number | undefined }) {
  const t = useT();
  const { tools } = useDesk();
  const { byPath } = useLibraryWall();
  const shown = useSeenLike(path, at);
  const own = byPath.get(path);
  const things = React.useMemo(() => (shown ?? []).flatMap((one) => { const file = byPath.get(one.path); return file ? [fileThing(file)] : []; }), [shown, byPath]);
  /* a clip is shown at the moment that looks like it */
  useMoments(shown ?? NO_MOMENTS);
  const parts = React.useMemo(() => [{ id: 'like', things }], [things]);
  const files = React.useMemo(() => things.map((thing) => thing.file), [things]);
  useHere(files.length ? { all: files, shown: files, kind: '' } : null);
  return (
    <Frame at={`like:${path}#${at ?? ''}`} order={things} mark={own ? <span className={page.likeOf}><Small file={own} at={at} /></span> : null}
      title={fillIn(t('libraryPage.likeOne'), { name: own ? own.name.replace(/\.[a-z0-9]{2,5}$/i, '') : '' })} back={{ label: t('libraryPage.goBack'), onBack: () => likeCell.set(null) }} tools={!tools || !things.length ? undefined : <InfoButton />}>
      {!shown ? <Waiting /> : things.length ? <FilesWall parts={parts} of={NO_STACKS} /> : <Blank title={t('libraryPage.noneLike')} />}
    </Frame>
  );
}
