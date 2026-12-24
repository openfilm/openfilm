/**
 * The page of a kind, and what goes with a place as one leaves it: the same wherever the Library is looked at, on its
 * own page (LibraryPage) and beside a film (components/film-library).
 */
import * as React from 'react';
import { BIN, FREE, looksHere, refOf, TIDY, type LibrarySpot } from '@/lib/library-kinds';
import { letGoAll, pickedNow, renewPicked } from '@/lib/library-picked';
import { useLibraryPlace } from '@/lib/library-place';
import type { Asked } from '@/lib/library-search';
import { onLibraryWall, type OwnFile } from '@/lib/library-wall';
import { alikeCell } from './alike';
import { MusicPage, SoundPage } from './AudioPages';
import { BinPage } from './Bin';
import { BrandsPage } from './Brands';
import { ConnectorsPage } from './Connectors';
import { queryCell, takeCarried } from './desk';
import { FavsPage } from './Favs';
import { FilesPage } from './Files';
import { LikedPage } from './Liked';
import { LikePage } from './LikePage';
import { isPlaying } from './listen';
import { LOOK_PAGES } from './LookPages';
import { likeCell } from './moments';
import { changingCell, narrowCell } from './narrow';
import { nowAt } from './own-files';
import { RolesPage } from './Roles';
import { SearchPage } from './Search';
import { SkillsPage, ToolsPage } from './Skills';
import { StockPage } from './Stock';
import { fileThing, likedThing, type Thing } from './things';
import { TidyPage } from './Tidy';
import { VoicePage } from './VoicePage';

/** Whether what is asked for is looked for in all there is: the free sites, the bin and what is installed have searches of
 * their own, and one's files are narrowed by a condition where they are. */
export function searches(spot: LibrarySpot, { words, conditions }: Asked): boolean {
  if (looksHere(spot)) return false;
  return words.length > 0 || (conditions.length > 0 && (spot.kind !== 'files' || spot.at === TIDY || refOf(spot.at) !== null));
}

export function KindPage({ spot, asked }: { spot: LibrarySpot; asked: Asked }): React.ReactNode {
  const like = likeCell.use();
  if (like) return <LikePage path={like.path} at={like.at} />;
  if (searches(spot, asked)) return <SearchPage asked={asked} />;
  const Look = LOOK_PAGES[spot.kind as keyof typeof LOOK_PAGES];
  if (Look) return <Look at={spot.at} />;
  switch (spot.kind) {
    case 'music': return <MusicPage />;
    case 'sound': return <SoundPage />;
    case 'voice': return <VoicePage />;
    case 'skill': return <SkillsPage at={spot.at} />;
    case 'plugin': return <ToolsPage key="plugin" sort="editors" />;
    case 'connector': return <ConnectorsPage key="connector" />;
    case 'fav': return <FavsPage />;
    case 'role': return <RolesPage at={spot.at} />;
    case 'brand': return <BrandsPage at={spot.at} />;
    default: {
      const ref = refOf(spot.at);
      return ref !== null ? <LikedPage at={ref} /> : spot.at === FREE ? <StockPage asked={asked} /> : spot.at === TIDY ? <TidyPage /> : spot.at === BIN ? <BinPage asked={asked} /> : <FilesPage at={spot.at} asked={asked} />;
    }
  }
}

/* what is picked is told anew as one's files are: the film it went into, a note, the name it was given. What is gone is let go of. */
function renewed(thing: Thing, files: ReadonlyMap<string, OwnFile>): Thing | null {
  if (thing.kind !== 'file' && thing.kind !== 'liked') return thing;
  const file = nowAt(thing.file.path, files);
  return !file ? null : file === thing.file ? thing : thing.kind === 'file' ? fileThing(file) : likedThing(file);
}

/** Going from place to place, and what goes with the last one: what was looked for in it, what narrowed it, what was picked there. */
export function useLeaving(spot: LibrarySpot, asked: Asked): void {
  const place = useLibraryPlace();
  /* on its page a song goes on being heard, with its bar, wherever one looks meanwhile; beside a film it plays under that
     film, which is itself again once one looks for something else */
  const letGo = React.useCallback(() => { if (place === 'film' || !pickedNow(place).list.some((one) => isPlaying(one.key))) letGoAll(place); }, [place]);

  /* another place: what was looked for in the last one is done with (but for words taken along to it), and at another
     kind so is what was picked, but for a song going on */
  const last = React.useRef(spot);
  React.useLayoutEffect(() => {
    const was = last.current;
    if (was.kind === spot.kind && was.at === spot.at) return;
    last.current = spot;
    queryCell.set(takeCarried(), place);
    likeCell.set(null, place);
    /* what narrows one's files goes along from folder to folder, and no further */
    if (spot.kind !== 'files' || spot.at === TIDY || spot.at === FREE || spot.at === BIN || refOf(spot.at) !== null) narrowCell.set([], place);
    if (changingCell.get(place)?.at !== spot.at) changingCell.set(null, place);
    /* what is picked in the bin is never picked with what is kept */
    if (spot.at === BIN || was.at === BIN) letGoAll(place);
    if (was.kind === spot.kind) return;
    alikeCell.set(null, place);
    letGo();
  }, [spot, letGo, place]);
  /* other words: what was picked goes with those it was found by */
  const words = asked.words.join(' ');
  const sought = React.useRef(words);
  React.useLayoutEffect(() => {
    if (sought.current === words) return;
    sought.current = words;
    likeCell.set(null, place);
    letGo();
  }, [words, letGo, place]);
  React.useEffect(() => onLibraryWall(({ ready, error, byPath }) => { if (ready && !error) renewPicked<Thing>((thing) => renewed(thing, byPath), place); }), [place]);
  /* left: what was looked for is done with */
  React.useEffect(() => () => { queryCell.set('', place); narrowCell.set([], place); changingCell.set(null, place); likeCell.set(null, place); }, [place]);
}
