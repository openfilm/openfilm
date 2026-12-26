/** Of the mood boards, how they are used; of the one that is open, with nothing on it picked, what it holds. */
import { useT } from '@/i18n';
import { boardActions, useBoard, useBoards } from '@/lib/library-boards';
import { sayError } from '@/lib/library-undo';
import { useBoardText } from '@/i18n/library-boards';
import css from './info.module.css';
import { Fact, Part } from './InfoFile';
import { Written } from './InfoHere';
import { useSpaceText } from '@/i18n/library-files';
import { stampOf } from './words';

export function InfoBoard({ id }: { id: string }) {
  const words = useBoardText();
  const count = useBoards()?.length ?? 0;
  const space = useSpaceText();
  if (id) return <Of id={id} />;
  return <>
    <h3 className={css.title} data-boxed="">{words('boards')}</h3>
    <Part name={space('facts')}><dl className={css.kv}><Fact name={space('items')}>{count.toLocaleString()}</Fact></dl></Part>
    <p className={`${css.none} ${css.apart}`}>{words('boardsSay')}</p>
  </>;
}

function Of({ id }: { id: string }) {
  const words = useBoardText();
  const space = useSpaceText();
  const { board } = useBoard(id);
  const t = useT();
  if (!board) return null;
  const n = (kind: string) => board.things.filter((one) => one.kind === kind).length;
  const colours = [...new Set(board.things.flatMap((one) => (one.kind === 'colour' ? [one.colour] : [])))];
  return <>
    <Written key={id} text={board.name} says={words('rename')} most={60} onKeep={(name) => void boardActions.about(id, { name }).catch(() => sayError(t('libraryPage.failed')))} />
    <Part name={space('facts')}>
      <dl className={css.kv}>
        {([['pictures', n('picture')], ['texts', n('text')], ['colours', n('colour')]] as const).map(([name, many]) => (many || name === 'pictures' ? <Fact key={name} name={words(name)}>{many.toLocaleString()}</Fact> : null))}
        <Fact name={words('edited')}>{stampOf(board.edited)}</Fact>
        <Fact name={words('made')}>{stampOf(board.created)}</Fact>
      </dl>
    </Part>
    {colours.length ? <Part name={words('colours')}><div className={css.inks}>{colours.map((colour) => <button key={colour} type="button" style={{ background: colour }} title={colour.toUpperCase()} aria-label={colour.toUpperCase()} onClick={() => void navigator.clipboard.writeText(colour.toUpperCase())} />)}</div></Part> : null}
  </>;
}
