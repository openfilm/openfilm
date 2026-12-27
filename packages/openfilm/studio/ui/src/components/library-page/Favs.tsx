/**
 * 收藏: the files and materials one starred, the last starred first: photos and clips as they are on the wall, then
 * each kind as on its own page. A star is given where a thing is met; this is where it is found again.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { useLibraryFavorites } from '@/lib/library';
import { useLibraryPlace } from '@/lib/library-place';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { useStarredSaved } from '@/lib/saved';
import { Away } from './Away';
import { AudioRows } from './audio';
import { cell } from './cell';
import { starId } from './desk';
import { cellShape } from './FileCell';
import { Blank, Frame, Section } from './Frame';
import { useItems } from './items';
import { FilesWall, useStacks } from './laid';
import { Papers } from './Papers';
import { roomCell } from './room';
import { Drawn, useAcross, type Ready } from './shelves';
import { fileThing, type Thing, type ThingOf } from './things';
import { inRows } from './Wall';
import { Waiting } from './Waiting';
import { awaySaid, fillIn } from './words';

type File = ThingOf<'file'>;
/** The parts shown whole, for as long as the window is open: the others show their first rows. */
const openCell = cell<ReadonlySet<string>>(new Set());
const toggle = (id: string) => { const now = new Set(openCell.get()); if (!now.delete(id)) now.add(id); openCell.set(now); };
const WALL_ROWS = 3;
/** How words, effects, transitions and filters are listed here: one part, 样式. */
const LOOKS = ['text', 'caption', 'effect', 'transition', 'filter'] as const;

/** Everything starred that is no file of one's own, by what it is, the last starred first. */
function useStarredThings(): { ready: boolean; of: (kind: Ready) => readonly Thing[] } {
  const favorites = useLibraryFavorites();
  const items = useItems();
  return React.useMemo(() => {
    const at = new Map(favorites.map((id, i) => [id, i]));
    const among = (things: readonly Thing[]) => things.filter((thing) => at.has(starId(thing) ?? '')).sort((a, b) => at.get(starId(a)!)! - at.get(starId(b)!)!);
    const found = new Map<Ready, readonly Thing[]>([
      ...(['music', 'sound', 'template', 'sticker'] as const).map((kind) => [kind, among(items?.[kind] ?? [])] as const),
      ['looks', among(LOOKS.flatMap((kind) => items?.[kind] ?? []))],
    ]);
    return { ready: items !== null, of: (kind) => found.get(kind) ?? [] };
  }, [favorites, items]);
}

export function FavsPage() {
  const t = useT();
  const wall = useLibraryWall();
  const paths = useStarredSaved();
  const starred = useStarredThings();
  const open = openCell.use();
  const room = roomCell.use();
  const at = useLibraryPlace();
  const across = useAcross();
  const stack = useStacks();
  const files = React.useMemo(() => [...paths].reverse().flatMap((path) => wall.byPath.get(path) ?? []), [paths, wall.byPath]);

  const parts = React.useMemo(() => {
    const seen = (one: OwnFile) => one.kind === 'image' || one.kind === 'video';
    const pictures = stack(files.filter(seen));
    const things = pictures.files.map(fileThing);
    const first = inRows(things, cellShape, WALL_ROWS, room, at);
    const list: { id: string; name: string; all: number; things: readonly Thing[]; draw: (open: boolean) => React.ReactNode }[] = [];
    const add = (id: string, name: string, all: readonly Thing[], few: number, draw: (things: readonly Thing[]) => React.ReactNode) => {
      if (!all.length) return;
      const shown = open.has(id) || all.length <= few ? all : all.slice(0, few);
      list.push({ id, name, all: all.length, things: shown, draw: () => draw(shown) });
    };
    if (things.length) list.push({ id: 'files', name: t('libraryPage.photosAndClips'), all: things.length, things: open.has('files') ? things : things.slice(0, first), draw: (whole) => <FilesWall parts={[{ id: 'files', things, ...(whole ? {} : { rows: WALL_ROWS }) }]} of={pictures.of} /> });
    add('heard', t('libraryPage.kind_audio'), files.filter((one) => one.kind === 'audio').map(fileThing), 2 * across('music'), (shown) => <AudioRows things={shown as readonly File[]} />);
    add('read', t('libraryPage.kind_other'), files.filter((one) => !seen(one) && one.kind !== 'audio').map(fileThing), 2 * across('looks'), (shown) => <Papers of="fav" things={shown as readonly File[]} />);
    for (const kind of ['template', 'music', 'sound', 'looks', 'sticker'] as const) add(kind, t(kind === 'looks' ? 'libraryPage.looks' : `libraryKinds.${kind}`), starred.of(kind), 2 * across(kind), (shown) => <Drawn kind={kind} things={shown} />);
    return list;
  }, [files, stack, starred, open, room, at, across, t]);
  const order = React.useMemo(() => parts.flatMap((part) => part.things), [parts]);
  return (
    <Frame at="fav" title={t('libraryKinds.fav')} say={!order.length ? undefined : wall.away ? fillIn(t('libraryPage.awayNow'), { what: awaySaid(t, wall.away) }) : t('libraryPage.favSay')} order={order}>
      {(!wall.ready && !wall.error) || !starred.ready ? <Waiting />
        : !parts.length && wall.away ? <Away at={wall.away} />
        : !parts.length ? <Blank title={t('libraryPage.noneStarred')}>{t('libraryPage.noneStarredNote')}</Blank>
        : parts.map((part) => {
          const whole = open.has(part.id);
          return (
            <React.Fragment key={part.id}>
              <Section name={part.name} {...(whole ? { onLess: () => toggle(part.id) } : part.all > part.things.length ? { more: part.all, onMore: () => toggle(part.id) } : {})} />
              {part.draw(whole)}
            </React.Fragment>
          );
        })}
    </Frame>
  );
}
