/**
 * Where things are still on their way: quiet boxes in the places they will have, so that a page is never simply empty.
 * What is there within a third of a second is not announced; a site that is asked (`now`) always takes longer.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { readLibraryAgain } from '@/lib/library';
import { Blank } from './Frame';
import css from './wall.module.css';

/* pictures of every shape, as a wall of them has */
const SHAPES = [1.5, 1.78, 1.33, 1.5, 1, 1.78, 1.5, 0.75, 1.5, 1.33, 1.78, 1.5];

export function Waiting({ as = 'pictures', now }: { as?: 'pictures' | 'rows'; now?: boolean }) {
  return (
    <div className={`${css.waiting} ${as === 'rows' ? css.waitingRows : ''}`} data-now={now || undefined} data-library-waiting="" aria-busy="true">
      {SHAPES.map((shape, i) => <span key={i} style={as === 'rows' ? undefined : { aspectRatio: shape, flexGrow: shape }} />)}
    </div>
  );
}

/** Nothing of the Library has come to this computer yet, a first start on a network that does not answer: it says so, and asks again for as long as one looks. */
export function ListAway() {
  const t = useT();
  React.useEffect(() => {
    const again = setInterval(() => { if (!document.hidden) readLibraryAgain(); }, 5000);
    return () => clearInterval(again);
  }, []);
  return <Blank title={t('libraryPage.listAway')}>{t('libraryPage.triesAgain')}</Blank>;
}
