/**
 * What was just done, in a line above the foot of the page, with the way back from it. While a window is open over the
 * page the line is in front of it (Window.tsx draws it there), where it can be read and pressed.
 */
import { useT } from '@/i18n';
import { useAnyPicked } from '@/lib/library-picked';
import { useInFront } from '@/lib/library-place';
import { quiet, undoLast, useSaid } from '@/lib/library-undo';
import { cell } from './cell';
import css from './page.module.css';

/** The windows open over the page, the one in front last. */
export const windowsCell = cell<readonly symbol[]>([], true);

export function Notice({ of }: { of?: symbol }) {
  const t = useT();
  const said = useSaid();
  const picked = useAnyPicked();
  const front = windowsCell.use().at(-1);
  const here = useInFront();
  if (!said || front !== of || !here) return null;
  const over = picked && !of;
  return (
    <div key={said.id} className={css.said} role="status" data-over={over || undefined} data-error={said.error || undefined} data-window={of ? '' : undefined} data-library-said="">
      <span>{said.text}</span>
      {said.undo ? <button type="button" onClick={() => void undoLast({ undone: t('libraryPage.undone'), failed: t('libraryPage.undoFailed') })}>{t('libraryPage.undo')}</button> : null}
      {said.also ? <button type="button" onClick={() => { said.also!.run(); quiet(); }}>{said.also.label}</button> : null}
    </div>
  );
}
