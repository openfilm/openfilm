/**
 * What is one's own of a ready-made kind, drawn as the ready-made ones of it are: brought in from this computer, made by
 * the agent, or kept from a film (files in a pack of one's own: lib/own-packs), and what one added of the others, all in
 * one list.
 */
import * as React from 'react';
import { Blocks, Pause, Play } from 'lucide-react';
import { lookup, useLanguage, useT } from '@/i18n';
import { materialWords, type Material } from '@/i18n/materials';
import { subjectWord } from '@/i18n/subject-pages';
import type { LibraryItem } from '@/lib/library';
import { useIsPicked } from '@/lib/library-picked';
import { useLibraryPlace } from '@/lib/library-place';
import { ownLookKind, useOwnLook } from '@/lib/own-look';
import { isOwnPage } from '@/lib/own-page';
import { useNearViewport } from '../MediaPreview';
import { Recording, SongRow, SoundBox, Put } from './audio';
import { CellActs } from './cell-acts';
import { isLine, Small, WaveOf } from './FileCell';
import { Section } from './Frame';
import { usePlaying } from './listen';
import { Drawn, Sticker, Tile } from './looks';
import { NameField, useCard, useNaming } from './naming';
import { OwnPage } from './OwnPage';
import { showPart } from './parted';
import { columnsOf, roomCell, rowOf, type Grid } from './room';
import { Standing } from './standing';
import css from './tiles.module.css';
import { bareName, type Thing, type ThingOf } from './things';
import { clock, fillIn, seconds } from './words';

type Own = ThingOf<'file'>;

function Look({ thing, over, words }: { thing: Own; over: boolean; words?: string | undefined }) {
  const read = useOwnLook(thing.file);
  const say = materialWords(useLanguage());
  if (!read) return null;
  return read.item ? <Drawn item={read.item} over={over} words={words} /> : <span className={css.unread}><Blocks size={24} strokeWidth={1.4} aria-hidden /><small>{say.notThis}</small></span>;
}

const Kept = React.memo(function Kept({ thing, words }: { thing: Own; words?: string | undefined }) {
  const { file } = thing;
  const picked = useIsPicked(thing.key);
  const [watch, near] = useNearViewport<HTMLDivElement>(700);
  const [card, ref] = useCard(watch);
  const [over, setOver] = React.useState(false);
  const { naming, name } = useNaming(card, bareName(thing.name));
  const clips = file.bundle?.count ?? 0;
  const look = ownLookKind(file);
  const small = [clips > 1 ? fillIn(lookup('libraryPage.keptClips'), { n: clips }) : '', file.durationMs ? clock(file.durationMs) : ''].filter(Boolean).join(' · ');
  return (
    <div ref={ref} className={css.tile} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} draggable={!naming} aria-pressed={picked} aria-label={name}
      onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}
      onPointerMove={look === 'filter' ? (event) => { const box = event.currentTarget.getBoundingClientRect(); event.currentTarget.style.setProperty('--x', `${((event.clientX - box.left) / box.width) * 100}%`); } : undefined}>
      <div className={css.picture} data-line={(!look && isLine(file)) || undefined}>
        {!near ? null : look ? <Look thing={thing} over={over} words={words} /> : isOwnPage(file) ? <OwnPage file={file} playing={over} /> : <Small file={file} />}
        <CellActs thing={thing} starred={false} css={css} keeps={false} large={!look && !isOwnPage(file)} />
      </div>
      {naming ? <NameField naming={naming} className={css.naming} /> : <p title={name}>{name}</p>}
      <span className={css.beneath}>{small ? <small>{small}</small> : null}<Standing thing={thing} /></span>
    </div>
  );
});

const KeptSticker = React.memo(function KeptSticker({ thing }: { thing: Own }) {
  const picked = useIsPicked(thing.key);
  const [watch, near] = useNearViewport<HTMLDivElement>(700);
  const [card, ref] = useCard(watch);
  const { naming, name } = useNaming(card, bareName(thing.name));
  return <div ref={ref} className={css.sticker} data-thing={thing.key} data-picked={picked || undefined} role="button" tabIndex={0} draggable={!naming} aria-pressed={picked} aria-label={name} title={name}>{near ? <Small file={thing.file} /> : null}{naming ? <NameField naming={naming} wide className={css.naming} /> : null}</div>;
});

