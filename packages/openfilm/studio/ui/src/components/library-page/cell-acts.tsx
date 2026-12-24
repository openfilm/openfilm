/**
 * What can be done to a picture with the pointer on it: to keep it, and to see it large. Beside a film the second is to
 * put it in at once (two presses of the thing itself show it large there), and each stands in a corner of its own: what
 * lies under the middle of so small a picture is always the thing.
 */
import { Maximize2, Plus, Star } from 'lucide-react';
import { useT } from '@/i18n';
import { useDesk } from './desk';
import { isKeptLook } from './kept-look';
import type { Thing } from './things';

export function CellActs({ thing, starred, css, large = true }: {
  thing: Thing; starred: boolean;
  /** the sheet of what it stands on, with `acts` and `act` */
  css: Readonly<Record<string, string>>;
  /** false: a press opens it already */
  large?: boolean;
}) {
  const t = useT();
  const { beside } = useDesk();
  const star = t(starred ? 'assetDrawer.unstar' : 'assetDrawer.star');
  const put = beside?.putWords([thing]) ?? null;
  const enlarge = t('libraryPage.enlarge');
  return (
    <span className={css.acts}>
      {isKeptLook(thing) ? null : <button type="button" className={css.act} data-act="star" data-starred={starred || undefined} aria-label={star} title={star} tabIndex={-1}><Star size={14} fill={starred ? 'currentColor' : 'none'} strokeWidth={starred ? 0 : 1.8} /></button>}
      {put ? <button type="button" className={css.act} data-act="put" aria-label={put} title={put} tabIndex={-1}><Plus size={15} strokeWidth={1.9} /></button>
        : large ? <button type="button" className={css.act} data-act="enlarge" aria-label={enlarge} title={enlarge} tabIndex={-1}><Maximize2 size={13} strokeWidth={1.9} /></button> : null}
    </span>
  );
}
