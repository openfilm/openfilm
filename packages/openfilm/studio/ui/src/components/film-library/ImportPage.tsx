/**
 * 导入: what was brought into the project of the film beside it, all of it in one pane with its own line over it (the
 * search, what brings something in, as pictures or as a list, which of it, in what order, a new folder): MediaPool, as
 * wide as the panel. The files of the person's other projects are reached from what brings something in, and are looked
 * through here too; they are copied in as they are used.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { useOtherProjects } from '@/lib/other-projects';
import type { WorkspaceResource } from '@/lib/workspace-resources';
import { PoolBeside, type PoolCommands } from '../MediaPool';
import { useDesk } from '../library-page/desk';
import { SmallHead } from '../library-page/SmallHead';
import type { Thing } from '../library-page/things';
import css from './room.module.css';
import { putOwn } from './film-desk';
import { ownCell } from './in-hand';
import { FilesContext, useSide } from './side';

/** What is asked of the files' pane from outside it. */
export const PoolContext = React.createContext<React.RefObject<PoolCommands | null>>({ current: null });
/* none of the Library's own things is on the page: the keys are the files' own */
const NONE: readonly Thing[] = [];
/** Picked beside a film that is only played, one is looked at in its place (useTrying); an editor shows it itself. */
const pick = (files: readonly WorkspaceResource[]): void => ownCell.set(files, 'film');

export function ImportPage() {
  const t = useT();
  const { projectId, files, hand } = useSide();
  const pane = React.useContext(FilesContext);
  const commands = React.useContext(PoolContext);
  const other = useOtherProjects(projectId)?.find(({ id }) => files.of === `other:${id}`);
  const desk = useDesk();
  React.useLayoutEffect(() => { desk.order.current = NONE; }, [desk]);
  /* another project's of the same name is not the one in this film; copied into it first, it goes in as that pane has it */
  const used = other ? undefined : hand?.srcs, looks = Boolean(hand) && !files.viewed, puts = looks && !other;
  const film = React.useRef(hand);
  film.current = hand;
  const words = React.useRef(t);
  words.current = t;
  const beside = React.useMemo(() => ({
    used, commands, onSelection: looks ? pick : undefined,
    put: puts ? (list: readonly WorkspaceResource[]) => void putOwn(list, () => film.current, words.current).then((went) => { if (went) commands.current?.letGo(); }) : undefined,
  }), [used, commands, looks, puts]);
  React.useEffect(() => () => ownCell.set([], 'film'), [looks]);
  return (
    <>
      {other ? <SmallHead title={other.name} back={{ label: t('filmLibrary.film'), onBack: () => files.choose('project') }} /> : null}
      <div className={css.media} data-library-body="" data-own-keys="" data-film-import="" tabIndex={-1}>
        <PoolBeside.Provider value={beside}>{pane}</PoolBeside.Provider>
      </div>
    </>
  );
}
