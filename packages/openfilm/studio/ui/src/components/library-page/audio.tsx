/** What is heard: songs in rows, sounds and voices in small boxes, one's own recordings as songs are. A press plays. */
import * as React from 'react';
import { Pause, Play, Plus, Star } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useIsPicked } from '@/lib/library-picked';
import { whenOf } from '@/lib/library-shoots';
import { voiceLook } from '@/lib/library-voices';
import { useNearViewport } from '../MediaPreview';
import { Cover } from './Cover';
import { useDesk, useStarred } from './desk';
import { WaveOf } from './FileCell';
import { usePlaying, type Playing } from './listen';
import { ItemWave } from './sound';
import css from './tiles.module.css';
import type { Thing, ThingOf } from './things';
import { clock, feelOf, listed, seconds } from './words';

/** What every one of them is: pressed, dragged and told apart by its key (Frame), drawn again only when it changes. */
function useRow(thing: Thing) {
  const picked = useIsPicked(thing.key);
  const playing = usePlaying(thing.key);
  const starred = useStarred(thing);
  return {
    picked, playing, starred,
    row: { 'data-thing': thing.key, 'data-picked': picked || undefined, 'data-plays': playing === 'playing' || playing === 'loading' ? playing : undefined, role: 'button', tabIndex: 0, draggable: true, 'aria-pressed': picked } as const,
  };
}
const Bars = ({ paused }: { paused?: boolean }) => <span className={css.bars} data-paused={paused || undefined} aria-hidden><i /><i /><i /></span>;
/** What a press would do; of one that is heard, bars that move with it, and stand still while it comes or waits. */
const Mark = ({ playing }: { playing: Playing }) => (playing === 'playing' ? <Bars /> : playing === 'loading' || playing === 'paused' ? <Bars paused /> : <Play size={16} fill="currentColor" strokeWidth={0} />);

function StarAct({ thing, starred }: { thing: Thing; starred: boolean }) {
  const t = useT();
  const words = t(starred ? 'assetDrawer.unstar' : 'assetDrawer.star');
  return <button type="button" className={css.act} data-act="star" data-thing-star={thing.key} data-starred={starred || undefined} aria-label={words} title={words} tabIndex={-1}><Star size={15} fill={starred ? 'currentColor' : 'none'} strokeWidth={starred ? 0 : 1.7} /></button>;
}
/** Beside a film, to put it in at once. */
function PutAct({ thing }: { thing: Thing }) {
  const { beside } = useDesk();
  const words = beside?.putWords([thing]);
  return words ? <button type="button" className={css.act} data-act="put" aria-label={words} title={words} tabIndex={-1}><Plus size={16} strokeWidth={1.8} /></button> : null;
}
const Marks = ({ thing, starred }: { thing: Thing; starred: boolean }) => <>
  {starred ? <span className={css.starred}><Star size={14} fill="currentColor" strokeWidth={0} /></span> : null}
  <span className={css.acts}><StarAct thing={thing} starred={starred} /><PutAct thing={thing} /></span>
</>;

/** A piece of music: its cover, what it feels like (or why it is here), its shape and its length. */
export const SongRow = React.memo(function SongRow({ thing, why }: { thing: ThingOf<'item'>; why?: string | undefined }) {
  const lang = useLanguage();
  const { row, playing, starred } = useRow(thing);
  const [ref, near] = useNearViewport<HTMLDivElement>(600);
  const { item } = thing;
  const small = why ?? listed(feelOf(item, lang).slice(0, 3), lang);
  return (
    <div ref={ref} className={css.row} {...row} aria-label={thing.name}>
      <span className={css.cover} data-drawn="">
        <Cover item={item} near={near} />
        <Mark playing={playing} />
      </span>
      <span className={css.words}><b>{thing.name}</b>{small ? <small>{small}</small> : null}</span>
      <span className={css.wave}>{near ? <ItemWave item={item} /> : null}</span>
      <small className={css.when}>{item.durationMs ? clock(item.durationMs) : ''}</small>
      <Marks thing={thing} starred={starred} />
    </div>
  );
});
export const Songs = ({ things, tight, why }: { things: readonly ThingOf<'item'>[]; tight?: boolean; why?: (thing: ThingOf<'item'>) => string | undefined }) => (
  <div className={`${css.rows} ${tight ? css.tight : ''}`}>{things.map((thing) => <SongRow key={thing.key} thing={thing} why={why?.(thing)} />)}</div>
);

/** A sound: what it is, its shape, how short it is. */
export const SoundBox = React.memo(function SoundBox({ thing }: { thing: ThingOf<'item'> }) {
  const t = useT();
  const { row, playing, starred } = useRow(thing);
  const [ref, near] = useNearViewport<HTMLDivElement>(600);
  return (
    <div ref={ref} className={css.box} {...row} aria-label={thing.name}>
      <span className={css.cover}>{playing === 'playing' ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} />}</span>
      <span className={css.words}><b title={thing.name}>{thing.name}</b><span className={css.wave}>{near ? <ItemWave item={thing.item} /> : null}</span></span>
      <small className={css.when}>{thing.item.durationMs ? seconds(thing.item.durationMs, t) : ''}</small>
      <Marks thing={thing} starred={starred} />
    </div>
  );
});
export const Sounds = ({ things }: { things: readonly ThingOf<'item'>[] }) => <div className={css.boxes}>{things.map((thing) => <SoundBox key={thing.key} thing={thing} />)}</div>;

/** Someone to read the words: who, how they sound. Under the pointer the round says that a press plays them. */
export const VoiceBox = React.memo(function VoiceBox({ thing, small }: { thing: ThingOf<'voice'> | ThingOf<'own-voice'>; small: string }) {
  const { row, playing, starred } = useRow(thing);
  return (
    <div className={`${css.box} ${css.voice}`} {...row} aria-label={thing.name}>
      <span className={css.orb} style={voiceLook(thing.voice)}><Mark playing={playing} /></span>
      <span className={css.words}><b title={thing.name}>{thing.name}</b><small title={small}>{small}</small></span>
      <Marks thing={thing} starred={starred} />
    </div>
  );
});

/** One's own recordings, as songs are: where and when each was made. */
export function AudioRows({ things }: { things: readonly ThingOf<'file'>[] }) {
  return <div className={css.rows}>{things.map((thing) => <Recording key={thing.key} thing={thing} />)}</div>;
}
const Recording = React.memo(function Recording({ thing }: { thing: ThingOf<'file'> }) {
  const lang = useLanguage();
  const { row, playing, starred } = useRow(thing);
  const { file } = thing;
  return (
    <div className={css.row} {...row} aria-label={file.name}>
      <span className={css.cover}><Mark playing={playing} /></span>
      <span className={css.words}><b>{file.name}</b><small>{[file.dir.split('/').at(-1), whenOf(file.takenMs, file.takenMs, lang)].filter(Boolean).join(' · ')}</small></span>
      <span className={css.wave}><WaveOf file={file} bars={48} /></span>
      <small className={css.when}>{file.durationMs ? clock(file.durationMs) : ''}</small>
      <Marks thing={thing} starred={starred} />
    </div>
  );
});
