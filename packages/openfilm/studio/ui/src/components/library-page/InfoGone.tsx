/** What is known of what was thrown away: where it was, since when it is here, and until when; and with none of it picked, of all there is. */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { useBinned } from '@/lib/library-binned';
import { whenOf } from '@/lib/library-shoots';
import { useDesk, useTarget } from './desk';
import { goneShape, Sheet, Small, WaveOf } from './FileCell';
import { leftWords, useWas } from './gone';
import css from './info.module.css';
import { goneThing, type ThingOf } from './things';
import { Line } from './Whose';
import { bytes, clock, counted, fillIn, listed } from './words';

/** As high as its picture is at the most, as with those that are kept (InfoFile). */
const HIGH = 260;

export function InfoGone({ thing }: { thing: ThingOf<'gone'> }) {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const was = useWas();
  const { list } = useTarget();
  const { gone } = thing;
  const { file, folder } = gone;
  const shape = folder ? 16 / 9 : file?.kind === 'audio' ? 3 : !file || file.kind === 'other' ? 1.5 : goneShape(thing);
  const films = (file?.used ?? []).flatMap((id) => list?.find((film) => film.id === id)?.name ?? []);
  const says = folder ? [gone.files ? fillIn(t(gone.files === 1 ? 'libraryPage.inFolder_one' : 'libraryPage.inFolder_many'), { n: gone.files.toLocaleString() }) : t('libraryPage.inFolder_none')]
    : [file?.durationMs ? clock(file.durationMs) : '', file?.w && file.h ? `${file.w} × ${file.h}` : ''];
  const picture = file?.kind === 'audio' ? <span className={css.wave}><WaveOf file={file} bars={56} /></span> : !file || (file.kind === 'other' && !folder) ? <Sheet name={gone.name} /> : <Small file={file} />;
  const style = { aspectRatio: shape, width: `min(100%, ${Math.round(HIGH * shape)}px)` };
  return <>
    {folder ? file ? <div className={css.view} style={style}><Small file={file} /></div> : null
      : <button type="button" className={css.view} style={style} aria-label={t('libraryPage.enlarge')} data-library-info-view="" onClick={() => desk.enlarge(thing)}>{picture}</button>}
    <h3 className={css.title}>{thing.name}</h3>
    <div className={css.lines}><p>{[...says, gone.size ? bytes(gone.size) : ''].filter(Boolean).join(' · ')}</p></div>
    <dl className={css.facts}>
      <Line name={t('libraryPage.wasPlace')}>{was(gone)}</Line>
      <Line name={t('libraryPage.thrownAt')}>{whenOf(gone.at, gone.at, lang)}<p data-library-info-left={gone.left}>{fillIn(t('libraryPage.keptThen'), { left: leftWords(gone.left, t) })}</p></Line>
      <Line name={t('libraryPage.films')}>{films.length ? <>{listed(films, lang)}<p>{t('libraryPage.filmsKeep')}</p></> : null}</Line>
    </dl>
  </>;
}

/** All of it: what it is, and the room it takes. */
export function InfoBin() {
  const t = useT();
  const lang = useLanguage();
  const { items, days, ready } = useBinned();
  const size = React.useMemo(() => items.reduce((sum, one) => sum + one.size, 0), [items]);
  if (!ready || !items.length) return null;
  return <>
    <h3 className={css.title}>{counted(items.map(goneThing), t, lang)}</h3>
    <div className={css.lines}><p>{fillIn(t('libraryPage.binTakes'), { size: bytes(size) })}</p></div>
    <p className={css.after}>{fillIn(t('libraryPage.binThen'), { n: days })}</p>
  </>;
}
