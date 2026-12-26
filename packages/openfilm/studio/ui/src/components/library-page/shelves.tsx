/**
 * Ready-made things drawn as their own pages draw them, for a page that has several kinds: what one starred, what the
 * search found, what to begin with. A song is a row with its shape wherever it is met, a caption is read on the film's
 * own picture.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import type { LibraryItem } from '@/lib/library';
import { useLibraryPlace } from '@/lib/library-place';
import { Songs, Sounds, VoiceBox } from './audio';
import { useDesk } from './desk';
import { kindOf, type ItemKind } from './items';
import { Stickers, Tile } from './looks';
import { columnsOf, roomCell, rowOf, type Grid } from './room';
import { RoleTiles } from './Subjects';
import { useFilmPicture } from './seen-on';
import { SkillTile } from './SkillTile';
import css from './tiles.module.css';
import type { Thing, ThingOf } from './things';
import { useCaptionGround, wordsCell } from './tried';
import { voiceWords } from './voice-words';
import { fillIn } from './words';

/** `looks`: words, effects, transitions and filters together, each saying which it is. */
export type Ready = ItemKind | 'voice' | 'skill' | 'role' | 'looks';
const GRID: Readonly<Record<Ready, Grid>> = { music: 'songs', sound: 'sounds', voice: 'voices', caption: 'wide', text: 'wide', template: 'wide', skill: 'wide', role: 'tiles', looks: 'tiles', effect: 'tiles', transition: 'tiles', filter: 'tiles', sticker: 'stickers' };

/** How many of a kind make a row of the page, as wide as it is now (two short ones, three of a single column). */
export function useAcross(): (kind: Ready) => number {
  const room = roomCell.use();
  const place = useLibraryPlace();
  return React.useCallback((kind: Ready) => rowOf(columnsOf(GRID[kind], room, place), place), [room, place]);
}

/** How many of one's own photos and clips a template has room for. */
export const slotsOf = (item: LibraryItem, t: (key: string) => string): string | undefined => (item.slots ? fillIn(t(item.slots === 1 ? 'libraryPage.slotsOne' : 'libraryPage.slots'), { n: item.slots }) : undefined);

type Item = ThingOf<'item'>;
type Voice = ThingOf<'voice'> | ThingOf<'own-voice'>;
export function Drawn({ kind, things }: { kind: Ready; things: readonly Thing[] }) {
  switch (kind) {
    case 'music': return <Songs things={things as readonly Item[]} />;
    case 'sound': return <Sounds things={things as readonly Item[]} />;
    case 'sticker': return <Stickers things={things as readonly Item[]} />;
    case 'voice': return <Voices things={things as readonly Voice[]} />;
    case 'role': return <RoleTiles things={things as readonly ThingOf<'role'>[]} />;
    case 'skill': return <div className={`${css.tiles} ${css.wide}`}>{(things as readonly ThingOf<'skill'>[]).map((thing) => <SkillTile key={thing.key} thing={thing} />)}</div>;
    default: return <Looks things={things as readonly Item[]} wide={GRID[kind] === 'wide'} named={kind === 'looks'} />;
  }
}

function Voices({ things }: { things: readonly Voice[] }) {
  const t = useT();
  const { lang } = useDesk();
  return <div className={css.boxes}>{things.map((thing) => <VoiceBox key={thing.key} thing={thing} small={thing.kind === 'voice' ? voiceWords(thing.voice, lang, t) : t('libraryPage.myVoice')} />)}</div>;
}

function Looks({ things, wide, named }: { things: readonly Item[]; wide: boolean; named: boolean }) {
  const t = useT();
  const film = useFilmPicture();
  const ground = useCaptionGround(film?.url);
  const tried = wordsCell.use();
  const caption = tried.caption.trim() || t('libraryPage.captionSample');
  return (
    <div className={`${css.tiles} ${wide ? css.wide : ''}`}>{things.map((thing) => {
      const kind = kindOf(thing.item);
      const words = kind === 'caption' ? caption : kind === 'text' ? tried.text.trim() || undefined : undefined;
      return <Tile key={thing.key} thing={thing} words={words} on={kind === 'caption' ? ground : undefined} small={named && kind ? t(`libraryKinds.${kind}`) : slotsOf(thing.item, t)} />;
    })}</div>
  );
}
