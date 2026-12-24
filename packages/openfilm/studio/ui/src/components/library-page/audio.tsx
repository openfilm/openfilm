/** What is heard: songs in rows, sounds and voices in small boxes, one's own recordings as songs are. A press plays. */
import * as React from 'react';
import { Check, Pause, Play, Star } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { coverLook, libraryUrl } from '@/lib/library';
import { partsOf } from '@/lib/library-parts';
import { useIsPicked } from '@/lib/library-picked';
import { whenOf } from '@/lib/library-shoots';
import { voiceLook } from '@/lib/library-voices';
import { useNearViewport } from '../MediaPreview';
import { useDesk, useStarred } from './desk';
import { WaveOf } from './FileCell';
import { usePlaying, type Playing } from './listen';
import { ItemWave } from './sound';
import css from './tiles.module.css';
import type { Thing, ThingOf } from './things';
import { clock, feelOf, listed, plainName, seconds } from './words';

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
const Marks = ({ thing, starred, chat }: { thing: Thing; starred: boolean; chat: boolean }) => <>
  {starred ? <span className={css.starred}><Star size={14} fill="currentColor" strokeWidth={0} /></span> : null}
  {chat ? <span className={css.tick}><Check size={12} strokeWidth={2.8} /></span> : null}
  <span className={css.acts}><StarAct thing={thing} starred={starred} /></span>
</>;

/** A piece of music: its cover, what it feels like (or why it is here), its shape and its length. */
export const SongRow = React.memo(function SongRow({ thing, why }: { thing: ThingOf<'item'>; why?: string | undefined }) {
  const lang = useLanguage();
  const { chat } = useDesk();
  const { row, playing, starred } = useRow(thing);
  const [ref, near] = useNearViewport<HTMLDivElement>(600);
  const { item } = thing;
  const small = why ?? listed(feelOf(item, lang).slice(0, 3), lang);
  /* one that came without a picture has one drawn for it, in its mood's colours, so no song is a grey square */
  const drawn = React.useMemo(() => (item.cover ? undefined : coverLook({ id: item.id, group: partsOf(item)[0]?.id ?? '' })), [item]);
  return (
    <div ref={ref} className={css.row} {...row} aria-label={thing.name}>
      <span className={css.cover} data-drawn={drawn ? '' : undefined} style={drawn}>
        {item.cover && near ? <img src={libraryUrl(item.cover)} alt="" loading="lazy" draggable={false} /> : null}
        <Mark playing={playing} />
      </span>
      <span className={css.words}><b>{thing.name}</b>{small ? <small>{small}</small> : null}</span>
      <span className={css.wave}>{near ? <ItemWave item={item} /> : null}</span>
      <small className={css.when}>{item.durationMs ? clock(item.durationMs) : ''}</small>
      <Marks thing={thing} starred={starred} chat={chat} />
    </div>
  );
});
export const Songs = ({ things, tight, why }: { things: readonly ThingOf<'item'>[]; tight?: boolean; why?: (thing: ThingOf<'item'>) => string | undefined }) => (
  <div className={`${css.rows} ${tight ? css.tight : ''}`}>{things.map((thing) => <SongRow key={thing.key} thing={thing} why={why?.(thing)} />)}</div>
);

/** A sound: what it is, its shape, how short it is. */
export const SoundBox = React.memo(function SoundBox({ thing }: { thing: ThingOf<'item'> }) {
  const t = useT();
  const { chat } = useDesk();
  const { row, playing, starred } = useRow(thing);
  const [ref, near] = useNearViewport<HTMLDivElement>(600);
  return (
    <div ref={ref} className={css.box} {...row} aria-label={thing.name}>
      <span className={css.cover}>{playing === 'playing' ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} />}</span>
      <span className={css.words}><b title={thing.name}>{thing.name}</b><span className={css.wave}>{near ? <ItemWave item={thing.item} /> : null}</span></span>
      <small className={css.when}>{thing.item.durationMs ? seconds(thing.item.durationMs, t) : ''}</small>
      <Marks thing={thing} starred={starred} chat={chat} />
    </div>
  );
});
export const Sounds = ({ things }: { things: readonly ThingOf<'item'>[] }) => <div className={css.boxes}>{things.map((thing) => <SoundBox key={thing.key} thing={thing} />)}</div>;

/** Someone to read the words: who, how they sound. Under the pointer the round says that a press plays them. */
export const VoiceBox = React.memo(function VoiceBox({ thing, small }: { thing: ThingOf<'voice'> | ThingOf<'own-voice'>; small: string }) {
  const { chat } = useDesk();
  const { row, playing, starred } = useRow(thing);
  return (
    <div className={`${css.box} ${css.voice}`} {...row} aria-label={thing.name}>
      <span className={css.orb} style={voiceLook(thing.voice)}><Mark playing={playing} /></span>
      <span className={css.words}><b title={thing.name}>{thing.name}</b><small title={small}>{small}</small></span>
      <Marks thing={thing} starred={starred} chat={chat} />
    </div>
  );
});

/** One's own recordings, as songs are: where and when each was made. */
export function AudioRows({ things }: { things: readonly ThingOf<'file'>[] }) {
  return <div className={css.rows}>{things.map((thing) => <Recording key={thing.key} thing={thing} />)}</div>;
}
const Recording = React.memo(function Recording({ thing }: { thing: ThingOf<'file'> }) {
  const t = useT();
  const lang = useLanguage();
  const { chat } = useDesk();
  const { row, playing, starred } = useRow(thing);
  const { file } = thing;
  return (
    <div className={css.row} {...row} aria-label={file.name}>
      <span className={css.cover}><Mark playing={playing} /></span>
      <span className={css.words}><b>{chat ? plainName(file, t) : file.name}</b><small>{[file.dir.split('/').at(-1), whenOf(file.takenMs, file.takenMs, lang)].filter(Boolean).join(' · ')}</small></span>
      <span className={css.wave}><WaveOf file={file} bars={48} /></span>
      <small className={css.when}>{file.durationMs ? clock(file.durationMs) : ''}</small>
      <Marks thing={thing} starred={starred} chat={chat} />
    </div>
  );
});