const KeptSound = React.memo(function KeptSound({ thing }: { thing: Own }) {
  const picked = useIsPicked(thing.key);
  const playing = usePlaying(thing.key);
  const [watch, near] = useNearViewport<HTMLDivElement>(600);
  const [card, ref] = useCard(watch);
  const { file } = thing;
  const { naming, name } = useNaming(card, bareName(file.name));
  return (
    <div ref={ref} className={css.box} data-thing={thing.key} data-picked={picked || undefined} data-plays={playing === 'playing' || playing === 'loading' ? playing : undefined} role="button" tabIndex={0} draggable={!naming} aria-pressed={picked} aria-label={name}>
      <span className={css.cover}>{playing === 'playing' ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} />}</span>
      <span className={css.words}>{naming ? <NameField naming={naming} wide className={css.naming} /> : <b title={name}>{name}</b>}<span className={css.wave}>{near ? <WaveOf file={file} bars={48} /> : null}</span></span>
      <small className={css.when}>{file.durationMs ? seconds(file.durationMs, lookup) : ''}</small>
      <Put thing={thing} />
    </div>
  );
});

/** All of it in one list, each as things of its kind are drawn. */
export function Mine({ kind, things, words, small }: { kind: Material; things: readonly Thing[]; /** one's own words, for a title */ words?: string | undefined; small?: ((item: LibraryItem) => string | undefined) | undefined }) {
  const each = (own: (thing: Own) => React.ReactNode, ready: (thing: ThingOf<'item'>) => React.ReactNode) => things.map((thing) => (thing.kind === 'file' ? own(thing) : thing.kind === 'item' ? ready(thing) : null));
  const under = { 'data-library-mine': kind, 'data-mine': '' };
  if (kind === 'music') return <div className={css.rows} {...under}>{each((thing) => <Recording key={thing.key} thing={thing} own />, (thing) => <SongRow key={thing.key} thing={thing} />)}</div>;
  if (kind === 'sound') return <div className={css.boxes} {...under}>{each((thing) => <KeptSound key={thing.key} thing={thing} />, (thing) => <SoundBox key={thing.key} thing={thing} />)}</div>;
  if (kind === 'sticker') return <div className={css.stickers} {...under}>{each((thing) => <KeptSticker key={thing.key} thing={thing} />, (thing) => <Sticker key={thing.key} thing={thing} />)}</div>;
  return <div className={`${css.tiles} ${kind === 'text' || kind === 'template' ? css.wide : ''}`} data-library-kept="" {...under}>{each((thing) => <Kept key={thing.key} thing={thing} words={words} />, (thing) => <Tile key={thing.key} thing={thing} small={small?.(thing.item)} words={words} />)}</div>;
}

/** Beside a film all of a kind stands together, a row of one's own first; `rest` names what follows where that has no name of its own. On the Library's page one's own has a side of its own (own-part). */
export function useOwnFirst({ kind, own, grid, on, words, small }: { kind: Material; own: readonly Thing[]; grid: Grid; /** on this page */ on: boolean; words?: string | undefined; small?: ((item: LibraryItem) => string | undefined) | undefined }) {
  const t = useT();
  const lang = useLanguage();
  const place = useLibraryPlace();
  const row = rowOf(columnsOf(grid, roomCell.use(), place), place);
  const shown = React.useMemo(() => (on && place === 'film' ? own.slice(0, row) : []), [on, place, own, row]);
  return {
    shown,
    head: shown.length ? <>
      <Section name={t('libraryPage.mine')} {...(own.length > shown.length ? { more: own.length, onMore: () => showPart(kind, 'mine') } : {})} />
      <Mine kind={kind} things={shown} words={words} small={small} />
    </> : null,
    rest: shown.length ? <Section name={subjectWord(lang, 'standing')} /> : null,
  };
}
