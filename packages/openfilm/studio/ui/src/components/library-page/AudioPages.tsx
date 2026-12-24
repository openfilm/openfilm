/** 音乐 and 音效: what a film is heard with. A press plays, the arrows go on to the next, and it goes on over the page. */
import * as React from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import type { LibraryItem } from '@/lib/library';
import { alikeOf, bpmOf, lengthOf, paceOf, shelved, type Length, type Pace } from '@/lib/library-parts';
import { kept } from '@/lib/sidebar-state';
import { Popover } from '../Popover';
import { Tooltip } from '../Tooltip';
import { alikeCell } from './alike';
import { AudioRows, Songs, Sounds } from './audio';
import { cell } from './cell';
import { useDesk, useTarget } from './desk';
import { useFitting } from './fitting';
import { Blank, Frame, Section } from './Frame';
import { useItems } from './items';
import { OwnOf, useOwnFiles, useStarredOf } from './Own';
import page from './page.module.css';
import { partCell, partChips, showPart, useParted, useWithPack } from './parted';
import { columnsOf, roomCell, rowOf } from './room';
import type { ThingOf } from './things';
import { Waiting } from './Waiting';
import { fillIn } from './words';

type Song = ThingOf<'item'>;
const NONE: readonly Song[] = [];
const itemOf = (thing: Song): LibraryItem => thing.item;
const idOf = (thing: Song): string => thing.item.id;

/* how fast, how long: for as long as the window is open; rows without pictures stay chosen */
const onlyCell = cell<{ pace?: Pace; length?: Length }>({});
const tight = kept<boolean>('openfilm.library.tight-songs', (raw) => raw === '1', (on) => (on ? '1' : ''));
const useTight = () => React.useSyncExternalStore(tight.subscribe, tight.get, () => false);

export function MusicPage() {
  const t = useT();
  const lang = useLanguage();
  const { place, tools } = useDesk();
  const all = useItems()?.music;
  const alike = alikeCell.use();
  const only = onlyCell.use();
  const close = useTight();
  const part = partCell.use().music ?? '';
  const own = useOwnFiles('music');
  const starred = useStarredOf(all ?? NONE, idOf);
  const narrowed = Boolean(only.pace || only.length);
  const songs = React.useMemo(() => (all ?? NONE).filter(({ item }) => (!only.pace || (bpmOf(item) !== undefined && paceOf(bpmOf(item)!) === only.pace)) && (!only.length || lengthOf(item.durationMs ?? 0) === only.length)), [all, only]);
  const parts = React.useMemo(() => shelved('music', all ?? NONE, itemOf, lang), [all, lang]);
  const whole = useWithPack(part, all ?? NONE, parts);
  const shelves = useWithPack(part, songs, React.useMemo(() => (narrowed ? shelved('music', songs, itemOf, lang) : parts), [narrowed, songs, parts, lang]));
  const like = React.useMemo(() => { const one = alike ? all?.find((song) => song.item.id === alike) : undefined; return one ? { one, list: alikeOf(one, all!, itemOf) } : null; }, [alike, all]);
  const draw = (things: readonly Song[]) => <Songs things={things} tight={close && tools} />;
  const parted = useParted<Song>({ of: `music:${only.pace ?? ''}:${only.length ?? ''}`, all: songs, shelves, part: part === 'mine' ? '' : part, grid: 'songs', draw, onPart: (id) => showPart('music', id) });
  /* for the film in hand, with why: only on the page as it comes */
  const { target } = useTarget();
  const fitting = useFitting((tools || place === 'film') && !part && !narrowed && !like ? target : null, all ?? NONE, rowOf(columnsOf('songs', roomCell.use(), place), place));
  const why = React.useMemo(() => new Map(fitting.map((one) => [one.song.key, one.why])), [fitting]);
  const order = like ? like.list : part === 'mine' ? [...own, ...starred] : [...fitting.map((one) => one.song), ...parted.order];

  if (like) return (
    <Frame at={`music:like:${like.one.key}`} title={fillIn(t('libraryPage.likeOne'), { name: like.one.name })} back={{ label: t('libraryKinds.music'), onBack: () => alikeCell.set(null) }} order={order}>
      {like.list.length > 1 ? draw(like.list) : <Blank title={t('libraryPage.noneLike')} />}
    </Frame>
  );
  return (
    <Frame at={`music:${part}:${only.pace ?? ''}:${only.length ?? ''}`} title={t('libraryKinds.music')} say={t('libraryKinds.musicSay')} order={order}
      chips={partChips(t('libraryPage.everything'), t('libraryPage.mine'), whole)} chip={part} onChip={(id) => showPart('music', id)}
      tools={!tools || part === 'mine' ? undefined : <SongFilter only={only} close={close} />}>
      {!all ? <Waiting as="rows" />
        : part === 'mine' ? <OwnOf kind="music" own={own} ownDrawn={<AudioRows things={own} />} starred={starred} starredDrawn={draw(starred)} />
        : all.length && !parted.order.length ? <Blank title={t('libraryPage.noSong')} actions={<button type="button" className={`${page.button} ${page.soft}`} onClick={() => onlyCell.set({})}>{t('libraryPage.showAll')}</button>}>{t('libraryPage.noSongNote')}</Blank>
        : <>
          {fitting.length ? <><Section name={fillIn(t('libraryPage.fitting'), { film: target!.name })} /><Songs things={fitting.map((one) => one.song)} tight={close} why={(song) => why.get(song.key)} /></> : null}
          {parted.body}
        </>}
    </Frame>
  );
}

