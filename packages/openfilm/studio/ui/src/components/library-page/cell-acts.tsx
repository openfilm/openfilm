/**
 * What can be done to a picture with the pointer on it: to keep it, and to see it large. Beside a film the second is to
 * put it in at once (two presses of the thing itself show it large there), and each stands in a corner of its own: what
 * lies under the middle of so small a picture is always the thing.
 */
import { Check, Heart, Maximize2, Plus } from 'lucide-react';
import { PlusMark } from './PlusAct';
import { useT } from '@/i18n';
import { useDesk } from './desk';
import { isKeptLook } from './kept-look';
import type { Thing } from './things';

export function CellActs({ thing, starred, css, large = true, keeps = true }: {
  thing: Thing; starred: boolean;
  /** the sheet of what it stands on, with `acts` and `act` */
  css: Readonly<Record<string, string>>;
  /** false: a press opens it already */
  large?: boolean;
  /** false: it is one's own already */
  keeps?: boolean;
}) {
  const t = useT();
  const { beside } = useDesk();
  /* a file of one's own is liked; what is ready-made is put among one's own */
  const file = thing.kind === 'file' || thing.kind === 'stock';
  const heart = file || thing.kind === 'skill';
  const star = t(heart ? (starred ? 'assetDrawer.unstar' : 'assetDrawer.star') : starred ? 'homeTools.unkeepIt' : 'homeTools.keepIt');
  const plus = beside?.plus(thing) ?? null;
  const enlarge = t('libraryPage.enlarge');
  return (
    <span className={css.acts}>
      {isKeptLook(thing) || !keeps || (plus && !file) ? null : <button type="button" className={css.act} data-act="star" data-starred={(heart && starred) || undefined} data-had={(!heart && starred) || undefined} aria-label={star} title={star} tabIndex={-1}>
        {heart ? <Heart size={14} fill={starred ? 'currentColor' : 'none'} strokeWidth={starred ? 0 : 1.8} /> : starred ? <Check size={14} strokeWidth={2.2} /> : <Plus size={15} strokeWidth={1.9} />}</button>}
      {plus ? <button type="button" className={css.act} data-act="put" aria-label={plus.words} title={plus.words} tabIndex={-1}><PlusMark says={plus.says} /></button>
        : large ? <button type="button" className={css.act} data-act="enlarge" aria-label={enlarge} title={enlarge} tabIndex={-1}><Maximize2 size={13} strokeWidth={1.9} /></button> : null}
    </span>
  );
}
