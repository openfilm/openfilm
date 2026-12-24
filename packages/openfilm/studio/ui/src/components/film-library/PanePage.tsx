/**
 * What takes the place of a kind's page beside a film for as long as something is made there: captions, a recording, a
 * thing drawn or sung by a model; or a page a plugin has in the Library, which is a place of its own.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { usePart } from '@/studio/parts';
import { PluginSurface } from '../surfaces';
import { GenerationPane } from '../library/GenerationPane';
import { usePluginTabs } from '../library/plugin-tabs';
import { useDesk } from '../library-page/desk';
import { SmallHead } from '../library-page/SmallHead';
import { RecordPane } from '../RecordPane';
import css from './room.module.css';
import { paneCell, useSide, type Pane } from './side';

export function PanePage({ pane }: { pane: Pane }) {
  const t = useT();
  const side = useSide();
  const Captions = usePart('drawer.captions');
  /* none of what was on the page before is there for the keys */
  const desk = useDesk();
  React.useLayoutEffect(() => { desk.order.current = []; }, [desk]);
  const tab = usePluginTabs(side.projectId).find(({ id }) => pane.as === 'plugin' && pane.id === id);
  if (pane.as === 'plugin') {
    return <div className={css.surface} data-library-body="" data-library-tab={pane.id}>{tab ? <PluginSurface id={tab.id} page={tab.page} files={tab.files} inApp={tab.inApp} element={tab.element} projectId={side.projectId} folder={side.folder} keep /> : null}</div>;
  }
  const [name, body] = pane.as === 'captions' ? [t('filmLibrary.saidCaption'), Captions && side.captions ? <Captions actions={side.captions} source={pane.from} /> : null] as const
    : pane.as === 'record' ? [t('filmLibrary.record'), side.recorder ? <RecordPane recorder={side.recorder} compact /> : null] as const
      : [t('filmLibrary.makeOne'), side.generation ? <GenerationPane key={pane.kind} category={pane.kind} actions={side.generation} /> : null] as const;
  return (
    <>
      <SmallHead title={name} back={{ label: t('libraryPage.back'), onBack: () => paneCell.set(null) }} more={undefined} conditions={undefined} chips={undefined} tools={undefined} />
      <div className={css.pane} data-library-body="" data-film-pane={pane.as}>{body}</div>
    </>
  );
}