function SongFilter({ only, close }: { only: { pace?: Pace; length?: Length }; close: boolean }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const chip = (on: boolean, label: string, onClick: () => void) => <button key={label} type="button" aria-pressed={on} onClick={onClick}>{label}</button>;
  const line = (name: string, children: React.ReactNode) => <div className={page.choices}><span>{name}</span><div>{children}</div></div>;
  const change = (next: { pace?: Pace | undefined; length?: Length | undefined }) => {
    const { pace, length } = { ...only, ...next };
    onlyCell.set({ ...(pace ? { pace } : {}), ...(length ? { length } : {}) });
  };
  return (
    <Popover open={open} onOpenChange={setOpen} align="end" clampToViewport trigger={
      <Tooltip label={t('libraryPage.filter')} side="bottom"><button type="button" className={page.icon} aria-label={t('libraryPage.filter')} aria-expanded={open} data-lit={only.pace || only.length || close || undefined} data-library-filter="" onClick={() => setOpen(!open)}><SlidersHorizontal size={16} strokeWidth={1.7} /></button></Tooltip>
    }>
      <div className={page.panel} style={{ position: 'static', width: 332 }} data-library-filter-panel="">
        {line(t('libraryPage.pace'), (['slow', 'middle', 'fast'] as const).map((one) => chip(only.pace === one, t(`libraryPage.pace_${one}`), () => change({ pace: only.pace === one ? undefined : one }))))}
        {line(t('libraryPage.length'), (['short', 'half', 'long'] as const).map((one) => chip(only.length === one, t(`libraryPage.length_${one}`), () => change({ length: only.length === one ? undefined : one }))))}
        <hr />
        {line(t('libraryPage.layout'), [chip(!close, t('libraryPage.as_waves'), () => tight.set(false)), chip(close, t('libraryPage.as_tight'), () => tight.set(true))])}
      </div>
    </Popover>
  );
}

export function SoundPage() {
  const t = useT();
  const lang = useLanguage();
  const all = useItems()?.sound;
  const part = partCell.use().sound ?? '';
  const own = useOwnFiles('sound');
  const starred = useStarredOf(all ?? NONE, idOf);
  const shelves = useWithPack(part, all ?? NONE, React.useMemo(() => shelved('sound', all ?? NONE, itemOf, lang), [all, lang]));
  const draw = (things: readonly Song[]) => <Sounds things={things} />;
  const parted = useParted<Song>({ of: 'sound', all: all ?? NONE, shelves, part: part === 'mine' ? '' : part, grid: 'sounds', draw, onPart: (id) => showPart('sound', id) });
  return (
    <Frame at={`sound:${part}`} title={t('libraryKinds.sound')} say={t('libraryKinds.soundSay')} order={part === 'mine' ? [...own, ...starred] : parted.order}
      chips={partChips(t('libraryPage.everything'), t('libraryPage.mine'), shelves)} chip={part} onChip={(id) => showPart('sound', id)}>
      {!all ? <Waiting as="rows" /> : part === 'mine' ? <OwnOf kind="sound" own={own} ownDrawn={<AudioRows things={own} />} starred={starred} starredDrawn={draw(starred)} /> : parted.body}
    </Frame>
  );
}
