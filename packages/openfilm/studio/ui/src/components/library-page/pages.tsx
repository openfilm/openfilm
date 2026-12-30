/**
 * The page of a kind, and what goes with a place as one leaves it: the same wherever the Library is looked at, on its
 * own page (LibraryPage) and beside a film (components/film-library).
 */
import * as React from 'react';
import { useFileSpaces } from '@/lib/file-spaces';
import { isToolKind, communityPack, FREE, folderOf, showLibrarySpot, leaveLibraryPicker, looksHere, pageOfItsOwn, boardOf, SITES, TAGS, TIDY, type LibrarySpot } from '@/lib/library-kinds';
import { letGoAll, pickedNow, renewPicked } from '@/lib/library-picked';
import { useLibraryPlace, type Place } from '@/lib/library-place';
import type { Asked } from '@/lib/library-search';
import { onLibraryWall, type OwnFile } from '@/lib/library-wall';
import { alikeCell } from './alike';
import { MediaCommunity } from './MediaCommunity';
import { MusicPage, SoundPage } from './AudioPages';
import { BrandsPage } from './Brands';
import { ConnectorsPage } from './Connectors';
import { queryCell, takeCarried } from './desk';
import { FavsPage } from './Favs';
import { FilesPage } from './Files';
import { BoardsPage } from './Boards';
import { LikePage } from './LikePage';
import { isPlaying } from './listen';
import { LOOK_PAGES } from './LookPages';
import { likeCell } from './moments';
import { narrowCell } from './narrow';
import { nowAt } from './own-files';
import { RolesPage } from './Subjects';
import { SearchPage } from './Search';
import { SitesPage } from './Sites';
import { SkillsPage, ToolsPage } from './Skills';
import { StockPage } from './Stock';
import { TagsPage } from './Tags';
import { fileThing, type Thing } from './things';
import { TidyPage } from './Tidy';
import { VoicePage } from './VoicePage';

/** Whether what is asked for is looked for in all there is: the free sites, the bin and what is installed have searches of
 * their own, and one's files are narrowed by a condition where they are. */
export function searches(spot: LibrarySpot, { words, conditions }: Asked, place: Place = 'page'): boolean {
  if (place === 'page' && isToolKind(spot.kind)) return false;
  if (looksHere(spot)) return false;
  return words.length > 0 || (conditions.length > 0 && (spot.kind !== 'files' || spot.at === TIDY || boardOf(spot.at) !== null));
}

export function KindPage({ spot, asked }: { spot: LibrarySpot; asked: Asked }): React.ReactNode {
  const place = useLibraryPlace();
  const like = likeCell.use();
  if (like) return <LikePage path={like.path} at={like.at} />;
  if (searches(spot, asked, place)) return <SearchPage asked={asked} />;
  const Look = LOOK_PAGES[spot.kind as keyof typeof LOOK_PAGES];
  if (Look) return <Look at={spot.at} />;
  switch (spot.kind) {
    case 'music': return <MusicPage />;
    case 'sound': return <SoundPage />;
    case 'voice': return <VoicePage />;
    case 'skill': return <SkillsPage at={spot.at} />;
    case 'plugin': return <ToolsPage key="plugin" sort="editors" at={spot.at} />;
    case 'connector': return <ConnectorsPage key="connector" at={spot.at} />;
    case 'fav': return <FavsPage />;
    case 'role': return <RolesPage at={spot.at} />;
    case 'brand': return <BrandsPage at={spot.at} />;
    default: {
      const pack = communityPack(spot.at);
      if (pack !== null) return <MediaCommunity id={pack} />;
      const board = boardOf(spot.at);
      return board !== null ? <BoardsPage at={board} asked={asked} /> : spot.at === FREE ? <StockPage asked={asked} /> : spot.at === TIDY ? <TidyPage /> : spot.at === SITES ? <SitesPage asked={asked} /> : spot.at === TAGS ? <TagsPage asked={asked} /> : <FilesPage at={spot.at} asked={asked} />;
    }
  }
}

/* what is picked is told anew as one's files are: the film it went into, a note, the name it was given. What is gone is let go of. */
function renewed(thing: Thing, files: ReadonlyMap<string, OwnFile>): Thing | null {
  if (thing.kind !== 'file') return thing;
  const file = nowAt(thing.file.path, files);
  return !file ? null : file === thing.file ? thing : fileThing(file);
}

/** Going from place to place, and what goes with the last one: what was looked for in it, what narrowed it, what was picked there. */
export function useLeaving(spot: LibrarySpot, asked: Asked): void {
  const place = useLibraryPlace();
  const { scope, ready } = useFileSpaces();
  const previous = React.useRef(scope.active.id);
  React.useLayoutEffect(() => {
    if (!ready) return;
    const dir = folderOf(spot.at);
    const stale = dir && (dir === scope.active.dir || !scope.contains(dir));
    const changed = previous.current !== scope.active.id;
    previous.current = scope.active.id;
    if (spot.kind !== 'files' || (!stale && !changed)) return;
    queryCell.set('', place);
    narrowCell.set([], place);
    likeCell.set(null, place);
    letGoAll(place);
    if (stale || spot.at && !spot.at.startsWith('film:')) showLibrarySpot({ kind: 'files', at: '' }, place);
  }, [scope, ready, spot, place]);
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
    if (spot.kind !== 'files' || pageOfItsOwn(spot.at)) narrowCell.set([], place);
    if (was.kind === spot.kind && spot.kind !== 'skill' && !(spot.kind === 'files' && communityPack(spot.at) !== null)) return;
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
  React.useEffect(() => () => { queryCell.set('', place); narrowCell.set([], place); likeCell.set(null, place); leaveLibraryPicker(place); }, [place]);
}
