/** What is heard: songs in rows, sounds and voices in small boxes, one's own recordings as songs are. A press plays. */
import * as React from 'react';
import { Check, Heart, Loader2, Mic, Pause, Play, Plus } from 'lucide-react';
import { PlusMark } from './PlusAct';
import { useLanguage, useT } from '@/i18n';
import { useIsPicked } from '@/lib/library-picked';
import { whenOf } from '@/lib/library-shoots';
import { sampleUrl, voiceLook } from '@/lib/library-voices';
import { useNearViewport } from '../MediaPreview';
import { Cover } from './Cover';
import { useDesk, useStarred } from './desk';
import { WaveOf } from './FileCell';
import { usePlaying, type Playing } from './listen';
import { NameField, useNaming } from './naming';
import { ItemWave } from './sound';
import css from './tiles.module.css';
import { Standing } from './standing';
import { bareName, type Thing, type ThingOf } from './things';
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

function StarAct({ thing, starred, focusable = false }: { thing: Thing; starred: boolean; focusable?: boolean }) {
  const t = useT();
  const file = thing.kind === 'file';
  const words = t(file ? (starred ? 'assetDrawer.unstar' : 'assetDrawer.star') : starred ? 'homeTools.unkeepIt' : 'homeTools.keepIt');
  return <button type="button" className={css.act} data-act="star" data-thing-star={thing.key} data-starred={(file && starred) || undefined} data-had={(!file && starred) || undefined} aria-label={words} title={words} tabIndex={focusable ? 0 : -1} aria-pressed={focusable ? starred : undefined}>
    {file ? <Heart size={15} fill={starred ? 'currentColor' : 'none'} strokeWidth={starred ? 0 : 1.7} /> : starred ? <Check size={15} strokeWidth={2.2} /> : <Plus size={16} strokeWidth={1.8} />}</button>;
}
/** Beside a film, to put it in at once. */
function PutAct({ thing }: { thing: Thing }) {
  const { beside } = useDesk();
  const plus = beside?.plus(thing);
  return plus ? <button type="button" className={css.act} data-act="put" aria-label={plus.words} title={plus.words} tabIndex={-1}><PlusMark says={plus.says} size={16} /></button> : null;
}
/** Of one's own, which there is nothing to add of: only what puts it in. */
export const Put = ({ thing }: { thing: Thing }) => <span className={css.acts}><PutAct thing={thing} /></span>;
const Marks = ({ thing, starred }: { thing: Thing; starred: boolean }) => {
  const { beside } = useDesk();
  const file = thing.kind === 'file';
  /* beside a film ＋ puts it in, so there it is added by its menu */
  const adds = file || !beside?.plus(thing);
  return <>
    {!starred ? null : file ? <span className={css.starred}><Heart size={14} fill="currentColor" strokeWidth={0} /></span> : <span className={css.had}><Check size={13} strokeWidth={2.4} /></span>}
    <span className={css.acts}>{adds ? <StarAct thing={thing} starred={starred} /> : null}<PutAct thing={thing} /></span>
  </>;
};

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

function VoiceMark({ playing, canPlay }: { playing: Playing; canPlay: boolean }) {
  if (!canPlay) return <Mic size={14} aria-hidden />;
  if (playing === 'loading') return <Loader2 className="animate-spin" size={14} aria-hidden />;
  const Icon = playing === 'playing' ? Pause : Play;
  return <Icon size={14} fill="currentColor" strokeWidth={0} aria-hidden />;
}

/** On the Tools page the row previews a sample. Use and Keep are independent actions. */
export const VoiceBox = React.memo(function VoiceBox({ thing, small, detail, actions }: {
  thing: ThingOf<'voice'> | ThingOf<'own-voice'>; small: string; detail?: React.ReactNode; actions?: React.ReactNode;
}) {
  const { row, playing, starred } = useRow(thing);
  const t = useT();
  const canPlay = Boolean(actions && sampleUrl(thing.voice));
  const playingNow = playing === 'playing' || playing === 'loading';
  return (
    <div className={`${css.box} ${css.voice}`} data-voice-row={actions ? '' : undefined} {...row} aria-label={canPlay ? t(playingNow ? 'homePage.quiet' : 'homePage.hear').replace('{name}', thing.name) : thing.name}
      aria-pressed={actions ? playingNow : row['aria-pressed']}>
      <span className={css.orb} style={voiceLook(thing.voice)}>{actions ? <VoiceMark playing={playing} canPlay={canPlay} /> : <Mark playing={playing} />}</span>
      <span className={css.words}><b title={thing.name}>{thing.name}</b><small title={small}>{small}</small></span>
      {detail}
      {actions ? <span className={css.voiceActions}>
        {thing.kind === 'voice' && <StarAct thing={thing} starred={starred} focusable />}
        {actions}
      </span> : <Marks thing={thing} starred={starred} />}
    </div>
  );
});

/** One's own recordings, as songs are: where and when each was made. */
export function AudioRows({ things }: { things: readonly ThingOf<'file'>[] }) {
  return <div className={css.rows}>{things.map((thing) => <Recording key={thing.key} thing={thing} />)}</div>;
}
export const Recording = React.memo(function Recording({ thing, own }: { thing: ThingOf<'file'>; /** a song of one's own, among the songs: called what it is called */ own?: boolean }) {
  const lang = useLanguage();
  const { row, playing, starred } = useRow(thing);
  const { file } = thing;
  const box = React.useRef<HTMLDivElement>(null);
  const { naming, name } = useNaming(box, own ? bareName(file.name) : file.name);
  return (
    <div ref={box} className={css.row} {...row} draggable={!naming} aria-label={name}>
      <span className={css.cover}><Mark playing={playing} /></span>
      <span className={css.words}>{naming ? <NameField naming={naming} wide className={css.naming} /> : <b>{name}</b>}{own ? <Standing thing={thing} /> : <small>{[file.dir.split('/').at(-1), whenOf(file.takenMs, file.takenMs, lang)].filter(Boolean).join(' · ')}</small>}</span>
      <span className={css.wave}><WaveOf file={file} bars={48} /></span>
      <small className={css.when}>{file.durationMs ? clock(file.durationMs) : ''}</small>
      {own ? <Put thing={thing} /> : <Marks thing={thing} starred={starred} />}
    </div>
  );
});
