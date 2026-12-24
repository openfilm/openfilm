/**
 * Under the search while nothing is typed: a few things that are in one's own pictures and clips. Nobody has to be told
 * that they can be looked for by what they show, nor to have named or sorted one: it is there to be pressed.
 */
import { ShieldCheck } from 'lucide-react';
import { useT } from '@/i18n';
import { useMediaImage } from '@/lib/media-queue';
import { useSeenWords, type SeenWord } from '@/lib/library-seen';
import { useLibraryWall } from '@/lib/library-wall';
import { smallPicture } from './FileCell';
import css from './search.module.css';
import { fillIn } from './words';

function One({ one, onPick }: { one: SeenWord; onPick: (word: string) => void }) {
  const file = useLibraryWall().byPath.get(one.path);
  const url = !file ? undefined : file.kind === 'video' ? `/api/saved/media?what=frame&ms=${(one.at ?? 0) + 800}&w=160&path=${encodeURIComponent(file.path)}&v=${Math.round(file.mtimeMs)}` : smallPicture(file)[0];
  const shown = useMediaImage(url, true, 'visible');
  return (
    <button type="button" data-library-seen={one.word} onClick={() => onPick(one.word)}>
      <span>{shown ? <img src={shown} alt="" draggable={false} /> : null}</span>
      <b>{one.word}</b><small>{one.n}</small>
    </button>
  );
}

export function SeenPanel({ onPick }: { onPick: (word: string) => void }) {
  const t = useT();
  const seen = useSeenWords(true);
  if (!seen?.can || (!seen.words.length && !seen.left)) return null;
  return (
    <div className={css.seen} data-library-seen-panel="" onPointerDown={(event) => event.preventDefault()}>
      <h2>{t('libraryPage.seenHere')}</h2>
      {seen.words.length ? <div>{seen.words.map((one) => <One key={one.word} one={one} onPick={onPick} />)}</div> : null}
      <p><ShieldCheck size={13} strokeWidth={1.8} aria-hidden />{seen.left ? fillIn(t('libraryPage.seenLooking'), { n: seen.of - seen.left, of: seen.of }) : t('libraryPage.seenNote')}</p>
    </div>
  );
}
