/**
 * The Library (资产): what a person makes films with, whatever it is, in one place. The sidebar lists its kinds
 * (components/LibraryNavigation); this is the page of the one chosen there, or what the search found in all of them.
 * What every page shares stands around it once: one line at its top, with the search and what adds at its right end; one's
 * folders beside one's files; at the right what is known of what is picked, with what can be done with it; what was just
 * done with its way back, a thing seen large, the keys.
 */
import * as React from 'react';
import { boardOf, folderOf, FREE, librarySpot, SITES, spotNamed, showLibrarySpot, tagOf, TAGS, TIDY, useLibrarySpot } from '@/lib/library-kinds';
import { letGoAll, usePicked } from '@/lib/library-picked';
import { relOf } from '@/lib/library-places';
import { seesHere } from '@/lib/library-seen';
import { sideHistory } from '@/lib/side-history';
import { SidePageFrame } from '../SidePage';
import { likeCell } from './moments';
import { Ask } from './ask';
import { LeavingAsk } from './Leaving';
import { BrandNew } from './BrandNew';
import { useColumn } from './column-here';
import { Corner } from './Corner';
import { DeskProvider } from './desk';
import { FolderColumn } from './FolderColumn';
import { MaterialColumn } from './MaterialColumn';
import { isMaterialKind } from './part-marks';
import { BrandColumn, RoleColumn } from './SubjectColumn';
import { FolderJump } from './FolderJump';
import { useFolders } from './folders';
import { Info } from './Info';
import { Keys } from './Keys';
import { Large } from './Large';
import { LinkBox } from './LinkBox';
import { heardNow, stopHearing } from './listen';
import { ThingMenu } from './menu';
import { useAsked } from './narrow';
import { Notice } from './Notice';
import { KindPage, searches, useLeaving } from './pages';
import { RoleNew } from './RoleNew';
import { useTakesIn } from './take-in';
import type { Thing } from './things';
import css from './page.module.css';
import { wideCell } from './room';

export function LibraryPage({ projectId }: { projectId: string | null }) {
  return (
    <SidePageFrame kind="library" data={{ 'data-library-page': '' }}>
      <DeskProvider projectId={projectId}><Room /></DeskProvider>
    </SidePageFrame>
  );
}

function Room() {
  const spot = useLibrarySpot();
  const asked = useAsked();
  const field = React.useRef<HTMLInputElement>(null);

  /* the window's one history: where one is here, and going to a place of it from elsewhere. This page's own place, also
     while the Library beside the film, from which it was opened, has not made way for it yet */
  /* A render can be discarded while the page loads. Only consume the destination on mount. */
  React.useLayoutEffect(() => {
    const opening = sideHistory.pending('library');
    if (opening) showLibrarySpot(spotNamed(opening.place, opening.at), 'page');
  }, []);
  React.useEffect(() => sideHistory.register('library', (to) => { if (to.page === 'library') showLibrarySpot(spotNamed(to.place, to.at), 'page'); }), []);
  React.useEffect(() => {
    if (spot === librarySpot('page')) sideHistory.here({ page: 'library', place: spot.kind, at: spot.at });
  }, [spot]);

  useLeaving(spot, asked);
  /* what is new among one's pictures is looked at from now on, so that it is known by the time it is looked for */
  React.useEffect(() => { if (!seesHere()) return undefined; const soon = setTimeout(() => { void fetch('/api/saved/seen').catch(() => {}); }, 1200); return () => clearTimeout(soon); }, []);

  /* how wide it is, for what can stand beside its things (column-here) */
  const whole = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = whole.current!;
    const tell = () => wideCell.set(el.clientWidth);
    tell();
    const watch = new ResizeObserver(tell);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  /* what is heard goes on while it is picked, on any page; let go of, it stops */
  const { list: picked } = usePicked<Thing>();
  React.useEffect(() => { const now = heardNow(); if (now && !picked.some((thing) => thing.key === now)) stopHearing(); }, [picked]);
  React.useEffect(() => () => { letGoAll('page'); stopHearing(); }, []);

  const column = useColumn();
  const { inbox } = useFolders();
  const { dropping, leave, over } = useTakesIn(spot, whole);
  const like = likeCell.use();
  /* the place among one's files that is shown, for the folders beside them: none, while something is looked for */
  const sought = searches(spot, asked);
  const lit = spot.kind !== 'files' || sought || like ? null : boardOf(spot.at) !== null ? spot.at : spot.at === FREE ? SITES : tagOf(spot.at) !== null ? TAGS : spot.at === TIDY || (inbox && folderOf(spot.at) === relOf(inbox)) ? '' : spot.at;
  return (
    <div ref={whole} className={`${css.page} ${dropping ? css.dropping : ''}`} data-library-kind-shown={spot.kind} data-library-desk="" {...over}>
      <div className={css.column}>
        <KindPage spot={spot} asked={asked} />
        {!column.open ? null : column.of === 'role' ? <RoleColumn sought={sought} /> : column.of === 'brand' ? <BrandColumn sought={sought} /> : isMaterialKind(spot.kind) ? <MaterialColumn key={spot.kind} kind={spot.kind} sought={sought} /> : <FolderColumn lit={lit} onOver={leave} />}
        <Info />
        <Corner field={field} />
        <Notice />
      </div>
      <Large />
      <ThingMenu />
      <RoleNew />
      <BrandNew />
      <Ask />
      <LinkBox />
      <LeavingAsk />
      <FolderJump />
      <Keys field={field} />
    </div>
  );
}
