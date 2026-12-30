import * as React from 'react';
import { useT } from '@/i18n';
import { useBoardText } from '@/i18n/library-boards';
import { useSpaceText } from '@/i18n/library-files';
import { useFileSpaces } from '@/lib/file-spaces';
import { boardActions, useBoards } from '@/lib/library-boards';
import { sayError } from '@/lib/library-undo';
import { savedActions } from '@/lib/saved';
import type { Folders } from './folders';

/** Seed only the missing section on entry. Deleting the last item while working here
 * must not immediately put it back. Boards are shared, folders belong to one file space. */
export function InitialPlaces({ folders }: { folders: Folders }) {
  const t = useT();
  const words = useSpaceText();
  const boardWords = useBoardText();
  const { scope } = useFileSpaces();
  const boards = useBoards();
  const checkedRoot = React.useRef('');
  const checkedBoards = React.useRef(false);
  React.useEffect(() => {
    if (!folders.ready) return;
    const failed = () => sayError(t('libraryPage.failed'));
    if (checkedRoot.current !== scope.root) {
      checkedRoot.current = scope.root;
      if (!folders.top.length) {
        void savedActions.newFolder(`${scope.root}/${words('initialFolder')}`).then(result => {
          if (result !== 'ok' && result !== 'taken') failed();
        }, failed);
      }
    }
    if (boards && !checkedBoards.current) {
      checkedBoards.current = true;
      if (!boards.length) void boardActions.ensureInitial(boardWords('initial')).catch(failed);
    }
  }, [folders.ready, folders.top.length, scope.root, boards, words, boardWords, t]);
  return null;
}
