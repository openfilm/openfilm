/**
 * What lies in a folder kept elsewhere is about to go: only out of the library, the file left on its disk as it is, or
 * into the bin as well. The first is what most people mean, and the one that can harm nothing.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { useLibraryPlace } from '@/lib/library-place';
import { ConfirmDialog } from '../ConfirmDialog';
import { leavingCell } from './own-files';
import { fillIn } from './words';

export function LeavingAsk() {
  const t = useT();
  const at = useLibraryPlace();
  const asked = leavingCell.use();
  React.useEffect(() => () => leavingCell.set(null, at), [at]);
  const answer = (run: 'leave' | 'bin') => () => { leavingCell.set(null); asked?.[run](); };
  return (
    <ConfirmDialog open={Boolean(asked)}
      title={asked ? fillIn(t(asked.n > 1 ? 'libraryPage.leaveAskMany' : 'libraryPage.leaveAsk'), { name: asked.name, n: asked.n.toLocaleString() }) : ''}
      description={t('libraryPage.leaveNote')}
      confirmLabel={t('libraryPage.leave')} altLabel={t('libraryPage.trash')} cancelLabel={t('libraryPage.cancel')}
      onAlt={answer('bin')} onConfirm={answer('leave')} onCancel={() => leavingCell.set(null)} />
  );
}
